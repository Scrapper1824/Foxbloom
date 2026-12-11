import { useNav, type Screen } from '../app';
import { choiceScreen } from '../components/Choice';
import { ActionState, useActionState } from '../screens/actionState';
import { LoadError } from '../screens/useLoad';
import { usePoll } from '../screens/usePoll';
import type { Session } from '../session';
import { editTextScreen } from './editText';
import type { SettingsStore } from './useSettingsForm';
import { WatchLinks } from './WatchLinks';

interface Me {
  user?: { totpEnabled?: boolean; sessions?: number } | null;
}

const trim = (s: string) => s.replace(/^\s+|\s+$/g, '');

/** The key as groups of four, the way an authenticator app shows it. */
const grouped = (secret: string) => (secret.match(/.{1,4}/g) || [secret]).join(' ');

/** Shows the QR code and key of a two-step setup, and takes the 6-digit code that finishes it. Its own message lives in `act` (it outlives the keyboard screen). */
function TotpSetup({ session, store, setup, act }: { session: Session; store: SettingsStore; setup: { secret: string; qr: string }; act: ActionState }) {
  const nav = useNav();
  useActionState(act, () => {});
  const enter = () =>
    nav.push(
      editTextScreen({
        label: 'Code',
        value: '',
        hint: 'The 6-digit code your authenticator app shows.',
        digits: 6,
        onSave: (code) =>
          setTimeout(
            () =>
              act.run(
                nav,
                session,
                'enable',
                () =>
                  session.send('POST', '/api/auth/totp/enable', { code: trim(code) }).then(() => {
                    store.notes.totp = { ok: true, text: 'Other devices were signed out.' };
                    nav.pop();
                  }),
                false,
              ),
            0,
          ),
      }),
    );
  return (
    <div class="totp-setup">
      <h1>Set up two-step sign-in</h1>
      <div class="totp-body">
        <img class="totp-qr" src={setup.qr} alt="Two-step sign-in QR code" />
        <div class="totp-text">
          <p class="note">Scan this with an authenticator app (Google Authenticator, Authy, 1Password, Bitwarden…), then enter the 6-digit code it shows.</p>
          <p class="note">Can’t scan? Enter this key:</p>
          <p class="totp-key">{grouped(setup.secret)}</p>
          {act.errors.enable && <p class="manage-error">{act.errors.enable}</p>}
          <div class="settings-actions totp-actions">
            <button data-focusable data-key="totp:code" aria-disabled={act.busy.enable ? 'true' : undefined} class={'btn primary' + (act.busy.enable ? ' disabled' : '')} onClick={() => !act.busy.enable && enter()}>
              {act.busy.enable ? 'Checking…' : 'Enter the code'}
            </button>
            <button data-focusable data-key="totp:cancel" class="btn" onClick={() => nav.pop()}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The Account page: what any signed-in person manages for themselves (no PIN: it is their own account). The picture can only be
 * changed on the website (a TV has no files to pick).
 */
export function AccountPage({ session, store }: { session: Session; store: SettingsStore }) {
  const nav = useNav();
  const me = usePoll<Me>(session, '/api/auth/status', () => 0);
  const actions = store.actions;
  useActionState(actions, me.reload);
  const user = me.data && me.data.user;
  const totp = !!(user && user.totpEnabled);
  const sessions = (user && user.sessions) || 0;

  const askSecret = (label: string, hint: string | undefined, next: (v: string) => void) =>
    nav.push(editTextScreen({ label: label, value: '', secret: true, hint: hint, onSave: (v) => setTimeout(() => next(v), 0) }));

  const changePassword = () => {
    store.notes.password = undefined;
    askSecret('Current password', undefined, (current) =>
      askSecret('New password', 'At least 12 characters.', (next) =>
        askSecret('New password again', 'Type the new password once more.', (again) => {
          if (again !== next) {
            store.notes.password = { ok: false, text: 'The passwords don’t match.' };
            store.changed();
            return;
          }
          actions.run(nav, session, 'password', () =>
            session.send('POST', '/api/auth/password', { currentPassword: current, newPassword: next }).then(() => {
              store.notes.password = { ok: true, text: 'Password changed. Other devices were signed out.' };
            }),
          );
        }),
      ),
    );
  };

  const turnOn = () => {
    store.notes.totp = undefined;
    askSecret('Your password', 'To start setting up two-step sign-in, confirm your password.', (password) => {
      const act = new ActionState();
      actions.run(
        nav,
        session,
        'totp',
        () =>
          session.send<{ secret: string; qr: string }>('POST', '/api/auth/totp/setup', { password: password }).then((setup) => {
            if (!actions.update) return; // this page is not on screen any more
            const screen: Screen = { name: 'totp-setup', render: () => <TotpSetup session={session} store={store} setup={setup} act={act} /> };
            act.screen = screen;
            nav.push(screen);
          }),
        false,
      );
    });
  };

  const turnOff = () => {
    store.notes.totp = undefined;
    askSecret('Your password', 'To turn two-step sign-in off, confirm your password and a current code.', (password) =>
      nav.push(
        editTextScreen({
          label: 'Code',
          value: '',
          hint: 'The 6-digit code your authenticator app shows now.',
          digits: 6,
          onSave: (code) =>
            setTimeout(
              () =>
                actions.run(nav, session, 'totp', () =>
                  session.send('POST', '/api/auth/totp/disable', { password: password, code: trim(code) }).then(() => {
                    store.notes.totp = undefined; // the status line says it
                  }),
                ),
              0,
            ),
        }),
      ),
    );
  };

  const signOutOthers = () =>
    nav.push(
      choiceScreen({
        title: 'Sign out all other devices?',
        message: 'Anyone signed in as you on another device has to sign in again. This device stays signed in.',
        choices: [
          {
            label: 'Sign out other devices',
            danger: true,
            onPick: () => {
              delete store.notes.others;
              actions.run(nav, session, 'others', () =>
                session.send('POST', '/api/auth/logout-others').then(() => {
                  store.notes.others = { ok: true, text: 'Done.' };
                }),
              );
            },
          },
          { label: 'Keep them', onPick: () => {} },
        ],
        focus: 1,
      }),
    );

  const note = (k: string) => {
    const n = store.notes[k];
    return n ? <p class={n.ok ? 'note update-done' : 'manage-error'}>{n.text}</p> : null;
  };
  const busy = (k: string) => !!actions.busy[k];

  return (
    <div class="account-page">
      <p class="note">Change your picture on the website.</p>
      <WatchLinks session={session} />

      <h3 class="list-heading">Security</h3>
      <p class="note">{'Signed in as ' + session.profile.username + (me.data ? '. Active sessions: ' + sessions + '.' : '.')}</p>
      {me.error && !me.data && <LoadError message={me.error} onRetry={me.retry} />}
      <div class="settings-actions account-actions">
        <button data-focusable data-key="acct:password" aria-disabled={busy('password') ? 'true' : undefined} class={'btn' + (busy('password') ? ' disabled' : '')} onClick={() => !busy('password') && changePassword()}>
          {busy('password') ? 'Changing…' : 'Change password'}
        </button>
      </div>
      {note('password')}
      {actions.errors.password && <p class="manage-error">{actions.errors.password}</p>}

      {me.data && (
        <>
          <p class="note">{totp ? 'Two-step sign-in is on.' : 'Two-step sign-in is off. Strongly recommended before making Foxbloom reachable from the internet.'}</p>
          <div class="settings-actions account-actions">
            <button data-focusable data-key="acct:totp" aria-disabled={busy('totp') ? 'true' : undefined} class={'btn' + (busy('totp') ? ' disabled' : '')} onClick={() => !busy('totp') && (totp ? turnOff() : turnOn())}>
              {busy('totp') ? 'Working…' : totp ? 'Turn off' : 'Turn on'}
            </button>
          </div>
          {note('totp')}
          {actions.errors.totp && <p class="manage-error">{actions.errors.totp}</p>}
        </>
      )}

      <div class="settings-actions account-actions">
        <button data-focusable data-key="acct:others" aria-disabled={busy('others') || sessions <= 1 ? 'true' : undefined} class={'btn' + (busy('others') || sessions <= 1 ? ' disabled' : '')} onClick={() => !busy('others') && sessions > 1 && signOutOthers()}>
          {busy('others') ? 'Signing out…' : 'Sign out other devices'}
        </button>
      </div>
      {note('others')}
      {actions.errors.others && <p class="manage-error">{actions.errors.others}</p>}
    </div>
  );
}
