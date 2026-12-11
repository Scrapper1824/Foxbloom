import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { issueTicket, MAX_TICKETS, MAX_TICKETS_PER_USER, peekTicket, redeemTicket, resetTickets, ticketCount, TICKET_TTL_MS, TicketStoreBusy } from './tickets.js';

const issueTicketCount = ticketCount;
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

  it('one user minting in a loop only loses their own oldest tickets', () => {
    const other = issueTicket(2, 'p1');
    const mine = Array.from({ length: MAX_TICKETS_PER_USER + 5 }, () => issueTicket(1, 'p1'));
    expect(peekTicket(mine[0], 'p1')).toBeNull();
    expect(peekTicket(mine[4], 'p1')).toBeNull();
    expect(peekTicket(mine[5], 'p1')).toBe(1);
    expect(peekTicket(other, 'p1')).toBe(2);
  });

  it('when the store is full of live tickets, a new one is refused and nobody else loses theirs', () => {
    const first = issueTicket(1, 'p1');
    for (let u = 2; issueTicketCount() < MAX_TICKETS; u++) issueTicket(u, 'p1');
    expect(() => issueTicket(99_999, 'p1')).toThrow(TicketStoreBusy);
    expect(peekTicket(first, 'p1')).toBe(1);
    vi.setSystemTime(1_000_000 + 61_000); // expired ones make room
    expect(issueTicket(99_999, 'p1')).toMatch(/^[0-9a-f]{64}$/);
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
