import { useEffect, useRef, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { TopBar } from '../components/TopBar';
import { Segmented } from '../components/Segmented';
import { PosterGrid } from '../components/PosterGrid';
import type { TileData } from '../components/PosterRow';
import type { Session } from '../session';
import type { MediaType } from '../types';
import { WATCH_STATUSES, watchId, watchStatusLabel, type SearchResult, type WatchItem, type WatchLinks, type WatchStatus } from '../discover/data';
import { detailsScreen } from '../discover/Details';
import { LoadError, useLoad } from './useLoad';
import { useFocusWhenReady } from './useFocus';

type TypeFilter = MediaType | 'all';

const TYPE_OPTIONS: [TypeFilter, string][] = [['all', 'All'], ['movie', 'Movies'], ['show', 'Shows'], ['anime', 'Anime']];
const typeLabel: Record<MediaType, string> = { movie: 'Movie', show: 'Show', anime: 'Anime' };

export function watchlistScreen(session: Session): Screen {
  return { name: 'watchlist', render: () => <Watchlist session={session} /> };
}

/** The result the website opens for a watchlist item (its `asResult`). */
function asResult(i: WatchItem): SearchResult {
  return { type: i.type, tmdbId: i.tmdbId, anilistId: i.anilistId, title: i.title, year: i.year, poster: i.poster, overview: '', libraryId: i.libraryId };
}

function progressText(p: WatchItem['progress']): string | null {
  if (!p || (!p.watched && !p.total)) return null;
  return p.total ? (p.watched || 0) + '/' + p.total + ' eps' : p.watched + ' eps';
}

/** The signed-in person's own Simkl / AniList lists, by status and type. */
export function Watchlist({ session }: { session: Session }) {
  const nav = useNav();
  const [links, setLinks] = useState<WatchLinks | null | undefined>(undefined);
  const [tries, setTries] = useState(0);
  const [status, setStatusState] = useState<WatchStatus>(session.watchStatus);
  const [type, setTypeState] = useState<TypeFilter>(session.watchType);
  const setStatus = (v: WatchStatus) => {
    session.watchStatus = v;
    setStatusState(v);
  };
  const setType = (v: TypeFilter) => {
    session.watchType = v;
    setTypeState(v);
  };
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setLinks(undefined);
    session.watchLinks().then((l) => live && setLinks(l));
    return () => {
      live = false;
    };
  }, [session, tries]);

  const connected = !!links && (links.simkl.connected || links.anilist.connected);
  const list = useLoad<{ items: WatchItem[]; errors: string[] }>(session, connected ? '/api/watchlist' : null);
  useFocusWhenReady(root, links !== undefined && (!connected || !!list.data || !!list.error));

  const items = list.data ? list.data.items : [];
  const ofType = items.filter((i) => type === 'all' || i.type === type);
  const count = (s: WatchStatus) => ofType.filter((i) => i.status === s).length;
  const shown = ofType.filter((i) => i.status === status);

  const tile = (i: WatchItem): TileData => {
    const matched = watchId(i) !== undefined;
    const sub = matched ? [i.year, typeLabel[i.type], progressText(i.progress)].filter(Boolean).join(' · ') : "Can't match this title yet";
    // Details offers Go to title for a library title and the watchlist button for all of them.
    const open = () => {
      if (matched) nav.push(detailsScreen(session, asResult(i)));
    };
    return { key: i.key, title: i.title, sub: sub || undefined, image: i.poster, onSelect: open };
  };

  let body;
  if (links === undefined) body = <p class="loading">Loading…</p>;
  else if (links === null) body = <LoadError message="Can't reach Foxbloom" onRetry={() => setTries(tries + 1)} />;
  else if (!connected) body = <p class="note wl-note">Link Simkl or AniList on the Foxbloom website to see your watchlist here.</p>;
  else if (list.error) body = <LoadError message={list.error} onRetry={list.retry} />;
  else if (!list.data) body = <p class="loading">Loading your lists…</p>;
  else
    body = (
      <div>
        <div class="wl-bar">
          <Segmented<WatchStatus>
            id="wl-status"
            options={WATCH_STATUSES.map((s): [WatchStatus, string] => [s, watchStatusLabel[s] + ' ' + count(s)])}
            value={status}
            onPick={setStatus}
          />
          <Segmented<TypeFilter> id="wl-type" options={TYPE_OPTIONS} value={type} onPick={setType} />
        </div>
        {list.data.errors.map((e) => (
          <p key={e} class="note wl-note">{e}</p>
        ))}
        {shown.length ? (
          <PosterGrid key={status + ':' + type} gridId={'wl-' + status + '-' + type} cols={7} height={700} tiles={shown.map(tile)} />
        ) : (
          <p class="note wl-note">Nothing here.</p>
        )}
      </div>
    );

  return (
    <div class="browse" data-screen="watchlist">
      <TopBar session={session} active="watchlist" />
      <div class="browse-body" ref={root}>
        {body}
      </div>
    </div>
  );
}
