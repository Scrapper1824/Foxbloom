import { describe, expect, it } from 'vitest';
import { glowBackground, moodColour } from './ambient';

function pixels(list: Array<[number, number, number]>): Uint8ClampedArray {
  const d = new Uint8ClampedArray(list.length * 4);
  list.forEach((p, i) => {
    d[i * 4] = p[0];
    d[i * 4 + 1] = p[1];
    d[i * 4 + 2] = p[2];
    d[i * 4 + 3] = 255;
  });
  return d;
}
function repeat<T>(v: T, n: number): T[] {
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(v);
  return out;
}

describe('moodColour', () => {
  it('picks the colourful part of the artwork, not its black bars or white sky', () => {
    const art = pixels(repeat<[number, number, number]>([0, 0, 0], 40).concat(repeat<[number, number, number]>([250, 250, 250], 20), repeat<[number, number, number]>([200, 60, 40], 12)));
    const c = moodColour(art)!;
    expect(c).not.toBeNull();
    expect(c[0]).toBeGreaterThan(c[1]); // reddish
    expect(c[0]).toBeGreaterThan(c[2]);
  });

  it('gives nothing for a picture with no colour (black and grey only)', () => {
    expect(moodColour(pixels(repeat<[number, number, number]>([0, 0, 0], 30).concat(repeat<[number, number, number]>([128, 128, 128], 30))))).toBeNull();
  });
});

describe('glowBackground', () => {
  it('is three soft pools of the colour fading to nothing, so the rest of the page stays black', () => {
    const bg = glowBackground([120, 60, 140]);
    expect(bg.split('radial-gradient(').length - 1).toBe(3);
    expect(bg).toContain('rgba(120, 60, 140, 0.3)');
    expect(bg).toContain('rgba(120, 60, 140, 0) 70%');
    expect(bg).not.toContain('transparent'); // old Chromium fades "transparent" through grey
    expect(bg).not.toContain('color-mix');
  });
});
