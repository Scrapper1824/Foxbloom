import { useEffect, useRef, useState } from 'preact/hooks';
import type { Screen } from '../app';

/** Set once a trailer never loaded: this TV can't play YouTube, so Details stops offering the button. */
export const NO_TRAILERS_KEY = 'foxbloom.noTrailers';
const LOAD_TIMEOUT_MS = 15000;

export function trailerScreen(youtubeId: string): Screen {
  return { name: 'trailer', render: () => <Trailer youtubeId={youtubeId} /> };
}

/** The trailer full screen. Back closes it (it is a pushed screen). */
export function Trailer({ youtubeId }: { youtubeId: string }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    timer.current = window.setTimeout(() => {
      try {
        localStorage.setItem(NO_TRAILERS_KEY, '1');
      } catch (e) {
        /* private mode: just say so this time */
      }
      setFailed(true);
    }, LOAD_TIMEOUT_MS);
    // Cleared on unmount, and once the frame loads.
    return () => clearTimeout(timer.current);
  }, [youtubeId]);

  if (failed) {
    return (
      <div class="trailer-page" data-screen="trailer">
        <p class="trailer-fail">This TV can't play YouTube trailers.</p>
        <p class="note">Press Back to return.</p>
      </div>
    );
  }
  return (
    <div class="trailer-page" data-screen="trailer">
      <iframe
        class="trailer-frame"
        src={'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(youtubeId) + '?autoplay=1&rel=0'}
        allow="autoplay; encrypted-media"
        allowFullScreen
        onLoad={() => {
          setLoaded(true);
          clearTimeout(timer.current);
        }}
      />
      {!loaded && <p class="loading trailer-loading">Loading trailer…</p>}
    </div>
  );
}
