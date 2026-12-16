import { act } from 'preact/test-utils';
import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AndroidBridge } from '../../platform';
import type { Session } from '../../session';
import type { PlayInfo } from '../../types';
import type { Playback } from '../usePlayback';
import { resetStyledForTests, styledBroken } from './load';
import type { StyledEngine, StyledFactory, StyledOptions } from './types';
import { useStyledSubtitles } from './useStyledSubtitles';

type TestWindow = Window & { OffscreenCanvas?: unknown; FoxbloomAndroid?: unknown };
const canvasProto = HTMLCanvasElement.prototype as unknown as { transferControlToOffscreen?: unknown };

const track = (order: number, text: boolean) => ({ order, language: 'eng', title: null, codec: text ? 'ass' : 'pgs', isDefault: false, text, forced: false });
const info: PlayInfo = {
  kind: 'movie', id: 5, title: 'The Movie', subtitle: null, duration: 1200, audioPreference: null,
  audio: [], subtitles: [track(2, true), track(3, true), track(4, false)], segments: {}, position: 0, next: null, hasFonts: true,
};

const ASS = '[Script Info]\nScriptType: v4.00+\n';

/**
 * Only what the hook uses: the font list, the subtitle fetch and stream URLs with the token. `sub`: the subtitle's
 * text, an HTTP status to fail with, an error (the network), or a promise the test settles.
 */
function fakeSession(fonts: string[] | Error = ['A B.ttf'], sub: string | number | Error | Promise<string> = ASS) {
  const get = vi.fn((path: string) => (fonts instanceof Error ? Promise.reject(fonts) : Promise.resolve(fonts)));
  const fetchFn = vi.fn((url: string) => {
    if (sub instanceof Error) return Promise.reject(sub);
    if (typeof sub === 'number') return Promise.resolve({ ok: false, status: sub, json: () => Promise.resolve({}), text: () => Promise.resolve('') });
    const text = typeof sub === 'string' ? Promise.resolve(sub) : sub;
    return text.then((t) => ({ ok: true, status: 200, json: () => Promise.resolve({}), text: () => Promise.resolve(t) }));
  });
  const session = {
    get,
    fetchFn,
    streamUrl: (url: string, token: string | undefined) => 'http://srv' + url + '?st=' + token,
  } as unknown as Session;
  return { session, get, fetchFn };
}

interface FakeEngine extends StyledEngine {
  opts: StyledOptions;
  resolveReady(): void;
  rejectReady(): void;
  renders: { t: number; w: number; h: number; repaint: boolean }[];
  destroyed: number;
}

/** A styled engine whose `ready` the test settles; each render resolves after `ctl.renderMs` (0: straight away; can change). */
function fakeFactory(renderMs = 0) {
  const ctl = { renderMs: renderMs };
  const engines: FakeEngine[] = [];
  const factory: StyledFactory = {
    create(opts) {
      let resolveReady = () => {};
      let rejectReady = () => {};
      const ready = new Promise<void>((res, rej) => {
        resolveReady = res;
        rejectReady = () => rej(new Error('worker failed'));
      });
      const e: FakeEngine = {
        opts,
        ready,
        resolveReady: () => resolveReady(),
        rejectReady: () => rejectReady(),
        renders: [],
        destroyed: 0,
        render(t, w, h, repaint) {
          e.renders.push({ t, w, h, repaint });
          return new Promise<void>((res) => (ctl.renderMs ? setTimeout(res, ctl.renderMs) : res()));
        },
        destroy() {
          e.destroyed++;
        },
      };
      engines.push(e);
      return e;
    },
  };
  const load = vi.fn(() => Promise.resolve(factory));
  return { engines, load, ctl };
}

/** A playback the test drives: change its fields, then `show()` again. */
function fakePlayback(): Playback & { at: number } {
  const pb = { playing: true, buffering: false, time: 10, at: 10 } as Playback & { at: number };
  pb.liveTime = () => pb.at;
  return pb;
}

const bridgeWith = (size: string) => ({ videoSize: vi.fn(() => size) }) as unknown as AndroidBridge & { videoSize: ReturnType<typeof vi.fn> };

let host: HTMLElement;

interface Props {
  session: Session;
  order: number | null;
  pb: Playback;
  bridge: AndroidBridge | null;
  load: () => Promise<StyledFactory>;
  streamToken?: string | null;
  info?: PlayInfo;
}

function Harness(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const styled = useStyledSubtitles({
    session: p.session, info: p.info || info, order: p.order, streamToken: p.streamToken === undefined ? 'tok' : p.streamToken, pb: p.pb, host: box, bridge: p.bridge, load: p.load,
  });
  return (
    <div>
      <div class="box" ref={box} />
      {!styled.drawing && <div class="player-subs">Hello</div>}
    </div>
  );
}

const show = (p: Props) => act(() => render(<Harness {...p} pb={Object.assign({}, p.pb)} />, host));
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const subsShown = () => !!host.querySelector('.player-subs');
const canvases = () => Array.prototype.slice.call(host.querySelectorAll('canvas.player-styled')) as HTMLCanvasElement[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  resetStyledForTests();
  const win = window as TestWindow;
  win.OffscreenCanvas = function OffscreenCanvas() {};
  canvasProto.transferControlToOffscreen = function () {};
  win.FoxbloomAndroid = {};
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  act(() => render(null, host));
  host.remove();
  vi.useRealTimers();
  const win = window as TestWindow;
  delete win.OffscreenCanvas;
  delete canvasProto.transferControlToOffscreen;
  delete win.FoxbloomAndroid;
});

describe('useStyledSubtitles', () => {
  it('starts one engine with the fetched ASS and font URLs carrying the stream token, and hides the text once it has drawn', async () => {
    const { session, get, fetchFn } = fakeSession(['A B.ttf'], 'the ass');
    const f = fakeFactory();
    const pb = fakePlayback();
    const props = { session, order: 2, pb, bridge: bridgeWith('1920,1080'), load: f.load };
    show(props);
    await wait(0);
    expect(get).toHaveBeenCalledWith('/api/play/movie/5/fonts');
    expect(f.engines).toHaveLength(1);
    const e = f.engines[0];
    expect(fetchFn).toHaveBeenCalledWith('http://srv/api/play/movie/5/subtitle/2?st=tok');
    expect(e.opts.subContent).toBe('the ass');
    expect(e.opts.fonts).toEqual(['http://srv/api/play/movie/5/fonts/A%20B.ttf?st=tok']);
    expect(e.opts.canvas).toBe(canvases()[0]);
    expect(subsShown()).toBe(true);
    e.resolveReady();
    await wait(20);
    expect(e.renders[0]).toEqual({ t: 10, w: 1920, h: 1080, repaint: true });
    expect(subsShown()).toBe(false);
  });

  it('fetches no font list for a title without fonts, and still starts with none when the list fails', async () => {
    const f = fakeFactory();
    const failing = fakeSession(new Error('offline'));
    show({ session: failing.session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(0);
    expect(f.engines[0].opts.fonts).toEqual([]);
    act(() => render(null, host));
    const none = fakeSession();
    show({ session: none.session, order: 3, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load, info: Object.assign({}, info, { hasFonts: false }) });
    await wait(0);
    expect(none.get).not.toHaveBeenCalled();
    expect(f.engines[1].opts.fonts).toEqual([]);
  });

  it('places the canvas over the picture of a 4:3 video, rendering at most 720 high', async () => {
    const f = fakeFactory();
    show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1440,1080'), load: f.load });
    await wait(0);
    const c = canvases()[0];
    expect([c.style.left, c.style.top, c.style.width, c.style.height]).toEqual(['240px', '0px', '1440px', '1080px']);
    expect([c.width, c.height]).toEqual([960, 720]);
    f.engines[0].resolveReady();
    await wait(20);
    expect(f.engines[0].renders[0]).toMatchObject({ w: 1440, h: 1080 });
  });

  it('uses the full screen until the video size is known, asking again every 2 s', async () => {
    const f = fakeFactory();
    const bridge = bridgeWith('0,0');
    const pb = fakePlayback();
    pb.playing = false; // paused: only a change can cause a render
    show({ session: fakeSession().session, order: 2, pb, bridge, load: f.load });
    await wait(0);
    f.engines[0].resolveReady();
    await wait(20);
    const c = canvases()[0];
    expect(c.style.width).toBe('1920px');
    expect(f.engines[0].renders).toHaveLength(1);
    bridge.videoSize.mockReturnValue('2560,1080');
    await wait(2000);
    expect([c.style.top, c.style.width, c.style.height]).toEqual(['135px', '1920px', '810px']);
    const calls = bridge.videoSize.mock.calls.length;
    expect(f.engines[0].renders).toHaveLength(2);
    expect(f.engines[0].renders[1]).toMatchObject({ w: 1920, h: 810, repaint: true });
    await wait(6000);
    expect(bridge.videoSize.mock.calls.length).toBe(calls); // known now: not asked again
  });

  it('renders nothing new while paused and unchanged', async () => {
    const f = fakeFactory();
    const pb = fakePlayback();
    pb.playing = false;
    show({ session: fakeSession().session, order: 2, pb, bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(0);
    f.engines[0].resolveReady();
    await wait(1000);
    expect(f.engines[0].renders).toHaveLength(1);
  });

  it('turning subtitles off destroys the engine and its canvas, and the text comes back', async () => {
    const f = fakeFactory();
    const props = { session: fakeSession().session, order: 2 as number | null, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load };
    show(props);
    await wait(0);
    f.engines[0].resolveReady();
    await wait(20);
    expect(subsShown()).toBe(false);
    show(Object.assign({}, props, { order: null }));
    expect(f.engines[0].destroyed).toBe(1);
    expect(canvases()).toHaveLength(0);
    expect(subsShown()).toBe(true);
    const renders = f.engines[0].renders.length;
    await wait(500);
    expect(f.engines[0].renders).toHaveLength(renders);
  });

  it('switching tracks destroys the first engine before the second is made, on a new canvas', async () => {
    const f = fakeFactory();
    const s = fakeSession();
    const props = { session: s.session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load };
    show(props);
    await wait(0);
    const first = canvases()[0];
    show(Object.assign({}, props, { order: 3 }));
    expect(f.engines[0].destroyed).toBe(1);
    await wait(0);
    expect(f.engines).toHaveLength(2);
    expect(s.fetchFn).toHaveBeenLastCalledWith('http://srv/api/play/movie/5/subtitle/3?st=tok');
    expect(f.engines[1].opts.subContent).toBe(ASS);
    expect(canvases()).toHaveLength(1);
    expect(f.engines[1].opts.canvas).not.toBe(first);
    expect(f.engines[1].opts.canvas).toBe(canvases()[0]);
    expect(f.engines[1].destroyed).toBe(0);
  });

  it('leaving while the engine is starting destroys it, and nothing renders when it turns ready', async () => {
    const f = fakeFactory();
    show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(0);
    act(() => render(null, host));
    expect(f.engines[0].destroyed).toBe(1);
    f.engines[0].resolveReady();
    await wait(1000);
    expect(f.engines[0].renders).toHaveLength(0);
    expect(styledBroken()).toBe(false);
  });

  it('leaving while the engine bundle is still loading makes no engine', async () => {
    let arrive: (x: StyledFactory) => void = () => {};
    const f = fakeFactory();
    const load = vi.fn(() => new Promise<StyledFactory>((res) => (arrive = res)));
    show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load });
    await wait(0);
    act(() => render(null, host));
    arrive(await f.load());
    await wait(1000);
    expect(f.engines).toHaveLength(0);
  });

  it('an engine not ready 30 s after it was made counts as failed: text stays, and no engine is tried again', async () => {
    const f = fakeFactory();
    const props = { session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load };
    show(props);
    await wait(0);
    expect(f.engines).toHaveLength(1);
    await wait(29999);
    expect(f.engines[0].destroyed).toBe(0);
    await wait(1);
    expect(f.engines[0].destroyed).toBe(1);
    expect(styledBroken()).toBe(true);
    expect(canvases()).toHaveLength(0);
    expect(subsShown()).toBe(true);
    show(Object.assign({}, props, { order: 3 }));
    await wait(100);
    expect(f.engines).toHaveLength(1);
  });

  it('an engine that takes 25 s to get ready (fonts arriving over slow Wi-Fi) still draws', async () => {
    const f = fakeFactory();
    show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(0);
    const e = f.engines[0];
    await wait(25000);
    e.resolveReady();
    await wait(20);
    expect(e.destroyed).toBe(0);
    expect(styledBroken()).toBe(false);
    expect(e.renders.length).toBeGreaterThan(0);
    expect(subsShown()).toBe(false);
    await wait(10000); // the start limit is over once ready
    expect(e.destroyed).toBe(0);
    expect(subsShown()).toBe(false);
  });

  it('a slow subtitle fetch (the server extracting it) does not count towards the engine start limit', async () => {
    let arrive: (t: string) => void = () => {};
    const f = fakeFactory();
    show({ session: fakeSession(['A B.ttf'], new Promise<string>((res) => (arrive = res))).session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(40000);
    expect(f.engines).toHaveLength(0);
    expect(styledBroken()).toBe(false);
    arrive('late ass');
    await wait(0);
    expect(f.engines[0].opts.subContent).toBe('late ass');
    f.engines[0].resolveReady();
    await wait(20);
    expect(subsShown()).toBe(false);
  });

  for (const sub of [500, new Error('offline')]) {
    it('a subtitle that fails to arrive (' + (typeof sub === 'number' ? 'HTTP ' + sub : 'network') + ') falls back to text, making no engine', async () => {
      const f = fakeFactory();
      show({ session: fakeSession(['A B.ttf'], sub).session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
      await wait(0);
      expect(f.engines).toHaveLength(0);
      expect(styledBroken()).toBe(true);
      expect(canvases()).toHaveLength(0);
      expect(subsShown()).toBe(true);
    });
  }

  it('leaving while the subtitle is still arriving makes no engine and does not count as failed', async () => {
    let arrive: (t: string) => void = () => {};
    const f = fakeFactory();
    show({ session: fakeSession(['A B.ttf'], new Promise<string>((res) => (arrive = res))).session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(0);
    act(() => render(null, host));
    arrive(ASS);
    await wait(1000);
    expect(f.engines).toHaveLength(0);
    expect(styledBroken()).toBe(false);
  });

  it('an engine that fails to start: text stays, and a later track change does not try again', async () => {
    const f = fakeFactory();
    const props = { session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load };
    show(props);
    await wait(0);
    f.engines[0].rejectReady();
    await wait(20);
    expect(f.engines[0].destroyed).toBe(1);
    expect(f.engines[0].renders).toHaveLength(0);
    expect(subsShown()).toBe(true);
    show(Object.assign({}, props, { order: 3 }));
    await wait(100);
    expect(f.load).toHaveBeenCalledTimes(1);
    expect(f.engines).toHaveLength(1);
  });

  it('a bundle that fails to load falls back to text for the rest of the run', async () => {
    const load = vi.fn(() => Promise.reject(new Error('no module workers')));
    show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load });
    await wait(0);
    expect(styledBroken()).toBe(true);
    expect(canvases()).toHaveLength(0);
    expect(subsShown()).toBe(true);
  });

  it('a failed render falls back to text', async () => {
    const f = fakeFactory();
    show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(0);
    const e = f.engines[0];
    e.render = () => Promise.reject(new Error('worker died'));
    e.resolveReady();
    await wait(20);
    expect(e.destroyed).toBe(1);
    expect(styledBroken()).toBe(true);
    expect(subsShown()).toBe(true);
  });

  it('falls back to text when renders are too slow while playing, never starting one while another is in flight', async () => {
    const f = fakeFactory(300);
    show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(0);
    const e = f.engines[0];
    e.resolveReady();
    await wait(1000);
    expect(subsShown()).toBe(false);
    expect(e.renders.length).toBeLessThanOrEqual(4); // one every 300 ms at most, though frames come every 16 ms
    await wait(6900);
    expect(styledBroken()).toBe(false); // not before 3 s grace + 5 s counted
    await wait(200);
    expect(styledBroken()).toBe(true);
    expect(e.destroyed).toBe(1);
    expect(subsShown()).toBe(true);
  });

  it('renders at most every 50 ms, and 30 ms renders on 60 Hz frames are not too slow', async () => {
    const f = fakeFactory(30);
    show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(0);
    const e = f.engines[0];
    e.resolveReady();
    await wait(10000);
    const first = e.renders.length;
    await wait(10000);
    const perTenSeconds = e.renders.length - first;
    expect(perTenSeconds).toBeLessThanOrEqual(200);
    expect(perTenSeconds).toBeGreaterThan(100);
    expect(styledBroken()).toBe(false);
    expect(subsShown()).toBe(false);
  });

  it('counts slots held up by a render in flight over 100 ms as skipped, and falls back', async () => {
    // 120 ms is well under the 250 ms average limit: only the skipped slots can trip it.
    const f = fakeFactory(120);
    show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(0);
    const e = f.engines[0];
    e.resolveReady();
    await wait(7900);
    expect(styledBroken()).toBe(false); // not before 3 s grace + 5 s counted
    await wait(400);
    expect(styledBroken()).toBe(true);
    expect(e.destroyed).toBe(1);
    expect(subsShown()).toBe(true);
  });

  it('time spent reading the player (a blocking bridge call) does not count as render time', async () => {
    // Each read of the player's time blocks for 300 ms; renders take 10 ms. Counted with the read, every render
    // would average over 250 ms and be too slow.
    const f = fakeFactory(10);
    const pb = fakePlayback();
    let blocked = 0;
    const now = performance.now.bind(performance);
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => now() + blocked);
    pb.liveTime = () => {
      blocked += 300;
      pb.at += 0.02;
      return pb.at;
    };
    try {
      show({ session: fakeSession().session, order: 2, pb, bridge: bridgeWith('1920,1080'), load: f.load });
      await wait(0);
      f.engines[0].resolveReady();
      await wait(3000);
      expect(f.engines[0].renders.length).toBeGreaterThan(50);
      expect(styledBroken()).toBe(false);
      expect(subsShown()).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  for (const ms of [60, 90]) {
    it('renders of ' + ms + ' ms on 60 Hz frames are never too slow', async () => {
      const f = fakeFactory(ms);
      show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load });
      await wait(0);
      f.engines[0].resolveReady();
      await wait(20000);
      expect(f.engines[0].renders.length).toBeGreaterThan(100);
      expect(styledBroken()).toBe(false);
      expect(subsShown()).toBe(false);
    });
  }

  it('a jump seen first through the clock reading the player (not pb.time) gets a repaint and a grace period', async () => {
    const f = fakeFactory(10);
    const pb = fakePlayback();
    show({ session: fakeSession().session, order: 2, pb, bridge: bridgeWith('1920,1080'), load: f.load });
    await wait(0);
    const e = f.engines[0];
    e.resolveReady();
    await wait(9000); // a full 5 s of fast renders counted
    const before = e.renders.length;
    // The player is already at the new spot; pb.time hasn't caught up. The clock's next 250 ms reading finds it.
    pb.at = 244;
    await wait(300);
    const jumped = e.renders.slice(before).filter((r) => r.t >= 244);
    expect(jumped[0]).toMatchObject({ t: 244, repaint: true });
    f.ctl.renderMs = 300;
    await wait(2500); // slow renders inside the 3 s after the jump don't count
    expect(styledBroken()).toBe(false);
    await wait(6000); // after it they do
    expect(styledBroken()).toBe(true);
  });

  it('a jump that lands as buffering starts (the clock resyncs that frame) still gets a repaint', async () => {
    const f = fakeFactory();
    const pb = fakePlayback();
    const props = { session: fakeSession().session, order: 2, pb, bridge: bridgeWith('1920,1080'), load: f.load };
    show(props);
    await wait(0);
    const e = f.engines[0];
    e.resolveReady();
    await wait(1000);
    const before = e.renders.length;
    pb.time = pb.at = 300;
    pb.buffering = true;
    show(props);
    await wait(20);
    expect(e.renders[before]).toMatchObject({ t: 300, repaint: true });
  });

  it('buffering stops the clock and the counting; the first 3 s after it resumes do not count', async () => {
    const f = fakeFactory(300);
    const pb = fakePlayback();
    const props = { session: fakeSession().session, order: 2, pb, bridge: bridgeWith('1920,1080'), load: f.load };
    show(props);
    await wait(0);
    const e = f.engines[0];
    e.resolveReady();
    await wait(7000); // slow from the start: would be too slow at 8 s
    pb.buffering = true;
    show(props);
    await wait(500);
    const held = e.renders.length;
    const heldT = e.renders[held - 1].t;
    await wait(1500);
    expect(e.renders).toHaveLength(held); // the clock holds: nothing new to draw
    expect(heldT).toBe(10);
    expect(styledBroken()).toBe(false);
    pb.buffering = false;
    show(props);
    await wait(7900); // counting starts over after a 3 s grace
    expect(styledBroken()).toBe(false);
    await wait(500);
    expect(styledBroken()).toBe(true);
  });

  it('a jump followed by a long buffer: slow renders in the first 3 s after playback resumes do not count', async () => {
    const f = fakeFactory(10);
    const pb = fakePlayback();
    const props = { session: fakeSession().session, order: 2, pb, bridge: bridgeWith('1920,1080'), load: f.load };
    show(props);
    await wait(0);
    f.engines[0].resolveReady();
    await wait(9000); // a full 5 s of fast renders counted
    pb.time = pb.at = 500;
    pb.buffering = true;
    show(props);
    await wait(4000); // longer than the jump's own 3 s grace
    f.ctl.renderMs = 400;
    pb.buffering = false;
    show(props);
    await wait(2900);
    f.ctl.renderMs = 10;
    await wait(2600); // past 5 s of counting, had the slow start counted
    expect(styledBroken()).toBe(false);
  });

  it('slow renders while paused do not count', async () => {
    const f = fakeFactory(300);
    const pb = fakePlayback();
    pb.playing = false;
    const props = { session: fakeSession().session, order: 2, pb, bridge: bridgeWith('1920,1080'), load: f.load };
    show(props);
    await wait(0);
    f.engines[0].resolveReady();
    // Paused, but the position keeps being moved (the bar being dragged): every render is slow.
    for (let i = 1; i <= 40; i++) {
      pb.time = pb.at = 10 + i * 2;
      show(props);
      await wait(300);
    }
    expect(f.engines[0].renders.length).toBeGreaterThan(30);
    expect(styledBroken()).toBe(false);
  });

  it('a jump while paused renders the new spot straight away, with a repaint', async () => {
    const f = fakeFactory();
    const pb = fakePlayback();
    const props = { session: fakeSession().session, order: 2, pb, bridge: bridgeWith('1920,1080'), load: f.load };
    show(props);
    await wait(0);
    const e = f.engines[0];
    e.resolveReady();
    await wait(100);
    pb.playing = false;
    show(props);
    await wait(100);
    const before = e.renders.length;
    pb.time = pb.at = 244;
    show(props);
    await wait(20);
    expect(e.renders.length).toBe(before + 1);
    expect(e.renders[before]).toMatchObject({ t: 244, repaint: true });
    await wait(500);
    expect(e.renders.length).toBe(before + 1);
  });

  it('does nothing without the Android bridge (Samsung)', async () => {
    delete (window as TestWindow).FoxbloomAndroid;
    const f = fakeFactory();
    show({ session: fakeSession().session, order: 2, pb: fakePlayback(), bridge: null, load: f.load });
    await wait(100);
    expect(f.load).not.toHaveBeenCalled();
    expect(canvases()).toHaveLength(0);
  });

  it('does nothing for a picture subtitle track, with subtitles off, or before there is a stream token', async () => {
    const f = fakeFactory();
    const props = { session: fakeSession().session, pb: fakePlayback(), bridge: bridgeWith('1920,1080'), load: f.load };
    show(Object.assign({ order: 4 }, props));
    await wait(10);
    show(Object.assign({ order: null }, props));
    await wait(10);
    show(Object.assign({ order: 2, streamToken: null }, props));
    await wait(10);
    expect(f.load).not.toHaveBeenCalled();
  });
});
