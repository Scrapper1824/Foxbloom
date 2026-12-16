import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import { focusElement } from '../focus';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import { discoverScreen } from './Discover';
import { browseFixture, infoFixture, pageFixture } from './fixtures';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };

describe('Discover', () => {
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
  const mount = async (routes: Record<string, unknown>, prep?: (s: Session) => void) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const r = routeFetch({ '/api/auth/status': {}, ...routes });
    const session = new Session(profile, r.fetchFn);
    if (prep) prep(session);
    await act(async () => {
      render(<App initial={discoverScreen(session)} />, host);
    });
    await settle();
    return { session, calls: r.calls };
  };
  const text = (sel: string) => (Array.prototype.slice.call(host.querySelectorAll(sel)) as HTMLElement[]).map((e) => e.textContent);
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

  it('puts the tabs, search box and Filters at the top of the banner, with the focus on the banner button', async () => {
    await mount({ '/api/discover/browse?type=movie': browseFixture });
    const banner = host.querySelector('.banner.with-bar')!;
    expect(banner).not.toBeNull();
    const bar = banner.querySelector('.banner-text > .discover-bar')!;
    expect(bar.querySelector('.segmented')).not.toBeNull();
    expect(bar.querySelector('[data-key="dsearch"]')!.textContent).toBe('Search movies…');
    expect(bar.querySelector('[data-key="dfilters"]')).not.toBeNull();
    expect(host.querySelectorAll('.discover-bar').length).toBe(1);
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toMatch(/^dhero:/);
  });

  it('searching shows what the search found for the current type in place of the banner and rows, and Clear brings them back', async () => {
    const found = [
      { type: 'movie', tmdbId: 7, title: 'Dune', year: 2021, poster: null, overview: '', libraryId: null },
      { type: 'movie', tmdbId: 8, title: 'An anime film', year: 2020, poster: null, overview: '', libraryId: null, isAnime: true },
    ];
    const { session, calls } = await mount({ '/api/discover/browse?type=movie': browseFixture, '/api/discover/search?type=movie&q=dune': found });
    const box = host.querySelector('[data-key="dsearch"]') as HTMLElement;
    focusElement(box, host);
    await click(box);
    await typeAndSearch('dune');
    expect(session.discoverQuery).toBe('dune');
    expect(calls).toContain('/api/discover/search?type=movie&q=dune');
    expect(host.querySelector('.banner')).toBeNull();
    expect(host.querySelector('.discover-bar')).not.toBeNull();
    expect(text('.poster-grid .tile-title')).toEqual(['Dune']);
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('dsearch');
    await click(host.querySelector('[data-key="dsearch:clear"]')!);
    expect(session.discoverQuery).toBe('');
    expect(host.querySelector('.banner.with-bar')).not.toBeNull();
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('dsearch');
  });

  it('shows the Movies tab first, with the banner and one row per browse row', async () => {
    const { calls } = await mount({ '/api/discover/browse?type=movie': browseFixture });
    expect(calls).toContain('/api/discover/browse?type=movie');
    expect(host.querySelector('[data-screen="discover"]')).not.toBeNull();
    expect(host.querySelector('.banner h1')!.textContent).toBe(browseFixture.featured[0].title);
    expect(text('.row-title')).toEqual(browseFixture.rows.map((r) => r.title));
    const sections = host.querySelectorAll('.row-section');
    expect(sections.length).toBe(2);
    for (let i = 0; i < sections.length; i++) {
      const tiles = sections[i].querySelectorAll('.tile');
      expect(tiles[tiles.length - 1].classList.contains('more')).toBe(true);
    }
  });

  it('the banner goes through the featured titles like the website: every 9 s, and Right on its last button', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await mount({ '/api/discover/browse?type=movie': browseFixture });
      const shown = () => host.querySelector('.banner h1')!.textContent;
      expect(shown()).toBe(browseFixture.featured[0].title);
      expect(host.querySelectorAll('.banner-dot').length).toBe(2);
      await act(async () => {
        vi.advanceTimersByTime(9100);
      });
      expect(shown()).toBe(browseFixture.featured[1].title);
      await act(async () => focusElement(host.querySelector<HTMLElement>('[data-key="dhero:details"]')!, host.querySelector('.screen-root') as HTMLElement));
      await act(async () => {
        window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode: 39 }));
      });
      expect(shown()).toBe(browseFixture.featured[0].title);
      expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('dhero:details');
    } finally {
      vi.useRealTimers();
    }
  });

  it('switching tab loads that tab and remembers it', async () => {
    const { session, calls } = await mount({ '/api/discover/browse?type=movie': browseFixture, '/api/discover/browse?type=show': browseFixture });
    const shows = host.querySelector('[data-key="dtype:show"]')!;
    await click(shows);
    expect(calls).toContain('/api/discover/browse?type=show');
    expect(session.discoverType).toBe('show');
  });

  it("the banner's Request opens the request screen and More info opens details", async () => {
    await mount({ '/api/discover/browse?type=movie': browseFixture });
    expect(host.querySelector('.btn-play')!.textContent).toBe('Request');
    await click(host.querySelector('.btn-play')!);
    expect(host.textContent).toContain(browseFixture.featured[0].title);
    expect(host.querySelector('.banner')).toBeNull();
    expect(host.textContent).toContain('Add ' + browseFixture.featured[0].title);
  });

  it('adding from the banner opens the title, and Back from it lands on Discover', async () => {
    const id = browseFixture.featured[0].tmdbId;
    await mount({
      '/api/discover/browse?type=movie': browseFixture,
      ['/api/discover/info?type=movie&id=' + id]: infoFixture(),
      'POST /api/media': { id: 12 },
      '/api/media/12': { id: 12, title: 'Library Movie', episodes: [], type: 'movie' },
    });
    await click(host.querySelector('[data-key="dhero:play"]')!);
    expect(host.querySelector('[data-screen="request"]')).not.toBeNull();
    await click(host.querySelector('[data-key="request:send"]')!);
    expect(host.querySelector('.title-page')).not.toBeNull();
    expect(host.textContent).toContain('Library Movie');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 27 }));
    });
    await settle();
    expect(host.querySelector('[data-screen="discover"]')).not.toBeNull();
  });

  it('More info opens details; a library title says Go to title', async () => {
    const f = { ...browseFixture, featured: [{ ...browseFixture.featured[0], libraryId: 5 }] };
    await mount({ '/api/discover/browse?type=movie': f });
    expect(host.querySelector('.btn-play')!.textContent).toBe('Go to title');
    await click(host.querySelector('.btn-round')!);
    expect(host.querySelector('[data-screen="details"]')).not.toBeNull();
    expect(host.querySelector('[data-screen="discover"]')).toBeNull();
  });

  it('shows Requested, not focusable, for a requested title', async () => {
    const f = { ...browseFixture, featured: [{ ...browseFixture.featured[0], requested: true }] };
    await mount({ '/api/discover/browse?type=movie': f });
    const b = host.querySelector('.btn-play')!;
    expect(b.textContent).toBe('Requested · waiting for approval');
    expect(b.hasAttribute('data-focusable')).toBe(false);
  });

  it('shows the filtered grid instead of rows when filters are set', async () => {
    const { calls } = await mount(
      { '/api/discover/browse?type=movie': browseFixture, '/api/discover/filter?type=movie&sort=popular&genres=28&page=1': pageFixture(1, 2) },
      (s) => {
        s.discoverFilters.movie.genres = ['28'];
      },
    );
    expect(calls).toContain('/api/discover/filter?type=movie&sort=popular&genres=28&page=1');
    expect(host.querySelectorAll('.row-title').length).toBe(0);
    expect(host.querySelectorAll('.tile').length).toBeGreaterThan(0);
    expect(host.querySelector('[data-key="dfilters"]')!.textContent).toBe('Filters · 1');
  });

  const FILTERED = '/api/discover/filter?type=movie&sort=popular&genres=28&page=1';
  const filteredMount = () =>
    mount({ '/api/discover/browse?type=movie': browseFixture, [FILTERED]: pageFixture(1, null), '/api/discover/info?type=movie&id=1102': infoFixture() }, (s) => {
      s.discoverFilters.movie.genres = ['28'];
    });
  const focused = () => host.querySelector('.focused') as HTMLElement | null;

  it('with filters set, the first result tile has the focus (not the menu)', async () => {
    await filteredMount();
    expect(focused()).not.toBeNull();
    expect(focused()!.getAttribute('data-key')).toBe('d-movie-filtered:0');
  });

  it('Back from a title in the filtered grid focuses the opened tile', async () => {
    await filteredMount();
    const tile = host.querySelector('[data-key="d-movie-filtered:2"]') as HTMLElement;
    await act(async () => focusElement(tile, host.querySelector('.screen-root') as HTMLElement));
    await click(tile);
    expect(host.querySelector('[data-screen="details"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 27 }));
    });
    await settle();
    expect(host.querySelector('[data-screen="discover"]')).not.toBeNull();
    expect(focused()!.getAttribute('data-key')).toBe('d-movie-filtered:2');
  });

  const press = (keyCode: number) =>
    act(async () => {
      window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
    });
  const tabMount = () =>
    mount(
      { '/api/discover/browse?type=movie': browseFixture, '/api/discover/browse?type=show': browseFixture, [FILTERED]: pageFixture(1, null) },
      (s) => {
        s.discoverFilters.movie.genres = ['28'];
      },
    );
  const focusOn = async (key: string) => {
    await act(async () => focusElement(host.querySelector('[data-key="' + key + '"]') as HTMLElement, host.querySelector('.screen-root') as HTMLElement));
  };

  it('switching from a filtered tab to an unfiltered one keeps the ring on the pressed tab', async () => {
    await tabMount();
    await focusOn('dtype:show');
    await press(13);
    await settle();
    expect(host.querySelector('[data-key="dtype:show"]')!.classList.contains('on')).toBe(true);
    expect(focused()!.getAttribute('data-key')).toBe('dtype:show');
    await press(40);
    expect(focused()!.isConnected).toBe(true);
  });

  it('switching from an unfiltered tab to a filtered one keeps the ring on the pressed tab', async () => {
    await tabMount();
    await focusOn('dtype:show');
    await press(13);
    await settle();
    await focusOn('dtype:movie');
    await press(13);
    await settle();
    expect(host.querySelector('[data-key="d-movie-filtered:0"]')).not.toBeNull();
    expect(focused()!.getAttribute('data-key')).toBe('dtype:movie');
  });

  it("says why when Discover can't load", async () => {
    await mount({ '/api/discover/browse?type=movie': 502 });
    expect(host.querySelector('.load-error')).not.toBeNull();
    expect(host.querySelector('.load-error .btn')!.textContent).toBe('Retry');
  });
});
