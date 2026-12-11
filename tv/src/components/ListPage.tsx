import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { focusElement } from '../focus';
import { holdingMenuFocus } from '../restore';
import type { Session } from '../session';
import { useFocusWhenReady } from '../screens/useFocus';
import type { ActionState } from '../screens/actionState';
import { useScrolled } from '../screens/useScrolled';
import { TopBar, type Section } from './TopBar';

/**
 * The page of Requests, Downloads and History: the menu bar floating over a scrolling list (like the title page, so a row that
 * comes to rest under the bar is scrolled clear of it), a heading and an optional line of help. `ready` says the list is there
 * (the first row then takes the focus, or the one that had it before). A row that disappears while it holds the focus (the
 * request just approved moves to the other list) hands the focus to the same key, or else to the row now at the same place in
 * the list (the last row if the list got shorter), on the same button of it when it has one.
 */
export function ListPage({ session, active, name, ready, title, intro, actions, children }: { session: Session; /** Keeps where the focus was across remounts of the screen (the PIN screen covers it). */ actions?: ActionState; active?: Section; /** The screen's name when it is no menu section (Releases). */ name?: string; ready: boolean; title: string; intro?: string; children: ComponentChildren }) {
  const page = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrolled = useScrolled(page, 0);
  const own = useRef<{ row: number; action: string }>({ row: 0, action: '' });
  const lastAt = { current: actions ? actions.listAt : own.current };
  /** The row now at the place of the one that had the focus (the last when the list got shorter), on the same button when it has one. */
  const standIn = (b: HTMLElement): HTMLElement | null => {
    const rows = b.querySelectorAll<HTMLElement>('[data-row]');
    const row = rows.length ? rows[Math.min(lastAt.current.row, rows.length - 1)] : null;
    const buttons = row ? (Array.prototype.slice.call(row.querySelectorAll('[data-focusable]')) as HTMLElement[]) : [];
    const act = lastAt.current.action;
    return (act && buttons.filter((x) => (x.getAttribute('data-key') || '').slice(-act.length) === act)[0]) || buttons[0] || b.querySelector<HTMLElement>('[data-focusable]');
  };
  useFocusWhenReady(body, ready, () => (body.current ? standIn(body.current) : null));

  const last = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = page.current;
    if (!el) return;
    const onFocus = (e: Event) => {
      const t = e.target as HTMLElement;
      last.current = body.current && body.current.contains(t) ? t : null; // the menu bar is never repaired
      if (last.current) {
        const rows = Array.prototype.slice.call(body.current!.querySelectorAll('[data-row]')) as HTMLElement[];
        const key = t.getAttribute('data-key') || '';
        const at = { row: Math.max(0, rows.indexOf(t.closest('[data-row]') as HTMLElement)), action: key.indexOf(':', key.indexOf(':') + 1) >= 0 ? key.slice(key.lastIndexOf(':')) : '' };
        lastAt.current.row = at.row;
        lastAt.current.action = at.action;
      }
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
    let el: HTMLElement | null = same;
    if (!el) el = standIn(b);
    if (el) focusElement(el, (b.closest('.screen-root') as HTMLElement | null) || b);
  });

  return (
    <div class="title-page list-page" data-screen={active || name} ref={page}>
      <TopBar session={session} active={active} over scrolled={scrolled} />
      <div class="browse-body list-body" ref={body}>
        <h1>{title}</h1>
        {intro && <p class="note list-intro">{intro}</p>}
        {children}
      </div>
    </div>
  );
}
