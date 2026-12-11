import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { focusElement } from '../focus';
import { holdingMenuFocus } from '../restore';
import type { Session } from '../session';
import { useFocusWhenReady } from '../screens/useFocus';
import { useScrolled } from '../screens/useScrolled';
import { TopBar, type Section } from './TopBar';

/**
 * The page of Requests, Downloads and History: the menu bar floating over a scrolling list (like the title page, so a row that
 * comes to rest under the bar is scrolled clear of it), a heading and an optional line of help. `ready` says the list is there
 * (the first row then takes the focus, or the one that had it before). A row that disappears while it holds the focus (the
 * request just approved moves to the other list) hands the focus to the same key, or else to the first row.
 */
export function ListPage({ session, active, ready, title, intro, children }: { session: Session; active: Section; ready: boolean; title: string; intro?: string; children: ComponentChildren }) {
  const page = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrolled = useScrolled(page, 0);
  useFocusWhenReady(body, ready);

  const last = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = page.current;
    if (!el) return;
    const onFocus = (e: Event) => {
      last.current = body.current && body.current.contains(e.target as Node) ? (e.target as HTMLElement) : null; // the menu bar is never repaired
      // The first row is reached again: show the heading above it.
      const first = body.current && body.current.querySelector('[data-focusable]');
      if (first === e.target && el.scrollTop) el.scrollTop = 0;
    };
    el.addEventListener('foxfocus', onFocus);
    return () => el.removeEventListener('foxfocus', onFocus);
  }, []);
  useLayoutEffect(() => {
    const b = body.current;
    const gone = last.current;
    if (!b || !gone || b.contains(gone) || !ready || holdingMenuFocus()) return;
    const key = gone.getAttribute('data-key');
    const same = key ? b.querySelector<HTMLElement>('[data-key="' + key + '"]') : null;
    const el = same || b.querySelector<HTMLElement>('[data-focusable]');
    if (el) focusElement(el, (b.closest('.screen-root') as HTMLElement | null) || b);
  });

  return (
    <div class="title-page list-page" data-screen={active} ref={page}>
      <TopBar session={session} active={active} over scrolled={scrolled} />
      <div class="browse-body list-body" ref={body}>
        <h1>{title}</h1>
        {intro && <p class="note list-intro">{intro}</p>}
        {children}
      </div>
    </div>
  );
}
