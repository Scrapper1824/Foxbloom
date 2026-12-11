import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';

export function downloadsScreen(session: Session): Screen {
  return { name: 'downloads', render: () => <Downloads session={session} /> };
}

// Stub until its task lands.
function Downloads({ session }: { session: Session }) {
  return (
    <div class="browse" data-screen="downloads">
      <TopBar session={session} active="downloads" />
      <div class="browse-body">
        <h1>Downloads</h1>
      </div>
    </div>
  );
}
