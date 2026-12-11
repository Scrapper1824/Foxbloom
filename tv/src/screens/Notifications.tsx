import { useEffect, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { ListPage } from '../components/ListPage';
import { ListRow, type RowAction } from '../components/ListRow';
import { inviteTitle, sharedNotifications, unreadCount, useNotificationList, type Notification } from '../notifications';
import { partyScreen } from '../party/Party';
import type { Session } from '../session';
import { timeAgo } from '../time';

export function notificationsScreen(session: Session): Screen {
  return { name: 'notifications', render: () => <Notifications session={session} /> };
}

/** The watch-party invites: Join while the party is running, Dismiss, and Mark all read. */
function Notifications({ session }: { session: Session }) {
  const nav = useNav();
  const list = useNotificationList(session);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const poller = sharedNotifications(session);
  useEffect(() => {
    poller.refresh();
  }, []);

  /** One write, then the list is asked for again. */
  const write = (key: string, send: () => Promise<unknown>, then?: () => void) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    send().then(
      () => {
        setBusy('');
        poller.refresh();
        if (then) then();
      },
      (e) => {
        setBusy('');
        setError(e && e.message ? e.message : 'Something went wrong, try again');
      },
    );
  };
  const join = (n: Notification) => {
    session.send('POST', '/api/notifications/read', { ids: [n.id] }).then(() => poller.refresh(), () => {});
    nav.push(partyScreen(session, n.payload.partyId));
  };
  const rowFor = (n: Notification) => {
    const key = 'note:' + n.id;
    const buttons: RowAction[] = [];
    if (n.active) buttons.push({ key: 'join', label: 'Join', onPick: () => join(n) });
    buttons.push({ key: 'dismiss', label: 'Dismiss', disabled: busy === key, onPick: () => write(key, () => session.send('DELETE', '/api/notifications/' + n.id)) });
    return (
      <ListRow
        key={n.id}
        id={n.id}
        focusKey={key}
        title={n.payload.from + ' invited you to watch ' + inviteTitle(n.payload)}
        sub={(n.active ? '' : 'The party has ended · ') + timeAgo(n.createdAt)}
        badge={n.read ? undefined : { text: 'new', tone: 'info' }}
        actions={buttons}
      />
    );
  };

  const unread = unreadCount(list);
  let body;
  if (!list) body = <p class="loading">Loading…</p>;
  else if (!list.length) body = <p class="note">No notifications.</p>;
  else body = <div>{list.map(rowFor)}</div>;
  return (
    <ListPage session={session} active="notifications" ready={!!list} title="Notifications" intro="Invites to watch together.">
      {list && unread > 0 && (
        <div class="settings-actions">
          <button data-focusable data-key="notes:readall" aria-disabled={busy === 'all' ? 'true' : undefined} class={'btn' + (busy === 'all' ? ' disabled' : '')} onClick={() => busy !== 'all' && write('all', () => session.send('POST', '/api/notifications/read', { ids: 'all' }))}>
            Mark all read
          </button>
        </div>
      )}
      {error && <p class="manage-error">{error}</p>}
      {body}
    </ListPage>
  );
}
