import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failWith, settle } from '../testing';
import { settingsFixture, settingsHost } from './fixtures';
import { settingsScreen } from './Settings';

const none = { simkl: { configured: true, connected: false, account: null }, anilist: { configured: true, connected: false, account: null, authorizeUrl: 'https://anilist.co/x' } };
const pin = { userCode: 'AB12C', verificationUrl: 'https://simkl.com/pin', verificationUrlComplete: 'https://simkl.com/pin/AB12C', interval: 5 };

describe('Settings: Watchlists', () => {
  const t = settingsHost();
  beforeEach(() => {
    t.setup();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    t.teardown();
  });

  const open = async (over: Record<string, unknown> = {}) => {
    const m = await t.mount((s) => settingsScreen(s), {
      '/api/auth/status': { user: { role: 'admin' } },
      '/api/settings': settingsFixture({ simklClientId: 'abc' }),
      '/api/system/folders': { moviesRoots: [], showsRoots: [], animeRoots: [] },
      'POST /api/settings/test/ffmpeg': { ok: true, message: 'ok' },
      '/api/watchlist/links': none,
      ...over,
    });
    await t.press(t.byKey('sec:watchlists'));
    return m;
  };
  const tick = async (ms: number) => {
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
    await settle();
  };

  it('has the three admin fields, the secret one hidden', async () => {
    await open();
    expect(t.texts('.watchlists .field-row-label').slice(0, 3)).toEqual(['Simkl client ID', 'Simkl client secret (optional)', 'AniList client ID']);
    expect(t.byKey('f:simklClientId').querySelector('.field-row-value')!.textContent).toBe('abc');
    expect(t.byKey('f:simklClientSecret').querySelector('.field-row-value')!.textContent).toBe('Not set');
    await t.press(t.byKey('f:simklClientSecret'));
    expect((t.host.querySelector('.field-input') as HTMLInputElement).type).toBe('password');
  });

  it('shows the links when nothing is changed, and only a note while the form is dirty', async () => {
    await open();
    expect(t.host.textContent).toContain('Your watchlist accounts');
    await t.press(t.byKey('f:anilistClientId'));
    await t.type('1');
    await t.press((Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0]);
    expect(t.host.textContent).toContain('Save your changes to connect your own accounts.');
    expect(t.host.textContent).not.toContain('Your watchlist accounts');
  });

  it('Link Simkl shows the code, the address and the QR, and finishes by itself when approved', async () => {
    let status = 'waiting';
    const { net } = await open({
      'POST /api/watchlist/simkl/start': pin,
      'POST /api/qr': { qr: 'data:image/png;base64,AAAA' },
      'POST /api/watchlist/simkl/poll': () => Promise.resolve({ status }),
    });
    await t.press(t.byKey('link:simkl:link'));
    expect(t.host.querySelector('.pin-code')!.textContent).toBe('AB12C');
    expect(t.host.querySelector('.link-code')!.textContent).toContain('simkl.com/pin');
    expect((t.host.querySelector('.link-qr') as HTMLImageElement).src).toContain('data:image/png');
    expect(net.requests.filter((r) => r.path === '/api/qr')[0].body).toEqual({ text: 'https://simkl.com/pin/AB12C' });
    await tick(5000);
    expect(net.calls.filter((c) => c === '/api/watchlist/simkl/poll').length).toBe(1);
    expect(t.host.querySelector('.pin-code')).not.toBeNull();
    status = 'connected';
    net.requests.length = 0;
    await tick(5000);
    expect(t.host.querySelector('.pin-code')).toBeNull();
    expect(net.calls.filter((c) => c === '/api/watchlist/links').length).toBeGreaterThan(0);
  });

  it('an expired code says so and offers Link Simkl again', async () => {
    await open({ 'POST /api/watchlist/simkl/start': pin, 'POST /api/qr': { qr: 'x' }, 'POST /api/watchlist/simkl/poll': { status: 'expired' } });
    await t.press(t.byKey('link:simkl:link'));
    await tick(5000);
    expect(t.host.querySelector('.manage-error')!.textContent).toBe('The code expired. Try again.');
    expect(t.byKey('link:simkl:link')).not.toBeNull();
  });

  it('Cancel stops waiting', async () => {
    const { net } = await open({ 'POST /api/watchlist/simkl/start': pin, 'POST /api/qr': { qr: 'x' } });
    await t.press(t.byKey('link:simkl:link'));
    await t.press(t.byKey('link:simkl:cancel'));
    await tick(10000);
    expect(net.calls).not.toContain('/api/watchlist/simkl/poll');
  });

  it('a linked Simkl shows the account and Unlink deletes the link', async () => {
    let links: unknown = { ...none, simkl: { configured: true, connected: true, account: 'ann' } };
    const { net } = await open({ '/api/watchlist/links': () => Promise.resolve(links), 'DELETE /api/watchlist/links/simkl': () => ((links = none), Promise.resolve({})) });
    expect(t.host.textContent).toContain('✓ Connected as ann');
    await t.press(t.byKey('link:simkl:unlink'));
    expect(net.requests.filter((r) => r.method === 'DELETE').map((r) => r.path)).toEqual(['/api/watchlist/links/simkl']);
    expect(t.host.textContent).not.toContain('Connected as ann');
    expect(t.host.textContent).not.toContain('PIN for');
  });

  it('AniList is linked on the website; a linked one shows the account and Unlink', async () => {
    await open();
    expect(t.host.textContent).toContain('Link AniList on the website');
    expect(t.host.querySelector('[data-key="link:anilist:link"]')).toBeNull();
    t.teardown();
    t.setup();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await open({ '/api/watchlist/links': { ...none, anilist: { configured: true, connected: true, account: 'annie', authorizeUrl: null } } });
    expect(t.host.textContent).toContain('✓ Connected as annie');
    expect(t.byKey('link:anilist:unlink')).not.toBeNull();
  });

  it('a service the server has no app ID for says an admin must set it up', async () => {
    await open({ '/api/watchlist/links': { ...none, simkl: { configured: false, connected: false, account: null } } });
    expect(t.host.textContent).toContain('Not set up yet');
    expect(t.host.querySelector('[data-key="link:simkl:link"]')).toBeNull();
  });

  it('a refused start shows the server\'s message', async () => {
    await open({ 'POST /api/watchlist/simkl/start': failWith(502, { error: 'Simkl is down' }) });
    await t.press(t.byKey('link:simkl:link'));
    expect(t.host.querySelector('.manage-error')!.textContent).toBe('Simkl is down');
  });

  it('one failed poll in a row is tolerated; three in a row end with the error', async () => {
    let failing = true;
    await open({
      'POST /api/watchlist/simkl/start': pin,
      'POST /api/qr': { qr: 'x' },
      'POST /api/watchlist/simkl/poll': () => (failing ? Promise.reject(new Error('Network down')) : Promise.resolve({ status: 'waiting' })),
    });
    await t.press(t.byKey('link:simkl:link'));
    await tick(5000);
    expect(t.host.querySelector('.pin-code')).not.toBeNull();
    failing = false;
    await tick(5000);
    failing = true;
    await tick(5000);
    await tick(5000);
    expect(t.host.querySelector('.pin-code')).not.toBeNull();
    await tick(5000);
    expect(t.host.querySelector('.pin-code')).toBeNull();
    expect(t.host.querySelector('.manage-error')).not.toBeNull();
  });

  it('a larger interval in the poll reply (slow down) is honoured', async () => {
    const { net } = await open({ 'POST /api/watchlist/simkl/start': pin, 'POST /api/qr': { qr: 'x' }, 'POST /api/watchlist/simkl/poll': { status: 'waiting', interval: 10 } });
    const polls = () => net.calls.filter((c) => c === '/api/watchlist/simkl/poll').length;
    await t.press(t.byKey('link:simkl:link'));
    await tick(5000);
    expect(polls()).toBe(1);
    await tick(5000);
    expect(polls()).toBe(1);
    await tick(5000);
    expect(polls()).toBe(2);
  });

  it('a QR reply that belongs to an earlier attempt is ignored', async () => {
    const holds: Array<(v: unknown) => void> = [];
    let n = 0;
    await open({
      'POST /api/watchlist/simkl/start': pin,
      'POST /api/qr': () => {
        n++;
        if (n === 1) return new Promise((r) => holds.push(r));
        return Promise.resolve({ qr: 'data:image/png;base64,SECOND' });
      },
    });
    await t.press(t.byKey('link:simkl:link'));
    await t.press(t.byKey('link:simkl:cancel'));
    await t.press(t.byKey('link:simkl:link'));
    expect((t.host.querySelector('.link-qr') as HTMLImageElement).src).toContain('SECOND');
    holds[0]({ qr: 'data:image/png;base64,FIRST' });
    await settle();
    expect((t.host.querySelector('.link-qr') as HTMLImageElement).src).toContain('SECOND');
  });
});
