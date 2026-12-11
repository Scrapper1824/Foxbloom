import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { resetRateLimits } from './auth/rateLimit.js';
import { prepareSetupCode } from './auth/routes.js';
import { initDb } from './db.js';
import { MAX_QR_TEXT } from './qr.js';

const CSRF = { 'x-requested-with': 'mediarr' };
let app: FastifyInstance;
let dataDir: string;
let cookie: string;

beforeEach(async () => {
  initDb(':memory:');
  resetRateLimits();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediarr-qr-'));
  app = await buildApp({ dataDir, webDist: null, logLevel: 'silent' });
  const setup = await app.inject({
    method: 'POST', url: '/api/auth/setup', headers: CSRF,
    payload: { code: prepareSetupCode(dataDir), username: 'boss', password: 'correct horse battery staple' },
  });
  cookie = String(setup.headers['set-cookie']).split(';')[0];
});
afterEach(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const post = (c: string | undefined, payload: unknown) =>
  app.inject({ method: 'POST', url: '/api/qr', headers: { ...CSRF, ...(c ? { cookie: c } : {}) }, payload: payload as object });

describe('POST /api/qr', () => {
  it('returns a PNG data URL', async () => {
    const res = await post(cookie, { text: 'https://example.com/link-tv?code=ABC' });
    expect(res.statusCode, res.body).toBe(200);
    const png = Buffer.from(res.json().qr.replace(/^data:image\/png;base64,/, ''), 'base64');
    expect(res.json().qr.startsWith('data:image/png;base64,')).toBe(true);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
  });

  it('accepts text at the limit and refuses empty, too long and non-text', async () => {
    expect((await post(cookie, { text: 'x'.repeat(MAX_QR_TEXT) })).statusCode).toBe(200);
    expect((await post(cookie, { text: '' })).statusCode).toBe(400);
    expect((await post(cookie, { text: 'x'.repeat(MAX_QR_TEXT + 1) })).statusCode).toBe(400);
    expect((await post(cookie, { text: 5 })).statusCode).toBe(400);
    expect((await post(cookie, {})).statusCode).toBe(400);
  });

  it('counts bytes, not characters (a QR code holds bytes)', async () => {
    expect((await post(cookie, { text: '日'.repeat(MAX_QR_TEXT) })).statusCode).toBe(400);
    expect((await post(cookie, { text: '😀'.repeat(1000) })).statusCode).toBe(400);
    expect((await post(cookie, { text: '日'.repeat(600) })).statusCode).toBe(200);
  });

  it('refuses a guest and a user who must change their password', async () => {
    const add = await app.inject({ method: 'POST', url: '/api/users', headers: { ...CSRF, cookie }, payload: { username: 'friend', tempPassword: true, role: 'user' } });
    expect(add.statusCode).toBe(200);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { username: 'friend', password: 'Temp1234' } });
    const friend = String(login.headers['set-cookie']).split(';')[0];
    expect((await post(friend, { text: 'hi' })).statusCode).toBe(403);
    expect((await post('mediarr_guest=whatever', { text: 'hi' })).statusCode).toBe(401);
  });

  it('needs a signed-in user', async () => {
    expect((await post(undefined, { text: 'hi' })).statusCode).toBe(401);
  });
});
