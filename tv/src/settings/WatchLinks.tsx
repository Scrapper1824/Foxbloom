import { useEffect, useRef, useState } from 'preact/hooks';
import { useNav } from '../app';
import { SignedOutError } from '../api';
import { ListRow } from '../components/ListRow';
import type { WatchLinks as Links } from '../discover/data';
import { markSignedOut } from '../profiles';
import { profilesScreen } from '../screens/Profiles';
import { LoadError, loadErrorText } from '../screens/useLoad';
import type { Session } from '../session';

interface Pin {
  userCode: string;
  verificationUrl: string;
  /** Simkl with the code already filled in. */
  verificationUrlComplete: string | null;
  interval: number;
}

/**
 * Your own Simkl / AniList accounts (everyone, admin or not). Simkl is linked here: the code, the address and a QR code to scan
 * with a phone, and the TV waits until it is approved. AniList needs a long token pasted, which a remote cannot type: link it on the website.
 */
export function WatchLinks({ session }: { session: Session }) {
  const nav = useNav();
  const [links, setLinks] = useState<Links | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [pin, setPin] = useState<Pin | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState('');

  const fail = (e: any) => {
    if (e instanceof SignedOutError) {
      markSignedOut(session.profile.userId);
      nav.reset([profilesScreen(session.fetchFn)]);
      return true;
    }
    return false;
  };
  const load = () =>
    session.get<Links>('/api/watchlist/links').then(
      (l) => {
        setLinks(l);
        setError(null);
      },
      (e) => {
        if (!fail(e)) setError(loadErrorText(e));
      },
    );
  useEffect(() => {
    let live = true;
    session.get<Links>('/api/watchlist/links').then(
      (l) => live && (setLinks(l), setError(null)),
      (e) => live && !fail(e) && setError(loadErrorText(e)),
    );
    return () => {
      live = false;
    };
  }, [tries]);

  // While the code shows, ask every few seconds whether it was approved.
  const reload = useRef(load);
  reload.current = load;
  useEffect(() => {
    if (!pin) return;
    let live = true;
    const timer = setInterval(() => {
      session.send<{ status: 'waiting' | 'connected' | 'expired' }>('POST', '/api/watchlist/simkl/poll').then(
        (r) => {
          if (!live) return;
          if (r.status === 'connected') {
            setPin(null);
            reload.current();
          } else if (r.status === 'expired') {
            setPin(null);
            setNote('The code expired. Try again.');
          }
        },
        (e) => {
          if (!live || fail(e)) return;
          setPin(null);
          setNote(e && e.message ? e.message : 'Something went wrong, try again');
        },
      );
    }, Math.max(1, pin.interval) * 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [pin]);

  const start = () => {
    setBusy('start');
    setNote(null);
    session.send<Pin>('POST', '/api/watchlist/simkl/start').then(
      (p) => {
        setBusy('');
        setPin(p);
        setQr(null);
        session.send<{ qr: string }>('POST', '/api/qr', { text: p.verificationUrlComplete || p.verificationUrl }).then(
          (r) => setQr(r && r.qr ? r.qr : null),
          () => {}, // no picture: the address and code are still there
        );
      },
      (e) => {
        setBusy('');
        if (!fail(e)) setNote(e && e.message ? e.message : 'Something went wrong, try again');
      },
    );
  };
  const unlink = (service: string) => {
    setBusy(service);
    setNote(null);
    session.send('DELETE', '/api/watchlist/links/' + service).then(
      () => {
        setBusy('');
        load();
      },
      (e) => {
        setBusy('');
        if (!fail(e)) setNote(e && e.message ? e.message : 'Something went wrong, try again');
      },
    );
  };

  if (error) return <LoadError message={error} onRetry={() => setTries(tries + 1)} />;
  if (!links) return <p class="loading">Loading…</p>;
  const state = (s: { configured: boolean; connected: boolean; account: string | null }, name: string, what: string) =>
    s.connected ? what + ' · ✓ Connected' + (s.account ? ' as ' + s.account : '') : s.configured ? what : what + ' · Not set up yet: an admin needs to add Foxbloom’s ' + name + ' app ID in Settings.';
  const s = links.simkl;
  const a = links.anilist;
  return (
    <div class="watch-links">
      <h3 class="list-heading">Your watchlist accounts</h3>
      <p class="note">Connect your own Simkl or AniList account to see and edit your lists in Foxbloom. Only you can see your lists.</p>
      <ListRow
        id="simkl"
        focusKey="link:simkl"
        title="Simkl"
        sub={state(s, 'Simkl', 'Movies, shows and anime')}
        wrapSub
        actions={
          s.connected
            ? [{ key: 'unlink', label: busy === 'simkl' ? 'Unlinking…' : 'Unlink', disabled: busy === 'simkl', onPick: () => unlink('simkl') }]
            : s.configured && !pin
              ? [{ key: 'link', label: busy === 'start' ? 'Starting…' : 'Link Simkl', disabled: busy === 'start', onPick: start }]
              : []
        }
      />
      {pin && !s.connected && (
        <div class="link-code glass">
          <div class="link-code-text">
            <p class="note">On your phone, scan the code or go to {pin.verificationUrl.replace(/^https?:\/\//, '')} and enter:</p>
            <p class="pin-code">{pin.userCode}</p>
            <p class="note">Waiting for you to approve on Simkl… this finishes by itself.</p>
            <button data-focusable data-key="link:simkl:cancel" class="btn small" onClick={() => setPin(null)}>
              Cancel
            </button>
          </div>
          {qr && <img class="link-qr" src={qr} alt="QR code for the Simkl link" />}
        </div>
      )}
      <ListRow
        id="anilist"
        focusKey="link:anilist"
        title="AniList"
        sub={a.connected ? state(a, 'AniList', 'Anime') : a.configured ? 'Anime · Link AniList on the website' : state(a, 'AniList', 'Anime')}
        wrapSub
        actions={a.connected ? [{ key: 'unlink', label: busy === 'anilist' ? 'Unlinking…' : 'Unlink', disabled: busy === 'anilist', onPick: () => unlink('anilist') }] : []}
      />
      {note && <p class="manage-error">{note}</p>}
    </div>
  );
}
