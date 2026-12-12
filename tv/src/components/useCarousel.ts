import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { focusFirst } from '../focus';
import { keyFromEvent } from '../remote';

/** How long each featured title stays in the banner (the website's ROTATE_MS). */
export const ROTATE_MS = 9000;

/**
 * A banner that goes through `count` titles like the website's: the next one every 9 s (any key press starts the 9 s
 * again, so it doesn't change under someone using the remote), Right on the banner's last button shows the next title
 * and Left on its first the previous one (the TV's stand-in for the website's arrows). `banner` is the banner's box.
 */
export function useCarousel(count: number, banner: RefObject<HTMLElement>, list: unknown = null): { index: number; go: (i: number) => void } {
  const [raw, setIndex] = useState(0);
  // A different list of titles (Discover's Movies / Shows / Anime tabs) starts again at its first.
  const seenList = useRef(list);
  if (seenList.current !== list) {
    seenList.current = list;
    if (raw !== 0) setIndex(0);
  }
  const index = count ? raw % count : 0;
  const state = useRef({ index: index, count: count, hadFocus: false });
  state.current.index = index;
  state.current.count = count;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const go = (i: number) => {
    const n = state.current.count;
    if (n < 2) return;
    const b = banner.current;
    state.current.hadFocus = !!b && !!b.querySelector('.focused');
    setIndex(((i % n) + n) % n);
  };
  const goRef = useRef(go);
  goRef.current = go;

  const arm = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (state.current.count < 2) return;
    timer.current = setTimeout(() => goRef.current(state.current.index + 1), ROTATE_MS);
  };
  // A new title (or a new list) starts its own 9 s.
  useEffect(() => {
    arm();
  }, [index, count]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keyFromEvent(e);
      if (!k) return;
      arm();
      const b = banner.current;
      if (!b || state.current.count < 2 || (k.key !== 'left' && k.key !== 'right')) return;
      const f = b.querySelector<HTMLElement>('.focused');
      if (!f) return;
      const buttons = b.querySelectorAll<HTMLElement>('[data-focusable]');
      const edge = k.key === 'left' ? buttons[0] : buttons[buttons.length - 1];
      if (f !== edge) return;
      e.preventDefault();
      e.stopPropagation(); // App would move the focus out of the banner
      goRef.current(state.current.index + (k.key === 'left' ? -1 : 1));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // The focused button went with the old title (one title has Play, the next doesn't): the banner's first button takes it.
  useLayoutEffect(() => {
    const b = banner.current;
    if (!state.current.hadFocus || !b) return;
    state.current.hadFocus = false;
    const screen = (b.closest('.screen-root') as HTMLElement | null) || b;
    if (!screen.querySelector('.focused')) focusFirst(b);
  }, [index]);

  return { index: index, go: go };
}
