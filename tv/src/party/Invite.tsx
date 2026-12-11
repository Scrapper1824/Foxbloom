import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { focusElement } from '../focus';
import { loadState } from '../profiles';
import { useLoad } from '../screens/useLoad';
import type { Session } from '../session';

interface Invitee {
  id: number;
  username: string;
}

/** The address a guest opens: the public one (a guest is not on the home network). */
function guestUrl(session: Session, path: string): string {
  const servers = loadState().servers;
  if (servers && servers.publicUrl) return servers.publicUrl.replace(/\/+$/, '') + path;
  return session.streamUrl(path, undefined);
}

/**
 * "Invite to watch" over the player: the people who can be invited (each an Invite button, then "Invited ✓"), and a guest link
 * shown as a QR code for a phone to scan. Back closes it (the party screen handles that key).
 */
export function Invite({ session, partyId, mediaId, guestInviteAllowed, onClose }: { session: Session; partyId: string; mediaId: number; guestInviteAllowed: boolean; onClose: () => void }) {
  const people = useLoad<Invitee[]>(session, '/api/party/invitees?mediaId=' + mediaId);
  const [invited, setInvited] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState<number | 'guest' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; qr: string | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const ready = !!people.data || !!people.error;

  // The panel takes the focus when it opens (and once its list is there).
  useLayoutEffect(() => {
    const r = root.current;
    if (!r) return;
    const first = r.querySelector<HTMLElement>('[data-focusable]');
    if (first) focusElement(first, (r.closest('.screen-root') as HTMLElement | null) || r);
  }, [ready]);

  const invite = (u: Invitee) => {
    if (busy !== null || invited[u.id]) return;
    setBusy(u.id);
    setError(null);
    session.send('POST', '/api/party/' + encodeURIComponent(partyId) + '/invite', { userIds: [u.id] }).then(
      () => {
        setBusy(null);
        setInvited((s) => {
          const n = Object.assign({}, s);
          n[u.id] = true;
          return n;
        });
      },
      (e) => {
        setBusy(null);
        setError(e && e.message ? e.message : 'Something went wrong, try again');
      },
    );
  };
  const guest = () => {
    if (busy !== null) return;
    setBusy('guest');
    setError(null);
    session.send<{ url: string }>('POST', '/api/party/' + encodeURIComponent(partyId) + '/guest-link').then(
      (r) => {
        const full = guestUrl(session, r.url);
        setLink({ url: full, qr: null });
        setBusy(null);
        session.send<{ qr: string }>('POST', '/api/qr', { text: full }).then(
          (q) => setLink((l) => (l && l.url === full ? { url: full, qr: q && q.qr ? q.qr : null } : l)),
          () => {}, // no picture: the address is still shown
        );
      },
      (e) => {
        setBusy(null);
        setError(e && e.message ? e.message : 'Something went wrong, try again');
      },
    );
  };

  return (
    <div class="player-menu invite-panel" role="dialog" ref={root}>
      <div class="player-menu-col">
        <h2>Invite to watch</h2>
        {!people.data && !people.error && <p>Loading…</p>}
        {people.error && <p class="manage-error">{people.error}</p>}
        {people.data && people.data.length === 0 && <p>No one to invite.</p>}
        {people.data &&
          people.data.map((u) => (
            <button key={u.id} data-focusable data-key={'invite:' + u.id} class={'menu-option' + (invited[u.id] ? ' on' : '')} aria-disabled={invited[u.id] ? 'true' : undefined} onClick={() => invite(u)}>
              <span class="invite-name">{u.username}</span>
              <span class="invite-state">{invited[u.id] ? 'Invited ✓' : busy === u.id ? 'Inviting…' : 'Invite'}</span>
            </button>
          ))}
        {error && <p class="manage-error">{error}</p>}
      </div>
      <div class="player-menu-col">
        <h2>Guests</h2>
        {guestInviteAllowed ? (
          <>
            <button data-focusable data-key="invite:guest" class="menu-option" onClick={guest}>
              {busy === 'guest' ? 'Making the link…' : link ? 'Make a new link' : 'Guest link'}
            </button>
            {link && (
              <div class="guest-link">
                {link.qr && <img class="guest-qr" src={link.qr} alt="QR code for the guest link" />}
                <p class="note">Scan this with a phone, or open:</p>
                <p class="guest-url">{link.url}</p>
              </div>
            )}
          </>
        ) : (
          <p>Guest links aren’t available for this title.</p>
        )}
        <button data-focusable data-key="invite:close" class="menu-option invite-close" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}
