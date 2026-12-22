import { useEffect, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { withAdminPin } from '../adminPin';
import { choiceScreen } from '../components/Choice';
import { ListPage } from '../components/ListPage';
import { ListRow, type RowAction } from '../components/ListRow';
import type { Session, SessionInfo } from '../session';
import { formatRate, formatSize, timeLeft } from '../time';
import type { Download } from '../types';
import { ActionState, useActionState } from './actionState';
import { LoadError } from './useLoad';
import { usePoll } from './usePoll';
import { titleScreen } from './Title';

export function downloadsScreen(session: Session): Screen {
  // Made once per opening: what the buttons are doing outlives the dialogs and PIN screen that cover this one.
  const actions = new ActionState();
  return { name: 'downloads', render: () => <Downloads session={session} actions={actions} /> };
}

/** Every 2 s while something is queued or downloading (the server asks qBittorrent live), slower otherwise. */
const pollMs = (data: Download[] | null) => (data && data.some((d) => d.state === 'queued' || d.state === 'downloading') ? 2000 : 10000);

/** What is downloading, with progress. Admins cancel, clear, retry the import and blacklist the release (each behind the PIN). */
function Downloads({ session, actions }: { session: Session; actions: ActionState }) {
  const nav = useNav();
  const [info, setInfo] = useState<SessionInfo | null>(null);
  useEffect(() => {
    let live = true;
    session.info().then((i) => live && setInfo(i), () => {}); // no answer: no extras
    return () => {
      live = false;
    };
  }, [session]);
  const list = usePoll<Download[]>(session, '/api/queue', pollMs);
  useActionState(actions, list.reload);
  const isAdmin = !!info && info.role === 'admin';
  const ready = !!info && (!!list.data || !!list.error);

  /** Behind the PIN: the request, then the list loads again. */
  const admin = (key: string, send: () => Promise<unknown>) => withAdminPin(nav, session, () => actions.run(nav, session, key, send));

  const cancelDialog = (d: Download, key: string) => {
    // Importing: the files are being moved into the library, so they are never offered for deletion here.
    const canDelete = d.state === 'queued' || d.state === 'downloading';
    const remove = (deleteFiles: boolean) => admin(key, () => session.send('DELETE', '/api/queue/' + d.id + '?deleteFiles=' + deleteFiles));
    const choices: { label: string; danger?: boolean; onPick: () => void }[] = [{ label: 'Cancel download', onPick: () => remove(false) }];
    if (canDelete) choices.push({ label: 'Cancel and delete files', danger: true, onPick: () => remove(true) });
    choices.push({ label: 'Keep downloading', onPick: () => {} });
    nav.push(
      choiceScreen({
        title: 'Cancel this download?',
        message:
          d.release_title +
          (d.media_title ? ' for ' + d.media_title : '') +
          '. It is removed from qBittorrent. If its episodes are still wanted, Foxbloom looks for another release later.',
        choices,
        focus: choices.length - 1,
      }),
    );
  };

  const blacklistDialog = (d: Download, key: string) => {
    nav.push(
      choiceScreen({
        title: 'Blacklist this release?',
        message:
          '"' + d.release_title + '" will be removed and won\'t be grabbed again for ' + (d.media_title || 'this title') + '. Foxbloom will look for another release if one is still needed.',
        choices: [
          { label: 'Blacklist', danger: true, onPick: () => admin(key, () => session.send('POST', '/api/queue/' + d.id + '/blacklist', { imported: false })) },
          { label: 'Keep it', onPick: () => {} },
        ],
        focus: 1,
      }),
    );
  };

  const rowFor = (d: Download) => {
    const key = 'dl:' + d.id;
    const busy = !!actions.busy[key];
    const failed = d.state === 'failed';
    const buttons: RowAction[] = [];
    if (isAdmin && failed) {
      if (d.error && d.error.indexOf('Import failed') === 0) {
        buttons.push({ key: 'retry', label: 'Retry import', disabled: busy, onPick: () => admin(key, () => session.send('POST', '/api/queue/' + d.id + '/retry-import')) });
      }
      buttons.push({ key: 'clear', label: 'Clear', disabled: busy, onPick: () => admin(key, () => session.send('DELETE', '/api/queue/' + d.id + '?deleteFiles=false')) });
    } else if (isAdmin) {
      buttons.push({ key: 'cancel', label: 'Cancel', danger: true, disabled: busy, onPick: () => cancelDialog(d, key) });
    }
    if (isAdmin && d.state !== 'importing') {
      buttons.push({ key: 'blacklist', label: 'Blacklist', disabled: busy, onPick: () => blacklistDialog(d, key) });
    }
    const pct = Math.round(d.progress * 100);
    const meta: string[] = [];
    if (d.state === 'downloading' && d.speed !== undefined && d.speed !== null) {
      meta.push(d.speed ? formatRate(d.speed) + (d.eta ? ' · ' + timeLeft(d.eta) + ' left' : '') : 'Stalled');
    }
    if (d.size) meta.push(formatSize(d.size));
    const extra = (
      <span class="dl-line">
        {!failed && (
          <span class="dl-progress">
            <span class="dl-bar">
              <span class="dl-fill" style={{ width: pct + '%' }} />
            </span>
            <span class="dl-pct">{d.state === 'downloading' ? pct + '%' : d.state}</span>
          </span>
        )}
        {meta.length > 0 && <span class="dl-meta">{meta.join(' · ')}</span>}
        {!!d.select_files && <span class="dl-chip">Wanted files only</span>}
      </span>
    );
    return (
      <ListRow
        key={d.id}
        id={d.id}
        focusKey={key}
        title={d.media_title || d.release_title}
        sub={d.release_title}
        extra={extra}
        badge={failed ? { text: 'failed', tone: 'danger' } : undefined}
        error={[actions.errors[key], d.error || '']}
        onOpen={() => nav.push(titleScreen(session, d.media_id))}
        actions={buttons}
      />
    );
  };

  let body;
  if (list.error) body = <LoadError message={list.error} onRetry={list.retry} />;
  else if (!list.data || !info) body = <p class="loading">Loading…</p>;
  else if (!list.data.length) body = <p class="note">Nothing downloading.</p>;
  else body = <div>{list.data.map(rowFor)}</div>;

  return (
    <ListPage actions={actions} session={session} active="downloads" ready={ready} title="Downloads" intro="Progress comes live from qBittorrent. Finished downloads are renamed, moved into the library and removed from qBittorrent.">
      {body}
    </ListPage>
  );
}
