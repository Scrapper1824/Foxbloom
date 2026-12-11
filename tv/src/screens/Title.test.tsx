import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import type { FetchFn } from '../connection';
import { Title } from './Title';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const ep = (id: number, season: number, episode: number, has = true) => ({ id, season, episode, title: 'Ep ' + episode, air_date: null, overview: null, has_file: has, aired: true });
const show = {
  id: 5, type: 'show', title: 'The Show', year: 2019, poster: null, backdrop: null, overview: 'A show.', status: null, has_file: true,
  episodeCount: 4, episodeFileCount: 3, season_names: {},
  episodes: [ep(51, 1, 1), ep(52, 1, 2), ep(53, 2, 1), ep(54, 2, 2, false)],
  play: { kind: 'episode', id: 52, label: 'S01E02', episodeTitle: 'Ep 2', resume: false, minutesLeft: null },
};
const progress = { '51': { position: 0, duration: 0, watched: true }, '52': { position: 10, duration: 100, watched: false } };

describe('Title', () => {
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
    const session = new Session(profile, fetchFn);
    await act(async () => {
      render(<App initial={{ name: 'title', render: () => <Title session={session} mediaId={5} /> }} />, host);
    });
    await settle();
  };
  const button = (text: string) => (Array.prototype.slice.call(host.querySelectorAll('button')) as HTMLButtonElement[]).filter((b) => b.textContent!.indexOf(text) >= 0)[0];

  it('lists the seasons of a show and marks watched episodes', async () => {
    await mount(routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress }).fetchFn);
    const seasons = Array.prototype.slice.call(host.querySelectorAll('.seg-btn')).map((e: Element) => e.textContent);
    expect(seasons).toEqual(['Season 1', 'Season 2']);
    const rows = host.querySelectorAll('.episode');
    expect(rows.length).toBe(2); // season 1 is open: it holds the episode Play starts
    expect(rows[0].classList.contains('watched')).toBe(true);
    expect(rows[0].textContent).toContain('Watched');
    expect(rows[1].classList.contains('watched')).toBe(false);
    await act(async () => button('Season 2').click());
    await settle();
    expect(host.querySelectorAll('.episode').length).toBe(2);
    expect(host.querySelectorAll('.episode.missing').length).toBe(1);
  });

  it('draws the art behind the page and keeps Play first', async () => {
    await mount(routeFetch({ '/api/media/5': { ...show, backdrop: 'https://image.tmdb.org/t/p/w1280/bd.jpg' }, '/api/play/progress/5': progress }).fetchFn);
    expect(host.querySelector('.banner-art')!.getAttribute('src')).toContain('/bd.jpg');
    expect(host.querySelector('.focused')!.classList.contains('btn-play')).toBe(true);
  });

  it('draws the ambient background from a small copy of the art', async () => {
    await mount(routeFetch({ '/api/media/5': { ...show, backdrop: 'https://image.tmdb.org/t/p/w1280/bd.jpg' }, '/api/play/progress/5': progress }).fetchFn);
    expect(host.querySelector('.ambient')!.getAttribute('src')).toBe('https://image.tmdb.org/t/p/w300/bd.jpg');
  });

  it('the menu bar takes its glass fill once the page has scrolled, and loses it back at the top', async () => {
    await mount(routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress }).fetchFn);
    const page = host.querySelector('.title-page') as HTMLElement;
    const bar = host.querySelector('.topbar') as HTMLElement;
    expect(bar.classList.contains('scrolled')).toBe(false);
    const scrollTo = async (y: number) => {
      page.scrollTop = y;
      await act(async () => {
        page.dispatchEvent(new Event('scroll'));
      });
    };
    await scrollTo(300);
    expect(bar.classList.contains('scrolled')).toBe(true);
    await scrollTo(0);
    expect(bar.classList.contains('scrolled')).toBe(false);
  });

  it('stops listening to the page scroll when the page goes away', async () => {
    await mount(routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress }).fetchFn);
    const page = host.querySelector('.title-page') as HTMLElement;
    let removed = 0;
    const orig = page.removeEventListener.bind(page);
    page.removeEventListener = ((t: string, f: any, o: any) => {
      if (t === 'scroll') removed++;
      return orig(t, f, o);
    }) as any;
    act(() => {
      render(null, host);
    });
    expect(removed).toBe(2); // the menu bar's glass fill and the banner art
  });

  it('every top bar button works on the title page: Library opens the library', async () => {
    await mount(routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress, '/api/media': [], '/api/library': [], '/api/auth/status': {} }).fetchFn);
    expect(host.querySelector('.nav-btn.current')).toBeNull();
    const lib = (Array.prototype.slice.call(host.querySelectorAll('.nav-btn')) as HTMLElement[]).filter((b) => b.textContent === 'Library')[0];
    await act(async () => lib.click());
    await settle();
    expect(host.querySelector('.title-page')).toBeNull();
    expect(host.querySelector('.nav-btn.current')!.textContent).toBe('Library');
  });

  it('draws the banner art outside the clipped page boxes', async () => {
    await mount(routeFetch({ '/api/media/5': { ...show, backdrop: 'https://image.tmdb.org/t/p/w1280/bd.jpg' }, '/api/play/progress/5': progress }).fetchFn);
    expect(host.querySelector('.banner > .banner-media > .banner-art')).not.toBeNull();
  });

  it('Play hands the item to the player', async () => {
    const rf = routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress }); await mount(rf.fetchFn);
    expect(host.querySelector('.seg-btn')).not.toBeNull();
    expect(button('Play').textContent).toContain('S1 E2');
    await act(async () => button('Play').click());
    await settle();
    expect(host.querySelector('.player')).not.toBeNull();
    expect(rf.calls).toContain('/api/play/episode/52/info');
  });
});
