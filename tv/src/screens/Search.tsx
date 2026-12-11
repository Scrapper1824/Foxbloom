import { useEffect, useRef, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { OfflineError } from '../api';
import { PosterRow } from '../components/PosterRow';
import { TopBar } from '../components/TopBar';
import { detailsScreen } from '../discover/Details';
import { resultTile, type SearchResult } from '../discover/data';
import { Field, Keyboard } from '../keyboard';
import type { Session } from '../session';
import type { Media, MediaType } from '../types';
import { mediaTile, playable } from './Library';
import { useFocusWhenReady } from './useFocus';
import { LoadError, useLoad } from './useLoad';

export function searchScreen(session: Session): Screen {
  return { name: 'search', render: () => <Search session={session} /> };
}

/** How long typing must pause before the website's search is asked. */
const PAUSE_MS = 600;
const TYPES: { type: MediaType; label: string }[] = [
  { type: 'movie', label: 'Movies' },
  { type: 'show', label: 'Shows' },
  { type: 'anime', label: 'Anime' },
];

type Found = Record<MediaType, SearchResult[]>;

/** What /api/discover/search found for one query; `for` is the query it answers. */
interface Discovered {
  for: string;
  found: Found | null;
  error: string | null;
}

/** Finds titles by name: downloaded ones to watch, then new movies, shows and anime to request. Type on the on-screen keyboard. */
export function Search({ session }: { session: Session }) {
  const nav = useNav();
  const [query, setQueryState] = useState(session.searchQuery);
  const setQuery = (f: (v: string) => string) => {
    session.searchQuery = f(session.searchQuery);
    setQueryState(session.searchQuery);
  };
  const { data, error, retry } = useLoad<Media[]>(session, '/api/media');
  const [discovered, setDiscovered] = useState<Discovered | null>(null);
  const [tries, setTries] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const q = query.trim();

  // Asks the website's search once typing has paused. A newer query (or leaving) drops an older reply.
  useEffect(() => {
    // Coming back with a saved query: search at once, so Back finds the tile that was focused.
    const wait = first.current ? 0 : PAUSE_MS;
    first.current = false;
    setDiscovered(null);
    if (!q) return;
    let live = true;
    const timer = setTimeout(() => {
      // Each type answers (or fails) on its own: the rows that came back show; the error only when none did.
      type Answer = { items: SearchResult[]; error: any; failed: boolean };
      const ask = (type: MediaType): Promise<Answer> =>
        session.get<SearchResult[]>('/api/discover/search?type=' + type + '&q=' + encodeURIComponent(q)).then(
          (items) => ({ items: items || [], error: null, failed: false }),
          (error) => ({ items: [], error: error, failed: true }),
        );
      Promise.all([ask('movie'), ask('show'), ask('anime')]).then((r) => {
        if (!live) return;
        if (r[0].failed && r[1].failed && r[2].failed) {
          const e = r[0].error;
          setDiscovered({ for: q, found: null, error: e instanceof OfflineError ? "Can't reach Foxbloom" : 'Something went wrong: ' + (e && e.message ? e.message : 'try again') });
        } else setDiscovered({ for: q, found: { movie: r[0].items, show: r[1].items, anime: r[2].items }, error: null });
      });
    }, wait);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, tries, session]);

  // Take the saved focus once, when the library list and (for a saved query) the new titles exist.
  const settled = useRef(false);
  if (!settled.current && (!!data || !!error) && (!q || (discovered !== null && discovered.for === q))) settled.current = true;
  useFocusWhenReady(content, settled.current);

  const lower = q.toLowerCase();
  const mine = data && lower ? data.filter((m) => playable(m) && m.title.toLowerCase().indexOf(lower) >= 0) : [];
  const current = discovered && discovered.for === q ? discovered : null;
  const open = (r: SearchResult) => () => nav.push(detailsScreen(session, r));
  // Anime that TMDB lists as a movie or show is shown under Anime only (the website does the same).
  const rows =
    current && current.found
      ? TYPES.map((t) => {
          const items = current.found![t.type].filter((r) => t.type === 'anime' || !r.isAnime);
          return items.length ? <PosterRow key={t.type} rowId={'search-' + t.type} title={t.label} visible={3} tiles={items.map((r) => resultTile(r, open(r)))} /> : null;
        })
      : [];
  const anyNew = rows.some((r) => !!r);
  return (
    <div class="browse">
      <TopBar session={session} active="search" />
      <div class="browse-body search-body" data-scroll-area ref={content}>
        <div class="search-left">
          <Field label="Search" value={query} onValue={(v) => setQuery(() => v)} active onActivate={() => {}} placeholder="Type a title" />
          <Keyboard onType={(c) => setQuery((v) => (v + c).slice(0, 60))} onBackspace={() => setQuery((v) => v.slice(0, -1))} onDone={() => setQuery(() => '')} doneLabel="Clear" />
        </div>
        <div class="search-results">
          {error && <LoadError message={error} onRetry={retry} />}
          {!error && !q && <p class="loading">Type to find something to watch.</p>}
          {!error && q && !data && <p class="loading">Searching…</p>}
          {mine.length > 0 && <PosterRow rowId="search" title="In your library" visible={3} tiles={mine.map((m) => mediaTile(session, nav, m))} />}
          {q && !current && <p class="loading">Looking for new titles…</p>}
          {current && current.error && <LoadError message={current.error} onRetry={() => setTries(tries + 1)} />}
          {rows}
          {data && q && !mine.length && current && !current.error && !anyNew && <p class="loading">{'Nothing matches "' + q + '".'}</p>}
        </div>
      </div>
    </div>
  );
}
