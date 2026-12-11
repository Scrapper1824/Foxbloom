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
  allowAdult: boolean;
  mustChangePassword: boolean;
}

/** Settings → Users: who can sign in. Every change is an admin action, so it asks for the PIN first. */
export function UsersSection({ session, store }: { session: Session; store: SettingsStore }) {
  const nav = useNav();
  const list = usePoll<UserSummary[]>(session, '/api/users', () => 0);
  const actions = store.actions;
  useActionState(actions, list.reload);

  /** Behind the PIN: the request, then the list loads again. */
  const admin = (key: string, send: () => Promise<unknown>) => withAdminPin(nav, session, () => actions.run(nav, session, key, send));

  const TEMP_NOTE = 'They sign in with Temp1234 and must choose their own password straight away. Unused, it stops working after 7 days.';
  /** Username, then a password (or the temporary one), role, approval (users only) and 18+; the PIN comes last. */
  const addUser = () => {
    interface Draft { username: string; password: string | null; role: 'admin' | 'user'; needsApproval: boolean }
    const done = (d: Draft, allowAdult: boolean) =>
      admin('add', () =>
        session.send('POST', '/api/users', {
          username: d.username,
          ...(d.password === null ? { tempPassword: true } : { password: d.password }),
          role: d.role,
          needsApproval: d.role === 'user' && d.needsApproval,
          allowAdult: allowAdult,
        }),
      );
    const askAdult = (d: Draft) =>
      nav.push(
        choiceScreen({
          title: 'Allow 18+ content?',
          message: 'When on, they see 18+ titles, genres and tags in Discover and in the library.',
          choices: [
            { label: 'No', onPick: () => done(d, false) },
            { label: 'Yes, allow 18+ content', onPick: () => done(d, true) },
          ],
        }),
      );
    const askApproval = (d: Draft) =>
      nav.push(
        choiceScreen({
          title: 'Do their requests need approval?',
          message: 'When on, what they request waits for an admin to approve it.',
          choices: [
            { label: 'No, requests go straight through', onPick: () => askAdult({ ...d, needsApproval: false }) },
            { label: 'Yes, an admin approves them', onPick: () => askAdult({ ...d, needsApproval: true }) },
          ],
        }),
      );
    const askRole = (username: string, password: string | null) =>
      nav.push(
        choiceScreen({
          title: 'Role of ' + username,
          message: 'Admins can do everything. Users can browse, request and search.',
          choices: [
            { label: 'User', onPick: () => askApproval({ username, password, role: 'user', needsApproval: false }) },
            { label: 'Admin', onPick: () => askAdult({ username, password, role: 'admin', needsApproval: false }) },
          ],
        }),
      );
    const askPassword = (username: string) =>
      nav.push(
        choiceScreen({
          title: 'Password for ' + username,
          message: TEMP_NOTE,
          choices: [
            {
              label: 'Choose a password',
              onPick: () =>
                nav.push(editTextScreen({ label: 'Password for ' + username, value: '', secret: true, hint: 'At least 12 characters. Share it with them; they can change it under Account.', onSave: (p) => setTimeout(() => askRole(username, p), 0) })),
            },
            { label: 'Temporary password (Temp1234)', onPick: () => askRole(username, null) },
          ],
        }),
      );
    nav.push(editTextScreen({ label: 'New username', value: '', hint: '3 to 32 characters.', onSave: (name) => setTimeout(() => askPassword(name.replace(/^\s+|\s+$/g, '')), 0) }));
  };

  /** A new password, or Temp1234 (they must change it at once); either signs them out everywhere. */
  const resetPassword = (u: UserSummary) =>
    nav.push(
      choiceScreen({
        title: 'Reset password for ' + u.username,
        message: 'They’ll be signed out everywhere. ' + TEMP_NOTE,
        choices: [
          {
            label: 'Choose a password',
            onPick: () =>
              nav.push(
                editTextScreen({
                  label: 'New password for ' + u.username,
                  value: '',
                  secret: true,
                  hint: 'At least 12 characters. They’ll be signed out everywhere.',
                  onSave: (p) => setTimeout(() => admin('user:' + u.id, () => session.send('PATCH', '/api/users/' + u.id, { password: p })), 0),
                }),
              ),
          },
          { label: 'Use Temp1234 instead', onPick: () => admin('user:' + u.id, () => session.send('PATCH', '/api/users/' + u.id, { tempPassword: true })) },
          { label: 'Cancel', onPick: () => {} },
        ],
        focus: 2,
      }),
    );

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
    buttons.push({ key: 'adult', label: u.allowAdult ? '18+: on' : '18+: off', disabled: busy, onPick: () => admin(key, () => session.send('PATCH', '/api/users/' + u.id, { allowAdult: !u.allowAdult })) });
    if (!me) buttons.push({ key: 'reset', label: 'Reset password', disabled: busy, onPick: () => resetPassword(u) });
    if (!me) buttons.push({ key: 'remove', label: 'Remove', danger: true, disabled: busy, onPick: () => remove(u) });
    return (
      <ListRow
        key={u.id}
        id={u.id}
        focusKey={key}
        title={u.username}
        sub={[u.role === 'user' && u.needsApproval ? 'Requests need approval' : '', u.allowAdult ? '18+ content' : '', u.mustChangePassword ? 'Temp password' : ''].filter(Boolean).join(' · ') || undefined}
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
      <p class="note">Admins can do everything. Users can browse, request and search, but can’t change settings, manage users, remove items from the library or cancel downloads. Turn on Approval for a user and what they request waits on the Requests page until an admin approves it. 18+ content (off for everyone until you turn it on) shows them adult titles, genres and tags in Discover and in the library.</p>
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
