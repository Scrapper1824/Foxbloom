import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import { focusElement } from '../focus';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import { Search } from './Search';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const media = (id: number, title: string, has_file: boolean) => ({ id, type: 'movie', title, year: 2020, poster: null, backdrop: null, overview: null, status: null, has_file, episodeCount: 0, episodeFileCount: 0, season_names: {} });

describe('Search', () => {
  let host: HTMLElement;
  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
  });

  it('typing on the keyboard finds downloaded titles by name', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const { fetchFn } = routeFetch({ '/api/media': [media(1, 'Moonlight', true), media(2, 'Moon Wanted', false), media(3, 'Other', true)] });
    const session = new Session(profile, fetchFn);
    await act(async () => {
      render(<App initial={{ name: 'search', render: () => <Search session={session} /> }} />, host);
    });
    await settle();
    const key = (t: string) => (Array.prototype.slice.call(host.querySelectorAll('.key')) as HTMLButtonElement[]).filter((b) => b.textContent === t)[0];
    'moon'.split('').forEach((c) => act(() => key(c).click()));
    await settle();
    const names = Array.prototype.slice.call(host.querySelectorAll('.tile-title')).map((e: Element) => e.textContent);
    expect(names).toEqual(['Moonlight']);
  });

  it('Back from a result keeps the query and focuses the same result', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const { fetchFn } = routeFetch({
      '/api/media': [media(1, 'Moonlight', true), media(3, 'Moonrise', true)],
      '/api/media/3': { ...media(3, 'Moonrise', true), episodes: [], play: null },
      '/api/play/progress/3': {},
    });
    const session = new Session(profile, fetchFn);
    await act(async () => {
      render(<App initial={{ name: 'search', render: () => <Search session={session} /> }} />, host);
    });
    await settle();
    const key = (t: string) => (Array.prototype.slice.call(host.querySelectorAll('.key')) as HTMLButtonElement[]).filter((b) => b.textContent === t)[0];
    'moon'.split('').forEach((c) => act(() => key(c).click()));
    await settle();
    await act(async () => {
      focusElement(host.querySelector('[data-key="search:1"]') as HTMLElement, host);
    });
    const press = (keyCode: number) =>
      act(async () => {
        window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
      });
    await press(13);
    await settle();
    expect(host.querySelector('.title-page')).not.toBeNull();
    await press(10009);
    await settle();
    expect((host.querySelector('.field-input') as HTMLInputElement).value).toBe('moon');
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('search:1');
  });

  it('result rows show three tiles, so the fourth (and its focus ring) is never cut off in the narrow right pane', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const { fetchFn } = routeFetch({ '/api/media': [1, 2, 3, 4, 5].map((n) => media(n, 'Moon ' + n, true)) });
    const session = new Session(profile, fetchFn);
    await act(async () => {
      render(<App initial={{ name: 'search', render: () => <Search session={session} /> }} />, host);
    });
    await settle();
    const key = (t: string) => (Array.prototype.slice.call(host.querySelectorAll('.key')) as HTMLButtonElement[]).filter((b) => b.textContent === t)[0];
    'moon'.split('').forEach((c) => act(() => key(c).click()));
    await settle();
    const box = host.querySelector('.poster-row') as HTMLElement;
    expect(box.scrollLeft).toBe(0);
    await act(async () => {
      focusElement(host.querySelector('[data-key="search:3"]') as HTMLElement, host);
    });
    // With four visible tiles the 4th would already be in view and the row would not move; with three it slides by one tile.
    expect(box.scrollLeft).toBeGreaterThan(0);
  });

  describe('titles to request', () => {
    const found = (type: string, title: string, extra: Record<string, unknown> = {}) => ({ type, tmdbId: 7, title, year: 2021, poster: null, overview: '', libraryId: null, ...extra });
    const setup = async (routes: Record<string, unknown>) => {
      saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
      const { fetchFn, calls } = routeFetch({ '/api/media': [media(1, 'Dune Library', true)], ...routes });
      const session = new Session(profile, fetchFn);
      await act(async () => {
        render(<App initial={{ name: 'search', render: () => <Search session={session} /> }} />, host);
      });
      await settle();
      vi.useFakeTimers();
      return calls;
    };
    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
        for (let i = 0; i < 6; i++) await Promise.resolve();
      });
    const type = async (text: string, gap: number) => {
      const key = (t: string) => (Array.prototype.slice.call(host.querySelectorAll('.key')) as HTMLButtonElement[]).filter((b) => b.textContent === t)[0];
      for (const c of text.split('')) {
        act(() => key(c).click());
        await advance(gap);
      }
    };
    const titles = () => Array.prototype.slice.call(host.querySelectorAll('.row-title')).map((e: Element) => e.textContent);
    const tileNames = () => Array.prototype.slice.call(host.querySelectorAll('.tile-title')).map((e: Element) => e.textContent);
    const discoverCalls = (calls: string[]) => calls.filter((c) => c.indexOf('/api/discover/search') === 0);
    afterEach(() => vi.useRealTimers());

    it('shows library matches first, then titles to request by type', async () => {
      const calls = await setup({
        '/api/discover/search?type=movie&q=dune': [found('movie', 'Dune Movie')],
        '/api/discover/search?type=show&q=dune': [found('show', 'Dune Show')],
        '/api/discover/search?type=anime&q=dune': [found('anime', 'Dune Anime', { anilistId: 9, tmdbId: undefined })],
      });
      await type('dune', 0);
      await advance(600);
      expect(discoverCalls(calls).sort()).toEqual(['/api/discover/search?type=anime&q=dune', '/api/discover/search?type=movie&q=dune', '/api/discover/search?type=show&q=dune']);
      expect(titles()).toEqual(['In your library', 'Movies', 'Shows', 'Anime']);
    });

    it('leaves out rows with no results', async () => {
      await setup({ '/api/discover/search?type=movie&q=dune': [found('movie', 'Dune Movie')], '/api/discover/search?type=show&q=dune': [], '/api/discover/search?type=anime&q=dune': [] });
      await type('dune', 0);
      await advance(600);
      expect(titles()).toEqual(['In your library', 'Movies']);
    });

    it('moves anime found under Movies or Shows to Anime', async () => {
      await setup({
        '/api/discover/search?type=movie&q=dune': [found('movie', 'Real Movie'), found('movie', 'Cartoon', { tmdbId: 8, isAnime: true })],
        '/api/discover/search?type=show&q=dune': [],
        '/api/discover/search?type=anime&q=dune': [],
      });
      await type('dune', 0);
      await advance(600);
      expect(tileNames()).toContain('Real Movie');
      expect(tileNames()).not.toContain('Cartoon');
    });

    it('searches again only after typing pauses', async () => {
      const calls = await setup({});
      await type('dune', 100);
      expect(discoverCalls(calls)).toEqual([]);
      await advance(600);
      expect(discoverCalls(calls).length).toBe(3);
    });

    it('does not search for a blank query', async () => {
      const calls = await setup({});
      await advance(2000);
      expect(discoverCalls(calls)).toEqual([]);
    });

    it('one failed type does not hide the others: the rows that answered still show, with no error', async () => {
      await setup({ '/api/discover/search?type=movie&q=dune': 500, '/api/discover/search?type=show&q=dune': [found('show', 'Dune Show')], '/api/discover/search?type=anime&q=dune': [] });
      await type('dune', 0);
      await advance(600);
      expect(titles()).toEqual(['In your library', 'Shows']);
      expect(host.querySelector('.load-error')).toBeNull();
    });

    it('when all three types fail it keeps the library results and shows the error in place of the new titles', async () => {
      await setup({ '/api/discover/search?type=movie&q=dune': 500, '/api/discover/search?type=show&q=dune': 500, '/api/discover/search?type=anime&q=dune': 500 });
      await type('dune', 0);
      await advance(600);
      expect(titles()).toEqual(['In your library']);
      expect(host.querySelector('.load-error')).not.toBeNull();
    });

    it('an older reply does not overwrite newer results', async () => {
      let release: (v: unknown) => void = () => {};
      await setup({
        '/api/discover/search?type=movie&q=dun': () => new Promise((r) => (release = r)),
        '/api/discover/search?type=show&q=dun': [],
        '/api/discover/search?type=anime&q=dun': [],
        '/api/discover/search?type=movie&q=dune': [found('movie', 'Newer')],
        '/api/discover/search?type=show&q=dune': [],
        '/api/discover/search?type=anime&q=dune': [],
      });
      await type('dun', 0);
      await advance(600);
      await type('e', 0);
      await advance(600);
      await act(async () => {
        release([found('movie', 'Older')]);
        for (let i = 0; i < 6; i++) await Promise.resolve();
      });
      expect(tileNames()).toContain('Newer');
      expect(tileNames()).not.toContain('Older');
    });
  });
});
