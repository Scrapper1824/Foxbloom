import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/styles.css', 'utf8');

describe('styles.css', () => {
  it('uses the new palette and none of the old', () => {
    expect(css).toContain('#07070a');
    expect(css).toContain('#ff5c1a');
    ['#1d2440', '#262f52', '#f2a7c3', '242, 167, 195', '#3b4778'].forEach((old) => expect(css).not.toContain(old));
  });

  it('defines custom properties only on :root', () => {
    const start = css.indexOf(':root');
    const end = css.indexOf('}', start);
    const outside = css.slice(0, start) + css.slice(end);
    expect(/--[a-z0-9-]+\s*:/.test(outside)).toBe(false);
    expect(/--[a-z0-9-]+\s*:/.test(css.slice(start, end))).toBe(true);
  });

  it('never uses backdrop-filter', () => {
    expect(css).not.toContain('backdrop-filter');
  });
});

describe('QR codes', () => {
  it('are drawn crisp and never at a made-up size', () => {
    ['.link-qr', '.totp-qr', '.guest-qr'].forEach((sel) => {
      const i = css.indexOf(sel + ' {');
      const body = css.slice(i, css.indexOf('}', i));
      expect(body).toContain('image-rendering: pixelated');
      expect(body).not.toMatch(/(^|[^-])width:/);
    });
  });
});

describe('focus rules', () => {
  const rule = (sel: string) => {
    const i = css.indexOf(sel + ' {');
    return { at: i, body: css.slice(i, css.indexOf('}', i)) };
  };
  it('keeps the Play button white when focused (more specific than .btn.focused)', () => {
    const play = rule('.btn.btn-play.focused');
    expect(play.at).toBeGreaterThan(-1);
    expect(play.body).toContain('background: #fff');
    expect(play.body).toContain('color: #07070a');
    expect(play.body).not.toMatch(/background: var\(--accent/);
  });
  it('does not fill resting primary buttons orange', () => {
    expect(rule('.btn.primary').body).not.toContain('var(--accent)');
  });
});

describe('banner layering', () => {
  const body = (sel: string) => {
    const i = css.indexOf('\n' + sel + ' {');
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  const z = (sel: string) => Number((/z-index: (-?\d+)/.exec(body(sel)) || [])[1]);
  it('never puts the artwork at a negative z-index (the body background would cover it)', () => {
    expect(z('.banner-media')).toBeGreaterThanOrEqual(0);
    expect(z('.ambient')).toBeGreaterThanOrEqual(0);
  });
  it('paints the text, top bar and page bodies above the artwork', () => {
    expect(z('.banner-text')).toBeGreaterThan(z('.banner-media'));
    expect(z('.topbar.over')).toBeGreaterThan(z('.banner-media'));
    ['.banner-text', '.topbar', '.row-section', '.title-head', '.title-manage', '.title-episodes'].forEach((sel) => expect(z(sel)).toBeGreaterThan(0));
  });
  it('leaves no positioned box between the art and .screen-root, so the art is not clipped', () => {
    ['.browse', '.browse-body', '.title-page', '.title-body', '.banner'].forEach((sel) => expect(body(sel)).not.toMatch(/position:/));
    expect(body('.screen-root')).toContain('position: relative');
  });
});

describe('scrolling area under a floating menu bar', () => {
  const body = (sel: string) => {
    const i = css.indexOf('\n' + sel + ' {');
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  const px = (sel: string, prop: string) => Number((new RegExp(prop + ': (\\d+)px').exec(body(sel)) || [])[1]);
  it('starts the area below the bar and shifts the banner up by the same amount, so nothing moves, rows never sit under the menu and the banner text stays between them', () => {
    const shift = px('.topbar.over + .browse-body', 'margin-top');
    expect(shift).toBeGreaterThan(0);
    expect(px('.topbar.over + .browse-body .banner', 'height') + shift).toBe(px('.banner', 'height'));
    // The banner's text fills the banner and sits on its bottom edge, starting no higher than 16px under the bar (54px top padding + 69px row).
    expect(px('.topbar.over + .browse-body .banner-text', 'height')).toBe(px('.topbar.over + .browse-body .banner', 'height'));
    expect(px('.banner-text', 'height')).toBe(px('.banner', 'height'));
    expect(px('.topbar.over + .browse-body .banner-text', 'padding-top') + shift).toBe(54 + 69 + 16);
  });
  it('grows the Discover banner and its text together when the tab bar sits at its top', () => {
    const shift = px('.topbar.over + .browse-body', 'margin-top');
    expect(px('.banner.with-bar > .banner-text', 'height')).toBe(px('.banner.with-bar', 'height'));
    expect(px('.topbar.over + .browse-body .banner.with-bar > .banner-text', 'height')).toBe(px('.topbar.over + .browse-body .banner.with-bar', 'height'));
    expect(px('.topbar.over + .browse-body .banner.with-bar', 'height') + shift).toBe(px('.banner.with-bar', 'height'));
    expect(px('.banner.with-bar', 'height')).toBeGreaterThan(px('.banner', 'height'));
  });
});

describe('flex columns that hold scrolling rows', () => {
  it('lets the Search results pane shrink to its width, so its rows clip and slide instead of widening the pane', () => {
    const i = css.indexOf('\n.search-results {');
    expect(css.slice(i, css.indexOf('}', i))).toContain('min-width: 0');
  });
});

describe('See all heading', () => {
  it('has no side margin of its own (the screen already pads it), so it lines up with the menu and row titles', () => {
    const i = css.indexOf('\n.page-title {');
    expect(css.slice(i, css.indexOf('}', i))).toMatch(/margin: 8px 0 0;/);
  });
});

describe('title info column', () => {
  it('can shrink below its longest line, so the one-line tagline and original title get an ellipsis', () => {
    const i = css.indexOf('\n.title-info {');
    expect(css.slice(i, css.indexOf('}', i))).toContain('min-width: 0');
  });
});

describe('Filters body', () => {
  it('has no side padding of its own (the screen already pads it), so it lines up with the menu and the See all heading', () => {
    const i = css.indexOf('\n.filters-body {');
    expect(css.slice(i, css.indexOf('}', i))).toMatch(/padding: 8px 0 54px;/);
  });
});

describe('ambient background', () => {
  const rule = () => {
    const i = css.indexOf('\n.ambient {');
    return css.slice(i, css.indexOf('}', i));
  };
  it('is a black layer for the colour pools, not a stretched picture (no blur filter, which repaints a full-screen layer), on its own composited layer', () => {
    expect(rule()).not.toContain('filter');
    expect(rule()).not.toContain('opacity');
    expect(rule()).not.toContain('scale(');
    expect(rule()).toContain('background-color: var(--bg)');
    expect(rule()).toContain('-webkit-transform: translateZ(0)');
  });
});

describe('menu bar over a scrolled title page', () => {
  it('gets a solid page-colour fill (Chromium 47 has no blur, so art and list text must not show through) and keeps its bottom border', () => {
    const i = css.indexOf('\n.topbar.over.scrolled {');
    expect(i).toBeGreaterThan(-1);
    const b = css.slice(i, css.indexOf('}', i));
    expect(b).toContain('background: rgb(7, 7, 10);');
    expect(b).toContain('0 1px 0 var(--glass-edge)');
  });
});

describe('banner edge', () => {
  const body = (sel: string) => {
    const i = css.indexOf('\n' + sel + ' {');
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  it('fades the art out to nothing at its bottom edge (a mask), so it melts into the ambient glow with no hard line', () => {
    expect(body('.banner-media')).toMatch(/-webkit-mask-image: linear-gradient\(to bottom, [^;]*transparent 100%\)/);
  });
  it('does not end its own shade in solid page colour (that colour is what made the line against the brighter glow)', () => {
    expect(body('.banner-shade')).not.toMatch(/#07070a 100%\)/);
  });
});

describe('scrolling areas reach the bottom of the screen', () => {
  const body = (sel: string) => {
    const i = css.indexOf('\n' + sel + ' {');
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  it('lets .browse and the title page grow into the screen padding, and pads the scrolling content so the last row can still scroll into view', () => {
    ['.browse', '.title-page', '.request-page'].forEach((sel) => expect(body(sel)).toContain('height: calc(100% + 54px)'));
    ['.browse-body', '.request-body'].forEach((sel) => expect(body(sel)).toMatch(/padding-bottom: 54px/));
    // The title page's own bottom room comes from its content: padding on the box itself does not extend the scroll range.
    expect(body('.title-page')).not.toMatch(/padding-bottom/);
  });
  it('keeps the bottom room on Search, whose own padding rule would otherwise reset it', () => {
    expect(body('.search-body')).toMatch(/padding: 0 8px 54px;/);
  });
});

describe('toggle chips', () => {
  const body = (sel: string) => {
    const i = css.indexOf('\n' + sel + ' {');
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  it('are neutral when on or off (orange is for the focus ring only) and draw a check box', () => {
    expect(body('.chip.on')).not.toMatch(/accent/);
    expect(body('.chip-box')).toContain('border:');
    expect(body('.chip.on .chip-box')).toContain('background:');
    expect(body('.chip.on .chip-box::after')).toContain('border-');
  });
});

describe('title page spacing', () => {
  it('leaves about 24px between the buttons and the overview', () => {
    const i = css.indexOf('\n.title-overview {');
    expect(css.slice(i, css.indexOf('}', i))).toMatch(/margin: 24px 0 24px;/);
  });
});

describe('toggles outside .chip', () => {
  const body = (sel: string) => {
    const i = css.indexOf('\n' + sel + ' {');
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  it('are neutral at rest (orange only on focus) and draw the same check box', () => {
    expect(body('.btn.on')).not.toMatch(/accent/);
    expect(body('.btn.on.focused')).toMatch(/accent/);
    expect(body('.menu-option.on')).not.toMatch(/accent/);
    expect(css).toMatch(/\.btn\.on \.chip-box, \.menu-option\.on \.chip-box \{[^}]*background:/);
    expect(css).toMatch(/\.btn\.on \.chip-box::after, \.menu-option\.on \.chip-box::after \{[^}]*border-/);
  });
});

describe('choice dialog and list rows', () => {
  const body = (sel: string) => {
    const i = css.indexOf('\n' + sel + ' {');
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  it('shows danger buttons in failed red at rest and orange (with white text) when focused', () => {
    expect(body('.btn.danger')).toContain('color: var(--danger)');
    expect(body('.btn.danger.focused')).toContain('background: var(--accent)');
    expect(body('.btn.danger.focused')).toContain('color: var(--accent-ink)');
  });
  it('gives every badge tone its colour on a 14px-corner tint, none of them orange', () => {
    expect(body('.badge')).toContain('border-radius: var(--r-chip)');
    const tones: Record<string, string> = { ok: '#3ccf74', danger: '#ff5a5f', warn: '#f5b942', info: '#7fb2ff', muted: '#9b9ba4' };
    Object.keys(tones).forEach((t) => {
      expect(body('.badge.' + t)).toContain('color: ' + tones[t]);
      expect(body('.badge.' + t)).toContain('background: rgba(');
      expect(body('.badge.' + t)).not.toMatch(/accent|255, 92, 26/);
    });
  });
});

describe('menu bar with a long name', () => {
  const body = (sel: string) => {
    const i = css.indexOf('\n' + sel + ' {');
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  it('keeps each menu button on one line and clips a long person name with an ellipsis', () => {
    expect(body('.nav-btn')).toContain('white-space: nowrap');
    const name = body('.nav-person-name');
    expect(name).toMatch(/max-width: \d+px/);
    expect(name).toContain('overflow: hidden');
    expect(name).toContain('text-overflow: ellipsis');
  });
  it('keeps six icons and a person name inside the 1728px bar: name capped at 120px, 8px between neighbouring icons', () => {
    expect(body('.nav-person-name')).toContain('max-width: 120px');
    expect(body('.nav-icon + .nav-icon')).toContain('margin-left: 8px');
  });
});

describe('list pages and disabled buttons', () => {
  const body = (sel: string) => {
    const i = css.indexOf('\n' + sel + ' {');
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  it('dims a disabled button', () => {
    expect(body('.btn.disabled')).toContain('opacity: 0.5');
  });
  it('starts the list heading below the focused menu icon label (which hangs to about y 165)', () => {
    const m = /margin: (\d+)px 0 8px/.exec(body('.list-body h1'));
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(28);
  });
});
