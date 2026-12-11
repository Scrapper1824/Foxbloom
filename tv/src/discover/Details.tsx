import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import type { SearchResult } from './data';

/** Stub: the title details screen arrives in a later task. */
export function detailsScreen(session: Session, r: SearchResult): Screen {
  return {
    name: 'details',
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
