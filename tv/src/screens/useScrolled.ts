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

/**
 * Scrolls the banner art away with the page. The art (.banner-media) is positioned against .screen-root, outside the
 * scrolling box (so it can reach the screen edges and sit under the menu bar), so it would stay put while the rows scroll
 * over it; move it up by the box's scrollTop instead. `dep` is whatever decides which box is in `ref`.
 */
export function useBannerScroll(ref: RefObject<HTMLElement>, dep: unknown): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const move = () => {
      const media = el.querySelector('.banner-media') as HTMLElement | null;
      if (!media) return;
      const t = 'translateY(' + -el.scrollTop + 'px)';
      media.style.transform = t;
      (media.style as CSSStyleDeclaration & { webkitTransform: string }).webkitTransform = t;
    };
    el.addEventListener('scroll', move);
    if (el.scrollTop) move();
    return () => el.removeEventListener('scroll', move);
  }, [dep]);
}
