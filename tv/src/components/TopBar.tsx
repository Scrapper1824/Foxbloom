import type { ComponentChild } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { focusElement } from '../focus';
import { useNav, type Screen } from '../app';
import { Logo } from '../logo';
import type { Session, SessionInfo } from '../session';
import { isNewer } from '../version';
import { NAV_PREFIX, peekPendingFocus, setPendingFocus } from '../restore';
import { ProfileAvatar, profilesScreen } from '../screens/Profiles';
import { homeScreen } from '../screens/Home';
import { libraryScreen } from '../screens/Library';
import { searchScreen } from '../screens/Search';
import { watchlistScreen } from '../screens/Watchlist';
import { discoverScreen } from '../discover/Discover';
import { requestsScreen } from '../screens/Requests';
import { downloadsScreen } from '../screens/Downloads';
import { historyScreen } from '../screens/History';
import { statsScreen } from '../screens/Stats';
import { settingsScreen } from '../settings/Settings';
import { notificationsScreen } from '../screens/Notifications';
import { ensureInvites } from './InvitePopup';
import { unreadCount, useNotificationList } from '../notifications';
import { BellIcon, DownloadsIcon, HistoryIcon, RequestsIcon, SettingsIcon, StatsIcon } from './icons';

export type Section = 'home' | 'library' | 'watchlist' | 'discover' | 'search' | 'requests' | 'downloads' | 'history' | 'stats' | 'settings' | 'notifications';

export const UPDATE_NOTICE = 'A TV app update is ready — run Foxbloom TV Setup on your PC';

/** Home / Library / Watchlist / Discover / Search / switch person, the Home-or-Away label, and the update notice. */
export function TopBar({ session, active, over, scrolled }: { session: Session; active?: Section; over?: boolean; scrolled?: boolean }) {
  const nav = useNav();
  const [info, setInfo] = useState<SessionInfo | null>(null);
  useEffect(() => {
    let live = true;
    session.info().then((i) => live && setInfo(i), () => {}); // no answer: no extras
    return () => {
      live = false;
    };
  }, [session]);

  // Watching for invites starts with the first menu bar of a person and goes on under every screen, the player too.
  useEffect(() => ensureInvites(session), [session]);
  const unread = unreadCount(useNotificationList(session));

  // The icons arrive with the answer; one that was just chosen on the page before has the focus waiting for it.
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const key = peekPendingFocus();
    const el = info && bar.current && key && key.indexOf(NAV_PREFIX) === 0 ? bar.current.querySelector<HTMLElement>('.nav-icon[data-key="' + key + '"]') : null;
    if (el) focusElement(el, (bar.current!.closest('.screen-root') as HTMLElement | null) || bar.current!);
  }, [info]);

  const f = session.fetchFn;
  const target = (to: Section): Screen =>
    to === 'library' ? libraryScreen(session) : to === 'watchlist' ? watchlistScreen(session) : to === 'discover' ? discoverScreen(session)
    : to === 'requests' ? requestsScreen(session) : to === 'downloads' ? downloadsScreen(session) : to === 'history' ? historyScreen(session) : to === 'stats' ? statsScreen(session) : to === 'settings' ? settingsScreen(session) : to === 'notifications' ? notificationsScreen(session) : searchScreen(session);
  const go = (to: Section) => {
    if (to === active) return;
    // Home is the base under the other sections, so Back from them lands on Home.
    if (to === 'home') nav.reset([profilesScreen(f), homeScreen(session.profile, f, session)]);
    else if (active === 'home') nav.push(target(to));
    else nav.replace(target(to));
    // Keep the focus on this menu button on the new page (set after the nav call, which clears the pending key).
    setPendingFocus(NAV_PREFIX + to);
  };
  const tab = (s: Section, label: string) => (
    <button data-focusable data-key={NAV_PREFIX + s} class={'nav-btn' + (active === s ? ' current' : '')} onClick={() => go(s)}>
      {label}
    </button>
  );
  // A round icon button with its name shown under it while it has the focus.
  const icon = (s: Section, label: string, glyph: ComponentChild) => (
    <button data-focusable data-key={NAV_PREFIX + s} aria-label={label} class={'nav-icon' + (active === s ? ' current' : '')} onClick={() => go(s)}>
      {glyph}
      <span class="nav-icon-label">{label}</span>
    </button>
  );
  // The bell: its count shows beside it while there is anything unread.
  const bell = (
    <button data-focusable data-key={NAV_PREFIX + 'notifications'} aria-label={unread > 0 ? 'Notifications, ' + unread + ' unread' : 'Notifications'} class={'nav-icon' + (active === 'notifications' ? ' current' : '')} onClick={() => go('notifications')}>
      <BellIcon />
      {unread > 0 && <span class="nav-badge">{unread > 9 ? '9+' : unread}</span>}
      <span class="nav-icon-label">Notifications</span>
    </button>
  );
  const update = !!(info && info.version && isNewer(info.version, __APP_VERSION__));
  return (
    <header ref={bar} class={'topbar' + (over ? ' over' : '') + (over && scrolled ? ' scrolled' : '')}>
      <div class="topbar-row">
        <Logo size={56} />
        {tab('home', 'Home')}
        {tab('library', 'Library')}
        {tab('watchlist', 'Watchlist')}
        {tab('discover', 'Discover')}
        {tab('search', 'Search')}
        {info && (info.role === 'admin' || info.needsApproval) && icon('requests', 'Requests', <RequestsIcon />)}
        {info && icon('downloads', 'Downloads', <DownloadsIcon />)}
        {info && icon('history', 'History', <HistoryIcon />)}
        {info && info.role === 'admin' && icon('stats', 'Statistics', <StatsIcon />)}
        {info && icon('settings', 'Settings', <SettingsIcon />)}
        {info && bell}
        <button data-focusable aria-label="Switch person" class="nav-btn nav-person" onClick={() => nav.reset([profilesScreen(f)])}>
          {info && <ProfileAvatar profile={session.profile} base={info.base} small />}
          <span class="nav-person-name">{session.profile.username}</span>
        </button>
        <span class="topbar-gap" />
        {info && info.where && <span class="where-label">{info.where === 'home' ? 'Home' : 'Away'}</span>}
      </div>
      {update && <p class="update-notice">{UPDATE_NOTICE}</p>}
    </header>
  );
}
