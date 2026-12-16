import { useLayoutEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';
import { focusElement, focusFirst } from '../focus';
import { holdingMenuFocus, markRestored, peekPendingFocus, takePendingFocus } from '../restore';

/** Puts the focus ring on the first focusable inside `ref` whenever `dep` changes (App only does so when the screen changes). */
export function useFocusFirst(ref: RefObject<HTMLElement>, dep: unknown) {
  useLayoutEffect(() => {
    if (ref.current && !holdingMenuFocus()) focusFirst(ref.current);
  }, [dep]);
}

/**
 * For screens whose content arrives later: once `ready` is true, focuses the tile that had the focus before the screen was
 * covered (when Back brought us here; `fallback` finds a stand-in when that tile is gone), otherwise the first focusable inside `ref`.
 */
export function useFocusWhenReady(ref: RefObject<HTMLElement>, ready: boolean, fallback?: () => HTMLElement | null, prefer?: string) {
  // The key Back brought with it when this screen mounted. A control that shows at once (a search box) is focused by App
  // straight away; the content arriving later must then leave the focus there.
  const mountKey = useRef<string | null | undefined>(undefined);
  if (mountKey.current === undefined) mountKey.current = peekPendingFocus();
  useLayoutEffect(() => {
    if (!ready || !ref.current || holdingMenuFocus()) return;
    const root = (ref.current.closest('.screen-root') as HTMLElement | null) || ref.current;
    const key = takePendingFocus();
    if (!key && mountKey.current) {
      const now = root.querySelector('.focused');
      if (now && now.getAttribute('data-key') === mountKey.current) return;
    }
    const saved = key ? ref.current.querySelector<HTMLElement>('[data-key="' + key + '"]') : null;
    const el = (saved && !saved.closest('.invite-popup') ? saved : null) || (key && fallback ? fallback() : null) || (prefer ? ref.current.querySelector<HTMLElement>(prefer) : null) || ref.current.querySelector<HTMLElement>('[data-focusable]');
    if (el) {
      focusElement(el, root);
      if (key) markRestored();
    }
  }, [ready]);
}
