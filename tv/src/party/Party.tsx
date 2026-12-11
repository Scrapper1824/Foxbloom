import type { Screen } from '../app';
import type { Session } from '../session';

/** A watch party. (Filled in by the party player task; until then it only says it is joining.) */
export function partyScreen(session: Session, partyId: string): Screen {
  return {
    name: 'party',
    render: () => (
      <div class="player player-msg" data-screen="party" data-party={partyId}>
        <p class="loading">Joining the watch party…</p>
      </div>
    ),
  };
}
