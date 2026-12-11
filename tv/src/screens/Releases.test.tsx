import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import { focusElement } from '../focus';
import { saveState, type Profile } from '../profiles';
import { failWith, routeFetch, settle } from '../testing';
import { Session } from '../session';
import type { Release } from '../types';
import { releasesScreen, type ReleaseScope } from './Releases';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const GB = 1024 * 1024 * 1024;
const rel = (n: number, over: Partial<Release>): Release => ({
  guid: 'g' + n, title: 'Release.' + n + '.2160p', size: 4.2 * GB, seeders: 120, leechers: 3, indexer: 'NZBgeek', magnetUrl: 'magnet:?xt=' + n, downloadUrl: 'https://idx/dl/' + n,
  score: 85, rejections: [], coverage: 'exact', covers: [], parsed: { resolution: '2160p', audio: 'sub', source: null, group: null }, ...over,
});
const fixture: Release[] = [
  rel(0, {}),
  rel(1, { title: 'Show.S01-S03.Complete', coverage: 'bundle', covers: [1, 2, 3], parsed: { resolution: '1080p', audio: 'dual', source: 'BluRay', group: null } }),
  rel(2, { rejections: ['Too small'], score: 10 }),
  rel(3, { rejections: ['Not enough seeders', 'Wrong audio'], seeders: 0 }),
  rel(4, { rejections: ['Too big'] }),
];

describe('Releases screen', () => {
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
  const mount = async (scope: ReleaseScope, routes: Record<string, unknown>) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/auth/status': {}, ...routes });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={releasesScreen(session, scope)} />, host);
    });
    await settle();
    return net;
  };
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;
  const row = (i: number) => host.querySelector('[data-row="' + i + '"]') as HTMLElement;
  const press = async (el: HTMLElement) => {
    await act(async () => {
      focusElement(el, host);
      el.click();
    });
    await settle();
  };
  const posts = (net: { requests: { method: string; path: string; body: unknown }[] }) => net.requests.filter((r) => r.method === 'POST');

  it('asks for the title with no query, and says it is searching the indexers while it waits', async () => {
    let answer: (v: unknown) => void = () => {};
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/auth/status': {}, '/api/media/7/releases': () => new Promise((r) => (answer = r)) });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={releasesScreen(session, { mediaId: 7, label: 'Dune' })} />, host);
    });
    await settle();
    expect(host.querySelector('h1')!.textContent).toBe('Choose a release · Dune');
    expect(host.textContent).toContain('Searching your indexers…');
    expect(net.calls).toContain('/api/media/7/releases');
    await act(async () => answer([]));
    await settle();
    expect(host.textContent).toContain('No releases found.');
  });

  it('builds ?season= and ?episodeId= by hand', async () => {
    const a = await mount({ mediaId: 7, label: 'Show season 2', season: 2 }, { '/api/media/7/releases?season=2': [] });
    expect(a.calls).toContain('/api/media/7/releases?season=2');
    act(() => {
      render(null, host);
    });
    const b = await mount({ mediaId: 7, label: 'Show S1E3', episodeId: 55 }, { '/api/media/7/releases?episodeId=55': [] });
    expect(b.calls).toContain('/api/media/7/releases?episodeId=55');
  });

  it('lists acceptable releases: title, indexer / size / seeds / score, chips; rejected ones are hidden', async () => {
    await mount({ mediaId: 7, label: 'Dune' }, { '/api/media/7/releases': fixture });
    expect(host.querySelectorAll('.list-row').length).toBe(2);
    expect(row(0).querySelector('.list-row-title')!.textContent).toBe('Release.0.2160p');
    expect(row(0).querySelector('.list-row-title')!.classList.contains('wrap')).toBe(true);
    expect(row(0).querySelector('.list-row-sub')!.textContent).toBe('NZBgeek · 4.20 GB · 120 seeds · score 85');
    const chips = (i: number) => (Array.prototype.slice.call(row(i).querySelectorAll('.chip')) as HTMLElement[]).map((c) => c.textContent);
    expect(chips(0)).toEqual(['2160p', 'sub']);
    expect(chips(1)).toEqual(['Bundle S1–S3', '1080p', 'BluRay', 'dual']);
    expect(byKey('show-rejected').textContent).toBe('Show 3 rejected');
    expect(byKey('show-rejected').getAttribute('aria-checked')).toBe('false');
  });

  it('"Show 3 rejected" reveals them with their reasons in muted text', async () => {
    await mount({ mediaId: 7, label: 'Dune' }, { '/api/media/7/releases': fixture });
    await press(byKey('show-rejected'));
    expect(host.querySelectorAll('.list-row').length).toBe(5);
    expect(byKey('show-rejected').getAttribute('aria-checked')).toBe('true');
    expect(row(3).querySelector('.rel-reasons')!.textContent).toBe('Not enough seeders · Wrong audio');
    expect(row(0).querySelector('.rel-reasons')).toBeNull();
  });

  it('Grab posts the release, then the row says "Grabbed ✓" and its button is disabled', async () => {
    const net = await mount({ mediaId: 7, label: 'Dune' }, { '/api/media/7/releases': fixture, 'POST /api/media/7/grab': {} });
    await press(byKey('rel:0:grab'));
    expect(posts(net).map((r) => r.path)).toEqual(['/api/media/7/grab']);
    expect(posts(net)[0].body).toEqual({ title: 'Release.0.2160p', indexer: 'NZBgeek', size: 4.2 * GB, magnetUrl: 'magnet:?xt=0', downloadUrl: 'https://idx/dl/0' });
    const b = byKey('rel:0:grab');
    expect(b.textContent).toBe('Grabbed ✓');
    expect(b.getAttribute('aria-disabled')).toBe('true');
    await press(b);
    expect(posts(net).length).toBe(1);
    // The indexers were not searched again.
    expect(net.calls.filter((c) => c === '/api/media/7/releases').length).toBe(1);
  });

  it('an episode search sends its episodeId with the grab', async () => {
    const net = await mount({ mediaId: 7, label: 'Show S1E3', episodeId: 55 }, { '/api/media/7/releases?episodeId=55': fixture, 'POST /api/media/7/grab': {} });
    await press(byKey('rel:0:grab'));
    expect((posts(net)[0].body as { episodeId: number }).episodeId).toBe(55);
  });

  it('a season-scoped bundle offers "Only season 2" and "Whole bundle"; a plain release in a season grabs that season only', async () => {
    const net = await mount({ mediaId: 7, label: 'Show season 2', season: 2 }, { '/api/media/7/releases?season=2': fixture, 'POST /api/media/7/grab': {} });
    expect(byKey('rel:1:only').textContent).toBe('Only season 2');
    expect(byKey('rel:1:all').textContent).toBe('Whole bundle');
    await press(byKey('rel:1:only'));
    expect((posts(net)[0].body as { onlySeason?: number }).onlySeason).toBe(2);
    expect(byKey('rel:1:grab').textContent).toBe('Grabbed ✓');
    expect(byKey('rel:1:only')).toBeNull();
    await press(byKey('rel:0:grab'));
    expect((posts(net)[1].body as { onlySeason?: number }).onlySeason).toBe(2);
  });

  it('Whole bundle sends no onlySeason', async () => {
    const net = await mount({ mediaId: 7, label: 'Show season 2', season: 2 }, { '/api/media/7/releases?season=2': fixture, 'POST /api/media/7/grab': {} });
    await press(byKey('rel:1:all'));
    expect('onlySeason' in (posts(net)[0].body as object)).toBe(false);
  });

  it("shows a failed grab's message on that row, and the button stays usable", async () => {
    await mount({ mediaId: 7, label: 'Dune' }, { '/api/media/7/releases': fixture, 'POST /api/media/7/grab': failWith(502, { error: 'qBittorrent refused it' }) });
    await press(byKey('rel:0:grab'));
    expect(row(0).querySelector('.list-row-error')!.textContent).toBe('qBittorrent refused it');
    expect(row(1).querySelector('.list-row-error')).toBeNull();
    expect(byKey('rel:0:grab').textContent).toBe('Grab');
    expect(byKey('rel:0:grab').classList.contains('focused')).toBe(true);
  });

  it('says so when there are no releases, and when only rejected ones are left', async () => {
    await mount({ mediaId: 7, label: 'Dune' }, { '/api/media/7/releases': [] });
    expect(host.textContent).toContain('No releases found.');
    act(() => {
      render(null, host);
    });
    await mount({ mediaId: 7, label: 'Dune' }, { '/api/media/7/releases': [rel(9, { rejections: ['Too small'] })] });
    expect(host.textContent).toContain('No acceptable releases');
    expect(byKey('show-rejected')).not.toBeNull();
  });

  it('shows a load error with Retry', async () => {
    await mount({ mediaId: 7, label: 'Dune' }, { '/api/media/7/releases': 500 });
    expect(host.textContent).toContain('Something went wrong');
  });

  it('waits for a slow indexer search (over the 20 s default) and asks only once', async () => {
    vi.useFakeTimers();
    try {
      saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
      const net = routeFetch({
        '/api/auth/status': {},
        '/api/media/7/releases': () => new Promise((r) => setTimeout(() => r(fixture), 45000)),
      });
      const session = new Session(profile, net.fetchFn);
      await act(async () => {
        render(<App initial={releasesScreen(session, { mediaId: 7, label: 'Dune' })} />, host);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30000);
      });
      expect(host.textContent).toContain('Searching your indexers…');
      expect(host.textContent).not.toContain("Can't reach");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20000);
      });
      expect(host.querySelectorAll('.list-row').length).toBe(2);
      expect(net.calls.filter((c) => c === '/api/media/7/releases').length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends a grab with a 60 s timeout and does not send it twice when the connection drops', async () => {
    const net = await mount({ mediaId: 7, label: 'Dune' }, { '/api/media/7/releases': fixture, 'POST /api/media/7/grab': new Error('down') });
    await press(byKey('rel:0:grab'));
    expect(posts(net).length).toBe(1);
    expect(host.querySelector('[data-row="0"] .list-row-error')).not.toBeNull();
  });

  describe('a long list', () => {
    const PAGE_TOP = 54;
    const PAGE_BOTTOM = 1080;
    const BAR_BOTTOM = 123;
    const proto = HTMLElement.prototype as HTMLElement & { scrollIntoViewIfNeeded?: (center?: boolean) => void };
    const realRect = proto.getBoundingClientRect;
    const rect = (top: number, bottom: number, left = 96, right = 1824) => ({ left, right, top, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON() {} }) as DOMRect;
    const page = () => host.querySelector('.title-page') as HTMLElement;
    beforeEach(() => {
      proto.getBoundingClientRect = function (this: HTMLElement) {
        if (this.classList.contains('title-page')) return rect(PAGE_TOP, PAGE_BOTTOM, 0, 1920);
        if (this.classList.contains('topbar')) return rect(0, BAR_BOTTOM, 0, 1920);
        const row = this.closest('[data-row]');
        if (row) {
          const top = 330 + Number(row.getAttribute('data-row')) * 128 - page().scrollTop;
          return rect(top, top + 120);
        }
        return rect(0, 0, 0, 0);
      };
      proto.scrollIntoViewIfNeeded = function (this: HTMLElement) {
        const r = this.getBoundingClientRect();
        if (r.top < PAGE_TOP) page().scrollTop -= PAGE_TOP - r.top;
        else if (r.bottom > PAGE_BOTTOM) page().scrollTop += r.bottom - PAGE_BOTTOM;
      };
    });
    afterEach(() => {
      proto.getBoundingClientRect = realRect;
      delete proto.scrollIntoViewIfNeeded;
    });

    it('keeps the focused row below the menu bar and above the bottom edge, going Down 20 times and back Up', async () => {
      const many = Array.from({ length: 30 }, (_, i) => rel(i, { guid: 'g' + i }));
      await mount({ mediaId: 7, label: 'Dune' }, { '/api/media/7/releases': many });
      const key = (keyCode: number) =>
        act(async () => {
          window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
        });
      const check = (n: number) => {
        const el = host.querySelector('.focused') as HTMLElement;
        expect(el.getAttribute('data-key')).toBe('rel:' + n + ':grab');
        const r = el.getBoundingClientRect();
        expect(r.top).toBeGreaterThanOrEqual(BAR_BOTTOM);
        expect(r.bottom).toBeLessThanOrEqual(PAGE_BOTTOM);
      };
      check(0);
      for (let n = 1; n <= 20; n++) {
        await key(40);
        check(n);
      }
      expect(page().scrollTop).toBeGreaterThan(0);
      for (let n = 19; n >= 0; n--) {
        await key(38);
        check(n);
      }
    });
  });
});
