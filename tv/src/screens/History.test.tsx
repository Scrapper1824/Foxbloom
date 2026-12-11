import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import type { HistoryItem } from '../types';
import { historyScreen } from './History';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const item = (id: number, over: Partial<HistoryItem>): HistoryItem => ({
  id, media_id: null, media_title: null, event: 'added', message: 'Message ' + id, created_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(), ...over,
});
const status = { user: { role: 'user', needsApproval: false } };

describe('History screen', () => {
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
    const net = routeFetch({ '/api/auth/status': status, ...routes });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={historyScreen(session)} />, host);
    });
    await settle();
    return net;
  };
  const row = (id: number) => host.querySelector('[data-row="' + id + '"]') as HTMLElement;
  const press = async (keyCode: number) => {
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
    });
  };

  it('shows the event as a coloured badge, the title, the message and how long ago', async () => {
    const events: [string, string][] = [['grabbed', 'info'], ['moved', 'info'], ['imported', 'ok'], ['failed', 'danger'], ['search', 'warn'], ['added', 'muted'], ['removed', 'muted'], ['refreshed', 'muted'], ['whatever', 'muted']];
    await mount({ '/api/history': events.map(([event], i) => item(i + 1, { event, media_id: 7, media_title: 'Dune', message: 'Did ' + event })) });
    events.forEach(([event, tone], i) => {
      const b = row(i + 1).querySelector('.badge') as HTMLElement;
      expect(b.textContent).toBe(event);
      expect(b.className).toContain(tone);
    });
    const r = row(3);
    expect(r.querySelector('.list-row-title')!.textContent).toBe('Dune');
    expect(r.querySelector('.list-row-sub')!.textContent).toBe('Did imported');
    expect(r.querySelector('.list-row-note')!.textContent).toBe('5 min ago');
  });

  it('shows the message alone for an event without a title', async () => {
    await mount({ '/api/history': [item(1, { event: 'search', message: 'Searched all indexers' })] });
    expect(row(1).querySelector('.list-row-title')!.textContent).toBe('Searched all indexers');
    expect(row(1).querySelector('.list-row-sub')).toBeNull();
  });

  it('opens the title page for a row with a title', async () => {
    const net = await mount({ '/api/history': [item(1, { media_id: 7, media_title: 'Dune' })], '/api/media/7': { id: 7, title: 'Dune', episodes: [] }, '/api/play/progress/7': {} });
    await act(async () => (row(1) as HTMLElement).click());
    await settle();
    expect(host.querySelector('[data-screen="history"]')).toBeNull();
    expect(net.calls).toContain('/api/media/7');
  });

  it('says so when there is no activity', async () => {
    await mount({ '/api/history': [] });
    expect(host.textContent).toContain('No activity yet.');
  });

  describe('a list longer than the screen', () => {
    // jsdom has no layout: give the page, the menu bar and the rows boxes that follow the page's scrollTop, and a
    // scrollIntoViewIfNeeded that scrolls the page as little as needed (as the TV's Chromium does).
    const PAGE_TOP = 54;
    const PAGE_BOTTOM = 1080;
    const BAR_BOTTOM = 123; // the 69px menu bar below the screen's 54px top padding
    const ROW_H = 100;
    const ROW_STEP = 108;
    const LIST_TOP = 330;
    const proto = HTMLElement.prototype as HTMLElement & { scrollIntoViewIfNeeded?: (center?: boolean) => void };
    const realRect = proto.getBoundingClientRect;
    const rect = (top: number, bottom: number, left = 96, right = 1824) => ({ left, right, top, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON() {} }) as DOMRect;
    const page = () => host.querySelector('.title-page') as HTMLElement;
    const rowBox = (el: HTMLElement) => {
      const i = Number(el.getAttribute('data-row')) - 1;
      const top = LIST_TOP + i * ROW_STEP - page().scrollTop;
      return rect(top, top + ROW_H);
    };
    beforeEach(() => {
      proto.getBoundingClientRect = function (this: HTMLElement) {
        if (this.classList.contains('title-page')) return rect(PAGE_TOP, PAGE_BOTTOM, 0, 1920);
        if (this.classList.contains('topbar')) return rect(0, BAR_BOTTOM, 0, 1920);
        if (this.hasAttribute('data-row')) return rowBox(this);
        return rect(0, 0, 0, 0);
      };
      proto.scrollIntoViewIfNeeded = function (this: HTMLElement) {
        const r = this.getBoundingClientRect();
        const p = page();
        if (r.top < PAGE_TOP) p.scrollTop -= PAGE_TOP - r.top;
        else if (r.bottom > PAGE_BOTTOM) p.scrollTop += r.bottom - PAGE_BOTTOM;
      };
    });
    afterEach(() => {
      proto.getBoundingClientRect = realRect;
      delete proto.scrollIntoViewIfNeeded;
    });

    it('keeps the focused row fully visible, below the menu bar, going Down 20 times and back Up', async () => {
      await mount({ '/api/history': Array.from({ length: 30 }, (_, i) => item(i + 1, { media_id: 1, media_title: 'Title ' + (i + 1) })) });
      const focusedRow = () => host.querySelector('.list-row.focused, .list-row-open.focused') as HTMLElement;
      expect(focusedRow().getAttribute('data-row')).toBe('1');
      let scrolledAtSomePoint = false;
      for (let n = 1; n <= 20; n++) {
        await press(40);
        const el = focusedRow();
        expect(el.getAttribute('data-row')).toBe(String(n + 1));
        const r = el.getBoundingClientRect();
        expect(r.top).toBeGreaterThanOrEqual(BAR_BOTTOM);
        expect(r.bottom).toBeLessThanOrEqual(PAGE_BOTTOM);
        if (page().scrollTop > 0) scrolledAtSomePoint = true;
      }
      expect(scrolledAtSomePoint).toBe(true);
      for (let n = 20; n >= 1; n--) {
        await press(38);
        const el = focusedRow();
        expect(el.getAttribute('data-row')).toBe(String(n));
        const r = el.getBoundingClientRect();
        expect(r.top).toBeGreaterThanOrEqual(BAR_BOTTOM);
        expect(r.bottom).toBeLessThanOrEqual(PAGE_BOTTOM);
      }
      // Back on the first row the heading shows again.
      expect(page().scrollTop).toBe(0);
    });
  });
});
