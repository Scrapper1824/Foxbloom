import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useNav } from '../app';
import { focusElement, focusFirst } from '../focus';
import { keyFromEvent } from '../remote';
import { inviteTitle, invitesToPop, sharedNotifications, stopNotifications, useNotificationList, type Notification } from '../notifications';
import { setOverlay } from '../overlay';
import { partyScreen } from '../party/Party';
import type { Session } from '../session';

/** How long an invite stays on screen. */
export const SHOW_MS = 30000;

/** Starts watching for invites for this person (the bell and the popup share one poll). Called by every menu bar; harmless to repeat. */
export function ensureInvites(session: Session): void {
  sharedNotifications(session);
  setOverlay(() => <InvitePopup key={session.profile.userId} session={session} />);
}

/** Who's watching opened: no more polling, no popup. */
export function stopInvites(): void {
  stopNotifications();
  setOverlay(null);
}

/**
 * A glass card at the top right when someone invites you; gone after 30 s. It never takes the focus itself: Up or Down reaches
 * it (over the player too, where the player decides), and when it goes while holding the focus the focus goes back to the screen.
 */
export function InvitePopup({ session }: { session: Session }) {
  const nav = useNav();
  const list = useNotificationList(session);
  const seen = useRef<Record<number, boolean>>({});
  const first = useRef(true);
  const [current, setCurrent] = useState<Notification | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!list) return;
    const fresh = invitesToPop(list, seen.current, first.current, Date.now());
    first.current = false;
    list.forEach((n) => (seen.current[n.id] = true));
    if (fresh.length) setCurrent(fresh[0]);
  }, [list]);

  // Read, dismissed or ended somewhere else (the list, another TV): not shown any more.
  const shown = current && list && list.some((n) => n.id === current.id && !n.read && n.active) ? current : null;
  const id = shown ? shown.id : null;
  useEffect(() => {
    if (id === null) return;
    const t = window.setTimeout(() => setCurrent(null), SHOW_MS);
    return () => window.clearTimeout(t);
  }, [id]);

  const returnTo = useRef<HTMLElement | null>(null);
  // Going away while it holds the focus: the screen gets it back.
  const had = useRef(false);
  useLayoutEffect(() => {
    if (!shown && had.current) {
      had.current = false;
      const sr = document.querySelector('.screen-root') as HTMLElement | null;
      if (sr && !sr.querySelector('.focused')) {
        // Back to where it came from (the menu button, the player's bar) if that is still on screen, else the first control.
        const back = returnTo.current;
        returnTo.current = null;
        if (back && sr.contains(back)) focusElement(back, sr);
        else focusFirst(sr);
      }
    }
  }, [shown]);
  useEffect(() => {
    const note = (e: Event) => (had.current = !!(root.current && root.current.contains(e.target as Node)));
    document.addEventListener('foxfocus', note);
    return () => document.removeEventListener('foxfocus', note);
  }, []);

  // Up from the top of the screen (the menu bar, the player's bar) reaches the card, and Down or Back from it goes back to where
  // the focus was. The capture phase and stopPropagation keep the player and App from also acting on those keys.
  const showing = !!shown;
  useEffect(() => {
    if (!showing) return;
    const listen = (e: KeyboardEvent) => {
      const k = keyFromEvent(e);
      const el = root.current;
      if (!k || !el || (k.key !== 'up' && k.key !== 'down' && k.key !== 'back')) return;
      const sr = (el.closest('.screen-root') as HTMLElement | null) || (document.querySelector('.screen-root') as HTMLElement | null);
      if (!sr) return;
      const focused = sr.querySelector<HTMLElement>('.focused');
      const inside = !!focused && el.contains(focused);
      if (inside) {
        e.preventDefault();
        e.stopPropagation();
        if (k.key === 'down' || k.key === 'back') {
          const back = returnTo.current;
          if (back && sr.contains(back) && !el.contains(back)) focusElement(back, sr);
          else {
            const others = (Array.prototype.slice.call(sr.querySelectorAll('[data-focusable]')) as HTMLElement[]).filter((x) => !el.contains(x));
            if (others.length) focusElement(others[0], sr);
          }
        }
        return;
      }
      if (k.key === 'back') return; // not on the card: Back is the screen's (it leaves the video)
      const atTop = !focused || !!focused.closest('.topbar') || focused.classList.contains('player-bar');
      if (k.key === 'up' && atTop) {
        const join = el.querySelector<HTMLElement>('[data-key="popup:join"]');
        if (!join) return;
        e.preventDefault();
        e.stopPropagation();
        returnTo.current = focused;
        focusElement(join, sr);
      }
    };
    window.addEventListener('keydown', listen, true);
    return () => window.removeEventListener('keydown', listen, true);
  }, [showing]);

  if (!shown) return null;
  const p = shown.payload;
  const read = () => {
    sharedNotifications(session).refresh();
  };
  const markRead = () => session.send('POST', '/api/notifications/read', { ids: [shown.id] }).then(read, read);
  const dismiss = () => {
    setCurrent(null);
    markRead();
  };
  const join = () => {
    setCurrent(null);
    markRead();
    nav.push(partyScreen(session, p.partyId));
  };
  return (
    <div class="invite-popup glass" role="alert" ref={root}>
      <p class="invite-popup-head">{p.from + ' invited you to watch'}</p>
      <p class="invite-popup-title">{inviteTitle(p)}</p>
      <div class="invite-popup-actions">
        <button data-focusable data-key="popup:join" class="btn small" onClick={join}>
          Join
        </button>
        <button data-focusable data-key="popup:dismiss" class="btn small" onClick={dismiss}>
          Dismiss
        </button>
      </div>
    </div>
  );
}
