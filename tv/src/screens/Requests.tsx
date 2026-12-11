import { useEffect, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { withAdminPin } from '../adminPin';
import { ListPage } from '../components/ListPage';
import { ListRow, type RowAction } from '../components/ListRow';
import type { Session, SessionInfo } from '../session';
import { timeAgo } from '../time';
import { sized, type MediaRequest, type MediaType } from '../types';
import { ActionState, useActionState } from './actionState';
import { LoadError } from './useLoad';
import { usePoll } from './usePoll';
import { titleScreen } from './Title';

const TYPE_LABEL: Record<MediaType, string> = { movie: 'Movie', show: 'Show', anime: 'Anime' };
const STATUS: Record<MediaRequest['status'], { text: string; tone: 'warn' | 'ok' | 'danger' }> = {
  pending: { text: 'Waiting for approval', tone: 'warn' },
  approved: { text: 'Approved', tone: 'ok' },
  denied: { text: 'Declined', tone: 'danger' },
};

export function requestsScreen(session: Session): Screen {
  // Made once per opening: what the buttons are doing outlives the PIN screen that covers this one.
  const actions = new ActionState();
  return { name: 'requests', render: () => <Requests session={session} actions={actions} /> };
}

function seasonText(r: MediaRequest): string | null {
  if (r.type === 'movie' || !r.seasons) return null;
  if (!r.seasons.length) return 'No seasons picked';
  const named = r.seasons.slice().sort((a, b) => a - b).map((s) => (s === 0 ? 'Specials' : 'S' + s));
  return named.length > 6 ? named.length + ' seasons' : named.join(', ');
}

/** What people asked for: waiting first, then what was decided. Admins approve or decline; others withdraw their own. */
function Requests({ session, actions }: { session: Session; actions: ActionState }) {
  const nav = useNav();
  const [info, setInfo] = useState<SessionInfo | null>(null);
  useEffect(() => {
    let live = true;
    session.info().then((i) => live && setInfo(i), () => {}); // no answer: no extras
    return () => {
      live = false;
    };
  }, [session]);
  const list = usePoll<MediaRequest[]>(session, '/api/requests', () => 30000);
  useActionState(actions, list.reload);
  const isAdmin = !!info && info.role === 'admin';
  const ready = !!info && (!!list.data || !!list.error);

  const rowFor = (r: MediaRequest) => {
    const key = 'req:' + r.id;
    const busy = !!actions.busy[key];
    const act = (verb: 'approve' | 'deny' | 'withdraw') => {
      const work = () =>
        actions.run(nav, session, key, () =>
          verb === 'withdraw' ? session.send('DELETE', '/api/requests/' + r.id) : session.send('POST', '/api/requests/' + r.id + '/' + verb),
        );
      if (verb === 'withdraw') work();
      else withAdminPin(nav, session, work);
    };
    const buttons: RowAction[] =
      r.status !== 'pending'
        ? []
        : isAdmin
          ? [
              { key: 'approve', label: 'Approve', disabled: busy, onPick: () => act('approve') },
              { key: 'decline', label: 'Decline', danger: true, disabled: busy, onPick: () => act('deny') },
            ]
          : [{ key: 'withdraw', label: 'Withdraw', disabled: busy, onPick: () => act('withdraw') }];
    const seasons = seasonText(r);
    const sub = [TYPE_LABEL[r.type], seasons, isAdmin ? 'requested by ' + r.username : null, timeAgo(r.createdAt)].filter(Boolean).join(' · ');
    const status = STATUS[r.status];
    return (
      <ListRow
        key={r.id}
        id={r.id}
        focusKey={key}
        title={r.title + (r.year ? ' (' + r.year + ')' : '')}
        sub={sub}
        image={sized(r.poster, 'w154')}
        badge={status}
        badgeNote={r.decidedBy && r.status !== 'pending' ? 'by ' + r.decidedBy : undefined}
        error={actions.errors[key]}
        onOpen={r.mediaId ? () => nav.push(titleScreen(session, r.mediaId!)) : undefined}
        actions={buttons}
      />
    );
  };

  const pending = list.data ? list.data.filter((r) => r.status === 'pending') : [];
  const decided = list.data ? list.data.filter((r) => r.status !== 'pending') : [];
  let body;
  if (list.error) body = <LoadError message={list.error} onRetry={list.retry} />;
  else if (!list.data || !info) body = <p class="loading">Loading…</p>;
  else if (!list.data.length) body = <p class="note">{isAdmin ? 'No requests waiting.' : "You haven't requested anything yet. Find something on Discover."}</p>;
  else
    body = (
      <div>
        {pending.length > 0 && (
          <>
            <h2 class="list-heading">Waiting ({pending.length})</h2>
            {pending.map(rowFor)}
          </>
        )}
        {decided.length > 0 && (
          <>
            <h2 class="list-heading">Recently decided</h2>
            {decided.map(rowFor)}
          </>
        )}
      </div>
    );

  return (
    <ListPage actions={actions}
      session={session}
      active="requests"
      ready={ready}
      title="Requests"
      intro={isAdmin ? 'Titles asked for by users whose requests need your approval. Approving adds the title and starts searching.' : "What you've asked for. An admin approves each request before it downloads."}
    >
      {body}
    </ListPage>
  );
}
