import { useEffect, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { Logo } from '../logo';
import type { Session, SessionInfo } from '../session';
import { isNewer } from '../version';
import { NAV_PREFIX, setPendingFocus } from '../restore';
import { ProfileAvatar, profilesScreen } from '../screens/Profiles';
import { homeScreen } from '../screens/Home';
import { libraryScreen } from '../screens/Library';
import { searchScreen } from '../screens/Search';
import { watchlistScreen } from '../screens/Watchlist';
import { discoverScreen } from '../discover/Discover';

export type Section = 'home' | 'library' | 'watchlist' | 'discover' | 'search';

export const UPDATE_NOTICE = 'A TV app update is ready — run Foxbloom TV Setup on your PC';

/** Home / Library / Watchlist / Discover / Search / switch person, the Home-or-Away label, and the update notice. */
export function TopBar({ session, active, over, scrolled }: { session: Session; active?: Section; over?: boolean; scrolled?: boolean }) {
  const nav = useNav();
  const [info, setInfo] = useState<SessionInfo | null>(null);
  useEffect(() => {
    let live = true;
    session.info().then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, [session]);

  const f = session.fetchFn;
  const target = (to: Section): Screen =>
    to === 'library' ? libraryScreen(session) : to === 'watchlist' ? watchlistScreen(session) : to === 'discover' ? discoverScreen(session) : searchScreen(session);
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
  const update = !!(info && info.version && isNewer(info.version, __APP_VERSION__));
  return (
    <header class={'topbar' + (over ? ' over' : '') + (over && scrolled ? ' scrolled' : '')}>
      <div class="topbar-row">
        <Logo size={56} />
        {tab('home', 'Home')}
        {tab('library', 'Library')}
        {tab('watchlist', 'Watchlist')}
        {tab('discover', 'Discover')}
        {tab('search', 'Search')}
        <button data-focusable class="nav-btn nav-person" onClick={() => nav.reset([profilesScreen(f)])}>
          {info && <ProfileAvatar profile={session.profile} base={info.base} small />}
          <span>{session.profile.username} · Switch</span>
        </button>
        <span class="topbar-gap" />
        {info && info.where && <span class="where-label">{info.where === 'home' ? 'Home' : 'Away'}</span>}
      </div>
      {update && <p class="update-notice">{UPDATE_NOTICE}</p>}
    </header>
  );
}
