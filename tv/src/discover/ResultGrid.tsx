import { useNav } from '../app';
import { PosterGrid } from '../components/PosterGrid';
import type { Session } from '../session';
import { LoadError, useLoad } from '../screens/useLoad';
import { resultTile, type Page } from './data';
import { detailsScreen } from './Details';

/** Stub: only page 1 for now; paging arrives in a later task. */
export function ResultGrid({ session, gridId, path, empty }: { session: Session; gridId: string; path: (page: number) => string; empty: string }) {
  const nav = useNav();
  const { data, error, retry } = useLoad<Page>(session, path(1));
  if (error) return <LoadError message={error} onRetry={retry} />;
  if (!data) return <p class="loading">Loading…</p>;
  if (!data.items.length) return <p class="loading">{empty}</p>;
  return <PosterGrid gridId={gridId} cols={7} tiles={data.items.map((r) => resultTile(r, () => nav.push(detailsScreen(session, r))))} />;
}
