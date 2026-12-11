import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { focusElement } from '../focus';
import { keyFromEvent } from '../remote';
import { Playing, defaultPlayer } from '../screens/Player';
import { useLoad } from '../screens/useLoad';
import type { Session } from '../session';
import type { PlayInfo } from '../types';
import type { TvPlayer } from '../player/types';
import type { PartyBinding } from './binding';
import { connectParty, type PartyConnection, type PartyLink } from './connection';
import { Invite } from './Invite';

export interface PartyOptions {
  /** Open the Invite panel straight away (a party you just started). */
  invite?: boolean;
  /** The party was started from a playing video: play once the stream is first ready. */
  play?: boolean;
}

/** A watch party: connects, loads what is playing, and plays it in sync with the others. */
export function partyScreen(session: Session, partyId: string, opts: PartyOptions = {}, makePlayer: () => TvPlayer = defaultPlayer): Screen {
  return { name: 'party', render: () => <PartyRoom session={session} partyId={partyId} opts={opts} makePlayer={makePlayer} /> };
}

/** A full-screen line of text with a Back button (the party is over, or couldn't be reached). */
function Message({ text, back, id }: { text: string; back: boolean; id: string }) {
  const nav = useNav();
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const b = root.current && root.current.querySelector<HTMLElement>('[data-focusable]');
    if (b) focusElement(b, (root.current!.closest('.screen-root') as HTMLElement | null) || root.current!);
  }, [back]);
  return (
    <div class="player player-msg" data-screen="party" data-party={id} ref={root}>
      <h2 class="party-message">{text}</h2>
      {back && (
        <button data-focusable data-key="party:back" class="btn" onClick={() => nav.pop()}>
          Back
        </button>
      )}
    </div>
  );
}

function PartyRoom({ session, partyId, opts, makePlayer }: { session: Session; partyId: string; opts: PartyOptions; makePlayer: () => TvPlayer }) {
  const nav = useNav();
  const [conn, setConn] = useState<PartyConnection | null>(null);
  const link = useRef<PartyLink | null>(null);
  const [inviting, setInviting] = useState(!!opts.invite);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const l = connectParty(session, partyId, setConn);
    link.current = l;
    return () => l.close();
  }, []);

  const t = conn ? conn.title : null;
  const over = !!conn && (conn.status === 'ended' || conn.status === 'replaced' || conn.status === 'error');
  const info = useLoad<PlayInfo>(session, t && !over ? '/api/play/' + t.kind + '/' + t.id + '/info' : null);

  // Back closes the Invite panel first (captured before the player or App act on it).
  useEffect(() => {
    if (!inviting) return;
    const listen = (e: KeyboardEvent) => {
      const k = keyFromEvent(e);
      if (k && k.key === 'back') {
        e.preventDefault();
        e.stopPropagation();
        setInviting(false);
      }
    };
    window.addEventListener('keydown', listen, true);
    return () => window.removeEventListener('keydown', listen, true);
  }, [inviting]);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(id);
  }, [notice]);

  if (!conn) return <Message text="Joining the watch party…" back={false} id={partyId} />;
  if (conn.status === 'ended') return <Message text="This watch party has ended." back id={partyId} />;
  if (conn.status === 'replaced') return <Message text="This party is open on another device." back id={partyId} />;
  if (conn.status === 'error') return <Message text={conn.error || 'The watch party can’t be reached.'} back id={partyId} />;
  if (info.error) return <Message text={info.error} back id={partyId} />;
  const d = info.data;
  // The player starts once it knows the title, the party's state and the server's clock.
  if (!t || !d || d.kind !== t.kind || d.id !== t.id || !conn.state || !conn.synced) return <Message text={conn.status === 'live' ? 'Loading…' : 'Joining the watch party…'} back={false} id={partyId} />;

  const done = (then: () => void) => () => {
    const finish = () => {
      if (link.current) link.current.close();
      then();
    };
    session.send('POST', '/api/party/' + encodeURIComponent(partyId) + '/leave').then(finish, finish);
  };
  const binding: PartyBinding = {
    id: partyId,
    send: (c) => (link.current ? link.current.send(c) : false),
    state: conn.state,
    title: t,
    members: conn.members,
    waitingFor: conn.waitingFor,
    clock: conn.clock,
    status: conn.status,
    connection: conn.connection,
    isHost: !!(conn.party && conn.party.isHost),
    inviting: inviting,
    playOnReady: !!opts.play,
    onInvite: () => setInviting(true),
    onLeave: done(() => nav.pop()),
    // Everyone (this screen too) hears "ended" over the socket.
    onEnd: () => {
      session.send('POST', '/api/party/' + encodeURIComponent(partyId) + '/end').then(undefined, (e) => setNotice(e && e.message ? e.message : 'Something went wrong, try again'));
    },
  };
  return (
    <div data-screen="party" data-party={partyId}>
      {/* A new title (the party moved on to the next episode) is a new player. */}
      <Playing key={d.kind + '-' + d.id} session={session} item={{ kind: d.kind, id: d.id, title: d.title }} info={d} makePlayer={makePlayer} party={binding} />
      {inviting && conn.party && <Invite session={session} partyId={partyId} mediaId={conn.party.mediaId} guestInviteAllowed={conn.party.guestInviteAllowed} onClose={() => setInviting(false)} />}
      {notice && <div class="player-note">{notice}</div>}
    </div>
  );
}
