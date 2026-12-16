import { useEffect, useRef, useState } from 'preact/hooks';
import { bannerTextClass } from '../components/banner';
import type { ComponentChildren, RefObject } from 'preact';
import { Ambient } from '../components/Ambient';
import { useCarousel } from '../components/useCarousel';
import { useNav, type Nav, type Screen } from '../app';
import { PosterGrid } from '../components/PosterGrid';
import { PosterRow, type TileData } from '../components/PosterRow';
import { SearchBox } from '../components/SearchBox';
import { Segmented } from '../components/Segmented';
import { TopBar } from '../components/TopBar';
import { LoadError, useLoad } from '../screens/useLoad';
import { useFocusWhenReady } from '../screens/useFocus';
import { useBannerScroll } from '../screens/useScrolled';
import { titleScreen } from '../screens/Title';
import type { Session } from '../session';
import { sized, TYPE_LABEL, TYPES, type MediaType } from '../types';
import { activeCount, filterQuery, resultTile, type Browse, type BrowseRow, type FeaturedItem, type SearchResult } from './data';
import { detailsScreen } from './Details';
import { discoverRowScreen } from './DiscoverRow';
import { filtersScreen } from './Filters';
import { requestScreen } from './Request';
import { ResultGrid } from './ResultGrid';

export function discoverScreen(session: Session): Screen {
  return { name: 'discover', render: () => <Discover session={session} /> };
}

const TYPE_OPTIONS = TYPES.map((t) => [t, TYPE_LABEL[t]] as [MediaType, string]);

/** The featured titles; `bar` (the type tabs, search and Filters) sits at its top, like the website's. */
function Banner({ session, items, index, box, bar }: { session: Session; items: FeaturedItem[]; index: number; box: RefObject<HTMLElement>; bar?: ComponentChildren }) {
  const nav = useNav();
  const item = items[index];
  const image = sized(item.backdrop || item.poster, 'w1280');
  // The next title's picture loads while this one shows, so the change doesn't flash an empty banner.
  useEffect(() => {
    const next = items.length > 1 ? items[(index + 1) % items.length] : null;
    const src = next ? sized(next.backdrop || next.poster, 'w1280') : null;
    if (src) new Image().src = src;
  }, [index, items]);
  const line = [item.year, item.certification].concat(item.facts).filter(Boolean).join(' · ');
  return (
    <section class={'banner' + (bar ? ' with-bar' : '')} ref={box}>
      <div class="banner-media">
        {image && <img class="banner-art" src={image} alt="" />}
        <div class="banner-shade" />
      </div>
      <div class={bannerTextClass(item.title)}>
        {bar}
        <h1>{item.title}</h1>
        {line && <p class="banner-line">{line}</p>}
        <p class="banner-overview">{item.overview}</p>
        <div class="banner-buttons">
          {item.libraryId ? (
            <button data-focusable data-key="dhero:play" class="btn btn-play" onClick={() => nav.push(titleScreen(session, item.libraryId!))}>
              Go to title
            </button>
          ) : item.requested ? (
            <span class="btn btn-play banner-note">Requested · waiting for approval</span>
          ) : (
            <button data-focusable data-key="dhero:play" class="btn btn-play" onClick={() => nav.push(requestScreen(session, item))}>
              Request
            </button>
          )}
          <button data-focusable data-key="dhero:details" class="btn btn-round" aria-label="More info" onClick={() => nav.push(detailsScreen(session, item))}>
            i
          </button>
        </div>
        {items.length > 1 && (
          <div class="banner-dots">
            {items.map((it, i) => (
              <span key={it.type + it.tmdbId + ':' + i} class={'banner-dot' + (i === index ? ' on' : '')} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function rowTiles(nav: Nav, session: Session, type: MediaType, row: BrowseRow): TileData[] {
  const tiles = row.items.map((r: SearchResult) => resultTile(r, () => nav.push(detailsScreen(session, r))));
  tiles.push({ key: 'more', title: 'See all', image: null, more: true, onSelect: () => nav.push(discoverRowScreen(session, type, row)) });
  return tiles;
}

/**
 * Discover: Movies / Shows / Anime tabs, a search box and Filters at the top of a banner of featured titles, then rows.
 * With filters set, a grid of matches replaces the rows; a search replaces the banner and rows with what it found.
 */
export function Discover({ session }: { session: Session }) {
  const nav = useNav();
  const [type, setType] = useState<MediaType>(session.discoverType);
  const [query, setQueryState] = useState(session.discoverQuery);
  const setQuery = (v: string) => {
    session.discoverQuery = v;
    setQueryState(v);
  };
  const q = query.trim();
  const found = useLoad<SearchResult[]>(session, q ? '/api/discover/search?type=' + type + '&q=' + encodeURIComponent(q) : null);
  const filters = session.discoverFilters[type];
  const count = activeCount(filters);
  const { data, error, retry } = useLoad<Browse>(session, '/api/discover/browse?type=' + type);
  const content = useRef<HTMLDivElement>(null);
  // Focus once when the first load finishes; switching tabs keeps the ring on the tab. With filters set the result grid
  // owns the focus (first tile, or the tile Back returns to), so this stays out of it.
  // Decided once per mount: a tab switch later must not move the ring off the tab that was pressed.
  const loaded = useRef(false);
  const startedSearching = useRef(!!q);
  const startedFiltered = useRef(count > 0);
  const switched = useRef(false);
  if (startedSearching.current ? found.data || found.error : data || error) loaded.current = true;
  // The banner's main button first (not the tabs above it), as before the tabs moved up.
  useFocusWhenReady(content, loaded.current && (startedSearching.current || !startedFiltered.current), undefined, '[data-key^="dhero:"]');

  const pick = (t: MediaType) => {
    session.discoverType = t;
    switched.current = true;
    setType(t);
  };
  const featured = data && !q ? data.featured : [];
  const bannerBox = useRef<HTMLElement>(null);
  const { index } = useCarousel(featured.length, bannerBox, type);
  const hero = featured.length ? featured[index] : null;
  const image = hero ? sized(hero.backdrop || hero.poster, 'w1280') : null;
  useBannerScroll(content, featured.length ? type : '');
  const typeName = TYPE_LABEL[type].toLowerCase();
  // Anime that TMDB lists as a movie or show is found under Anime only (the website does the same).
  const results = found.data ? found.data.filter((r) => type === 'anime' || !r.isAnime) : [];
  const bar = (
    <div class="discover-bar">
      <Segmented id="dtype" options={TYPE_OPTIONS} value={type} onPick={pick} />
      <SearchBox id="dsearch" label={'Search ' + typeName} placeholder={'Search ' + typeName + '…'} value={query} onChange={setQuery} />
      <button data-focusable data-key="dfilters" class="btn" onClick={() => nav.push(filtersScreen(session, type))}>
        {count > 0 ? 'Filters · ' + count : 'Filters'}
      </button>
    </div>
  );
  return (
    <div class="browse" data-screen="discover">
      <Ambient src={sized(image, 'w300')} />
      <TopBar session={session} active="discover" over={!!hero} />
      <div class="browse-body" data-scroll-area ref={content}>
        {hero ? <Banner session={session} items={featured} index={index} box={bannerBox} bar={bar} /> : bar}
        {q ? (
          <div>
            {found.error && <LoadError message={found.error} onRetry={found.retry} />}
            {!found.data && !found.error && <p class="loading">Searching…</p>}
            {results.length > 0 && <PosterGrid gridId={'d-' + type + '-search'} cols={7} tiles={results.map((r) => resultTile(r, () => nav.push(detailsScreen(session, r))))} />}
            {found.data && !results.length && <p class="loading">{'Nothing found for "' + q + '".'}</p>}
          </div>
        ) : count > 0 ? (
          <ResultGrid
            key={type + filterQuery(type, filters)}
            session={session}
            gridId={'d-' + type + '-filtered'}
            autoFocus={!switched.current}
            path={(page) => '/api/discover/filter?' + filterQuery(type, filters) + '&page=' + page}
            empty="Nothing matches these filters. Try loosening one."
          />
        ) : (
          <div>
            {error && <LoadError message={error} onRetry={retry} />}
            {!data && !error && <p class="loading">Loading…</p>}
            {data && data.rows.map((row) => (row.items.length ? <PosterRow key={type + row.id} rowId={'d-' + type + '-' + row.id} title={row.title} tiles={rowTiles(nav, session, type, row)} /> : null))}
          </div>
        )}
      </div>
    </div>
  );
}
