import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, initDb, now } from '../db.js';
import { saveSettings } from '../settings.js';
import { aniListPacing } from '../clients/anilist.js';
import { getCollection, listCollections, updateCollection } from './collections.js';
import { lookUpGroups, resetGrouping, syncAutoCollections } from './grouping.js';
import { refreshMedia } from './library.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const add = (type: string, id: number, title: string, year = 2000, extra: { seasons?: number[][]; adult?: number } = {}) =>
  Number(
    db
      .prepare('INSERT INTO media (type, tmdb_id, anilist_id, title, year, root_folder, folder_name, anime_seasons, adult, has_file, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)')
      .run(type, type === 'anime' ? null : id, type === 'anime' ? id : null, title, year, 'C:\\lib', title,
        extra.seasons ? JSON.stringify(extra.seasons.map((anilistIds, i) => ({ season: i + 1, anilistIds }))) : null, extra.adult ?? 0, now()).lastInsertRowid,
  );

/** The outside world: TMDB collections by movie, Wikidata franchises by show, AniList relations by entry. */
interface World {
  movies: Record<number, { id: number; name: string } | null>;
  shows: Record<number, [id: string, name: string, property?: string][]>;
  anime: Record<number, { format: string; to: [relation: string, id: number, format?: string][] }>;
  down: Set<string>;
  asked: string[];
}
let world: World;
const viewer = { role: 'admin', allow_adult: 1 };
const names = () => listCollections(viewer).map((c) => [c.name, c.items.length]);
const run = () => lookUpGroups({ delayMs: 0 });

beforeEach(() => {
  initDb(':memory:');
  resetGrouping();
  aniListPacing.defaultRetryMs = 1;
  saveSettings({ tmdbApiKey: 'a'.repeat(32) });
  world = { movies: {}, shows: {}, anime: {}, down: new Set(), asked: [] };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    if (world.down.has(u.hostname)) return json({ error: 'down' }, 503);
    if (u.hostname === 'api.themoviedb.org') {
      const id = Number(u.pathname.split('/').pop());
      world.asked.push(`tmdb ${id}`);
      const c = world.movies[id];
      return json({ id, title: `Movie ${id}`, status: 'Released', belongs_to_collection: c ? { ...c, poster_path: `/c${c.id}.jpg` } : null });
    }
    if (u.hostname === 'query.wikidata.org') {
      const query = u.searchParams.get('query')!;
      const ids = [...query.match(/VALUES \?t \{([^}]*)\}/)![1].matchAll(/"(\d+)"/g)].map((m) => Number(m[1]));
      world.asked.push(`wikidata ${ids.join(',')}`);
      return json({
        results: {
          bindings: ids.flatMap((t) =>
            (world.shows[t] ?? []).map(([id, name, property]) => ({
              t: { value: String(t) },
              p: { value: `http://www.wikidata.org/prop/direct/${property ?? 'P8345'}` },
              g: { value: `http://www.wikidata.org/entity/${id}` },
              gLabel: { value: name },
            })),
          ),
        },
      });
    }
    const ids = JSON.parse(String(init?.body)).variables.ids as number[];
    world.asked.push(`anilist ${ids.join(',')}`);
    return json({
      data: {
        Page: {
          media: ids.filter((id) => world.anime[id]).map((id) => ({
            id,
            format: world.anime[id].format,
            relations: { edges: world.anime[id].to.map(([relationType, to, format]) => ({ relationType, node: { id: to, type: 'ANIME', format: format ?? 'TV' } })) },
          })),
        },
      },
    });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('automatic collections: movies', () => {
  const hp = { id: 1241, name: 'Harry Potter Collection' };

  it('groups movies already in the library by their TMDB collection, oldest first, and asks about each only once', async () => {
    world.movies = { 1: hp, 2: hp, 3: null };
    add('movie', 2, 'Chamber of Secrets', 2002);
    add('movie', 1, "Philosopher's Stone", 2001);
    add('movie', 3, 'Heat', 1995);
    await run();
    const [c] = listCollections(viewer);
    expect(listCollections(viewer)).toHaveLength(1);
    expect(c).toMatchObject({ name: 'Harry Potter', auto: true, poster: 'https://image.tmdb.org/t/p/w342/c1241.jpg' });
    expect(getCollection(c.id, viewer)!.titles.map((t) => t.title)).toEqual(["Philosopher's Stone", 'Chamber of Secrets']);
    world.asked = [];
    await run();
    expect(world.asked).toEqual([]);
  });

  it('needs two titles: the collection appears when the second one is added', async () => {
    world.movies = { 1: hp, 2: hp };
    add('movie', 1, 'One');
    await run();
    expect(names()).toEqual([]);
    add('movie', 2, 'Two');
    await run();
    expect(names()).toEqual([['Harry Potter', 2]]);
  });

  it('refreshing a movie picks up a collection TMDB added later', async () => {
    world.movies = { 1: hp, 2: null };
    add('movie', 1, 'One');
    const two = add('movie', 2, 'Two');
    await run();
    expect(names()).toEqual([]);
    world.movies[2] = hp;
    await refreshMedia(two);
    await run();
    expect(names()).toEqual([['Harry Potter', 2]]);
  });
});

describe('automatic collections: shows', () => {
  it('groups shows by their Wikidata franchise, asking about all of them at once with only their numbers', async () => {
    world.shows = { 1396: [['Q1', 'Breaking Bad']], 60059: [['Q1', 'Breaking Bad']], 1668: [] };
    add('show', 1396, 'Breaking Bad');
    add('show', 60059, 'Better Call Saul');
    add('show', 1668, 'Friends');
    await run();
    expect(names()).toEqual([['Breaking Bad', 2]]);
    expect(world.asked).toEqual(['wikidata 1396,60059,1668']);
  });

  it('puts a show of several franchises in the one with most titles here, a franchise before a series', async () => {
    world.shows = {
      1: [['Q9', 'Marvel'], ['Q5', 'Daredevil']],
      2: [['Q9', 'Marvel'], ['Q7', 'Phase Four', 'P179']],
      3: [['Q9', 'Marvel'], ['Q7', 'Phase Four', 'P179']],
      4: [['Q8', 'Old Series', 'P179']],
      5: [['Q8', 'Old Series', 'P179']],
    };
    for (const id of [1, 2, 3, 4, 5]) add('show', id, `S${id}`);
    await run();
    expect(names()).toEqual([['Marvel', 3], ['Old Series', 2]]);
  });

  it('skips a franchise that has no readable name', async () => {
    world.shows = { 1: [['Q77', 'Q77']], 2: [['Q77', 'Q77']] };
    add('show', 1, 'A');
    add('show', 2, 'B');
    await run();
    expect(names()).toEqual([]);
  });
});

describe('automatic collections: anime', () => {
  it('groups films and specials with their series, named after the earliest series', async () => {
    world.anime = {
      10: { format: 'MOVIE', to: [['PREQUEL', 21]] },
      20: { format: 'TV', to: [['SEQUEL', 21]] },
      21: { format: 'TV', to: [['PREQUEL', 20], ['SEQUEL', 10, 'MOVIE']] },
    };
    add('anime', 10, 'Mugen Train', 2018);
    add('anime', 20, 'Demon Slayer', 2019, { seasons: [[20], [21]] });
    await run();
    expect(names()).toEqual([['Demon Slayer', 2]]);
  });

  it('joins two films through a series that is not in the library', async () => {
    world.anime = { 1: { format: 'MOVIE', to: [['PARENT', 99]] }, 2: { format: 'MOVIE', to: [['PARENT', 99]] } };
    add('anime', 1, 'Film One', 2001);
    add('anime', 2, 'Film Two', 2002);
    await run();
    expect(names()).toEqual([['Film One', 2]]);
  });

  it('a crossover that only shares characters joins nothing, nor does a music video', async () => {
    world.anime = {
      1: { format: 'TV', to: [['CHARACTER', 3], ['SIDE_STORY', 50, 'MUSIC']] },
      2: { format: 'TV', to: [['CHARACTER', 3], ['SIDE_STORY', 50, 'MUSIC']] },
      3: { format: 'TV', to: [['CHARACTER', 1], ['CHARACTER', 2]] },
    };
    for (const id of [1, 2, 3]) add('anime', id, `A${id}`);
    await run();
    expect(names()).toEqual([]);
  });

  it('stays the same collection, with its name and edits, when titles join it or its first one leaves', async () => {
    world.anime = { 5: { format: 'TV', to: [] }, 6: { format: 'MOVIE', to: [['PARENT', 5]] }, 3: { format: 'OVA', to: [['PARENT', 5]] } };
    const series = add('anime', 5, 'Series', 2005);
    add('anime', 6, 'Film', 2006);
    await run();
    const [c] = listCollections(viewer);
    updateCollection(c.id, { name: 'My series' }, viewer);
    add('anime', 3, 'Special', 2003); // a lower AniList number than the others
    await run();
    expect(listCollections(viewer).map((x) => [x.id, x.name, x.items.length])).toEqual([[c.id, 'My series', 3]]);
    db.prepare('DELETE FROM media WHERE id = ?').run(series);
    syncAutoCollections();
    expect(listCollections(viewer).map((x) => [x.id, x.name, x.items.length])).toEqual([[c.id, 'My series', 2]]);
  });
});

describe('regrouping', () => {
  const pair = async () => {
    const hp = { id: 1241, name: 'Harry Potter Collection' };
    world.movies = { 1: hp, 2: hp, 3: hp, 9: null };
    const ids = [1, 2, 3, 9].map((n) => add('movie', n, `M${n}`, 2000 + n));
    await run();
    return { ids, c: listCollections(viewer)[0] };
  };

  it("keeps an admin's edits: a title taken out stays out, one put in stays in, a new name stays", async () => {
    const { ids, c } = await pair();
    updateCollection(c.id, { name: 'Wizards', add: [ids[3]], remove: [ids[0]] }, viewer);
    syncAutoCollections();
    const now_ = getCollection(c.id, viewer)!;
    expect(now_.name).toBe('Wizards');
    expect(now_.titles.map((t) => t.title)).toEqual(['M2', 'M3', 'M9']);
    // An empty name goes back to the automatic one.
    updateCollection(c.id, { name: ' ' }, viewer);
    expect(getCollection(c.id, viewer)!.name).toBe('Harry Potter');
  });

  it('a hidden collection stays hidden, and is listed for an admin to show again', async () => {
    const { c } = await pair();
    updateCollection(c.id, { hidden: true }, viewer);
    syncAutoCollections();
    expect(listCollections(viewer)).toEqual([]);
    expect(listCollections(viewer, { hidden: true }).map((x) => x.id)).toEqual([c.id]);
    updateCollection(c.id, { hidden: false }, viewer);
    expect(listCollections(viewer)).toHaveLength(1);
  });

  it('one emptied by hand is still there for an admin, not for others', async () => {
    const { ids, c } = await pair();
    updateCollection(c.id, { remove: ids.slice(0, 3) }, viewer);
    expect(listCollections(viewer).map((x) => x.items.length)).toEqual([0]);
    expect(listCollections({ role: 'user', allow_adult: 0 })).toEqual([]);
    expect(getCollection(c.id, viewer)!.titles).toEqual([]);
  });

  it('with the setting off nothing is asked and automatic ones are gone; on again they are back with their edits', async () => {
    const { c } = await pair();
    updateCollection(c.id, { name: 'Wizards' }, viewer);
    saveSettings({ autoCollections: false });
    expect(listCollections(viewer)).toEqual([]);
    expect(getCollection(c.id, viewer)).toBeNull();
    add('movie', 50, 'New');
    world.asked = [];
    await run();
    expect(world.asked).toEqual([]);
    saveSettings({ autoCollections: true });
    expect(names()).toEqual([['Wizards', 3]]);
    await run();
    expect(world.asked).toEqual(['tmdb 50']);
  });

  it('a service that is down is left alone for a while and asked again later; the others still group', async () => {
    world.anime = { 1: { format: 'TV', to: [['SIDE_STORY', 2]] }, 2: { format: 'OVA', to: [] } };
    add('anime', 1, 'Anime', 2001);
    add('anime', 2, 'Anime OVA', 2002);
    world.shows = { 7: [['Q1', 'Show']], 8: [['Q1', 'Show']] };
    add('show', 7, 'S7');
    add('show', 8, 'S8');
    world.down.add('query.wikidata.org');
    await run();
    expect(names()).toEqual([['Anime', 2]]);
    world.down.clear();
    world.asked = [];
    await run();
    expect(world.asked).toEqual([]); // still waiting
    await lookUpGroups({ delayMs: 0, at: Date.now() + 31 * 60_000 });
    expect(names()).toEqual([['Anime', 2], ['Show', 2]]);
  });

  it('shows and anime are looked up again after a week (movies come with their own refresh)', async () => {
    add('show', 7, 'S7');
    add('anime', 1, 'A1');
    add('movie', 1, 'M1');
    await run();
    world.asked = [];
    await lookUpGroups({ delayMs: 0, at: Date.now() + 8 * 86400_000 });
    expect(world.asked.sort()).toEqual(['anilist 1', 'wikidata 7']);
  });
});
