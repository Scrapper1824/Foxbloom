import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resetRateLimits } from '../auth/rateLimit.js';
import { prepareSetupCode } from '../auth/routes.js';
import { db, initDb, now } from '../db.js';

const CSRF = { 'x-requested-with': 'mediarr' };
const PASSWORD = 'correct horse battery staple';
let app: FastifyInstance;
let dataDir: string;
let boss: string;

const cookieFrom = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0];
const call = (cookie: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { ...CSRF, cookie }, payload: payload as object });
const person = async (username: string, allowAdult = false) => {
  await call(boss, 'POST', '/api/users', { username, password: `${PASSWORD} x`, role: 'user', allowAdult });
  return cookieFrom(await app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { username, password: `${PASSWORD} x` } }));
};
const movie = (title: string, year: number, adult = 0, hasFile = 1) =>
  Number(
    db
      .prepare("INSERT INTO media (type, title, year, poster, root_folder, folder_name, added_at, adult, has_file) VALUES ('movie', ?, ?, ?, '/m', ?, ?, ?, ?)")
      .run(title, year, `https://img/${title}.jpg`, title, now(), adult, hasFile).lastInsertRowid,
  );
/** An automatic collection as the grouping leaves it. */
const auto = (name: string, ids: number[]) => {
  const id = Number(db.prepare('INSERT INTO collections (auto_key, auto_name, created_at) VALUES (?, ?, ?)').run(`tmdb:${name}`, name, now()).lastInsertRowid);
  for (const m of ids) db.prepare('INSERT INTO collection_items (collection_id, media_id, auto) VALUES (?, ?, 1)').run(id, m);
  return id;
};

beforeEach(async () => {
  initDb(':memory:');
  resetRateLimits();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediarr-coll-'));
  app = await buildApp({ dataDir, webDist: null, logLevel: 'silent' });
  boss = cookieFrom(await app.inject({ method: 'POST', url: '/api/auth/setup', headers: CSRF, payload: { code: prepareSetupCode(dataDir), username: 'boss', password: PASSWORD } }));
});
afterEach(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('collections', () => {
  it('an admin makes one, fills it, renames it and deletes it; the titles stay in the library', async () => {
    const [b, a] = [movie('B', 2005), movie('A', 1999)];
    const made = await call(boss, 'POST', '/api/collections', { name: '  Date night ', add: [b] });
    expect(made.statusCode).toBe(200);
    const { id } = made.json();
    await call(boss, 'PATCH', `/api/collections/${id}`, { add: [a, b] });
    const one = (await call(boss, 'GET', `/api/collections/${id}`)).json();
    expect(one).toMatchObject({ name: 'Date night', auto: false, poster: 'https://img/A.jpg' });
    expect(one.titles.map((t: { title: string }) => t.title)).toEqual(['A', 'B']);
    expect(one.titles[0]).toMatchObject({ type: 'movie', has_file: true, episodeCount: 0 });
    await call(boss, 'PATCH', `/api/collections/${id}`, { name: 'Movie night', remove: [a] });
    const list = (await call(boss, 'GET', '/api/collections')).json();
    expect(list).toEqual([{ id, name: 'Movie night', auto: false, renamed: false, poster: 'https://img/B.jpg', items: [{ id: b, type: 'movie', downloaded: true }] }]);
    expect((await call(boss, 'DELETE', `/api/collections/${id}`)).statusCode).toBe(200);
    expect((await call(boss, 'GET', '/api/collections')).json()).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM media').get()).toEqual({ n: 2 });
  });

  it('others can look, not change', async () => {
    const viewer = await person('viewer');
    const id = (await call(boss, 'POST', '/api/collections', { name: 'X', add: [movie('A', 1)] })).json().id;
    expect((await call(viewer, 'GET', '/api/collections')).json()).toHaveLength(1);
    expect((await call(viewer, 'GET', `/api/collections/${id}`)).statusCode).toBe(200);
    expect((await call(viewer, 'POST', '/api/collections', { name: 'Y' })).statusCode).toBe(403);
    expect((await call(viewer, 'PATCH', `/api/collections/${id}`, { name: 'Y' })).statusCode).toBe(403);
    expect((await call(viewer, 'DELETE', `/api/collections/${id}`)).statusCode).toBe(403);
    const hidden = auto('Secret', [movie('C', 1), movie('D', 2)]);
    await call(boss, 'PATCH', `/api/collections/${hidden}`, { hidden: true });
    expect((await call(viewer, 'GET', '/api/collections?hidden=true')).json()).toEqual([]);
    expect((await call(viewer, 'GET', `/api/collections/${hidden}`)).statusCode).toBe(404);
    expect((await call(boss, 'GET', '/api/collections?hidden=true')).json()).toHaveLength(1);
  });

  it('18+ titles only show for people allowed to see them, and neither does a collection of nothing else', async () => {
    const viewer = await person('viewer');
    const grown = await person('grown', true);
    const [clean, adult, adult2] = [movie('Clean', 2001), movie('Adult', 2000, 1), movie('Adult2', 2000, 1)];
    const mixed = auto('Mixed', [clean, adult]);
    const only = auto('Only', [adult, adult2]);
    const seen = (await call(viewer, 'GET', '/api/collections')).json();
    expect(seen).toMatchObject([{ id: mixed, poster: 'https://img/Clean.jpg', items: [{ id: clean }] }]);
    expect((await call(viewer, 'GET', `/api/collections/${mixed}`)).json().titles).toHaveLength(1);
    expect((await call(viewer, 'GET', `/api/collections/${only}`)).statusCode).toBe(404);
    expect((await call(grown, 'GET', '/api/collections')).json().map((c: { name: string }) => c.name)).toEqual(['Mixed', 'Only']);
    // The admin here isn't allowed either: the collection isn't shown to them as an empty one, and they can't add what they can't see.
    expect((await call(boss, 'GET', '/api/collections')).json().map((c: { name: string }) => c.name)).toEqual(['Mixed']);
    expect((await call(boss, 'PATCH', `/api/collections/${mixed}`, { add: [adult2] })).statusCode).toBe(404);
  });

  it('refuses what makes no sense', async () => {
    const a = movie('A', 1);
    const own = (await call(boss, 'POST', '/api/collections', { name: 'Mine' })).json().id;
    const made = auto('Auto', [a, movie('B', 2)]);
    expect((await call(boss, 'POST', '/api/collections', { name: '  ' })).statusCode).toBe(400);
    expect((await call(boss, 'POST', '/api/collections', { name: 'x'.repeat(101) })).statusCode).toBe(400);
    expect((await call(boss, 'POST', '/api/collections', {})).statusCode).toBe(400);
    expect((await call(boss, 'POST', '/api/collections', { name: 'mine' })).statusCode).toBe(409);
    expect((await call(boss, 'POST', '/api/collections', { name: 'New', add: 'all' })).statusCode).toBe(400);
    expect((await call(boss, 'POST', '/api/collections', { name: 'New', add: [999] })).statusCode).toBe(404);
    expect((await call(boss, 'GET', '/api/collections')).json()).toHaveLength(2); // none of those left anything behind
    expect((await call(boss, 'PATCH', `/api/collections/${own}`, { name: '' })).statusCode).toBe(400);
    expect((await call(boss, 'PATCH', `/api/collections/${own}`, { hidden: true })).statusCode).toBe(400);
    expect((await call(boss, 'DELETE', `/api/collections/${made}`)).statusCode).toBe(400);
    expect((await call(boss, 'PATCH', '/api/collections/999', { name: 'x' })).statusCode).toBe(404);
    expect((await call(boss, 'GET', '/api/collections/nope')).statusCode).toBe(404);
  });

  it('counts what is downloaded, and removing a title from the library takes it out', async () => {
    const show = Number(db.prepare("INSERT INTO media (type, title, year, root_folder, folder_name, added_at) VALUES ('show', 'S', 2000, '/s', 'S', ?)").run(now()).lastInsertRowid);
    const missing = movie('Missing', 2001, 0, 0);
    const id = (await call(boss, 'POST', '/api/collections', { name: 'X', add: [show, missing] })).json().id;
    const items = async () => (await call(boss, 'GET', '/api/collections')).json()[0].items;
    expect(await items()).toEqual([{ id: show, type: 'show', downloaded: false }, { id: missing, type: 'movie', downloaded: false }]);
    db.prepare("INSERT INTO episodes (media_id, season, episode, air_date, has_file) VALUES (?, 1, 1, '2001-01-01', 1)").run(show);
    expect((await items())[0].downloaded).toBe(true);
    db.prepare('DELETE FROM media WHERE id = ?').run(show);
    expect(await items()).toEqual([{ id: missing, type: 'movie', downloaded: false }]);
    expect((await call(boss, 'GET', `/api/collections/${id}`)).json().titles).toHaveLength(1);
  });
});
