import { describe, expect, it } from 'vitest';
import { fitVideo, parseVideoSize } from './fit';

describe('fitVideo', () => {
  it('fills the screen for a 16:9 video', () => {
    expect(fitVideo(1920, 1080, 1920, 1080)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  });
  it('pillarboxes a 4:3 video', () => {
    expect(fitVideo(1920, 1080, 1440, 1080)).toEqual({ x: 240, y: 0, w: 1440, h: 1080 });
  });
  it('letterboxes a 21:9 video', () => {
    expect(fitVideo(1920, 1080, 2560, 1080)).toEqual({ x: 0, y: 135, w: 1920, h: 810 });
  });
  it('uses the full screen when the size is unknown', () => {
    expect(fitVideo(1920, 1080, 0, 0)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  });
});

describe('parseVideoSize', () => {
  it('reads "w,h"', () => {
    expect(parseVideoSize('1920,1080')).toEqual({ w: 1920, h: 1080 });
  });
  it('gives zero for empty or garbage', () => {
    expect(parseVideoSize('')).toEqual({ w: 0, h: 0 });
    expect(parseVideoSize('x')).toEqual({ w: 0, h: 0 });
  });
});
