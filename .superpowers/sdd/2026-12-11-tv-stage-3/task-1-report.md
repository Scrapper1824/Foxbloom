# Task 1 report: party socket ticket and QR route

Status: DONE_WITH_CONCERNS (see concerns).

Built (server/ only):
- server/src/party/tickets.ts: Map of 32-byte hex tickets bound to (userId, partyId), 60 s TTL, swept on each issue, capped at 1000; peekTicket (non-consuming) and redeemTicket (consumes; a wrong-party try burns it).
- POST /api/party/:id/socket-ticket (party/routes.ts): same visibility rule as GET /api/party/:id (partyForUser; 404 otherwise); guests and signed-out get 401 via the hook.
- security.ts: added both routes to USER_ALLOWED (not GUEST_ALLOWED); onRequest hook signs in a ticketed upgrade for the socket route only (routeOptions.url === '/api/party/:id/socket', ticket peeked for that party). Marked with authVia 'ticket' and a WeakSet.
- socket.ts preHandler: redeems the ticket (single use); a valid ticket owned by the signed-in user skips the cross-site check. If the request was ticket-signed but the ticket was used meanwhile (race), it returns 401. Otherwise behaviour is as before.
- server/src/qr.ts: POST /api/qr { text } -> { qr } via qrcode.toDataURL(text, {margin:1,width:360}); 400 on non-string/empty/>2000 chars; signed-in only. Encodes text only, never fetches. qrcode was already a dependency; no install.
- Tests: party/tickets.test.ts (4), 8 added to party/socket.test.ts, qr.test.ts (3).

Tests: full server suite 60 files, 539 tests pass; tsc --noEmit clean.

Commit: see the id in the reply.

Concerns:
- Test-first: tests were written before the implementation, but I did not run a separate red pass before implementing.
- A ticket signs in only the socket route (URL appears in query string, so it can show in access logs; it is single-use and 60 s, so low risk). It cannot be used for GET /api/party/:id or others (tested).
- The ticket does not bypass must_change_password or the admin/user allow-list; the issue route is in USER_ALLOWED so any signed-in user (incl. bearer TV tokens) can mint one for a party they can see.
- Ticket store is in memory (lost on restart; fine for 60 s tickets, single process).

## Fix round 1

1. QR limit now counts UTF-8 bytes (Buffer.byteLength) and toDataURL is wrapped in try/catch -> 400. Tests: 2000 "日" and 1000 emoji -> 400; 600 "日" -> 200.
2. Tickets: per-user cap of 20 (a user past it loses only their own oldest); when the store holds 1000 live tickets (expired swept first) issueTicket throws TicketStoreBusy and the route answers 429; nobody else's ticket is evicted. Tests in tickets.test.ts and socket.test.ts (socket tests now resetTickets in beforeEach).
3. socket.ts: the cross-site skip now requires the request to have been signed in by a ticket (ticketed set) as well as the redeemed ticket matching that user.
4. Tests added: guest on /api/qr -> 401; must-change-password user -> 403 on /api/qr and on socket-ticket.
5. Done (small): app.ts logger req serializer redacts the values of `ticket` and `st` query parameters in logged URLs. Not unit-tested (the log is silent in tests).

Server suite: 60 files, 545 tests pass; tsc clean.
