import { useNav } from '../app';
import { withAdminPin } from '../adminPin';
import { choiceScreen } from '../components/Choice';
import { ListRow, type RowAction } from '../components/ListRow';
import { useActionState } from '../screens/actionState';
import { LoadError } from '../screens/useLoad';
import { usePoll } from '../screens/usePoll';
import type { Session } from '../session';
import { editTextScreen } from './editText';
import type { SettingsStore } from './useSettingsForm';

interface UserSummary {
  id: number;
  username: string;
  role: 'admin' | 'user';
  needsApproval: boolean;
}

/** Settings → Users: who can sign in. Every change is an admin action, so it asks for the PIN first. */
export function UsersSection({ session, store }: { session: Session; store: SettingsStore }) {
  const nav = useNav();
  const list = usePoll<UserSummary[]>(session, '/api/users', () => 0);
  const actions = store.actions;
  useActionState(actions, list.reload);

  /** Behind the PIN: the request, then the list loads again. */
  const admin = (key: string, send: () => Promise<unknown>) => withAdminPin(nav, session, () => actions.run(nav, session, key, send));

  /** Username, password, role, then whether their requests need approval (users only); the PIN comes last. */
  const addUser = () => {
    const done = (username: string, password: string, role: 'admin' | 'user', needsApproval: boolean) =>
      admin('add', () => session.send('POST', '/api/users', { username: username, password: password, role: role, needsApproval: role === 'user' && needsApproval }));
    const askApproval = (username: string, password: string) =>
      nav.push(
        choiceScreen({
          title: 'Do their requests need approval?',
          message: 'When on, what they request waits for an admin to approve it.',
          choices: [
            { label: 'No, requests go straight through', onPick: () => done(username, password, 'user', false) },
            { label: 'Yes, an admin approves them', onPick: () => done(username, password, 'user', true) },
          ],
        }),
      );
    const askRole = (username: string, password: string) =>
      nav.push(
        choiceScreen({
          title: 'Role of ' + username,
          message: 'Admins can do everything. Users can browse, request and search.',
          choices: [
            { label: 'User', onPick: () => askApproval(username, password) },
            { label: 'Admin', onPick: () => done(username, password, 'admin', false) },
          ],
        }),
      );
    const askPassword = (username: string) =>
      nav.push(editTextScreen({ label: 'Password for ' + username, value: '', secret: true, hint: 'At least 12 characters. Share it with them; they can change it under Account.', onSave: (p) => setTimeout(() => askRole(username, p), 0) }));
    nav.push(editTextScreen({ label: 'New username', value: '', hint: '3 to 32 characters.', onSave: (name) => setTimeout(() => askPassword(name.replace(/^\s+|\s+$/g, '')), 0) }));
  };

  const remove = (u: UserSummary) =>
    nav.push(
      choiceScreen({
        title: 'Remove ' + u.username + '?',
        message: 'They’ll be signed out immediately.',
        choices: [
          { label: 'Remove', danger: true, onPick: () => admin('user:' + u.id, () => session.send('DELETE', '/api/users/' + u.id)) },
          { label: 'Keep', onPick: () => {} },
        ],
        focus: 1,
      }),
    );

  const rowFor = (u: UserSummary) => {
    const key = 'user:' + u.id;
    const busy = !!actions.busy[key];
    const me = u.id === session.profile.userId;
    const buttons: RowAction[] = [];
    // You can't change your own role or remove yourself.
    if (!me) buttons.push({ key: 'role', label: u.role === 'admin' ? 'Make user' : 'Make admin', disabled: busy, onPick: () => admin(key, () => session.send('PATCH', '/api/users/' + u.id, { role: u.role === 'admin' ? 'user' : 'admin' })) });
    if (u.role === 'user') buttons.push({ key: 'approval', label: u.needsApproval ? 'Approval: on' : 'Approval: off', disabled: busy, onPick: () => admin(key, () => session.send('PATCH', '/api/users/' + u.id, { needsApproval: !u.needsApproval })) });
    if (!me) buttons.push({ key: 'remove', label: 'Remove', danger: true, disabled: busy, onPick: () => remove(u) });
    return (
      <ListRow
        key={u.id}
        id={u.id}
        focusKey={key}
        title={u.username}
        sub={u.role === 'user' && u.needsApproval ? 'Requests need approval' : undefined}
        badge={{ text: u.role === 'admin' ? 'Admin' : 'User', tone: u.role === 'admin' ? 'info' : 'muted' }}
        badgeNote={me ? 'You' : undefined}
        error={actions.errors[key]}
        actions={buttons}
      />
    );
  };

  let body;
  if (list.error) body = <LoadError message={list.error} onRetry={list.retry} />;
  else if (!list.data) body = <p class="loading">Loading…</p>;
  else body = <div>{list.data.map(rowFor)}</div>;
  return (
    <div class="users">
      <p class="note">Admins can do everything. Users can browse, request and search, but can’t change settings, manage users, remove items from the library or cancel downloads.</p>
      {body}
      <div class="settings-actions">
        <button data-focusable data-key="user:add" aria-disabled={actions.busy.add ? 'true' : undefined} class={'btn' + (actions.busy.add ? ' disabled' : '')} onClick={() => !actions.busy.add && addUser()}>
          {actions.busy.add ? 'Adding…' : 'Add user'}
        </button>
      </div>
      {actions.errors.add && <p class="manage-error">{actions.errors.add}</p>}
    </div>
  );
}
