import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { downloadsScreen } from '../screens/Downloads';
import { focusElement } from '../focus';
import { KEY, settingsFixture, settingsHost } from './fixtures';
import { settingsScreen } from './Settings';

const space = (path: string) => ({ path, exists: true, freeBytes: 500 * 1024 ** 3, totalBytes: 1000 * 1024 ** 3 });
const folders = { moviesRoots: [space('D:\\Media\\Movies')], showsRoots: [space('D:\\Media\\Shows'), space('E:\\Shows')], animeRoots: [space('D:\\Media\\Anime')] };
const admin = { user: { role: 'admin', needsApproval: false } };
const user = { user: { role: 'user', needsApproval: false } };
const SECTION_LABELS = ['Overview', 'Library', 'Connections', 'Downloading', 'Playback', 'Watchlists', 'Users', 'System', 'My account'];

describe('Settings screen', () => {
  const t = settingsHost();
  beforeEach(t.setup);
  afterEach(t.teardown);

  const adminRoutes = (over: Record<string, unknown> = {}) => ({
    '/api/auth/status': admin,
    '/api/settings': settingsFixture(),
    '/api/system/folders': folders,
    'POST /api/settings/test/tmdb': { ok: true, message: 'Connected' },
    'POST /api/settings/test/prowlarr': { ok: true, message: 'Prowlarr 1.2.3' },
    'POST /api/settings/test/qbittorrent': { ok: false, message: 'Wrong username or password' },
    'POST /api/settings/test/ffmpeg': { ok: true, message: 'FFmpeg 7.0 · converting with CPU (x264)' },
    ...over,
  });
  const mount = (routes: Record<string, unknown>) => t.mount((s) => settingsScreen(s), routes);
  const status = (id: string) => t.byKey('status:' + id);
  const detail = (id: string) => status(id).querySelector('.status-detail')!.textContent;

  it('an admin sees the nine sections with Overview first and chosen, with its line', async () => {
    await mount(adminRoutes());
    expect(t.texts('.settings-nav-item')).toEqual(SECTION_LABELS);
    expect(t.host.querySelector('.settings-nav-item.current')!.textContent).toBe('Overview');
    expect(t.host.querySelector('.settings-head h2')!.textContent).toBe('Overview');
    expect(t.host.querySelector('.settings-blurb')!.textContent).toBe('What’s set up, and what still needs attention.');
  });

  it('starts with the focus on the first section', async () => {
    await mount(adminRoutes());
    expect(t.focused()!.getAttribute('data-key')).toBe('sec:overview');
  });

  it('Overview: Library folders counts the folders from /api/system/folders', async () => {
    const { net } = await mount(adminRoutes());
    expect(net.calls).toContain('/api/system/folders');
    expect(status('folders').querySelector('.status-label')!.textContent).toBe('Library folders');
    expect(detail('folders')).toBe('4 folders. Movies, shows and anime each have one.');
    expect(status('folders').querySelector('.status-mark')!.className).toContain('ok');
  });

  it('Overview: a type without a folder is named', async () => {
    await mount(adminRoutes({ '/api/system/folders': { ...folders, animeRoots: [] } }));
    expect(detail('folders')).toBe('3 folders. Missing a folder for: anime.');
    expect(status('folders').querySelector('.status-mark')!.className).toContain('bad');
  });

  it('Overview: tests TMDB, Prowlarr, qBittorrent and FFmpeg with the form; green tick, red cross with the message', async () => {
    const { net } = await mount(adminRoutes());
    const posts = net.requests.filter((r) => r.method === 'POST');
    expect(posts.map((p) => p.path).sort()).toEqual(['/api/settings/test/ffmpeg', '/api/settings/test/prowlarr', '/api/settings/test/qbittorrent', '/api/settings/test/tmdb']);
    expect(posts[0].body).toEqual(settingsFixture());
    const mark = (id: string) => status(id).querySelector('.status-mark') as HTMLElement;
    expect(mark('tmdb').textContent).toBe('✓');
    expect(mark('tmdb').className).toContain('ok');
    expect(detail('tmdb')).toBe('Connected');
    expect(detail('prowlarr')).toBe('Prowlarr 1.2.3');
    expect(mark('qbittorrent').textContent).toBe('✕');
    expect(mark('qbittorrent').className).toContain('bad');
    expect(detail('qbittorrent')).toBe('Wrong username or password');
    expect(detail('ffmpeg')).toBe('FFmpeg 7.0 · converting with CPU (x264)');
  });

  it('Overview: a connection that is not set says Not set and is not tested', async () => {
    const { net } = await mount(adminRoutes({ '/api/settings': settingsFixture({ tmdbApiKey: '', prowlarrApiKey: '', qbitUrl: '' }) }));
    expect(detail('tmdb')).toBe('Not set');
    expect(detail('prowlarr')).toBe('Not set');
    expect(detail('qbittorrent')).toBe('Not set');
    expect(status('tmdb').querySelector('.status-mark')!.className).toContain('off');
    expect(net.calls.filter((c) => c.indexOf('/api/settings/test/') === 0)).toEqual(['/api/settings/test/ffmpeg']);
  });

  it('Overview: a test that cannot be asked shows the failure, not a tick', async () => {
    await mount(adminRoutes({ 'POST /api/settings/test/tmdb': new Error('boom') }));
    expect(status('tmdb').querySelector('.status-mark')!.textContent).toBe('✕');
  });

  it('Overview: Watchlists (optional) says whether a service has a client id', async () => {
    await mount(adminRoutes());
    expect(status('watchlists').querySelector('.status-label')!.textContent).toBe('Watchlists (optional)');
    expect(detail('watchlists')).toBe('Let people connect their Simkl or AniList lists.');
    t.teardown();
    t.setup();
    await mount(adminRoutes({ '/api/settings': settingsFixture({ simklClientId: 'abc' }) }));
    expect(detail('watchlists')).toBe('Simkl can be connected.');
  });

  it('OK on a status line opens its section, with the focus in its page', async () => {
    await mount(adminRoutes());
    await t.press(status('tmdb'));
    expect(t.host.querySelector('.settings-nav-item.current')!.textContent).toBe('Connections');
    expect(t.host.querySelector('.settings-head h2')!.textContent).toBe('Connections');
    await t.press(t.byKey('sec:overview'));
    await t.press(status('ffmpeg'));
    expect(t.host.querySelector('.settings-nav-item.current')!.textContent).toBe('Playback');
    await t.press(t.byKey('sec:overview'));
    await t.press(status('folders'));
    expect(t.host.querySelector('.settings-nav-item.current')!.textContent).toBe('Library');
    await t.press(t.byKey('sec:overview'));
    await t.press(status('watchlists'));
    expect(t.host.querySelector('.settings-nav-item.current')!.textContent).toBe('Watchlists');
  });

  it('OK on a section shows its blurb and takes the focus into the page', async () => {
    await mount(adminRoutes());
    await t.press(t.byKey('sec:system'));
    expect(t.host.querySelector('.settings-head h2')!.textContent).toBe('System');
    expect(t.host.querySelector('.settings-blurb')!.textContent).toBe('How Foxbloom runs on this PC.');
    await t.press(t.byKey('sec:overview'));
    expect(t.focused()!.getAttribute('data-key')).toBe('status:folders');
  });

  it('Left from the page goes back to the current section in the list, not the one beside the row', async () => {
    await mount(adminRoutes());
    await t.press(t.byKey('sec:overview'));
    expect(t.focused()!.getAttribute('data-key')).toBe('status:folders');
    // (jsdom has no layout, so the move itself is made by hand: the listener sees Left, then the focus landing in the list.)
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: KEY.left }));
      focusElement(t.byKey('sec:system'), t.host);
    });
    expect(t.focused()!.getAttribute('data-key')).toBe('sec:overview');
  });

  it('Right from the list goes to the top of the page', async () => {
    await mount(adminRoutes());
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: KEY.right }));
      focusElement(t.byKey('status:ffmpeg'), t.host);
    });
    expect(t.focused()!.getAttribute('data-key')).toBe('status:folders');
  });

  it('Check again asks every connection again', async () => {
    const { net } = await mount(adminRoutes());
    const before = net.requests.filter((r) => r.method === 'POST').length;
    await t.press(t.byKey('overview:again'));
    expect(net.requests.filter((r) => r.method === 'POST').length).toBe(before * 2);
  });

  it('a plain user sees only the Account page and no admin route is called', async () => {
    const { net } = await mount({ '/api/auth/status': user });
    expect(t.host.querySelector('.settings-nav')).toBeNull();
    expect(t.host.querySelector('.settings-title')!.textContent).toBe('Account');
    expect(t.host.textContent).toContain('Change your picture on the website');
    const bad = net.calls.filter((c) => /^\/api\/(settings|system|users)/.test(c));
    expect(bad).toEqual([]);
  });

  it('opens from the menu bar: the Settings icon', async () => {
    await t.mount((s) => downloadsScreen(s), { ...adminRoutes(), '/api/queue': [] });
    await t.press(t.byKey('nav-settings'));
    expect(t.host.querySelector('[data-screen="settings"]')).not.toBeNull();
    expect(t.host.querySelector('.nav-icon.current')!.getAttribute('aria-label')).toBe('Settings');
    expect(t.texts('.settings-nav-item')).toEqual(SECTION_LABELS);
  });
});
