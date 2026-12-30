import type { MediaType } from './api';

const KEY = 'mediarr.libraryType';
/** The Library's tabs: a kind of title each, and the collections. */
export type LibraryTab = MediaType | 'collections';
export const LIBRARY_PATHS: Record<LibraryTab, string> = { movie: '/movies', show: '/shows', anime: '/anime', collections: '/collections' };

/** Where the sidebar's Library goes: the tab you looked at last (Movies the first time). */
export function lastLibraryPath(): string {
  try {
    const t = localStorage.getItem(KEY) as LibraryTab | null;
    return (t && LIBRARY_PATHS[t]) || LIBRARY_PATHS.movie;
  } catch {
    return LIBRARY_PATHS.movie;
  }
}

export function rememberLibraryType(type: LibraryTab) {
  try {
    localStorage.setItem(KEY, type);
  } catch {
    // private browsing: Library just opens Movies
  }
}
