import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { focusElement } from '../focus';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import type { WatchItem } from '../discover/data';
import { infoFixture } from '../discover/fixtures';
import { watchlistScreen } from './Watchlist';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const off = { configured: true, connected: false, account: null, authorizeUrl: null };
const simkl = { configured: true, connected: true, account: 'ann' };
const links = { simkl, anilist: off };

function item(n: number, over?: Partial<WatchItem>): WatchItem {
  return { key: 'movie:' + n, type: 'movie', status: 'watching', title: 'Item ' + n, year: 2000 + n, poster: null, tmdbId: n, services: { simkl: 'watching' }, progress: null, libraryId: null, ...over };
}

describe('Watchlist', () => {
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

  const mount = async (routes: Record<string, unknown>) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/auth/status': { user: { role: 'user', needsApproval: false } }, ...routes });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={watchlistScreen(session)} />, host);
    });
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
  const tiles = () => host.querySelectorAll('.tile');

  it('asks to link a list on the website when none is linked', async () => {
    const net = await mount({ '/api/watchlist/links': { simkl: { configured: true, connected: false, account: null }, anilist: off } });
    expect(host.textContent).toContain('Link Simkl or AniList on the Foxbloom website to see your watchlist here.');
    expect(net.calls).not.toContain('/api/watchlist');
  });

  it('filters by status and type, with counts', async () => {
    await mount({
      '/api/watchlist/links': links,
      '/api/watchlist': {
        items: [item(1), item(2), item(3, { key: 'anime:3', type: 'anime', tmdbId: undefined, anilistId: 3 }), item(4, { status: 'planned' })],
        errors: [],
      },
    });
    expect(byKey('wl-status:watching').textContent).toBe('Watching 3');
    expect(byKey('wl-status:planned').textContent).toBe('Plan to watch 1');
    expect(byKey('wl-status:completed').textContent).toBe('Completed 0');
    expect(tiles().length).toBe(3);
    await click(byKey('wl-type:anime'));
    expect(tiles().length).toBe(1);
    expect(byKey('wl-status:watching').textContent).toBe('Watching 1');
    expect(byKey('wl-status:planned').textContent).toBe('Plan to watch 0');
    await click(byKey('wl-type:all'));
    await click(byKey('wl-status:planned'));
    expect(tiles().length).toBe(1);
    expect(host.textContent).toContain('Item 4');
  });

  it('opens every title with an id in Details (library ones too), and says when one cannot be matched', async () => {
    const net = await mount({
      '/api/watchlist/links': links,
      '/api/watchlist': { items: [item(1, { libraryId: 4 }), item(2), item(3, { tmdbId: undefined })], errors: [] },
      '/api/discover/info?type=movie&id=1': infoFixture({ title: 'Item 1', tmdbId: 1, libraryId: 4 }),
      '/api/discover/info?type=movie&id=2': infoFixture({ title: 'Item 2', tmdbId: 2 }),
    });
    await click(host.querySelector('.tile')!);
    expect(host.querySelector('[data-screen="details"]')).not.toBeNull();
    expect(net.calls).toContain('/api/discover/info?type=movie&id=1');
    expect(net.calls).not.toContain('/api/media/4');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 10009 }));
    });
    await settle();
    expect(host.querySelector('[data-screen="watchlist"]')).not.toBeNull();
    await click(host.querySelectorAll('.tile')[1]);
    expect(net.calls).toContain('/api/discover/info?type=movie&id=2');
    expect(host.querySelectorAll('.tile')[2]).toBeUndefined();
  });

  it('a title with no id says it cannot be matched yet', async () => {
    await mount({ '/api/watchlist/links': links, '/api/watchlist': { items: [item(3, { tmdbId: undefined })], errors: [] } });
    expect(host.querySelector('.tile-sub')!.textContent).toBe("Can't match this title yet");
  });

  it('Back from a title keeps the tab and type, and focuses the tile that was opened', async () => {
    await mount({
      '/api/watchlist/links': links,
      '/api/watchlist': { items: [item(1), item(2, { status: 'planned' }), item(5, { status: 'planned' })], errors: [] },
      '/api/discover/info?type=movie&id=5': infoFixture({ title: 'Item 5', tmdbId: 5 }),
    });
    await click(byKey('wl-status:planned'));
    const tile = host.querySelectorAll('.tile')[1] as HTMLElement;
    await act(async () => focusElement(tile, host.querySelector('.screen-root') as HTMLElement));
    const key = tile.getAttribute('data-key');
    await click(tile);
    expect(host.querySelector('[data-screen="details"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 10009 }));
    });
    await settle();
    expect(byKey('wl-status:planned').className).toContain('on');
    expect(host.textContent).toContain('Item 5');
    expect((host.querySelector('.focused') as HTMLElement).getAttribute('data-key')).toBe(key);
  });

  it("shows the list's errors as a note", async () => {
    await mount({ '/api/watchlist/links': links, '/api/watchlist': { items: [], errors: ["AniList didn't answer"] } });
    expect(host.querySelector('.note')!.textContent).toBe("AniList didn't answer");
  });
});
