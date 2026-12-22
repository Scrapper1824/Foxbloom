import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const queueSearch = vi.fn();
vi.mock('../core/grabber.js', async (original) => ({ ...(await original<typeof import('../core/grabber.js')>()), queueSearch }));

const { buildApp } = await import('../app.js');
const dbm = await import('../db.js');
const { initDb, now } = dbm;
const { saveSettings } = await import('../settings.js');
const { resetRateLimits } = await import('../auth/rateLimit.js');
const { prepareSetupCode } = await import('../auth/routes.js');
const { DEAD_AFTER_MS, pollDownloads } = await import('../core/downloads.js');

const CSRF = { 'x-requested-with': 'mediarr' };
const RELEASE = 'Some.Release.1080p.WEB-DL-NTb';
const MOVIE = 'Title (2022)/Title (2022) [1080p].mkv';
const EPISODES = ['Title (2022)/Title - S01E01.mkv', 'Title (2022)/Title - S01E02.mkv'];
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const HOUR = 3600_000;
const GRABBED = 5 * HOUR;

interface Torrent {
  hash: string;
  tags: string;
  state: string;
  /** What it writes, relative to the library folder. */
  files: string[];
}

let app: FastifyInstance;
let cookie: string;
let dir: string;
/** A stand-in qBittorrent: removing a torrent with its files really deletes them. */
let torrents: Torrent[];
let deletes: { hashes: string; deleteFiles: string }[];
let failOn: string | null;
/** Runs while qBittorrent answers a request, to change things under the caller's feet. */
let during: Record<string, () => void>;

beforeEach(async () => {
  initDb(':memory:');
  resetRateLimits();
  queueSearch.mockClear();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxbloom-delete-downloads-'));
  fs.mkdirSync(path.join(dir, 'Title (2022)'));
  torrents = [];
  deletes = [];
  failOn = null;
  during = {};
  saveSettings({ qbitUrl: 'http://qbit.test:8080', qbitUsername: 'admin', qbitPassword: 'pw' });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const p = new URL(url).pathname.replace('/api/v2', '');
    if (p === '/auth/login') return new Response('Ok.', { headers: { 'set-cookie': 'SID=abc; path=/' } });
    if (p === failOn) throw new Error('connect ECONNREFUSED');
    if (p === '/torrents/files') return Response.json([]);
    if (p === '/torrents/info') {
      const list = torrents.map(({ files: _, ...t }) => ({ name: 'x', progress: 0.1, save_path: dir, category: 'mediarr', size: 1, dlspeed: 0, eta: 8640000, ...t }));
      during[p]?.();
      return Response.json(list);
    }
    if (p === '/torrents/delete') {
      const call = Object.fromEntries(new URLSearchParams(String(init?.body))) as (typeof deletes)[number];
      deletes.push(call);
      for (const t of torrents.filter((x) => x.hash === call.hashes)) {
        if (call.deleteFiles === 'true') for (const f of t.files) fs.rmSync(path.join(dir, f), { force: true });
      }
      torrents = torrents.filter((t) => t.hash !== call.hashes);
      during[p]?.();
    }
    return new Response('');
  });
  app = await buildApp({ dataDir: dir, webDist: null, logLevel: 'silent' });
  const setup = { code: prepareSetupCode(dir)!, username: 'owner', password: 'correct horse battery staple' };
  const res = await app.inject({ method: 'POST', url: '/api/auth/setup', headers: CSRF, payload: setup });
  cookie = String(res.headers['set-cookie']).split(';')[0];
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const cancel = (id: number, deleteFiles = true) =>
  app.inject({ method: 'DELETE', url: `/api/queue/${id}?deleteFiles=${deleteFiles}`, headers: { ...CSRF, cookie } });

function addMedia(type: 'movie' | 'show'): number {
  const id = Number(
    dbm.db.prepare("INSERT INTO media (type, tmdb_id, title, year, root_folder, folder_name, added_at) VALUES (?, 1, 'Title', 2022, ?, 'Title (2022)', ?)").run(type, dir, now())
      .lastInsertRowid,
  );
  if (type === 'show') for (const e of [1, 2]) dbm.db.prepare('INSERT INTO episodes (id, media_id, season, episode) VALUES (?, ?, 1, ?)').run(e, id, e);
  return id;
}

interface Fields {
  state?: string;
  episodeIds?: number[];
  hash?: string;
  tag?: string;
  title?: string;
  renamed?: Record<string, number[]>;
  imported?: string[];
  createdAt?: string;
  updatedAt?: string;
}
const addRow = (mediaId: number, f: Fields) =>
  Number(
    dbm.db
      .prepare(
        `INSERT INTO downloads (media_id, episode_ids, release_title, tag, qbit_hash, save_path, renamed, imported_files, state, progress, progress_at, files_selected, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0.1, ?, 1, ?, ?)`,
      )
      .run(
        mediaId,
        JSON.stringify(f.episodeIds ?? []),
        f.title ?? RELEASE,
        f.tag ?? 'mediarr-1',
        f.hash ?? 'deadbeef',
        dir,
        JSON.stringify(f.renamed ?? {}),
        f.imported ? JSON.stringify(f.imported.map((n) => path.join(dir, n))) : null,
        f.state ?? 'downloading',
        ago(DEAD_AFTER_MS + 60_000),
        f.createdAt ?? ago(GRABBED),
        f.updatedAt ?? now(),
      ).lastInsertRowid,
  );

/** The download that stalls or is cancelled, with its torrent. */
function addDownload(mediaId: number, renamed: Record<string, number[]>): number {
  torrents.push({ hash: 'deadbeef', tags: 'mediarr-1', state: 'stalledDL', files: Object.keys(renamed) });
  return addRow(mediaId, { episodeIds: Object.values(renamed).flat(), renamed });
}

const OTHER = { hash: 'cafe', tag: 'mediarr-2', title: 'Other' };
const file = (name: string, content = 'video') => fs.writeFileSync(path.join(dir, name), content);
const onDisk = (name: string) => fs.existsSync(path.join(dir, name));
/** The library has this file as the movie, or as an episode. */
function link(mediaId: number, name: string, episodeId?: number) {
  if (episodeId) dbm.db.prepare('UPDATE episodes SET has_file = 1, file_path = ? WHERE id = ?').run(path.join(dir, name), episodeId);
  else dbm.db.prepare('UPDATE media SET has_file = 1, file_path = ? WHERE id = ?').run(path.join(dir, name), mediaId);
}
const movieHasFile = (id: number) => (dbm.db.prepare('SELECT has_file FROM media WHERE id = ?').get(id) as { has_file: number }).has_file;
const episodesWithFile = () => (dbm.db.prepare('SELECT id FROM episodes WHERE has_file = 1 ORDER BY id').all() as { id: number }[]).map((e) => e.id);
const row = (id: number) => dbm.db.prepare('SELECT state, error FROM downloads WHERE id = ?').get(id) as { state: string; error: string | null } | undefined;
const blocked = () => dbm.db.prepare('SELECT info_hash, title, reason FROM release_blocklist').all();
const ours = () => deletes.filter((d) => d.hashes === 'deadbeef');

const WAYS: [string, (id: number) => Promise<void>][] = [
  [
    'given up on after stalling',
    async (id) => {
      await pollDownloads();
      expect(row(id)?.state).toBe('failed');
      expect(blocked()).toEqual([{ info_hash: 'deadbeef', title: RELEASE, reason: 'stopped downloading' }]);
      await vi.waitFor(() => expect(queueSearch).toHaveBeenCalledTimes(1));
    },
  ],
  [
    'cancelled with its files',
    async (id) => {
      const res = await cancel(id);
      expect(res.statusCode, res.body).toBe(200);
      expect(row(id)).toBeUndefined();
      expect(blocked()).toEqual([]);
      expect(queueSearch).not.toHaveBeenCalled();
    },
  ],
];

describe.each(WAYS)('a download %s', (_, drop) => {
  it('takes its torrent and half-written files with it when nothing else is there', async () => {
    const m = addMedia('show');
    EPISODES.forEach((n) => file(n));
    link(m, EPISODES[0], 1); // counted as one you have while half-written
    await drop(addDownload(m, { [EPISODES[0]]: [1], [EPISODES[1]]: [2] }));
    expect(ours()).toEqual([{ hashes: 'deadbeef', deleteFiles: 'true' }]);
    expect(EPISODES.map(onDisk)).toEqual([false, false]);
    expect(episodesWithFile()).toEqual([]);
  });

  it('forgets its half-written file even while Windows is still deleting it', async () => {
    const m = addMedia('show');
    file(EPISODES[0]);
    link(m, EPISODES[0], 1);
    const id = addDownload(m, { [EPISODES[0]]: [1] });
    // Until its last handle is closed, a deleted file is still listed but can't be looked at.
    const { statSync } = fs;
    during['/torrents/delete'] = () => {
      fs.statSync = ((p: fs.PathLike) => {
        if (String(p).endsWith('.mkv')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
        return statSync(p);
      }) as typeof fs.statSync;
      syncBuiltinESMExports();
    };
    try {
      await drop(id);
    } finally {
      fs.statSync = statSync;
      syncBuiltinESMExports();
    }
    expect(episodesWithFile()).toEqual([]);
  });

  it('keeps the finished movie of a newer download with the same name', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { [MOVIE]: [] });
    addRow(m, { ...OTHER, state: 'imported', renamed: { [MOVIE]: [] }, imported: [MOVIE] });
    file(MOVIE);
    link(m, MOVIE);
    await drop(id);
    expect(onDisk(MOVIE)).toBe(true);
    expect(movieHasFile(m)).toBe(1);
    expect(ours()).toEqual([{ hashes: 'deadbeef', deleteFiles: 'false' }]);
  });

  it('keeps the finished movie of an older download that finished after this one was grabbed', async () => {
    const m = addMedia('movie');
    addRow(m, { ...OTHER, state: 'imported', renamed: { [MOVIE]: [] }, imported: [MOVIE], createdAt: ago(GRABBED + HOUR), updatedAt: ago(HOUR) });
    const id = addDownload(m, { [MOVIE]: [] });
    file(MOVIE);
    link(m, MOVIE);
    await drop(id);
    expect(onDisk(MOVIE)).toBe(true);
    expect(movieHasFile(m)).toBe(1);
  });

  it('keeps another download’s finished episode, and deletes only its own half-written one', async () => {
    const m = addMedia('show');
    const id = addDownload(m, { [EPISODES[0]]: [1], [EPISODES[1]]: [2] });
    addRow(m, { ...OTHER, state: 'imported', episodeIds: [1], renamed: { [EPISODES[0]]: [1] }, imported: [EPISODES[0]] });
    EPISODES.forEach((n) => file(n));
    link(m, EPISODES[0], 1);
    link(m, EPISODES[1], 2);
    await drop(id);
    expect(EPISODES.map(onDisk)).toEqual([true, false]);
    expect(episodesWithFile()).toEqual([1]);
  });

  it.each(['movie', 'show'] as const)('keeps the file of another %s download still running under the same name', async (type) => {
    const m = addMedia(type);
    const [name, ids] = type === 'movie' ? [MOVIE, []] : [EPISODES[0], [1]];
    const id = addDownload(m, { [name]: ids });
    addRow(m, { ...OTHER, episodeIds: ids, renamed: { [name]: ids } });
    torrents.push({ hash: 'cafe', tags: 'mediarr-2', state: 'queuedDL', files: [name] });
    file(name);
    await drop(id);
    expect(onDisk(name)).toBe(true);
    expect(torrents.map((t) => t.hash)).toEqual(['cafe']);
  });

  it.each(['movie', 'show'] as const)('keeps a %s file last written long before the download was grabbed: it’s the owner’s', async (type) => {
    const m = addMedia(type);
    const name = type === 'movie' ? MOVIE : EPISODES[0];
    const id = addDownload(m, type === 'movie' ? { [MOVIE]: [] } : { [EPISODES[0]]: [1], [EPISODES[1]]: [2] });
    file(name); // copied in after the name was given out, before qBittorrent wrote anything there
    const written = new Date(Date.now() - 30 * 24 * HOUR);
    fs.utimesSync(path.join(dir, name), written, written);
    link(m, name, type === 'movie' ? undefined : 1);
    if (type === 'show') file(EPISODES[1]);
    await drop(id);
    expect(onDisk(name)).toBe(true);
    if (type === 'movie') expect(movieHasFile(m)).toBe(1);
    else {
      expect(episodesWithFile()).toEqual([1]);
      expect(onDisk(EPISODES[1])).toBe(false);
    }
  });
});

describe('giving up on a stalled download', () => {
  it('stops when it was cancelled meanwhile: no block, no search', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { [MOVIE]: [] });
    during['/torrents/delete'] = () => dbm.db.prepare('DELETE FROM downloads WHERE id = ?').run(id);
    await pollDownloads();
    expect(row(id)).toBeUndefined();
    expect(blocked()).toEqual([]);
    expect(queueSearch).not.toHaveBeenCalled();
  });

  it('tries again on the next check when qBittorrent can’t remove it', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { [MOVIE]: [] });
    file(MOVIE);
    failOn = '/torrents/delete';
    await pollDownloads();
    expect(row(id)?.state).toBe('downloading');
    expect(blocked()).toEqual([]);
    expect(onDisk(MOVIE)).toBe(true);
    failOn = null;
    await pollDownloads();
    expect(row(id)?.state).toBe('failed');
    expect(onDisk(MOVIE)).toBe(false);
  });
});

describe('cancelling a download', () => {
  const IMPORTING = { error: 'This download is being imported right now. Try again in a moment.' };

  it('refuses to delete the files of one that is being imported: they’re finished', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { [MOVIE]: [] });
    dbm.db.prepare("UPDATE downloads SET state = 'importing' WHERE id = ?").run(id);
    file(MOVIE);
    const res = await cancel(id);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual(IMPORTING);
    expect(onDisk(MOVIE)).toBe(true);
    expect(deletes).toEqual([]);
    expect(row(id)?.state).toBe('importing');
  });

  it('refuses when the import starts while qBittorrent is being asked', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { [MOVIE]: [] });
    file(MOVIE);
    during['/torrents/info'] = () => dbm.db.prepare("UPDATE downloads SET state = 'importing' WHERE id = ?").run(id);
    const res = await cancel(id);
    expect(res.statusCode).toBe(409);
    expect(onDisk(MOVIE)).toBe(true);
    expect(deletes).toEqual([]);
    expect(row(id)?.state).toBe('importing');
  });

  it('leaves the torrent alone when a newer download grabbed the same one again', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { [MOVIE]: [] });
    addRow(m, { ...OTHER, hash: 'deadbeef', renamed: { [MOVIE]: [] } });
    torrents[0].tags = 'mediarr-2';
    file(MOVIE);
    expect((await cancel(id)).statusCode).toBe(200);
    expect(deletes).toEqual([]);
    expect(onDisk(MOVIE)).toBe(true);
    expect(row(id)).toBeUndefined();
  });

  it.each(['/torrents/info', '/torrents/delete'])('still takes it off the list when qBittorrent fails (%s), deleting nothing', async (request) => {
    const m = addMedia('movie');
    const id = addDownload(m, { [MOVIE]: [] });
    file(MOVIE);
    failOn = request;
    expect((await cancel(id)).statusCode).toBe(200);
    expect(row(id)).toBeUndefined();
    expect(onDisk(MOVIE)).toBe(true);
  });

  it('keeps the files when it wasn’t asked to delete them', async () => {
    const m = addMedia('movie');
    const id = addDownload(m, { [MOVIE]: [] });
    file(MOVIE);
    expect((await cancel(id, false)).statusCode).toBe(200);
    expect(ours()).toEqual([{ hashes: 'deadbeef', deleteFiles: 'false' }]);
    expect(onDisk(MOVIE)).toBe(true);
    expect(row(id)).toBeUndefined();
  });
});
