import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import type { MediaType } from '../types';

/** Stub: the "See all" screen for one Discover row arrives in a later task. */
export function discoverRowScreen(session: Session, type: MediaType, row: { id: string; title: string }): Screen {
  return {
    name: 'discover-row:' + type + ':' + row.id,
    render: () => (
      <div class="browse">
        <TopBar session={session} active="discover" />
        <div class="browse-body">
          <h1>{row.title}</h1>
          <p class="loading">Coming soon</p>
        </div>
      </div>
    ),
  };
}
