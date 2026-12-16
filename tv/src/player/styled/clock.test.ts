import { describe, expect, it } from 'vitest';
import { createSubClock } from './clock';

function make(values: number[]) {
  let calls = 0;
  const clock = createSubClock(() => values[Math.min(calls++, values.length - 1)]);
  return { clock, calls: () => calls };
}

describe('createSubClock', () => {
  it('extrapolates between reads while running and re-reads after 250 ms', () => {
    const { clock, calls } = make([10, 20]);
    clock.setRunning(true, 0);
    expect(clock.now(0)).toBe(10);
    expect(clock.now(100)).toBeCloseTo(10.1, 5);
    expect(calls()).toBe(1);
    expect(clock.now(300)).toBe(20);
    expect(calls()).toBe(2);
  });
  it('does not run ahead once stopped', () => {
    const { clock } = make([10, 99]);
    clock.setRunning(true, 0);
    clock.now(0);
    clock.setRunning(false, 400);
    expect(clock.now(900)).toBeCloseTo(10.4, 5);
  });
  it('resumes from the banked position', () => {
    const { clock } = make([10, 99]);
    clock.setRunning(true, 0);
    clock.now(0);
    clock.setRunning(false, 400);
    clock.setRunning(true, 1000);
    expect(clock.now(1100)).toBeCloseTo(10.5, 5);
  });
  it('resync reads immediately, even while paused', () => {
    const { clock, calls } = make([10, 50]);
    clock.setRunning(false, 0);
    expect(clock.now(0)).toBe(10);
    clock.resync(1000);
    expect(calls()).toBe(2);
    expect(clock.now(1100)).toBe(50);
    expect(calls()).toBe(2);
  });
});
