import { useEffect, useRef, useState } from 'preact/hooks';
import { Ambient } from '../components/Ambient';
import { useNav, type Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import { sized } from '../types';
import { LoadError, useLoad } from '../screens/useLoad';
import { useFocusWhenReady } from '../screens/useFocus';
import { titleScreen } from '../screens/Title';
import { watchStatusScreen } from '../screens/WatchStatus';
import { LANGUAGES, watchId, watchStatusLabel, type MediaInfo, type Rating, type SearchResult, type WatchItem, type WatchStatus } from './data';
import { requestScreen } from './Request';
import { useBannerScroll, useScrolled } from '../screens/useScrolled';
import { NO_TRAILERS_KEY, trailerScreen } from './Trailer';

export function detailsScreen(session: Session, r: SearchResult): Screen {
  return { name: 'details', render: () => <Details session={session} r={r} /> };
}

/** The website's name for a language code: from our own short list (no Intl.DisplayNames on old TVs), else the code. */
function languageName(code: string | null): string | null {
  if (!code) return null;
  for (let i = 0; i < LANGUAGES.length; i++) if (LANGUAGES[i][0] === code) return LANGUAGES[i][1];
  return code.toUpperCase();
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function formatDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1] : iso;
}

const RATING_LOGO: Record<Rating['source'], string> = { tmdb: 'TMDB', imdb: 'IMDb', rt: 'RT', anilist: 'AL', mal: 'MAL', kitsu: 'K' };

function InfoItem({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div class="info-item">
      <span class="info-label">{label}</span>
      <span class="info-value">{value}</span>
    </div>
  );
}

function trailersAllowed(): boolean {
  try {
    return localStorage.getItem(NO_TRAILERS_KEY) !== '1';
  } catch (e) {
    return true;
  }
}

/** The title's watchlist status when a list is linked: undefined while unknown, null when not linked / not on the list. */
function useWatchlist(session: Session, r: SearchResult): { linked: boolean; status: WatchStatus | null } {
  const [state, setState] = useState<{ linked: boolean; status: WatchStatus | null }>({ linked: false, status: null });
  const id = watchId(r);
  useEffect(() => {
    let live = true;
    session.watchLinks().then((links) => {
      if (!live || !links || id === undefined || !(links.simkl.connected || (r.type === 'anime' && links.anilist.connected))) return;
      session.get<{ item: WatchItem | null }>('/api/watchlist/item?type=' + r.type + '&id=' + id).then(
        (d) => live && setState({ linked: true, status: d && d.item ? d.item.status : null }),
        () => live && setState({ linked: true, status: null }),
      );
    });
    return () => {
      live = false;
    };
  }, [session, r.type, id]);
  return state;
}

/** A title you don't have (or might): art, facts, ratings, what to do about it, and its trailer. */
export function Details({ session, r }: { session: Session; r: SearchResult }) {
  const nav = useNav();
  const id = watchId(r);
  const { data: d, error, retry } = useLoad<MediaInfo>(session, id === undefined ? null : '/api/discover/info?type=' + r.type + '&id=' + id);
  const list = useWatchlist(session, r);
  const root = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const scrolled = useScrolled(page, !!d);
  useBannerScroll(page, !!d);
  useFocusWhenReady(root, !!d || !!error);

  if (error) return <div class="title-page" data-screen="details" ref={root}><TopBar session={session} /><LoadError message={error} onRetry={retry} /></div>;
  if (!d) return <div class="title-page" data-screen="details" ref={root}><TopBar session={session} /><p class="loading">Loading…</p></div>;

  const libraryId = d.libraryId || r.libraryId;
  const requested = d.requested || r.requested;
  const art = sized(d.backdrop || d.poster, 'w1280');
  const poster = sized(d.poster || r.poster, 'w342');
  const facts = [d.year || r.year, d.runtime].filter(Boolean) as (string | number)[];
  const length = d.length.concat(d.type === 'movie' ? [] : d.runtime ? [d.runtime] : []).join(' · ') || d.runtime;
  const showTrailer = !!d.trailer && trailersAllowed();

  return (
    <div class="title-page" data-screen="details" ref={page}>
      <Ambient src={sized(art, 'w300')} />
      <TopBar session={session} over scrolled={scrolled} />
      <div class="title-body" ref={root}>
        <section class="banner title-banner">
          <div class="banner-media">
            {art && <img class="banner-art" src={art} alt="" />}
            <div class="banner-shade" />
          </div>
        </section>
        <div class="title-head">
          {poster && <img class="title-poster" src={poster} alt="" />}
          <div class="title-info">
            <h1>{d.title}</h1>
            {d.originalTitle && d.originalTitle !== d.title && <p class="details-original">{d.originalTitle}</p>}
            {d.tagline && <p class="details-tagline">{d.tagline}</p>}
            <p class="details-facts">
              {d.certification && <span class="details-cert">{d.certification}</span>}
              {facts.map((f, i) => (
                <span key={i}>{f}</span>
              ))}
            </p>
            {d.ratings.length > 0 && (
              <div class="details-ratings">
                {d.ratings.map((g) => (
                  <span key={g.source} class={'rating' + (g.pending ? ' pending' : '')} title={g.pending ? 'Not rated on ' + g.label + ' yet (too few votes)' : g.label + ' rating'}>
                    <span class={'rating-logo logo-' + g.source}>{RATING_LOGO[g.source]}</span>
                    <span class="rating-value">{g.value}</span>
                  </span>
                ))}
              </div>
            )}
            <div class="details-actions banner-buttons">
              {libraryId ? (
                <button data-focusable data-key="details:primary" class="btn btn-play" onClick={() => nav.push(titleScreen(session, libraryId))}>
                  Go to title
                </button>
              ) : requested ? (
                <span class="btn btn-play banner-note">Requested · waiting for approval</span>
              ) : (
                <button data-focusable data-key="details:primary" class="btn btn-play" onClick={() => nav.push(requestScreen(session, d, { overDetails: true }))}>
                  Request
                </button>
              )}
              {showTrailer && (
                <button data-focusable data-key="details:trailer" class="btn" onClick={() => nav.push(trailerScreen(d.trailer!.youtubeId))}>
                  Trailer
                </button>
              )}
              {list.linked && id !== undefined && (
                <button
                  data-focusable
                  data-key="details:watchlist"
                  class="btn"
                  onClick={() => nav.push(watchStatusScreen(session, { type: d.type, id: id, title: d.title, year: d.year, poster: d.poster }, list.status))}
                >
                  {list.status ? watchStatusLabel[list.status] : 'Add to watchlist'}
                </button>
              )}
            </div>
            {d.overview && <p class="title-overview details-overview">{d.overview}</p>}
            <div class="details-info">
              <InfoItem label="Status" value={libraryId ? 'In your library' : d.status} />
              <InfoItem label="Length" value={length} />
              <InfoItem label="Released" value={d.released ? formatDate(d.released) : null} />
              <InfoItem label="Original language" value={languageName(d.originalLanguage)} />
              <InfoItem label={d.studioLabel} value={d.studios.join(', ')} />
              <InfoItem label="Genres" value={d.genres.join(', ')} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
