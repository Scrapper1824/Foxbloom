import { describe, expect, it } from 'vitest';
import { bannerTextClass } from './banner';

describe('bannerTextClass', () => {
  it('marks long titles so they get the smaller size', () => {
    expect(bannerTextClass('Dune: Part Three')).toBe('banner-text');
    expect(bannerTextClass("Chillin' in Another World with Level 2 Super Cheat Powers")).toBe('banner-text long');
  });
});
