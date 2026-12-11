import { useEffect, useRef, useState } from 'preact/hooks';
import { useNav, type Nav } from '../app';
import { SignedOutError } from '../api';
import { withAdminPin } from '../adminPin';
import { choiceScreen } from '../components/Choice';
import { markSignedOut } from '../profiles';
import { keyFromEvent } from '../remote';
import { profilesScreen } from '../screens/Profiles';
import { loadErrorText } from '../screens/useLoad';
import type { Session } from '../session';
import type { Settings } from '../types';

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
  /** Goes up with every change, so a component that mounted late can tell it missed one. */
  version = 0;
  private listeners: Array<() => void> = [];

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
    this.changed();
  }

  discard(): void {
    if (!this.saved) return;
    this.form = clone(this.saved);
    this.error = null;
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
    // Capture phase on the window, so this runs before App's own Back handling.
    const onKey = (e: KeyboardEvent) => {
      if (!store.dirty) return;
      const k = keyFromEvent(e);
      if (!k || k.key !== 'back') return;
      e.preventDefault();
      e.stopPropagation();
      ask(() => nav.pop());
    };
    // Capture phase on the document: a menu button's click never reaches the button.
    const onClick = (e: Event) => {
      if (!store.dirty) return;
      const t = e.target as HTMLElement | null;
      const b = t && t.closest ? (t.closest('.topbar [data-focusable]') as HTMLElement | null) : null;
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      const key = b.getAttribute('data-key');
      const label = b.getAttribute('aria-label');
      ask(() => {
        const sel = key ? '.topbar [data-key="' + key + '"]' : '.topbar [aria-label="' + label + '"]';
        const again = document.querySelector<HTMLElement>(sel);
        if (again) again.click();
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
