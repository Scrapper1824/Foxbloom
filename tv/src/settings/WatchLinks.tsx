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
  // Whether the page is still up, and which start-up of the code is current (an older one's replies are ignored).
  const mounted = useRef(true);
  const attempt = useRef(0);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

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
        if (!mounted.current) return;
        setLinks(l);
        setError(null);
      },
      (e) => {
        if (mounted.current && !fail(e)) setError(loadErrorText(e));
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

  // While the code shows, ask whether it was approved: a tick each second, a request every `interval` seconds (the server may
  // slow it down), never two at once, and a few failed asks in a row (not one) end the wait.
  const reload = useRef(load);
  reload.current = load;
  useEffect(() => {
    if (!pin) return;
    let live = true;
    let pending = false;
    let wait = Math.max(1, pin.interval);
    let ticks = 0;
    let failed = 0;
    const timer = setInterval(() => {
      ticks++;
      if (pending || ticks < wait) return;
      ticks = 0;
      pending = true;
      session.send<{ status: 'waiting' | 'connected' | 'expired'; interval?: number }>('POST', '/api/watchlist/simkl/poll').then(
        (r) => {
          pending = false;
          if (!live) return;
          failed = 0;
          if (r.status === 'connected') {
            setPin(null);
            reload.current();
          } else if (r.status === 'expired') {
            setPin(null);
            setNote('The code expired. Try again.');
          } else if (r.interval && r.interval > wait) {
            wait = r.interval;
          }
        },
        (e) => {
          pending = false;
          if (!live || fail(e)) return;
          failed++;
          if (failed < 3) return;
          setPin(null);
          setNote(e && e.message ? e.message : 'Something went wrong, try again');
        },
      );
    }, 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [pin]);

  const start = () => {
    setBusy('start');
    setNote(null);
    const mine = ++attempt.current;
    const current = () => mounted.current && attempt.current === mine;
    session.send<Pin>('POST', '/api/watchlist/simkl/start').then(
      (p) => {
        if (!current()) return;
        setBusy('');
        setPin(p);
        setQr(null);
        session.send<{ qr: string }>('POST', '/api/qr', { text: p.verificationUrlComplete || p.verificationUrl }).then(
          (r) => current() && setQr(r && r.qr ? r.qr : null),
          () => {}, // no picture: the address and code are still there
        );
      },
      (e) => {
        if (!current()) return;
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
        if (!mounted.current) return;
        setBusy('');
        load();
      },
      (e) => {
        if (!mounted.current) return;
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
            <button data-focusable data-key="link:simkl:cancel" class="btn small" onClick={() => {
                attempt.current++;
                setPin(null);
              }}>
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
