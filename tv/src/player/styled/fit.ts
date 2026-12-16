export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where the video picture sits on the screen ("contain": scaled to fit, centred, bars on the sides or top and
 * bottom). A video of unknown size (0) is taken to fill the screen.
 */
export function fitVideo(screenW: number, screenH: number, videoW: number, videoH: number): Rect {
  if (!(videoW > 0) || !(videoH > 0)) return { x: 0, y: 0, w: screenW, h: screenH };
  const scale = Math.min(screenW / videoW, screenH / videoH);
  const w = Math.round(videoW * scale);
  const h = Math.round(videoH * scale);
  return { x: Math.round((screenW - w) / 2), y: Math.round((screenH - h) / 2), w: w, h: h };
}

/** Reads the Android bridge's `"w,h"` video size; anything else is `{ w: 0, h: 0 }` (unknown). */
export function parseVideoSize(text: string): { w: number; h: number } {
  const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(text || '');
  return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 0, h: 0 };
}
