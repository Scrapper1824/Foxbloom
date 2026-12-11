// Notifications (watch-party invites): one poller per person, shared by the menu bell, the list and the invite popup.
import { useEffect, useState } from 'preact/hooks';
import { SignedOutError } from './api';
import type { Session } from './session';

export interface PartyInvitePayload {
  partyId: string;
  from: string;
  title: string;
  subtitle: string | null;
  poster: string | null;
}
export interface Notification {
  id: number;
  kind: 'party_invite';
  payload: PartyInvitePayload;
  createdAt: string;
  read: boolean;
  /** The party is still running (an invite to one that ended can't be joined). */
  active: boolean;
}

/** The TV asks every 30 s (the website every 5 s). */
export const POLL_MS = 30000;
/** Invites seen at the very first load only pop up when they are this fresh (ms), like the website. */
export const FRESH_MS = 2 * 60000;

export interface Poller {
  /** Calls `cb` with the list now (when there is one) and at every change; returns how to stop listening. */
  subscribe(cb: (list: Notification[]) => void): () => void;
  /** Asks again now; the promise is done once the answer (or the failure) is in. */
  refresh(): Promise<void>;
  /** The list as last seen, null before the first answer. */
  list(): Notification[] | null;
  stop(): void;
}

/** Polls GET /api/notifications every 30 s. A failed ask keeps the list and tries again on the next turn. */
export function startNotifications(session: Session, intervalMs: number = POLL_MS): Poller {
  let latest: Notification[] | null = null;
  let stopped = false;
  /** An ask is out: the next turn waits for it (a slow server must not pile up asks). */
  let inFlight: Promise<void> | null = null;
  /** The server said this person is signed out: no more asking until a new poller is made. */
  let authGone = false;
  const listeners: Array<(list: Notification[]) => void> = [];
  const refresh = (): Promise<void> => {
    if (authGone) return Promise.resolve();
    // An ask made on purpose (after marking something read) always goes out, so its answer is never older than the action.
    const done = () => {
      if (inFlight === mine) inFlight = null;
    };
    const mine: Promise<void> = session.get<{ unread: number; items: Notification[] }>('/api/notifications').then(
      (r) => {
        done();
        if (stopped) return;
        latest = r && r.items ? r.items : [];
        listeners.slice().forEach((cb) => cb(latest as Notification[]));
      },
      (e) => {
        done();
        if (e instanceof SignedOutError) {
          authGone = true;
          clearInterval(timer);
        }
      },
    );
    inFlight = mine;
    return mine;
  };
  /** The 30 s turn: skipped while an ask is still out. */
  const tick = () => {
    if (!inFlight) refresh();
  };
  const timer = setInterval(tick, intervalMs);
  refresh();
  return {
    subscribe(cb) {
      listeners.push(cb);
      if (latest) cb(latest);
      return () => {
        const i = listeners.indexOf(cb);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    refresh: refresh,
    list: () => latest,
    stop() {
      stopped = true;
      clearInterval(timer);
      listeners.length = 0;
    },
  };
}

let shared: { userId: number; fetchFn: Session['fetchFn']; poller: Poller } | null = null;

/** The poller of the person in use: made on first use, and again for another person (or another connection, as in a test). */
export function sharedNotifications(session: Session): Poller {
  if (shared && (shared.userId !== session.profile.userId || shared.fetchFn !== session.fetchFn)) stopNotifications();
  if (!shared) shared = { userId: session.profile.userId, fetchFn: session.fetchFn, poller: startNotifications(session) };
  return shared.poller;
}

/** Who's watching opened: nobody is in use any more. */
export function stopNotifications(): void {
  if (shared) shared.poller.stop();
  shared = null;
}

/** The list for a screen: null until the first answer, then the latest. */
export function useNotificationList(session: Session): Notification[] | null {
  const [list, setList] = useState<Notification[] | null>(() => sharedNotifications(session).list());
  useEffect(() => sharedNotifications(session).subscribe(setList), [session]);
  return list;
}

export const unreadCount = (list: Notification[] | null): number => (list ? list.filter((n) => !n.read).length : 0);

/** "Intro Test · S01E01" */
export const inviteTitle = (p: PartyInvitePayload): string => (p.subtitle ? p.title + ' · ' + p.subtitle : p.title);

/**
 * Which invites should pop up now: unread, still joinable, never shown before (`seen`), and, on the first load (`first`), only
 * fresh ones, so an old unread invite doesn't pop up every time the app opens. Newest first.
 */
export function invitesToPop(items: Notification[], seen: Record<number, boolean>, first: boolean, now: number): Notification[] {
  return items
    .filter((n) => {
      if (n.kind !== 'party_invite' || n.read || !n.active || seen[n.id]) return false;
      if (!first) return true;
      const at = Date.parse(n.createdAt);
      return isFinite(at) && now - at <= FRESH_MS;
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id);
}
