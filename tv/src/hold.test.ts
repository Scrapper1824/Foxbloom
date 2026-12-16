import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOkHold, HOLD_MS } from './hold';

describe('createOkHold', () => {
  let el: HTMLElement;
  let clicks: number;
  let holds: number;
  beforeEach(() => {
    vi.useFakeTimers();
    el = document.createElement('button');
    el.setAttribute('data-hold', '');
    clicks = 0;
    holds = 0;
    el.addEventListener('click', () => clicks++);
    el.addEventListener('FoxHold', () => holds++);
  });
  afterEach(() => vi.useRealTimers());

  it('leaves elements without a second action to the caller', () => {
    const h = createOkHold();
    expect(h.down(document.createElement('button'))).toBe(false);
    expect(h.down(null)).toBe(false);
  });

  it('a short press is a click, on release', () => {
    const h = createOkHold();
    expect(h.down(el)).toBe(true);
    expect(clicks).toBe(0);
    vi.advanceTimersByTime(HOLD_MS - 100);
    h.up();
    expect(clicks).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(holds).toBe(0);
  });

  it('holding fires the second action once, and the release does nothing more', () => {
    const h = createOkHold();
    h.down(el);
    vi.advanceTimersByTime(HOLD_MS);
    expect(holds).toBe(1);
    h.up();
    expect(clicks).toBe(0);
    expect(holds).toBe(1);
  });

  it("the held key's repeats are swallowed, before and after the hold fires", () => {
    const h = createOkHold();
    h.down(el);
    vi.advanceTimersByTime(400);
    expect(h.down(el)).toBe(true); // first repeat
    vi.advanceTimersByTime(100);
    expect(holds).toBe(1);
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(50);
      expect(h.down(document.createElement('button'))).toBe(true); // the menu's button has the focus now
    }
    h.up();
    expect(clicks).toBe(0);
  });

  it('a press long after a hold whose release went missing is a new press', () => {
    const h = createOkHold();
    h.down(el);
    vi.advanceTimersByTime(HOLD_MS);
    vi.advanceTimersByTime(5000);
    const other = document.createElement('button');
    expect(h.down(other)).toBe(false);
  });
});
