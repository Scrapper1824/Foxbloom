import { useRef, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { SearchBox } from '../components/SearchBox';
import { Segmented } from '../components/Segmented';
import { PosterGrid } from '../components/PosterGrid';
import type { TileData } from '../components/PosterRow';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import { sized, TYPE_LABEL, TYPES, type Media, type MediaType } from '../types';
import { titleScreen } from './Title';
import { useFocusWhenReady } from './useFocus';
import { LoadError, useLoad } from './useLoad';

const TYPE_OPTIONS = TYPES.map((t) => [t, TYPE_LABEL[t]] as [MediaType, string]);
const KEY = 'foxbloom.tv.libraryType';

/** The type you looked at last (Movies the first time), like the website. */
function lastType(): MediaType {
  try {
    const t = localStorage.getItem(KEY) as MediaType | null;
    if (t && TYPES.indexOf(t) >= 0) return t;
  } catch (e) {
    /* storage unavailable */
  }
  return 'movie';
}

export function libraryScreen(session: Session): Screen {
  return { name: 'library', render: () => <Library session={session} /> };
}

/** Only what the TV can play: titles with at least one downloaded file. */
export const playable = (m: Media) => (m.type === 'movie' ? m.has_file : m.episodeFileCount > 0);

export function mediaSub(m: Media): string {
  const eps = m.type !== 'movie' && m.episodeCount > 0 ? (m.episodeFileCount >= m.episodeCount ? 'All ' + m.episodeCount + ' eps' : m.episodeFileCount + ' of ' + m.episodeCount + ' eps') : '';
  return [m.year, eps].filter(Boolean).join(' · ');
}

export function mediaTile(session: Session, nav: ReturnType<typeof useNav>, m: Media): TileData {
  return { key: 'm' + m.id, title: m.title, sub: mediaSub(m), image: sized(m.poster, 'w342'), onSelect: () => nav.push(titleScreen(session, m.id)) };
}

/** Everything downloaded, one type at a time, as a grid of posters; the search box beside the types finds titles by name. */
export function Library({ session }: { session: Session }) {
  const nav = useNav();
  const [type, setType] = useState<MediaType>(lastType);
  const [query, setQueryState] = useState(session.libraryQuery);
  const setQuery = (v: string) => {
    session.libraryQuery = v;
    setQueryState(v);
  };
  const { data, error, retry } = useLoad<Media[]>(session, '/api/media?type=' + type);
  const content = useRef<HTMLDivElement>(null);
  // Focus the page once; switching type later must leave the focus on the type buttons.
  const seen = useRef(false);
  if (data || error) seen.current = true;
  useFocusWhenReady(content, seen.current);

  const pick = (t: MediaType) => {
    try {
      localStorage.setItem(KEY, t);
    } catch (e) {
      /* storage unavailable: Library just opens Movies next time */
    }
    setType(t);
  };
  const lower = query.toLowerCase();
  const list = data ? data.filter((m) => playable(m) && (!lower || m.title.toLowerCase().indexOf(lower) >= 0)) : [];
  const typeName = TYPE_LABEL[type].toLowerCase();
  return (
    <div class="browse">
      <TopBar session={session} active="library" />
      <div class="browse-body" data-scroll-area ref={content}>
        <div class="page-bar">
          <Segmented id="type" options={TYPE_OPTIONS} value={type} onPick={pick} />
          <SearchBox id="lib:search" label={'Find in ' + typeName} placeholder={'Find in ' + typeName} value={query} onChange={setQuery} />
        </div>
        {error && <LoadError message={error} onRetry={retry} />}
        {!data && !error && <p class="loading">Loading…</p>}
        {data && !list.length && <p class="loading">{query ? 'Nothing in your ' + typeName + ' matches "' + query + '".' : 'No ' + typeName + ' downloaded yet.'}</p>}
        {data && list.length > 0 && <PosterGrid gridId={'lib-' + type} cols={7} tiles={list.map((m) => mediaTile(session, nav, m))} />}
      </div>
    </div>
  );
}
