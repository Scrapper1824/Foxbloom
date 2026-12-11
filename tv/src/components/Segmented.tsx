import { useEffect, useRef } from 'preact/hooks';
import { focusElement } from '../focus';
import { keyFromEvent } from '../remote';

/**
 * A row of buttons where exactly one is current (Movies / Shows, the library filters). Coming into the row from outside
 * (Up or Down from another control; sideways keeps the nearest option) puts the focus on the current option, not just the nearest one.
 */
export function Segmented<T extends string>({ id, options, value, onPick }: { id: string; options: [T, string][]; value: T; onPick: (v: T) => void }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    let inside = false;
    let vertical = false;
    const onKey = (e: KeyboardEvent) => {
      const k = keyFromEvent(e);
      vertical = !!k && (k.key === 'up' || k.key === 'down');
      // Only focus that this very key press moves counts: a late restore or a redraw afterwards is not an Up or Down.
      setTimeout(() => (vertical = false), 0);
    };
    const onAny = (e: Event) => {
      const t = e.target as HTMLElement;
      if (!el.contains(t)) {
        inside = false;
        return;
      }
      if (inside) return;
      inside = true;
      if (!vertical) return;
      const cur = el.querySelector<HTMLElement>('.seg-btn.on');
      if (cur && cur !== t) focusElement(cur, (el.closest('.screen-root') as HTMLElement | null) || document.body);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('foxfocus', onAny);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('foxfocus', onAny);
    };
  }, []);
  return (
    <div class="segmented" ref={row}>
      {options.map(([v, label]) => (
        <button key={v} data-focusable data-key={id + ':' + v} class={'seg-btn' + (v === value ? ' on' : '')} onClick={() => onPick(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}
