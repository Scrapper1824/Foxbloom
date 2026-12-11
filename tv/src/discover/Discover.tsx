import { useRef, useState } from 'preact/hooks';
import { useNav, type Nav, type Screen } from '../app';
import { PosterRow, type TileData } from '../components/PosterRow';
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

function Banner({ session, item }: { session: Session; item: FeaturedItem }) {
  const nav = useNav();
  const image = sized(item.backdrop || item.poster, 'w1280');
  const line = [item.year, item.certification].concat(item.facts).filter(Boolean).join(' · ');
  return (
    <section class="banner">
      <div class="banner-media">
        {image && <img class="banner-art" src={image} alt="" />}
        <div class="banner-shade" />
      </div>
      <div class="banner-text">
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
      </div>
    </section>
  );
}

function rowTiles(nav: Nav, session: Session, type: MediaType, row: BrowseRow): TileData[] {
  const tiles = row.items.map((r: SearchResult) => resultTile(r, () => nav.push(detailsScreen(session, r))));
  tiles.push({ key: 'more', title: 'See all', image: null, more: true, onSelect: () => nav.push(discoverRowScreen(session, type, row)) });
  return tiles;
}

/** Discover: Movies / Shows / Anime tabs, a banner of featured titles, then rows; with filters set, a grid of matches instead. */
export function Discover({ session }: { session: Session }) {
  const nav = useNav();
  const [type, setType] = useState<MediaType>(session.discoverType);
  const filters = session.discoverFilters[type];
  const count = activeCount(filters);
  const { data, error, retry } = useLoad<Browse>(session, '/api/discover/browse?type=' + type);
  const content = useRef<HTMLDivElement>(null);
  // Focus once when the first load finishes; switching tabs keeps the ring on the tab. With filters set the result grid
  // owns the focus (first tile, or the tile Back returns to), so this stays out of it.
  // Decided once per mount: a tab switch later must not move the ring off the tab that was pressed.
  const loaded = useRef(false);
  const startedFiltered = useRef(count > 0);
  const switched = useRef(false);
  if (data || error) loaded.current = true;
  useFocusWhenReady(content, loaded.current && !startedFiltered.current);

  const pick = (t: MediaType) => {
    session.discoverType = t;
    switched.current = true;
    setType(t);
  };
  const hero = data && data.featured.length ? data.featured[0] : null;
  const image = hero ? sized(hero.backdrop || hero.poster, 'w1280') : null;
  useBannerScroll(content, hero ? hero.title : '');
  return (
    <div class="browse" data-screen="discover">
      {image && <img class="ambient" src={sized(image, 'w300')!} alt="" />}
      <TopBar session={session} active="discover" over={!!hero} />
      <div class="browse-body" data-scroll-area ref={content}>
        {hero && <Banner session={session} item={hero} />}
        <div class="discover-bar">
          <Segmented id="dtype" options={TYPE_OPTIONS} value={type} onPick={pick} />
          <button data-focusable data-key="dfilters" class="btn" onClick={() => nav.push(filtersScreen(session, type))}>
            {count > 0 ? 'Filters · ' + count : 'Filters'}
          </button>
        </div>
        {count > 0 ? (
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
