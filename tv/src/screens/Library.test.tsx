import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import { libraryScreen } from './Library';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const media = (id: number, type: string) => ({ id, type, title: 'T' + id, year: 2020, poster: null, has_file: true, episodeCount: 1, episodeFileCount: 1 });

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

  it('picks the type with the same split pill as Watchlist and Discover, the current one marked', async () => {
    const net = await mount();
    const bar = host.querySelector('.segmented')!;
    expect(bar).not.toBeNull();
    expect(Array.prototype.map.call(bar.querySelectorAll('.seg-btn'), (b: Element) => b.textContent)).toEqual(['Movies', 'Shows', 'Anime']);
    expect(byKey('type:movie').className).toContain('on');
    expect(byKey('type:show').className).not.toContain('on');
    await click(byKey('type:show'));
    expect(net.calls).toContain('/api/media?type=show');
    expect(byKey('type:show').className).toContain('on');
    expect(byKey('type:movie').className).not.toContain('on');
    expect(localStorage.getItem('foxbloom.tv.libraryType')).toBe('show');
  });
});
