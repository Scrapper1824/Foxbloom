import { animeRelations, MAIN_FORMATS } from '../clients/anilist.js';
import { HttpError } from '../clients/http.js';
import { getMovie } from '../clients/tmdb.js';
import { showFranchises } from '../clients/wikidata.js';
import { db, now, transaction } from '../db.js';
import { getSettings } from '../settings.js';

/**
 * Automatic collections. What the outside sources say about a title is stored with it (title_groups): a movie's TMDB
 * collection, a show's Wikidata franchises, an anime's AniList relations. syncAutoCollections() turns that into
 * collections, leaving what an admin changed about them alone.
 */

/** A group a title may belong to. `key` stays the same for as long as the source has the group. */
interface Group {
  key: string;
  name: string;
  poster: string | null;
}
interface TitleGroups {
  groups?: Group[];
  /** Anime: AniList's format, and the ids of the same story. */
  format?: string | null;
  related?: number[];
}

/** Shows and anime are asked about again this often (a new spin-off changes the groups); movies with their own refresh. */
const RECHECK_MS = 7 * 86400_000;
/** A source that didn't answer is left alone this long. */
const RETRY_MS = 30 * 60_000;
const TICK_MS = 60_000;
/** An automatic collection needs this many titles. */
export const MIN_TITLES = 2;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function save(mediaId: number, data: TitleGroups, at = Date.now()) {
  db.prepare('INSERT INTO title_groups (media_id, data, checked_at) VALUES (?, ?, ?) ON CONFLICT(media_id) DO UPDATE SET data = excluded.data, checked_at = excluded.checked_at').run(
    mediaId,
    JSON.stringify(data),
    new Date(at).toISOString(),
  );
}

/** Stores a movie's TMDB collection (it comes with the movie's other details, so nothing extra is asked for). */
export function saveMovieGroup(mediaId: number, c: { id: number; name: string; poster: string | null } | null | undefined) {
  // "Harry Potter Collection" under a tab called Collections is just "Harry Potter".
  const name = c ? c.name.replace(/\s+collection$/i, '').trim() || c.name : '';
  save(mediaId, { groups: c && name ? [{ key: `tmdb:${c.id}`, name, poster: c.poster }] : [] });
}

const retryAt: Record<string, number> = {};
let running = false;

/** For tests: forgets which sources didn't answer. */
export function resetGrouping() {
  for (const k of Object.keys(retryAt)) delete retryAt[k];
  running = false;
}

/** Asks the sources about titles that haven't been looked up (or not for a week), then brings the collections up to date. */
export async function lookUpGroups(opts: { delayMs?: number; at?: number } = {}): Promise<void> {
  if (running || !getSettings().autoCollections) return;
  running = true;
  const at = opts.at ?? Date.now();
  /** One source failing must not hold up the others; what it did answer is kept. */
  const source = async (name: string, ask: () => Promise<void>) => {
    if ((retryAt[name] ?? 0) > at) return;
    try {
      await ask();
    } catch (err) {
      retryAt[name] = at + RETRY_MS;
      console.warn(`[collections] ${(err as Error).message}`);
    }
  };
  const due = <T>(type: string, idColumn: string) =>
    db
      .prepare(
        `SELECT m.* FROM media m LEFT JOIN title_groups g ON g.media_id = m.id
         WHERE m.type = ? AND m.${idColumn} IS NOT NULL AND (g.media_id IS NULL OR g.checked_at < ?) ORDER BY m.id`,
      )
      .all(type, type === 'movie' ? '' : new Date(at - RECHECK_MS).toISOString()) as T[];
  try {
    await source('wikidata', async () => {
      const shows = due<{ id: number; tmdb_id: number }>('show', 'tmdb_id');
      for (let i = 0; i < shows.length; i += 100) {
        const batch = shows.slice(i, i + 100);
        const found = await showFranchises(batch.map((s) => s.tmdb_id));
        for (const s of batch) save(s.id, { groups: (found.get(s.tmdb_id) ?? []).map((f) => ({ key: `wikidata:${f.id}`, name: f.name, poster: null })) }, at);
      }
    });
    await source('anilist', async () => {
      const anime = due<{ id: number; anilist_id: number; anime_seasons: string | null }>('anime', 'anilist_id');
      for (let i = 0; i < anime.length; i += 25) {
        const batch = anime.slice(i, i + 25);
        const found = await animeRelations([...new Set(batch.flatMap(anilistIds))]);
        for (const a of batch) {
          save(a.id, { format: found.get(a.anilist_id)?.format ?? null, related: [...new Set(anilistIds(a).flatMap((id) => found.get(id)?.related ?? []))] }, at);
        }
      }
    });
    // One request per movie, spaced out; only for ones added before Foxbloom had collections. Without a key there's nobody to ask.
    if (getSettings().tmdbApiKey) {
      await source('tmdb', async () => {
        for (const m of due<{ id: number; tmdb_id: number }>('movie', 'tmdb_id')) {
          try {
            saveMovieGroup(m.id, (await getMovie(m.tmdb_id)).collection);
          } catch (err) {
            // TMDB no longer has this one: don't let it stop the others.
            if (!(err instanceof HttpError) || err.status !== 404) throw err;
            saveMovieGroup(m.id, null);
          }
          await pause(opts.delayMs ?? 250);
        }
      });
    }
    if (getSettings().autoCollections) syncAutoCollections();
  } finally {
    running = false;
  }
}

/** Every AniList entry of an anime in the library (its seasons are entries of their own). */
function anilistIds(a: { anilist_id: number; anime_seasons: string | null }): number[] {
  const seasons = JSON.parse(a.anime_seasons ?? '[]') as { anilistIds?: number[] }[];
  return [...new Set([a.anilist_id, ...seasons.flatMap((s) => s.anilistIds ?? [])])];
}

interface Title {
  id: number;
  type: string;
  title: string;
  year: number | null;
  anilist_id: number | null;
  anime_seasons: string | null;
  data: TitleGroups;
}

/** The groups of movies and shows: each title in one, the one with most titles here when its source names several. */
function sourceGroups(titles: Title[]): (Group & { ids: number[] })[] {
  const size = new Map<string, number>();
  for (const t of titles) for (const g of t.data.groups ?? []) size.set(g.key, (size.get(g.key) ?? 0) + 1);
  const out = new Map<string, Group & { ids: number[] }>();
  for (const t of titles) {
    const best = [...(t.data.groups ?? [])].sort((a, b) => size.get(b.key)! - size.get(a.key)! || a.key.localeCompare(b.key))[0];
    if (!best) continue;
    const g = out.get(best.key) ?? { ...best, ids: [] };
    g.ids.push(t.id);
    out.set(best.key, g);
  }
  return [...out.values()];
}

/** Anime tied together by their relations, also through an entry that isn't in the library. */
function animeGroups(titles: Title[]): Title[][] {
  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let root = id;
    while (parent.has(root) && parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  for (const t of titles) for (const id of [...anilistIds(t as Title & { anilist_id: number }), ...(t.data.related ?? [])]) parent.set(find(id), find(t.anilist_id!));
  const groups = new Map<number, Title[]>();
  for (const t of titles) groups.set(find(t.anilist_id!), [...(groups.get(find(t.anilist_id!)) ?? []), t]);
  return [...groups.values()];
}

/** Named after the series: the earliest one, before any film or special. */
function animeName(titles: Title[]): string {
  const series = titles.filter((t) => MAIN_FORMATS.has(t.data.format ?? ''));
  return [...(series.length ? series : titles)].sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.id - b.id)[0].title;
}

interface AutoRow {
  id: number;
  auto_key: string;
  auto_name: string;
  auto_poster: string | null;
  name: string | null;
  hidden: number;
}

/** Brings the automatic collections in line with what's known about the titles. Names, hiding and titles an admin chose are kept. */
export function syncAutoCollections(): void {
  const titles = (
    db.prepare('SELECT m.id, m.type, m.title, m.year, m.anilist_id, m.anime_seasons, g.data FROM media m JOIN title_groups g ON g.media_id = m.id ORDER BY m.id').all() as unknown as (Omit<Title, 'data'> & { data: string })[]
  ).map((t): Title => ({ ...t, data: JSON.parse(t.data) as TitleGroups }));
  const rows = db.prepare('SELECT * FROM collections WHERE auto_key IS NOT NULL ORDER BY id').all() as unknown as AutoRow[];
  const items = db.prepare('SELECT i.* FROM collection_items i JOIN collections c ON c.id = i.collection_id WHERE c.auto_key IS NOT NULL').all() as { collection_id: number; media_id: number; auto: number; choice: string | null }[];

  /** What each collection should hold; `row` is the existing one. */
  const wanted: (Group & { ids: number[]; row?: AutoRow })[] = sourceGroups(titles.filter((t) => t.type !== 'anime')).map((g) => ({ ...g, row: rows.find((r) => r.auto_key === g.key) }));

  // AniList has no groups with a number of their own, so an anime group is the collection its titles were in before.
  const claimed = new Set<number>();
  const edited = new Set([...rows.filter((r) => r.name || r.hidden).map((r) => r.id), ...items.filter((i) => i.choice).map((i) => i.collection_id)]);
  const before = rows
    .filter((r) => r.auto_key.startsWith('anilist:'))
    .map((row) => ({ row, ids: new Set(items.filter((i) => i.collection_id === row.id && i.auto).map((i) => i.media_id)) }));
  const byAnilist = titles.filter((t) => t.type === 'anime' && t.anilist_id);
  for (const group of animeGroups(byAnilist).sort((a, b) => b.length - a.length)) {
    const ids = group.map((t) => t.id);
    const overlap = (b: (typeof before)[number]) => ids.filter((id) => b.ids.has(id)).length;
    const keys = group.map((t) => t.anilist_id!).sort((a, b) => a - b).map((id) => `anilist:${id}`);
    const row =
      before
        .filter((b) => !claimed.has(b.row.id) && overlap(b))
        .sort((a, b) => Number(edited.has(b.row.id)) - Number(edited.has(a.row.id)) || overlap(b) - overlap(a))[0]?.row ??
      // One whose titles had all left the library, and are back.
      rows.find((r) => keys.includes(r.auto_key) && !claimed.has(r.id) && !before.find((b) => b.row === r)!.ids.size);
    if (row) claimed.add(row.id);
    const key = row?.auto_key ?? keys.find((k) => !rows.some((r) => r.auto_key === k));
    if (key) wanted.push({ key, name: animeName(group), poster: null, ids, row });
  }

  transaction(() => {
    const insert = db.prepare('INSERT INTO collections (auto_key, auto_name, auto_poster, created_at) VALUES (?, ?, ?, ?)');
    const update = db.prepare('UPDATE collections SET auto_name = ?, auto_poster = ? WHERE id = ?');
    const put = db.prepare('INSERT INTO collection_items (collection_id, media_id, auto) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET auto = 1');
    const unset = db.prepare('UPDATE collection_items SET auto = 0 WHERE collection_id = ? AND media_id = ?');
    const kept = new Map<number, Set<number>>();
    for (const w of wanted) {
      let id = w.row?.id;
      if (id === undefined) {
        if (w.ids.length < MIN_TITLES) continue;
        id = Number(insert.run(w.key, w.name, w.poster, now()).lastInsertRowid);
      } else if (w.row!.auto_name !== w.name || w.row!.auto_poster !== w.poster) update.run(w.name, w.poster, id);
      kept.set(id, new Set(w.ids));
      const has = new Set(items.filter((i) => i.collection_id === id && i.auto).map((i) => i.media_id));
      for (const m of w.ids) if (!has.has(m)) put.run(id, m);
    }
    for (const i of items) if (i.auto && !kept.get(i.collection_id)?.has(i.media_id)) unset.run(i.collection_id, i.media_id);
    // Neither put there by the grouping nor chosen by anyone.
    db.exec('DELETE FROM collection_items WHERE auto = 0 AND choice IS NULL');
  });
}

/** Looks up new titles about a minute after they're added (however they were), and everything already here on the first run. */
export function startGrouping() {
  const tick = () => void lookUpGroups().catch((err) => console.warn(`[collections] ${(err as Error).message}`));
  setTimeout(tick, 20_000).unref();
  setInterval(tick, TICK_MS).unref();
}
