import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveState, type Profile } from '../profiles';
import { Session } from '../session';
import { failWith, routeFetch } from '../testing';
import { backoffMs } from './protocol';
import { connectParty, type PartyConnection } from './connection';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  static CONNECTING = 0;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closedWith: number | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(s: string) {
    this.sent.push(s);
  }
  close(code?: number) {
    this.closedWith = code === undefined ? 1000 : code;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    if (this.onopen) this.onopen();
  }
  say(m: unknown) {
    if (this.onmessage) this.onmessage({ data: typeof m === 'string' ? m : JSON.stringify(m) });
  }
  drop(code: number, reason = '') {
    this.readyState = 3;
    if (this.onclose) this.onclose({ code, reason });
  }
}

const partyInfo = { id: 'p1', title: { kind: 'movie', id: 5 }, mediaId: 5, titleLabel: 'The Movie', subtitle: null, poster: null, hostUserId: 1, isHost: true, guestInviteAllowed: true, members: [{ key: 'u:1', name: 'ann', connected: true, buffering: false }], state: { playing: false, position: 0, at: 0, version: 0 }, ended: false };
const state = { t: 'state', state: { playing: true, position: 10, at: 5000, version: 2 }, title: { kind: 'movie', id: 5 }, members: [{ key: 'u:1', name: 'ann', connected: true, buffering: false }, { key: 'u:2', name: 'bob', connected: true, buffering: true }], waitingFor: ['bob'] };

describe('connectParty', () => {
  let seen: PartyConnection[];
  let n: number;
  const flush = async () => {
    for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(0);
  };
  const start = (routes: Record<string, unknown> = {}) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    n = 0;
    const net = routeFetch({
      '/api/party/p1': partyInfo,
      'POST /api/party/p1/socket-ticket': () => Promise.resolve({ ticket: 'tick' + ++n }),
      ...routes,
    });
    seen = [];
    const conn = connectParty(new Session(profile, net.fetchFn), 'p1', (c) => seen.push(c), FakeSocket as unknown as typeof WebSocket);
    return { net, conn };
  };
  const last = () => seen[seen.length - 1];

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('loads the party, asks for a ticket and opens the socket with it in the address', async () => {
    const { net } = start();
    await flush();
    expect(net.calls.slice(0, 2)).toEqual(['/api/party/p1', '/api/party/p1/socket-ticket']);
    expect(FakeSocket.all.length).toBe(1);
    expect(FakeSocket.all[0].url).toBe('wss://pub.test/api/party/p1/socket?ticket=tick1');
    expect(last().status).toBe('connecting');
    FakeSocket.all[0].open();
    expect(last().status).toBe('live');
  });

  it('a state message sets the state, title, members and who is waited for', async () => {
    start();
    await flush();
    FakeSocket.all[0].open();
    FakeSocket.all[0].say(state);
    expect(last().state).toEqual(state.state);
    expect(last().title).toEqual({ kind: 'movie', id: 5 });
    expect(last().members.map((m) => m.name)).toEqual(['ann', 'bob']);
    expect(last().waitingFor).toEqual(['bob']);
  });

  it('pings, answers a pong with the clock offset and reports the round trip', async () => {
    start();
    await flush();
    const s = FakeSocket.all[0];
    vi.setSystemTime(100000);
    s.open();
    const ping = JSON.parse(s.sent[0]);
    expect(ping).toEqual({ t: 'ping', c: 100000 });
    vi.setSystemTime(100040);
    s.say({ t: 'pong', c: 100000, s: 200020 });
    expect(last().clock.rtt()).toBe(40);
    expect(last().clock.offset()).toBe(100000);
    expect(last().synced).toBe(true);
    expect(JSON.parse(s.sent[1])).toEqual({ t: 'rtt', ms: 40 });
    // The next ping comes 5 s later (30 s in, every 30 s).
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.sent.filter((x) => JSON.parse(x).t === 'ping').length).toBe(2);
  });

  it('send writes a command while open and says false while not', async () => {
    const { conn } = start();
    expect(conn.send({ t: 'play' })).toBe(false);
    await flush();
    const s = FakeSocket.all[0];
    expect(conn.send({ t: 'play' })).toBe(false); // still connecting
    s.open();
    expect(conn.send({ t: 'seek', p: 30 })).toBe(true);
    expect(JSON.parse(s.sent[s.sent.length - 1])).toEqual({ t: 'seek', p: 30 });
  });

  it('close 4001 is replaced; no reconnect', async () => {
    start();
    await flush();
    FakeSocket.all[0].open();
    FakeSocket.all[0].drop(4001);
    expect(last().status).toBe('replaced');
    await vi.advanceTimersByTimeAsync(60000);
    expect(FakeSocket.all.length).toBe(1);
  });

  it('close 1000 "ended" is ended; an ended message too', async () => {
    start();
    await flush();
    FakeSocket.all[0].open();
    FakeSocket.all[0].drop(1000, 'ended');
    expect(last().status).toBe('ended');
    start();
    await flush();
    FakeSocket.all[1].open();
    FakeSocket.all[1].say({ t: 'ended' });
    expect(last().status).toBe('ended');
  });

  it('close 4002 means you left', async () => {
    start();
    await flush();
    FakeSocket.all[0].open();
    FakeSocket.all[0].drop(4002);
    expect(last().status).toBe('error');
    expect(last().error).toBe('You left the watch party.');
  });

  it('an abnormal close reconnects with a NEW ticket after the backoff, showing Reconnecting meanwhile', async () => {
    const { net } = start();
    await flush();
    FakeSocket.all[0].open();
    FakeSocket.all[0].drop(1006);
    expect(last().status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(backoffMs(0) - 1);
    expect(FakeSocket.all.length).toBe(1);
    await vi.advanceTimersByTimeAsync(2);
    await flush();
    expect(net.calls.filter((c) => c === '/api/party/p1/socket-ticket').length).toBe(2);
    expect(FakeSocket.all.length).toBe(2);
    expect(FakeSocket.all[1].url).toContain('ticket=tick2');
    expect(last().status).toBe('reconnecting');
    FakeSocket.all[1].open();
    expect(last().status).toBe('live');
    expect(last().connection).toBe(2);
  });

  it('backs off 0.5, 1, 2 s while the socket keeps failing before opening, and starts over once it opens', async () => {
    start();
    await flush();
    FakeSocket.all[0].drop(1006);
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(FakeSocket.all.length).toBe(2);
    FakeSocket.all[1].drop(1006);
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeSocket.all.length).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(FakeSocket.all.length).toBe(3);
    FakeSocket.all[2].open();
    await vi.advanceTimersByTimeAsync(5000); // it stayed open long enough to count as a good connection
    FakeSocket.all[2].drop(1006);
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(FakeSocket.all.length).toBe(4);
  });

  it('a socket that is accepted and closed again at once keeps backing off', async () => {
    start();
    await flush();
    const waits = [500, 1000, 2000];
    for (let i = 0; i < 3; i++) {
      FakeSocket.all[i].open();
      FakeSocket.all[i].drop(1006);
      await vi.advanceTimersByTimeAsync(waits[i] - 1);
      expect(FakeSocket.all.length).toBe(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      await flush();
      expect(FakeSocket.all.length).toBe(i + 2);
    }
  });

  it('a WebSocket that cannot even be made is tried again after the backoff', async () => {
    let made = 0;
    class Throwing extends FakeSocket {
      constructor(url: string) {
        if (++made === 1) throw new Error('SecurityError');
        super(url);
      }
    }
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/party/p1': partyInfo, 'POST /api/party/p1/socket-ticket': () => Promise.resolve({ ticket: 't' }) });
    seen = [];
    connectParty(new Session(profile, net.fetchFn), 'p1', (c) => seen.push(c), Throwing as unknown as typeof WebSocket);
    await flush();
    expect(made).toBe(1);
    expect(last().status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(made).toBe(2);
    expect(FakeSocket.all.length).toBe(1);
  });

  it('a busy ticket (429) is tried again after the backoff', async () => {
    let fail = true;
    const { net } = start({ 'POST /api/party/p1/socket-ticket': () => (fail ? Promise.reject(new Error('busy')) : Promise.resolve({ ticket: 'late' })) });
    await flush();
    expect(FakeSocket.all.length).toBe(0);
    expect(last().status).toBe('reconnecting');
    fail = false;
    await vi.advanceTimersByTimeAsync(5000);
    await flush();
    expect(FakeSocket.all[0].url).toContain('ticket=late');
    expect(net.calls.filter((c) => c === '/api/party/p1').length).toBeGreaterThan(1); // asks again whether the party still exists
  });

  it('a party that is over (404, or ended) is ended without opening a socket', async () => {
    start({ '/api/party/p1': 404 });
    await flush();
    expect(last().status).toBe('ended');
    expect(FakeSocket.all.length).toBe(0);
    start({ '/api/party/p1': { ...partyInfo, ended: true } });
    await flush();
    expect(last().status).toBe('ended');
  });

  it('a server error loading the party is an error with the message', async () => {
    start({ '/api/party/p1': failWith(500, { error: 'Server broke' }) });
    await flush();
    expect(last().status).toBe('error');
    expect(last().error).toBe('Server broke');
  });

  it('close() shuts the socket and stops everything', async () => {
    const { conn } = start();
    await flush();
    const s = FakeSocket.all[0];
    s.open();
    const count = seen.length;
    conn.close();
    expect(s.closedWith).toBe(1000);
    await vi.advanceTimersByTimeAsync(60000);
    expect(seen.length).toBe(count);
    expect(FakeSocket.all.length).toBe(1);
  });
});
