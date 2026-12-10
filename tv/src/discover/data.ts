// Discover's data shapes and helpers, copied from the website (web/src/api.ts, components/Hero.tsx, TitleInfo.tsx,
// DiscoverFilters.tsx, discoverRows.ts). Kept to ES5-era APIs: no URLSearchParams, Set or flatMap (Chromium 47).
import type { TileData } from '../components/PosterRow';
import type { MediaType } from '../types';

export interface SearchResult {
  type: MediaType;
  tmdbId?: number;
  anilistId?: number;
  title: string;
  year: number | null;
  poster: string | null;
  overview: string;
  extra?: string;
  /** A TMDB show that is really Japanese anime. */
  isAnime?: boolean;
  libraryId: number | null;
  /** Asked for and waiting for an admin's approval. */
  requested?: boolean;
  /** Anime in filtered lists: has an English dub (null: not known). */
  dubbed?: boolean | null;
}

export interface FeaturedItem extends SearchResult {
  backdrop: string | null;
  logo: string | null;
  rating: number | null;
  genres: string[];
  facts: string[];
  certification: string | null;
}

export interface BrowseRow {
  id: string;
  title: string;
  items: SearchResult[];
}
export interface Browse {
  featured: FeaturedItem[];
  rows: BrowseRow[];
}
export interface Page {
  items: SearchResult[];
  nextPage: number | null;
}

export interface Rating {
  source: 'tmdb' | 'imdb' | 'rt' | 'anilist' | 'mal' | 'kitsu';
  label: string;
  value: string;
  percent: number;
  url?: string;
  /** Known to the site but no score yet (new release). */
  pending?: boolean;
}

export interface MediaInfo extends SearchResult {
  originalTitle: string | null;
  tagline: string | null;
  backdrop: string | null;
  certification: string | null;
  runtime: string | null;
  length: string[];
  status: string | null;
  released: string | null;
  originalLanguage: string | null;
  genres: string[];
  studios: string[];
  studioLabel: string;
  ratings: Rating[];
  links: { label: string; url: string }[];
  trailer: { youtubeId: string; title: string } | null;
}

export type WatchStatus = 'watching' | 'planned' | 'completed' | 'paused' | 'dropped';
export type WatchService = 'simkl' | 'anilist';
export const WATCH_STATUSES: WatchStatus[] = ['watching', 'planned', 'completed', 'paused', 'dropped'];
export const watchStatusLabel: Record<WatchStatus, string> = {
  watching: 'Watching',
  planned: 'Plan to watch',
  completed: 'Completed',
  paused: 'On hold',
  dropped: 'Dropped',
};

export interface WatchItem {
  key: string;
  type: MediaType;
  status: WatchStatus;
  title: string;
  year: number | null;
  poster: string | null;
  tmdbId?: number;
  anilistId?: number;
  services: Partial<Record<WatchService, WatchStatus>>;
  progress: { watched: number | null; total: number | null } | null;
  libraryId: number | null;
}

export interface WatchLinks {
  simkl: { configured: boolean; connected: boolean; account: string | null };
  anilist: { configured: boolean; connected: boolean; account: string | null; authorizeUrl: string | null };
}

/** What can be filtered on Discover. Strings so they can sit in the query as they are. */
export interface Filters {
  sort: string;
  status: string;
  minRating: string;
  yearFrom: string;
  yearTo: string;
  genres: string[];
  language: string;
  audio: string;
  formats: string[];
  season: string;
}

export const SORTS: Record<MediaType, [string, string][]> = {
  movie: [['popular', 'Popular'], ['top', 'Top rated'], ['newest', 'Newest'], ['oldest', 'Oldest'], ['title', 'A–Z']],
  show: [['popular', 'Popular'], ['top', 'Top rated'], ['newest', 'Newest'], ['oldest', 'Oldest'], ['title', 'A–Z']],
  anime: [['popular', 'Popular'], ['trending', 'Trending'], ['top', 'Top rated'], ['newest', 'Newest'], ['oldest', 'Oldest'], ['title', 'A–Z']],
};
export const STATUSES: Record<MediaType, [string, string][]> = {
  movie: [['', 'Any'], ['released', 'Released'], ['upcoming', 'Coming soon']],
  show: [['', 'Any'], ['airing', 'Airing'], ['ended', 'Ended'], ['upcoming', 'Coming soon']],
  anime: [['', 'Any'], ['airing', 'Airing'], ['finished', 'Completed'], ['upcoming', 'Coming soon']],
};
export const RATINGS: [string, string][] = [['', 'Any'], ['6', '6+'], ['7', '7+'], ['8', '8+']];
export const AUDIO: [string, string][] = [['', 'Any'], ['dub', 'English dub'], ['sub', 'Sub only']];
export const FORMATS: [string, string][] = [['TV', 'TV'], ['MOVIE', 'Movie'], ['OVA', 'OVA'], ['ONA', 'ONA'], ['SPECIAL', 'Special']];
export const SEASONS: [string, string][] = [['', 'Any season'], ['WINTER', 'Winter'], ['SPRING', 'Spring'], ['SUMMER', 'Summer'], ['FALL', 'Fall']];
export const LANGUAGES: [string, string][] = [
  ['', 'Any language'],
  ['en', 'English'],
  ['ko', 'Korean'],
  ['ja', 'Japanese'],
  ['zh', 'Chinese'],
  ['hi', 'Hindi'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['it', 'Italian'],
  ['pt', 'Portuguese'],
  ['sv', 'Swedish'],
  ['da', 'Danish'],
  ['no', 'Norwegian'],
  ['tr', 'Turkish'],
  ['th', 'Thai'],
  ['ru', 'Russian'],
];
/** [yearFrom, yearTo, label]: a remote can't pick from 77 years, so decades. */
export const DECADES: [string, string, string][] = [
  ['', '', 'Any'],
  ['2020', '', '2020s'],
  ['2010', '2019', '2010s'],
  ['2000', '2009', '2000s'],
  ['1990', '1999', '1990s'],
  ['1980', '1989', '1980s'],
  ['', '1979', 'Older'],
];

export function emptyFilters(): Filters {
  return { sort: 'popular', status: '', minRating: '', yearFrom: '', yearTo: '', genres: [], language: '', audio: '', formats: [], season: '' };
}

/** How many filters are set (a sort other than "Popular" counts). */
export function activeCount(f: Filters): number {
  return (
    (f.sort !== 'popular' ? 1 : 0) +
    (f.status ? 1 : 0) +
    (f.minRating ? 1 : 0) +
    (f.yearFrom || f.yearTo ? 1 : 0) +
    f.genres.length +
    (f.language ? 1 : 0) +
    (f.audio ? 1 : 0) +
    f.formats.length +
    (f.season ? 1 : 0)
  );
}

/** The query string for /api/discover/filter (the website's, without the search text). */
export function filterQuery(type: MediaType, f: Filters): string {
  const parts: string[] = [];
  const add = function (k: string, v: string) {
    if (v) parts.push(k + '=' + encodeURIComponent(v));
  };
  add('type', type);
  add('sort', f.sort);
  add('status', f.status);
  add('minRating', f.minRating);
  add('yearFrom', f.yearFrom);
  add('yearTo', f.yearTo);
  add('genres', f.genres.join(','));
  if (type === 'anime') {
    add('audio', f.audio);
    add('formats', f.formats.join(','));
    add('season', f.season);
  } else {
    add('language', f.language);
  }
  return parts.join('&');
}

/** The id the watchlist uses for a title: TMDB for movies/shows, AniList for anime. */
export function watchId(r: { type: MediaType; tmdbId?: number; anilistId?: number }): number | undefined {
  return r.type === 'anime' ? r.anilistId : r.tmdbId;
}

export function resultKey(r: SearchResult): string {
  return r.type + '-' + (r.tmdbId || r.anilistId);
}

/** Pages of results as one list; the same title can come back on two pages when the list shifts while you scroll. */
export function mergePages(pages: Page[]): SearchResult[] {
  const seen: Record<string, true> = {};
  const out: SearchResult[] = [];
  pages.forEach(function (p) {
    p.items.forEach(function (r) {
      const k = resultKey(r);
      if (seen[k]) return;
      seen[k] = true;
      out.push(r);
    });
  });
  return out;
}

export function resultTile(r: SearchResult, onSelect: () => void): TileData {
  let sub = r.year ? String(r.year) : '';
  if (r.libraryId) sub += (sub ? ' · ' : '') + 'In library';
  else if (r.requested) sub += (sub ? ' · ' : '') + 'Requested';
  return { key: resultKey(r), title: r.title, sub: sub || undefined, image: r.poster, onSelect: onSelect };
}
