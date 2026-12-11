import { useEffect, useState } from 'preact/hooks';
import type { RefObject } from 'preact';

/** How far a page must have scrolled before the menu bar over it gets its fill (the art alone is enough at the very top). */
const SCROLLED_PX = 8;

/**
 * True while the scrolling box in `ref` has scrolled down. `dep` is whatever decides which box is in `ref` (it is attached
 * again when that changes); the listener is removed when the box goes away.
 */
export function useScrolled(ref: RefObject<HTMLElement>, dep: unknown): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setScrolled(el.scrollTop > SCROLLED_PX);
    el.addEventListener('scroll', check);
    check();
    return () => el.removeEventListener('scroll', check);
  }, [dep]);
  return scrolled;
}
