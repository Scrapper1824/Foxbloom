import { useRef, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { SearchBox } from '../components/SearchBox';
import { Segmented } from '../components/Segmented';
import { PosterGrid } from '../components/PosterGrid';
import type { TileData } from '../components/PosterRow';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import { sized, TYPE_LABEL, TYPES, type CollectionSummary, type Media, type MediaType } from '../types';
import { collectionTile, downloadedIn } from './Collection';
import { titleScreen } from './Title';
import { useFocusWhenReady } from './useFocus';
import { LoadError, useLoad } from './useLoad';

/** The Library's tabs: a kind of title each, and the collections. */
type Tab = MediaType | 'collections';
const TAB_OPTIONS = TYPES.map((t) => [t, TYPE_LABEL[t]] as [Tab, string]).concat([['collections', 'Collections']]);
const KEY = 'foxbloom.tv.libraryType';

/** The tab you looked at last (Movies the first time), like the website. */
function lastTab(): Tab {
  try {
    const t = localStorage.getItem(KEY) as Tab | null;
    if (t && TAB_OPTIONS.some((o) => o[0] === t)) return t;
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

/** Everything downloaded, one type at a time or by collection, as a grid of posters; the search box beside the tabs finds them by name. */
export function Library({ session }: { session: Session }) {
  const nav = useNav();
  const [tab, setTab] = useState<Tab>(lastTab);
  const [query, setQueryState] = useState(session.libraryQuery);
  const setQuery = (v: string) => {
    session.libraryQuery = v;
    setQueryState(v);
  };
  // Two loads, one of them idle: switching tabs must never draw one kind's answer as the other.
  const media = useLoad<Media[]>(session, tab === 'collections' ? null : '/api/media?type=' + tab);
  const collections = useLoad<CollectionSummary[]>(session, tab === 'collections' ? '/api/collections' : null);
  const { data, error, retry } = tab === 'collections' ? collections : media;
  const content = useRef<HTMLDivElement>(null);
  // Focus the page once; switching tabs later must leave the focus on the tab buttons.
  const seen = useRef(false);
  if (data || error) seen.current = true;
  useFocusWhenReady(content, seen.current);

  const pick = (t: Tab) => {
    try {
      localStorage.setItem(KEY, t);
    } catch (e) {
      /* storage unavailable: Library just opens Movies next time */
    }
    setTab(t);
  };
  const lower = query.toLowerCase();
  const named = (name: string) => !lower || name.toLowerCase().indexOf(lower) >= 0;
  const tiles =
    tab === 'collections'
      ? (collections.data || []).filter((c) => downloadedIn(c).length > 0 && named(c.name)).map((c) => collectionTile(session, nav, c))
      : (media.data || []).filter((m) => playable(m) && named(m.title)).map((m) => mediaTile(session, nav, m));
  const tabName = tab === 'collections' ? 'collections' : TYPE_LABEL[tab].toLowerCase();
  const none = tab === 'collections' ? 'No collections yet. Titles that belong together are grouped here once two of them are in the library.' : 'No ' + tabName + ' downloaded yet.';
  return (
    <div class="browse">
      <TopBar session={session} active="library" />
      <div class="browse-body" data-scroll-area ref={content}>
        <div class="page-bar">
          <Segmented id="type" options={TAB_OPTIONS} value={tab} onPick={pick} />
          <SearchBox id="lib:search" label={'Find in ' + tabName} placeholder={'Find in ' + tabName} value={query} onChange={setQuery} />
        </div>
        {error && <LoadError message={error} onRetry={retry} />}
        {!data && !error && <p class="loading">Loading…</p>}
        {data && !tiles.length && <p class="loading">{query ? 'Nothing in your ' + tabName + ' matches "' + query + '".' : none}</p>}
        {data && tiles.length > 0 && <PosterGrid key={tab} gridId={'lib-' + tab} cols={7} tiles={tiles} />}
      </div>
    </div>
  );
}
