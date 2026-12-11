import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import { detailsScreen } from './Details';
import { NO_TRAILERS_KEY, trailerScreen } from './Trailer';
import { infoFixture } from './fixtures';
import type { MediaInfo, WatchLinks } from './data';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const INFO = '/api/discover/info?type=movie&id=1001';
const ITEM = '/api/watchlist/item?type=movie&id=1001';
const noLinks: WatchLinks = { simkl: { configured: true, connected: false, account: null }, anilist: { configured: true, connected: false, account: null, authorizeUrl: null } };

describe('Details', () => {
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
    vi.useRealTimers();
  });
  const mount = async (info: MediaInfo, extra: Record<string, unknown> = {}) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const r = routeFetch({ '/api/auth/status': {}, [INFO]: info, '/api/watchlist/links': noLinks, [ITEM]: { item: null }, ...extra });
    const session = new Session(profile, r.fetchFn);
    await act(async () => {
      render(<App initial={detailsScreen(session, info)} />, host);
    });
    await settle();
    return { calls: r.calls };
  };
  const buttons = () => (Array.prototype.slice.call(host.querySelectorAll('.details-actions .btn')) as HTMLElement[]).map((b) => b.textContent);
  const click = async (el: Element) => {
    await act(async () => {
      (el as HTMLElement).click();
    });
    await settle();
  };

  it('shows no current section in its menu bar while loading or when it cannot load', async () => {
    await mount(infoFixture(), { [INFO]: 502 });
    expect(host.querySelector('.load-error')).not.toBeNull();
    expect(host.querySelector('.topbar .nav-btn.current')).toBeNull();
  });

  it('shows art, title, facts, ratings and overview', async () => {
    const info = infoFixture({ ratings: [{ source: 'tmdb', label: 'TMDB', value: '7.5', percent: 75 }, { source: 'imdb', label: 'IMDb', value: '8.1', percent: 81 }], originalLanguage: 'ko' });
    await mount(info);
    expect(host.querySelector('.banner-art')!.getAttribute('src')).toBe(info.backdrop);
    expect(host.querySelector('h1')!.textContent).toBe(info.title);
    const facts = host.querySelector('.details-facts')!.textContent!;
    expect(facts).toContain('PG-13');
    expect(facts).toContain(String(info.year));
    expect(facts).toContain('2h 5m');
    const ratings = host.querySelectorAll('.rating');
    expect(ratings.length).toBe(2);
    expect(ratings[1].textContent).toContain('IMDb');
    expect(ratings[1].textContent).toContain('8.1');
    // The source is named once (its logo), as on the website: not "TMDB 7.5 TMDB".
    expect(ratings[0].textContent).toBe('TMDB7.5');
    expect(ratings[1].textContent).toBe('IMDb8.1');
    expect(host.textContent).toContain(info.overview);
    expect(host.textContent).toContain('Korean');
  });

  it('shows the code upper-cased for an unlisted original language', async () => {
    await mount(infoFixture({ originalLanguage: 'xx' }));
    expect(host.textContent).toContain('XX');
  });

  it('offers Go to title, not Request, for a title already in the library', async () => {
    const { calls } = await mount(infoFixture({ libraryId: 7 }), { '/api/media/7': { id: 7, title: 'In lib', episodes: [], type: 'movie' } });
    expect(buttons()[0]).toBe('Go to title');
    expect(buttons()).not.toContain('Request');
    await click(host.querySelector('.details-actions .btn')!);
    expect(host.querySelector('[data-screen="details"]')).toBeNull();
    expect(calls).toContain('/api/media/7');
  });

  it('offers Request for a title you do not have', async () => {
    await mount(infoFixture());
    expect(buttons()[0]).toBe('Request');
  });

  it('shows Requested while waiting for approval, not focusable', async () => {
    await mount(infoFixture({ requested: true }));
    expect(buttons()[0]).toBe('Requested · waiting for approval');
    expect(host.querySelector('.details-actions .btn')!.hasAttribute('data-focusable')).toBe(false);
  });

  it('shows the watchlist button only when a list is linked, with the current status', async () => {
    const linked: WatchLinks = { ...noLinks, simkl: { configured: true, connected: true, account: 'a' } };
    await mount(infoFixture(), { '/api/watchlist/links': linked, [ITEM]: { item: { status: 'planned' } } });
    expect(buttons()).toContain('Plan to watch');
  });

  it('gives a movie no watchlist button when only AniList is linked', async () => {
    const linked: WatchLinks = { ...noLinks, anilist: { configured: true, connected: true, account: 'a', authorizeUrl: null } };
    const { calls } = await mount(infoFixture(), { '/api/watchlist/links': linked, [ITEM]: { item: { status: 'planned' } } });
    expect(buttons()).toEqual(['Request']);
    expect(calls).not.toContain(ITEM);
  });

  it('has no watchlist button with nothing linked', async () => {
    const { calls } = await mount(infoFixture());
    expect(buttons()).toEqual(['Request']);
    expect(calls).not.toContain(ITEM);
  });

  it('hides Trailer when there is none, or when this TV could not play one before', async () => {
    await mount(infoFixture());
    expect(buttons()).not.toContain('Trailer');
    act(() => render(null, host));
    await mount(infoFixture({ trailer: { youtubeId: 'abc', title: 't' } }));
    expect(buttons()).toContain('Trailer');
    act(() => render(null, host));
    localStorage[NO_TRAILERS_KEY] = '1';
    await mount(infoFixture({ trailer: { youtubeId: 'abc', title: 't' } }));
    expect(buttons()).not.toContain('Trailer');
  });
});

describe('Trailer', () => {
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
    vi.useRealTimers();
  });

  it('plays a YouTube embed', () => {
    act(() => render(<App initial={trailerScreen('abc123')} />, host));
    expect(host.querySelector('iframe')!.getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/abc123?autoplay=1&rel=0');
  });

  it('says so and remembers when YouTube never loads', () => {
    vi.useFakeTimers();
    act(() => render(<App initial={trailerScreen('abc123')} />, host));
    act(() => {
      vi.advanceTimersByTime(14000);
    });
    expect(host.textContent).not.toContain("can't play");
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(host.textContent).toContain("This TV can't play YouTube trailers.");
    expect(localStorage[NO_TRAILERS_KEY]).toBe('1');
  });

  it('does not flag the TV when the embed loads', () => {
    vi.useFakeTimers();
    act(() => render(<App initial={trailerScreen('abc123')} />, host));
    act(() => {
      host.querySelector('iframe')!.dispatchEvent(new Event('load'));
    });
    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(localStorage[NO_TRAILERS_KEY]).toBeUndefined();
  });
});
