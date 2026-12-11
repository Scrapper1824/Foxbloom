import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import type { MediaType } from '../types';

/** Stub: the filters screen arrives in a later task. */
export function filtersScreen(session: Session, type: MediaType): Screen {
  return {
    name: 'filters',
    render: () => (
      <div class="browse" data-type={type}>
        <TopBar session={session} active="discover" />
        <div class="browse-body">
          <p class="loading">Coming soon</p>
        </div>
      </div>
    ),
  };
}
