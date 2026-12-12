// The page glow, like the website's: the artwork's most characteristic colour as a few soft pools behind the page, the rest
// left black. (A stretched copy of the whole artwork, which this replaces, tinted everything with it on TVs that can't blur.)

export type Rgb = [number, number, number];

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const seg = Math.floor(h / 60) % 6;
  const t = seg === 0 ? [c, x, 0] : seg === 1 ? [x, c, 0] : seg === 2 ? [0, c, x] : seg === 3 ? [0, x, c] : seg === 4 ? [x, 0, c] : [c, 0, x];
  return [Math.round((t[0] + m) * 255), Math.round((t[1] + m) * 255), Math.round((t[2] + m) * 255)];
}

/** The colour that reads as the picture's mood (the website's rule): colourful pixels count most, near-black and white barely. */
export function moodColour(data: Uint8ClampedArray): Rgb | null {
  const buckets: Array<{ w: number; r: number; g: number; b: number }> = [];
  for (let i = 0; i < 12; i++) buckets.push({ w: 0, r: 0, g: 0, b: 0 });
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const hsl = rgbToHsl(r, g, b);
    const w = hsl[1] * (1 - Math.abs(hsl[2] - 0.5) * 1.8);
    if (w <= 0.05) continue;
    const bk = buckets[Math.floor(hsl[0] / 30) % 12];
    bk.w += w;
    bk.r += r * w;
    bk.g += g * w;
    bk.b += b * w;
  }
  let best = buckets[0];
  for (let i = 1; i < buckets.length; i++) if (buckets[i].w > best.w) best = buckets[i];
  if (best.w < 1) return null;
  const hsl = rgbToHsl(best.r / best.w, best.g / best.w, best.b / best.w);
  // Calm it down to a glow: never neon, never muddy.
  return hslToRgb(hsl[0], Math.min(0.72, Math.max(0.4, hsl[1])), Math.min(0.6, Math.max(0.45, hsl[2])));
}

/** The website's three pools (70vw×55vh top left, 55vw×50vh top right, 60vw×40vh below), in px for the 1920×1080 screen. */
export function glowBackground(c: Rgb): string {
  const col = (a: number) => 'rgba(' + c[0] + ', ' + c[1] + ', ' + c[2] + ', ' + a + ')';
  const pool = (size: string, at: string, a: number) => 'radial-gradient(' + size + ' at ' + at + ', ' + col(a) + ', ' + col(0) + ' 70%)';
  return [pool('1344px 594px', '18% -8%', 0.3), pool('1056px 540px', '100% 0%', 0.16), pool('1152px 432px', '60% 110%', 0.09)].join(', ');
}

const cache: { [src: string]: Rgb | null } = {};

/** Reads the colour of a picture (small copy, sampled on a canvas). Null when it can't be read (no CORS, no canvas). */
export function readColour(src: string): Promise<Rgb | null> {
  if (Object.prototype.hasOwnProperty.call(cache, src)) return Promise.resolve(cache[src]);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      let colour: Rgb | null = null;
      try {
        const c = document.createElement('canvas');
        c.width = 24;
        c.height = 36;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, c.width, c.height);
          colour = moodColour(ctx.getImageData(0, 0, c.width, c.height).data);
        }
      } catch (e) {
        colour = null; // the host doesn't allow reading it
      }
      cache[src] = colour;
      resolve(colour);
    };
    img.onerror = () => resolve(null);
    // Its own URL: the page's <img> may have this picture cached without the CORS header that reading it needs.
    // (Only for web addresses: a data: picture has no cache to dodge, and a suffix would break it.)
    img.src = /^https?:/i.test(src) ? src + (src.indexOf('?') >= 0 ? '&' : '?') + 'ambient=1' : src;
  });
}
