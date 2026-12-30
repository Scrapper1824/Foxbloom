import { db, getEpisodes, hasActiveDownload, type MediaRow } from '../db.js';
import { searchStatus } from './grabber.js';
import { animeSeasons, isAired } from './library.js';

/** A title as the library lists show it. */
export function mediaSummary(m: MediaRow) {
  const eps = m.type === 'movie' ? [] : getEpisodes(m.id);
  const aired = eps.filter((e) => isAired(e.air_date) && e.season > 0);
  return {
    ...m,
    alt_titles: JSON.parse(m.alt_titles) as string[],
    season_names: JSON.parse(m.season_names ?? '{}') as Record<string, string>,
    anime_seasons: animeSeasons(m).map((s) => ({ season: s.season, title: s.title, episodes: s.episodes, year: s.year, anilistId: s.anilistIds.at(-1) ?? null })),
    monitored: !!m.monitored,
    has_file: !!m.has_file,
    downloading: hasActiveDownload(m.id),
    search: searchStatus(m.id),
    episodeCount: aired.length,
    episodeFileCount: aired.filter((e) => e.has_file).length,
    pendingSuggestions: (
      db.prepare("SELECT COUNT(*) AS n FROM suggestions WHERE media_id = ? AND status = 'pending'").get(m.id) as { n: number }
    ).n,
  };
}
