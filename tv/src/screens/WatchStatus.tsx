import { useEffect, useRef, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { TopBar } from '../components/TopBar';
import type { Session } from '../session';
import type { MediaType } from '../types';
import { WATCH_STATUSES, watchStatusLabel, type WatchStatus } from '../discover/data';
import { useFocusWhenReady } from './useFocus';

interface Title {
  type: MediaType;
  id: number;
  title: string;
  year: number | null;
  poster: string | null;
}

export function watchStatusScreen(session: Session, r: Title, current: WatchStatus | null): Screen {
  return { name: 'watch-status', render: () => <WatchStatusPicker session={session} r={r} current={current} /> };
}

/** Moves a title to a watchlist status, or off the list (the website's WatchlistMenu). */
function WatchStatusPicker({ session, r, current }: { session: Session; r: Title; current: WatchStatus | null }) {
  const nav = useNav();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const mounted = useRef(true);
  const sending = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  // Ready one render after mounting: App focuses a new screen's first button (the menu bar) after the children's own
  // layout effects, so asking on the first render would be overridden.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  useFocusWhenReady(root, ready);
  useFocusWhenReady(root, warning !== null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = (call: Promise<{ warnings?: string[] } | null>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    call.then(
      (res) => {
        sending.current = false;
        if (!mounted.current) return; // left while it was sending: the change happened, this screen is gone
        setBusy(false);
        const warnings = res && res.warnings ? res.warnings : [];
        if (warnings.length) setWarning(warnings.join(' '));
        else nav.pop();
      },
      (e) => {
        sending.current = false;
        if (!mounted.current) return;
        setBusy(false);
        setError(e && e.message ? e.message : 'Something went wrong. Try again.');
      },
    );
  };

  const pick = (s: WatchStatus) => {
    if (sending.current) return;
    if (s === current) return nav.pop();
    run(session.send('PUT', '/api/watchlist/item', { type: r.type, id: r.id, status: s, title: r.title, year: r.year, poster: r.poster }));
  };
  const remove = () => {
    if (sending.current) return;
    run(session.send('DELETE', '/api/watchlist/item?type=' + r.type + '&id=' + r.id));
  };

  return (
    <div class="request-page" data-screen="watch-status">
      <TopBar session={session} />
      <div class="request-body" ref={root}>
        <div class="request-main">
          <h1>{r.title + (r.year ? ' (' + r.year + ')' : '')}</h1>
          {warning !== null ? (
            <div class="request-form">
              <p class="note">{warning}</p>
              <div class="request-actions">
                <button data-focusable data-key="wl:ok" class="btn btn-play" onClick={() => nav.pop()}>
                  OK
                </button>
              </div>
            </div>
          ) : (
            <div class="request-form">
              <p class="filter-label">{busy ? 'Saving…' : 'Watchlist'}</p>
              <div class="wl-choices">
                {WATCH_STATUSES.map((s) => (
                  <button key={s} data-focusable data-key={'wl:' + s} class={'btn' + (s === current ? ' on' : '')} onClick={() => pick(s)}>
                    <span class="chip-box" />
                    {watchStatusLabel[s]}
                  </button>
                ))}
                {current && (
                  <button data-focusable data-key="wl:remove" class="btn" onClick={remove}>
                    Remove from watchlist
                  </button>
                )}
              </div>
              {error && <p class="error request-error">{error}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
