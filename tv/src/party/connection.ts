// The watch-party connection: the party's details (REST), then its sync socket (state pushes, clock pings, commands).
// The same protocol, ping timing, backoff and close codes as web/src/party/useParty.ts. The TV's socket cannot send a header or
// a cookie, so every (re)connect first asks for a one-time ticket and puts it in the address.
import { ApiError, SignedOutError } from '../api';
import type { Session } from '../session';
import type { PartyInfo, PartyMember, PartyPlayState, PartyTitle } from '../types';
import { backoffMs, closeOutcome, parseServerMessage, pingDelayMs, type ClientCommand } from './protocol';
import { Clock } from './sync';

export type PartyStatus = 'connecting' | 'live' | 'reconnecting' | 'ended' | 'replaced' | 'error';

/** What the party looks like right now; a new object for every change. */
export interface PartyConnection {
  status: PartyStatus;
  /** Why, when status is 'error'. */
  error: string | null;
  /** From GET /api/party/:id (loaded once). */
  party: PartyInfo | null;
  /** The latest state pushed over the socket; null until the first push. */
  state: PartyPlayState | null;
  title: PartyTitle | null;
  members: PartyMember[];
  waitingFor: string[];
  clock: Clock;
  /** The clock has at least one server time sample. */
  synced: boolean;
  /** Goes up by one on every socket (re)connect. */
  connection: number;
}

export interface PartyLink {
  /** Sends a command if the socket is open; false when it couldn't be sent. */
  send(cmd: ClientCommand): boolean;
  close(): void;
}

/** A socket must stay open this long (ms) before the reconnect backoff starts over. */
const STABLE_MS = 5000;
const OPEN = 1;
const CONNECTING = 0;

/** `WebSocketImpl` is for tests. */
export function connectParty(session: Session, partyId: string, on: (c: PartyConnection) => void, WebSocketImpl: typeof WebSocket = WebSocket): PartyLink {
  const id = encodeURIComponent(partyId);
  const clock = new Clock();
  const snap: PartyConnection = { status: 'connecting', error: null, party: null, state: null, title: null, members: [], waitingFor: [], clock: clock, synced: false, connection: 0 };
  let live = false; // a state has been pushed (before that title and members come from the REST answer)
  let stopped = false;
  let ws: WebSocket | null = null;
  let attempt = 0;
  let openedAt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let pingTimer: ReturnType<typeof setTimeout> | undefined;
  let stableTimer: ReturnType<typeof setTimeout> | undefined;

  const emit = () => {
    if (stopped) return;
    on({
      status: snap.status,
      error: snap.error,
      party: snap.party,
      state: snap.state,
      title: snap.state || live ? snap.title : snap.party ? snap.party.title : null,
      members: live ? snap.members : snap.party ? snap.party.members : [],
      waitingFor: snap.waitingFor,
      clock: clock,
      synced: snap.synced,
      connection: snap.connection,
    });
  };
  const set = (status: PartyStatus, error: string | null = null) => {
    snap.status = status;
    snap.error = error;
    emit();
  };

  const stop = () => {
    stopped = true;
    clearTimeout(retryTimer);
    clearTimeout(pingTimer);
    clearTimeout(stableTimer);
    const s = ws;
    ws = null;
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null;
      if (s.readyState === CONNECTING || s.readyState === OPEN) s.close(1000);
    }
  };
  /** No more reconnecting: the party is over for this screen. */
  const finish = (status: PartyStatus, message: string | null = null) => {
    if (stopped) return;
    const s = ws;
    ws = null;
    clearTimeout(retryTimer);
    clearTimeout(pingTimer);
    clearTimeout(stableTimer);
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null;
      if (s.readyState === CONNECTING || s.readyState === OPEN) s.close(1000);
    }
    set(status, message);
    stopped = true;
  };

  /** 'ok', 'gone' (ended, or no longer ours to see) or 'failed' (couldn't ask: network, server error). */
  const load = (): Promise<{ r: 'ok' | 'gone' | 'failed'; message?: string }> =>
    session.get<PartyInfo>('/api/party/' + id).then(
      (p) => {
        if (stopped) return { r: 'failed' as const };
        snap.party = p;
        return { r: p.ended ? ('gone' as const) : ('ok' as const) };
      },
      (e) => {
        if (e instanceof SignedOutError || (e instanceof ApiError && (e.status === 404 || e.status === 401))) return { r: 'gone' as const };
        return { r: 'failed' as const, message: e && e.message ? e.message : 'Couldn’t reach the server.' };
      },
    );

  const ping = () => {
    if (!ws || ws.readyState !== OPEN) return;
    ws.send(JSON.stringify({ t: 'ping', c: Date.now() }));
    pingTimer = setTimeout(ping, pingDelayMs(Date.now() - openedAt));
  };

  /** After a drop (or a failed attempt): wait the backoff, then try again, first checking the party still exists if the socket never got in. */
  const retry = (opened: boolean) => {
    if (stopped) return;
    set('reconnecting');
    retryTimer = setTimeout(() => {
      if (stopped) return;
      if (opened) return connect();
      load().then((res) => {
        if (stopped) return;
        if (res.r === 'gone') return finish('ended');
        connect();
      });
    }, backoffMs(attempt++));
  };

  const connect = () => {
    if (stopped) return;
    session.send<{ ticket: string }>('POST', '/api/party/' + id + '/socket-ticket').then(
      (t) => {
        if (stopped) return;
        let url: string;
        try {
          url = session.streamUrl('/api/party/' + id + '/socket', undefined).replace(/^http/, 'ws') + '?ticket=' + encodeURIComponent(t.ticket);
        } catch (_e) {
          return retry(false);
        }
        let sock: WebSocket;
        try {
          sock = new WebSocketImpl(url);
        } catch (_e) {
          return retry(false);
        }
        ws = sock;
        let opened = false;
        sock.onopen = () => {
          if (stopped || ws !== sock) return;
          opened = true;
          // Only a socket that stays open for a while earns a fresh backoff: one that is accepted and closed again at once
          // (a proxy, a full server) would otherwise be retried every half second forever.
          clearTimeout(stableTimer);
          stableTimer = setTimeout(() => {
            attempt = 0;
          }, STABLE_MS);
          openedAt = Date.now();
          snap.connection++;
          set('live');
          ping();
        };
        sock.onmessage = (e) => {
          if (stopped || ws !== sock) return;
          const m = parseServerMessage(e.data);
          if (!m) return;
          if (m.t === 'pong') {
            clock.sample(m.c, m.s, Date.now());
            snap.synced = true;
            if (sock.readyState === OPEN) sock.send(JSON.stringify({ t: 'rtt', ms: Math.round(clock.rtt()) }));
            emit();
          } else if (m.t === 'state') {
            live = true;
            snap.state = m.state;
            snap.title = m.title;
            snap.members = m.members;
            snap.waitingFor = m.waitingFor;
            emit();
          } else if (m.t === 'ended') finish('ended');
          else if (m.t === 'replaced') finish('replaced');
        };
        sock.onclose = (e) => {
          if (stopped || ws !== sock) return;
          clearTimeout(pingTimer);
          clearTimeout(stableTimer);
          ws = null;
          const outcome = closeOutcome(e.code, e.reason);
          if (outcome === 'ended') return finish('ended');
          if (outcome === 'replaced') return finish('replaced');
          if (outcome === 'left') return finish('error', 'You left the watch party.');
          retry(opened);
        };
      },
      (e) => {
        if (stopped) return;
        if (e instanceof ApiError && e.status === 404) return finish('ended');
        retry(false); // busy (429), no answer: try again
      },
    );
  };

  load().then((res) => {
    if (stopped) return;
    if (res.r === 'gone') return finish('ended');
    if (res.r === 'failed') return finish('error', res.message || 'Couldn’t reach the server.');
    emit();
    connect();
  });

  return {
    send(cmd) {
      const s = ws;
      if (!s || s.readyState !== OPEN) return false;
      s.send(JSON.stringify(cmd));
      return true;
    },
    close: stop,
  };
}
