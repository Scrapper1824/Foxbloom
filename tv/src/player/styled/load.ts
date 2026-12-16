import { androidBridge, type AndroidBridge } from '../../platform';
import type { StyledFactory } from './types';

/** The window as the styled engine sees it: the features JASSUB needs and the factory its bundle announces. */
type StyledWindow = Window & {
  WebAssembly?: unknown;
  OffscreenCanvas?: unknown;
  HTMLCanvasElement: { prototype: { transferControlToOffscreen?: unknown } };
  __foxbloomStyled?: StyledFactory;
};

const EVENT = 'foxbloom-styled';

let broken = false;
let loading: Promise<StyledFactory> | null = null;

/** True once styled subtitles failed or were too slow; they stay off for the rest of the app run. */
export function styledBroken(): boolean {
  return broken;
}

/** Switches styled subtitles off for the rest of the app run (the player falls back to plain text). */
export function markStyledBroken(): void {
  broken = true;
}

/** JASSUB draws in a worker: it needs WebAssembly and a canvas that can be handed over as an OffscreenCanvas. */
function hasFeatures(win: StyledWindow): boolean {
  return !!(win.WebAssembly && win.OffscreenCanvas && win.HTMLCanvasElement && win.HTMLCanvasElement.prototype.transferControlToOffscreen);
}

/** Styled subtitles only inside the Android app (Samsung stays on plain text), with the features, and not broken. */
export function canUseStyled(win: Window): boolean {
  return !broken && !!androidBridge(win as unknown as { FoxbloomAndroid?: AndroidBridge }) && hasFeatures(win as StyledWindow);
}

/**
 * Loads the modern styled-subtitle bundle by injecting `<script type="module" src>`; it announces itself by setting
 * `window.__foxbloomStyled` and dispatching `foxbloom-styled`. Loads once per app run: later calls get the same
 * promise, a failed load included (no retry). Rejects when the features are missing (nothing is injected), the script
 * fails to load, or nothing is announced within `timeoutMs`.
 */
export function loadStyled(win: Window, doc: Document, src?: string, timeoutMs?: number): Promise<StyledFactory> {
  if (loading) return loading;
  const w = win as StyledWindow;
  loading = new Promise<StyledFactory>(function (resolve, reject) {
    if (!hasFeatures(w)) {
      reject(new Error('styled subtitles are not supported here'));
      return;
    }
    const script = doc.createElement('script');
    let timer: ReturnType<typeof setTimeout> | null = null;
    function settle() {
      w.removeEventListener(EVENT, onReady);
      script.removeEventListener('error', onError);
      if (timer !== null) clearTimeout(timer);
      timer = null;
    }
    function onReady() {
      settle();
      if (w.__foxbloomStyled) resolve(w.__foxbloomStyled);
      else reject(new Error('the styled engine announced itself without a factory'));
    }
    function onError() {
      settle();
      reject(new Error('the styled engine failed to load'));
    }
    w.addEventListener(EVENT, onReady);
    script.addEventListener('error', onError);
    timer = setTimeout(function () {
      settle();
      reject(new Error('the styled engine did not start in time'));
    }, timeoutMs === undefined ? 10000 : timeoutMs);
    script.type = 'module';
    script.src = src === undefined ? 'styled/engine.js' : src;
    (doc.head || doc.body).appendChild(script);
  });
  return loading;
}

/** Test-only: forgets the cached load and the broken flag so each test starts from a fresh app run. */
export function resetStyledForTests(): void {
  broken = false;
  loading = null;
}
