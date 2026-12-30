import { useRef } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { PosterGrid } from '../components/PosterGrid';
import type { TileData } from '../components/PosterRow';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import { sized, type CollectionDetail, type CollectionSummary, type MediaType } from '../types';
import { mediaTile, playable } from './Library';
import { useFocusWhenReady } from './useFocus';
import { LoadError, useLoad } from './useLoad';

const ONE: Record<MediaType, string> = { movie: 'movie', show: 'show', anime: 'anime' };
const MANY: Record<MediaType, string> = { movie: 'movies', show: 'shows', anime: 'anime' };

/** The titles the TV can play; like the rest of its Library it leaves out what isn't downloaded. */
export const downloadedIn = (c: CollectionSummary) => c.items.filter((i) => i.downloaded);

/** "8 movies", or "5 titles" for a mix (the website's countText). */
function countText(items: { type: MediaType }[]): string {
  const type = items[0].type;
  if (items.some((i) => i.type !== type)) return items.length + ' titles';
  return items.length + ' ' + (items.length === 1 ? ONE : MANY)[type];
}

export function collectionTile(session: Session, nav: ReturnType<typeof useNav>, c: CollectionSummary): TileData {
  return { key: 'c' + c.id, title: c.name, sub: countText(downloadedIn(c)), image: sized(c.poster, 'w342'), onSelect: () => nav.push(collectionScreen(session, c.id, c.name)) };
}

export function collectionScreen(session: Session, id: number, name: string): Screen {
  return { name: 'collection', render: () => <Collection session={session} id={id} name={name} /> };
}

/** One collection: its downloaded titles, oldest first. Making and changing collections is done on the website. */
export function Collection({ session, id, name }: { session: Session; id: number; name: string }) {
  const nav = useNav();
  const { data, error, retry } = useLoad<CollectionDetail>(session, '/api/collections/' + id);
  const content = useRef<HTMLDivElement>(null);
  useFocusWhenReady(content, !!(data || error));
  const list = data ? data.titles.filter(playable) : [];
  return (
    <div class="browse">
      <TopBar session={session} active="library" />
      <div class="browse-body" data-scroll-area ref={content}>
        <h1 class="collection-title">{data ? data.name : name}</h1>
        {error && <LoadError message={error} onRetry={retry} />}
        {!data && !error && <p class="loading">Loading…</p>}
        {data && !list.length && <p class="loading">Nothing in this collection is downloaded.</p>}
        {list.length > 0 && <PosterGrid gridId={'coll-' + id} cols={7} tiles={list.map((m) => mediaTile(session, nav, m))} />}
      </div>
    </div>
  );
}
