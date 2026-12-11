import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settingsHost, KEY } from '../settings/fixtures';
import { sharedNotifications, type Notification } from '../notifications';
import { stopInvites } from '../components/InvitePopup';
import { settle } from '../testing';
import { downloadsScreen } from './Downloads';
import { notificationsScreen } from './Notifications';

const item = (id: number, over: Partial<Notification> = {}, from = 'bob'): Notification => ({
  id,
  kind: 'party_invite',
  payload: { partyId: 'pa' + id, from, title: 'Dune', subtitle: id === 2 ? 'S01E01' : null, poster: null },
  createdAt: new Date().toISOString(),
  read: false,
  active: true,
  ...over,
});

describe('notifications: the bell, the list and the invite popup', () => {
  const t = settingsHost();
  let items: Notification[];
  /** setTimeout calls of 30 s are held here instead of waiting for them. */
  let popupTimers: Array<{ fn: () => void; ms: number }>;
  beforeEach(() => {
    t.setup();
    stopInvites();
    items = [];
    popupTimers = [];
    const real = window.setTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 30000) {
        popupTimers.push({ fn, ms });
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }
      return real(fn, ms);
    }) as typeof setTimeout);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    t.teardown();
    stopInvites();
  });

  const routes = (over: Record<string, unknown> = {}) => ({
    '/api/auth/status': { user: { role: 'admin' } },
    '/api/queue': [],
    '/api/notifications': () => Promise.resolve({ unread: items.filter((n) => !n.read).length, items }),
    'POST /api/notifications/read': { ok: true },
    'DELETE /api/notifications/1': { ok: true },
    ...over,
  });
  const onPage = (over: Record<string, unknown> = {}) => t.mount((s) => downloadsScreen(s), routes(over));
  /** The server now has these; the poller asks again right away. */
  const arrive = async (session: Parameters<typeof sharedNotifications>[0], next: Notification[]) => {
    items = next;
    await act(async () => {
      await sharedNotifications(session).refresh();
    });
    await settle();
  };
  const bell = () => t.byKey('nav-notifications');

  it('the bell shows the unread count and is quiet at 0', async () => {
    const { session } = await onPage();
    expect(bell().getAttribute('aria-label')).toBe('Notifications');
    expect(bell().querySelector('.nav-badge')).toBeNull();
    await arrive(session, [item(1), item(2), item(3, { read: true })]);
    expect(bell().querySelector('.nav-badge')!.textContent).toBe('2');
    expect(bell().getAttribute('aria-label')).toBe('Notifications, 2 unread');
    await arrive(session, [item(1, { read: true })]);
    expect(bell().querySelector('.nav-badge')).toBeNull();
  });

  it('polls every 30 seconds', async () => {
    const seen: number[] = [];
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await onPage({ '/api/notifications': () => (seen.push(1), Promise.resolve({ unread: 0, items: [] })) });
    expect(seen.length).toBe(1);
    await act(async () => {
      vi.advanceTimersByTime(29000);
    });
    expect(seen.length).toBe(1);
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(seen.length).toBe(2);
    vi.useRealTimers();
  });

  it('OK on the bell opens the list: Join for a running party, Dismiss, and Mark all read', async () => {
    items = [item(1), item(2, { active: false })];
    const { net } = await onPage();
    await t.press(bell());
    expect(t.host.querySelector('[data-screen="notifications"]')).not.toBeNull();
    expect(t.texts('.list-row-title')).toEqual(['bob invited you to watch Dune', 'bob invited you to watch Dune · S01E01']);
    expect(t.host.querySelector('[data-key="note:1:join"]')).not.toBeNull();
    expect(t.host.querySelector('[data-key="note:2:join"]')).toBeNull(); // ended
    expect(t.host.textContent).toContain('The party has ended');
    expect(t.host.textContent).toContain('Notifications');

    items = [item(2, { active: false })];
    await t.press(t.byKey('note:1:dismiss'));
    expect(net.requests.filter((r) => r.method === 'DELETE').map((r) => r.path)).toEqual(['/api/notifications/1']);
    expect(t.texts('.list-row-title')).toEqual(['bob invited you to watch Dune · S01E01']);
  });

  it('Mark all read posts ids: all', async () => {
    items = [item(1), item(2)];
    const { net } = await onPage();
    await t.press(bell());
    await t.press(t.byKey('notes:readall'));
    const post = net.requests.filter((r) => r.path === '/api/notifications/read')[0];
    expect(post.method).toBe('POST');
    expect(post.body).toEqual({ ids: 'all' });
  });

  it('Join in the list reads that invite and opens the party', async () => {
    items = [item(1)];
    const { net } = await onPage();
    await t.press(bell());
    await t.press(t.byKey('note:1:join'));
    expect(net.requests.filter((r) => r.path === '/api/notifications/read')[0].body).toEqual({ ids: [1] });
    expect(t.host.querySelector('[data-screen="party"]')!.getAttribute('data-party')).toBe('pa1');
  });

  it('an empty list says so', async () => {
    await onPage();
    await t.press(bell());
    expect(t.host.textContent).toContain('No notifications.');
    expect(t.host.querySelector('[data-key="notes:readall"]')).toBeNull();
  });

  describe('the popup', () => {
    const popup = () => t.host.querySelector('.invite-popup') as HTMLElement | null;

    it('appears for a new invite without taking the focus, and goes after 30 seconds', async () => {
      const { session } = await onPage();
      expect(popup()).toBeNull();
      const before = t.focused();
      await arrive(session, [item(1)]);
      expect(popup()!.textContent).toContain('bob invited you to watch');
      expect(popup()!.textContent).toContain('Dune');
      expect(t.texts('.invite-popup .btn')).toEqual(['Join', 'Dismiss']);
      expect(t.focused()).toBe(before);
      expect(t.byKey('popup:join').classList.contains('focused')).toBe(false);
      expect(popupTimers.length).toBe(1);
      expect(popupTimers[0].ms).toBe(30000);
      await act(async () => popupTimers[0].fn());
      expect(popup()).toBeNull();
      // The same invite is not shown again by the next poll.
      await arrive(session, [item(1)]);
      expect(popup()).toBeNull();
    });

    it('shows the newest unread invite not shown before', async () => {
      const { session } = await onPage();
      await arrive(session, [item(2, { createdAt: new Date(Date.now() - 1000).toISOString() }, 'cat'), item(1, { createdAt: new Date(Date.now() - 5000).toISOString() })]);
      expect(popup()!.textContent).toContain('cat invited you to watch');
      expect(popup()!.textContent).toContain('Dune · S01E01');
    });

    it('is not shown for an old unread invite found at the first look, nor for one already read', async () => {
      items = [item(1, { createdAt: new Date(Date.now() - 10 * 60000).toISOString() }), item(2, { read: true })];
      await onPage();
      expect(popup()).toBeNull();
    });

    it('Up from the menu bar reaches it and Down goes back; Left and Right move between its buttons', async () => {
      const { session } = await onPage();
      await arrive(session, [item(1)]);
      await t.press(t.byKey('nav-history'));
      // jsdom has no layout: give the two buttons the places they have side by side.
      const place = (el: HTMLElement, left: number) => (el.getBoundingClientRect = () => ({ left, top: 150, right: left + 100, bottom: 200, width: 100, height: 50, x: left, y: 150, toJSON() {} }) as DOMRect);
      place(t.byKey('popup:join'), 600);
      place(t.byKey('popup:dismiss'), 720);
      await t.pressKey(KEY.up);
      expect(t.focused()!.getAttribute('data-key')).toBe('popup:join');
      await t.pressKey(KEY.left); // nothing to its left in the card: the focus does not escape to the page
      expect(t.focused()!.getAttribute('data-key')).toBe('popup:join');
      await t.pressKey(KEY.right);
      expect(t.focused()!.getAttribute('data-key')).toBe('popup:dismiss');
      await t.pressKey(KEY.right);
      expect(t.focused()!.getAttribute('data-key')).toBe('popup:dismiss');
      await t.pressKey(KEY.left);
      expect(t.focused()!.getAttribute('data-key')).toBe('popup:join');
      await t.pressKey(KEY.down);
      expect(t.focused()!.getAttribute('data-key')).toBe('nav-history');
      // Only one thing has the ring at any time.
      expect(t.host.querySelectorAll('.focused').length).toBe(1);
    });

    it('Down from the menu bar goes to the page, not to the popup, and the popup can be left again', async () => {
      const { session } = await onPage({ '/api/queue': [{ id: 1, title: 'Dune', status: 'downloading', progress: 0.5, size: 100, dlspeed: 0, eta: 60 }] });
      await arrive(session, [item(1)]);
      await t.press(t.byKey('nav-history'));
      await t.pressKey(KEY.down);
      const key = t.focused() && t.focused()!.getAttribute('data-key');
      expect(key === null || key.indexOf('popup:') !== 0).toBe(true);
      expect(t.focused()!.closest('.invite-popup')).toBeNull();
    });

    it('Dismiss reads the invite and it goes', async () => {
      const { session, net } = await onPage();
      await arrive(session, [item(1)]);
      await t.press(t.byKey('popup:dismiss'));
      expect(net.requests.filter((r) => r.path === '/api/notifications/read')[0].body).toEqual({ ids: [1] });
      expect(popup()).toBeNull();
    });

    it('going away while it holds the focus gives the focus back to the screen', async () => {
      const { session } = await onPage();
      await arrive(session, [item(1)]);
      await t.press(t.byKey('nav-history'));
      await t.pressKey(KEY.up);
      expect(t.focused()!.getAttribute('data-key')).toBe('popup:join');
      await act(async () => popupTimers[0].fn());
      expect(popup()).toBeNull();
      // Back where it came from (the menu button), not to Home.
      expect(t.focused()!.getAttribute('data-key')).toBe('nav-history');
      expect(t.host.querySelectorAll('.focused').length).toBe(1);
    });

    it('Join reads the invite and opens the party', async () => {
      const { session, net } = await onPage();
      await arrive(session, [item(1)]);
      await t.press(t.byKey('popup:join'));
      expect(net.requests.filter((r) => r.path === '/api/notifications/read')[0].body).toEqual({ ids: [1] });
      expect(popup()).toBeNull();
      expect(t.host.querySelector('[data-screen="party"]')!.getAttribute('data-party')).toBe('pa1');
    });

    it('goes when the invite is read or ends elsewhere', async () => {
      const { session } = await onPage();
      await arrive(session, [item(1)]);
      expect(popup()).not.toBeNull();
      await arrive(session, [item(1, { read: true })]);
      expect(popup()).toBeNull();
    });
  });
});
