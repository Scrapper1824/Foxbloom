export type Dir = 'up' | 'down' | 'left' | 'right';

const SELECTOR = '[data-focusable]';
const AREA = '[data-scroll-area]';
/** The invite popup: its buttons are reached only by its own key handler (Up from the bar), never by ordinary focus movement. */
const POPUP = '.invite-popup';

const inPopup = (el: Element | null): boolean => !!el && !!el.closest && !!el.closest(POPUP);

/**
 * The element that has the focus ring. Remembered here, not only as a class, because Preact rewrites an element's
 * whole class attribute when its class prop changes (Shift turning on, a menu button becoming current), which wiped
 * the ring and sent the next arrow press back to the first button on the screen.
 */
let remembered: HTMLElement | null = null;
const watched: HTMLElement[] = [];

function watch(root: HTMLElement) {
  if (watched.indexOf(root) >= 0 || typeof MutationObserver === 'undefined') return;
  watched.push(root);
  new MutationObserver(() => {
    if (!remembered) return;
    if (root.contains(remembered)) {
      if (!remembered.classList.contains('focused')) remembered.classList.add('focused');
      return;
    }
    // A redraw took the focused node out and built a new one for the same control (Preact matched a list that arrived
    // late to the box the button was in): the ring goes to the new node, unless something else already has it.
    const key = remembered.getAttribute('data-key');
    if (!key || root.querySelector('.focused')) return;
    const again = root.querySelector<HTMLElement>('[data-key="' + key + '"]');
    if (again && !inPopup(again)) {
      again.classList.add('focused');
      remembered = again;
      again.dispatchEvent(new Event('foxfocus', { bubbles: true }));
    }
  }).observe(root, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });
}

function areaOf(el: Element): HTMLElement | null {
  return el.closest ? (el.closest(AREA) as HTMLElement | null) : null;
}

/**
 * Scrolls a scrolling area (the Home and Library pages) by whole rows: near its top it shows the very top (so the banner
 * above the first buttons isn't cut off); otherwise a row that isn't fully in view is lined up with the area's top, so
 * no half-cut row is left showing above it.
 */
function scrollArea(el: HTMLElement, area: HTMLElement) {
  const a = area.getBoundingClientRect();
  const intoContent = el.getBoundingClientRect().top - a.top + area.scrollTop;
  if (intoContent < area.clientHeight / 2) {
    if (area.scrollTop) area.scrollTop = 0;
    return;
  }
  const part = (el.closest && (el.closest('.row-section') as HTMLElement | null)) || el;
  const r = part.getBoundingClientRect();
  if (r.top < a.top || r.bottom > a.bottom) area.scrollTop += r.top - a.top;
}

/**
 * A title page (Title, Details) scrolls under its floating menu bar. scrollIntoViewIfNeeded counts the part of the page under
 * the bar as visible, so a row reached from below can come to rest hidden behind it: scroll the page back until the row
 * starts just below the bar. (CSS scroll-padding would do this, but Chromium 47 does not have it.)
 */
function clearMenuBar(el: HTMLElement) {
  const page = el.closest && (el.closest('.title-page') as HTMLElement | null);
  if (!page || el.closest('.topbar')) return;
  const bar = page.querySelector('.topbar.over');
  if (!bar) return;
  const under = bar.getBoundingClientRect().bottom - el.getBoundingClientRect().top;
  if (under > 0) page.scrollTop -= under;
  // The page runs to the bottom edge of the screen: keep the row's focus ring (4px glow) off that edge too.
  const pr = page.getBoundingClientRect();
  const past = el.getBoundingClientRect().bottom - (pr.bottom - RING_CLEARANCE);
  if (pr.height > 0 && past > 0) page.scrollTop += past;
}
const RING_CLEARANCE = 12;

/** Puts the focus ring on el. Tells listeners (the tile rows) with a bubbling 'foxfocus' event so they can slide their window. */
export function focusElement(el: HTMLElement, root: HTMLElement) {
  const old = root.querySelectorAll('.focused');
  for (let i = 0; i < old.length; i++) old[i].classList.remove('focused');
  el.classList.add('focused');
  remembered = el;
  watch(root);
  // Not scrollIntoView({ block: 'nearest' }): Chromium before 61 reads the options object as `true` (align to top), so
  // every move would jump. scrollIntoViewIfNeeded(false) scrolls only when el is out of view, and as little as needed.
  const s = el as HTMLElement & { scrollIntoViewIfNeeded?: (center?: boolean) => void };
  const area = areaOf(el);
  if (area) scrollArea(el, area);
  else {
    if (typeof s.scrollIntoViewIfNeeded === 'function') s.scrollIntoViewIfNeeded(false);
    clearMenuBar(el);
  }
  el.dispatchEvent(new Event('foxfocus', { bubbles: true }));
}
const setFocused = focusElement;

/** Focuses the first focusable element under root (in document order). */
export function focusFirst(root: HTMLElement): HTMLElement | null {
  const all = root.querySelectorAll<HTMLElement>(SELECTOR);
  let el: HTMLElement | null = null;
  for (let i = 0; i < all.length && !el; i++) if (!inPopup(all[i])) el = all[i];
  if (!el) return null;
  setFocused(el, root);
  return el;
}

/** The direct child of the scrolling area that holds el (a pane: Search's keyboard side, its results side, a row, a banner). */
function paneOf(el: HTMLElement, area: HTMLElement): HTMLElement | null {
  let p: HTMLElement | null = el;
  while (p && p.parentElement !== area) p = p.parentElement;
  return p;
}

/**
 * Moves the focus ring to the nearest focusable whose box lies in the given direction: distance along that axis
 * plus twice the offset across it, so straight-line neighbours win. Returns null (focus stays) when nothing is there.
 */
export function moveFocus(dir: Dir, root: HTMLElement): HTMLElement | null {
  const marked = root.querySelector<HTMLElement>(SELECTOR + '.focused');
  const current = marked || (remembered && root.contains(remembered) ? remembered : null);
  if (!current) return focusFirst(root);
  // The popup is a world of its own: from inside it only its own buttons are reachable (Left and Right between them), and
  // from anywhere else its buttons are not (Up from the bar gets there through the popup's own key handler).
  const inside = inPopup(current);
  const items = (Array.prototype.slice.call(root.querySelectorAll(SELECTOR)) as HTMLElement[]).filter((el) => inPopup(el) === inside);
  // Leaving the menu bar downward goes to the first control of the page (top-most, then left-most), not to whatever is
  // geometrically nearest: on Discover that is the banner's first button, not Filters beside it.
  const bar = current.closest ? (current.closest('.topbar') as HTMLElement | null) : null;
  if (dir === 'down' && bar) {
    const barBottom = bar.getBoundingClientRect().bottom;
    let first: HTMLElement | null = null;
    let fr: DOMRect | null = null;
    for (const el of items) {
      if (bar.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom <= barBottom) continue; // scrolled up behind the bar
      // Clipped out of view: a pre-rendered row above the clip box (it starts above the bar's bottom), or a tile slid off an edge.
      if (r.top < barBottom - 8 || r.left < 0 || r.right > window.innerWidth) continue;
      // Boxes in one row can differ a few pixels in height; treat tops within 8px as the same line.
      if (!fr || r.top < fr.top - 8 || (Math.abs(r.top - fr.top) <= 8 && r.left < fr.left)) {
        first = el;
        fr = r;
      }
    }
    if (first) {
      setFocused(first, root);
      return first;
    }
  }
  // Up and down stay inside the current scrolling area while it has something that way: its top part may be scrolled
  // out of sight, and the menu bar above it would otherwise look nearer than the area's own first buttons.
  // Left and right never leave the area: a row scrolled up under the menu bar sits within a pixel of it, and a menu button
  // to its right would otherwise beat the next tile.
  const area = areaOf(current);
  const sideways = dir === 'left' || dir === 'right';
  // A row marked data-hrow keeps Left and Right to itself (an episode's buttons never hand the focus to another episode).
  const hrow = sideways && current.closest ? (current.closest('[data-hrow]') as HTMLElement | null) : null;
  const c = current.getBoundingClientRect();
  const cx = (c.left + c.right) / 2;
  const cy = (c.top + c.bottom) / 2;
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  // Second round, only inside an area and only sideways: nothing shares the line, so take the nearest element of a pane that
  // sits beside this one (Search: keyboard and results). Panes stacked in one column (a banner above rows) never qualify,
  // so a lone button still cannot hand the focus to a tile below it, and the area still bounds the search.
  const myPane = area ? paneOf(current, area) : null;
  const myPaneBox = myPane ? myPane.getBoundingClientRect() : null;
  for (let round = 0; round < 2 && !best; round++) {
  if (round === 1 && !(area && sideways)) break;
  for (let pass = area ? 0 : 1; pass < 2 && !best && !(pass === 1 && area && sideways); pass++) {
    const stayIn = pass === 0 ? area : null;
    for (const el of items) {
    if (el === current) continue;
    if (stayIn && !stayIn.contains(el)) continue;
    if (hrow && !hrow.contains(el)) continue;
    // A small corner button (a profile's ⋯) is reached with Up and Down only, so Left and Right go tile to tile.
    if (sideways && el.hasAttribute('data-vonly')) continue;
    // Left and Right inside the menu bar stay in it: at its ends they do nothing, rather than reaching a page button.
    if (sideways && bar && !bar.contains(el)) continue;
    if (round === 1) {
      const p = paneOf(el, area!);
      if (!p || p === myPane || !myPaneBox) continue;
      const pb = p.getBoundingClientRect();
      if (pb.left < myPaneBox.right && pb.right > myPaneBox.left) continue;
    }
    const r = el.getBoundingClientRect();
    const x = (r.left + r.right) / 2;
    const y = (r.top + r.bottom) / 2;
    let primary: number;
    let cross: number;
    // How far apart the two boxes are across the move: 0 when they overlap at all. A key half under the current one
    // (the staggered keyboard rows) counts as straight ahead; otherwise the aligned key two rows down would win.
    const gapX = Math.max(0, Math.max(r.left, c.left) - Math.min(r.right, c.right));
    const gapY = Math.max(0, Math.max(r.top, c.top) - Math.min(r.bottom, c.bottom));
    let centre: number;
    // Inside a scrolling area, Left and Right only reach what shares a line with the current box: a lone button above a row
    // must not hand the focus to a tile in the row below.
    if (round === 0 && area && sideways && gapY > 0) continue;
    if (dir === 'right') {
      if (x <= cx) continue;
      primary = r.left - c.right;
      cross = gapY;
      centre = Math.abs(y - cy);
    } else if (dir === 'left') {
      if (x >= cx) continue;
      primary = c.left - r.right;
      cross = gapY;
      centre = Math.abs(y - cy);
    } else if (dir === 'down') {
      if (y <= cy) continue;
      primary = r.top - c.bottom;
      cross = gapX;
      centre = Math.abs(x - cx);
    } else {
      if (y >= cy) continue;
      primary = c.top - r.bottom;
      cross = gapX;
      centre = Math.abs(x - cx);
    }
    // Centre offset only breaks ties between boxes that are equally near (e.g. two keys each half under this one).
    const score = Math.max(primary, 0) + 2 * cross + centre / 1000;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
    }
  }
  }
  if (!best) return null;
  setFocused(best, root);
  return best;
}
