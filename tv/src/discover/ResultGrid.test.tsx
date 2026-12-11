import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { focusElement } from '../focus';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import { ResultGrid } from './ResultGrid';
import type { Page, SearchResult } from './data';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const EMPTY = 'Nothing matches these filters. Try loosening one.';
const items = (from: number, n: number): SearchResult[] => {
  const out: SearchResult[] = [];
  for (let i = 0; i < n; i++) out.push({ type: 'movie', tmdbId: from + i, title: 'T' + (from + i), year: 2020, poster: null, overview: '', libraryId: null });
  return out;
};
const path = (p: number) => '/api/x?page=' + p;

describe('ResultGrid', () => {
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
    const r = routeFetch({ '/api/auth/status': {}, ...routes });
    const session = new Session(profile, r.fetchFn);
    await act(async () => {
      render(<App initial={{ name: 'g', render: () => <ResultGrid session={session} gridId="g" path={path} empty={EMPTY} /> }} />, host);
    });
    await settle();
    return r.calls;
  };
  const focusAt = async (index: number) => {
    const el = document.createElement('span');
    el.setAttribute('data-row', 'g');
    el.setAttribute('data-index', String(index));
    host.querySelector('.poster-grid')!.appendChild(el);
    await act(async () => {
      el.dispatchEvent(new Event('foxfocus', { bubbles: true }));
    });
    await settle();
  };

  it('loads the next page when the focus nears the end, and stops at the last page', async () => {
    const p1: Page = { items: items(0, 21), nextPage: 2 };
    const p2: Page = { items: items(21, 7), nextPage: null };
    const calls = await mount({ '/api/x?page=1': p1, '/api/x?page=2': p2 });
    await focusAt(15);
    await focusAt(16);
    expect(calls.filter((c) => c === '/api/x?page=2').length).toBe(1);
    await focusAt(26);
    expect(calls.filter((c) => c.indexOf('page=3') >= 0).length).toBe(0);
    expect(host.querySelector('[data-key="g:27"]')).not.toBeNull();
  });

  it('keeps loading on its own while fewer than 12 titles came back, up to 4 pages', async () => {
    const routes: Record<string, unknown> = {};
    for (let p = 1; p <= 6; p++) routes['/api/x?page=' + p] = { items: items(p * 2, 2), nextPage: p + 1 };
    const calls = await mount(routes);
    expect(calls.filter((c) => c.indexOf('/api/x') === 0)).toEqual(['/api/x?page=1', '/api/x?page=2', '/api/x?page=3', '/api/x?page=4']);
  });

  it('says so when nothing matches', async () => {
    await mount({ '/api/x?page=1': { items: [], nextPage: null } });
    expect(host.textContent).toContain(EMPTY);
    expect(host.textContent).not.toContain('Loading');
  });

  it('puts the focus back on the opened tile after Back', async () => {
    await mount({ '/api/x?page=1': { items: items(0, 21), nextPage: null } });
    await act(async () => {
      focusElement(host.querySelector('[data-key="g:9"]') as HTMLElement, host);
    });
    const press = (keyCode: number) =>
      act(async () => {
        window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
      });
    await press(13);
    await settle();
    expect(host.querySelector('.poster-grid')).toBeNull();
    await press(10009);
    await settle();
    expect(host.querySelector('[data-key="g:9"]')!.classList.contains('focused')).toBe(true);
  });

  it('puts the focus back on a tile from a later page after Back, without asking for that page again', async () => {
    const calls = await mount({ '/api/x?page=1': { items: items(0, 21), nextPage: 2 }, '/api/x?page=2': { items: items(21, 7), nextPage: null } });
    await focusAt(15);
    await act(async () => {
      focusElement(host.querySelector('[data-key="g:25"]') as HTMLElement, host);
    });
    const press = (keyCode: number) =>
      act(async () => {
        window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
      });
    await press(13);
    await settle();
    await press(10009);
    await settle();
    expect(host.querySelector('[data-key="g:25"]')!.classList.contains('focused')).toBe(true);
    expect(calls.filter((c) => c === '/api/x?page=2').length).toBe(1);
  });

  it('shows Loading until auto-loading has finished, then the empty text', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const r = routeFetch({ '/api/auth/status': {}, '/api/x?page=1': { items: [], nextPage: 2 }, '/api/x?page=2': { items: [], nextPage: null } });
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => {
      release = res;
    });
    const fetchFn: typeof r.fetchFn = (url, init) => (url.indexOf('page=2') >= 0 ? gate.then(() => r.fetchFn(url, init)) : r.fetchFn(url, init));
    const session = new Session(profile, fetchFn);
    await act(async () => {
      render(<App initial={{ name: 'g', render: () => <ResultGrid session={session} gridId="g" path={path} empty={EMPTY} /> }} />, host);
    });
    await settle();
    expect(host.textContent).toContain('Loading');
    expect(host.textContent).not.toContain(EMPTY);
    release();
    await settle();
    expect(host.textContent).toContain(EMPTY);
  });
});
