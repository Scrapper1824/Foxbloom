import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import { emptyFilters } from './data';
import { filtersScreen } from './Filters';
import type { MediaType } from '../types';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const genres = [{ id: '28', name: 'Action', group: 'genre' }, { id: '35', name: 'Comedy', group: 'genre' }];

describe('Filters', () => {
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
  const mount = async (type: MediaType) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const r = routeFetch({ '/api/auth/status': {}, ['/api/discover/genres?type=' + type]: genres });
    const session = new Session(profile, r.fetchFn);
    await act(async () => {
      render(<App initial={filtersScreen(session, type)} />, host);
    });
    await settle();
    return session;
  };
  const button = (label: string) => (Array.prototype.slice.call(host.querySelectorAll('button')) as HTMLElement[]).filter((b) => b.textContent === label)[0];
  const click = async (label: string) => {
    await act(async () => {
      button(label).click();
    });
    await settle();
  };

  it('has no current section in its menu bar (it is not one of the five)', async () => {
    await mount('movie');
    expect(host.querySelector('.topbar .nav-btn.current')).toBeNull();
  });

  it('opens with the first filter control focused, not the menu bar', async () => {
    await mount('movie');
    expect((host.querySelector('.focused') as HTMLElement).getAttribute('data-key')).toBe('filters:show');
  });

  it('genre chips show a check box and say whether they are on', async () => {
    await mount('movie');
    expect(button('Action').querySelector('.chip-box')).not.toBeNull();
    expect(button('Action').getAttribute('aria-checked')).toBe('false');
    await click('Action');
    expect(button('Action').getAttribute('aria-checked')).toBe('true');
  });

  it('picking a decade sets both years, Clear all resets', async () => {
    const session = await mount('movie');
    await click('2010s');
    expect(session.discoverFilters.movie.yearFrom).toBe('2010');
    expect(session.discoverFilters.movie.yearTo).toBe('2019');
    await click('Action');
    expect(session.discoverFilters.movie.genres).toEqual(['28']);
    expect(button('Action').classList.contains('on')).toBe(true);
    await click('Clear all');
    expect(session.discoverFilters.movie).toEqual(emptyFilters());
  });

  it('shows Audio and Format only for anime', async () => {
    await mount('movie');
    expect(host.textContent).not.toContain('Audio');
    expect(host.textContent).not.toContain('Format');
    expect(host.textContent).toContain('Language');
    act(() => {
      render(null, host);
    });
    await mount('anime');
    expect(host.textContent).toContain('Audio');
    expect(host.textContent).toContain('Format');
    expect(host.textContent).toContain('Season');
    expect(host.textContent).not.toContain('Language');
  });
});
