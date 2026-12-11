import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import type { SearchResult } from './data';

/** Stub: the request screen arrives in a later task. */
export function requestScreen(session: Session, r: SearchResult): Screen {
  return {
    name: 'request',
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
