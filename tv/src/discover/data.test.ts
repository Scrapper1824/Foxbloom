import { describe, expect, it } from 'vitest';
import { activeCount, emptyFilters, filterQuery, mergePages, resultTile, type SearchResult } from './data';

const r = (over: Partial<SearchResult>): SearchResult => ({ type: 'movie', tmdbId: 1, title: 'A', year: 2023, poster: null, overview: '', libraryId: null, ...over });

describe('filterQuery', () => {
  it('builds the anime query in the website order', () => {
    expect(filterQuery('anime', { ...emptyFilters(), audio: 'dub', genres: ['Action', 'Drama'], formats: ['TV'] })).toBe(
      'type=anime&sort=popular&genres=Action%2CDrama&audio=dub&formats=TV',
    );
  });
  it('builds the movie query with language and years', () => {
    expect(filterQuery('movie', { ...emptyFilters(), language: 'ko', yearFrom: '2010', yearTo: '2019' })).toBe(
      'type=movie&sort=popular&yearFrom=2010&yearTo=2019&language=ko',
    );
  });
});

describe('activeCount', () => {
  it('is 0 for empty filters and counts each set field', () => {
    expect(activeCount(emptyFilters())).toBe(0);
    expect(activeCount({ ...emptyFilters(), sort: 'top', status: 'airing', genres: ['a', 'b'], yearFrom: '2000', yearTo: '2009' })).toBe(5);
  });
});

describe('mergePages', () => {
  it('drops the second copy of a title', () => {
    const merged = mergePages([{ items: [r({ tmdbId: 1 }), r({ tmdbId: 2 })], nextPage: 2 }, { items: [r({ tmdbId: 2 }), r({ tmdbId: 3 })], nextPage: null }]);
    expect(merged.map((x) => x.tmdbId)).toEqual([1, 2, 3]);
  });
});

describe('resultTile', () => {
  it('adds the library and request marks to the year', () => {
    expect(resultTile(r({ libraryId: 5 }), () => {}).sub).toBe('2023 · In library');
    expect(resultTile(r({ requested: true }), () => {}).sub).toBe('2023 · Requested');
    expect(resultTile(r({}), () => {}).sub).toBe('2023');
  });
});
