import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedOutError } from './api';
import { startNotifications } from './notifications';
import type { Session } from './session';

/** A session whose GET /api/notifications is answered by the test (the promise it returns). */
function fakeSession(answer: () => Promise<unknown>) {
  const calls: string[] = [];
  const session = { get: (path: string) => (calls.push(path), answer()) } as unknown as Session;
  return { session, calls };
}

describe('the notifications poller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not ask again while the last ask has not been answered', async () => {
    let release: (v: unknown) => void = () => {};
    const { session, calls } = fakeSession(() => new Promise((r) => (release = r)));
    const p = startNotifications(session, 30000);
    expect(calls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(90000);
    expect(calls.length).toBe(1); // three turns went by with the answer still out
    release({ unread: 0, items: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(p.list()).toEqual([]);
    await vi.advanceTimersByTimeAsync(30000);
    expect(calls.length).toBe(2);
    p.stop();
  });

  it('stops asking once the server says the person is signed out', async () => {
    const { session, calls } = fakeSession(() => Promise.reject(new SignedOutError()));
    const p = startNotifications(session, 30000);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(120000);
    expect(calls.length).toBe(1);
    await p.refresh();
    expect(calls.length).toBe(1);
    p.stop();
  });

  it('keeps asking after an ordinary failure', async () => {
    const { session, calls } = fakeSession(() => Promise.reject(new Error('offline')));
    const p = startNotifications(session, 30000);
    await vi.advanceTimersByTimeAsync(65000);
    expect(calls.length).toBe(3);
    p.stop();
  });
});
