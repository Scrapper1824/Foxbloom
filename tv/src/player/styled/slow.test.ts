import { describe, expect, it } from 'vitest';
import { createSlowCheck } from './slow';

/** Feeds one event every `step` ms from `from` to `to` inclusive. */
function feed(fn: (t: number) => void, from: number, to: number, step = 100) {
  for (let t = from; t <= to; t += step) fn(t);
}

describe('createSlowCheck', () => {
  it('trips on renders averaging over 250 ms across 5 s', () => {
    const s = createSlowCheck();
    s.grace(0);
    feed((t) => s.rendered(t, 300), 3000, 8000);
    expect(s.tooSlow()).toBe(true);
  });
  it('does not trip before a full 5 s has been counted', () => {
    const s = createSlowCheck();
    s.grace(0);
    feed((t) => s.rendered(t, 300), 3000, 7000);
    expect(s.tooSlow()).toBe(false);
  });
  it('stays quiet for fast renders', () => {
    const s = createSlowCheck();
    s.grace(0);
    feed((t) => s.rendered(t, 100), 3000, 20000);
    expect(s.tooSlow()).toBe(false);
  });
  it('allows exactly 1/3 skipped but not more', () => {
    // Three events per second at the same instant, so every 5 s window holds whole groups.
    const ok = createSlowCheck();
    ok.grace(0);
    for (let t = 3000; t <= 9000; t += 1000) { ok.rendered(t, 10); ok.rendered(t, 10); ok.skipped(t); }
    expect(ok.tooSlow()).toBe(false);
    const bad = createSlowCheck();
    bad.grace(0);
    for (let t = 3000; t <= 9000; t += 1000) { bad.rendered(t, 10); bad.rendered(t, 10); bad.skipped(t); bad.skipped(t); }
    expect(bad.tooSlow()).toBe(true);
  });
  it('ignores slow renders during grace', () => {
    const s = createSlowCheck();
    s.grace(0);
    feed((t) => s.rendered(t, 900), 0, 2900);
    expect(s.tooSlow()).toBe(false);
  });
  it('ignores events while counting is off, and restarts the window after', () => {
    const s = createSlowCheck();
    s.counting(false);
    feed((t) => s.rendered(t, 900), 0, 20000);
    expect(s.tooSlow()).toBe(false);
    s.counting(true);
    feed((t) => s.rendered(t, 900), 20000, 24000);
    expect(s.tooSlow()).toBe(false);
    feed((t) => s.rendered(t, 900), 24100, 25000);
    expect(s.tooSlow()).toBe(true);
  });
  it('latches', () => {
    const s = createSlowCheck();
    s.grace(0);
    feed((t) => s.rendered(t, 300), 3000, 8000);
    feed((t) => s.rendered(t, 1), 8100, 30000);
    expect(s.tooSlow()).toBe(true);
  });
});
