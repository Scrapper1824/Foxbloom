import { beforeEach, describe, expect, it } from 'vitest';
import { focusElement, focusFirst, moveFocus } from './focus';

/** A 3x3 grid of 100px boxes with 20px gaps; box ids are "r-c". */
function grid(): HTMLElement {
  const root = document.createElement('div');
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const el = document.createElement('div');
      el.id = 'b' + r + c;
      el.setAttribute('data-focusable', '');
      const left = c * 120;
      const top = r * 120;
      el.getBoundingClientRect = () => ({ left, top, right: left + 100, bottom: top + 100, width: 100, height: 100, x: left, y: top, toJSON() {} }) as DOMRect;
      el.scrollIntoView = () => {};
      root.appendChild(el);
    }
  }
  document.body.innerHTML = '';
  document.body.appendChild(root);
  return root;
}

describe('focusElement scrolling', () => {
  it('uses scrollIntoViewIfNeeded(false) and never scrollIntoView (Chromium 47 reads its options object as true)', () => {
    const root = document.createElement('div');
    const el = document.createElement('div') as HTMLElement & { scrollIntoViewIfNeeded?: (center?: boolean) => void };
    root.appendChild(el);
    const calls: string[] = [];
    el.scrollIntoView = () => calls.push('scrollIntoView');
    el.scrollIntoViewIfNeeded = (center?: boolean) => calls.push('ifNeeded ' + center);
    focusElement(el, root);
    expect(calls).toEqual(['ifNeeded false']);
  });

  it('skips scrolling when scrollIntoViewIfNeeded is missing', () => {
    const root = document.createElement('div');
    const el = document.createElement('div');
    root.appendChild(el);
    const calls: string[] = [];
    el.scrollIntoView = () => calls.push('scrollIntoView');
    focusElement(el, root);
    expect(calls).toEqual([]);
    expect(el.classList.contains('focused')).toBe(true);
  });
});

describe('focus', () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = grid();
  });

  it('focusFirst focuses the first focusable and marks it', () => {
    expect(focusFirst(root)!.id).toBe('b00');
    expect(root.querySelectorAll('.focused').length).toBe(1);
  });

  it('moves right and down to the nearest neighbour', () => {
    focusFirst(root);
    expect(moveFocus('right', root)!.id).toBe('b01');
    expect(moveFocus('down', root)!.id).toBe('b11');
    expect(root.querySelectorAll('.focused').length).toBe(1);
    expect(root.querySelector('#b11')!.classList.contains('focused')).toBe(true);
  });

  it('down on a keyboard with a half-key offset row goes to the next row, not the aligned one after it', () => {
    // Like the on-screen keyboard: rows 0 and 2 have keys at x = 0, 84, 168…; row 1 is offset by half a key (42).
    const kb = document.createElement('div');
    const add = (id: string, left: number, top: number) => {
      const el = document.createElement('div');
      el.id = id;
      el.setAttribute('data-focusable', '');
      el.getBoundingClientRect = () => ({ left, top, right: left + 76, bottom: top + 64, width: 76, height: 64, x: left, y: top, toJSON() {} }) as DOMRect;
      kb.appendChild(el);
    };
    for (let c = 0; c < 4; c++) add('q' + c, c * 84, 0);
    for (let c = 0; c < 3; c++) add('a' + c, 42 + c * 84, 80);
    for (let c = 0; c < 4; c++) add('z' + c, c * 84, 160);
    document.body.innerHTML = '';
    document.body.appendChild(kb);
    focusElement(kb.querySelector('#q1') as HTMLElement, kb);
    expect(moveFocus('down', kb)!.id).toBe('a0');
    expect(moveFocus('down', kb)!.id).toMatch(/^z[01]$/);
    expect(moveFocus('up', kb)!.id).toMatch(/^a/);
    expect(moveFocus('up', kb)!.id).toMatch(/^q/);
  });

  it('keeps the focus ring when a re-render rewrites the class (e.g. Shift turning on)', async () => {
    focusFirst(root);
    moveFocus('right', root);
    const el = root.querySelector('#b01') as HTMLElement;
    el.className = 'key on'; // what Preact does when the class prop changes
    await Promise.resolve();
    expect(el.classList.contains('focused')).toBe(true);
    expect(moveFocus('down', root)!.id).toBe('b11');
  });

  it('moves from the remembered element even before the ring is put back', () => {
    focusFirst(root);
    moveFocus('right', root);
    (root.querySelector('#b01') as HTMLElement).className = '';
    expect(moveFocus('right', root)!.id).toBe('b02');
  });

  it('Up stays inside a scrolling area until its top, then leaves it', () => {
    // A menu bar at y=0, and a scrolled area whose first item has scrolled above the menu (y = -300).
    const page = document.createElement('div');
    const box = (id: string, left: number, top: number, parent: HTMLElement) => {
      const el = document.createElement('div');
      el.id = id;
      el.setAttribute('data-focusable', '');
      el.getBoundingClientRect = () => ({ left, top, right: left + 100, bottom: top + 60, width: 100, height: 60, x: left, y: top, toJSON() {} }) as DOMRect;
      parent.appendChild(el);
    };
    box('menu', 0, 0, page);
    const area = document.createElement('div');
    area.setAttribute('data-scroll-area', '');
    page.appendChild(area);
    box('hero', 0, -300, area);
    box('row', 0, 200, area);
    document.body.innerHTML = '';
    document.body.appendChild(page);
    focusElement(page.querySelector('#row') as HTMLElement, page);
    const hero = moveFocus('up', page)!;
    expect(hero.id).toBe('hero');
    // The area scrolls to show it, below the menu bar.
    hero.getBoundingClientRect = () => ({ left: 0, top: 100, right: 100, bottom: 160, width: 100, height: 60, x: 0, y: 100, toJSON() {} }) as DOMRect;
    expect(moveFocus('up', page)!.id).toBe('menu');
  });

  it('scrolls a scrolling area back to its top when the focus reaches its first part', () => {
    const area = document.createElement('div');
    area.setAttribute('data-scroll-area', '');
    Object.defineProperty(area, 'clientHeight', { value: 800 });
    area.getBoundingClientRect = () => ({ left: 0, top: 100, right: 1000, bottom: 900, width: 1000, height: 800, x: 0, y: 100, toJSON() {} }) as DOMRect;
    const el = document.createElement('div');
    el.setAttribute('data-focusable', '');
    // Its top is 60px above the area's visible top while the area is scrolled 300px: 240px into the content.
    el.getBoundingClientRect = () => ({ left: 0, top: 40, right: 100, bottom: 100, width: 100, height: 60, x: 0, y: 40, toJSON() {} }) as DOMRect;
    area.appendChild(el);
    document.body.innerHTML = '';
    document.body.appendChild(area);
    area.scrollTop = 300;
    focusElement(el, area);
    expect(area.scrollTop).toBe(0);
  });

  it('a row that is not fully in view scrolls to the top of the area, leaving no half-cut row above it', () => {
    const area = document.createElement('div');
    area.setAttribute('data-scroll-area', '');
    Object.defineProperty(area, 'clientHeight', { value: 800 });
    area.getBoundingClientRect = () => ({ left: 0, top: 100, right: 1000, bottom: 900, width: 1000, height: 800, x: 0, y: 100, toJSON() {} }) as DOMRect;
    const section = document.createElement('section');
    section.className = 'row-section';
    // 1200px into the content while scrolled 600: its top is at 700 on screen, its bottom (1150) below the area.
    section.getBoundingClientRect = () => ({ left: 0, top: 700, right: 1000, bottom: 1150, width: 1000, height: 450, x: 0, y: 700, toJSON() {} }) as DOMRect;
    const el = document.createElement('div');
    el.setAttribute('data-focusable', '');
    el.getBoundingClientRect = () => ({ left: 0, top: 750, right: 200, bottom: 1100, width: 200, height: 350, x: 0, y: 750, toJSON() {} }) as DOMRect;
    section.appendChild(el);
    area.appendChild(section);
    document.body.innerHTML = '';
    document.body.appendChild(area);
    area.scrollTop = 600;
    focusElement(el, area);
    expect(area.scrollTop).toBe(1200);
  });

  it('returns null from the last column going right and keeps the focus', () => {
    focusFirst(root);
    moveFocus('right', root);
    moveFocus('right', root);
    expect(moveFocus('right', root)).toBeNull();
    expect(root.querySelector('.focused')!.id).toBe('b02');
  });

  it('Left and Right stay inside a scrolling area, even when a menu button sits right above the row', () => {
    const page = document.createElement('div');
    const box = (id: string, left: number, top: number, parent: HTMLElement) => {
      const el = document.createElement('div');
      el.id = id;
      el.setAttribute('data-focusable', '');
      el.getBoundingClientRect = () => ({ left, top, right: left + 200, bottom: top + 60, width: 200, height: 60, x: left, y: top, toJSON() {} }) as DOMRect;
      parent.appendChild(el);
    };
    // The menu button ends at y=60; the row is scrolled up to touch it (top = 61).
    box('menu', 300, 0, page);
    const area = document.createElement('div');
    area.setAttribute('data-scroll-area', '');
    page.appendChild(area);
    box('t1', 100, 61, area);
    box('t2', 324, 61, area);
    document.body.innerHTML = '';
    document.body.appendChild(page);
    focusElement(page.querySelector('#t1') as HTMLElement, page);
    expect(moveFocus('right', page)!.id).toBe('t2');
    expect(moveFocus('right', page)).toBeNull();
    expect(page.querySelector('.focused')!.id).toBe('t2');
    expect(moveFocus('up', page)!.id).toBe('menu');
  });

  const rect = (left: number, top: number, w: number, h: number) => () => ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top, toJSON() {} }) as DOMRect;
  const pane = (area: HTMLElement, left: number, top: number, w: number, h: number) => {
    const p = document.createElement('div');
    p.getBoundingClientRect = rect(left, top, w, h);
    area.appendChild(p);
    return p;
  };
  const key = (parent: HTMLElement, id: string, left: number, top: number, w = 100, h = 60) => {
    const el = document.createElement('div');
    el.id = id;
    el.setAttribute('data-focusable', '');
    el.getBoundingClientRect = rect(left, top, w, h);
    parent.appendChild(el);
  };

  it('Right inside a scrolling area does not drop from a lone button into the row below (panes stacked in one column)', () => {
    const area = document.createElement('div');
    area.setAttribute('data-scroll-area', '');
    key(pane(area, 0, 100, 1000, 100), 'info', 100, 100);
    key(pane(area, 0, 300, 1000, 300), 'tile', 300, 300);
    document.body.innerHTML = '';
    document.body.appendChild(area);
    focusElement(area.querySelector('#info') as HTMLElement, area);
    expect(moveFocus('right', area)).toBeNull();
    expect(area.querySelector('.focused')!.id).toBe('info');
    expect(moveFocus('down', area)!.id).toBe('tile');
  });

  describe('side-by-side panes in one area (Search)', () => {
    // Left pane: keyboard rows at y 100 and 700. Right pane: result rows at y 100 and 1000 (below every key).
    const build = () => {
      const area = document.createElement('div');
      area.setAttribute('data-scroll-area', '');
      const left = pane(area, 0, 0, 500, 800);
      const right = pane(area, 600, 0, 600, 1200);
      key(left, 'k1', 100, 100);
      key(left, 'k2', 100, 700);
      key(right, 'r1', 700, 100);
      key(right, 'r2', 700, 1000, 100, 100); // a lower result row, below every key
      document.body.innerHTML = '';
      document.body.appendChild(area);
      return area;
    };
    it('Left from a lower result row reaches the keyboard', () => {
      const area = build();
      focusElement(area.querySelector('#r2') as HTMLElement, area);
      expect(moveFocus('left', area)!.id).toBe('k2');
    });
    it('Right from a keyboard row with nothing on its line reaches the results', () => {
      const area = build();
      focusElement(area.querySelector('#k2') as HTMLElement, area);
      expect(moveFocus('right', area)!.id).toBe('r2'); // the nearer of the two result rows
    });
    it('still prefers the same line when there is one', () => {
      const area = build();
      focusElement(area.querySelector('#k1') as HTMLElement, area);
      expect(moveFocus('right', area)!.id).toBe('r1');
    });
  });
});

describe('focusElement under the floating menu bar of a title page', () => {
  const box = (top: number, bottom: number) => () => ({ left: 0, right: 100, top, bottom, width: 100, height: bottom - top, x: 0, y: top, toJSON() {} }) as DOMRect;
  const setup = (rowTop: number) => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="title-page"><header class="topbar over"><button data-focusable class="nav-btn"></button></header><div class="title-body"><button data-focusable class="episode"></button></div></div>';
    const page = root.querySelector('.title-page') as HTMLElement;
    page.scrollTop = 500;
    (root.querySelector('.topbar') as HTMLElement).getBoundingClientRect = box(0, 123);
    const row = root.querySelector('.episode') as HTMLElement;
    row.getBoundingClientRect = box(rowTop, rowTop + 60);
    (row as any).scrollIntoViewIfNeeded = () => {};
    document.body.innerHTML = '';
    document.body.appendChild(root);
    return { root, page, row };
  };
  it('scrolls a row that came to rest under the bar down, so it ends up just below the bar', () => {
    const { root, page, row } = setup(54);
    focusElement(row, root);
    expect(page.scrollTop).toBe(500 - (123 - 54));
  });
  it('leaves a row that is already below the bar alone', () => {
    const { root, page, row } = setup(200);
    focusElement(row, root);
    expect(page.scrollTop).toBe(500);
  });
  it('does not scroll for the menu buttons themselves', () => {
    const { root, page } = setup(200);
    focusElement(root.querySelector('.nav-btn') as HTMLElement, root);
    expect(page.scrollTop).toBe(500);
  });
});

describe('a row at the bottom of a title page', () => {
  it('is scrolled up a little so its focus ring does not touch the bottom edge of the screen', () => {
    document.body.innerHTML = '<div id="root" class="title-page"><header class="topbar over"></header><button data-focusable id="ep"></button></div>';
    const page = document.getElementById('root') as HTMLElement;
    const rect = (top: number, bottom: number) => ({ left: 0, top, right: 100, bottom, width: 100, height: bottom - top, x: 0, y: top, toJSON() {} }) as DOMRect;
    page.getBoundingClientRect = () => rect(54, 1080);
    (page.querySelector('.topbar') as HTMLElement).getBoundingClientRect = () => rect(0, 123);
    const ep = document.getElementById('ep') as HTMLElement;
    ep.getBoundingClientRect = () => rect(1015, 1080);
    (ep as any).scrollIntoViewIfNeeded = () => {};
    focusElement(ep, page);
    expect(page.scrollTop).toBe(12);
  });
});

describe('Down from the menu bar', () => {
  /** A menu bar with two buttons over a banner button pair and a wider bar below, boxes set by hand. */
  function page(): { root: HTMLElement; ids: Record<string, HTMLElement> } {
    document.body.innerHTML =
      '<div id="root"><header class="topbar"><button data-focusable id="menu1"></button><button data-focusable id="menu2"></button></header>' +
      '<div data-scroll-area><section><button data-focusable id="hero"></button><button data-focusable id="info"></button></section>' +
      '<div><button data-focusable id="filters"></button></div></div></div>';
    const box = (id: string, l: number, t: number, w: number, h: number) => {
      const el = document.getElementById(id) as HTMLElement;
      el.getBoundingClientRect = () => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON() {} }) as DOMRect;
      el.scrollIntoView = () => {};
      return el;
    };
    const ids = {
      menu1: box('menu1', 200, 60, 100, 60),
      menu2: box('menu2', 700, 60, 170, 60),
      hero: box('hero', 192, 447, 200, 72),
      info: box('info', 410, 447, 72, 72),
      filters: box('filters', 690, 628, 170, 76),
    };
    return { root: document.getElementById('root') as HTMLElement, ids };
  }
  it('goes to the first control of the page (top-most, then left-most) even when another one is nearer', () => {
    const { root, ids } = page();
    focusElement(ids.menu2, root);
    expect(moveFocus('down', root)!.id).toBe('hero');
  });
  it('leaves every other move alone: Up from Filters still reaches the banner by distance, and Left/Right in the bar work as before', () => {
    const { root, ids } = page();
    focusElement(ids.filters, root);
    expect(moveFocus('up', root)!.id).toBe('info');
    focusElement(ids.menu1, root);
    expect(moveFocus('right', root)!.id).toBe('menu2');
  });
  it('skips controls that are scrolled up behind the bar', () => {
    const { root, ids } = page();
    ['hero', 'info'].forEach((k) => {
      ids[k as 'hero' | 'info'].getBoundingClientRect = () => ({ left: 192, top: -300, right: 392, bottom: -228, width: 200, height: 72, x: 192, y: -300, toJSON() {} }) as DOMRect;
    });
    ids.menu1.parentElement!.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1920, bottom: 123, width: 1920, height: 123, x: 0, y: 0, toJSON() {} }) as DOMRect;
    focusElement(ids.menu2, root);
    expect(moveFocus('down', root)!.id).toBe('filters');
  });
  it('skips controls clipped out of view: just above the clip box (a pre-rendered row), off the left edge, or past the right edge', () => {
    const { root, ids } = page();
    const at = (id: string, l: number, t: number) => {
      ids[id as 'hero'].getBoundingClientRect = () => ({ left: l, top: t, right: l + 200, bottom: t + 72, width: 200, height: 72, x: l, y: t, toJSON() {} }) as DOMRect;
    };
    ids.menu1.parentElement!.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1920, bottom: 123, width: 1920, height: 123, x: 0, y: 0, toJSON() {} }) as DOMRect;
    ids.menu1.getBoundingClientRect = () => ({ left: 200, top: 60, right: 300, bottom: 120, width: 100, height: 60, x: 200, y: 60, toJSON() {} }) as DOMRect;
    // hero: pre-rendered above the clip box (its bottom is below the bar's, its top is above it); info: slid off the left; filters: off the right.
    at('hero', 192, 100);
    at('info', -80, 200);
    at('filters', window.innerWidth - 50, 300);
    const stray = document.createElement('button');
    stray.setAttribute('data-focusable', '');
    stray.id = 'ok';
    stray.getBoundingClientRect = () => ({ left: 400, top: 500, right: 600, bottom: 572, width: 200, height: 72, x: 400, y: 500, toJSON() {} }) as DOMRect;
    (stray as any).scrollIntoView = () => {};
    root.querySelector('[data-scroll-area]')!.appendChild(stray);
    focusElement(ids.menu2, root);
    expect(moveFocus('down', root)!.id).toBe('ok');
  });
});

describe('Left and Right in the menu bar', () => {
  const box = (l: number, t: number, w: number, h: number) => () => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON() {} }) as DOMRect;
  function bar() {
    document.body.innerHTML =
      '<div id="root"><header class="topbar"><button data-focusable id="home"></button><button data-focusable id="profile"></button></header>' +
      '<div class="body"><button data-focusable id="beside"></button><button data-focusable id="after"></button></div></div>';
    const root = document.getElementById('root')!;
    const el = (id: string) => document.getElementById(id)!;
    el('home').getBoundingClientRect = box(100, 20, 100, 60);
    el('profile').getBoundingClientRect = box(1500, 20, 100, 60);
    // Page buttons on the same line as the bar (a scrolled page's top) and off to its right and left.
    el('beside').getBoundingClientRect = box(20, 30, 60, 40);
    el('after').getBoundingClientRect = box(1700, 30, 60, 40);
    document.querySelectorAll('[data-focusable]').forEach((b) => ((b as any).scrollIntoView = () => {}));
    return { root, el };
  }
  it('Right on the last menu button stays put', () => {
    const { root, el } = bar();
    focusElement(el('profile'), root);
    expect(moveFocus('right', root)).toBeNull();
    expect(el('profile').classList.contains('focused')).toBe(true);
  });
  it('Left on the first menu button stays put', () => {
    const { root, el } = bar();
    focusElement(el('home'), root);
    expect(moveFocus('left', root)).toBeNull();
    expect(el('home').classList.contains('focused')).toBe(true);
  });
  it('still moves between menu buttons', () => {
    const { root, el } = bar();
    focusElement(el('home'), root);
    expect(moveFocus('right', root)!.id).toBe('profile');
  });
  it('Right from a menu button never lands on a page button, even a scrolled page that sits beside it', () => {
    const { root, el } = bar();
    focusElement(el('profile'), root);
    expect(moveFocus('right', root)).toBeNull();
    expect(root.querySelector('.body .focused')).toBeNull();
  });
});

describe('focus and the invite popup', () => {
  const box = (el: HTMLElement, left: number, top: number, w = 100, h = 50) => {
    el.setAttribute('data-focusable', '');
    el.getBoundingClientRect = () => ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top, toJSON() {} }) as DOMRect;
    el.scrollIntoView = () => {};
    return el;
  };
  /** A menu bar on top, a page button at y 400, and the popup (two buttons) fixed beside the bar at y 150. */
  function screenWithPopup() {
    const root = document.createElement('div');
    const bar = document.createElement('header');
    bar.className = 'topbar';
    bar.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 80, width: 1000, height: 80, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const nav = box(document.createElement('button'), 700, 10);
    nav.id = 'nav';
    bar.appendChild(nav);
    const popup = document.createElement('div');
    popup.className = 'invite-popup';
    const join = box(document.createElement('button'), 600, 150);
    join.id = 'join';
    const dismiss = box(document.createElement('button'), 720, 150);
    dismiss.id = 'dismiss';
    popup.appendChild(join);
    popup.appendChild(dismiss);
    const page = box(document.createElement('button'), 100, 400);
    page.id = 'page';
    const left = box(document.createElement('button'), 300, 300);
    left.id = 'left';
    // The popup comes first in document order, like the overlay does not, but a screen may render it anywhere.
    root.appendChild(popup);
    root.appendChild(bar);
    root.appendChild(left);
    root.appendChild(page);
    document.body.innerHTML = '';
    document.body.appendChild(root);
    return { root, nav, join, dismiss, page, left };
  }

  it('Down from the menu bar goes to the page, not to the popup that hangs below it', () => {
    const s = screenWithPopup();
    focusElement(s.nav, s.root);
    const got = moveFocus('down', s.root);
    expect(got && got.id).toBe('left');
    expect(s.join.classList.contains('focused')).toBe(false);
  });

  it('focusFirst skips the popup', () => {
    const s = screenWithPopup();
    expect(focusFirst(s.root)!.id).toBe('nav');
  });

  it('with nothing focused, moving does not land on the popup', () => {
    const s = screenWithPopup();
    document.querySelectorAll('.focused').forEach((e) => e.classList.remove('focused'));
    const got = moveFocus('down', s.root);
    expect(got && got.id).toBe('nav');
  });

  it('Left and Right inside the popup move between its two buttons and never leave it', () => {
    const s = screenWithPopup();
    focusElement(s.join, s.root);
    expect(moveFocus('left', s.root)).toBeNull(); // nothing to the left inside the popup: the page button stays out of reach
    expect(s.join.classList.contains('focused')).toBe(true);
    expect(moveFocus('right', s.root)!.id).toBe('dismiss');
    expect(moveFocus('right', s.root)).toBeNull();
    expect(moveFocus('left', s.root)!.id).toBe('join');
  });

  it('a page button is not reachable from the popup by Up or Down either', () => {
    const s = screenWithPopup();
    focusElement(s.join, s.root);
    expect(moveFocus('down', s.root)).toBeNull();
    expect(moveFocus('up', s.root)).toBeNull();
  });
});

describe('focus survives a redraw that swaps the focused node', () => {
  it('moves the ring to the new node with the same data-key when the old one is taken out', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>Loading…</p><div class="actions"><button data-focusable data-key="user:add">Add user</button></div>';
    document.body.appendChild(root);
    focusElement(root.querySelector<HTMLElement>('[data-key="user:add"]')!, root);
    // Preact reuses the actions box for the list and builds a new Add user button after it.
    root.innerHTML = '<div class="list"><button data-focusable data-key="user:1:adult">18+</button></div><div class="actions"><button data-focusable data-key="user:add">Add user</button></div>';
    await Promise.resolve();
    await Promise.resolve();
    expect(root.querySelector('.focused')!.getAttribute('data-key')).toBe('user:add');
    root.remove();
  });
});

describe('buttons reached only with Up and Down', () => {
  it('skips a data-vonly button when moving sideways, but Up still reaches it and sideways from it still works', () => {
    const root = grid();
    // A small "more" button in the top-right corner of b00, nearer to b00 than b01 is.
    const more = document.createElement('div');
    more.id = 'more';
    more.setAttribute('data-focusable', '');
    more.setAttribute('data-vonly', '');
    more.getBoundingClientRect = () => ({ left: 70, top: 5, right: 95, bottom: 30, width: 25, height: 25, x: 70, y: 5, toJSON() {} }) as DOMRect;
    more.scrollIntoView = () => {};
    root.appendChild(more);
    focusElement(document.getElementById('b00')!, root);
    expect(moveFocus('right', root)!.id).toBe('b01');
    focusElement(document.getElementById('b00')!, root);
    expect(moveFocus('up', root)!.id).toBe('more');
    expect(moveFocus('right', root)!.id).toBe('b01');
  });
});
