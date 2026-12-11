import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import { discoverScreen } from './Discover';
import { browseFixture, pageFixture } from './fixtures';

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

  it("says why when Discover can't load", async () => {
    await mount({ '/api/discover/browse?type=movie': 502 });
    expect(host.querySelector('.load-error')).not.toBeNull();
    expect(host.querySelector('.load-error .btn')!.textContent).toBe('Retry');
  });
});
