import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';

export function requestsScreen(session: Session): Screen {
  return { name: 'requests', render: () => <Requests session={session} /> };
}

// Stub until its task lands.
function Requests({ session }: { session: Session }) {
  return (
    <div class="browse" data-screen="requests">
      <TopBar session={session} active="requests" />
      <div class="browse-body">
        <h1>Requests</h1>
      </div>
    </div>
  );
}
