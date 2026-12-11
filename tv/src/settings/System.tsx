import { useEffect } from 'preact/hooks';
import { useNav } from '../app';
import { withAdminPin } from '../adminPin';
import { useActionState } from '../screens/actionState';
import { usePoll } from '../screens/usePoll';
import type { Session } from '../session';
import type { Settings } from '../types';
import { FieldRow, ToggleField } from './fields';
import { choiceScreen } from '../components/Choice';
import type { Autostart, SettingsStore, UpdateInfo } from './useSettingsForm';

const STEPS: Record<string, string> = {
  downloading: 'Downloading the update',
  installing: 'Installing packages',
  building: 'Building',
  restarting: 'Restarting Foxbloom',
};

/** Release notes are text only here (nothing to scroll on a TV): the first part. */
const NOTES_MAX = 700;

/** How long the TV waits for Foxbloom to come back from an install. */
export const INSTALL_WAIT_MS = 10 * 60 * 1000;

/** Settings → System: start with Windows, and updates (check, then install and wait for the restart). */
export function SystemSection({ session, store }: { session: Session; store: SettingsStore }) {
  const nav = useNav();
  const f = store.form as Settings;
  const auto = usePoll<Autostart>(session, '/api/system/autostart', () => 0);
  const info = usePoll<UpdateInfo>(session, '/api/system/update', () => 0);
  useActionState(store.actions, () => {});
  const actions = store.actions;
  if (auto.data && !store.autostart) store.autostart = auto.data;
  const autostart = store.autostart;
  if (info.data && !store.update) store.update = info.data;
  const upd = store.update;

  const admin = (key: string, send: () => Promise<unknown>) => withAdminPin(nav, session, () => actions.run(nav, session, key, send, false));

  // While an update installs, ask every 3 s: the server goes down and comes back (maybe as a new version).
  const installing = store.install;
  useEffect(() => {
    if (!installing) return;
    let live = true;
    let pending = false;
    const timer = setInterval(() => {
      const st = store.install;
      if (!st || pending) return;
      if (Date.now() - st.startedAt > INSTALL_WAIT_MS) {
        store.install = null;
        store.installNote = { ok: false, text: 'Foxbloom hasn’t come back yet. Check the PC.' };
        store.changed();
        return;
      }
      pending = true;
      session.get<UpdateInfo>('/api/system/update').then(
        (d) => {
          pending = false;
          if (!live || store.install !== st) return;
          store.update = d;
          if (d.job.state === 'failed') {
            store.install = null;
            store.installNote = { ok: false, text: d.job.error || 'The update failed' };
          } else if (STEPS[d.job.state]) {
            st.sawSteps = true;
            st.text = STEPS[d.job.state] + '…';
          } else if (st.wentDown || (st.from !== null && d.current !== st.from) || st.sawSteps) {
            store.install = null;
            store.installNote = { ok: true, text: 'Foxbloom is back, now v' + d.current };
          }
          store.changed();
        },
        () => {
          pending = false;
          if (!live || store.install !== st) return;
          st.wentDown = true;
          st.text = 'Waiting for Foxbloom to start again…';
          store.changed();
        },
      );
    }, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [!!installing]);

  const toggleAutostart = () => {
    if (!autostart) return;
    admin('autostart', () =>
      session.send<Autostart>('PUT', '/api/system/autostart', { enabled: !autostart.enabled }).then((r) => {
        if (r) store.autostart = r;
      }),
    );
  };
  const check = () =>
    actions.run(nav, session, 'check', () =>
      session.send<UpdateInfo>('POST', '/api/system/update/check').then((d) => {
        store.update = d;
        store.installNote = null;
      }), false);
  const doInstall = () =>
    admin('install', () =>
      session.send<UpdateInfo>('POST', '/api/system/update/install').then((d) => {
        store.installNote = null;
        store.update = d;
        store.install = { from: d ? d.current : null, wentDown: false, sawSteps: false, text: 'Starting…', startedAt: Date.now() };
      }),
    );

  const latest = upd && upd.latest;
  const install = () =>
    nav.push(
      choiceScreen({
        title: 'Install v' + (latest ? latest.version : '') + '?',
        message: 'Foxbloom restarts and anyone watching is interrupted for about a minute.',
        choices: [
          { label: 'Install', onPick: doInstall },
          { label: 'Not now', onPick: () => {} },
        ],
        focus: 1,
      }),
    );
  const notes = latest && latest.notes.replace(/^\s+|\s+$/g, '');
  return (
    <div class="system">
      {autostart && autostart.supported && (
        <>
          <h3 class="list-heading">Start with Windows</h3>
          <FieldRow id="autostart" label="Start Foxbloom when I log in to Windows" hint="Runs in the background with an icon in the system tray. Right-click it to open, start, stop or restart Foxbloom." role="checkbox" checked={autostart.enabled} onPress={() => !actions.busy.autostart && toggleAutostart()}>
            <span class={'chip' + (autostart.enabled ? ' on' : '')}>
              <span class="chip-box" />
              {actions.busy.autostart ? '…' : autostart.enabled ? 'On' : 'Off'}
            </span>
          </FieldRow>
          {actions.errors.autostart && <p class="manage-error">{actions.errors.autostart}</p>}
        </>
      )}

      <h3 class="list-heading">Updates</h3>
      {upd && !installing && (
        <p class={'note update-status' + (upd.available ? ' avail' : '')}>
          {upd.available && latest
            ? 'v' + latest.version + ' is available. You have v' + upd.current + '.'
            : upd.error
              ? 'Couldn’t check for updates: ' + upd.error
              : 'Up to date (v' + upd.current + ')' + (upd.checkedAt ? ' · Checked ' + new Date(upd.checkedAt).toLocaleString() : ' · Not checked yet')}
        </p>
      )}
      {installing && (
        <div class="update-run glass">
          <p class="update-title">Installing… Foxbloom will restart</p>
          <p class="note">{installing.text}</p>
          <p class="note">Anyone watching is interrupted for about a minute. This page carries on by itself.</p>
        </div>
      )}
      {store.installNote && <p class={store.installNote.ok ? 'note update-done' : 'manage-error'}>{store.installNote.text}</p>}
      {upd && upd.available && latest && !installing && notes && <p class="update-notes">{notes.length > NOTES_MAX ? notes.slice(0, NOTES_MAX) + '…' : notes}</p>}
      {!installing && (
        <div class="settings-actions">
          {upd && upd.available ? (
            <button data-focusable data-key="update:install" aria-disabled={actions.busy.install ? 'true' : undefined} class={'btn primary' + (actions.busy.install ? ' disabled' : '')} onClick={() => !actions.busy.install && install()}>
              {actions.busy.install ? 'Starting…' : 'Install update'}
            </button>
          ) : (
            <button data-focusable data-key="update:check" aria-disabled={actions.busy.check ? 'true' : undefined} class={'btn' + (actions.busy.check ? ' disabled' : '')} onClick={() => !actions.busy.check && check()}>
              {actions.busy.check ? 'Checking…' : 'Check for updates'}
            </button>
          )}
        </div>
      )}
      {(actions.errors.check || actions.errors.install) && <p class="manage-error">{actions.errors.check || actions.errors.install}</p>}
      <ToggleField id="autoCheckUpdates" label="Check for new releases automatically" hint="Every 6 hours." value={f.autoCheckUpdates} onChange={(v) => store.set({ autoCheckUpdates: v })} />
    </div>
  );
}
