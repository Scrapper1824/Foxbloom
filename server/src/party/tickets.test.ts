import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { issueTicket, peekTicket, redeemTicket, resetTickets, TICKET_TTL_MS } from './tickets.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  resetTickets();
});
afterEach(() => vi.useRealTimers());

describe('party socket tickets', () => {
  it('is 32 random bytes of hex, different each time', () => {
    const a = issueTicket(1, 'p1');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(issueTicket(1, 'p1')).not.toBe(a);
  });

  it('redeems once, for its own user and party only', () => {
    const t = issueTicket(7, 'p1');
    expect(redeemTicket(t, 'p2')).toBeNull(); // wrong party
    expect(redeemTicket(t, 'p1')).toBeNull(); // a wrong try burns it
    const u = issueTicket(7, 'p1');
    expect(redeemTicket(u, 'p1')).toBe(7);
    expect(redeemTicket(u, 'p1')).toBeNull(); // second use
  });

  it('lasts 60 seconds', () => {
    const t = issueTicket(7, 'p1');
    vi.setSystemTime(1_000_000 + TICKET_TTL_MS - 1);
    expect(peekTicket(t, 'p1')).toBe(7);
    vi.setSystemTime(1_000_000 + 61_000);
    expect(peekTicket(t, 'p1')).toBeNull();
    expect(redeemTicket(t, 'p1')).toBeNull();
  });

  it('peeking does not use it up, and junk is refused', () => {
    const t = issueTicket(7, 'p1');
    expect(peekTicket(t, 'p1')).toBe(7);
    expect(peekTicket(t, 'p1')).toBe(7);
    expect(peekTicket(t, 'p2')).toBe(null);
    expect(peekTicket('nope', 'p1')).toBeNull();
    expect(redeemTicket(undefined, 'p1')).toBeNull();
    expect(redeemTicket(['a'], 'p1')).toBeNull();
  });
});
