import { useEffect, useRef, useState } from 'preact/hooks';
import { useNav, type Nav, type Screen } from '../app';
import { SignedOutError } from '../api';
import { withAdminPin } from '../adminPin';
import { choiceScreen } from '../components/Choice';
import { markSignedOut } from '../profiles';
import { keyFromEvent } from '../remote';
import { profilesScreen } from '../screens/Profiles';
import { loadErrorText } from '../screens/useLoad';
import type { Session } from '../session';
import type { Settings } from '../types';
import { ActionState } from '../screens/actionState';

/** What a Test (a connection check) said; `loading` while it runs. */
export interface TestResult {
  loading: boolean;
  ok: boolean;
  message: string;
}

/** The free space of one library folder, as /api/system/folders sends it. */
export interface FolderSpace {
  path: string;
  exists: boolean;
  freeBytes: number | null;
  totalBytes: number | null;
}
export type FolderSpaces = Record<'moviesRoots' | 'showsRoots' | 'animeRoots', FolderSpace[]>;

/** One folder in the library scan's "needs identifying" list. */
export interface Unmatched {
  type: 'movie' | 'show' | 'anime';
  root: string;
  folder: string;
  guess: { title: string; year: number | null };
  reason: string;
}
/** /api/library/scan: the running or last scan. */
export interface ScanStatus {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  current: string | null;
  added: { id: number; type: string; title: string }[];
  linked: number;
  missing: number;
  unmatched: Unmatched[];
  error: string | null;
}

/** /api/system/gpu-test */
export interface GpuTestResult {
  testedAt: string;
  session: { name: string; id: number; state: string } | null;
  encoders: { encoder: string; label: string; works: boolean; error: string | null }[];
  using: string;
  usingLabel: string;
  wasFallingBack: boolean;
  verdict: 'gpu' | 'cpu-only' | 'gpu-off';
  advice: string;
}

/** /api/system/autostart */
export interface Autostart {
  supported: boolean;
  enabled: boolean;
}

/** /api/system/update */
export interface UpdateInfo {
  current: string;
  repo: string | null;
  latest: { version: string; name: string; notes: string; url: string; publishedAt: string } | null;
  available: boolean;
  checkedAt: string | null;
  error: string | null;
  job: { state: 'idle' | 'downloading' | 'installing' | 'building' | 'restarting' | 'failed' | 'done'; error: string | null; log: string[]; target: string | null };
}
/** An update being installed: the version it started from, and what the TV last saw of it. */
export interface Installing {
  from: string | null;
  wentDown: boolean;
  sawSteps: boolean;
  text: string;
  /** When the install began (ms), so waiting can end. */
  startedAt: number;
}

/** The settings a service's test reads: changing one of them makes an earlier answer stale. */
const TEST_KEYS: Record<string, Array<keyof Settings>> = {
  tmdb: ['tmdbApiKey'],
  omdb: ['omdbApiKey'],
  prowlarr: ['prowlarrUrl', 'prowlarrApiKey'],
  qbittorrent: ['qbitUrl', 'qbitUsername', 'qbitPassword'],
  ffmpeg: ['ffmpegPath', 'hwAccel'],
};

const clone = (s: Settings): Settings => JSON.parse(JSON.stringify(s));

/**
 * The settings form for one opening of Settings. It lives outside the components because the on-screen keyboard, a choice list
 * and the PIN screen each cover the page (which then unmounts): the edited form must survive, and come back as it was.
 * Components subscribe to it (useSettingsForm) and draw from it.
 */
export class SettingsStore {
  saved: Settings | null = null;
  form: Settings | null = null;
  /** The server's message when the last save failed. */
  error: string | null = null;
  loadError: string | null = null;
  saving = false;
  loading = false;
  /** The Settings screen this belongs to (the guard only pops it while it is still on top). */
  screen: Screen | null = null;
  /** Goes up with every change, so a component that mounted late can tell it missed one. */
  version = 0;
  private listeners: Array<() => void> = [];
  /** The section showing on the right, and that the person just chose it (so the focus goes into its page). */
  section = 'overview';
  enter = false;
  /** What each section's buttons are doing (Scan now, Check now, GPU test), kept here so it outlives the PIN screen. */
  actions = new ActionState();
  /** Test results by service (tmdb, omdb, prowlarr, qbittorrent, ffmpeg), for the Test buttons and the Overview. */
  results: Record<string, TestResult> = {};
  /** Free space of the library folders; null until asked. */
  folders: FolderSpaces | null = null;
  foldersLoading = false;
  /** Asking failed (not asked again until something is saved). */
  foldersFailed = false;
  /** The library scan as last seen (the page asks again each time it opens). */
  scan: ScanStatus | null = null;
  /** Check now (Downloading): what it found. */
  monitor: string | null = null;
  /** System: the update as last seen, the install in progress (it outlives the PIN screen), and how the last one ended. */
  update: UpdateInfo | null = null;
  autostart: Autostart | null = null;
  /** What the last account action said (password, totp, others), kept for the page to show when it comes back. */
  notes: Record<string, { ok: boolean; text: string } | undefined> = {};
  install: Installing | null = null;
  installNote: { ok: boolean; text: string } | null = null;
  /** The graphics card test's answer (Playback). */
  gpu: GpuTestResult | null = null;

  subscribe(f: () => void): () => void {
    this.listeners.push(f);
    return () => {
      this.listeners = this.listeners.filter((x) => x !== f);
    };
  }
  changed(): void {
    this.version++;
    this.listeners.slice().forEach((f) => f());
  }
  get dirty(): boolean {
    return !!this.form && !!this.saved && JSON.stringify(this.form) !== JSON.stringify(this.saved);
  }

  load(session: Session, onSignedOut: () => void): void {
    if (this.loading) return;
    this.loading = true;
    this.loadError = null;
    this.changed();
    session.get<Settings>('/api/settings').then(
      (s) => {
        this.loading = false;
        this.saved = s;
        this.form = clone(s);
        this.changed();
      },
      (e) => {
        this.loading = false;
        if (e instanceof SignedOutError) {
          markSignedOut(session.profile.userId);
          onSignedOut();
          return;
        }
        this.loadError = loadErrorText(e);
        this.changed();
      },
    );
  }

  set(patch: Partial<Settings>): void {
    if (!this.form) return;
    this.form = { ...this.form, ...patch };
    // An earlier test no longer says anything about what was typed since.
    for (const svc of Object.keys(TEST_KEYS)) {
      if (TEST_KEYS[svc].some((k) => k in patch)) delete this.results[svc];
    }
    this.changed();
  }

  /** Asks the server whether a service works with the settings as they are on screen (changes nothing, so no PIN). */
  runTest(session: Session, service: string): void {
    if (!this.form) return;
    const mine: TestResult = { loading: true, ok: false, message: '' };
    this.results[service] = mine;
    this.changed();
    const done = (ok: boolean, message: string) => {
      if (this.results[service] !== mine) return; // an edit made this answer stale
      this.results[service] = { loading: false, ok: ok, message: message };
      this.changed();
    };
    session.send<{ ok: boolean; message: string }>('POST', '/api/settings/test/' + service, this.form).then(
      (r) => done(!!(r && r.ok), r && r.message ? r.message : ''),
      (e) => done(false, loadErrorText(e)),
    );
  }
  /** Runs the test unless there is already an answer (or one on its way). */
  ensureTest(session: Session, service: string): void {
    if (!this.results[service]) this.runTest(session, service);
  }
  /** Forgets every test answer (Check again, or the settings were saved or discarded). */
  forgetTests(): void {
    this.results = {};
  }

  ensureFolders(session: Session): void {
    if (this.folders || this.foldersLoading || this.foldersFailed) return;
    this.foldersLoading = true;
    session.get<FolderSpaces>('/api/system/folders').then(
      (f) => {
        this.foldersLoading = false;
        this.folders = f;
        this.changed();
      },
      () => {
        this.foldersLoading = false;
        this.foldersFailed = true;
        this.changed();
      },
    );
  }

  discard(): void {
    if (!this.saved) return;
    this.form = clone(this.saved);
    this.error = null;
    this.forgetTests();
    this.changed();
  }

  /** Sends the whole form; on success the reply is both the saved and the edited form, then `after` runs. */
  put(session: Session, nav: Nav, after?: () => void): void {
    if (this.saving || !this.form) return;
    this.saving = true;
    this.error = null;
    this.changed();
    session.send<Settings>('PUT', '/api/settings', this.form).then(
      (reply) => {
        this.saving = false;
        if (reply) {
          this.saved = reply;
          this.form = clone(reply);
        } else {
          this.saved = clone(this.form!);
        }
        // The folders (and what the services say) may be different now.
        this.forgetTests();
        this.folders = null;
        this.foldersFailed = false;
        this.changed();
        if (after) after();
      },
      (e) => {
        this.saving = false;
        if (e instanceof SignedOutError) {
          markSignedOut(session.profile.userId);
          nav.reset([profilesScreen(session.fetchFn)]);
          return;
        }
        this.error = e && e.message ? e.message : 'Something went wrong, try again';
        this.changed();
      },
    );
  }

  /** Asks for the PIN (once per ten minutes), then saves. `after` runs only when the save worked. */
  save(session: Session, nav: Nav, after?: () => void): void {
    withAdminPin(nav, session, () => this.put(session, nav, after));
  }
}

export interface SettingsFormApi {
  saved: Settings | null;
  form: Settings | null;
  set: (patch: Partial<Settings>) => void;
  dirty: boolean;
  save: () => void;
  discard: () => void;
  /** The server's message when a save was refused (the form stays as edited). */
  error: string | null;
  saving: boolean;
  /** Why the first load failed, and a way to try again. */
  loadError: string | null;
  retry: () => void;
}

/**
 * The settings form: loads /api/settings once, keeps the edited copy next to the saved one, and saves the whole form behind the
 * admin PIN. The store belongs to the Settings screen (made once per opening), so it survives the screens that cover the page.
 */
export function useSettingsForm(session: Session, store: SettingsStore): SettingsFormApi {
  const nav = useNav();
  const [, setTick] = useState(0);
  const seen = useRef(store.version);
  seen.current = store.version;
  useEffect(() => {
    const off = store.subscribe(() => setTick((t) => t + 1));
    if (store.version !== seen.current) setTick((t) => t + 1);
    return off;
  }, [store]);
  const start = () => store.load(session, () => nav.reset([profilesScreen(session.fetchFn)]));
  useEffect(() => {
    if (!store.saved && !store.loading && !store.loadError) start();
  }, [store]);
  return {
    saved: store.saved,
    form: store.form,
    set: (patch) => store.set(patch),
    dirty: store.dirty,
    save: () => store.save(session, nav),
    discard: () => store.discard(),
    error: store.error,
    saving: store.saving,
    loadError: store.loadError,
    retry: () => {
      store.loadError = null;
      start();
    },
  };
}

/**
 * While the form has unsaved changes, Back and the menu bar ask "Save changes?" first (Save / Discard / Keep editing, the last
 * one focused). Save leaves once the save has worked (a refused save stays here and shows the server's message); Discard leaves
 * at once. Leaving by Back goes one screen back; leaving by a menu button presses that button again.
 */
export function useLeaveGuard(session: Session, store: SettingsStore): void {
  const nav = useNav();
  useEffect(() => {
    const ask = (proceed: () => void) =>
      nav.push(
        choiceScreen({
          title: 'Save changes?',
          message: 'You changed settings that are not saved yet.',
          choices: [
            { label: 'Save', onPick: () => store.save(session, nav, proceed) },
            {
              label: 'Discard',
              danger: true,
              onPick: () => {
                store.discard();
                proceed();
              },
            },
            { label: 'Keep editing', onPick: () => {} },
          ],
          focus: 2,
        }),
      );
    // Only while Settings is still the top screen (a slow save may end after the person went elsewhere).
    const leave = () => {
      if (!store.screen || nav.isTop(store.screen)) nav.pop();
    };
    // Capture phase on the window, so this runs before App's own Back handling.
    const onKey = (e: KeyboardEvent) => {
      if (!store.dirty) return;
      const k = keyFromEvent(e);
      if (!k || k.key !== 'back') return;
      e.preventDefault();
      e.stopPropagation();
      // Mid-save a Save here would do nothing: wait for the answer.
      if (store.saving) return;
      ask(leave);
    };
    // Capture phase on the document: a menu button's click never reaches the button.
    const onClick = (e: Event) => {
      if (!store.dirty) return;
      const t = e.target as HTMLElement | null;
      const b = t && t.closest ? (t.closest('.topbar [data-focusable]') as HTMLElement | null) : null;
      if (!b) return;
      // The page already showing (the Settings icon itself) is not leaving anything.
      if (b.classList.contains('current')) return;
      e.preventDefault();
      e.stopPropagation();
      if (store.saving) return;
      const key = b.getAttribute('data-key');
      const label = b.getAttribute('aria-label');
      ask(() => {
        const sel = key ? '.topbar [data-key="' + key + '"]' : '.topbar [aria-label="' + label + '"]';
        // The menu may not be drawn yet (the page was covered a moment ago): wait for the button for a little.
        let tries = 0;
        const press = () => {
          const again = document.querySelector<HTMLElement>(sel);
          if (again) again.click();
          else if (tries++ < 50) setTimeout(press, 20);
        };
        press();
      });
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('click', onClick, true);
    };
  }, [store, session]);
}
