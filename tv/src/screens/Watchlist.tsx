import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';

export function watchlistScreen(session: Session): Screen {
  return { name: 'watchlist', render: () => <Watchlist session={session} /> };
}

/** Stub: the real Watchlist screen arrives in a later task. */
export function Watchlist({ session }: { session: Session }) {
  return (
    <div class="browse" data-screen="watchlist">
      <TopBar session={session} active="watchlist" />
      <div class="browse-body">
        <p class="loading">Coming soon</p>
      </div>
    </div>
  );
}
