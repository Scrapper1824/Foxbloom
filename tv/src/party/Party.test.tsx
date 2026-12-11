import { act } from 'preact/test-utils';
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, useNav } from '../app';
import { saveState, type Profile } from '../profiles';
import { setPref } from '../prefs';
import { Session } from '../session';
import { routeFetch } from '../testing';
import type { TvPlayer } from '../player/types';
import { partyScreen, type PartyOptions } from './Party';
import { playerScreen } from '../screens/Player';
import { stopInvites } from '../components/InvitePopup';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const movie = {
  kind: 'movie', id: 5, mediaId: 5, title: 'The Movie', subtitle: null, duration: 1200, audioPreference: null,
  audio: [{ order: 0, language: 'eng', title: null, codec: 'aac', channels: 2, isDefault: true }],
  subtitles: [], segments: {}, position: 0, next: null, prev: null,
};
const partyInfo = (over: Record<string, unknown> = {}) => ({
  id: 'p1', title: { kind: 'movie', id: 5 }, mediaId: 5, titleLabel: 'The Movie', subtitle: null, poster: null, hostUserId: 1, isHost: true, guestInviteAllowed: true,
  members: [{ key: 'u:1', name: 'ann', connected: true, buffering: false }], state: { playing: false, position: 0, at: 0, version: 0 }, ended: false, ...over,
});

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(s: string) {
    this.sent.push(s);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    if (this.onopen) this.onopen();
  }
  say(m: unknown) {
    if (this.onmessage) this.onmessage({ data: JSON.stringify(m) });
  }
  drop(code: number, reason = '') {
    this.readyState = 3;
    if (this.onclose) this.onclose({ code, reason });
  }
  commands(): { t: string; [k: string]: unknown }[] {
    return this.sent.map((x) => JSON.parse(x)).filter((c) => c.t !== 'ping' && c.t !== 'rtt');
  }
}

class FakePlayer implements TvPlayer {
  playing = false;
  t = 0;
  plays = 0;
  seeks: number[] = [];
  opens: number[] = [];
  private buf: (on: boolean) => void = () => {};
  open(_url: string, startAt: number) {
    this.opens.push(startAt);
    this.t = startAt;
    return Promise.resolve();
  }
  play() {
    this.plays++;
    this.playing = true;
  }
  pause() {
    this.playing = false;
  }
  seek(s: number) {
    this.seeks.push(s);
    this.t = s;
    return Promise.resolve(true);
  }
  time() {
    return this.t;
  }
  duration() {
    return 1200;
  }
  audioTracks() {
    return [];
  }
  setAudio() {}
  private endedCb: () => void = () => {};
  onEnded(cb: () => void) {
    this.endedCb = cb;
  }
  /** The video reaches its end. */
  end() {
    this.endedCb();
  }
  onError() {}
  onBuffering(cb: (on: boolean) => void) {
    this.buf = cb;
  }
  buffer(on: boolean) {
    this.buf(on);
  }
  close() {
    this.playing = false;
  }
}

/** A TV whose jumps land late: the video sits at the new place, buffering, for `lateMs` before it plays on. */
class LatePlayer extends FakePlayer {
  lateMs = 2000;
  /** Instead of lateMs: every jump lands this many seconds before where it was asked to (a TV that is off by a fixed amount). */
  shortBy = 0;
  seekAt: number[] = [];
  private frozenUntil = 0;
  constructor() {
    super();
    setInterval(() => {
      if (this.playing && Date.now() >= this.frozenUntil) this.t += 0.1;
    }, 100);
  }
  seek(s: number) {
    this.seeks.push(s);
    this.seekAt.push(Date.now());
    if (this.shortBy) {
      this.t = s - this.shortBy;
    } else {
      this.t = s;
      this.frozenUntil = Date.now() + this.lateMs;
      this.buffer(true);
      setTimeout(() => this.buffer(false), this.lateMs);
    }
    return Promise.resolve(true);
  }
}

const FAKED = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] as const;
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
/** Like wait, in small steps: inside one act the screen is only redrawn at the end, and these tests need it redrawn as time passes. */
const run = async (ms: number) => {
  for (let i = 0; i < ms / 250; i++) await wait(250);
};
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await new Promise((r) => setImmediate(r));
    });
  }
}
function press(keyCode: number) {
  act(() => {
    document.body.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true, bubbles: true }), { keyCode }));
  });
}
const KEYS = { left: 37, up: 38, right: 39, down: 40, ok: 13, back: 10009, play: 415 };

describe('watch party in the player', () => {
  let host: HTMLElement;
  let player: FakePlayer;
  let net: ReturnType<typeof routeFetch>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: [...FAKED] });
    vi.stubGlobal('WebSocket', FakeSocket);
    FakeSocket.all = [];
    localStorage.clear();
    stopInvites();
    host = document.createElement('div');
    document.body.appendChild(host);
    player = new FakePlayer();
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const sock = () => FakeSocket.all[FakeSocket.all.length - 1];
  const keyOf = () => (host.querySelector('.focused') as HTMLElement | null) && (host.querySelector('.focused') as HTMLElement).getAttribute('data-key');
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;

  /** Opens the party screen over a launcher (so Back has somewhere to go) and answers the connection. */
  const mount = async (routes: Record<string, unknown> = {}, opts: PartyOptions = {}, info: unknown = movie) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    let n = 0;
    net = routeFetch({
      '/api/party/p1': partyInfo(),
      'POST /api/party/p1/socket-ticket': () => Promise.resolve({ ticket: 't' + ++n }),
      '/api/play/movie/5/info': info,
      'POST /api/play/movie/5/start': { mode: 'direct', url: '/api/play/direct/movie/5', reason: 'ok', streamToken: 'st1' },
      'PUT /api/play/movie/5/progress': { ok: true },
      'POST /api/party/p1/leave': { ok: true },
      'POST /api/party/p1/end': { ok: true },
      ...routes,
    });
    const session = new Session(profile, net.fetchFn);
    let pushed = false;
    function Launcher() {
      const nav = useNav();
      useEffect(() => {
        if (!pushed) nav.push(partyScreen(session, 'p1', opts, () => player));
        pushed = true;
      }, []);
      return <p>Launcher</p>;
    }
    await act(async () => {
      render(<App initial={{ name: 'launch', render: () => <Launcher /> }} />, host);
    });
    await settle();
    return session;
  };
  const stateMsg = (playing: boolean, position: number, over: Record<string, unknown> = {}) => ({
    t: 'state',
    state: { playing, position, at: Date.now(), version: 1 },
    title: { kind: 'movie', id: 5 },
    members: [{ key: 'u:1', name: 'ann', connected: true, buffering: false }, { key: 'u:2', name: 'bob', connected: true, buffering: false }],
    waitingFor: [],
    ...over,
  });
  /** Opens the socket, answers its first ping (so the clock is set) and pushes a state. */
  const connect = async (playing = false, position = 0) => {
    const s = sock();
    await act(async () => s.open());
    const c = JSON.parse(s.sent[0]).c;
    await act(async () => {
      s.say({ t: 'pong', c: c, s: Date.now() });
      s.say(stateMsg(playing, position));
    });
    await settle();
    await wait(600); // the stream is open and the first tick has run
    return s;
  };
  const push = async (msg: unknown) => {
    await act(async () => sock().say(msg));
    await settle();
  };

  it('opens the stream where the party is, paused, and asks no resume question', async () => {
    await mount({}, {}, { ...movie, position: 600 });
    await connect(false, 300);
    expect(player.opens).toEqual([300]);
    expect(player.playing).toBe(false);
    expect(host.textContent).not.toContain('Resume');
    expect(net.requests.filter((r) => r.path === '/api/party/p1/socket-ticket').length).toBe(1);
    expect(sock().url).toBe('wss://pub.test/api/party/p1/socket?ticket=t1');
  });

  it('a pushed play starts the video and a pushed pause (with a new position) stops it and moves it', async () => {
    await mount();
    await connect();
    await push(stateMsg(true, 0));
    expect(player.playing).toBe(true);
    await push(stateMsg(false, 30));
    expect(player.playing).toBe(false);
    expect(player.seeks).toEqual([30]);
  });

  it('a push for a party that is already playing jumps to where it is and plays', async () => {
    await mount();
    await connect();
    await push(stateMsg(true, 100));
    expect(player.seeks).toEqual([100]);
    expect(player.playing).toBe(true);
  });

  it('the Play key sends play to the party and does not start the video itself', async () => {
    await mount();
    const s = await connect();
    press(KEYS.play);
    await settle();
    expect(s.commands().filter((c) => c.t === 'play')).toEqual([{ t: 'play' }]);
    expect(player.plays).toBe(0);
    expect(player.playing).toBe(false);
    // And when playing, the Pause key sends pause.
    await push(stateMsg(true, 0));
    press(19);
    await settle();
    expect(s.commands().filter((c) => c.t === 'pause')).toEqual([{ t: 'pause' }]);
    expect(player.playing).toBe(true); // until the party says so
  });

  it('OK on the Play button sends the command too', async () => {
    await mount();
    const s = await connect();
    await act(async () => byKey('playpause').click());
    expect(s.commands().filter((c) => c.t === 'play')).toEqual([{ t: 'play' }]);
  });

  it('Right on the bar sends a seek to the party after the arrows rest, and the video does not jump by itself', async () => {
    await mount();
    const s = await connect(false, 100);
    expect(player.t).toBe(100);
    press(KEYS.right);
    await wait(800);
    expect(s.commands().filter((c) => c.t === 'seek')).toEqual([{ t: 'seek', p: 110 }]);
    expect(player.seeks).toEqual([]);
    expect((host.querySelector('.player-clock') as HTMLElement).textContent).toBe('1:50'); // the bar waits for the party's answer
  });

  it('a TV that drifts more than a second jumps to where the party is; a small gap is left alone', async () => {
    await mount();
    await connect();
    await push(stateMsg(true, 0));
    expect(player.playing).toBe(true);
    player.t = 0.4;
    await wait(1000); // expected ~1 s: 0.6 s behind, left alone
    expect(player.seeks).toEqual([]);
    player.t = 60;
    await wait(1000);
    expect(player.seeks.length).toBe(1);
    expect(player.seeks[0]).toBeGreaterThan(1);
    expect(player.seeks[0]).toBeLessThan(3.5);
  });

  describe('a TV whose jumps land late', () => {
    const late = () => {
      const l = new LatePlayer();
      player = l;
      return l;
    };
    const bufferingOn = (s: FakeSocket) => s.commands().filter((c) => c.t === 'buffering' && c.on === true);

    it('is not reported as stalled for the rebuffer of its own jump, aims ahead by how late it landed, and is in line after the second jump', async () => {
      const l = late();
      await mount();
      const s = await connect();
      await push(stateMsg(true, 0));
      const started = Date.now();
      l.t = 60; // far off: the first jump
      await run(8000);
      expect(l.seeks.length).toBe(2);
      // The second jump aimed about 2 s ahead of where the party was at that moment.
      const at2 = (l.seekAt[1] - started) / 1000;
      expect(l.seeks[1]).toBeGreaterThan(at2 + 1.5);
      expect(l.seeks[1]).toBeLessThan(at2 + 2.8);
      // Now in line with the party (it started at 0 when the push came), and the party was never held up for the jump.
      const expectedNow = (Date.now() - started) / 1000;
      expect(Math.abs(l.t - expectedNow)).toBeLessThan(1);
      expect(bufferingOn(s)).toEqual([]);
      // And no third jump.
      await run(8000);
      expect(l.seeks.length).toBe(2);
    });

    it('a stall that goes on for over 5 s after our own jump is still reported', async () => {
      const l = late();
      l.lateMs = 9000;
      await mount();
      const s = await connect();
      await push(stateMsg(true, 0));
      l.t = 60;
      await run(7000);
      expect(bufferingOn(s).length).toBe(1);
    });

    it('waits longer before the next jump when two jumps in a row did not bring it in line', async () => {
      const l = late();
      l.shortBy = 6.3; // more than the 5 s it can aim ahead: it never gets there
      await mount();
      await connect();
      await push(stateMsg(true, 0));
      l.t = 60;
      await run(40000);
      const gaps = l.seekAt.slice(1).map((x, i) => x - l.seekAt[i]);
      expect(gaps.length).toBeGreaterThanOrEqual(3);
      expect(gaps[0]).toBeLessThan(4500); // the normal 3 s settle
      expect(gaps[1]).toBeGreaterThanOrEqual(6000); // two misses: the settle doubles
      expect(gaps[2]).toBeGreaterThanOrEqual(12000); // and again, up to 12 s
      expect(gaps[2]).toBeLessThan(13500);
    });
  });

  describe('round 2', () => {
    const late = () => {
      const l = new LatePlayer();
      player = l;
      return l;
    };
    const startsOf = () => net.requests.filter((r) => r.method === 'POST' && r.path === '/api/play/movie/5/start');

    it('a seek by a friend is applied at once even while the wait after missed jumps is long', async () => {
      const l = late();
      l.shortBy = 6.3;
      await mount();
      await connect();
      await push(stateMsg(true, 0));
      l.t = 60;
      await run(23000); // the jumps keep missing: the wait is 12 s now
      const before = l.seeks.length;
      await push({ ...stateMsg(true, 800), state: { playing: true, position: 800, at: Date.now(), version: 5 } });
      await run(1000);
      expect(l.seeks.length).toBeGreaterThan(before);
      expect(l.seeks[before]).toBeGreaterThan(799);
      expect(l.seeks[before]).toBeLessThan(806);
    });

    it('a jump made while the video was already buffering is excused for its rebuffer for up to 5 s', async () => {
      const l = late();
      l.lateMs = 4000;
      await mount();
      const s = await connect();
      await push(stateMsg(true, 0));
      await act(async () => l.buffer(true)); // already out of data
      await wait(450); // a tick sees it (and is a moment from calling it a stall)
      await push({ ...stateMsg(true, 500), state: { playing: true, position: 500, at: Date.now(), version: 5 } });
      expect(l.seeks.length).toBe(1);
      await run(4500);
      expect(s.commands().filter((c) => c.t === 'buffering' && c.on === true)).toEqual([]);
    });

    it('a transcode that ends 1-2 s short of the probed length does not restart; a paused party before that point restarts once', async () => {
      await mount({}, {}, { ...movie, next: { id: 6, label: 'S01E02' } });
      await connect();
      await push(stateMsg(false, 1198.5));
      player.t = 1198; // the stream really ended here
      await act(async () => player.end());
      await settle();
      await run(1000);
      expect(startsOf().length).toBe(1);
      expect(host.textContent).toContain('Up next');
    });

    it('restarts at most once for one party state', async () => {
      await mount({}, {}, { ...movie, next: { id: 6, label: 'S01E02' } });
      await connect();
      await push(stateMsg(false, 100));
      await run(2000);
      player.t = 600;
      await act(async () => player.end());
      await settle();
      await run(1000);
      expect(startsOf().length).toBe(2);
      await act(async () => player.end()); // ends again at once, the party has not moved
      await settle();
      await run(1500);
      expect(startsOf().length).toBe(2);
    });

    it('a rebroadcast of the same party state (someone joining) does not allow another restart', async () => {
      await mount({}, {}, { ...movie, next: { id: 6, label: 'S01E02' } });
      await connect();
      const m = stateMsg(false, 100);
      await push(m);
      await run(2000);
      player.t = 600;
      await act(async () => player.end());
      await settle();
      await run(1000);
      expect(startsOf().length).toBe(2);
      await push({ ...m, members: m.members.concat([{ key: 'u:3', name: 'cy', connected: true, buffering: false }]) });
      await act(async () => player.end());
      await settle();
      await run(1500);
      expect(startsOf().length).toBe(2);
    });

    it('a jump that aims 4.5 s ahead does not restart the stream because the TV is still behind at the 1.5 s check', async () => {
      const l = late();
      l.lateMs = 4500;
      await mount();
      await connect();
      await push(stateMsg(true, 0));
      l.t = 60;
      await run(1000);
      l.shortBy = 8; // from now on a jump lands 8 s short, and plays on
      await run(6000);
      expect(l.seeks.length).toBeGreaterThanOrEqual(2);
      expect(startsOf().length).toBe(1);
    });
  });

  it('judges a paused video by the player\'s own clock, not the last number it showed', async () => {
    await mount();
    await connect(false, 100);
    expect(player.seeks).toEqual([]);
    player.t = 250; // the TV moved by itself while paused (no clock update is shown while paused)
    await wait(3600);
    expect(player.seeks).toEqual([100]);
  });

  it('a seek pushed while playing moves a playing TV at once and waits for the party\'s start instant', async () => {
    await mount();
    await connect();
    await push(stateMsg(true, 0));
    expect(player.playing).toBe(true);
    // Someone jumped to 500 s; the party plays again 1 s from now.
    await push({ ...stateMsg(true, 500), state: { playing: true, position: 500, at: Date.now() + 1000, version: 2 } });
    expect(player.seeks).toEqual([500]);
    expect(player.playing).toBe(false);
    await wait(1100);
    expect(player.playing).toBe(true);
  });

  it('a paused TV is moved only when it is more than 2 s off', async () => {
    await mount();
    await connect(false, 100);
    await push(stateMsg(false, 101.5));
    expect(player.seeks).toEqual([]);
    await push(stateMsg(false, 104));
    expect(player.seeks).toEqual([104]);
  });

  it('tells the party when it can play, when it stalls, and when it is back', async () => {
    await mount();
    const s = await connect();
    expect(s.commands().filter((c) => c.t === 'buffering')).toEqual([{ t: 'buffering', on: false }]);
    await push(stateMsg(true, 0));
    await act(async () => player.buffer(true));
    await wait(1500);
    expect(s.commands().filter((c) => c.t === 'buffering')).toEqual([{ t: 'buffering', on: false }, { t: 'buffering', on: true }]);
    await act(async () => player.buffer(false));
    await wait(1000);
    expect(s.commands().filter((c) => c.t === 'buffering').pop()).toEqual({ t: 'buffering', on: false });
  });

  it('a very short stall is not reported', async () => {
    await mount();
    const s = await connect();
    await push(stateMsg(true, 0));
    await act(async () => player.buffer(true));
    await wait(100);
    await act(async () => player.buffer(false));
    await wait(1500);
    expect(s.commands().filter((c) => c.t === 'buffering' && c.on === true)).toEqual([]);
  });

  it('shows who the party is waiting for and Reconnecting while the line is down', async () => {
    await mount();
    const s = await connect();
    await push(stateMsg(false, 0, { waitingFor: ['bob'], members: [{ key: 'u:1', name: 'ann', connected: true, buffering: false }, { key: 'u:2', name: 'bob', connected: true, buffering: true }] }));
    expect(host.querySelector('.player-party-status')!.textContent).toBe('Waiting for bob…');
    expect(host.querySelector('.player-party')!.textContent).toBe('2 watching');
    await act(async () => s.drop(1006));
    expect(host.querySelector('.player-party-status')!.textContent).toBe('Reconnecting…');
    await wait(600);
    await settle();
    expect(net.requests.filter((r) => r.path === '/api/party/p1/socket-ticket').length).toBe(2);
  });

  it('does not skip the intro by itself in a party', async () => {
    setPref(1, 'autoSkip', true);
    await mount({}, {}, { ...movie, segments: { intro: { start: 0, end: 30 } } });
    await connect();
    await push(stateMsg(true, 0));
    await wait(2000);
    expect(player.seeks).not.toContain(30);
  });

  describe('when the video ends', () => {
    const next = { id: 6, label: 'S01E02' };
    const nexts = (s: FakeSocket) => s.commands().filter((c) => c.t === 'next');
    const starts = () => net.requests.filter((r) => r.method === 'POST' && r.path === '/api/play/movie/5/start');

    it('while the party is still earlier in it, no Up next countdown: the stream restarts at the party\'s position', async () => {
      await mount({}, {}, { ...movie, next });
      const s = await connect();
      await push(stateMsg(true, 100));
      expect(starts().length).toBe(1);
      await run(2000); // the jump has landed
      player.t = 1190; // the stream ran to its end while the party is far earlier
      await act(async () => player.end());
      await settle();
      await run(600);
      expect(host.textContent).not.toContain('Up next');
      expect(starts().length).toBe(2);
      expect(starts()[1].body).toMatchObject({ startAt: expect.any(Number) });
      const at = (starts()[1].body as { startAt: number }).startAt;
      expect(at).toBeGreaterThan(99);
      expect(at).toBeLessThan(110);
      await run(12000);
      expect(nexts(s)).toEqual([]);
      expect(player.playing).toBe(true); // and it plays on with the party
    });

    it('when the party is at the end too, counts down and then asks the party for the next title', async () => {
      await mount({}, {}, { ...movie, next });
      const s = await connect();
      await push(stateMsg(true, 1199.5));
      await act(async () => player.end());
      await settle();
      expect(host.textContent).toContain('Up next');
      expect(starts().length).toBe(1);
      await run(10500);
      expect(nexts(s)).toEqual([{ t: 'next', from: 5 }]);
    });

    it('a stream that stops minutes early while the party plays there restarts, and never asks the party for the next title', async () => {
      await mount({}, {}, { ...movie, next });
      const s = await connect();
      await push(stateMsg(true, 1000));
      await run(2000);
      player.t = 1002; // a cut-short file or conversion ends here, 3 minutes before the probed length
      await act(async () => player.end());
      await settle();
      await run(600);
      expect(host.textContent).not.toContain('Up next');
      expect(starts().length).toBe(2);
      await run(12000);
      expect(nexts(s)).toEqual([]);
    });

    it('does not ask for the next title when the party is paused', async () => {
      await mount({}, {}, { ...movie, next });
      const s = await connect();
      await push(stateMsg(false, 1199.5));
      await act(async () => player.end());
      await settle();
      await run(12000);
      expect(nexts(s)).toEqual([]);
    });
  });

  it('a held bar is let go of at most once, and not after the screen has gone', async () => {
    await mount();
    await connect(false, 100);
    press(KEYS.right);
    await wait(700); // the seek is sent; the bar is held at 1:50 until the party answers or 3 s pass
    const timeouts: number[] = [];
    const real = window.setTimeout;
    const cleared: unknown[] = [];
    const realClear = window.clearTimeout;
    vi.spyOn(window, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      const id = real(fn, ms) as unknown as number;
      if (ms === 3000) timeouts.push(id);
      return id;
    }) as typeof setTimeout);
    vi.spyOn(window, 'clearTimeout').mockImplementation(((id?: number) => {
      cleared.push(id);
      return realClear(id);
    }) as typeof clearTimeout);
    press(KEYS.right);
    await wait(700);
    const release = timeouts[timeouts.length - 1];
    expect(release).toBeDefined();
    act(() => {
      render(null, host);
    });
    expect(cleared).toContain(release);
    vi.restoreAllMocks();
  });

  it('a party that ends says so, and Back leaves the screen', async () => {
    await mount();
    await connect();
    await push({ t: 'ended' });
    expect(host.querySelector('.party-message')!.textContent).toBe('This watch party has ended.');
    expect(keyOf()).toBe('party:back');
    await act(async () => byKey('party:back').click());
    await settle();
    expect(host.textContent).toContain('Launcher');
  });

  it('the next title pushed by the party loads that title and swaps the player', async () => {
    await mount({ '/api/play/episode/6/info': { ...movie, kind: 'episode', id: 6, mediaId: 5, title: 'The Show', subtitle: 'S01E02' }, 'POST /api/play/episode/6/start': { mode: 'direct', url: '/api/play/direct/episode/6', reason: 'ok', streamToken: 'st2' } });
    await connect();
    await push(stateMsg(false, 0, { title: { kind: 'episode', id: 6 } }));
    expect(net.calls).toContain('/api/play/episode/6/info');
    expect(host.querySelector('.player-titles h2')!.textContent).toBe('The Show');
  });

  describe('the menu', () => {
    const openMenu = async () => {
      await act(async () => byKey('tracks').click());
      await settle();
    };

    it('Leave posts leave and goes back', async () => {
      await mount();
      await connect();
      await openMenu();
      expect(byKey('party:invite')).not.toBeNull();
      await act(async () => byKey('party:leave').click());
      await settle();
      expect(net.requests.filter((r) => r.method === 'POST' && r.path === '/api/party/p1/leave').length).toBe(1);
      expect(host.textContent).toContain('Launcher');
    });

    it('End party (host) asks first, then posts end', async () => {
      await mount();
      await connect();
      await openMenu();
      await act(async () => byKey('party:end').click());
      await settle();
      expect(host.querySelector('.player-dialog h2')!.textContent).toBe('End the party for everyone?');
      expect(keyOf()).toBe('end-keep');
      expect(net.requests.filter((r) => r.path === '/api/party/p1/end').length).toBe(0);
      await act(async () => byKey('end-now').click());
      await settle();
      expect(net.requests.filter((r) => r.method === 'POST' && r.path === '/api/party/p1/end').length).toBe(1);
    });

    it('Keep watching does not end it, and a member (not the host) has no End party', async () => {
      await mount({ '/api/party/p1': partyInfo({ isHost: false }) });
      await connect();
      await openMenu();
      expect(host.querySelector('[data-key="party:end"]')).toBeNull();
      expect(byKey('party:leave')).not.toBeNull();
    });

    it('Invite lists the people, Invite sends it and shows Invited, Back closes the panel and the video stays', async () => {
      await mount({ '/api/party/invitees?mediaId=5': [{ id: 2, username: 'bob' }, { id: 3, username: 'cat' }], 'POST /api/party/p1/invite': { ok: true } });
      await connect();
      await openMenu();
      await act(async () => byKey('party:invite').click());
      await settle();
      expect(Array.prototype.slice.call(host.querySelectorAll('.invite-name')).map((e: Element) => e.textContent)).toEqual(['bob', 'cat']);
      expect(keyOf()).toBe('invite:2');
      await act(async () => byKey('invite:2').click());
      await settle();
      expect(net.requests.filter((r) => r.path === '/api/party/p1/invite')[0].body).toEqual({ userIds: [2] });
      expect(byKey('invite:2').textContent).toContain('Invited ✓');
      press(KEYS.back);
      await settle();
      expect(host.querySelector('.invite-panel')).toBeNull();
      expect(host.querySelector('.player-titles')).not.toBeNull();
    });

    it('Guest link makes a QR code and shows the address', async () => {
      await mount({ '/api/party/invitees?mediaId=5': [], 'POST /api/party/p1/guest-link': { url: '/party/p1/guest#abc123' }, 'POST /api/qr': { qr: 'data:image/png;base64,QQ==' } });
      await connect();
      await openMenu();
      await act(async () => byKey('party:invite').click());
      await settle();
      await act(async () => byKey('invite:guest').click());
      await settle();
      expect(net.requests.filter((r) => r.path === '/api/qr')[0].body).toEqual({ text: 'https://pub.test/party/p1/guest#abc123' });
      expect((host.querySelector('.guest-qr') as HTMLImageElement).src).toContain('data:image/png');
      expect(host.querySelector('.guest-url')!.textContent).toBe('https://pub.test/party/p1/guest#abc123');
    });

    it('a title where guests are not allowed offers no guest link', async () => {
      await mount({ '/api/party/p1': partyInfo({ guestInviteAllowed: false }), '/api/party/invitees?mediaId=5': [] }, { invite: true });
      await connect();
      expect(host.querySelector('[data-key="invite:guest"]')).toBeNull();
    });

    it('while the Invite panel is open the bar, Play, Settings, Next and Skip are not on screen to be focused; Back brings them back', async () => {
      const ep = { ...movie, segments: { intro: { start: 0, end: 30 } }, next: { id: 6, label: 'S01E02' } };
      await mount({ '/api/party/invitees?mediaId=5': [{ id: 2, username: 'bob' }] }, { invite: true }, ep);
      await connect(false, 5);
      expect(host.querySelector('.invite-panel')).not.toBeNull();
      expect(host.querySelector('.player-bottom')).toBeNull();
      expect(host.querySelector('[data-key="skip"]')).toBeNull();
      ['bar', 'playpause', 'tracks', 'next'].forEach((k) => expect(host.querySelector('[data-key="' + k + '"]')).toBeNull());
      press(KEYS.back);
      await settle();
      expect(host.querySelector('.invite-panel')).toBeNull();
      expect(byKey('bar')).not.toBeNull();
      expect(byKey('skip')).not.toBeNull();
      expect(keyOf()).toBe('skip');
    });

    it('a party just started opens with the Invite panel over it', async () => {
      await mount({ '/api/party/invitees?mediaId=5': [{ id: 2, username: 'bob' }] }, { invite: true });
      await connect();
      expect(host.querySelector('.invite-panel')).not.toBeNull();
      expect(keyOf()).toBe('invite:2');
    });
  });
});

describe('Watch together from the player', () => {
  let host: HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: [...FAKED] });
    vi.stubGlobal('WebSocket', FakeSocket);
    FakeSocket.all = [];
    localStorage.clear();
    stopInvites();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('starts a party at this moment, replaces the player with it, with the Invite panel open', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const player = new FakePlayer();
    const net = routeFetch({
      '/api/play/movie/5/info': movie,
      'POST /api/play/movie/5/start': { mode: 'direct', url: '/api/play/direct/movie/5', reason: 'ok', streamToken: 'st1' },
      'PUT /api/play/movie/5/progress': { ok: true },
      'POST /api/party': { id: 'p1', url: '/party/p1' },
      '/api/party/p1': partyInfo(),
      'POST /api/party/p1/socket-ticket': { ticket: 't1' },
      '/api/party/invitees?mediaId=5': [{ id: 2, username: 'bob' }],
    });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={playerScreen(session, { kind: 'movie', id: 5, title: 'The Movie' }, () => player)} />, host);
    });
    await settle();
    player.t = 90;
    await wait(500);
    await act(async () => (host.querySelector('[data-key="tracks"]') as HTMLElement).click());
    await settle();
    await act(async () => (host.querySelector('[data-key="party:start"]') as HTMLElement).click());
    await settle();
    expect(net.requests.filter((r) => r.method === 'POST' && r.path === '/api/party')[0].body).toEqual({ kind: 'movie', id: 5, position: 90 });
    expect(host.querySelector('[data-screen="party"]')).not.toBeNull();
    const s = FakeSocket.all[FakeSocket.all.length - 1];
    await act(async () => s.open());
    const c = JSON.parse(s.sent[0]).c;
    await act(async () => {
      s.say({ t: 'pong', c: c, s: Date.now() });
      s.say({ t: 'state', state: { playing: false, position: 90, at: Date.now(), version: 1 }, title: { kind: 'movie', id: 5 }, members: [], waitingFor: [] });
    });
    await settle();
    await wait(600);
    expect(host.querySelector('.invite-panel')).not.toBeNull();
    // The video was playing: the party starts it once its stream is ready.
    expect(s.commands().filter((x) => x.t === 'play')).toEqual([{ t: 'play' }]);
  });
});
