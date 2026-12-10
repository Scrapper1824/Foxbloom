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
