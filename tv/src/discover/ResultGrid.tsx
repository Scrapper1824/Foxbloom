import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useNav } from '../app';
import { PosterGrid } from '../components/PosterGrid';
import { focusElement } from '../focus';
import { peekPendingFocus, takePendingFocus } from '../restore';
import type { Session } from '../session';
import { LoadError, useLoad } from '../screens/useLoad';
import { mergePages, resultTile, type Page } from './data';
import { detailsScreen } from './Details';

const FEW = 12;
const MAX_AUTO_PAGES = 4;

/**
 * Pages of results as a poster grid: page 1 on mount, the next page when the focus nears the end (one request at a time).
 * Like the website, a short first answer (under 12 titles) keeps loading up to 4 pages by itself.
 * `autoFocus` puts the focus ring on the first tile when the results arrive (unless Back is restoring one).
 */
export function ResultGrid({ session, gridId, path, empty, autoFocus }: { session: Session; gridId: string; path: (page: number) => string; empty: string; autoFocus?: boolean }) {
  const nav = useNav();
  const firstPath = path(1);
  // Coming Back to a tile in this grid: the pages that were loaded before are still in the session.
  const [restored] = useState<Page[] | null>(() => {
    const c = session.resultPages[firstPath];
    const k = peekPendingFocus();
    return c && k && k.indexOf(gridId + ':') === 0 ? c : null;
  });
  const first = useLoad<Page>(session, restored ? null : firstPath);
  const [more, setMore] = useState<Page[]>([]);
  const busy = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef({ path, first: first.data, more });
  latest.current = { path, first: first.data, more };

  // A different query (the path of page 1 changed) starts over.
  useEffect(() => {
    busy.current = false;
    setMore([]);
  }, [firstPath]);

  const pages = restored ? restored.concat(more) : first.data ? [first.data].concat(more) : [];
  if (pages.length) session.resultPages[firstPath] = pages;
  const last = pages.length ? pages[pages.length - 1] : null;
  const items = mergePages(pages);

  const loadNext = () => {
    const cur = latest.current;
    const all = restored ? restored.concat(cur.more) : cur.first ? [cur.first].concat(cur.more) : [];
    if (busy.current || !all.length) return;
    const next = all[all.length - 1].nextPage;
    if (next === null || next === undefined) return;
    busy.current = true;
    const p = cur.path(1);
    session.get<Page>(cur.path(next)).then(
      (page) => {
        if (latest.current.path(1) !== p) return;
        busy.current = false;
        setMore((m) => m.concat([page]));
      },
      () => {
        busy.current = false; // the next time the focus nears the end tries again
      },
    );
  };

  // A short first answer: keep going on our own.
  useEffect(() => {
    if (last && last.nextPage !== null && items.length < FEW && pages.length < MAX_AUTO_PAGES) loadNext();
  }, [pages.length]);

  // Focus: Back restores the opened tile; otherwise the first tile when asked to.
  const ready = items.length > 0;
  useLayoutEffect(() => {
    if (!ready || !box.current) return;
    const root = (box.current.closest('.screen-root') as HTMLElement | null) || box.current;
    const key = peekPendingFocus();
    const el = key ? box.current.querySelector<HTMLElement>('[data-key="' + key + '"]') : null;
    const mine = !!key && key.indexOf(gridId + ':') === 0;
    const firstTile = () => {
      const f = box.current && box.current.querySelector<HTMLElement>('[data-focusable]');
      if (f) focusElement(f, root);
    };
    if (el) {
      // Drawn together with the screen (restored pages): App itself takes the key right after this effect.
      if (!restored) {
        takePendingFocus();
        focusElement(el, root);
      }
    } else if (mine) {
      takePendingFocus(); // that tile is gone: don't leave the key for something else
      if (restored) setTimeout(firstTile, 0); // App puts the focus on the screen's first button after this effect
      else firstTile();
    } else if (autoFocus && !key) firstTile();
  }, [ready]);

  if (first.error) return <LoadError message={first.error} onRetry={first.retry} />;
  if (!restored && !first.data) return <p class="loading">Loading…</p>;
  if (!items.length && last && last.nextPage !== null && pages.length < MAX_AUTO_PAGES) return <p class="loading">Loading…</p>;
  if (!items.length) return <p class="loading">{empty}</p>;
  return (
    <div ref={box}>
      <PosterGrid gridId={gridId} cols={7} tiles={items.map((r) => resultTile(r, () => nav.push(detailsScreen(session, r))))} onNearEnd={loadNext} />
    </div>
  );
}
