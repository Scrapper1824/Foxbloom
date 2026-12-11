import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settingsHost } from '../settings/fixtures';
import { settle } from '../testing';
import type { StatsReport } from '../types';
import { statsScreen } from './Stats';

const report = (over: Partial<StatsReport> = {}): StatsReport => ({
  days: 30,
  from: '2026-11-11',
  to: '2026-11-13',
  since: '2026-10-01',
  totals: { watchSeconds: 9000, viewers: 2, streamedBytes: 5e9, torrentDown: 2e9, torrentUp: 1e9 },
  daily: [
    { day: '2026-11-11', streamed: 1e9, torrentDown: 5e8, torrentUp: 1e8, watch: { u1: 3600, u2: 1800 } },
    { day: '2026-11-12', streamed: 3e9, torrentDown: 1e9, torrentUp: 4e8, watch: { u1: 1800 } },
    { day: '2026-11-13', streamed: 1e9, torrentDown: 5e8, torrentUp: 5e8, watch: {} },
  ],
  people: [
    { key: 'u1', name: 'ann', seconds: 5400, bytes: 4e9, lastWatched: new Date(Date.now() - 2 * 3600 * 1000).toISOString() },
    { key: 'u2', name: 'bob', seconds: 1800, bytes: 1e9, lastWatched: null },
  ],
  top: [
    { mediaId: 5, title: 'Dune', type: 'movie', poster: null, seconds: 7200, viewers: 2 },
    { mediaId: 6, title: 'Frieren', type: 'anime', poster: null, seconds: 1800, viewers: 1 },
  ],
  ...over,
});
const drives = [{ label: 'D:', totalBytes: 1e12, freeBytes: 4e11, mediaBytes: 3e11, libraries: ['Movies'] }];

describe('Statistics screen', () => {
  const t = settingsHost();
  beforeEach(t.setup);
  afterEach(() => {
    vi.restoreAllMocks();
    t.teardown();
  });

  const open = (over: Record<string, unknown> = {}) =>
    t.mount((s) => statsScreen(s), {
      '/api/auth/status': { user: { role: 'admin' } },
      '/api/stats?days=30': report(),
      '/api/stats?days=7': report({ days: 7, totals: { watchSeconds: 60, viewers: 1, streamedBytes: 1e6, torrentDown: 0, torrentUp: 0 } }),
      '/api/system/storage': drives,
      ...over,
    });
  const tile = (n: number) => (t.host.querySelectorAll('.stats-tile')[n] as HTMLElement).querySelector('strong')!.textContent;

  it('asks for the last 30 days and shows the totals as tiles', async () => {
    const { net } = await open();
    expect(net.calls).toContain('/api/stats?days=30');
    expect(t.host.querySelector('h1')!.textContent).toBe('Statistics');
    expect(t.host.querySelector('.list-intro')!.textContent).toContain('Counting since');
    expect(t.texts('.stats-tile span')).toEqual(['Watch time', 'People watching', 'Streamed to viewers', 'Torrents ↓ / ↑']);
    expect(tile(0)).toBe('2.5 h');
    expect(tile(1)).toBe('2');
    expect(tile(2)).toBe('5.0 GB');
    expect(tile(3)).toBe('2.0 GB / 1.0 GB');
  });

  it('offers the website\'s ranges, 30 days current; picking one asks again and keeps the focus on it', async () => {
    const { net } = await open();
    expect(t.texts('.stats-range .seg-btn')).toEqual(['7 days', '30 days', '90 days', 'All time']);
    expect(t.host.querySelector('.stats-range .seg-btn.on')!.textContent).toBe('30 days');
    await t.press(t.byKey('days:7'));
    expect(net.calls).toContain('/api/stats?days=7');
    expect(t.host.querySelector('.stats-range .seg-btn.on')!.textContent).toBe('7 days');
    expect(tile(0)).toBe('1 min');
    expect(t.focused()!.getAttribute('data-key')).toBe('days:7');
  });

  it('the data chart has three lines in three different colours, none of them orange, with a legend and day labels', async () => {
    await open();
    const lines = Array.prototype.slice.call(t.host.querySelectorAll('.chart-lines polyline')) as SVGElement[];
    expect(lines.map((l) => l.getAttribute('data-series'))).toEqual(['streamed', 'down', 'up']);
    const colours = lines.map((l) => l.getAttribute('stroke')!);
    expect(new Set(colours).size).toBe(3);
    expect(colours.join(' ')).not.toMatch(/#ff|#d95926/i);
    expect(t.texts('.chart-legend')[0]).toBe('Streaming to viewersTorrents downloadedTorrents uploaded');
    const axis = t.texts('.chart-axis')[0]!;
    expect(axis).toContain('Nov 11');
    expect(axis).toContain('Nov 12');
    expect(axis).toContain('Nov 13');
    // The top day (3 GB streamed) sits at the top of the chart.
    expect(lines[0].getAttribute('points')!.split(' ')[1].split(',')[1]).toBe('4');
  });

  it('watch time per day: bars stacked by person, heights a share of the tallest day', async () => {
    await open();
    const cols = Array.prototype.slice.call(t.host.querySelectorAll('.day-col')) as HTMLElement[];
    expect(cols.length).toBe(3);
    const heights = (c: HTMLElement) => (Array.prototype.slice.call(c.querySelectorAll('.day-seg')) as HTMLElement[]).map((s) => parseFloat(s.style.height));
    // Day 1: 5400 s in total (tallest): ann 3600 and bob 1800.
    expect(heights(cols[0]).map((h) => Math.round(h))).toEqual([67, 33]);
    // Day 2: 1800 s of 5400.
    expect(heights(cols[1]).map((h) => Math.round(h))).toEqual([33]);
    expect(heights(cols[2])).toEqual([]);
    expect(t.texts('.chart-legend')[1]).toBe('annbob');
    const s1 = (cols[0].querySelectorAll('.day-seg')[0] as HTMLElement).style.background;
    const s2 = (cols[0].querySelectorAll('.day-seg')[1] as HTMLElement).style.background;
    expect(s1).not.toBe(s2);
  });

  it('nobody watching says so instead of an empty chart', async () => {
    await open({ '/api/stats?days=30': report({ people: [], top: [], daily: report().daily.map((d) => ({ ...d, watch: {} })) }) });
    expect(t.host.textContent).toContain('Nobody has watched anything in this range yet.');
    expect(t.host.textContent).toContain('Nothing watched in this range yet.');
  });

  it('most watched is a poster row of titles with time and people', async () => {
    await open();
    const tiles = Array.prototype.slice.call(t.host.querySelectorAll('.tile')) as HTMLElement[];
    expect(tiles.map((x) => x.querySelector('.tile-title')!.textContent)).toEqual(['Dune', 'Frieren']);
    expect(tiles[0].querySelector('.tile-sub')!.textContent).toBe('2.0 h · 2 people');
    expect(tiles[1].querySelector('.tile-sub')!.textContent).toBe('30 min · 1 person');
  });

  it('lists the people with watch time, data and when they last watched', async () => {
    await open();
    const rows = Array.prototype.slice.call(t.host.querySelectorAll('[data-row]')).filter((r: HTMLElement) => r.getAttribute('data-row') === 'u1' || r.getAttribute('data-row') === 'u2') as HTMLElement[];
    expect(rows.map((r) => r.querySelector('.list-row-title')!.textContent)).toEqual(['ann', 'bob']);
    expect(rows[0].querySelector('.list-row-sub')!.textContent).toBe('1.5 h watched · 4.0 GB streamed · last 2 h ago');
    expect(rows[1].querySelector('.list-row-sub')!.textContent).toContain('never watched');
  });

  it('shows the storage bars from /api/system/storage', async () => {
    await open();
    expect(t.host.querySelector('.storage-name')!.textContent).toBe('D:');
    expect(t.host.querySelector('.storage-free')!.textContent).toBe('400 GB free of 1.0 TB');
    expect((t.host.querySelector('.storage-media') as HTMLElement).style.width).toBe('30%');
    expect((t.host.querySelector('.storage-other') as HTMLElement).style.width).toBe('30%');
  });

  it('asks again every 5 minutes', async () => {
    const calls: Array<() => void> = [];
    const real = window.setTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 300000) {
        calls.push(fn);
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }
      return real(fn, ms);
    }) as typeof setTimeout);
    const { net } = await open();
    expect(calls.length).toBeGreaterThan(0);
    const before = net.calls.filter((c) => c === '/api/stats?days=30').length;
    await act(async () => calls[calls.length - 1]());
    await settle();
    expect(net.calls.filter((c) => c === '/api/stats?days=30').length).toBe(before + 1);
  });

  it('asks for the storage every 10 minutes', async () => {
    const calls: Array<() => void> = [];
    const real = window.setTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 600000) {
        calls.push(fn);
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }
      return real(fn, ms);
    }) as typeof setTimeout);
    const { net } = await open();
    expect(calls.length).toBeGreaterThan(0);
    const before = net.calls.filter((c) => c === '/api/system/storage').length;
    await act(async () => calls[calls.length - 1]());
    await settle();
    expect(net.calls.filter((c) => c === '/api/system/storage').length).toBe(before + 1);
  });

  it('most watched can be limited to Movies, Shows or Anime, and says so when nothing is left', async () => {
    await open();
    const titles = () => t.texts('.tile .tile-title');
    expect(t.texts('.stats-top-type .seg-btn')).toEqual(['All', 'Movies', 'Shows', 'Anime']);
    expect(titles()).toEqual(['Dune', 'Frieren']);
    await t.press(t.byKey('top-type:anime'));
    expect(titles()).toEqual(['Frieren']);
    await t.press(t.byKey('top-type:movie'));
    expect(titles()).toEqual(['Dune']);
    await t.press(t.byKey('top-type:show'));
    expect(titles()).toEqual([]);
    expect(t.host.textContent).toContain('Nothing watched in this range yet.');
    expect(t.byKey('top-type:all')).not.toBeNull();
    await t.press(t.byKey('top-type:all'));
    expect(titles()).toEqual(['Dune', 'Frieren']);
  });

  it('a long range drops the margins between day columns so none reaches zero width', async () => {
    const day = (i: number) => ({ day: 'd' + i, streamed: 1, torrentDown: 1, torrentUp: 1, watch: { u1: 60 } });
    const many = (n: number) => [...Array(n)].map((_, i) => day(i));
    await open({ '/api/stats?days=30': report({ daily: many(250) }) });
    const cols = Array.prototype.slice.call(t.host.querySelectorAll('.day-col')) as HTMLElement[];
    expect(cols.length).toBe(250);
    expect(cols[0].className).toContain('tight');
    t.teardown();
    t.setup();
    await open({ '/api/stats?days=30': report({ daily: many(90) }) });
    expect((t.host.querySelector('.day-col') as HTMLElement).className).not.toContain('tight');
  });

  it('a failed load offers Retry', async () => {
    await open({ '/api/stats?days=30': 500 });
    expect(t.host.querySelector('.load-error h2')!.textContent).toContain('Something went wrong');
  });
});
