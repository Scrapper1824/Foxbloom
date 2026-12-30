import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { focusElement } from '../focus';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import { libraryScreen } from './Library';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const media = (id: number, type: string) => ({ id, type, title: 'T' + id, year: 2020, poster: null, has_file: true, episodeCount: 1, episodeFileCount: 1 });

const item = (id: number, type: string, downloaded = true) => ({ id, type, downloaded });

describe('Library', () => {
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
  const mount = async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({
      '/api/auth/status': {},
      '/api/media?type=movie': [media(1, 'movie')],
      '/api/media?type=show': [media(2, 'show')],
      '/api/media?type=anime': [media(3, 'anime')],
      '/api/collections': [
        { id: 7, name: 'Harry Potter', auto: true, poster: 'https://image.tmdb.org/t/p/w342/c.jpg', items: [item(1, 'movie'), item(4, 'movie'), item(5, 'movie', false)] },
        { id: 8, name: 'Not here yet', auto: true, poster: null, items: [item(6, 'movie', false)] },
        { id: 9, name: 'Date night', auto: false, poster: null, items: [item(1, 'movie'), item(2, 'show')] },
        { id: 10, name: 'Empty', auto: false, poster: null, items: [] },
      ],
      '/api/collections/7': { id: 7, name: 'Harry Potter', auto: true, poster: null, items: [], titles: [media(1, 'movie'), media(4, 'movie'), { ...media(5, 'movie'), has_file: false }] },
      '/api/media/1': { ...media(1, 'movie'), episodes: [], downloads: [], suggestions: [], play: null },
    });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={libraryScreen(session)} />, host);
    });
    await settle();
    return net;
  };
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;
  const click = async (el: Element) => {
    await act(async () => {
      (el as HTMLElement).click();
    });
    await settle();
  };

  const typeAndSearch = async (text: string) => {
    const input = host.querySelector('.edit-text input') as HTMLInputElement;
    expect(input).not.toBeNull();
    await act(async () => {
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const done = (Array.prototype.slice.call(host.querySelectorAll('.edit-text button')) as HTMLElement[]).filter((b) => b.textContent === 'Search')[0];
    await act(async () => {
      done.click();
    });
    await settle();
  };

  it('has a search box beside the types that finds titles by name, says when nothing matches, and Clear brings all back', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/auth/status': {}, '/api/media?type=movie': [media(1, 'movie'), { ...media(4, 'movie'), title: 'Dune' }] });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={libraryScreen(session)} />, host);
    });
    await settle();
    const bar = host.querySelector('.page-bar')!;
    expect(bar.querySelector('.segmented')).not.toBeNull();
    expect(bar.querySelector('[data-key="lib:search"]')!.textContent).toBe('Find in movies');
    expect(host.querySelectorAll('.poster-grid [data-focusable]').length).toBe(2);
    focusElement(byKey('lib:search'), host);
    await click(byKey('lib:search'));
    await typeAndSearch('dun');
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('lib:search');
    expect(session.libraryQuery).toBe('dun');
    expect(byKey('lib:search').textContent).toBe('dun');
    expect((Array.prototype.slice.call(host.querySelectorAll('.poster-grid .tile-title')) as HTMLElement[]).map((e) => e.textContent)).toEqual(['Dune']);
    await click(byKey('lib:search'));
    await typeAndSearch('zzz');
    expect(host.querySelector('.loading')!.textContent).toBe('Nothing in your movies matches "zzz".');
    await click(byKey('lib:search:clear'));
    expect(session.libraryQuery).toBe('');
    expect(host.querySelectorAll('.poster-grid [data-focusable]').length).toBe(2);
    expect(byKey('lib:search').classList.contains('focused')).toBe(true);
  });

  it('picks the type with the same split pill as Watchlist and Discover, the current one marked', async () => {
    const net = await mount();
    const bar = host.querySelector('.segmented')!;
    expect(bar).not.toBeNull();
    expect(Array.prototype.map.call(bar.querySelectorAll('.seg-btn'), (b: Element) => b.textContent)).toEqual(['Movies', 'Shows', 'Anime', 'Collections']);
    expect(byKey('type:movie').className).toContain('on');
    expect(byKey('type:show').className).not.toContain('on');
    await click(byKey('type:show'));
    expect(net.calls).toContain('/api/media?type=show');
    expect(byKey('type:show').className).toContain('on');
    expect(byKey('type:movie').className).not.toContain('on');
    expect(localStorage.getItem('foxbloom.tv.libraryType')).toBe('show');
  });

  const titles = () => (Array.prototype.slice.call(host.querySelectorAll('.poster-grid .tile')) as HTMLElement[]).map((t) => [t.querySelector('.tile-title')!.textContent, t.querySelector('.tile-sub')!.textContent]);
  const back = async () => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 10009 }));
    });
    await settle();
  };

  it('has the collections as a fourth tab: the ones with something downloaded, counting only that', async () => {
    await mount();
    await click(byKey('type:collections'));
    expect(byKey('type:collections').className).toContain('on');
    expect(titles()).toEqual([['Harry Potter', '2 movies'], ['Date night', '2 titles']]);
    expect(byKey('lib:search').textContent).toBe('Find in collections');
    expect(localStorage.getItem('foxbloom.tv.libraryType')).toBe('collections');
    await click(byKey('lib:search'));
    await typeAndSearch('potter');
    expect(titles()).toEqual([['Harry Potter', '2 movies']]);
  });

  it('OK on a collection shows its downloaded titles with the first one focused; Back returns to it in the list', async () => {
    await mount();
    await click(byKey('type:collections'));
    focusElement(byKey('lib-collections:0'), host);
    await click(byKey('lib-collections:0'));
    expect(host.querySelector('h1')!.textContent).toBe('Harry Potter');
    expect(titles().map((t) => t[0])).toEqual(['T1', 'T4']);
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('coll-7:0');
    await back();
    expect(byKey('type:collections').className).toContain('on');
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('lib-collections:0');
  });

  it('says so when there are no collections, and when loading them fails', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    localStorage.setItem('foxbloom.tv.libraryType', 'collections');
    const routes: Record<string, unknown> = { '/api/auth/status': {}, '/api/collections': [] };
    const session = new Session(profile, routeFetch(routes).fetchFn);
    await act(async () => {
      render(<App initial={libraryScreen(session)} />, host);
    });
    await settle();
    expect(host.querySelector('.loading')!.textContent).toBe('No collections yet. Titles that belong together are grouped here once two of them are in the library.');
    routes['/api/collections'] = 500;
    await click(byKey('type:movie'));
    await click(byKey('type:collections'));
    expect(host.querySelector('.load-error')).not.toBeNull();
  });
});
