import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KEY, settingsFixture, settingsHost } from './fixtures';
import { settingsScreen } from './Settings';
import type { ScanStatus } from './useSettingsForm';

const GB = 1024 ** 3;
const space = (path: string, free = 500, exists = true) => ({ path, exists, freeBytes: exists ? free * GB : null, totalBytes: exists ? 1000 * GB : null });
const folders = {
  moviesRoots: [space('D:\\Media\\Movies')],
  showsRoots: [space('D:\\Media\\Shows', 10), space('E:\\Shows', 500, false)],
  animeRoots: [space('D:\\Media\\Anime')],
};
const idle: ScanStatus = { running: false, startedAt: null, finishedAt: null, current: null, added: [], linked: 0, missing: 0, unmatched: [], error: null };
const unmatched = [
  { type: 'movie' as const, root: 'D:\\Media\\Movies', folder: 'Dun (2021)', guess: { title: 'Dun', year: 2021 }, reason: 'No clear match on TMDB' },
  { type: 'anime' as const, root: 'D:\\Media\\Anime', folder: 'Frieren S2', guess: { title: 'Frieren', year: null }, reason: 'Two close matches' },
];
const done: ScanStatus = { ...idle, finishedAt: '2026-12-01T10:00:00Z', added: [{ id: 1, type: 'movie', title: 'Dune' }, { id: 2, type: 'movie', title: 'Heat' }], linked: 14, missing: 1, unmatched };
const found = [
  { type: 'movie', tmdbId: 438631, title: 'Dune', year: 2021, poster: null, overview: '', libraryId: null },
  { type: 'movie', tmdbId: 1, title: 'Dune', year: 1984, poster: null, overview: '', libraryId: 7 },
  { type: 'movie', tmdbId: 2, title: 'Dune: Part Two', year: 2024, poster: null, overview: '', libraryId: null },
];

describe('Settings: Library', () => {
  const t = settingsHost();
  beforeEach(t.setup);
  afterEach(t.teardown);

  const routes = (over: Record<string, unknown> = {}) => ({
    '/api/auth/status': { user: { role: 'admin' } },
    '/api/settings': settingsFixture({ showsRoots: ['D:\\Media\\Shows', 'E:\\Shows'] }),
    '/api/system/folders': folders,
    '/api/library/scan': done,
    'POST /api/settings/test/ffmpeg': { ok: true, message: 'ok' },
    ...over,
  });
  const open = async (over: Record<string, unknown> = {}) => {
    const m = await t.mount((s) => settingsScreen(s), routes(over));
    await t.press(t.byKey('sec:library'));
    return m;
  };
  /** The list row holding a button (rows have no focusable body here). */
  const row = (key: string) => t.byKey(key + (key.indexOf('root:') === 0 ? ':remove' : ':identify')).closest('.list-row') as HTMLElement;
  /** What was written (the Overview's connection tests are not writes). */
  const writes = (net: { requests: { method: string; path: string }[] }) => t.writes(net).filter((w) => w.indexOf('/api/settings/test/') < 0);
  const saveKey = () => (Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0];

  it('lists each type\'s folders with the free space from /api/system/folders', async () => {
    const { net } = await open();
    expect(net.calls).toContain('/api/system/folders');
    expect(t.texts('.list-heading').slice(0, 3)).toEqual(['Movies', 'Shows', 'Anime']);
    expect(row('root:moviesRoots:0').querySelector('.list-row-title')!.textContent).toBe('D:\\Media\\Movies');
    expect(row('root:moviesRoots:0').querySelector('.list-row-sub')!.textContent).toBe('500 GB free of 1000 GB');
    expect(row('root:showsRoots:0').querySelector('.list-row-sub')!.textContent).toBe('10 GB free of 1000 GB · nearly full, new titles go to the next folder');
    expect(row('root:showsRoots:1').querySelector('.list-row-error')!.textContent).toBe('Folder not found');
  });

  it('Remove drops the folder from the form (not saved yet) and shows the save bar', async () => {
    await open();
    await t.press(t.byKey('root:animeRoots:0:remove'));
    expect(t.host.querySelector('[data-key="root:animeRoots:0"]')).toBeNull();
    expect(t.host.textContent).toContain('No folder yet.');
    expect(t.host.querySelector('.save-bar')!.textContent).toContain('Unsaved changes');
  });

  it('Add folder opens the keyboard for a path; Save adds it to the form', async () => {
    const { net } = await open();
    await t.press(t.byKey('add:moviesRoots'));
    expect(t.host.querySelector('.edit-text h1')!.textContent).toBe('Movies folder');
    await t.type('e:\\films');
    await t.press(saveKey());
    expect(t.host.querySelector('.edit-text')).toBeNull();
    expect(row('root:moviesRoots:1').querySelector('.list-row-title')!.textContent).toBe('e:\\films');
    expect(t.host.querySelector('.save-bar')).not.toBeNull();
    expect(writes(net)).toEqual([]);
  });

  it('saving sends the edited folders (PIN first)', async () => {
    const { net } = await open({ 'PUT /api/settings': settingsFixture() });
    await t.press(t.byKey('root:animeRoots:0:remove'));
    await t.press(t.byKey('savebar:save'));
    await t.digits('1234');
    const put = net.requests.filter((r) => r.method === 'PUT')[0];
    expect((put.body as { animeRoots: string[] }).animeRoots).toEqual([]);
  });

  it('Keep free on each drive is a number', async () => {
    await open();
    await t.press(t.byKey('f:minFree'));
    expect(t.byKey('f:minFree').querySelector('.number-value')!.textContent).toBe('20');
    await t.pressKey(KEY.right);
    expect(t.byKey('f:minFree').querySelector('.number-value')!.textContent).toBe('21');
    expect(t.host.querySelector('.save-bar')).not.toBeNull();
  });

  it('shows the last scan and the folders that need identifying', async () => {
    await open();
    expect(t.host.querySelector('.scan-line')!.textContent).toContain('2 titles added, 14 files found, 1 missing file removed.');
    expect(t.texts('.list-heading')).toContain('Needs identifying (2)');
    expect(row('unmatched:identify:movie:Dun (2021)').querySelector('.list-row-title')!.textContent).toBe('Dun (2021)');
    expect(row('unmatched:identify:movie:Dun (2021)').querySelector('.list-row-sub')!.textContent).toBe('No clear match on TMDB');
    expect(row('unmatched:identify:movie:Dun (2021)').querySelector('.badge')!.textContent).toBe('Movie');
  });

  it('while a scan runs it says what it is looking at, and Scan now is off', async () => {
    await open({ '/api/library/scan': { ...idle, running: true, current: 'Dune (2021)' } });
    expect(t.host.querySelector('.scan-line')!.textContent).toBe('Looking at Dune (2021)…');
    expect(t.byKey('scan:now').textContent).toBe('Scanning…');
    expect(t.byKey('scan:now').getAttribute('aria-disabled')).toBe('true');
    await t.press(t.byKey('scan:now'));
    expect(t.host.textContent).not.toContain('PIN for');
  });

  it('Scan now asks for the PIN, then starts the scan and asks for its status again', async () => {
    let state = idle;
    const { net } = await open({
      '/api/library/scan': () => Promise.resolve(state),
      'POST /api/library/scan': () => Promise.resolve((state = { ...idle, running: true })),
    });
    expect(t.byKey('scan:now').textContent).toBe('Scan now');
    await t.press(t.byKey('scan:now'));
    expect(t.host.textContent).toContain('PIN for ann');
    await t.digits('1234');
    expect(writes(net)).toEqual(['POST /api/library/scan']);
    expect(net.calls.filter((c) => c === '/api/library/scan').length).toBeGreaterThan(1);
    expect(t.byKey('scan:now').textContent).toBe('Scanning…');
  });

  it('a refused scan shows the server\'s message', async () => {
    const { failWith } = await import('../testing');
    await open({ '/api/library/scan': idle, 'POST /api/library/scan': failWith(409, { error: 'A scan is already running' }) });
    await t.press(t.byKey('scan:now'));
    await t.digits('1234');
    expect(t.host.querySelector('.manage-error')!.textContent).toBe('A scan is already running');
  });

  it('Scan every (hours) is a number kept in the form', async () => {
    await open();
    await t.press(t.byKey('f:scanHours'));
    await t.pressKey(KEY.right);
    expect(t.byKey('f:scanHours').querySelector('.number-value')!.textContent).toBe('7');
    expect(t.host.querySelector('.save-bar')).not.toBeNull();
  });

  it('Identify searches by the guessed title and lists what is not in the library yet', async () => {
    const { net } = await open({ '/api/discover/search?type=movie&q=Dun': found });
    await t.press(t.byKey('unmatched:identify:movie:Dun (2021):identify'));
    expect(net.calls).toContain('/api/discover/search?type=movie&q=Dun');
    expect(t.host.querySelector('h2')!.textContent).toBe('Which movie is “Dun (2021)”?');
    expect(t.texts('.choice-btn')).toEqual(['Dune (2021)', 'Dune: Part Two (2024)', 'Search again', 'None of these']);
  });

  it('picking a title asks for the PIN, sends it to /api/library/identify and takes the new scan status', async () => {
    let state = done;
    const { net } = await open({
      '/api/library/scan': () => Promise.resolve(state),
      '/api/discover/search?type=movie&q=Dun': found,
      'POST /api/library/identify': () => Promise.resolve({ id: 9, status: (state = { ...done, unmatched: [unmatched[1]] }) }),
    });
    await t.press(t.byKey('unmatched:identify:movie:Dun (2021):identify'));
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    expect(t.host.textContent).toContain('PIN for ann');
    await t.digits('1234');
    expect(writes(net)).toEqual(['POST /api/library/identify']);
    expect(net.requests.filter((r) => r.path === '/api/library/identify')[0].body).toEqual({ type: 'movie', root: 'D:\\Media\\Movies', folder: 'Dun (2021)', tmdbId: 438631 });
    expect(t.texts('.list-heading')).toContain('Needs identifying (1)');
  });

  it('None of these does nothing; no matches says so on the row', async () => {
    const { net } = await open({ '/api/discover/search?type=movie&q=Dun': found, '/api/discover/search?type=anime&q=Frieren': [found[1]] });
    await t.press(t.byKey('unmatched:identify:movie:Dun (2021):identify'));
    await t.press(t.host.querySelectorAll('.choice-btn')[3] as HTMLElement);
    expect(writes(net)).toEqual([]);
    await t.press(t.byKey('unmatched:identify:anime:Frieren S2:identify'));
    expect(row('unmatched:identify:anime:Frieren S2').querySelector('.list-row-error')!.textContent).toBe('Nothing new matches “Frieren”');
  });

  it('more than four matches: More… shows the rest (F2)', async () => {
    const many = [1, 2, 3, 4, 5, 6].map((n) => ({ type: 'movie', tmdbId: n, title: 'Dune ' + n, year: 2000 + n, poster: null, overview: '', libraryId: null }));
    await open({ '/api/discover/search?type=movie&q=Dun': many });
    await t.press(t.byKey('unmatched:identify:movie:Dun (2021):identify'));
    expect(t.texts('.choice-btn')).toEqual(['Dune 1 (2001)', 'Dune 2 (2002)', 'Dune 3 (2003)', 'Dune 4 (2004)', 'More…', 'Search again', 'None of these']);
    await t.press(t.host.querySelectorAll('.choice-btn')[4] as HTMLElement);
    expect(t.texts('.choice-btn')).toEqual(['Dune 5 (2005)', 'Dune 6 (2006)', 'Search again', 'None of these']);
  });

  it('Search again types a new query and lists what it finds (F2)', async () => {
    const { net } = await open({ '/api/discover/search?type=movie&q=Dun': found, '/api/discover/search?type=movie&q=dune%20part': [found[2]] });
    await t.press(t.byKey('unmatched:identify:movie:Dun (2021):identify'));
    await t.press(t.host.querySelectorAll('.choice-btn')[2] as HTMLElement);
    expect(t.host.querySelector('.edit-text h1')!.textContent).toBe('Search for');
    expect((t.host.querySelector('.field-input') as HTMLInputElement).value).toBe('Dun');
    for (let i = 0; i < 3; i++) await act(async () => (Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Delete')[0].click());
    await t.type('dune part');
    await t.press(saveKey());
    expect(net.calls).toContain('/api/discover/search?type=movie&q=dune%20part');
    expect(t.texts('.choice-btn')).toEqual(['Dune: Part Two (2024)', 'Search again', 'None of these']);
  });

  it('adding a folder already in the list does nothing (F3)', async () => {
    await open();
    await t.press(t.byKey('add:moviesRoots'));
    await t.type('d:\\media\\movies\\');
    await t.press(saveKey());
    expect(t.host.querySelector('[data-key="root:moviesRoots:1:remove"]')).toBeNull();
    expect(t.host.querySelector('.save-bar')).toBeNull();
  });

  it('keeps the website\'s explanations, and lists the titles the last scan added (F5)', async () => {
    await open();
    expect(t.host.textContent).toContain('a title’s later episodes stay with it, and it moves to another folder if a download won’t fit');
    expect(t.host.textContent).toContain('(it plays as one series)');
    expect(t.host.textContent).toContain('[tmdbid-438631] / [anilist-154587]');
    expect(t.texts('.list-row-title')).toContain('Dune');
    expect(t.texts('.list-row-title')).toContain('Heat');
  });

  it('with unsaved edits, Scan now says to save first (F6)', async () => {
    await open();
    expect(t.host.textContent).not.toContain('Save first to use your changes.');
    await t.press(t.byKey('root:animeRoots:0:remove'));
    expect(t.host.textContent).toContain('Save first to use your changes.');
  });

  it('Back with unsaved folder changes asks "Save changes?" before leaving Settings', async () => {
    await open();
    await t.press(t.byKey('root:animeRoots:0:remove'));
    await t.pressKey(KEY.back);
    expect(t.host.querySelector('h2')!.textContent).toBe('Save changes?');
    expect(t.host.querySelector('.choice-btn.focused')!.textContent).toBe('Keep editing');
  });

  it('the focus stays among the folders after one is removed', async () => {
    await open();
    await t.press(t.byKey('root:showsRoots:0:remove'));
    expect(t.focused()!.closest('.settings-main')).not.toBeNull();
  });

  it('turns grouping titles into collections off (saved behind the PIN)', async () => {
    const { net } = await open({ 'PUT /api/settings': settingsFixture({ autoCollections: false }) });
    expect(t.byKey('f:autoCollections').querySelector('.chip')!.textContent).toBe('On');
    await t.press(t.byKey('f:autoCollections'));
    expect(t.byKey('f:autoCollections').querySelector('.chip')!.textContent).toBe('Off');
    await t.press(t.byKey('savebar:save'));
    await t.digits('1234');
    expect((net.requests.filter((r) => r.method === 'PUT' && r.path === '/api/settings')[0].body as { autoCollections: boolean }).autoCollections).toBe(false);
  });

  it('keeps the setting you just changed in view when the save bar appears', async () => {
    await open();
    const box = t.byKey('f:autoCollections') as HTMLElement & { scrollIntoViewIfNeeded?: (center?: boolean) => void };
    let shown = 0;
    box.scrollIntoViewIfNeeded = () => {
      if (t.host.querySelector('.save-bar')) shown++;
    };
    await t.press(box);
    expect(t.host.querySelector('.save-bar')).not.toBeNull();
    expect(shown).toBe(1);
  });
});
