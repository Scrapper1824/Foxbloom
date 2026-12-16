import { useLayoutEffect, useRef } from 'preact/hooks';
import { useNav } from '../app';
import { focusElement } from '../focus';
import { editTextScreen } from '../settings/editText';
import { SearchIcon } from './icons';

/** The box Clear was pressed on: it takes the focus back once it has redrawn (on Discover it moves into the banner, a new box). */
let refocus: string | null = null;

/**
 * A search field like the website's, for the remote: OK opens the on-screen keyboard (label as its heading, Search to
 * finish), and the text shows in the box. With text in it, Clear empties it and keeps the focus on the box.
 */
export function SearchBox({ id, label, placeholder, value, onChange }: { id: string; label: string; placeholder: string; value: string; onChange: (v: string) => void }) {
  const nav = useNav();
  const box = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (refocus !== id || !box.current) return;
    refocus = null;
    focusElement(box.current, (box.current.closest('.screen-root') as HTMLElement | null) || document.body);
  }, [value]);
  return (
    <div class="search-box-wrap">
      <button
        ref={box}
        data-focusable
        data-key={id}
        class={'search-box' + (value ? ' has-text' : '')}
        onClick={() => nav.push(editTextScreen({ label: label, value: value, doneLabel: 'Search', onSave: (v) => onChange(v.trim()) }))}
      >
        <SearchIcon />
        <span class="search-box-text">{value || placeholder}</span>
      </button>
      {value && (
        <button
          data-focusable
          data-key={id + ':clear'}
          class="btn search-clear"
          onClick={() => {
            refocus = id;
            onChange('');
          }}
        >
          Clear
        </button>
      )}
    </div>
  );
}
