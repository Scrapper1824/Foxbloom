/** Holding OK this long on a tile with a second action (`data-hold`) opens that action instead of the tile's own. */
export const HOLD_MS = 500;
/** After the hold has fired, OK keydowns closer together than this are the key still held down (the remote's repeats). */
const REPEAT_GAP_MS = 700;

export interface OkHold {
  /** An OK keydown on `el` (the focused element). True when handled here: a press on a hold tile, or the held key repeating. */
  down(el: HTMLElement | null): boolean;
  /** OK released: a press shorter than HOLD_MS is the tile's own action (a click). */
  up(): void;
}

/**
 * Press or hold for OK. Elements marked `data-hold` click on release when let go quickly, and get a `FoxHold` event when
 * held. Every other element is left to the caller (clicked on keydown, as before).
 */
export function createOkHold(): OkHold {
  let cur: { el: HTMLElement; timer: number; fired: boolean; last: number } | null = null;
  const end = () => {
    if (cur) window.clearTimeout(cur.timer);
    cur = null;
  };
  return {
    down(el) {
      const now = Date.now();
      if (cur) {
        if (!cur.fired || now - cur.last < REPEAT_GAP_MS) {
          cur.last = now;
          return true;
        }
        end(); // the release never arrived: this is a new press
      }
      if (!el || !el.hasAttribute('data-hold')) return false;
      const h = { el: el, fired: false, last: now, timer: 0 };
      h.timer = window.setTimeout(() => {
        h.fired = true;
        h.last = Date.now();
        el.dispatchEvent(new Event('FoxHold'));
      }, HOLD_MS);
      cur = h;
      return true;
    },
    up() {
      const h = cur;
      end();
      if (h && !h.fired) h.el.click();
    },
  };
}
