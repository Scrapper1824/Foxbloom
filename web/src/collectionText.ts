import type { MediaType } from './api';

const ONE: Record<MediaType, string> = { movie: 'movie', show: 'show', anime: 'anime' };
const MANY: Record<MediaType, string> = { movie: 'movies', show: 'shows', anime: 'anime' };

/** "8 movies", "1 show", "5 titles" for a mix. */
export function countText(items: { type: MediaType }[]): string {
  if (!items.length) return 'No titles';
  const type = items[0].type;
  if (items.some((i) => i.type !== type)) return `${items.length} titles`;
  return `${items.length} ${(items.length === 1 ? ONE : MANY)[type]}`;
}

/** Which ticks were added and taken away. */
export function changes(before: Set<number>, after: Set<number>): { add: number[]; remove: number[] } {
  return { add: [...after].filter((id) => !before.has(id)), remove: [...before].filter((id) => !after.has(id)) };
}
