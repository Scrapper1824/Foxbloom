import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App, useNav, type Screen } from '../app';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import type { WatchStatus } from '../discover/data';
import { watchStatusScreen } from './WatchStatus';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const r = { type: 'show' as const, id: 55, title: 'A Show', year: 2020, poster: 'p.jpg' };

function Under({ next }: { next: Screen }) {
  const nav = useNav();
  return <button data-focusable data-key="go" onClick={() => nav.push(next)}>go</button>;
}

describe('WatchStatus', () => {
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

  const click = async (el: Element) => {
    await act(async () => {
      (el as HTMLElement).click();
    });
    await settle();
  };
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;
  const mount = async (routes: Record<string, unknown>, current: WatchStatus | null) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/auth/status': { user: { role: 'user', needsApproval: false } }, '/api/watchlist/links': null, ...routes });
    const session = new Session(profile, net.fetchFn);
    const base: Screen = { name: 'under', render: () => <Under next={watchStatusScreen(session, r, current)} /> };
    await act(async () => {
      render(<App initial={base} />, host);
    });
    await click(byKey('go'));
    return net;
  };

  it('moves a title and shows warnings', async () => {
    const net = await mount({ 'PUT /api/watchlist/item': { warnings: ['Simkl is busy'] } }, 'watching');
    expect(byKey('wl:watching').className).toContain('on');
    expect(byKey('wl:remove')).not.toBeNull();
    await click(byKey('wl:completed'));
    const puts = net.requests.filter((q) => q.method === 'PUT');
    expect(puts.length).toBe(1);
    expect(puts[0].body).toEqual({ type: 'show', id: 55, status: 'completed', title: 'A Show', year: 2020, poster: 'p.jpg' });
    expect(host.textContent).toContain('Simkl is busy');
    expect(byKey('go')).toBeNull();
    await click(byKey('wl:ok'));
    expect(byKey('go')).not.toBeNull();
  });

  it('focuses a status button when it opens, not the menu bar', async () => {
    await mount({}, 'planned');
    const f = host.querySelector('.focused') as HTMLElement;
    expect(f.getAttribute('data-key')).toBe('wl:watching');
  });

  it('pops straight back when there are no warnings', async () => {
    await mount({ 'PUT /api/watchlist/item': { warnings: [] } }, null);
    expect(byKey('wl:remove')).toBeNull();
    await click(byKey('wl:planned'));
    expect(byKey('go')).not.toBeNull();
  });

  it('sends one request however often it is pressed, and stays put if left mid-request', async () => {
    let release: (v: unknown) => void = () => {};
    const held = () => new Promise((res) => { release = res; });
    const net = await mount({ 'PUT /api/watchlist/item': held }, null);
    const btn = byKey('wl:planned');
    await act(async () => {
      btn.click();
      btn.click();
    });
    expect(net.requests.filter((q) => q.method === 'PUT').length).toBe(1);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 10009 }));
    });
    expect(byKey('go')).not.toBeNull();
    await act(async () => {
      release({ warnings: [] });
    });
    await settle();
    expect(byKey('go')).not.toBeNull();
    expect(host.querySelectorAll('[data-key="go"]').length).toBe(1);
  });

  it('removes a title', async () => {
    const net = await mount({ 'DELETE /api/watchlist/item?type=show&id=55': { warnings: [] } }, 'planned');
    await click(byKey('wl:remove'));
    expect(net.requests.filter((q) => q.method === 'DELETE').length).toBe(1);
    expect(byKey('go')).not.toBeNull();
  });

  it('shows an error and allows another try', async () => {
    await mount({ 'PUT /api/watchlist/item': 500 }, null);
    await click(byKey('wl:planned'));
    expect(host.querySelector('.error')!.textContent).not.toBe('');
    expect(byKey('wl:planned')).not.toBeNull();
  });
});
