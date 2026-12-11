import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Screen } from '../app';
import { TopBar } from '../components/TopBar';
import { focusElement } from '../focus';
import { peekPendingFocus } from '../restore';
import { keyFromEvent } from '../remote';
import { useFocusWhenReady } from '../screens/useFocus';
import { LoadError } from '../screens/useLoad';
import type { Session, SessionInfo } from '../session';
import { AccountPage } from './Account';
import { ConnectionsSection } from './Connections';
import { DownloadingSection } from './Downloading';
import { LibrarySection } from './Library';
import { PlaybackSection } from './Playback';
import { SystemSection } from './System';
import { UsersSection } from './Users';
import { WatchlistsSection } from './Watchlists';
import { Overview } from './Overview';
import { SaveBar } from './SaveBar';
import { SettingsStore, useLeaveGuard, useSettingsForm } from './useSettingsForm';

export interface SectionInfo {
  id: string;
  label: string;
  blurb: string;
}

/** The website's sections and their lines (web/src/pages/Settings.tsx). */
export const SECTIONS: SectionInfo[] = [
  { id: 'overview', label: 'Overview', blurb: 'What’s set up, and what still needs attention.' },
  { id: 'library', label: 'Library', blurb: 'Where movies, shows and anime are kept.' },
  { id: 'connections', label: 'Connections', blurb: 'The services Foxbloom talks to: metadata, indexers and your download client.' },
  { id: 'downloading', label: 'Downloading', blurb: 'Which releases to pick, and how often to look for new episodes.' },
  { id: 'playback', label: 'Playback', blurb: 'Watching in Foxbloom: converting videos and streaming away from home.' },
  { id: 'watchlists', label: 'Watchlists', blurb: 'Simkl and AniList lists.' },
  { id: 'users', label: 'Users', blurb: 'Who can sign in, and what they can do.' },
  { id: 'system', label: 'System', blurb: 'How Foxbloom runs on this PC.' },
  { id: 'account', label: 'My account', blurb: 'Your picture, the menu layout, password, two-factor sign-in and sessions.' },
];

export function settingsScreen(session: Session): Screen {
  // Made once per opening: the form, the test answers and the buttons' state outlive the screens that cover this one.
  const store = new SettingsStore();
  const screen: Screen = { name: 'settings', render: () => <Settings session={session} store={store} /> };
  store.screen = screen;
  return screen;
}

/** Admins get every section of the website's Settings; everyone else just their Account page. */
function Settings({ session, store }: { session: Session; store: SettingsStore }) {
  const [info, setInfo] = useState<SessionInfo | null>(session.cachedInfo);
  useEffect(() => {
    let live = true;
    session.info().then((i) => live && setInfo(i), () => {});
    return () => {
      live = false;
    };
  }, [session]);
  if (info && info.role === 'admin') return <AdminSettings session={session} store={store} />;
  return (
    <div class="browse" data-screen="settings">
      <TopBar session={session} active="settings" />
      <div class="browse-body settings-body">
        <div class="settings-main solo">
          <div class="settings-scroll">
            {info ? (
              <>
                <h1 class="settings-title">Account</h1>
                <AccountPage session={session} store={store} />
              </>
            ) : (
              <p class="loading">Loading…</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function AdminSettings({ session, store }: { session: Session; store: SettingsStore }) {
  const form = useSettingsForm(session, store);
  useLeaveGuard(session, store);
  const body = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const ready = !!form.form || !!form.loadError;
  useFocusWhenReady(body, ready);

  const rootOf = () => (body.current && (body.current.closest('.screen-root') as HTMLElement | null)) || body.current!;
  const choose = (id: string) => {
    if (id !== store.section) store.notes = {};
    store.section = id;
    store.enter = true;
    store.changed();
  };

  // A section was chosen: its page starts at the top and takes the focus.
  useLayoutEffect(() => {
    if (!store.enter || !scroll.current) return;
    store.enter = false;
    scroll.current.scrollTop = 0;
    const first = scroll.current.querySelector<HTMLElement>('[data-focusable]');
    if (first) focusElement(first, rootOf());
  });
  // Where the focus last was in the page (its place among the page's controls), to repair it when that control goes.
  const lastAt = useRef(0);
  // The control that had the focus went (a folder removed, Save after saving): the control now at its place takes it, else the current section.
  useLayoutEffect(() => {
    const b = body.current;
    if (!ready || !b || peekPendingFocus() || b.closest('.screen-root')!.querySelector('.focused')) return;
    const items = b.querySelectorAll<HTMLElement>('.settings-main [data-focusable]');
    const el = items.length ? items[Math.min(lastAt.current, items.length - 1)] : b.querySelector<HTMLElement>('.settings-nav-item.current');
    if (el) focusElement(el, rootOf());
  });

  // Right from the list goes to the top of the page; Left from the page goes back to the current section in the list.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    let zone = 'nav';
    let key = '';
    const onKey = (e: KeyboardEvent) => {
      const k = keyFromEvent(e);
      key = k ? k.key : '';
      setTimeout(() => (key = ''), 0);
    };
    const onFocus = (e: Event) => {
      const t = e.target as HTMLElement;
      const inNav = !!t.closest('.settings-nav');
      if (!inNav) lastAt.current = Math.max(0, Array.prototype.indexOf.call(el.querySelectorAll('.settings-main [data-focusable]'), t));
      if (inNav && zone === 'page' && key === 'left') {
        const cur = el.querySelector<HTMLElement>('.settings-nav-item.current');
        if (cur && cur !== t) {
          zone = 'nav';
          focusElement(cur, rootOf());
          return;
        }
      }
      if (!inNav && zone === 'nav' && key === 'right' && scroll.current) {
        const first = scroll.current.querySelector<HTMLElement>('[data-focusable]');
        if (first && first !== t) {
          zone = 'page';
          focusElement(first, rootOf());
          return;
        }
      }
      zone = inNav ? 'nav' : 'page';
    };
    window.addEventListener('keydown', onKey, true);
    el.addEventListener('foxfocus', onFocus);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      el.removeEventListener('foxfocus', onFocus);
    };
  }, []);

  const meta = SECTIONS.filter((s) => s.id === store.section)[0] || SECTIONS[0];
  let page;
  if (form.loadError) page = <LoadError message={form.loadError} onRetry={form.retry} />;
  else if (!form.form) page = <p class="loading">Loading…</p>;
  else if (meta.id === 'overview') page = <Overview session={session} store={store} go={choose} />;
  else if (meta.id === 'library') page = <LibrarySection session={session} store={store} />;
  else if (meta.id === 'connections') page = <ConnectionsSection session={session} store={store} />;
  else if (meta.id === 'downloading') page = <DownloadingSection session={session} store={store} />;
  else if (meta.id === 'playback') page = <PlaybackSection session={session} store={store} />;
  else if (meta.id === 'watchlists') page = <WatchlistsSection session={session} store={store} />;
  else if (meta.id === 'users') page = <UsersSection session={session} store={store} />;
  else if (meta.id === 'system') page = <SystemSection session={session} store={store} />;
  else if (meta.id === 'account') page = <AccountPage session={session} store={store} />;
  else page = <p class="note">This page is not on the TV yet. Use the website for now.</p>;

  return (
    <div class="browse" data-screen="settings">
      <TopBar session={session} active="settings" />
      <div class="browse-body settings-body" ref={body}>
        <div class="settings-side">
          <h1 class="settings-title">Settings</h1>
          <nav class="settings-nav">
            {SECTIONS.map((s) => (
              <button key={s.id} data-focusable data-key={'sec:' + s.id} class={'settings-nav-item' + (s.id === meta.id ? ' current' : '')} aria-current={s.id === meta.id ? 'page' : undefined} onClick={() => choose(s.id)}>
                {s.label}
              </button>
            ))}
          </nav>
        </div>
        <div class="settings-main">
          <div class="settings-scroll" ref={scroll}>
            <div class="settings-head">
              <h2>{meta.label}</h2>
              <p class="settings-blurb">{meta.blurb}</p>
            </div>
            {page}
          </div>
          <SaveBar form={form} />
        </div>
      </div>
    </div>
  );
}
