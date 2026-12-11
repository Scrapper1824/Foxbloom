import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import type { WatchStatus } from '../discover/data';
import type { MediaType } from '../types';

/** Stub: the watchlist status picker arrives in a later task. */
export function watchStatusScreen(
  session: Session,
  r: { type: MediaType; id: number; title: string; year: number | null; poster: string | null },
  _current: WatchStatus | null,
): Screen {
  return {
    name: 'watch-status',
    render: () => (
      <div class="browse">
        <TopBar session={session} active="discover" />
        <div class="browse-body">
          <h1>{r.title}</h1>
          <p class="loading">Coming soon</p>
        </div>
      </div>
    ),
  };
}
