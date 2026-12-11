import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { focusElement } from '../focus';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import { homeScreen } from '../screens/Home';
import { libraryScreen } from '../screens/Library';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const home = { featured: [], continue: [], recent: [], libraries: { movie: [], show: [], anime: [] } };

describe('TopBar', () => {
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
  const navBtns = () => (Array.prototype.slice.call(host.querySelectorAll('.nav-btn:not(.nav-person)')) as HTMLElement[]);
  const press = (keyCode: number) =>
    act(async () => {
      window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
    });
  const mount = async (initial: 'home' | 'library') => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const fetchFn = routeFetch({ '/api/home': home, '/api/auth/status': {}, '/api/library': [], '/api/media': [] }).fetchFn;
    const screen = initial === 'home' ? homeScreen(profile, fetchFn) : libraryScreen(new Session(profile, fetchFn));
    await act(async () => {
      render(<App initial={screen} />, host);
    });
    await settle();
  };

  it('lists Home, Library, Watchlist, Discover and Search in that order', async () => {
    await mount('library');
    expect(navBtns().map((b) => b.textContent)).toEqual(['Home', 'Library', 'Watchlist', 'Discover', 'Search']);
    expect(host.querySelector('.nav-btn.current')!.textContent).toBe('Library');
  });

  it('opens Discover above Home, so Back returns Home', async () => {
    await mount('home');
    const discover = navBtns().filter((b) => b.textContent === 'Discover')[0];
    await act(async () => {
      focusElement(discover, host);
    });
    await press(13);
    await settle();
    expect(host.querySelector('[data-screen="discover"]')).not.toBeNull();
    expect(host.querySelector('.nav-btn.current')!.textContent).toBe('Discover');
    await press(10009);
    await settle();
    expect(host.querySelector('[data-screen="discover"]')).toBeNull();
    expect(host.querySelector('.nav-btn.current')!.textContent).toBe('Home');
    expect(host.querySelector('.banner') || host.querySelector('.browse-body')).not.toBeNull();
  });
});
