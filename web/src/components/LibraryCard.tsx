import { Link } from 'react-router-dom';
import { watchId, type Media } from '../api';
import { useWatchTags } from '../watchTags';
import Poster from './Poster';
import Spinner from './Spinner';
import WatchlistMenu from './WatchlistMenu';

/** The one thing worth flagging on a poster, if anything (downloaded titles need no badge). */
function PosterFlag({ m }: { m: Media }) {
  if (m.search?.running)
    return (
      <span className="badge info row-inline">
        <Spinner size={10} /> Searching
      </span>
    );
  if (m.pendingSuggestions) return <span className="badge bundle">Choose a bundle</span>;
  if (m.downloading) return <span className="badge info">Downloading</span>;
  if (m.type === 'movie' ? !m.has_file : m.episodeFileCount === 0) return <span className="badge muted">{m.monitored ? 'Wanted' : 'Not downloaded'}</span>;
  return null;
}

/** "2016", "2023 · 3 of 38 episodes", "2023 · All 12 episodes". */
function caption(m: Media) {
  const parts: string[] = [];
  if (m.year) parts.push(String(m.year));
  if (m.type !== 'movie' && m.episodeCount > 0) {
    parts.push(m.episodeFileCount >= m.episodeCount ? `All ${m.episodeCount} episodes` : `${m.episodeFileCount} of ${m.episodeCount} episodes`);
  }
  return parts.join(' · ');
}

/** A title in the library as a poster card. */
export default function LibraryCard({ m, watchTag }: { m: Media; watchTag: ReturnType<typeof useWatchTags> }) {
  const partial = m.type !== 'movie' && m.episodeCount > 0 && m.episodeFileCount > 0 && m.episodeFileCount < m.episodeCount;
  const ids = { type: m.type, tmdbId: m.tmdb_id ?? undefined, anilistId: m.anilist_id ?? undefined, libraryId: m.id };
  const watch = watchTag(ids);
  const wid = watchId(ids);
  return (
    // The watchlist tag sits beside the link (over the poster), so clicking it never opens the title.
    <div className="lib-card">
      <Link to={`/media/${m.id}`} className="card link-card">
        <Poster src={m.poster} title={m.title}>
          <span className={`corner-bottom${partial ? ' above-progress' : ''}`}>
            <PosterFlag m={m} />
          </span>
          {m.type === 'anime' && m.anime_audio && <span className={`corner-left audio-pill audio-${m.anime_audio}`}>{m.anime_audio === 'dub' ? 'Dub' : 'Sub'}</span>}
          {partial && (
            <span className="poster-progress" aria-hidden>
              <span style={{ width: `${(m.episodeFileCount / m.episodeCount) * 100}%` }} />
            </span>
          )}
        </Poster>
        <div className="card-body">
          <div className="card-title" title={m.title}>
            {m.title}
          </div>
          <div className="muted small">{caption(m) || ' '}</div>
        </div>
      </Link>
      {watch && wid && (
        <WatchlistMenu
          variant="tag"
          className={`lib-tag ${watch.status ? 'on' : 'off'}`}
          type={m.type}
          id={wid}
          status={watch.status}
          info={{ title: m.title, year: m.year, poster: m.poster }}
        />
      )}
    </div>
  );
}
