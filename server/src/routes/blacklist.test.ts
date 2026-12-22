import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const autoSearch = vi.fn(async () => 0);
vi.mock('../core/grabber.js', async (original) => ({ ...(await original<typeof import('../core/grabber.js')>()), autoSearch }));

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
  autoSearch.mockClear();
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
const call = (cookie: string, method: 'GET' | 'POST' | 'DELETE', url: string) =>
  app.inject({ method, url, headers: { ...CSRF, cookie }, payload: method === 'GET' ? undefined : {} });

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
    expect(res.json()).toEqual({ ok: true, deletedFiles: 0, searching: true });
    await vi.waitFor(() => expect(autoSearch).toHaveBeenCalledWith(mediaId, { force: true }));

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
    expect(autoSearch).not.toHaveBeenCalled();
  });
});
