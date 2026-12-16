import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { AndroidBridge } from '../../platform';
import type { Session } from '../../session';
import type { PlayInfo } from '../../types';
import type { Playback } from '../usePlayback';
import { createSubClock } from './clock';
import { fitVideo, parseVideoSize, type Rect } from './fit';
import { canUseStyled, loadStyled, markStyledBroken } from './load';
import { createSlowCheck } from './slow';
import type { StyledEngine, StyledFactory } from './types';

/** The page is always 1920x1080 (the Android app scales it to the screen). */
const SCREEN_W = 1920;
const SCREEN_H = 1080;
/** The canvas is drawn at most this high and scaled up by CSS (a TV's memory and speed). */
const MAX_RENDER_H = 720;
/**
 * A worker that never loads leaves the engine waiting forever: not ready this long (ms) after it was made counts as
 * failed. Generous, as getting ready includes the worker fetching every font (anime fonts can be tens of MB over a
 * TV's Wi-Fi). The bundle's own load has its 10 s limit in loadStyled; the subtitle fetch has none (a first,
 * uncached extraction on the server can take a while).
 */
const READY_TIMEOUT_MS = 30000;
/** The video's size is unknown until the stream has started: asked for this often until it is known. */
const SIZE_EVERY_MS = 2000;
/** The playback position this far (s) from the subtitle clock is a jump (a seek), not drift. */
const JUMP_S = 1.5;
/** At most one render per this many ms (~20 fps): animation frames come at 60 Hz, faster than a TV needs to draw. */
const FRAME_MS = 50;
/** A render still in flight this long (ms, two slots) makes the slots it holds up count as skipped; shorter ones don't. */
const STUCK_MS = 2 * FRAME_MS;

export interface StyledArgs {
  session: Session;
  info: PlayInfo;
  /** The subtitle track that is on, null for off. */
  order: number | null;
  streamToken: string | null;
  pb: Playback;
  /** Where the canvas goes: each engine gets a canvas of its own in here (a canvas can be handed to a worker only once). */
  host: RefObject<HTMLElement>;
  bridge: AndroidBridge | null;
  /** The engine bundle; tests give a fake. */
  load?: () => Promise<StyledFactory>;
}

const defaultLoad = () => loadStyled(window, document);

function isText(info: PlayInfo, order: number): boolean {
  const t = info.subtitles.filter((s) => s.order === order)[0];
  return !!(t && t.text);
}

/** Puts the canvas over the picture (page px). */
function place(canvas: HTMLCanvasElement, r: Rect) {
  canvas.style.left = r.x + 'px';
  canvas.style.top = r.y + 'px';
  canvas.style.width = r.w + 'px';
  canvas.style.height = r.h + 'px';
}

/**
 * Styled subtitles (JASSUB, in the Android app only): draws the text subtitle track `order` on a canvas over the
 * picture, at the player's time, at most every 50 ms. `drawing` turns true once the engine has drawn its first
 * frame; until then, and after any failure, the screen shows plain text. Any failure (the bundle, the subtitle fetch, the
 * engine not ready 30 s after it was made, a render) or renders that are too slow switch styled subtitles off for the
 * rest of the app run.
 */
export function useStyledSubtitles(args: StyledArgs): { drawing: boolean } {
  const [drawing, setDrawing] = useState(false);
  const latest = useRef(args);
  latest.current = args;
  const hasToken = args.streamToken !== null;

  useEffect(() => {
    const a = latest.current;
    const order = a.order;
    const token = a.streamToken;
    const bridge = a.bridge;
    if (order === null || token === null || !bridge || !isText(a.info, order) || !canUseStyled(window)) return;
    const session = a.session;
    const base = '/api/play/' + a.info.kind + '/' + a.info.id;
    let live = true;
    let engine: StyledEngine | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let frameId = 0;
    let readyTimer = 0;
    let sizeTimer = 0;
    let rect = fitVideo(SCREEN_W, SCREEN_H, 0, 0);
    const clock = createSubClock(() => latest.current.pb.liveTime());
    const slow = createSlowCheck();
    let running = false;
    let seenTime = NaN;
    /** The position the last frame used, and when: where this frame should be unless the video jumped. */
    let lastT = NaN;
    let lastAt = 0;
    let shownT = NaN;
    let repaint = true;
    let busy = false;
    let renderAt = 0;
    /** When the last frame slot was used: a render started, or a due render was skipped. */
    let lastSlot = -Infinity;
    let drawn = false;

    const stop = () => {
      if (!live) return;
      live = false;
      if (frameId) cancelAnimationFrame(frameId);
      clearTimeout(readyTimer);
      clearInterval(sizeTimer);
      if (engine) {
        try {
          engine.destroy();
        } catch (_e) {
          // gone either way
        }
      }
      if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
      setDrawing(false);
    };
    const fail = () => {
      if (!live) return;
      markStyledBroken();
      stop();
    };

    /** Reads the video's size; true once it is known (the canvas then covers just the picture). */
    const readSize = (): boolean => {
      const s = parseVideoSize(bridge.videoSize());
      if (!(s.w > 0 && s.h > 0)) return false;
      rect = fitVideo(SCREEN_W, SCREEN_H, s.w, s.h);
      if (canvas) place(canvas, rect);
      repaint = true;
      return true;
    };

    const draw = (t: number, at: number) => {
      busy = true;
      renderAt = at;
      shownT = t;
      const rp = repaint;
      repaint = false;
      // Timed from here, not from the frame's start: reading the player's time (a blocking bridge call) is not render time.
      const started = performance.now();
      engine!.render(t, rect.w, rect.h, rp).then(function () {
        busy = false;
        if (!live) return;
        const end = performance.now();
        slow.rendered(end, end - started);
        if (slow.tooSlow()) return fail();
        if (!drawn) {
          drawn = true;
          setDrawing(true);
        }
      }, fail);
    };

    const frame = () => {
      frameId = requestAnimationFrame(frame);
      const at = performance.now();
      const pb = latest.current.pb;
      const on = pb.playing && !pb.buffering;
      // Where the video should be if it didn't jump, judged before this frame reads the player again (a reading or a
      // resync after a seek already gives the new spot, and would hide the jump).
      const expected = lastT + (running ? (at - lastAt) / 1000 : 0);
      if (on !== running) {
        running = on;
        clock.setRunning(on, at);
        slow.counting(on);
        clock.resync(at);
        // The first seconds after playback (re)starts don't count towards too slow.
        if (on) slow.grace(at);
      }
      let t = clock.now(at);
      const moved = pb.time !== seenTime;
      seenTime = pb.time;
      // A position far from where the video should be is a jump: show the new spot now, even while paused.
      if (Math.abs(t - expected) > JUMP_S || (moved && Math.abs(pb.time - expected) > JUMP_S)) {
        clock.resync(at);
        slow.grace(at);
        repaint = true;
        t = clock.now(at);
      }
      lastT = t;
      lastAt = at;
      if (!repaint && t === shownT) return;
      // A render is due once per slot (or straight away for a repaint). A due slot while a render has been in flight
      // over STUCK_MS counts as skipped, once per slot.
      const slotDue = at - lastSlot >= FRAME_MS;
      if (busy) {
        if (!slotDue || at - renderAt <= STUCK_MS) return;
        lastSlot = at;
        slow.skipped(at);
        if (slow.tooSlow()) fail();
        return;
      }
      if (!repaint && !slotDue) return;
      lastSlot = at;
      draw(t, at);
    };

    const start = (factory: StyledFactory, names: string[], subContent: string) => {
      const box = latest.current.host.current;
      if (!box) return stop();
      const fonts = names.map((n) => session.streamUrl(base + '/fonts/' + encodeURIComponent(n), token));
      const c = document.createElement('canvas');
      canvas = c;
      c.className = 'player-styled';
      if (!readSize()) sizeTimer = window.setInterval(() => readSize() && clearInterval(sizeTimer), SIZE_EVERY_MS);
      place(c, rect);
      // The drawing size can only be set before the canvas is handed to the worker; the engine resizes it from then on.
      const scale = Math.min(1, MAX_RENDER_H / rect.h);
      c.width = Math.round(rect.w * scale);
      c.height = Math.round(rect.h * scale);
      box.appendChild(c);
      const e = factory.create({ canvas: c, subContent: subContent, fonts: fonts });
      engine = e;
      readyTimer = window.setTimeout(fail, READY_TIMEOUT_MS);
      e.ready.then(function () {
        if (!live) return;
        clearTimeout(readyTimer);
        slow.grace(performance.now());
        frameId = requestAnimationFrame(frame);
      }, fail);
    };

    const fontList: Promise<string[]> = a.info.hasFonts
      ? session.get<string[]>(base + '/fonts').then(
          (list) => (Array.isArray(list) ? list : []),
          () => [],
        )
      : Promise.resolve([]);
    // The page fetches the .ass itself (the engine gets its text), so the engine's start limit doesn't include the
    // server extracting it. A failed response counts as a failure, not an empty track.
    const subText: Promise<string> = session.fetchFn(session.streamUrl(base + '/subtitle/' + order, token)).then(function (res) {
      if (!res.ok) throw new Error('subtitle ' + res.status);
      return res.text();
    });
    Promise.all<[Promise<StyledFactory>, Promise<string[]>, Promise<string>]>([(a.load || defaultLoad)(), fontList, subText])
      .then(function (got) {
        if (!live) return;
        try {
          start(got[0], got[1], got[2]);
        } catch (_e) {
          fail();
        }
      })
      .then(undefined, fail);
    return stop;
  }, [args.order, hasToken]);

  return { drawing: drawing };
}
