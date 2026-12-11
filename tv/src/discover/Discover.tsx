import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';

export function discoverScreen(session: Session): Screen {
  return { name: 'discover', render: () => <Discover session={session} /> };
}

/** Stub: the real Discover screen arrives in a later task. */
export function Discover({ session }: { session: Session }) {
  return (
    <div class="browse" data-screen="discover">
      <TopBar session={session} active="discover" />
      <div class="browse-body">
        <p class="loading">Coming soon</p>
      </div>
    </div>
  );
}
