import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';

export function historyScreen(session: Session): Screen {
  return { name: 'history', render: () => <History session={session} /> };
}

// Stub until its task lands.
function History({ session }: { session: Session }) {
  return (
    <div class="browse" data-screen="history">
      <TopBar session={session} active="history" />
      <div class="browse-body">
        <h1>History</h1>
      </div>
    </div>
  );
}
