import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const autoSearch = vi.fn(async () => 0);
vi.mock('./grabber.js', () => ({ autoSearch }));

const dbm = await import('../db.js');
const { initDb, now } = dbm;
const { saveSettings } = await import('../settings.js');
const { blockedReleases } = await import('./downloads.js');
const { blacklistDownload, listBlocked, unblock } = await import('./blacklist.js');

let dir: string;
const calls: { path: string; body: string }[] = [];
let torrents: Record<string, unknown>[];
let qbitDown: boolean;

beforeEach(() => {
  initDb(':memory:');
  saveSettings({ qbitUrl: 'http://qbit.test:8080', qbitUsername: 'admin', qbitPassword: 'pw' });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxbloom-blacklist-'));
  calls.length = 0;
  torrents = [];
  qbitDown = false;
  autoSearch.mockClear();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (qbitDown) throw new Error('connect ECONNREFUSED');
    const u = new URL(url);
    if (u.pathname.endsWith('/auth/login')) return new Response('Ok.', { headers: { 'set-cookie': 'SID=abc; path=/' } });
    const p = u.pathname.replace('/api/v2', '');
    calls.push({ path: p, body: String(init?.body ?? '') });
    if (p === '/torrents/info') return Response.json(torrents);
    return new Response('');
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(dir, { recursive: true, force: true });
});

const RELEASE = 'Some.Release.1080p.WEB-DL-NTb';

function addMedia(type: 'movie' | 'show' = 'show'): number {
  return Number(
    dbm.db.prepare(`INSERT INTO media (type, tmdb_id, title, year, root_folder, folder_name, added_at) VALUES (?, 1, 'Title', 2022, ?, 'Title (2022)', ?)`).run(type, dir, now()).lastInsertRowid,
  );
}

function addDownload(mediaId: number, fields: { state: string; episodeIds?: number[]; hash?: string | null; tag?: string; renamed?: Record<string, number[]>; title?: string }): number {
  return Number(
    dbm.db
      .prepare(
        `INSERT INTO downloads (media_id, episode_ids, release_title, tag, qbit_hash, save_path, renamed, state, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        mediaId,
        JSON.stringify(fields.episodeIds ?? []),
        fields.title ?? RELEASE,
        fields.tag ?? 'mediarr-1',
        fields.hash === undefined ? 'deadbeef' : fields.hash,
        dir,
        fields.renamed ? JSON.stringify(fields.renamed) : null,
        fields.state,
        now(),
        now(),
      ).lastInsertRowid,
  );
}

function makeFile(name: string): string {
  const full = path.join(dir, name);
  fs.writeFileSync(full, 'video');
  return full;
}

function addEpisode(mediaId: number, id: number, file: string | null) {
  dbm.db.prepare('INSERT INTO episodes (id, media_id, season, episode, has_file, file_path) VALUES (?, ?, 1, ?, ?, ?)').run(id, mediaId, id, file ? 1 : 0, file);
}

const setMovieFile = (mediaId: number, file: string) => dbm.db.prepare('UPDATE media SET has_file = 1, file_path = ? WHERE id = ?').run(file, mediaId);
const download = (id: number) => dbm.db.prepare('SELECT * FROM downloads WHERE id = ?').get(id);
const movie = (id: number) => dbm.db.prepare('SELECT has_file, file_path FROM media WHERE id = ?').get(id);
const episodes = () => dbm.db.prepare('SELECT id, has_file FROM episodes ORDER BY id').all();
const blocked = () => dbm.db.prepare('SELECT info_hash, title, reason FROM release_blocklist').all();
const history = () => dbm.db.prepare('SELECT event, message FROM history').all();
const deleteCall = () => {
  const c = calls.find((x) => x.path === '/torrents/delete');
  return c && Object.fromEntries(new URLSearchParams(c.body));
};

describe('blacklistDownload', () => {
  it('blacklists a downloading release: removes the torrent with its files, blocks it, searches again for its episodes', async () => {
    const m = addMedia();
    const id = addDownload(m, { state: 'downloading', episodeIds: [11], renamed: { 'E01.mkv': [11] } });
    addEpisode(m, 11, path.join(dir, 'E01.mkv')); // half-written file counted as one you have
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, searching: true });
    expect(deleteCall()).toEqual({ hashes: 'deadbeef', deleteFiles: 'true' });
    expect(blocked()).toEqual([{ info_hash: 'deadbeef', title: RELEASE, reason: 'blacklisted by you' }]);
    expect(download(id)).toBeUndefined();
    expect(episodes()).toEqual([{ id: 11, has_file: 0 }]);
    expect(history()).toEqual([{ event: 'removed', message: `Blacklisted "${RELEASE}". Looking for another release.` }]);
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalledWith(m, { force: true, episodeIds: [11] }));
  });

  it('blacklists a failed release without asking qBittorrent, and searches again', async () => {
    const m = addMedia();
    const id = addDownload(m, { state: 'failed', episodeIds: [11] });
    qbitDown = true;
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, searching: true });
    expect(calls).toEqual([]);
    expect(blocked()).toHaveLength(1);
    expect(download(id)).toBeUndefined();
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalledWith(m, { force: true, episodeIds: [11] }));
  });

  it('blacklists an imported movie: deletes its file, clears it, and searches again', async () => {
    const m = addMedia('movie');
    const file = makeFile('Étoile (2022) [1080p].mkv'); // non-ASCII capitals must still match
    setMovieFile(m, file);
    const id = addDownload(m, { state: 'imported', renamed: { 'Étoile (2022) [1080p].mkv': [] } });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 1, searching: true });
    expect(fs.existsSync(file)).toBe(false);
    expect(movie(m)).toEqual({ has_file: 0, file_path: null });
    expect(calls).toEqual([]);
    expect(history()).toEqual([{ event: 'removed', message: `Blacklisted "${RELEASE}" and deleted its file. Looking for another release.` }]);
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalledWith(m, { force: true }));
  });

  it('deletes nothing when a later download already replaced the file, but still blocks the release', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { state: 'imported', renamed: { 'old.mkv': [] } });
    addDownload(m, { state: 'imported', title: 'Newer' });
    const file = makeFile('new.mkv');
    setMovieFile(m, file);
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, searching: false });
    expect(fs.existsSync(file)).toBe(true);
    expect(movie(m)).toEqual({ has_file: 1, file_path: file });
    expect(blocked()).toHaveLength(1);
    expect(download(id)).toBeUndefined();
    expect(history()).toEqual([{ event: 'removed', message: `Blacklisted "${RELEASE}"` }]);
    expect(autoSearch).not.toHaveBeenCalled();
  });

  it('keeps the file when a later download saved its own under the same name', async () => {
    const m = addMedia('movie');
    const file = makeFile('Title (2022).mkv');
    setMovieFile(m, file);
    const id = addDownload(m, { state: 'imported', renamed: { 'Title (2022).mkv': [] } });
    addDownload(m, { state: 'imported', renamed: { 'Title (2022).mkv': [] }, title: 'Newer' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, searching: false });
    expect(fs.existsSync(file)).toBe(true);
    expect(movie(m)).toEqual({ has_file: 1, file_path: file });
    expect(autoSearch).not.toHaveBeenCalled();
  });

  it('keeps a current file that this download did not put there', async () => {
    const m = addMedia('movie');
    const file = makeFile('mine.mkv');
    setMovieFile(m, file);
    const id = addDownload(m, { state: 'imported', renamed: { 'other.mkv': [] } });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, searching: false });
    expect(fs.existsSync(file)).toBe(true);
  });

  it('finds a just-queued download’s torrent by its tag when it has no hash yet', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { state: 'queued', hash: null, tag: 'mediarr-7' });
    torrents = [
      { hash: 'other', tags: 'mediarr-6' },
      { hash: 'cafe', tags: 'extra, mediarr-7' },
    ];
    await blacklistDownload(id);
    expect(deleteCall()).toEqual({ hashes: 'cafe', deleteFiles: 'true' });
    expect(blocked()).toEqual([{ info_hash: 'cafe', title: RELEASE, reason: 'blacklisted by you' }]);
  });

  it('refuses while the download is being imported', async () => {
    const m = addMedia('movie');
    const file = makeFile('movie.mkv');
    setMovieFile(m, file);
    const id = addDownload(m, { state: 'importing' });
    await expect(blacklistDownload(id)).rejects.toMatchObject({ status: 409 });
    expect(download(id)).toBeDefined();
    expect(blocked()).toEqual([]);
    expect(fs.existsSync(file)).toBe(true);
    expect(calls).toEqual([]);
    expect(autoSearch).not.toHaveBeenCalled();
  });

  it('says a download that does not exist was not found', async () => {
    await expect(blacklistDownload(99)).rejects.toMatchObject({ status: 404 });
  });

  it('searches again only for the episodes whose files it deleted', async () => {
    const m = addMedia();
    const one = makeFile('E01.mkv');
    const two = makeFile('E02.mkv');
    addEpisode(m, 11, one);
    addEpisode(m, 12, two);
    const id = addDownload(m, { state: 'imported', episodeIds: [11, 12] });
    addDownload(m, { state: 'downloading', episodeIds: [12], title: 'Newer' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 1, searching: true });
    expect(fs.existsSync(one)).toBe(false);
    expect(fs.existsSync(two)).toBe(true);
    expect(episodes()).toEqual([
      { id: 11, has_file: 0 },
      { id: 12, has_file: 1 },
    ]);
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalledWith(m, { force: true, episodeIds: [11] }));
  });

  it('keeps a file shared by two episodes when one of them was replaced later', async () => {
    const m = addMedia();
    const file = makeFile('E01-E02.mkv');
    addEpisode(m, 11, file);
    addEpisode(m, 12, file);
    const id = addDownload(m, { state: 'imported', episodeIds: [11, 12] });
    addDownload(m, { state: 'queued', episodeIds: [12], title: 'Newer' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, searching: false });
    expect(fs.existsSync(file)).toBe(true);
  });

  it('keeps the row and block list unchanged when a file cannot be deleted', async () => {
    const m = addMedia();
    const one = makeFile('E01.mkv');
    const stuck = path.join(dir, 'E02.mkv');
    fs.mkdirSync(stuck); // a folder can't be removed as a file, like a file Windows has locked
    addEpisode(m, 11, one);
    addEpisode(m, 12, stuck);
    const id = addDownload(m, { state: 'imported', episodeIds: [11, 12] });
    await expect(blacklistDownload(id)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('E02.mkv') });
    expect(download(id)).toBeDefined();
    expect(blocked()).toEqual([]);
    expect(episodes()).toEqual([
      { id: 11, has_file: 0 }, // already deleted
      { id: 12, has_file: 1 },
    ]);
    expect(autoSearch).not.toHaveBeenCalled();
  });

  it('keeps everything when qBittorrent can’t be reached', async () => {
    const m = addMedia();
    const id = addDownload(m, { state: 'downloading', episodeIds: [11], renamed: { 'E01.mkv': [11] } });
    addEpisode(m, 11, path.join(dir, 'E01.mkv'));
    qbitDown = true;
    await expect(blacklistDownload(id)).rejects.toThrow(/qBittorrent/);
    expect(download(id)).toBeDefined();
    expect(blocked()).toEqual([]);
    expect(episodes()).toEqual([{ id: 11, has_file: 1 }]);
    expect(autoSearch).not.toHaveBeenCalled();
  });
});

describe('blocked releases', () => {
  it('lists a title’s blocked releases newest first, and unblocks one', async () => {
    const m = addMedia();
    await blacklistDownload(addDownload(m, { state: 'failed', title: 'First' }));
    await blacklistDownload(addDownload(m, { state: 'failed', title: 'Second' }));
    const list = listBlocked(m);
    expect(list.map((r) => r.title)).toEqual(['Second', 'First']);
    expect(list[0]).toEqual({ id: expect.any(Number), title: 'Second', reason: 'blacklisted by you', created_at: expect.any(String) });
    expect(unblock(list[0].id)).toBe(true);
    expect(blockedReleases(m).titles.has('second')).toBe(false);
    expect(listBlocked(m).map((r) => r.title)).toEqual(['First']);
    expect(unblock(list[0].id)).toBe(false);
  });
});
