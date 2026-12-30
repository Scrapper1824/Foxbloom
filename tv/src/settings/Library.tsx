import { useEffect } from 'preact/hooks';
import { useNav } from '../app';
import { withAdminPin } from '../adminPin';
import { choiceScreen } from '../components/Choice';
import { ListRow } from '../components/ListRow';
import type { SearchResult } from '../discover/data';
import { ActionState, useActionState } from '../screens/actionState';
import { LoadError } from '../screens/useLoad';
import { titleScreen } from '../screens/Title';
import { usePoll } from '../screens/usePoll';
import type { Session } from '../session';
import type { Settings } from '../types';
import { editTextScreen } from './editText';
import { NumberField, ToggleField } from './fields';
import type { FolderSpace, ScanStatus, SettingsStore, Unmatched } from './useSettingsForm';

type RootKey = 'moviesRoots' | 'showsRoots' | 'animeRoots';

const GROUPS: { key: RootKey; label: string; example: string }[] = [
  { key: 'moviesRoots', label: 'Movies', example: 'D:\\Media\\Movies' },
  { key: 'showsRoots', label: 'Shows', example: 'D:\\Media\\Shows' },
  { key: 'animeRoots', label: 'Anime', example: 'D:\\Media\\Anime' },
];
const KIND: Record<string, string> = { movie: 'Movie', show: 'Show', anime: 'Anime' };

const gb = (bytes: number) => {
  const g = bytes / Math.pow(1024, 3);
  return g >= 1024 ? (g / 1024).toFixed(1) + ' TB' : Math.round(g) + ' GB';
};

/** Settings → Library: the folders each type is kept in, how much room to leave, and the scan that finds titles already there. */
export function LibrarySection({ session, store }: { session: Session; store: SettingsStore }) {
  const nav = useNav();
  const form = store.form as Settings;
  const poll = usePoll<ScanStatus>(session, '/api/library/scan', (d) => (d && d.running ? 1000 : 0));
  useActionState(store.actions, poll.reload);
  const scan = poll.data || store.scan;
  useEffect(() => {
    if (poll.data) store.scan = poll.data;
    store.ensureFolders(session);
  });
  const actions: ActionState = store.actions;

  /** Behind the PIN: the request, then the scan status is asked again. */
  const admin = (key: string, send: () => Promise<unknown>) => withAdminPin(nav, session, () => actions.run(nav, session, key, send));

  const subFor = (key: RootKey, path: string): { sub?: string; error?: string } => {
    const info: FolderSpace | undefined = store.folders ? store.folders[key].filter((s) => s.path === path.replace(/^\s+|\s+$/g, ''))[0] : undefined;
    if (!info) return {};
    if (!info.exists) return { error: 'Folder not found' };
    if (info.freeBytes === null || info.totalBytes === null) return {};
    const low = info.freeBytes < form.minFreeSpaceGb * Math.pow(1024, 3);
    return { sub: gb(info.freeBytes) + ' free of ' + gb(info.totalBytes) + (low ? (form[key].length > 1 ? ' · nearly full, new titles go to the next folder' : ' · nearly full') : '') };
  };

  const addFolder = (g: (typeof GROUPS)[0]) =>
    nav.push(
      editTextScreen({
        label: g.label + ' folder',
        value: '',
        hint: 'The folder as qBittorrent sees it, for example ' + g.example + '. With more than one folder, each new title goes to the first whose drive has room.',
        onSave: (v) => {
          const path = v.replace(/^\s+|\s+$/g, '');
          // The same folder twice would only confuse the 'first drive with room' rule.
          const same = (a: string) => a.toLowerCase().replace(/[\\/]+$/, '') === path.toLowerCase().replace(/[\\/]+$/, '');
          if (path && store.form && !store.form[g.key].some(same)) store.set({ [g.key]: store.form[g.key].concat([path]) });
        },
      }),
    );

  /** Up to this many matches per dialog (it must fit the screen); the rest are behind More…. */
  const PAGE = 4;
  const keyOf = (u: Unmatched) => 'identify:' + u.type + ':' + u.folder;
  const showMatches = (u: Unmatched, q: string, list: SearchResult[], from: number) => {
    const key = keyOf(u);
    const choices = list.slice(from, from + PAGE).map((r) => ({
      label: r.title + (r.year ? ' (' + r.year + ')' : ''),
      onPick: () =>
        admin(key, () =>
          session
            .send<{ id: number; status: ScanStatus }>('POST', '/api/library/identify', { type: u.type, root: u.root, folder: u.folder, tmdbId: r.tmdbId, anilistId: r.anilistId })
            .then((r2) => {
              if (r2 && r2.status) store.scan = r2.status;
            }),
        ),
    }));
    if (from + PAGE < list.length) choices.push({ label: 'More…', onPick: () => showMatches(u, q, list, from + PAGE) });
    choices.push({
      label: 'Search again',
      onPick: () =>
        nav.push(
          editTextScreen({
            label: 'Search for',
            value: q,
            hint: 'Another spelling, or part of the title.',
            onSave: (v) =>
              setTimeout(() => {
                const nq = v.replace(/^\s+|\s+$/g, '');
                if (nq) search(u, nq);
              }, 0),
          }),
        ),
    });
    choices.push({ label: 'None of these', onPick: () => {} });
    nav.push(choiceScreen({ title: 'Which ' + KIND[u.type].toLowerCase() + ' is “' + u.folder + '”?', choices: choices }));
  };
  const search = (u: Unmatched, q: string) =>
    actions.run(
      nav,
      session,
      keyOf(u),
      () =>
        session.get<SearchResult[]>('/api/discover/search?type=' + u.type + '&q=' + encodeURIComponent(q)).then((found) => {
          // Titles already in the library can't be picked (the website greys them out).
          const list = (found || []).filter((r) => !r.libraryId);
          if (!list.length) throw new Error('Nothing new matches “' + q + '”');
          if (!actions.update) return; // this page is not on screen any more
          showMatches(u, q, list, 0);
        }),
      false,
    );
  const identify = (u: Unmatched) => search(u, u.guess.title);

  const finished = scan && scan.finishedAt && !scan.running;
  const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);

  return (
    <div class="library-settings">
      <p class="note">
        qBittorrent downloads straight into these folders, then Foxbloom renames the result. Use paths as qBittorrent sees them. With more than one folder
        (say, one per drive), each new title goes to the first folder whose drive still has room; a title’s later episodes stay with it, and it moves to another folder if a download won’t fit.
      </p>
      {GROUPS.map((g) => {
        const roots = form[g.key];
        return (
          <div key={g.key}>
            <h3 class="list-heading">{g.label}</h3>
            {!roots.length && <p class="note">No folder yet.</p>}
            {roots.map((p, i) => {
              const s = subFor(g.key, p);
              return (
                <ListRow
                  key={g.key + i}
                  id={g.key + i}
                  focusKey={'root:' + g.key + ':' + i}
                  title={p}
                  sub={s.sub}
                  error={s.error}
                  actions={[{ key: 'remove', label: 'Remove', danger: true, onPick: () => store.set({ [g.key]: roots.filter((_, j) => j !== i) }) }]}
                />
              );
            })}
            <button data-focusable data-key={'add:' + g.key} class="btn add-folder" onClick={() => addFolder(g)}>
              Add folder
            </button>
          </div>
        );
      })}
      <NumberField
        id="minFree"
        label="Keep free on each drive (GB)"
        hint="When a drive has less free space than this, new titles go to the next folder. A show that would push its drive below this keeps its new episodes in a folder of the same name on the next drive (it plays as one series)."
        value={form.minFreeSpaceGb}
        min={0}
        onChange={(v) => store.set({ minFreeSpaceGb: v })}
      />

      <h3 class="list-heading">Collections</h3>
      <ToggleField
        id="autoCollections"
        label="Group titles automatically"
        hint="All your Harry Potter movies in one collection, for example. When off, only the collections you made show."
        value={form.autoCollections}
        onChange={(v) => store.set({ autoCollections: v })}
      />

      <h3 class="list-heading">Find what’s already there</h3>
      <p class="note">
        Adds titles that are already in your library folders: each folder is matched to TMDB or AniList by its name (for example Dune (2021), Frieren, or with a [tmdbid-438631] / [anilist-154587] tag) and its video files are linked to their episodes. Nothing is renamed, moved or downloaded.
        Each title needs its own folder.
      </p>
      {poll.error && !scan && <LoadError message={poll.error} onRetry={poll.retry} />}
      <div class="settings-actions">
        <button
          data-focusable
          data-key="scan:now"
          aria-disabled={scan && scan.running ? 'true' : undefined}
          class={'btn' + (scan && scan.running ? ' disabled' : '')}
          onClick={() => {
            if (scan && scan.running) return;
            admin('scan', () =>
              session.send<ScanStatus>('POST', '/api/library/scan').then((s) => {
                if (s) store.scan = s;
              }),
            );
          }}
        >
          {scan && scan.running ? 'Scanning…' : actions.busy.scan ? 'Starting…' : 'Scan now'}
        </button>
      </div>
      {store.dirty && <p class="note">Save first to use your changes.</p>}
      {actions.errors.scan && <p class="manage-error">{actions.errors.scan}</p>}
      {scan && scan.running && <p class="note scan-line">{scan.current ? 'Looking at ' + scan.current + '…' : 'Starting…'}</p>}
      {scan && scan.error && <p class="manage-error">{scan.error}</p>}
      {finished && (
        <p class="note scan-line">
          {'Last scan ' + new Date(scan!.finishedAt!).toLocaleString() + ': ' + plural(scan!.added.length, 'title', 'titles') + ' added, ' + plural(scan!.linked, 'file', 'files') + ' found' + (scan!.missing ? ', ' + plural(scan!.missing, 'missing file', 'missing files') + ' removed' : '') + '.'}
        </p>
      )}
      {finished && scan!.added.length > 0 &&
        scan!.added.map((a) => (
          <ListRow key={'added' + a.id} id={'added' + a.id} focusKey={'added:' + a.id} title={a.title} badge={{ text: KIND[a.type] || a.type, tone: 'muted' }} onOpen={() => nav.push(titleScreen(session, a.id))} actions={[]} />
        ))}
      <NumberField id="scanHours" label="Scan every (hours)" hint="0 means only when you press Scan now." value={form.libraryScanHours} min={0} max={168} onChange={(v) => store.set({ libraryScanHours: v })} />

      {scan && scan.unmatched.length > 0 && (
        <div>
          <h3 class="list-heading">{'Needs identifying (' + scan.unmatched.length + ')'}</h3>
          {scan.unmatched.map((u) => {
            const key = 'identify:' + u.type + ':' + u.folder;
            return (
              <ListRow
                key={key}
                id={key}
                focusKey={'unmatched:' + key}
                title={u.folder}
                sub={u.reason}
                wrapSub
                badge={{ text: KIND[u.type], tone: 'muted' }}
                error={actions.errors[key]}
                actions={[{ key: 'identify', label: actions.busy[key] ? 'Looking…' : 'Identify', disabled: !!actions.busy[key], onPick: () => identify(u) }]}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
