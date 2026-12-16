import { act } from 'preact/test-utils';
import { HOLD_MS } from '../hold';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import { focusElement } from '../focus';
import { holdingMenuFocus } from '../restore';
import { loadState, saveState, type Profile } from '../profiles';
import { failWith, routeFetch, settle } from '../testing';
import type { FetchFn } from '../connection';
import type { HomeData, PlayableTitle } from '../types';
import { Session } from '../session';
import { ActionState } from './actionState';
import { HOLD_HINT, Home, homeScreen } from './Home';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const title = (id: number, name: string, extra: Partial<PlayableTitle> = {}): PlayableTitle => ({
  mediaId: id,
  type: 'movie',
  title: name,
  year: 2020,
  poster: 'https://image.tmdb.org/t/p/w500/p' + id + '.jpg',
  backdrop: 'https://image.tmdb.org/t/p/w1280/b' + id + '.jpg',
  overview: 'About ' + name,
  episodeFiles: 0,
  play: { kind: 'movie', id: id, label: null, episodeTitle: null, resume: false, position: 0, duration: 0, minutesLeft: null },
  ...extra,
});
const home = (extra: Partial<HomeData> = {}): HomeData => ({
  featured: [],
  continue: [
    {
      ...title(7, 'Resume Me'),
      kind: 'episode',
      id: 70,
      label: 'S01E05',
      episodeTitle: 'Five',
      resume: true,
      position: 300,
      duration: 1200,
      minutesLeft: 15,
      upNext: false,
      still: null,
    },
  ],
  recent: [title(2, 'Recent One'), title(3, 'Recent Two')],
  libraries: { movie: [title(2, 'Recent One')], show: [], anime: [] },
  ...extra,
});
const detail = {
  id: 2, type: 'movie', title: 'Recent One', year: 2020, poster: null, backdrop: null, overview: 'About', status: null, has_file: true,
  episodeCount: 0, episodeFileCount: 0, season_names: {}, episodes: [], play: { kind: 'movie', id: 2, label: null, episodeTitle: null, resume: false, minutesLeft: null },
};

describe('Home', () => {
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
  const mount = async (fetchFn: FetchFn) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    await act(async () => {
      render(<App initial={homeScreen(profile, fetchFn)} />, host);
    });
    await settle();
  };
  const key = (type: string, keyCode: number) => window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { keyCode }));
  const press = (keyCode: number) =>
    act(async () => {
      key('keydown', keyCode);
      key('keyup', keyCode);
    });
  /** OK held down long enough for the tile's second menu, then let go. */
  const hold = async () => {
    await act(async () => {
      key('keydown', 13);
      await new Promise((r) => setTimeout(r, HOLD_MS + 50));
      key('keyup', 13);
    });
    await settle();
  };
  const rowTitles = () => Array.prototype.slice.call(host.querySelectorAll('.row-title')).map((e: Element) => e.textContent);

  it('shows Continue watching first and a hero for its first item', async () => {
    const { fetchFn } = routeFetch({ '/api/home': home(), '/api/auth/status': {} });
    await mount(fetchFn);
    expect(rowTitles()[0]).toBe('Continue watching');
    const hero = host.querySelector('.banner')!;
    expect(hero.textContent).toContain('Resume Me');
    expect(hero.textContent).toContain('Resume');
    expect(hero.textContent).toContain('15 min left');
  });

  it('shows the first featured title as a full-width banner with Play and More info', async () => {
    const featured = { ...title(9, 'Featured One'), reason: 'pick' as const, play: { ...title(9, 'x').play!, resume: true, minutesLeft: 30 } };
    const { fetchFn } = routeFetch({ '/api/home': home({ featured: [featured, { ...featured, mediaId: 10, title: 'Featured Two' }] }), '/api/auth/status': {}, '/api/media/9': { ...detail, id: 9 }, '/api/play/progress/9': {} });
    await mount(fetchFn);
    const banner = host.querySelector('.banner')!;
    expect(banner.querySelector('.banner-art')!.getAttribute('src')).toContain('/b9.jpg');
    expect(banner.querySelector('h1')!.textContent).toBe('Featured One');
    expect(banner.querySelector('.btn-play')!.textContent!.indexOf('Resume')).toBe(0);
    expect(host.querySelector('.ambient')).not.toBeNull();
    const more = banner.querySelector('.btn-round') as HTMLElement;
    expect(more.getAttribute('aria-label')).toBe('More info');
    await act(async () => more.click());
    await settle();
    expect(host.querySelector('.title-page')).not.toBeNull();
  });

  describe('the banner goes through the featured titles, like the website', () => {
    const feat = (id: number, name: string) => ({ ...title(id, name), reason: 'new' as const, play: title(id, name).play! });
    const three = () => routeFetch({ '/api/home': home({ featured: [feat(9, 'One'), feat(10, 'Two'), feat(11, 'Three')] }), '/api/auth/status': {} }).fetchFn;
    const shown = () => host.querySelector('.banner h1')!.textContent;
    const dots = () => Array.prototype.map.call(host.querySelectorAll('.banner-dot'), (d: Element) => d.classList.contains('on'));
    afterEach(() => vi.useRealTimers());

    it('moves on to the next title every 9 s, back to the first after the last, with a dot for each', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true }); // the loading waits (setTimeout 0) still run
      await mount(three());
      expect(shown()).toBe('One');
      expect(dots()).toEqual([true, false, false]);
      await act(async () => {
        vi.advanceTimersByTime(8900);
      });
      expect(shown()).toBe('One');
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(shown()).toBe('Two');
      expect(host.querySelector('.banner-art')!.getAttribute('src')).toContain('/b10.jpg');
      expect(dots()).toEqual([false, true, false]);
      await act(async () => {
        vi.advanceTimersByTime(9000);
      });
      expect(shown()).toBe('Three');
      await act(async () => {
        vi.advanceTimersByTime(9000);
      });
      expect(shown()).toBe('One');
    });

    it('a key press starts the 9 s again, so it does not change under someone using the remote', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true }); // the loading waits (setTimeout 0) still run
      await mount(three());
      await act(async () => {
        vi.advanceTimersByTime(8000);
      });
      await press(40);
      await act(async () => {
        vi.advanceTimersByTime(8000);
      });
      expect(shown()).toBe('One');
      await act(async () => {
        vi.advanceTimersByTime(1100);
      });
      expect(shown()).toBe('Two');
    });

    it('Right on the last banner button shows the next title and Left on the first the previous; the focus stays on the button', async () => {
      await mount(three());
      const btn = (k: string) => host.querySelector<HTMLElement>('[data-key="' + k + '"]')!;
      await act(async () => focusElement(btn('hero:details'), host));
      await press(39);
      expect(shown()).toBe('Two');
      expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('hero:details');
      await act(async () => focusElement(btn('hero:play'), host));
      await press(37);
      expect(shown()).toBe('One');
      await press(37);
      expect(shown()).toBe('Three');
      expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('hero:play');
    });

    it('More info opens the title on screen', async () => {
      const { fetchFn, calls } = routeFetch({ '/api/home': home({ featured: [feat(9, 'One'), feat(10, 'Two')] }), '/api/auth/status': {}, '/api/media/10': { ...detail, id: 10 }, '/api/play/progress/10': {} });
      await mount(fetchFn);
      await act(async () => focusElement(host.querySelector<HTMLElement>('[data-key="hero:details"]')!, host));
      await press(39);
      await act(async () => host.querySelector<HTMLElement>('[data-key="hero:details"]')!.click());
      await settle();
      expect(calls).toContain('/api/media/10');
    });

    it('one title: no dots and nothing moves', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true }); // the loading waits (setTimeout 0) still run
      await mount(routeFetch({ '/api/home': home({ featured: [feat(9, 'One')] }), '/api/auth/status': {} }).fetchFn);
      expect(host.querySelectorAll('.banner-dot').length).toBe(0);
      await act(async () => {
        vi.advanceTimersByTime(20000);
      });
      expect(shown()).toBe('One');
    });
  });

  it('OK on a poster opens the title page', async () => {
    const { fetchFn, calls } = routeFetch({ '/api/home': home(), '/api/auth/status': {}, '/api/media/2': detail, '/api/play/progress/2': {} });
    await mount(fetchFn);
    const tile = host.querySelector('[data-key="recent:0"]') as HTMLElement;
    expect(tile.textContent).toContain('Recent One');
    const img = tile.querySelector('img')!;
    expect(img.getAttribute('src')).toContain('/w342/');
    expect(img.getAttribute('loading')).toBe('lazy');
    await act(async () => {
      focusElement(tile, host);
    });
    await press(13);
    await settle();
    expect(calls).toContain('/api/media/2');
    expect(host.querySelector('.title-page')).not.toBeNull();
  });

  it('renders only the visible tiles plus 4 either side of a long row', async () => {
    const many = Array.from({ length: 40 }, (_, i) => title(100 + i, 'T' + i));
    const { fetchFn } = routeFetch({ '/api/home': home({ recent: many }), '/api/auth/status': {} });
    await mount(fetchFn);
    expect(host.querySelectorAll('[data-row="recent"]').length).toBe(7 + 4);
  });

  it('shows the update notice only when the server version is newer', async () => {
    const notice = 'A TV app update is ready — run Foxbloom TV Setup on your PC';
    await mount(routeFetch({ '/api/home': home(), '/api/auth/status': { version: '99.0.0' } }).fetchFn);
    expect(host.textContent).toContain(notice);
    act(() => {
      render(null, host);
    });
    await mount(routeFetch({ '/api/home': home(), '/api/auth/status': { version: __APP_VERSION__ } }).fetchFn);
    expect(host.textContent).not.toContain(notice);
  });

  it('the top menu shows the person’s picture from the server and keeps it with the profile', async () => {
    await mount(routeFetch({ '/api/home': home(), '/api/auth/status': { user: { avatar: '/api/avatars/xyz' } } }).fetchFn);
    const img = host.querySelector('.nav-person img.avatar') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://pub.test/api/avatars/xyz');
    expect(loadState().profiles[0].avatar).toBe('/api/avatars/xyz');
  });

  it('signed out: marks the profile signed out and goes to Who is watching', async () => {
    const { fetchFn } = routeFetch({ '/api/home': 401, '/api/auth/status': {} });
    await mount(fetchFn);
    expect(host.textContent).toContain("Who's watching?");
    expect(loadState().profiles[0].token).toBeNull();
  });

  it('offline shows a plain message with Retry', async () => {
    const { fetchFn } = routeFetch({ '/api/home': new TypeError('down'), '/api/auth/status': {} });
    await mount(fetchFn);
    expect(host.textContent).toContain("Can't reach Foxbloom");
    expect(Array.prototype.some.call(host.querySelectorAll('button'), (b: HTMLElement) => b.textContent === 'Retry')).toBe(true);
  });

  it('choosing a menu button keeps the focus on it after the new page loads; Down then goes into the page', async () => {
    const { fetchFn } = routeFetch({ '/api/home': home(), '/api/auth/status': {}, '/api/library': [] });
    await mount(fetchFn);
    const navBtn = (t: string) => (Array.prototype.slice.call(host.querySelectorAll('.nav-btn')) as HTMLElement[]).filter((b) => b.textContent === t)[0];
    await act(async () => {
      focusElement(navBtn('Search'), host);
    });
    await press(13);
    await settle();
    expect(host.querySelector('.search-body')).not.toBeNull();
    expect(host.querySelector('.focused')).toBe(navBtn('Search'));
    await act(async () => {
      focusElement(navBtn('Home'), host);
    });
    await press(13);
    await settle();
    expect(host.querySelector('.banner')).not.toBeNull();
    expect(host.querySelector('.focused')).toBe(navBtn('Home'));
    // jsdom has no layout, so the move itself is checked on screen; here: the first arrow press lets go of the menu.
    await press(40);
    expect(holdingMenuFocus()).toBe(false);
  });

  it('Back from a title page returns focus to the tile that was focused', async () => {
    const { fetchFn } = routeFetch({ '/api/home': home(), '/api/auth/status': {}, '/api/media/3': { ...detail, id: 3 }, '/api/play/progress/3': {} });
    await mount(fetchFn);
    await act(async () => {
      focusElement(host.querySelector('[data-key="recent:1"]') as HTMLElement, host);
    });
    await press(13);
    await settle();
    expect(host.querySelector('.title-page')).not.toBeNull();
    await press(10009);
    await settle();
    expect(host.querySelector('.title-page')).toBeNull();
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('recent:1');
  });

  describe('Continue watching tiles', () => {
    const focusTile = (k: string) =>
      act(async () => {
        focusElement(host.querySelector('[data-key="' + k + '"]') as HTMLElement, host);
      });
    const labels = () => (Array.prototype.slice.call(host.querySelectorAll('.choice-btn')) as HTMLElement[]).map((b) => b.textContent);
    const routes = { '/api/auth/status': {}, '/api/media/7': { ...detail, id: 7 }, '/api/play/progress/7': {} };

    it('OK opens a dialog: Resume (focused) and Start over, with a hint about holding OK', async () => {
      const rf = routeFetch({ '/api/home': home(), ...routes });
      await mount(rf.fetchFn);
      await focusTile('continue:0');
      await press(13);
      await settle();
      expect(labels()).toEqual(['Resume S1 E5', 'Start over']);
      expect(host.querySelector('.choice-btn.focused')!.textContent).toBe('Resume S1 E5');
      expect(host.querySelector('.choice-hint')!.textContent).toBe(HOLD_HINT);
      expect(rf.calls.filter((c) => c.indexOf('/api/play') === 0 && c.indexOf('progress') < 0).length).toBe(0);
    });

    it('Resume plays it', async () => {
      const rf = routeFetch({ '/api/home': home(), ...routes });
      await mount(rf.fetchFn);
      await focusTile('continue:0');
      await press(13);
      await settle();
      await press(13);
      await settle();
      expect(host.querySelector('.player')).not.toBeNull();
      expect(rf.calls).toContain('/api/play/episode/70/info');
    });

    it('Start over plays it from the beginning', async () => {
      const rf = routeFetch({ '/api/home': home(), ...routes });
      await mount(rf.fetchFn);
      await focusTile('continue:0');
      await press(13);
      await settle();
      await act(async () => {
        (host.querySelectorAll('.choice-btn')[1] as HTMLElement).click();
      });
      await settle();
      expect(host.querySelector('.player')).not.toBeNull();
      expect(rf.calls).toContain('/api/play/episode/70/info');
    });

    it('an Up next tile plays at once on OK', async () => {
      const upNext = { ...home().continue[0], resume: false, upNext: true, position: 0, label: 'S01E06' };
      const rf = routeFetch({ '/api/home': home({ continue: [upNext] }), ...routes });
      await mount(rf.fetchFn);
      await focusTile('continue:0');
      await press(13);
      await settle();
      expect(host.querySelector('.choice-btn')).toBeNull();
      expect(rf.calls).toContain('/api/play/episode/70/info');
    });

    it('holding OK opens the other dialog: Go to title and Remove from Continue watching', async () => {
      const rf = routeFetch({ '/api/home': home(), ...routes });
      await mount(rf.fetchFn);
      await focusTile('continue:0');
      await hold();
      expect(labels()).toEqual(['Go to title', 'Remove from Continue watching']);
      expect(host.querySelector('.choice-btn.focused')!.textContent).toBe('Go to title');
      expect(host.querySelector('.choice-btn.danger')!.textContent).toBe('Remove from Continue watching');
      expect(host.querySelector('.player')).toBeNull();
    });

    it('Go to title opens the title page', async () => {
      const rf = routeFetch({ '/api/home': home(), ...routes });
      await mount(rf.fetchFn);
      await focusTile('continue:0');
      await hold();
      await act(async () => {
        (host.querySelectorAll('.choice-btn')[0] as HTMLElement).click();
      });
      await settle();
      expect(host.querySelector('.title-page')).not.toBeNull();
      expect(rf.calls).toContain('/api/media/7');
    });

    it('Remove deletes it from Continue watching, and the row loads again without it', async () => {
      let removed = false;
      const rf = routeFetch({
        '/api/home': () => Promise.resolve(removed ? home({ continue: [] }) : home()),
        'DELETE /api/continue/7': () => ((removed = true), Promise.resolve({})),
        ...routes,
      });
      await mount(rf.fetchFn);
      await focusTile('continue:0');
      await hold();
      await act(async () => {
        (host.querySelectorAll('.choice-btn')[1] as HTMLElement).click();
      });
      await settle();
      expect(rf.requests.filter((r) => r.method === 'DELETE').map((r) => r.path)).toEqual(['/api/continue/7']);
      expect(rowTitles()).not.toContain('Continue watching');
      expect(host.querySelector('.choice-btn')).toBeNull();
    });

    it('Back leaves the dialog without doing anything', async () => {
      const rf = routeFetch({ '/api/home': home(), ...routes });
      await mount(rf.fetchFn);
      await focusTile('continue:0');
      await press(13);
      await settle();
      await press(10009);
      await settle();
      expect(host.querySelector('.choice-btn')).toBeNull();
      expect(rf.requests.filter((r) => r.method === 'DELETE').length).toBe(0);
      expect(rowTitles()[0]).toBe('Continue watching');
    });

    it("the remote's Play key still plays at once", async () => {
      const rf = routeFetch({ '/api/home': home(), ...routes });
      await mount(rf.fetchFn);
      await focusTile('continue:0');
      await press(415);
      await settle();
      expect(host.querySelector('.choice-btn')).toBeNull();
      expect(rf.calls).toContain('/api/play/episode/70/info');
    });
  });

  describe('after a removal from Continue watching', () => {
    const second = { ...home().continue[0], mediaId: 8, id: 80, title: 'Second', label: 'S02E01' };
    const third = { ...home().continue[0], mediaId: 9, id: 90, title: 'Third', label: 'S03E01' };
    const removeTile = async (k: string, choice = 1) => {
      await act(async () => {
        focusElement(host.querySelector('[data-key="' + k + '"]') as HTMLElement, host);
      });
      await hold();
      await act(async () => {
        (host.querySelectorAll('.choice-btn')[choice] as HTMLElement).click();
      });
      await settle();
    };
    const listed = (removed: number[]) => home({ continue: [home().continue[0], second, third].filter((c) => removed.indexOf(c.mediaId) < 0) });

    it('the focus goes to the tile that took its place, or the one before at the end of the row', async () => {
      const gone: number[] = [];
      const rf = routeFetch({
        '/api/home': () => Promise.resolve(listed(gone)),
        'DELETE /api/continue/7': () => (gone.push(7), Promise.resolve({})),
        'DELETE /api/continue/9': () => (gone.push(9), Promise.resolve({})),
        '/api/auth/status': {},
      });
      await mount(rf.fetchFn);
      await removeTile('continue:0');
      expect(host.querySelectorAll('.focused').length).toBe(1);
      expect((host.querySelector('.focused') as HTMLElement).getAttribute('data-key')).toBe('continue:0');
      expect(host.querySelector('[data-key="continue:0"]')!.textContent).toContain('Second');
      await removeTile('continue:1'); // Third, the last one
      expect(host.querySelectorAll('.focused').length).toBe(1);
      expect((host.querySelector('.focused') as HTMLElement).getAttribute('data-key')).toBe('continue:0');
    });

    it("a failed removal's message goes once the next removal has worked", async () => {
      const gone: number[] = [];
      let fail = true;
      const rf = routeFetch({
        '/api/home': () => Promise.resolve(listed(gone)),
        'DELETE /api/continue/7': () => (fail ? Promise.reject(Object.assign(new Error('x'), {})) : (gone.push(7), Promise.resolve({}))),
        'DELETE /api/continue/8': () => (gone.push(8), Promise.resolve({})),
        '/api/auth/status': {},
      });
      await mount(rf.fetchFn);
      await removeTile('continue:0');
      fail = false;
      expect(host.querySelector('p.error')).not.toBeNull();
      await removeTile('continue:1');
      expect(host.querySelector('p.error')).toBeNull();
    });

    it('a failed removal forgets where the tile was, so a later answer does not move the focus', async () => {
      const act0 = new ActionState();
      const rf = routeFetch({ '/api/home': home(), 'DELETE /api/continue/7': failWith(500, { error: 'Could not forget it' }), '/api/auth/status': {} });
      saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
      const session = new Session(profile, rf.fetchFn);
      await act(async () => {
        render(<App initial={{ name: 'home', render: () => <Home session={session} actions={act0} /> }} />, host);
      });
      await settle();
      await removeTile('continue:0');
      expect(host.querySelector('p.error')).not.toBeNull();
      expect(act0.refocus).toBeNull();
    });

    it("shows the server's message for a refused removal", async () => {
      const rf = routeFetch({ '/api/home': home(), 'DELETE /api/continue/7': failWith(500, { error: 'Could not forget it' }), '/api/auth/status': {} });
      await mount(rf.fetchFn);
      await removeTile('continue:0');
      expect(host.querySelector('p.error')!.textContent).toBe('Could not forget it');
    });
  });
});
