// One-time tickets that let the TV app open a party socket: it has a bearer token, but a websocket can't send headers.
import crypto from 'node:crypto';

export const TICKET_TTL_MS = 60_000;
/** Far more than a household needs; stops a signed-in client from filling memory. */
const MAX_TICKETS = 1000;

interface Ticket {
  userId: number;
  partyId: string;
  expires: number;
}
const tickets = new Map<string, Ticket>();

export function resetTickets() {
  tickets.clear();
}

function sweep(now: number) {
  for (const [k, t] of tickets) if (t.expires <= now) tickets.delete(k);
}

/** A fresh ticket for this user and party. */
export function issueTicket(userId: number, partyId: string): string {
  const now = Date.now();
  sweep(now);
  if (tickets.size >= MAX_TICKETS) tickets.delete(tickets.keys().next().value as string); // oldest first
  const ticket = crypto.randomBytes(32).toString('hex');
  tickets.set(ticket, { userId, partyId, expires: now + TICKET_TTL_MS });
  return ticket;
}

function lookup(ticket: unknown, partyId: string): { key: string; t: Ticket } | null {
  if (typeof ticket !== 'string') return null;
  const t = tickets.get(ticket);
  if (!t || t.expires <= Date.now() || t.partyId !== partyId) return null;
  return { key: ticket, t };
}

/** Whose ticket this is, without using it up (null when unknown, expired or for another party). */
export function peekTicket(ticket: unknown, partyId: string): number | null {
  return lookup(ticket, partyId)?.t.userId ?? null;
}

/** Uses the ticket up and returns its user, or null. A ticket tried for the wrong party is burned too. */
export function redeemTicket(ticket: unknown, partyId: string): number | null {
  if (typeof ticket !== 'string') return null;
  const found = lookup(ticket, partyId);
  tickets.delete(ticket);
  return found?.t.userId ?? null;
}
