import fs from 'node:fs';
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

const CSRF = { 'x-requested-with': 'mediarr' };
const PASSWORD = 'correct horse battery staple';
const RELEASE = 'Some.Release.1080p.WEB-DL-NTb';

let app: FastifyInstance;
let dataDir: string;
let setupCode: string;

beforeEach(async () => {
  initDb(':memory:');
  resetRateLimits();
  queueSearch.mockClear();
  // Nothing here may reach the network.
  vi.stubGlobal('fetch', async () => {
    throw new Error('connect ECONNREFUSED');
  });
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxbloom-blacklist-routes-'));
  app = await buildApp({ dataDir, webDist: null, logLevel: 'silent' });
  setupCode = prepareSetupCode(dataDir)!;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const cookieFrom = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0];
const call = (cookie: string, method: 'GET' | 'POST' | 'DELETE', url: string, body: object = {}) =>
  app.inject({ method, url, headers: { ...CSRF, cookie }, payload: method === 'GET' ? undefined : body });

async function admin() {
  const res = await app.inject({ method: 'POST', url: '/api/auth/setup', headers: CSRF, payload: { code: setupCode, username: 'owner', password: PASSWORD } });
  return cookieFrom(res);
}
async function user(adminCookie: string) {
  const account = { username: 'viewer', password: `${PASSWORD} x` };
  await app.inject({ method: 'POST', url: '/api/users', headers: { ...CSRF, cookie: adminCookie }, payload: { ...account, role: 'user' } });
  return cookieFrom(await app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: account }));
}

function addDownload(state: string) {
  const mediaId = Number(
    dbm.db.prepare("INSERT INTO media (type, tmdb_id, title, year, root_folder, folder_name, added_at) VALUES ('movie', 1, 'Title', 2022, ?, 'Title (2022)', ?)").run(dataDir, now())
      .lastInsertRowid,
  );
  const id = Number(
    dbm.db
      .prepare("INSERT INTO downloads (media_id, episode_ids, release_title, tag, qbit_hash, save_path, state, created_at, updated_at) VALUES (?, '[]', ?, 'mediarr-1', 'deadbeef', ?, ?, ?, ?)")
      .run(mediaId, RELEASE, dataDir, state, now(), now()).lastInsertRowid,
  );
  return { mediaId, id };
}
const downloads = () => dbm.db.prepare('SELECT * FROM downloads').all();
const blocked = () => dbm.db.prepare('SELECT * FROM release_blocklist').all();

describe('blacklist routes', () => {
  it('an ordinary user can’t blacklist, list or unblock', async () => {
    const v = await user(await admin());
    const { mediaId, id } = addDownload('failed');
    expect((await call(v, 'POST', `/api/queue/${id}/blacklist`)).statusCode).toBe(403);
    expect((await call(v, 'GET', `/api/media/${mediaId}/blocklist`)).statusCode).toBe(403);
    expect((await call(v, 'DELETE', '/api/blocklist/1')).statusCode).toBe(403);
    expect(downloads()).toHaveLength(1);
  });

  it('an admin blacklists a failed download, sees it in the title’s blocked list, and unblocks it', async () => {
    const a = await admin();
    const { mediaId, id } = addDownload('failed');
    const res = await call(a, 'POST', `/api/queue/${id}/blacklist`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ ok: true, deletedFiles: 0, keptFiles: 0, searching: true });
    await vi.waitFor(() => expect(queueSearch).toHaveBeenCalledWith(mediaId, []));

    const list = (await call(a, 'GET', `/api/media/${mediaId}/blocklist`)).json();
    expect(list).toEqual([{ id: expect.any(Number), title: RELEASE, reason: 'blacklisted by you', created_at: expect.any(String) }]);

    const removed = await call(a, 'DELETE', `/api/blocklist/${list[0].id}`);
    expect(removed.json()).toEqual({ ok: true });
    expect((await call(a, 'GET', `/api/media/${mediaId}/blocklist`)).json()).toEqual([]);
    expect((await call(a, 'DELETE', `/api/blocklist/${list[0].id}`)).statusCode).toBe(404);
  });

  it('says an unknown download or title was not found', async () => {
    const a = await admin();
    const res = await call(a, 'POST', '/api/queue/999/blacklist');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'Download not found' });
    expect((await call(a, 'GET', '/api/media/999/blocklist')).statusCode).toBe(404);
  });

  it('refuses a download that is being imported, with the reason', async () => {
    const a = await admin();
    const { id } = addDownload('importing');
    const res = await call(a, 'POST', `/api/queue/${id}/blacklist`);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'This download is being imported right now. Try again in a moment.' });
    expect(blocked()).toEqual([]);
    expect(queueSearch).not.toHaveBeenCalled();
  });

  it('refuses when the dialog didn’t say the file goes and the download has been imported since', async () => {
    const a = await admin();
    const { mediaId, id } = addDownload('imported');
    const file = path.join(dataDir, 'Title (2022)', 'Title (2022).mkv');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, 'video');
    dbm.db.prepare('UPDATE media SET has_file = 1, file_path = ? WHERE id = ?').run(file, mediaId);
    dbm.db.prepare('UPDATE downloads SET imported_files = ? WHERE id = ?').run(JSON.stringify([file]), id);
    const before = downloads();
    const res = await call(a, 'POST', `/api/queue/${id}/blacklist`, { imported: false });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: 'This download has finished importing since. Blacklisting it now would also delete its file: press Blacklist again if you want that.',
    });
    expect(downloads()).toEqual(before);
    expect(blocked()).toEqual([]);
    expect(fs.existsSync(file)).toBe(true);
    // No body: as before.
    const url = `/api/queue/${id}/blacklist`;
    const again = await app.inject({ method: 'POST', url, headers: { ...CSRF, cookie: a } });
    expect(again.json()).toEqual({ ok: true, deletedFiles: 1, keptFiles: 0, searching: true });
  });

  it('only imports a failed download again, so an imported one keeps the time it finished', async () => {
    const a = await admin();
    const { id } = addDownload('imported');
    const before = downloads();
    expect((await call(a, 'POST', `/api/queue/${id}/retry-import`)).statusCode).toBe(409);
    expect(downloads()).toEqual(before);
  });

  it('sends how many files a download imported, not where they are', async () => {
    const a = await admin();
    const { mediaId, id } = addDownload('failed');
    const sent = async () => [
      (await call(a, 'GET', `/api/media/${mediaId}`)).json().downloads[0],
      (await call(a, 'GET', '/api/queue')).json()[0],
    ];
    for (const d of await sent()) {
      expect(d.file_count).toBeNull();
      expect(d).not.toHaveProperty('imported_files');
    }
    dbm.db.prepare('UPDATE downloads SET imported_files = ? WHERE id = ?').run(JSON.stringify(['a', 'b']), id);
    for (const d of await sent()) {
      expect(d.file_count).toBe(2);
      expect(d).not.toHaveProperty('imported_files');
    }
  });

  // qBittorrent's own 401/403 must not reach the browser: it would look like being signed out.
  it.each([
    ['can’t be reached', undefined],
    ['refuses the login', 403],
  ])('keeps everything when qBittorrent %s', async (_case, status) => {
    const a = await admin();
    const { id } = addDownload('downloading');
    saveSettings({ qbitUrl: `http://qbit-${status ?? 'down'}.test:8080`, qbitUsername: 'admin', qbitPassword: 'pw' });
    if (status) vi.stubGlobal('fetch', async () => new Response('Forbidden', { status }));
    const before = downloads();
    const res = await call(a, 'POST', `/api/queue/${id}/blacklist`);
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toMatch(/qBittorrent/);
    expect(downloads()).toEqual(before);
    expect(blocked()).toEqual([]);
    expect(queueSearch).not.toHaveBeenCalled();
  });
});

describe('grabbing a release an admin blacklisted', () => {
  const HASH = 'c'.repeat(40);
  const REFUSED = { error: 'An admin blacklisted this release.' };
  const block = (mediaId: number, reason: string) =>
    dbm.db.prepare('INSERT INTO release_blocklist (media_id, info_hash, title, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(mediaId, HASH, RELEASE, reason, now());
  const suggest = (mediaId: number, title: string, infoHash?: string) =>
    Number(
      dbm.db
        .prepare("INSERT INTO suggestions (media_id, season, title, label, release, status, created_at) VALUES (?, 1, ?, 'S1', ?, 'pending', ?)")
        .run(mediaId, title, JSON.stringify({ title, indexer: 'x', size: 0, infoHash }), now()).lastInsertRowid,
    );
  // Nothing to download it from: getting that far means it wasn't refused.
  const NO_LINK = { error: 'Release has no download link' };

  it.each([
    ['name', { title: ` ${RELEASE.toLowerCase()} ` }],
    ['hash', { title: 'Renamed', infoHash: HASH.toUpperCase() }],
    ['magnet link', { title: 'Renamed', infoHash: 'other', magnetUrl: `magnet:?xt=urn:btih:${HASH.toUpperCase()}&dn=x` }],
  ])('is refused for an ordinary user, by %s', async (_, release) => {
    const v = await user(await admin());
    const { mediaId } = addDownload('failed');
    block(mediaId, 'blacklisted by you');
    const before = downloads();
    const res = await call(v, 'POST', `/api/media/${mediaId}/grab`, release);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(REFUSED);
    expect(downloads()).toEqual(before);
  });

  it('is refused for an ordinary user as a suggestion, by name or hash', async () => {
    const v = await user(await admin());
    const { mediaId } = addDownload('failed');
    block(mediaId, 'blacklisted by you');
    for (const id of [suggest(mediaId, RELEASE), suggest(mediaId, 'Renamed', HASH)]) {
      const res = await call(v, 'POST', `/api/suggestions/${id}/accept`);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(REFUSED);
    }
    expect(downloads()).toHaveLength(1);
  });

  it('still works for an admin', async () => {
    const a = await admin();
    const { mediaId } = addDownload('failed');
    block(mediaId, 'blacklisted by you');
    expect((await call(a, 'POST', `/api/media/${mediaId}/grab`, { title: RELEASE })).json()).toEqual(NO_LINK);
    expect((await call(a, 'POST', `/api/suggestions/${suggest(mediaId, RELEASE)}/accept`)).json()).toEqual(NO_LINK);
  });

  it('still works for anyone when it was only blocked because it stalled, or for another title', async () => {
    const v = await user(await admin());
    const { mediaId } = addDownload('failed');
    block(mediaId, 'stopped downloading');
    const other = Number(dbm.db.prepare("INSERT INTO media (type, tmdb_id, title, root_folder, folder_name, added_at) VALUES ('movie', 2, 'Other', ?, 'Other', ?)").run(dataDir, now()).lastInsertRowid);
    block(other, 'blacklisted by you');
    expect((await call(v, 'POST', `/api/media/${mediaId}/grab`, { title: RELEASE })).json()).toEqual(NO_LINK);
    expect((await call(v, 'POST', `/api/suggestions/${suggest(mediaId, RELEASE)}/accept`)).json()).toEqual(NO_LINK);
  });
});
