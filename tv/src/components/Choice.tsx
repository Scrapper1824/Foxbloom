import { useEffect, useRef } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { focusElement } from '../focus';

export interface ChoiceOptions {
  title: string;
  message?: string;
  choices: { label: string; danger?: boolean; onPick: () => void }[];
  /** Which choice starts focused (default the first). */
  focus?: number;
  /** A small line under the buttons. */
  hint?: string;
}

/** A small dialog: a title, an optional message and one full-width button per choice. Picking closes it, then runs the choice; Back closes it.
 *
 * Timing contract: the dialog is popped first and `onPick` is called one macrotask later (so it may push a screen with the right
 * focus saved). Callers must not touch state of the dialog from `onPick`, and tests need `settle()` after a pick. */
export const choiceScreen = (opts: ChoiceOptions): Screen => ({ name: 'choice', render: () => <Choice {...opts} /> });

function Choice({ title, message, choices, focus, hint }: ChoiceOptions) {
  const nav = useNav();
  const root = useRef<HTMLDivElement>(null);
  // Effects run after App has put the focus on the first button, so this one wins.
  useEffect(() => {
    const r = root.current;
    if (!r) return;
    const el = r.querySelector<HTMLElement>('[data-key="choice:' + (focus || 0) + '"]');
    if (el) focusElement(el, (r.closest('.screen-root') as HTMLElement | null) || r);
  }, []);
  return (
    <div class="dialog" ref={root}>
      <div class="glass choice-panel">
        <h2>{title}</h2>
        {message && <p class="choice-message">{message}</p>}
        {choices.map((c, i) => (
          <button
            key={i}
            data-focusable
            data-key={'choice:' + i}
            class={'btn choice-btn' + (c.danger ? ' danger' : '')}
            onClick={() => {
              nav.pop();
              // After the screen underneath has been put back, so a choice that opens another screen saves the right focus.
              setTimeout(c.onPick, 0);
            }}
          >
            {c.label}
          </button>
        ))}
        {hint && <p class="choice-hint">{hint}</p>}
      </div>
    </div>
  );
}
