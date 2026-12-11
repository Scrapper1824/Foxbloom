import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settingsFixture, settingsHost } from './fixtures';
import { settingsScreen } from './Settings';

describe('Settings: Connections', () => {
  const t = settingsHost();
  beforeEach(t.setup);
  afterEach(t.teardown);

  const open = async (over: Record<string, unknown> = {}, settings = settingsFixture()) => {
    const m = await t.mount((s) => settingsScreen(s), {
      '/api/auth/status': { user: { role: 'admin' } },
      '/api/settings': settings,
      '/api/system/folders': { moviesRoots: [], showsRoots: [], animeRoots: [] },
      'POST /api/settings/test/tmdb': { ok: true, message: 'Connected' },
      'POST /api/settings/test/omdb': { ok: true, message: 'Connected' },
      'POST /api/settings/test/prowlarr': { ok: true, message: 'Prowlarr 1.2.3' },
      'POST /api/settings/test/qbittorrent': { ok: false, message: 'Wrong username or password' },
      'POST /api/settings/test/ffmpeg': { ok: true, message: 'ok' },
      ...over,
    });
    await t.press(t.byKey('sec:connections'));
    m.net.requests.length = 0; // from here on: only what the Connections page does
    m.net.calls.length = 0;
    return m;
  };
  const row = (id: string) => t.byKey('f:' + id);
  const value = (id: string) => row(id).querySelector('.field-row-value')!.textContent;
  const hint = (id: string) => row(id).querySelector('.field-row-hint')!.textContent;

  it('shows the three groups with the website\'s fields and hints', async () => {
    await open();
    expect(t.texts('.connections .list-heading')).toEqual(['Movie & show info', 'Prowlarr · finds releases', 'qBittorrent · downloads them']);
    expect(t.texts('.connections .field-row-label')).toEqual(['TMDB API key', 'OMDb API key (optional)', 'URL', 'API key', 'Web UI URL', 'Username', 'Password', 'Category']);
    expect(hint('tmdbApiKey')).toContain('Free at themoviedb.org');
    expect(hint('omdbApiKey')).toContain('omdbapi.com (1,000 lookups a day)');
    expect(hint('prowlarrApiKey')).toBe('Prowlarr → Settings → General → API Key');
    expect(hint('qbitUrl')).toContain('Web UI must be turned on');
    expect(hint('qbitCategory')).toBe('Foxbloom only tracks torrents in this category.');
    expect(value('prowlarrUrl')).toBe('http://localhost:9696');
    expect(value('qbitUsername')).toBe('admin');
    expect(value('qbitCategory')).toBe('foxbloom');
  });

  it('keys and the password show as set / Not set and never as the stored value', async () => {
    await open();
    expect(t.host.querySelector('.connections')!.textContent).not.toContain('********');
    expect(value('tmdbApiKey')).toContain('(set)');
    expect(value('prowlarrApiKey')).toContain('(set)');
    expect(value('qbitPassword')).toContain('(set)');
    expect(value('omdbApiKey')).toBe('Not set');
  });

  it('a secret is replaced by typing a new one', async () => {
    await open();
    await t.press(row('omdbApiKey'));
    expect((t.host.querySelector('.field-input') as HTMLInputElement).type).toBe('password');
    await t.type('k3y');
    await t.press((Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0]);
    expect(value('omdbApiKey')).toContain('(set)');
    expect(t.host.querySelector('.save-bar')).not.toBeNull();
  });

  it('each Test posts to /api/settings/test/<service> with the form as it is on screen, with no PIN', async () => {
    const { net } = await open();
    await t.press(row('omdbApiKey'));
    await t.type('k3y');
    await t.press((Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0]);
    await t.press(t.byKey('test:omdb'));
    expect(net.requests.map((r) => r.method + ' ' + r.path)).toEqual(['POST /api/settings/test/omdb']);
    expect((net.requests[0].body as { omdbApiKey: string }).omdbApiKey).toBe('k3y');
    expect(net.requests[0].body).toEqual({ ...settingsFixture(), omdbApiKey: 'k3y' });
    expect(t.host.textContent).not.toContain('PIN for');
  });

  it('shows "✓ message" in green or "✕ message" in red next to the button', async () => {
    await open();
    await t.press(t.byKey('test:tmdb'));
    const ok = t.byKey('test:tmdb').parentElement!.querySelector('.test-result') as HTMLElement;
    expect(ok.textContent).toBe('✓ Connected');
    expect(ok.className).toContain('ok');
    await t.press(t.byKey('test:qbittorrent'));
    const bad = t.byKey('test:qbittorrent').parentElement!.querySelector('.test-result') as HTMLElement;
    expect(bad.textContent).toBe('✕ Wrong username or password');
    expect(bad.className).toContain('bad');
    await t.press(t.byKey('test:prowlarr'));
    expect(t.byKey('test:prowlarr').parentElement!.textContent).toContain('✓ Prowlarr 1.2.3');
  });

  it('a Test that cannot be asked shows why', async () => {
    await open({ 'POST /api/settings/test/prowlarr': 500 });
    await t.press(t.byKey('test:prowlarr'));
    expect(t.byKey('test:prowlarr').parentElement!.querySelector('.test-result')!.textContent).toMatch(/^✕ /);
  });

  it('changing a setting forgets that service\'s old answer', async () => {
    await open();
    await t.press(t.byKey('test:qbittorrent'));
    expect(t.byKey('test:qbittorrent').parentElement!.querySelector('.test-result')).not.toBeNull();
    await t.press(row('qbitUsername'));
    await t.type('x');
    await t.press((Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0]);
    expect(t.byKey('test:qbittorrent').parentElement!.querySelector('.test-result')).toBeNull();
  });

  it('a test still running (here the Overview\'s own check) is not sent again', async () => {
    let release: (v: unknown) => void = () => {};
    const { net } = await open({ 'POST /api/settings/test/tmdb': () => new Promise((r) => (release = r)) });
    expect(t.byKey('test:tmdb').textContent).toBe('Testing…');
    await t.press(t.byKey('test:tmdb'));
    expect(net.requests.length).toBe(0);
    release({ ok: true, message: 'Connected' });
  });
});
