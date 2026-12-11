import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import type { MediaType } from '../types';
import { ResultGrid } from './ResultGrid';

/** "See all" for one Discover row: its titles as pages in a grid. */
export function discoverRowScreen(session: Session, type: MediaType, row: { id: string; title: string }): Screen {
  return {
    name: 'discover-row:' + type + ':' + row.id,
    render: () => (
      <div class="browse">
        <TopBar session={session} active="discover" />
        <div class="browse-body">
          <h1 class="page-title">{row.title}</h1>
          <ResultGrid
            session={session}
            gridId={'drow-' + type + '-' + row.id}
            autoFocus
            path={(p) => '/api/discover/row?type=' + type + '&row=' + encodeURIComponent(row.id) + '&page=' + p}
            empty="Nothing here right now."
          />
        </div>
      </div>
    ),
  };
}
