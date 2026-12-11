import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App, useNav, type Screen } from '../app';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import { detailsScreen } from './Details';
import { infoFixture } from './fixtures';
import type { SearchResult } from './data';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };

const show: SearchResult = { type: 'show', tmdbId: 55, title: 'A Show', year: 2020, poster: null, overview: 'About it.', libraryId: null };
const anime: SearchResult = { type: 'anime', anilistId: 77, title: 'An Anime', year: 2021, poster: null, overview: '', libraryId: null };
const seasons = { seasons: [{ season: 0, name: 'Specials', episodeCount: 3 }, { season: 1, name: 'Season 1', episodeCount: 10 }, { season: 2, name: 'Season 2', episodeCount: 8 }] };

function Discoverish({ next }: { next: Screen }) {
  const nav = useNav();
  return <button data-focusable data-key="go" onClick={() => nav.push(next)}>go</button>;
}

describe('Request', () => {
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

  const mount = async (r: SearchResult, routes: Record<string, unknown>, needsApproval = false) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const info = infoFixture({ ...r, type: r.type });
    const net = routeFetch({
      '/api/auth/status': { user: { role: 'user', needsApproval } },
      '/api/watchlist/links': null,
      [`/api/discover/info?type=${r.type}&id=${r.tmdbId || r.anilistId}`]: info,
      ...routes,
    });
    const session = new Session(profile, net.fetchFn);
    const discover: Screen = { name: 'discover', render: () => <Discoverish next={detailsScreen(session, r)} /> };
    await act(async () => {
      render(<App initial={discover} />, host);
    });
    await click(host.querySelector('[data-key="go"]')!);
    await click(host.querySelector('[data-key="details:primary"]')!);
    await settle();
    return net;
  };
  const click = async (el: Element) => {
    await act(async () => {
      (el as HTMLElement).click();
    });
    await settle();
  };
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;
  const screenName = () => (host.querySelector('[data-screen]') as HTMLElement | null)?.getAttribute('data-screen');
  const posts = (net: { requests: { method: string; body: unknown }[] }) => net.requests.filter((q) => q.method === 'POST');

  it('sends a show request with the chosen seasons', async () => {
    const net = await mount(show, { '/api/discover/details?type=show&id=55': seasons, 'POST /api/media': { id: 12 }, '/api/media/12': { id: 12, title: 'Library Show', episodes: [], type: 'show' } });
    expect(screenName()).toBe('request');
    expect(byKey('season:1').className).toContain('on');
    expect(byKey('season:2').className).toContain('on');
    expect(byKey('season:0').className).not.toContain('on');
    expect(host.textContent).toContain('Specials');
    expect(host.textContent).toContain('Also get new episodes & seasons as they air');
    await click(byKey('season:2'));
    expect(byKey('season:2').className).not.toContain('on');
    expect(byKey('request:send').textContent).toBe('Add & request');
    // Every toggle shows a check box and says whether it is on.
    expect(byKey('season:1').querySelector('.chip-box')).not.toBeNull();
    expect(byKey('season:1').getAttribute('aria-checked')).toBe('true');
    expect(byKey('season:2').getAttribute('aria-checked')).toBe('false');
    expect(byKey('opt:monitored').querySelector('.chip-box')).not.toBeNull();
    expect(byKey('opt:monitored').getAttribute('aria-checked')).toBe('true');
    await click(byKey('opt:search'));
    expect(byKey('opt:search').getAttribute('aria-checked')).toBe('false');
    expect(byKey('opt:search').className).not.toContain(' on');
    await click(byKey('opt:search'));
    await click(byKey('request:send'));
    expect(posts(net)[0].body).toEqual({ type: 'show', tmdbId: 55, monitored: true, searchNow: true, seasons: [1] });
    expect(host.querySelector('[data-screen]')).toBeNull();
    expect(host.textContent).toContain('Library Show');
    expect(net.calls).toContain('/api/media/12');
    // Back lands on Discover: request and details are both gone.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 27 }));
    });
    expect(host.querySelector('[data-key="go"]')).not.toBeNull();
  });

  it("anime uses the server's default audio and can be switched", async () => {
    const net = await mount(anime, { '/api/settings': { defaultAnimeAudio: 'dub' }, '/api/discover/details?type=anime&id=77': seasons, 'POST /api/media': { id: 5 }, '/api/media/5': { id: 5, title: 'x', episodes: [], type: 'anime' } });
    expect(byKey('audio:dub').className).toContain('on');
    expect(byKey('audio:dub').textContent).toBe('Dubbed (English audio)');
    expect(host.textContent).toContain('Only releases marked Dub / Dual Audio will be downloaded.');
    await click(byKey('audio:sub'));
    expect(byKey('audio:sub').textContent).toBe('Subbed (Japanese audio)');
    expect(host.textContent).toContain('Dub-only releases are skipped; plain subbed releases are preferred.');
    await click(byKey('request:send'));
    expect((posts(net)[0].body as { animeAudio: string; anilistId: number }).animeAudio).toBe('sub');
    expect((posts(net)[0].body as { anilistId: number }).anilistId).toBe(77);
  });

  it('someone needing approval sends a request and is told it waits', async () => {
    const net = await mount(show, { '/api/discover/details?type=show&id=55': seasons, 'POST /api/media': { pending: true } }, true);
    expect(byKey('request:send').textContent).toBe('Send request');
    expect(host.textContent).toContain('An admin approves your requests before anything downloads.');
    await click(byKey('request:send'));
    expect(posts(net).length).toBe(1);
    expect(host.textContent).toContain("Request sent. It's waiting for an admin to approve it.");
    expect(byKey('request:send')).toBeNull();
    await click(byKey('request:done'));
    expect(screenName()).toBe('details');
    expect(net.calls.filter((c) => c === '/api/discover/info?type=show&id=55').length).toBe(2);
  });

  it('has no current section in its menu bar', async () => {
    await mount(show, { '/api/discover/details?type=show&id=55': seasons });
    expect(screenName()).toBe('request');
    expect(host.querySelector('.topbar .nav-btn.current')).toBeNull();
  });

  it("won't send a show with no seasons ticked", async () => {
    await mount(show, { '/api/discover/details?type=show&id=55': seasons });
    await click(byKey('season:1'));
    await click(byKey('season:2'));
    expect(host.textContent).toContain('Tick at least one season to request.');
    expect(byKey('request:send').hasAttribute('data-focusable')).toBe(false);
  });

  it("shows the server's error and stays", async () => {
    const net = await mount(show, { '/api/discover/details?type=show&id=55': seasons, 'POST /api/media': 500 });
    await click(byKey('request:send'));
    expect(posts(net).length).toBe(1);
    expect(screenName()).toBe('request');
    expect(host.querySelector('.request-error')!.textContent).toBe('x');
    expect(byKey('request:send').hasAttribute('data-focusable')).toBe(true);
  });

  it('a movie has no seasons or audio and sends just the options', async () => {
    const movie: SearchResult = { type: 'movie', tmdbId: 9, title: 'A Movie', year: 2019, poster: null, overview: '', libraryId: null };
    const net = await mount(movie, { 'POST /api/media': { id: 3 }, '/api/media/3': { id: 3, title: 'm', episodes: [], type: 'movie' } });
    expect(host.textContent).toContain('Keep looking until it’s downloaded');
    expect(host.querySelector('[data-key^="season:"]')).toBeNull();
    await click(byKey('opt:search'));
    await click(byKey('request:send'));
    expect(posts(net)[0].body).toEqual({ type: 'movie', tmdbId: 9, monitored: true, searchNow: false });
    expect(net.calls).not.toContain('/api/settings');
  });

  const deferred = () => {
    let resolve!: (v: unknown) => void;
    const p = new Promise((r) => (resolve = r));
    return { p, resolve };
  };

  it('sends once when OK is pressed twice while it is sending', async () => {
    const d = deferred();
    const net = await mount(show, { '/api/discover/details?type=show&id=55': seasons, 'POST /api/media': () => d.p });
    await click(byKey('request:send'));
    await click(byKey('request:send'));
    expect(posts(net).length).toBe(1);
    d.resolve({ pending: true });
    await settle();
  });

  it('leaves the stack alone when the POST finishes after the person backed out', async () => {
    const d = deferred();
    const net = await mount(show, { '/api/discover/details?type=show&id=55': seasons, 'POST /api/media': () => d.p, '/api/media/12': { id: 12, title: 'Library Show', episodes: [], type: 'show' } });
    await click(byKey('request:send'));
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 27 }));
    });
    expect(screenName()).toBe('details');
    d.resolve({ id: 12 });
    await settle();
    expect(screenName()).toBe('details');
    expect(host.textContent).not.toContain('Library Show');
    expect(net.calls).not.toContain('/api/media/12');
  });
});
