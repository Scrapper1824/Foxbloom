import type { Browse, FeaturedItem, MediaInfo, Page, SearchResult } from './data';

const poster = (n: number) => 'https://image.tmdb.org/t/p/w342/poster' + n + '.jpg';

function result(n: number, over?: Partial<SearchResult>): SearchResult {
  return { type: 'movie', tmdbId: 1000 + n, title: 'Title ' + n, year: 2000 + (n % 25), poster: poster(n), overview: 'About title ' + n + '.', libraryId: null, ...over };
}

function featured(n: number): FeaturedItem {
  return {
    ...result(n),
    backdrop: 'https://image.tmdb.org/t/p/w1280/backdrop' + n + '.jpg',
    logo: null,
    rating: 7.5,
    genres: ['Drama', 'Thriller'],
    facts: ['2h 5m'],
    certification: 'PG-13',
  };
}

function items(from: number, count: number): SearchResult[] {
  const out: SearchResult[] = [];
  for (let i = 0; i < count; i++) out.push(result(from + i));
  return out;
}

export const browseFixture: Browse = {
  featured: [featured(1), featured(2)],
  rows: [
    { id: 'trending', title: 'Trending', items: items(10, 9) },
    { id: 'popular', title: 'Popular', items: items(30, 9) },
  ],
};

export function pageFixture(n: number, next: number | null): Page {
  return { items: items(100 * n, 20), nextPage: next };
}

export function infoFixture(over?: Partial<MediaInfo>): MediaInfo {
  return {
    ...result(1),
    originalTitle: null,
    tagline: 'A tagline.',
    backdrop: 'https://image.tmdb.org/t/p/w1280/backdrop1.jpg',
    certification: 'PG-13',
    runtime: '2h 5m',
    length: [],
    status: 'Released',
    released: '2020-01-01',
    originalLanguage: 'en',
    genres: ['Drama', 'Thriller'],
    studios: ['Studio One'],
    studioLabel: 'Studio',
    ratings: [{ source: 'tmdb', label: 'TMDB', value: '7.5', percent: 75 }],
    links: [],
    trailer: null,
    ...over,
  };
}
