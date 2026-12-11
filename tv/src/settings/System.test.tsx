import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failWith, settle } from '../testing';
import { settingsFixture, settingsHost } from './fixtures';
import { settingsScreen } from './Settings';
import type { UpdateInfo } from './useSettingsForm';

const job = { state: 'idle' as const, error: null, log: [], target: null };
const upToDate: UpdateInfo = { current: '0.12.0', repo: 'x/y', latest: { version: '0.12.0', name: '', notes: '', url: 'u', publishedAt: '' }, available: false, checkedAt: '2026-12-10T10:00:00Z', error: null, job };
const available: UpdateInfo = { ...upToDate, latest: { version: '0.13.0', name: 'n', notes: 'Faster scans\n- Fixed things', url: 'u', publishedAt: '' }, available: true };

describe('Settings: System', () => {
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
      '/api/settings': settingsFixture(),
      '/api/system/folders': { moviesRoots: [], showsRoots: [], animeRoots: [] },
      'POST /api/settings/test/ffmpeg': { ok: true, message: 'ok' },
      '/api/system/autostart': { supported: true, enabled: false },
      '/api/system/update': upToDate,
      ...over,
    });
    await t.press(t.byKey('sec:system'));
    return m;
  };
  const tick = async (ms: number) => {
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
    await settle();
  };
  const writes = (net: { requests: { method: string; path: string }[] }) => t.writes(net).filter((w) => w.indexOf('/api/settings/test/') < 0);

  it('Start with Windows is off, and flips behind the PIN with PUT /api/system/autostart', async () => {
    const { net } = await open({ 'PUT /api/system/autostart': { supported: true, enabled: true } });
    expect(t.byKey('f:autostart').querySelector('.chip')!.textContent).toBe('Off');
    await t.press(t.byKey('f:autostart'));
    expect(t.host.textContent).toContain('PIN for ann');
    await t.digits('1234');
    expect(writes(net)).toEqual(['PUT /api/system/autostart']);
    expect(net.requests.filter((r) => r.method === 'PUT')[0].body).toEqual({ enabled: true });
    expect(t.byKey('f:autostart').querySelector('.chip')!.textContent).toBe('On');
  });

  it('no Start with Windows row where the server does not support it', async () => {
    await open({ '/api/system/autostart': { supported: false, enabled: false } });
    expect(t.host.querySelector('[data-key="f:autostart"]')).toBeNull();
  });

  it('shows the installed version and Check for updates posts /api/system/update/check (no PIN)', async () => {
    const { net } = await open({ 'POST /api/system/update/check': { ...upToDate, checkedAt: '2026-12-11T09:00:00Z' } });
    expect(t.host.querySelector('.update-status')!.textContent).toContain('Up to date (v0.12.0)');
    await t.press(t.byKey('update:check'));
    expect(t.host.textContent).not.toContain('PIN for');
    expect(net.requests.filter((r) => r.path === '/api/system/update/check').length).toBe(1);
  });

  it('the automatic check is a form toggle saved with the form', async () => {
    const { net } = await open({ 'PUT /api/settings': settingsFixture({ autoCheckUpdates: false }) });
    expect(t.byKey('f:autoCheckUpdates').querySelector('.chip')!.textContent).toBe('On');
    await t.press(t.byKey('f:autoCheckUpdates'));
    await t.press(t.byKey('savebar:save'));
    await t.digits('1234');
    expect((net.requests.filter((r) => r.method === 'PUT' && r.path === '/api/settings')[0].body as { autoCheckUpdates: boolean }).autoCheckUpdates).toBe(false);
  });

  it('an available update shows its version and notes and offers Install update', async () => {
    await open({ '/api/system/update': available });
    expect(t.host.querySelector('.update-status')!.textContent).toBe('v0.13.0 is available. You have v0.12.0.');
    expect(t.host.querySelector('.update-notes')!.textContent).toContain('Faster scans');
    expect(t.byKey('update:install').textContent).toBe('Install update');
    expect(t.host.querySelector('[data-key="update:check"]')).toBeNull();
  });

  it('Install update asks for the PIN, posts the install, then waits for the restart and the new version', async () => {
    let now: unknown = available;
    const { net } = await open({
      '/api/system/update': () => (now instanceof Error ? Promise.reject(now) : Promise.resolve(now)),
      'POST /api/system/update/install': () => Promise.resolve({ ...available, job: { ...job, state: 'downloading' } }),
    });
    await t.press(t.byKey('update:install'));
    expect(t.host.textContent).toContain('PIN for ann');
    await t.digits('1234');
    expect(writes(net)).toEqual(['POST /api/system/update/install']);
    expect(t.host.querySelector('.update-title')!.textContent).toBe('Installing… Foxbloom will restart');
    expect(t.host.querySelector('[data-key="update:install"]')).toBeNull();
    // Building...
    now = { ...available, job: { ...job, state: 'building' } };
    await tick(3000);
    expect(t.host.querySelector('.update-run')!.textContent).toContain('Building…');
    // The server goes away.
    now = new Error('down');
    await tick(3000);
    expect(t.host.querySelector('.update-run')!.textContent).toContain('Waiting for Foxbloom to start again…');
    // And comes back as the new version.
    now = { ...upToDate, current: '0.13.0', latest: { ...upToDate.latest!, version: '0.13.0' } };
    await tick(3000);
    expect(t.host.querySelector('.update-run')).toBeNull();
    expect(t.host.querySelector('.update-done')!.textContent).toBe('Foxbloom is back, now v0.13.0');
  });

  it('a failed update shows the reason and says nothing changed', async () => {
    let now: unknown = available;
    await open({ '/api/system/update': () => Promise.resolve(now), 'POST /api/system/update/install': () => Promise.resolve({ ...available, job: { ...job, state: 'downloading' } }) });
    await t.press(t.byKey('update:install'));
    await t.digits('1234');
    now = { ...available, job: { ...job, state: 'failed', error: 'npm install failed' } };
    await tick(3000);
    expect(t.host.querySelector('.update-run')).toBeNull();
    expect(t.host.querySelector('.manage-error')!.textContent).toBe('npm install failed');
  });

  it('a refused install shows the server\'s message', async () => {
    await open({ '/api/system/update': available, 'POST /api/system/update/install': failWith(409, { error: 'An update is already running' }) });
    await t.press(t.byKey('update:install'));
    await t.digits('1234');
    expect(t.host.querySelector('.manage-error')!.textContent).toBe('An update is already running');
    expect(t.host.querySelector('.update-run')).toBeNull();
  });
});
