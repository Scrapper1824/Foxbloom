import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const searchProwlarr = vi.fn();
vi.mock('../clients/prowlarr.js', async (original) => ({ ...(await original<typeof import('../clients/prowlarr.js')>()), searchProwlarr }));

const dbm = await import('../db.js');
const { initDb, now } = dbm;
const { autoSearch, queueSearch, searchStatus } = await import('./grabber.js');

/** Answers to the searches still waiting for one. */
let waiting: (() => void)[];
let show: number;
let failing: boolean;

beforeEach(() => {
  initDb(':memory:');
  // Search states are kept by title id: a new id for each test.
  show = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  dbm.db.prepare("INSERT INTO media (id, type, tmdb_id, title, year, root_folder, folder_name, added_at, adult_checked) VALUES (?, 'show', 1, 'Title', 2022, 'D:/x', 'Title', ?, 1)").run(show, now());
  // Five episodes, none ticked as wanted: only a search that names them looks for them.
  for (let e = 1; e <= 5; e++) dbm.db.prepare("INSERT INTO episodes (id, media_id, season, episode, monitored, air_date) VALUES (?, ?, 1, ?, 0, '2022-01-01')").run(e, show, e);
  waiting = [];
  failing = false;
  searchProwlarr.mockReset();
  searchProwlarr.mockImplementation(() => new Promise((resolve, reject) => waiting.push(() => (failing ? reject(new Error('Prowlarr is down')) : resolve([])))));
});
afterEach(() => vi.restoreAllMocks());

const running = () => searchStatus(show).running;
const searched = () => (dbm.db.prepare('SELECT id FROM episodes WHERE last_search IS NOT NULL ORDER BY id').all() as { id: number }[]).map((e) => e.id);
/** Answers every search until none is running. */
const finish = () =>
  vi.waitFor(() => {
    waiting.splice(0).forEach((answer) => answer());
    expect(running()).toBe(false);
  });

describe('searching for a title that is already being searched for', () => {
  it('starts straight away when nothing is running', async () => {
    queueSearch(show, [1]);
    expect(running()).toBe(true);
    await finish();
    expect(searched()).toEqual([1]);
  });

  it('waits for the running search, then searches everything asked for meanwhile together', async () => {
    const first = autoSearch(show, { force: true, episodeIds: [1] });
    queueSearch(show, [2]);
    queueSearch(show, [3, 2]);
    expect(searched()).toEqual([1]);
    await vi.waitFor(() => {
      waiting.splice(0).forEach((answer) => answer());
      expect(searched()).toEqual([1, 2, 3]); // both at once, not one search each
    });
    await first;
    expect(running()).toBe(true);
    await finish();
    expect(searched()).toEqual([1, 2, 3]);
  });

  it('searches the whole title when no episodes were named, after the ones that were', async () => {
    dbm.db.prepare('UPDATE episodes SET monitored = 1 WHERE id = 5').run();
    void autoSearch(show, { force: true, episodeIds: [1] });
    queueSearch(show, []);
    queueSearch(show, [2]);
    await vi.waitFor(() => {
      waiting.splice(0).forEach((answer) => answer());
      expect(searched()).toEqual([1, 2, 5]);
    });
    await finish();
  });

  it('still runs after a search that failed, and only logs its own failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = autoSearch(show, { force: true, episodeIds: [1] });
    queueSearch(show, [2]);
    dbm.db.prepare('DELETE FROM media WHERE id = ?').run(show); // removed meanwhile: the queued search throws
    failing = true;
    waiting.splice(0).forEach((answer) => answer());
    await first.catch(() => {});
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('Media not found')));
    expect(running()).toBe(false);
  });
});
