import { useEffect } from 'preact/hooks';
import type { Session } from '../session';
import type { SettingsStore, TestResult } from './useSettingsForm';

export type StatusState = 'ok' | 'bad' | 'wait' | 'off';

const MARK: Record<StatusState, string> = { ok: '✓', bad: '✕', wait: '…', off: '○' };

/** One line of the setup checklist: a mark (green ✓ / red ✕ / muted ○), the name and what it said. OK opens the section to fix it. */
export function StatusRow({ id, label, state, detail, onPress }: { id: string; label: string; state: StatusState; detail: string; onPress: () => void }) {
  return (
    <button data-focusable data-key={'status:' + id} class="field-row status-row" onClick={onPress}>
      <span class="status-line">
        <span class={'status-mark ' + state}>{MARK[state]}</span>
        <span class="status-text">
          <span class="status-label">{label}</span>
          <span class={'status-detail ' + state}>{detail}</span>
        </span>
      </span>
    </button>
  );
}

const FOLDER_WORDS: Record<string, string> = { moviesRoots: 'movies', showsRoots: 'shows', animeRoots: 'anime' };

const fromTest = (r: TestResult | undefined): { state: StatusState; detail: string } =>
  !r || r.loading ? { state: 'wait', detail: 'Checking…' } : r.ok ? { state: 'ok', detail: r.message } : { state: 'bad', detail: r.message };

/** What is set up and what still needs attention: the website's setup checklist, with the connections tested as they are on screen. */
export function Overview({ session, store, go }: { session: Session; store: SettingsStore; go: (section: string) => void }) {
  const form = store.form!;
  // Every render: asks for whatever is missing (answers are kept in the store).
  useEffect(() => {
    store.ensureFolders(session);
    if (form.tmdbApiKey) store.ensureTest(session, 'tmdb');
    if (form.prowlarrApiKey) store.ensureTest(session, 'prowlarr');
    if (form.qbitUrl) store.ensureTest(session, 'qbittorrent');
    store.ensureTest(session, 'ffmpeg');
  });

  const f = store.folders;
  let folders: { state: StatusState; detail: string };
  if (f) {
    const keys = ['moviesRoots', 'showsRoots', 'animeRoots'] as const;
    const count = f.moviesRoots.length + f.showsRoots.length + f.animeRoots.length;
    const missing = keys.filter((k) => !f[k].length).map((k) => FOLDER_WORDS[k]);
    const n = count + (count === 1 ? ' folder' : ' folders');
    folders = missing.length === 0 ? { state: 'ok', detail: n + '. Movies, shows and anime each have one.' } : { state: missing.length === 3 ? 'off' : 'bad', detail: n + '. Missing a folder for: ' + missing.join(', ') + '.' };
  } else folders = store.foldersFailed ? { state: 'bad', detail: "Couldn't read the folders" } : { state: 'wait', detail: 'Checking…' };

  const test = (service: string, configured: boolean) => (configured ? fromTest(store.results[service]) : { state: 'off' as StatusState, detail: 'Not set' });
  const tmdb = test('tmdb', !!form.tmdbApiKey);
  const prowlarr = test('prowlarr', !!form.prowlarrApiKey);
  const qbit = test('qbittorrent', !!form.qbitUrl);
  const ffmpeg = test('ffmpeg', true);
  const lists = [form.simklClientId && 'Simkl', form.anilistClientId && 'AniList'].filter(Boolean).join(' and ');

  return (
    <div class="overview">
      <h3 class="list-heading">Setup checklist</h3>
      <StatusRow id="folders" label="Library folders" state={folders.state} detail={folders.detail} onPress={() => go('library')} />
      <StatusRow id="tmdb" label="TMDB (movie & show info)" state={tmdb.state} detail={tmdb.detail} onPress={() => go('connections')} />
      <StatusRow id="prowlarr" label="Prowlarr (search)" state={prowlarr.state} detail={prowlarr.detail} onPress={() => go('connections')} />
      <StatusRow id="qbittorrent" label="qBittorrent (downloads)" state={qbit.state} detail={qbit.detail} onPress={() => go('connections')} />
      <StatusRow id="ffmpeg" label="FFmpeg (watching)" state={ffmpeg.state} detail={ffmpeg.detail} onPress={() => go('playback')} />
      <StatusRow
        id="watchlists"
        label="Watchlists (optional)"
        state={lists ? 'ok' : 'off'}
        detail={lists ? lists + ' can be connected.' : 'Let people connect their Simkl or AniList lists.'}
        onPress={() => go('watchlists')}
      />
      <div class="settings-actions">
        <button
          data-focusable
          data-key="overview:again"
          class="btn"
          onClick={() => {
            store.forgetTests();
            store.folders = null;
            store.foldersFailed = false;
            store.changed();
          }}
        >
          Check again
        </button>
      </div>
    </div>
  );
}
