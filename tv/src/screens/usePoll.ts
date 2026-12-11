import { useEffect, useRef, useState } from 'preact/hooks';
import { useNav } from '../app';
import { SignedOutError } from '../api';
import { markSignedOut } from '../profiles';
import type { Session } from '../session';
import { loadErrorText } from './useLoad';
import { profilesScreen } from './Profiles';

export interface Polled<T> {
  data: T | null;
  error: string | null;
  retry: () => void;
  /** Fetches again now, keeping what is shown until the answer arrives. The promise is done once that fetch has ended (answered or failed). */
  reload: () => Promise<void>;
}

/**
 * Like useLoad, then fetches again `intervalMs(data)` ms after each answer while the screen is up (0 or less: not again until
 * `reload`). A refresh that fails keeps
 * the last data (and keeps polling); a first load that fails shows the error and stops until retry. `path === null` fetches nothing.
 */
export function usePoll<T>(session: Session, path: string | null, intervalMs: (data: T | null) => number): Polled<T> {
  const nav = useNav();
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const [tries, setTries] = useState(0);
  const [reloads, setReloads] = useState(0);
  const interval = useRef(intervalMs);
  interval.current = intervalMs;
  const last = useRef<T | null>(null);
  const loadedKey = useRef('');
  const waiting = useRef<Array<() => void>>([]);
  const release = () => {
    const w = waiting.current;
    waiting.current = [];
    w.forEach((f) => f());
  };

  // Whoever waits for a reload is let go when the screen goes (it will never be answered).
  useEffect(() => release, []);

  useEffect(() => {
    if (!path) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // A new path or a retry starts from nothing; a reload keeps showing what it has.
    const key = path + '|' + tries;
    if (loadedKey.current !== key) {
      loadedKey.current = key;
      last.current = null;
      setState({ data: null, error: null });
    }
    const next = () => {
      if (!live) return;
      const ms = interval.current(last.current);
      if (ms > 0) timer = setTimeout(fetchOnce, ms);
    };
    const fetchOnce = () => {
      session.get<T>(path).then(
        (d) => {
          if (!live) return;
          last.current = d;
          setState({ data: d, error: null });
          next();
          release();
        },
        (e) => {
          if (!live) return;
          if (e instanceof SignedOutError) {
            markSignedOut(session.profile.userId);
            nav.reset([profilesScreen(session.fetchFn)]);
          } else if (last.current !== null) next();
          else setState({ data: null, error: loadErrorText(e) });
          release();
        },
      );
    };
    fetchOnce();
    return () => {
      live = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [path, tries, reloads]);

  return { data: state.data, error: state.error, retry: () => setTries(tries + 1), reload: () => new Promise<void>((resolve) => { waiting.current.push(resolve); setReloads(reloads + 1); }) };
}
