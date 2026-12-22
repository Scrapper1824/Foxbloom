import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const autoSearch = vi.fn(async (..._args: unknown[]) => 0);
const queueSearch = (mediaId: number, episodeIds: number[]) => void autoSearch(mediaId, { force: true, ...(episodeIds.length ? { episodeIds } : {}) });
vi.mock('./grabber.js', () => ({ autoSearch, queueSearch }));
vi.mock('../playback/jobs.js', () => ({ queueMediaWork: vi.fn() }));

const dbm = await import('../db.js');
const { initDb, now } = dbm;
const { saveSettings } = await import('../settings.js');
const { blockedReleases, blockRelease, runImport } = await import('./downloads.js');
const { blacklistDownload, listBlocked, unblock } = await import('./blacklist.js');
const { planRenames } = await import('./fileSelection.js');
const { linkFiles } = await import('./scanner.js');

let dir: string;
const calls: { path: string; body: string }[] = [];
let torrents: Record<string, unknown>[];
let qbitDown: boolean;
/** Runs while qBittorrent is handling a delete, to change things under the caller's feet. */
let duringDelete: () => void;

beforeEach(() => {
  initDb(':memory:');
  saveSettings({ qbitUrl: 'http://qbit.test:8080', qbitUsername: 'admin', qbitPassword: 'pw' });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxbloom-blacklist-'));
  calls.length = 0;
  torrents = [];
  qbitDown = false;
  duringDelete = () => {};
  autoSearch.mockClear();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (qbitDown) throw new Error('connect ECONNREFUSED');
    const u = new URL(url);
    if (u.pathname.endsWith('/auth/login')) return new Response('Ok.', { headers: { 'set-cookie': 'SID=abc; path=/' } });
    const p = u.pathname.replace('/api/v2', '');
    calls.push({ path: p, body: String(init?.body ?? '') });
    if (p === '/torrents/info') return Response.json(torrents);
    if (p === '/torrents/delete') duringDelete();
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

function addDownload(mediaId: number, fields: { state: string; episodeIds?: number[]; hash?: string | null; tag?: string; renamed?: Record<string, number[]>; title?: string; imported?: string[]; createdAt?: string; updatedAt?: string; error?: string; selected?: boolean }): number {
  return Number(
    dbm.db
      .prepare(
        `INSERT INTO downloads (media_id, episode_ids, release_title, tag, qbit_hash, save_path, renamed, imported_files, state, created_at, updated_at, error, files_selected)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        mediaId,
        JSON.stringify(fields.episodeIds ?? []),
        fields.title ?? RELEASE,
        fields.tag ?? 'mediarr-1',
        fields.hash === undefined ? 'deadbeef' : fields.hash,
        dir,
        fields.renamed ? JSON.stringify(fields.renamed) : null,
        fields.imported ? JSON.stringify(fields.imported) : null,
        fields.state,
        fields.createdAt ?? now(),
        fields.updatedAt ?? now(),
        fields.error ?? null,
        fields.selected ? 1 : 0,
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
/** qBittorrent still has the torrent of the download being blacklisted. */
const listTorrent = () => (torrents = [{ hash: 'deadbeef', tags: 'mediarr-1' }]);
const deleteCall = () => {
  const c = calls.find((x) => x.path === '/torrents/delete');
  return c && Object.fromEntries(new URLSearchParams(c.body));
};

describe('blacklistDownload', () => {
  it('blacklists a downloading release: removes the torrent with its files, blocks it, searches again for its episodes', async () => {
    const m = addMedia();
    const id = addDownload(m, { state: 'downloading', episodeIds: [11], renamed: { 'E01.mkv': [11] } });
    addEpisode(m, 11, path.join(dir, 'E01.mkv')); // half-written file counted as one you have
    listTorrent();
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 0, searching: true });
    expect(deleteCall()).toEqual({ hashes: 'deadbeef', deleteFiles: 'true' });
    expect(blocked()).toEqual([{ info_hash: 'deadbeef', title: RELEASE, reason: 'blacklisted by you' }]);
    expect(download(id)).toBeUndefined();
    expect(episodes()).toEqual([{ id: 11, has_file: 0 }]);
    expect(history()).toEqual([{ event: 'removed', message: `Blacklisted "${RELEASE}". Looking for another release.` }]);
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalledWith(m, { force: true, episodeIds: [11] }));
  });

  it('blacklists a failed release without asking qBittorrent, and searches again', async () => {
    const m = addMedia();
    const id = addDownload(m, { state: 'failed', episodeIds: [11], hash: null });
    qbitDown = true;
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 0, searching: true });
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
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 1, keptFiles: 0, searching: true });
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
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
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
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(fs.existsSync(file)).toBe(true);
    expect(movie(m)).toEqual({ has_file: 1, file_path: file });
    expect(autoSearch).not.toHaveBeenCalled();
  });

  it('keeps a current file that this download did not put there', async () => {
    const m = addMedia('movie');
    const file = makeFile('mine.mkv');
    setMovieFile(m, file);
    const id = addDownload(m, { state: 'imported', renamed: { 'other.mkv': [] } });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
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
    const id = addDownload(m, { state: 'imported', episodeIds: [11, 12], imported: [one, two] });
    addDownload(m, { state: 'downloading', episodeIds: [12], title: 'Newer' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 1, keptFiles: 1, searching: true });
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
    const id = addDownload(m, { state: 'imported', episodeIds: [11, 12], imported: [file] });
    addDownload(m, { state: 'queued', episodeIds: [12], title: 'Newer' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(fs.existsSync(file)).toBe(true);
  });

  it('keeps the row and block list unchanged when a file cannot be deleted', async () => {
    const m = addMedia();
    const one = makeFile('E01.mkv');
    const stuck = path.join(dir, 'E02.mkv');
    fs.mkdirSync(stuck); // a folder can't be removed as a file, like a file Windows has locked
    addEpisode(m, 11, one);
    addEpisode(m, 12, stuck);
    const id = addDownload(m, { state: 'imported', episodeIds: [11, 12], imported: [one, stuck] });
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
  it('keeps a newer file for an episode the later download only names in its renamed list', async () => {
    const m = addMedia();
    const file = makeFile('E12.mkv');
    addEpisode(m, 12, file);
    const id = addDownload(m, { state: 'imported', episodeIds: [12] });
    addDownload(m, { state: 'imported', renamed: { 'E12.mkv': [12] }, title: 'Newer' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(fs.existsSync(file)).toBe(true);
  });

  it('keeps the file of an older download that finished after this one', async () => {
    const m = addMedia('movie');
    const file = makeFile('Title (2022).mkv');
    setMovieFile(m, file);
    addDownload(m, { state: 'imported', title: 'Older', updatedAt: '2026-10-02T00:00:00.000Z' });
    const id = addDownload(m, { state: 'imported', updatedAt: '2026-10-01T00:00:00.000Z' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(fs.existsSync(file)).toBe(true);
  });

  it('refuses when the import starts while qBittorrent is being asked', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { state: 'downloading' });
    listTorrent();
    duringDelete = () => dbm.db.prepare("UPDATE downloads SET state = 'importing' WHERE id = ?").run(id);
    await expect(blacklistDownload(id)).rejects.toMatchObject({ status: 409 });
    expect(download(id)).toBeDefined();
    expect(blocked()).toEqual([]);
    expect(autoSearch).not.toHaveBeenCalled();
  });

  it('blocks and searches once when clicked twice', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { state: 'downloading' });
    const [first, second] = await Promise.allSettled([blacklistDownload(id), blacklistDownload(id)]);
    expect([first.status, second.status].sort()).toEqual(['fulfilled', 'rejected']);
    expect(blocked()).toHaveLength(1);
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalled());
    expect(autoSearch).toHaveBeenCalledTimes(1);
  });

  it('keeps everything when the library folder isn’t there (an unplugged drive)', async () => {
    const m = addMedia('movie');
    const root = path.join(dir, 'unplugged');
    const file = path.join(root, 'Title (2022)', 'movie.mkv');
    dbm.db.prepare('UPDATE media SET root_folder = ? WHERE id = ?').run(root, m);
    setMovieFile(m, file);
    const id = addDownload(m, { state: 'imported', imported: [file] });
    await expect(blacklistDownload(id)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('movie.mkv') });
    expect(download(id)).toBeDefined();
    expect(blocked()).toEqual([]);
    expect(movie(m)).toEqual({ has_file: 1, file_path: file });
    expect(autoSearch).not.toHaveBeenCalled();
  });

  it('forgets a file that is already gone, without counting it as deleted, and searches again', async () => {
    const m = addMedia();
    const file = path.join(dir, 'E11.mkv');
    addEpisode(m, 11, file);
    const id = addDownload(m, { state: 'imported', episodeIds: [11] });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 0, searching: true });
    expect(episodes()).toEqual([{ id: 11, has_file: 0 }]);
    expect(history()).toEqual([{ event: 'removed', message: `Blacklisted "${RELEASE}". Looking for another release.` }]);
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalledWith(m, { force: true, episodeIds: [11] }));
  });

  it('deletes every file a pack was recorded as importing, whatever its id lists say', async () => {
    const m = addMedia();
    const one = makeFile('E11.mkv');
    const two = makeFile('E12.mkv');
    addEpisode(m, 11, one);
    addEpisode(m, 12, two);
    const id = addDownload(m, { state: 'imported', renamed: { 'E12.mkv': [12] }, imported: [one, two] });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 2, keptFiles: 0, searching: true });
    expect(fs.existsSync(one) || fs.existsSync(two)).toBe(false);
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalledWith(m, { force: true, episodeIds: [11, 12] }));
  });

  it('leaves the files an old pack row can’t name', async () => {
    const m = addMedia();
    const one = makeFile('E11.mkv');
    const two = makeFile('E12.mkv');
    addEpisode(m, 11, one);
    addEpisode(m, 12, two);
    const id = addDownload(m, { state: 'imported', episodeIds: [11, 12], renamed: { 'E12.mkv': [12] } });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 1, keptFiles: 1, searching: true });
    expect(fs.existsSync(one)).toBe(true);
    expect(fs.existsSync(two)).toBe(false);
  });

  it('deletes nothing for an old pack row that names no files', async () => {
    const m = addMedia();
    const one = makeFile('E11.mkv');
    addEpisode(m, 11, one);
    const id = addDownload(m, { state: 'imported', episodeIds: [11, 12] });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(fs.existsSync(one)).toBe(true);
  });

  it('removes the torrent a failed download left in qBittorrent', async () => {
    const id = addDownload(addMedia('movie'), { state: 'failed' });
    listTorrent();
    await blacklistDownload(id);
    expect(deleteCall()).toEqual({ hashes: 'deadbeef', deleteFiles: 'true' });
  });

  it('blacklists a failed download even when qBittorrent can’t be reached', async () => {
    const id = addDownload(addMedia('movie'), { state: 'failed' });
    qbitDown = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 0, searching: true });
    expect(warn).toHaveBeenCalledOnce();
    expect(blocked()).toHaveLength(1);
    warn.mockRestore();
  });

  it('records which files an import placed', async () => {
    const m = addMedia('movie');
    const source = makeFile('Title.2022.1080p.mkv');
    const id = addDownload(m, { state: 'downloading' });
    const row = { ...(download(id) as import('../db.js').DownloadRow), content_path: source };
    await runImport({ ...row, torrent_files: JSON.stringify([path.basename(source)]) });
    const saved = download(id) as { state: string; imported_files: string };
    expect(saved.state).toBe('imported');
    expect(JSON.parse(saved.imported_files)).toEqual([(movie(m) as { file_path: string }).file_path]);
  });
});

describe('a torrent whose file names a newer download may be using', () => {
  const deleteFiles = () => deleteCall()?.deleteFiles;
  beforeEach(listTorrent);

  it('can happen while both are active: a name is only taken once the file is on disk', () => {
    const m = addMedia('movie');
    const files = [{ index: 0, name: 'x/Title.2022.1080p.mkv', size: 1e9, priority: 1 }];
    const plan = () => planRenames(dbm.getMedia(m)!, { episode_ids: '[]', release_title: 'Title.2022.1080p', select_files: 0, save_path: path.join(dir, 'Title (2022)') }, files);
    const first = Object.keys(plan().targets); // its file isn't written yet
    expect(Object.keys(plan().targets)).toEqual(first); // so a second download is given the same one
    expect(first).toHaveLength(1);
  });

  it.each(['failed', 'downloading'])('keeps the files of a %s download when a later one covers its episode', async (state) => {
    const m = addMedia();
    const id = addDownload(m, { state, episodeIds: [11] });
    addDownload(m, { state: 'downloading', episodeIds: [11], title: 'Newer' });
    await blacklistDownload(id);
    expect(deleteFiles()).toBe('false');
  });

  it('keeps the files of a movie download when there is a later one', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { state: 'failed' });
    addDownload(m, { state: 'queued', title: 'Newer' });
    await blacklistDownload(id);
    expect(deleteFiles()).toBe('false');
  });

  it('keeps the files when a later download imported one of its paths', async () => {
    const m = addMedia();
    const id = addDownload(m, { state: 'failed', episodeIds: [11], renamed: { 'E11.mkv': [11] } });
    addDownload(m, { state: 'imported', episodeIds: [12], imported: [path.join(dir, 'E11.mkv')], title: 'Newer' });
    await blacklistDownload(id);
    expect(deleteFiles()).toBe('false');
  });

  it('keeps the files when it can’t tell which episodes they are and there is a later download', async () => {
    const m = addMedia();
    const id = addDownload(m, { state: 'failed' });
    addDownload(m, { state: 'imported', episodeIds: [12], title: 'Newer' });
    await blacklistDownload(id);
    expect(deleteFiles()).toBe('false');
  });

  it('keeps the files when an older download finished after this one was grabbed', async () => {
    const m = addMedia('movie');
    addDownload(m, { state: 'imported', title: 'Older', updatedAt: '2026-10-02T00:00:00.000Z' });
    const id = addDownload(m, { state: 'downloading', createdAt: '2026-10-01T00:00:00.000Z' });
    await blacklistDownload(id);
    expect(deleteFiles()).toBe('false');
  });

  it('still removes the files when the later download is for other episodes', async () => {
    const m = addMedia();
    const id = addDownload(m, { state: 'downloading', episodeIds: [11] });
    addDownload(m, { state: 'downloading', episodeIds: [12], title: 'Newer', selected: true });
    await blacklistDownload(id);
    expect(deleteFiles()).toBe('true');
  });

  it('goes on counting the newer download’s file as one you have', async () => {
    const m = addMedia();
    const file = makeFile('E11.mkv');
    addEpisode(m, 11, file);
    addEpisode(m, 12, path.join(dir, 'E12.mkv')); // half-written by the blacklisted pack alone
    const id = addDownload(m, { state: 'downloading', episodeIds: [11, 12], renamed: { 'E11.mkv': [11], 'E12.mkv': [12] } });
    addDownload(m, { state: 'imported', episodeIds: [11], imported: [file], title: 'Newer' });
    await blacklistDownload(id);
    expect(episodes()).toEqual([
      { id: 11, has_file: 1 },
      { id: 12, has_file: 0 },
    ]);
  });
});

describe('partial files left when qBittorrent keeps a torrent’s files', () => {
  /** A running pack of E01-E03, half-written, and a later download for E01 alone. */
  function packWithLaterEpisode(state: string) {
    const m = addMedia();
    const files = [1, 2, 3].map((n) => makeFile(`E0${n}.mkv`));
    files.forEach((f, i) => addEpisode(m, i + 1, f));
    const id = addDownload(m, { state, episodeIds: [1, 2, 3], renamed: { 'E01.mkv': [1], 'E02.mkv': [2], 'E03.mkv': [3] } });
    addDownload(m, { state: 'downloading', episodeIds: [1], title: 'Newer', selected: true });
    listTorrent();
    return { m, id, files };
  }
  const onDisk = (files: string[]) => files.map((f) => fs.existsSync(f));

  it.each(['downloading', 'failed'])('deletes the %s pack’s own files that no later download has', async (state) => {
    const { id, files } = packWithLaterEpisode(state);
    await blacklistDownload(id);
    expect(deleteCall()?.deleteFiles).toBe('false');
    expect(onDisk(files)).toEqual([true, false, false]);
    expect(episodes()).toContainEqual({ id: 2, has_file: 0 });
    expect(episodes()).toContainEqual({ id: 3, has_file: 0 });
  });

  it('deletes a movie’s partial file when the later download uses another name', async () => {
    const m = addMedia('movie');
    const partial = makeFile('old.mkv');
    const id = addDownload(m, { state: 'downloading', renamed: { 'old.mkv': [] } });
    addDownload(m, { state: 'downloading', renamed: { 'new.mkv': [] }, title: 'Newer', selected: true });
    listTorrent();
    await blacklistDownload(id);
    expect(fs.existsSync(partial)).toBe(false);
  });

  it.each([
    ['has no file names yet', undefined],
    ['names the same path', { 'old.mkv': [] as number[] }],
  ])('keeps a movie’s file when the later download %s', async (_, renamed) => {
    const m = addMedia('movie');
    const file = makeFile('old.mkv');
    const id = addDownload(m, { state: 'downloading', renamed: { 'old.mkv': [] } });
    addDownload(m, { state: 'queued', renamed, title: 'Newer', selected: !!renamed });
    listTorrent();
    await blacklistDownload(id);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('deletes nothing for a failed download whose torrent couldn’t be removed', async () => {
    const { id, files } = packWithLaterEpisode('failed');
    qbitDown = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await blacklistDownload(id);
    expect(onDisk(files)).toEqual([true, true, true]);
    warn.mockRestore();
  });

  it('carries on when one of the files can’t be deleted', async () => {
    const { id, files } = packWithLaterEpisode('downloading');
    fs.rmSync(files[1]);
    fs.mkdirSync(files[1]); // can't be removed as a file
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await blacklistDownload(id);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('E02.mkv'));
    expect(fs.existsSync(files[2])).toBe(false);
    expect(download(id)).toBeUndefined();
    warn.mockRestore();
  });

  it('deletes nothing once the row is being imported', async () => {
    const { id, files } = packWithLaterEpisode('downloading');
    duringDelete = () => dbm.db.prepare("UPDATE downloads SET state = 'importing' WHERE id = ?").run(id);
    await expect(blacklistDownload(id)).rejects.toMatchObject({ status: 409 });
    expect(onDisk(files)).toEqual([true, true, true]);
  });

  it('still blacklists when the background check marks the row failed during the removal', async () => {
    const { id, files } = packWithLaterEpisode('downloading');
    duringDelete = () => dbm.db.prepare("UPDATE downloads SET state = 'failed' WHERE id = ?").run(id);
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 0, searching: true });
    expect(download(id)).toBeUndefined();
    expect(onDisk(files)).toEqual([true, false, false]);
  });

  it.each(['failed', 'downloading'])('leaves the paths alone when the %s pack’s torrent is no longer in qBittorrent', async (state) => {
    const { id, files } = packWithLaterEpisode(state);
    torrents = []; // long gone: E02 may be a complete file something else put there
    await blacklistDownload(id);
    expect(onDisk(files)).toEqual([true, true, true]);
    expect(download(id)).toBeUndefined();
  });

  it('checks again before each try, as a newer download may have been given the name meanwhile', async () => {
    const { m, id, files } = packWithLaterEpisode('downloading');
    const rm = fsp.rm;
    let busy = true;
    const spy = vi.spyOn(fsp, 'rm').mockImplementation(async (file, options) => {
      if (busy && file === files[1]) {
        busy = false;
        addDownload(m, { state: 'downloading', episodeIds: [3], title: 'Newest', selected: true });
        throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      }
      return rm(file, options);
    });
    await blacklistDownload(id);
    spy.mockRestore();
    expect(onDisk(files)).toEqual([true, false, true]);
  });

  it('deletes a movie’s partial file when the later download got no clean names', async () => {
    const m = addMedia('movie');
    const partial = makeFile('old.mkv');
    const id = addDownload(m, { state: 'downloading', renamed: { 'old.mkv': [] } });
    addDownload(m, { state: 'downloading', renamed: {}, selected: true, title: 'Newer' });
    listTorrent();
    await blacklistDownload(id);
    expect(fs.existsSync(partial)).toBe(false);
  });

  it('never deletes what a later download whose import failed may have placed', async () => {
    const m = addMedia('movie');
    const file = makeFile('Title (2022).mkv');
    setMovieFile(m, file);
    const id = addDownload(m, { state: 'imported', imported: [file] });
    addDownload(m, { state: 'failed', error: 'Import failed: disk full', title: 'Newer' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(fs.existsSync(file)).toBe(true);
  });
});

describe.each(['failed', 'downloading'])('a %s download next to others that may have put files at its paths', (state) => {
  const NAME = 'Title (2022) [1080p].mkv';
  const OLD = '2026-10-01T00:00:00.000Z';
  beforeEach(listTorrent);

  it('keeps a finished movie whose download never recorded where it went', async () => {
    const m = addMedia('movie');
    const file = makeFile(NAME);
    const id = addDownload(m, { state, renamed: { [NAME]: [] } });
    // The partial file held the name, so this one got none and its import replaced the file there.
    addDownload(m, { state: 'imported', renamed: {}, selected: true, title: 'Newer' });
    setMovieFile(m, file);
    await blacklistDownload(id);
    expect(deleteCall()?.deleteFiles).toBe('false');
    expect(fs.existsSync(file)).toBe(true);
    expect(movie(m)).toEqual({ has_file: 1, file_path: file });
  });

  it('deletes a movie’s partial file when the later import is recorded elsewhere', async () => {
    const m = addMedia('movie');
    const partial = makeFile(NAME);
    const file = makeFile('Title (2022) [2160p].mkv');
    setMovieFile(m, file);
    const id = addDownload(m, { state, renamed: { [NAME]: [] } });
    addDownload(m, { state: 'imported', imported: [file], title: 'Newer' });
    await blacklistDownload(id);
    expect(fs.existsSync(partial)).toBe(false);
    expect(fs.existsSync(file)).toBe(true);
    expect(movie(m)).toEqual({ has_file: 1, file_path: file });
  });

  it.each([
    ['imported and says nothing about its episodes', { state: 'imported', renamed: {} }],
    ['imported and names only some of its files', { state: 'imported', episodeIds: [1], renamed: { 'E01.mkv': [1] } }],
    ['failed to import and names only some of its files', { state: 'failed', error: 'Import failed: disk full', episodeIds: [1], renamed: { 'E01.mkv': [1] } }],
    ['being imported and names only some of its files', { state: 'importing', episodeIds: [1], renamed: { 'E01.mkv': [1] } }],
    ['still waiting for its file names', { state: 'downloading', episodeIds: [1] }],
  ])('keeps a show’s files when a later download is %s', async (_, later) => {
    const m = addMedia();
    const files = [1, 2].map((n) => makeFile(`E0${n}.mkv`));
    files.forEach((f, i) => addEpisode(m, i + 1, f));
    const id = addDownload(m, { state, episodeIds: [2], renamed: { 'E02.mkv': [2] } });
    addDownload(m, { ...later, title: 'Newer' });
    await blacklistDownload(id);
    expect(deleteCall()?.deleteFiles).toBe('false');
    expect(files.map((f) => fs.existsSync(f))).toEqual([true, true]);
    if (later.state !== 'downloading') expect(episodes()).toContainEqual({ id: 2, has_file: 1 });
  });

  it('deletes a show’s own partial files when every later download says where its files are', async () => {
    const m = addMedia();
    const files = [1, 2].map((n) => makeFile(`E0${n}.mkv`));
    files.forEach((f, i) => addEpisode(m, i + 1, f));
    const id = addDownload(m, { state, episodeIds: [1, 2], renamed: { 'E01.mkv': [1], 'E02.mkv': [2] } });
    addDownload(m, { state: 'imported', episodeIds: [1], imported: [files[0]], title: 'Newer' });
    await blacklistDownload(id);
    expect(files.map((f) => fs.existsSync(f))).toEqual([true, false]);
    expect(episodes()).toEqual([
      { id: 1, has_file: 1 },
      { id: 2, has_file: 0 },
    ]);
  });

  it.each(['importing', 'downloading'])('keeps the file of an older download that is still %s under the same name', async (older) => {
    const m = addMedia('movie');
    const file = makeFile(NAME); // both were named before either wrote it, and the older one finished it
    addDownload(m, { state: older, renamed: { [NAME]: [] }, selected: true, tag: 'mediarr-0', hash: 'cafe', title: 'Older', updatedAt: OLD });
    const id = addDownload(m, { state, renamed: { [NAME]: [] } });
    await blacklistDownload(id);
    expect(deleteCall()).toEqual({ hashes: 'deadbeef', deleteFiles: 'false' });
    expect(fs.existsSync(file)).toBe(true);
  });

  it('leaves the torrent alone when it was grabbed again for a newer download', async () => {
    const m = addMedia('movie');
    const file = makeFile(NAME);
    const id = addDownload(m, { state, renamed: { [NAME]: [] } });
    const again = addDownload(m, { state: 'downloading', tag: 'mediarr-2', renamed: { [NAME]: [] }, selected: true });
    torrents = [{ hash: 'deadbeef', tags: 'mediarr-2' }];
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 0, searching: true });
    expect(deleteCall()).toBeUndefined();
    expect(fs.existsSync(file)).toBe(true);
    expect(download(again)).toBeDefined();
    expect(download(id)).toBeUndefined();
    expect(blocked()).toEqual([{ info_hash: 'deadbeef', title: RELEASE, reason: 'blacklisted by you' }]);
  });
});

describe.each(['failed', 'downloading'])('a %s download next to one that has no file names yet', (state) => {
  const EPISODES = ['Title (2022)/Title - S01E01.mkv', 'Title (2022)/Title - S01E02.mkv'];
  const MOVIE = 'Title (2022)/Title (2022) [1080p].mkv';
  const OTHER = { state: 'downloading', hash: 'cafe', tag: 'mediarr-2', title: 'Other' };
  const other = (qbitState: string) => ({ hash: 'cafe', tags: 'mediarr-2', state: qbitState });

  /** Half-written files in the title's folder, which qBittorrent deletes along with the torrent when asked to. */
  function partials(names: string[]) {
    fs.mkdirSync(path.join(dir, 'Title (2022)'));
    const files = names.map(makeFile);
    duringDelete = () => {
      if (deleteCall()?.deleteFiles === 'true') for (const f of files) fs.rmSync(f);
    };
    return files;
  }
  const onDisk = (files: string[]) => files.map((f) => fs.existsSync(f));
  const scan = (m: number) => linkFiles(dbm.getMedia(m)!);

  function pack(otherEpisodes: number[], order: 'older' | 'newer' = 'newer') {
    const m = addMedia();
    [1, 2].forEach((id) => addEpisode(m, id, null));
    const files = partials(EPISODES);
    if (order === 'older') addDownload(m, { ...OTHER, episodeIds: otherEpisodes });
    const id = addDownload(m, { state, episodeIds: [1, 2], renamed: { [EPISODES[0]]: [1], [EPISODES[1]]: [2] } });
    if (order === 'newer') addDownload(m, { ...OTHER, episodeIds: otherEpisodes });
    return { m, id, files };
  }

  it.each([
    ['newer', 'metaDL', [31]],
    ['older', 'forcedMetaDL', [31]],
    ['newer', 'metaDL', [1]],
  ] as const)('removes a show’s partial files when the %s one is still in %s (episodes %j)', async (order, qbitState, ids) => {
    const { m, id, files } = pack([...ids], order);
    torrents = [...listTorrent(), other(qbitState)];
    await blacklistDownload(id);
    expect(onDisk(files)).toEqual([false, false]);
    expect(await scan(m)).toBe(0);
  });

  it('removes a movie’s partial file when the other is still fetching metadata', async () => {
    const m = addMedia('movie');
    const files = partials([MOVIE]);
    const id = addDownload(m, { state, renamed: { [MOVIE]: [] } });
    addDownload(m, OTHER);
    torrents = [...listTorrent(), other('metaDL')];
    await blacklistDownload(id);
    expect(onDisk(files)).toEqual([false]);
    expect(await scan(m)).toBe(0);
  });

  it.each([
    ['has its metadata', [{ hash: 'cafe', tags: 'mediarr-2', state: 'downloading' }]],
    ['isn’t in qBittorrent’s list', []],
  ])('keeps the files when the other %s', async (_, others) => {
    const { id, files } = pack([31]);
    torrents = [...listTorrent(), ...others];
    await blacklistDownload(id);
    expect(deleteCall()?.deleteFiles).toBe('false');
    expect(onDisk(files)).toEqual([true, true]);
  });

  it.each([
    ['failed to import', { state: 'failed', error: 'Import failed: No video files found in download' }],
    ['was imported before files were recorded', { state: 'imported' }],
  ])('removes a show’s partial files next to a later one that %s', async (_, later) => {
    const { m, id, files } = pack([31]);
    dbm.db.prepare('DELETE FROM downloads WHERE id != ?').run(id);
    addDownload(m, { ...later, episodeIds: [2], title: 'Later', tag: 'mediarr-3', hash: 'f00d' });
    listTorrent();
    await blacklistDownload(id);
    expect(deleteCall()?.deleteFiles).toBe('false');
    expect(onDisk(files)).toEqual([false, false]);
    expect(await scan(m)).toBe(0);
  });

  it('keeps what a later failed import had placed: the library records it, or the download names it', async () => {
    const { m, id, files } = pack([31]);
    dbm.db.prepare('DELETE FROM downloads WHERE id != ?').run(id);
    dbm.db.prepare('UPDATE episodes SET has_file = 1, file_path = ? WHERE id = 1').run(files[0]);
    addDownload(m, { state: 'failed', error: 'Import failed: disk full', renamed: { [EPISODES[1]]: [2] }, title: 'Later', tag: 'mediarr-3', hash: 'f00d' });
    listTorrent();
    await blacklistDownload(id);
    expect(onDisk(files)).toEqual([true, true]);
    expect(episodes()).toContainEqual({ id: 1, has_file: 1 });
  });

  it('removes a movie’s partial file when a later silent import has its file elsewhere', async () => {
    const m = addMedia('movie');
    const files = partials([MOVIE]);
    const finished = makeFile('finished.mkv');
    setMovieFile(m, finished);
    const id = addDownload(m, { state, renamed: { [MOVIE]: [] } });
    addDownload(m, { state: 'imported', title: 'Later', tag: 'mediarr-3', hash: 'f00d' });
    listTorrent();
    await blacklistDownload(id);
    expect(onDisk([...files, finished])).toEqual([false, true]);
  });

  it('keeps a file the other is given while its torrent is being removed', async () => {
    const { m, id, files } = pack([31]);
    addDownload(m, { state: 'downloading', episodeIds: [1], tag: 'mediarr-3', title: 'Named', selected: true }); // so qBittorrent keeps the files
    torrents = [...listTorrent(), other('metaDL')];
    duringDelete = () => dbm.db.prepare("UPDATE downloads SET files_selected = 1, renamed = ? WHERE tag = 'mediarr-2'").run(JSON.stringify({ [EPISODES[1]]: [2] }));
    await blacklistDownload(id);
    expect(onDisk(files)).toEqual([true, true]);
  });
});

describe.each(['failed', 'downloading'])('a %s download whose torrent lost its tag in qBittorrent', (state) => {
  it.each(['', 'mine, mediarr-99'])('still removes it when its tags (%j) are no other download’s', async (tags) => {
    const id = addDownload(addMedia('movie'), { state });
    torrents = [{ hash: 'DEADBEEF', tags }];
    await blacklistDownload(id);
    expect(deleteCall()).toEqual({ hashes: 'DEADBEEF', deleteFiles: 'true' });
  });

  it('leaves it alone when a download in flight has the same torrent', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { state });
    addDownload(m, { state: 'downloading', tag: 'mediarr-2' });
    torrents = [{ hash: 'deadbeef', tags: '' }];
    await blacklistDownload(id);
    expect(deleteCall()).toBeUndefined();
  });

  it('leaves it alone when one of its tags is another download’s, of any title', async () => {
    const id = addDownload(addMedia('movie'), { state });
    addDownload(addMedia(), { state: 'failed', tag: 'mediarr-2', hash: null });
    torrents = [{ hash: 'deadbeef', tags: 'mine, mediarr-2' }];
    await blacklistDownload(id);
    expect(deleteCall()).toBeUndefined();
  });
});

describe('an imported show next to other downloads', () => {
  it('keeps the file when a later import says nothing about its episodes', async () => {
    const m = addMedia();
    const file = makeFile('E11.mkv');
    addEpisode(m, 11, file);
    const id = addDownload(m, { state: 'imported', episodeIds: [11], renamed: { 'E11.mkv': [11] } });
    addDownload(m, { state: 'imported', renamed: {}, title: 'Newer' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(fs.existsSync(file)).toBe(true);
  });

  it('still deletes its file while an older download for the episode is running', async () => {
    const m = addMedia();
    const file = makeFile('E11.mkv');
    addEpisode(m, 11, file);
    addDownload(m, { state: 'downloading', episodeIds: [11], title: 'Older' });
    const id = addDownload(m, { state: 'imported', episodeIds: [11], imported: [file] });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 1, keptFiles: 0, searching: true });
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('blocked releases', () => {
  it('keeps one entry for a release already blocked when it stalled, so unblocking frees it', async () => {
    const m = addMedia('movie');
    blockRelease(m, 'DEADBEEF', RELEASE, 'stopped downloading');
    await blacklistDownload(addDownload(m, { state: 'failed' }));
    expect(blocked()).toEqual([{ info_hash: 'deadbeef', title: RELEASE, reason: 'blacklisted by you' }]);
    expect(unblock(listBlocked(m)[0].id)).toBe(true);
    expect(blockedReleases(m)).toEqual({ hashes: new Map(), titles: new Map() });
  });

  it('unblocks older duplicates of the same release too, and nothing else', () => {
    const m = addMedia('movie');
    blockRelease(m, 'aaaa', 'Étoile.Release', 'stopped downloading');
    blockRelease(m, null, ' étoile.release ', 'blacklisted by you');
    blockRelease(m, 'aaaa', 'Renamed.Release', 'stopped downloading');
    blockRelease(m, null, 'Other', 'blacklisted by you');
    expect(unblock(listBlocked(m).find((r) => r.title === 'Étoile.Release')!.id)).toBe(true);
    expect(listBlocked(m).map((r) => r.title)).toEqual(['Other']);
  });

  it('lists a title’s blocked releases newest first, and unblocks one', async () => {
    const m = addMedia();
    await blacklistDownload(addDownload(m, { state: 'failed', title: 'First', hash: 'f1' }));
    await blacklistDownload(addDownload(m, { state: 'failed', title: 'Second', hash: 'f2' }));
    const list = listBlocked(m);
    expect(list.map((r) => r.title)).toEqual(['Second', 'First']);
    expect(list[0]).toEqual({ id: expect.any(Number), title: 'Second', reason: 'blacklisted by you', created_at: expect.any(String) });
    expect(unblock(list[0].id)).toBe(true);
    expect(blockedReleases(m).titles.has('second')).toBe(false);
    expect(listBlocked(m).map((r) => r.title)).toEqual(['First']);
    expect(unblock(list[0].id)).toBe(false);
  });
});

/** A file last written days before the download was grabbed: the owner's own copy. */
const OLD_FILE = new Date('2020-01-01T00:00:00.000Z');
const HOUR = 3600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** A file in the title's own folder, as the importer leaves it. */
function placed(...parts: string[]): string {
  const full = path.join(dir, 'Title (2022)', ...parts);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, 'video');
  return full;
}

describe('an imported row from before the files were recorded, which names none', () => {
  it('keeps the owner’s own file that the library scan linked', async () => {
    const m = addMedia('movie');
    const file = placed('my own bluray rip.mkv');
    expect(await linkFiles(dbm.getMedia(m)!)).toBe(1);
    const id = addDownload(m, { state: 'imported' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(fs.existsSync(file)).toBe(true);
    expect(movie(m)).toEqual({ has_file: 1, file_path: file });
  });

  it.each(['Title (2022).mkv', 'Title (2022) [1080p].mkv', 'title (2022) [2160p].MP4'])('deletes a movie with the importer’s name (%s)', async (name) => {
    const m = addMedia('movie');
    const file = placed(name);
    setMovieFile(m, file);
    await expect(blacklistDownload(addDownload(m, { state: 'imported' }))).resolves.toEqual({ deletedFiles: 1, keptFiles: 0, searching: true });
    expect(fs.existsSync(file)).toBe(false);
  });

  it.each([
    ['another name', ['Title (2022) [Remux].mkv']],
    ['the importer’s name in a folder of the owner’s', ['Backup', 'Title (2022).mkv']],
  ])('keeps a movie with %s', async (_, parts) => {
    const m = addMedia('movie');
    const file = placed(...parts);
    setMovieFile(m, file);
    await expect(blacklistDownload(addDownload(m, { state: 'imported' }))).resolves.toMatchObject({ deletedFiles: 0, keptFiles: 1 });
    expect(fs.existsSync(file)).toBe(true);
  });

  it.each([
    ['Title (2022) - S01E11 - Pilot.mkv', true],
    ['Title (2022) - S01E11.mkv', true],
    ['Title (2022) - S01E11 - Someone’s rip.mkv', false],
    ['Title (2022) - S01E12.mkv', false],
  ])('for one episode, %s: deleted %s', async (name, deleted) => {
    const m = addMedia();
    const file = placed('Season 01', name);
    addEpisode(m, 11, file);
    dbm.db.prepare("UPDATE episodes SET title = 'Pilot' WHERE id = 11").run();
    await blacklistDownload(addDownload(m, { state: 'imported', episodeIds: [11] }));
    expect(fs.existsSync(file)).toBe(!deleted);
  });

  it('keeps it when the drive doesn’t say when the file was created', async () => {
    const m = addMedia('movie');
    const file = placed('Title (2022).mkv');
    setMovieFile(m, file);
    const real = fs.statSync;
    const spy = vi.spyOn(fs, 'statSync').mockImplementation(((p: string) => Object.assign(real(p), { birthtimeMs: 0 })) as typeof fs.statSync);
    syncBuiltinESMExports();
    await expect(blacklistDownload(addDownload(m, { state: 'imported' }))).resolves.toMatchObject({ deletedFiles: 0, keptFiles: 1 });
    spy.mockRestore();
    syncBuiltinESMExports();
    expect(fs.existsSync(file)).toBe(true);
  });
});

describe.each([
  ['recorded', (file: string) => ({ imported: [file] })],
  ['named', (file: string) => ({ renamed: { [path.relative(dir, file)]: [] as number[] } })],
  ['guessed', () => ({})],
])('an imported file that was %s', (_, how) => {
  const NAME = 'Title (2022) [1080p].mkv';

  it('is kept when it was created after the import: the owner replaced it', async () => {
    const m = addMedia('movie');
    const file = placed(NAME);
    setMovieFile(m, file);
    const id = addDownload(m, { state: 'imported', ...how(file), createdAt: ago(2 * HOUR), updatedAt: ago(HOUR) });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(fs.existsSync(file)).toBe(true);
    expect(movie(m)).toEqual({ has_file: 1, file_path: file });
    expect(blocked()).toHaveLength(1);
  });

  it.each([
    ['copied over it', (own: string, file: string) => fs.copyFileSync(own, file)],
    ['moved over it', (own: string, file: string) => fs.renameSync(own, file)],
  ])('is kept when the owner’s older file was %s', async (_how, replace) => {
    const m = addMedia('movie');
    const file = placed(NAME);
    const own = makeFile('own.mkv');
    fs.utimesSync(own, OLD_FILE, OLD_FILE);
    replace(own, file); // Windows keeps the creation time of the file that was there, or brings the owner's
    fs.utimesSync(file, OLD_FILE, OLD_FILE); // other systems date a copy today
    setMovieFile(m, file);
    const id = addDownload(m, { state: 'imported', ...how(file) });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(fs.existsSync(file)).toBe(true);
  });
});

describe('a real import, blacklisted', () => {
  it.each(['same drive', 'copied across drives'])('deletes what it placed (%s)', async (how) => {
    const m = addMedia('movie');
    const source = makeFile('Title.2022.1080p.mkv');
    const id = addDownload(m, { state: 'downloading' });
    const rename = fsp.rename;
    const spy = vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      if (how !== 'same drive') throw Object.assign(new Error('cross-device'), { code: 'EXDEV' });
      return rename(from, to);
    });
    await runImport({ ...(download(id) as import('../db.js').DownloadRow), content_path: source, torrent_files: JSON.stringify([path.basename(source)]) });
    spy.mockRestore();
    const file = (movie(m) as { file_path: string }).file_path;
    expect(fs.existsSync(file)).toBe(true);
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 1, keptFiles: 0, searching: true });
    expect(fs.existsSync(file)).toBe(false);
  });

  it('keeps the time it finished when the file names arrive late', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { state: 'downloading', updatedAt: ago(HOUR) });
    const { prepareFiles } = await import('./fileSelection.js');
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).includes('/auth/login')) return new Response('Ok.', { headers: { 'set-cookie': 'SID=abc; path=/' } });
      if (String(url).includes('/torrents/files')) return Response.json([{ index: 0, name: 'a.mkv', size: 1, priority: 1 }]);
      // Imported while qBittorrent was being asked to rename.
      dbm.db.prepare("UPDATE downloads SET state = 'imported' WHERE id = ?").run(id);
      return new Response('');
    });
    const before = (download(id) as { updated_at: string }).updated_at;
    await prepareFiles(id);
    expect((download(id) as { updated_at: string }).updated_at).toBe(before);
  });
});

describe('what an imported row searches for', () => {
  it('searches for the covered episodes that have no file, never for ones that do', async () => {
    const m = addMedia();
    addEpisode(m, 11, null); // the library scan already noticed its file is gone
    addEpisode(m, 12, makeFile('mine.mkv'));
    addEpisode(m, 13, path.join(dir, 'gone.mkv')); // not noticed yet
    addEpisode(m, 14, null); // not this download's
    const id = addDownload(m, { state: 'imported', episodeIds: [11, 12, 13] });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: true });
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalledWith(m, { force: true, episodeIds: [11, 13] }));
    expect(episodes()).toContainEqual({ id: 13, has_file: 0 });
    expect(episodes()).toContainEqual({ id: 12, has_file: 1 });
  });

  it('searches for a movie that has no file any more', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { state: 'imported', imported: [path.join(dir, 'gone.mkv')] });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 0, searching: true });
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalledWith(m, { force: true }));
  });

  it('never takes a file on an unplugged drive for a missing one', async () => {
    const m = addMedia();
    dbm.db.prepare('UPDATE media SET root_folder = ? WHERE id = ?').run(path.join(dir, 'unplugged'), m);
    addEpisode(m, 11, path.join(dir, 'unplugged', 'Title (2022)', 'mine.mkv'));
    const id = addDownload(m, { state: 'imported', episodeIds: [11] });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 1, searching: false });
    expect(episodes()).toEqual([{ id: 11, has_file: 1 }]);
    expect(autoSearch).not.toHaveBeenCalled();
  });

  it('never searches the whole show when it can’t tell which episodes it was for', async () => {
    const id = addDownload(addMedia(), { state: 'imported' });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 0, keptFiles: 0, searching: false });
    expect(autoSearch).not.toHaveBeenCalled();
  });

  it('counts files, not episodes, and says how many it deleted', async () => {
    const m = addMedia();
    const files = [placed('a.mkv'), placed('b.mkv'), placed('c.mkv')];
    const kept = placed('d.mkv');
    files.forEach((f, i) => addEpisode(m, 11 + i, f));
    addEpisode(m, 14, kept);
    addEpisode(m, 15, kept);
    const id = addDownload(m, { state: 'imported', episodeIds: [11, 12, 13, 14, 15], imported: files });
    await expect(blacklistDownload(id)).resolves.toEqual({ deletedFiles: 3, keptFiles: 1, searching: true });
    expect(history()).toEqual([{ event: 'removed', message: `Blacklisted "${RELEASE}" and deleted its 3 files. Looking for another release.` }]);
  });
});

describe('what the dialog said', () => {
  const changed = { status: 409, statusCode: 409, message: 'This download has finished importing since. Blacklisting it now would also delete its file: press Blacklist again if you want that.' };

  it('refuses when it said "not imported" and the download has been imported since', async () => {
    const m = addMedia('movie');
    const file = makeFile('movie.mkv');
    setMovieFile(m, file);
    const id = addDownload(m, { state: 'imported', imported: [file] });
    await expect(blacklistDownload(id, false)).rejects.toMatchObject(changed);
    expect(fs.existsSync(file)).toBe(true);
    expect(download(id)).toBeDefined();
    expect(blocked()).toEqual([]);
    expect(autoSearch).not.toHaveBeenCalled();
    await expect(blacklistDownload(id, true)).resolves.toMatchObject({ deletedFiles: 1 });
  });

  it('goes ahead when the download still isn’t imported', async () => {
    await expect(blacklistDownload(addDownload(addMedia(), { state: 'failed', hash: null }), false)).resolves.toMatchObject({ searching: true });
  });
});

describe('bundle suggestions of the blacklisted release', () => {
  it('go away for that title only', async () => {
    const m = addMedia();
    const other = Number(dbm.db.prepare("INSERT INTO media (type, tmdb_id, title, root_folder, folder_name, added_at) VALUES ('show', 2, 'Other', ?, 'Other', ?)").run(dir, now()).lastInsertRowid);
    const add = dbm.db.prepare("INSERT INTO suggestions (media_id, season, title, label, release, status, created_at) VALUES (?, 1, ?, 'S1', '{}', ?, ?)");
    add.run(m, ` ${RELEASE.toUpperCase()}`, 'pending', now());
    add.run(m, RELEASE, 'dismissed', now());
    add.run(m, 'Another', 'pending', now());
    add.run(other, RELEASE, 'pending', now());
    await blacklistDownload(addDownload(m, { state: 'failed', hash: null }));
    expect(dbm.db.prepare('SELECT media_id, title, status FROM suggestions ORDER BY id').all()).toEqual([
      { media_id: m, title: RELEASE, status: 'dismissed' },
      { media_id: m, title: 'Another', status: 'pending' },
      { media_id: other, title: RELEASE, status: 'pending' },
    ]);
  });
});
