import { describe, expect, it } from 'vitest';
import { changes, countText } from './collectionText';

const of = (...types: ('movie' | 'show' | 'anime')[]) => types.map((type) => ({ type }));

describe('what a collection says it holds', () => {
  it('names the kind when all titles are of one', () => {
    expect(countText(of('movie', 'movie'))).toBe('2 movies');
    expect(countText(of('movie'))).toBe('1 movie');
    expect(countText(of('show'))).toBe('1 show');
    expect(countText(of('show', 'show', 'show'))).toBe('3 shows');
    expect(countText(of('anime', 'anime'))).toBe('2 anime');
  });
  it('says titles for a mix, and that an empty one is empty', () => {
    expect(countText(of('movie', 'show'))).toBe('2 titles');
    expect(countText([])).toBe('No titles');
  });
});

describe('what ticking and unticking changes', () => {
  it('sends only the differences', () => {
    expect(changes(new Set([1, 2, 3]), new Set([2, 3, 4]))).toEqual({ add: [4], remove: [1] });
    expect(changes(new Set([1]), new Set([1]))).toEqual({ add: [], remove: [] });
  });
});
