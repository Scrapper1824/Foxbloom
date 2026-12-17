import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { focusElement } from '../focus';
import { saveState, type Profile } from '../profiles';
import { setPendingFocus } from '../restore';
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
    setPendingFocus(null);
  });
  const navBtns = () => (Array.prototype.slice.call(host.querySelectorAll('.nav-btn:not(.nav-person)')) as HTMLElement[]);
  const press = (keyCode: number) =>
    act(async () => {
      window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
    });
  const mount = async (initial: 'home' | 'library', user?: { role: string; needsApproval?: boolean }) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const fetchFn = routeFetch({ '/api/home': home, '/api/auth/status': user ? { user } : {}, '/api/library': [], '/api/media': [], '/api/queue': [], '/api/history': [], '/api/requests': [] }).fetchFn;
    const screen = initial === 'home' ? homeScreen(profile, fetchFn) : libraryScreen(new Session(profile, fetchFn));
    await act(async () => {
      render(<App initial={screen} />, host);
    });
    await settle();
  };

  it('lists Home, Library, Watchlist and Discover in that order, with the icons and the person pushed to the right', async () => {
    await mount('library');
    expect(navBtns().map((b) => b.textContent)).toEqual(['Home', 'Library', 'Watchlist', 'Discover']);
    const row = host.querySelector('.topbar-row')!;
    const gap = row.querySelector('.topbar-gap')!;
    expect((gap.previousElementSibling as HTMLElement).getAttribute('data-key')).toBe('nav-discover');
    expect(gap.nextElementSibling!.classList.contains('nav-icon')).toBe(true);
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

  const icons = () => (Array.prototype.slice.call(host.querySelectorAll('.nav-icon')) as HTMLElement[]);

  it('shows Requests, Downloads, History, Statistics, Settings and Notifications icons to an admin, each with its name', async () => {
    await mount('home', { role: 'admin' });
    expect(icons().map((b) => b.getAttribute('data-key'))).toEqual(['nav-requests', 'nav-downloads', 'nav-history', 'nav-stats', 'nav-settings', 'nav-notifications']);
    expect(icons().map((b) => b.getAttribute('aria-label'))).toEqual(['Requests', 'Downloads', 'History', 'Statistics', 'Settings', 'Notifications']);
  });

  it('shows a plain user Downloads, History and Settings (their Account page) only', async () => {
    await mount('home', { role: 'user', needsApproval: false });
    expect(icons().map((b) => b.getAttribute('aria-label'))).toEqual(['Downloads', 'History', 'Settings', 'Notifications']);
  });

  it('shows a user whose requests need approval the Requests icon too', async () => {
    await mount('home', { role: 'user', needsApproval: true });
    expect(icons().map((b) => b.getAttribute('aria-label'))).toEqual(['Requests', 'Downloads', 'History', 'Settings', 'Notifications']);
  });

  it('shows no icons until the server has said who this is', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const fetchFn = routeFetch({ '/api/home': home, '/api/auth/status': () => new Promise(() => {}) }).fetchFn;
    await act(async () => {
      render(<App initial={homeScreen(profile, fetchFn)} />, host);
    });
    await settle();
    expect(icons().length).toBe(0);
  });

  it('opens Downloads on OK, with its own menu button focused and current, and Back returns Home', async () => {
    await mount('home', { role: 'user' });
    await act(async () => {
      focusElement(host.querySelector('[data-key="nav-downloads"]') as HTMLElement, host);
    });
    await press(13);
    await settle();
    expect(host.querySelector('[data-screen="downloads"]')).not.toBeNull();
    const d = host.querySelector('[data-key="nav-downloads"]') as HTMLElement;
    expect(d.classList.contains('focused')).toBe(true);
    expect(d.classList.contains('current')).toBe(true);
    await press(10009);
    await settle();
    expect(host.querySelector('[data-screen="downloads"]')).toBeNull();
  });

  it('shortens the person button to the name (still labelled Switch person)', async () => {
    await mount('home', { role: 'user' });
    const p = host.querySelector('.nav-person') as HTMLElement;
    expect(p.querySelector('span:last-child')!.textContent).toBe('ann');
    expect(p.getAttribute('aria-label')).toBe('Switch person');
  });

  describe('a menu icon chosen on the page before, whose answer arrives late', () => {
    const mountLate = async () => {
      saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
      let answer: (v: unknown) => void = () => {};
      const fetchFn = routeFetch({ '/api/home': home, '/api/auth/status': () => new Promise((r) => (answer = r)) }).fetchFn;
      setPendingFocus('nav-downloads'); // what choosing the Downloads icon leaves behind
      await act(async () => {
        render(<App initial={homeScreen(profile, fetchFn)} />, host);
      });
      await settle();
      return () => act(async () => answer({ user: { role: 'user' } }));
    };

    it('takes the focus when it appears', async () => {
      const arrive = await mountLate();
      expect(host.querySelector('[data-key="nav-downloads"]')).toBeNull();
      await arrive();
      await settle();
      const d = host.querySelector('[data-key="nav-downloads"]') as HTMLElement;
      expect(d.classList.contains('focused')).toBe(true);
      expect(host.querySelectorAll('.focused').length).toBe(1);
    });

    it('leaves the focus alone when an arrow key was pressed first', async () => {
      const arrive = await mountLate();
      await press(39); // Right: the person moves on, the waiting focus is forgotten
      await arrive();
      await settle();
      const d = host.querySelector('[data-key="nav-downloads"]') as HTMLElement;
      expect(d).not.toBeNull();
      expect(d.classList.contains('focused')).toBe(false);
      expect(host.querySelectorAll('.focused').length).toBe(1);
    });
  });
});
