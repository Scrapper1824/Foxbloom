import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { forgetAdminPin } from '../adminPin';
import { focusElement } from '../focus';
import { setPin } from '../pin';
import { saveState, type Profile } from '../profiles';
import { failWith, routeFetch, settle } from '../testing';
import { Session } from '../session';
import type { MediaRequest } from '../types';
import { requestsScreen } from './Requests';

const profile: Profile = setPin({ userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 }, '1234');
const ago = (h: number) => new Date(Date.now() - h * 3600 * 1000).toISOString();
const req = (id: number, over: Partial<MediaRequest>): MediaRequest => ({
  id, username: 'alice', type: 'movie', title: 'T' + id, year: 2020, poster: null, seasons: null, status: 'pending', mediaId: null, decidedBy: null, decidedAt: null, createdAt: ago(2), ...over,
});
const fixture: MediaRequest[] = [
  req(5, { title: 'Dune', year: 2021, poster: 'https://image.tmdb.org/t/p/w500/dune.jpg' }),
  req(6, { title: 'Severance', year: 2022, type: 'show', seasons: [1, 2], username: 'carol' }),
  req(7, { title: 'Arrival', year: 2016, status: 'approved', decidedBy: 'bob', mediaId: 3 }),
  req(8, { title: 'Cats', year: 2019, status: 'denied', decidedBy: 'bob' }),
];
const adminStatus = { user: { role: 'admin', needsApproval: false } };
const userStatus = { user: { role: 'user', needsApproval: true } };

describe('Requests screen', () => {
  let host: HTMLElement;
  beforeEach(() => {
    localStorage.clear();
    forgetAdminPin();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
  });

  const mount = async (routes: Record<string, unknown>, status: unknown = adminStatus) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/auth/status': status, ...routes });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={requestsScreen(session)} />, host);
    });
    await settle();
    return net;
  };
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;
  const row = (id: number) => host.querySelector('[data-row="' + id + '"]') as HTMLElement;
  const press = async (el: HTMLElement) => {
    await act(async () => {
      focusElement(el, host);
      el.click();
    });
    await settle();
  };
  const digits = async (pin: string) => {
    for (const d of pin.split('')) {
      await act(async () => {
        (Array.prototype.slice.call(host.querySelectorAll('.pin-key')) as HTMLElement[]).filter((b) => b.textContent === d)[0].click();
      });
    }
    await settle();
  };

  it('lists what is waiting and what was decided, with poster, sub line and badges', async () => {
    await mount({ '/api/requests': fixture });
    const heads = Array.prototype.slice.call(host.querySelectorAll('h2')).map((e: Element) => e.textContent);
    expect(heads).toEqual(['Waiting (2)', 'Recently decided']);
    expect(row(5).querySelector('.list-row-title')!.textContent).toBe('Dune (2021)');
    expect(row(5).querySelector('.list-row-poster img')!.getAttribute('src')).toBe('https://image.tmdb.org/t/p/w154/dune.jpg');
    expect(row(5).querySelector('.list-row-sub')!.textContent).toBe('Movie · requested by alice · 2 h ago');
    expect(row(6).querySelector('.list-row-sub')!.textContent).toBe('Show · S1, S2 · requested by carol · 2 h ago');
    expect(row(5).querySelector('.badge')!.textContent).toBe('Waiting for approval');
    expect(row(5).querySelector('.badge')!.className).toContain('warn');
    expect(row(7).querySelector('.badge')!.textContent).toBe('Approved');
    expect(row(7).querySelector('.badge')!.className).toContain('ok');
    expect(row(7).querySelector('.list-row-note')!.textContent).toBe('by bob');
    expect(row(8).querySelector('.badge')!.textContent).toBe('Declined');
    expect(row(8).querySelector('.badge')!.className).toContain('danger');
    expect(host.textContent).toContain('Titles asked for by users whose requests need your approval. Approving adds the title and starts searching.');
  });

  it("leaves out who asked when it is the person's own list", async () => {
    await mount({ '/api/requests': fixture }, userStatus);
    expect(row(5).querySelector('.list-row-sub')!.textContent).toBe('Movie · 2 h ago');
    expect(host.textContent).toContain("What you've asked for. An admin approves each request before it downloads.");
  });

  it('admin: Approve asks for the PIN, posts, then reloads the list', async () => {
    const net = await mount({ '/api/requests': fixture, 'POST /api/requests/5/approve': { mediaId: 9 } });
    await press(byKey('req:5:approve'));
    expect(host.textContent).toContain('PIN for ann');
    expect(net.requests.filter((r) => r.method === 'POST').length).toBe(0);
    await digits('1234');
    expect(net.requests.filter((r) => r.method === 'POST').map((r) => r.path)).toEqual(['/api/requests/5/approve']);
    // The screen was away while the PIN was asked, so it loaded again when it came back; after the post it loads once more.
    const seen = net.requests.map((r) => r.method + ' ' + r.path);
    expect(seen[seen.length - 1]).toBe('GET /api/requests');
    expect(seen.lastIndexOf('POST /api/requests/5/approve')).toBeLessThan(seen.length - 1);
  });

  it('when the approved request moves to the decided list, the focus goes to the next row instead of being lost', async () => {
    let approved = false;
    await mount({
      '/api/requests': () => Promise.resolve(approved ? fixture.map((r) => (r.id === 5 ? { ...r, status: 'approved', decidedBy: 'ann' } : r)) : fixture),
      'POST /api/requests/5/approve': () => {
        approved = true;
        return Promise.resolve({});
      },
    });
    await press(byKey('req:5:approve'));
    await digits('1234');
    expect(byKey('req:5:approve')).toBeNull();
    expect(host.querySelectorAll('.focused').length).toBe(1);
    expect(byKey('req:6:approve').classList.contains('focused')).toBe(true);
  });

  it('approving the 2nd of 3 pending requests puts the focus on the new 2nd row, not the first', async () => {
    const three = [req(1, { title: 'One' }), req(2, { title: 'Two' }), req(3, { title: 'Three' })];
    let approved = false;
    await mount({
      '/api/requests': () => Promise.resolve(approved ? three.map((r) => (r.id === 2 ? { ...r, status: 'approved', decidedBy: 'ann' } : r)) : three),
      'POST /api/requests/2/approve': () => {
        approved = true;
        return Promise.resolve({});
      },
    });
    await press(byKey('req:2:approve'));
    await digits('1234');
    expect(byKey('req:2:approve')).toBeNull();
    expect(host.querySelectorAll('.focused').length).toBe(1);
    expect(byKey('req:3:approve').classList.contains('focused')).toBe(true);
  });

  it("declining row 1 through the PIN puts the focus on row 2's Decline, not its Approve", async () => {
    const three = [req(1, { title: 'One' }), req(2, { title: 'Two' }), req(3, { title: 'Three' })];
    let denied = false;
    await mount({
      // The reply is built a moment after the request, so the reload of the remounted list already sees the decision.
      '/api/requests': () => new Promise((res) => setTimeout(() => res(denied ? three.map((r) => (r.id === 1 ? { ...r, status: 'denied', decidedBy: 'ann' } : r)) : three), 0)),
      'POST /api/requests/1/deny': () => {
        denied = true;
        return Promise.resolve({});
      },
    });
    await press(byKey('req:1:decline'));
    await digits('1234');
    expect(byKey('req:1:decline')).toBeNull();
    expect(host.querySelectorAll('.focused').length).toBe(1);
    expect(byKey('req:2:decline').classList.contains('focused')).toBe(true);
  });

  it('admin: Decline posts deny', async () => {
    const net = await mount({ '/api/requests': fixture, 'POST /api/requests/5/deny': {} });
    await press(byKey('req:5:decline'));
    await digits('1234');
    expect(net.requests.filter((r) => r.method === 'POST').map((r) => r.path)).toEqual(['/api/requests/5/deny']);
  });

  it('non-admin: pending rows have Withdraw, which deletes without a PIN', async () => {
    const net = await mount({ '/api/requests': fixture, 'DELETE /api/requests/5': {} }, userStatus);
    expect(byKey('req:5:approve')).toBeNull();
    await press(byKey('req:5:withdraw'));
    expect(host.textContent).not.toContain('PIN for');
    expect(net.requests.filter((r) => r.method === 'DELETE').map((r) => r.path)).toEqual(['/api/requests/5']);
    expect(net.calls.filter((c) => c === '/api/requests').length).toBe(2);
  });

  it('OK on the body of a row with a title opens the title page', async () => {
    const net = await mount({ '/api/requests': fixture, '/api/media/3': { id: 3, title: 'Arrival', episodes: [] }, '/api/play/progress/3': {} });
    await press(byKey('req:7'));
    expect(host.querySelector('[data-screen="requests"]')).toBeNull();
    expect(net.calls).toContain('/api/media/3');
  });

  it("shows the server's message when approving fails, and the focus stays on Approve", async () => {
    await mount({ '/api/requests': fixture, 'POST /api/requests/5/approve': failWith(403, { error: 'Not allowed right now' }) });
    await press(byKey('req:5:approve'));
    await digits('1234');
    expect(row(5).textContent).toContain('Not allowed right now');
    expect(byKey('req:5:approve').classList.contains('focused')).toBe(true);
  });

  it('shows a helpful line when there is nothing', async () => {
    await mount({ '/api/requests': [] });
    expect(host.textContent).toContain('No requests waiting.');
  });
  it('tells a person with no requests where to find something', async () => {
    await mount({ '/api/requests': [] }, userStatus);
    expect(host.textContent).toContain("You haven't requested anything yet. Find something on Discover.");
  });
});
