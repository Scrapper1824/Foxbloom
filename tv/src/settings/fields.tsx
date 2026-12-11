import type { ComponentChildren, Ref } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { useNav } from '../app';
import { choiceScreen } from '../components/Choice';
import { Segmented } from '../components/Segmented';
import { keyFromEvent } from '../remote';
import { editTextScreen } from './editText';

/** What a secret field shows for a key the server has (it sends "********"), and what the person types to replace it. */
export const SECRET_SET = '••••••  (set)';

/** One focusable settings row: the label and the value on one line, a muted hint under them. */
export function FieldRow({ id, label, hint, children, muted, onPress, rowRef, role, checked }: { id: string; label: string; hint?: string; /** The value, at the right. */ children?: ComponentChildren; muted?: boolean; onPress?: () => void; rowRef?: Ref<HTMLButtonElement>; role?: 'checkbox'; checked?: boolean }) {
  return (
    <button ref={rowRef} data-focusable data-key={'f:' + id} role={role} aria-checked={role ? (checked ? 'true' : 'false') : undefined} class="field-row" onClick={onPress}>
      <span class="field-row-line">
        <span class="field-row-label">{label}</span>
        <span class={'field-row-value' + (muted ? ' muted' : '')}>{children}</span>
      </span>
      {hint && <span class="field-row-hint">{hint}</span>}
    </button>
  );
}

interface Common {
  /** Names the row (its focus key is `f:<id>`). */
  id: string;
  label: string;
  hint?: string;
}

/** A line of text, typed on the on-screen keyboard (OK opens it). */
export function TextField({ id, label, hint, value, onChange, typeHint }: Common & { value: string; onChange: (v: string) => void; /** Help shown above the keyboard (default: the row's hint). */ typeHint?: string }) {
  const nav = useNav();
  return (
    <FieldRow id={id} label={label} hint={hint} muted={!value} onPress={() => nav.push(editTextScreen({ label, value, hint: typeHint !== undefined ? typeHint : hint, onSave: onChange }))}>
      {value || 'Not set'}
    </FieldRow>
  );
}

/** A key or password: never shown ("•••••• (set)" / "Not set"), replaced by typing a new one or removed. Saving empty text keeps the old one. */
export function SecretField({ id, label, hint, value, onChange }: Common & { value: string; onChange: (v: string) => void }) {
  const nav = useNav();
  const note = (hint ? hint + ' ' : '') + (value ? 'Type a new one to replace it.' : '');
  const type = () =>
    nav.push(
      editTextScreen({
        label,
        value: '',
        secret: true,
        hint: note.replace(/\s+$/, '') || undefined,
        onSave: (v) => {
          if (v) onChange(v);
        },
      }),
    );
  return (
    <FieldRow
      id={id}
      label={label}
      hint={hint}
      muted={!value}
      onPress={() =>
        // One that is set can be replaced or taken away (the server accepts an empty one); one that is not just asks for it.
        value
          ? nav.push(
              choiceScreen({
                title: label,
                message: 'It is set. Its value is never shown.',
                choices: [
                  { label: 'Type a new one', onPick: type },
                  { label: 'Remove it', danger: true, onPick: () => onChange('') },
                  { label: 'Keep it', onPick: () => {} },
                ],
                focus: 2,
              }),
            )
          : type()
      }
    >
      {value ? SECRET_SET : 'Not set'}
    </FieldRow>
  );
}

const round = (n: number) => Math.round(n * 100) / 100;

/** A number changed with Left and Right while the row has the focus (‹ 5 ›), by `step`, between `min` and `max`. */
export function NumberField({ id, label, hint, value, onChange, min, max, step }: Common & { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number }) {
  const row = useRef<HTMLButtonElement>(null);
  const live = useRef({ value, onChange, min, max, step });
  live.current = { value, onChange, min, max, step };
  useEffect(() => {
    // Capture phase, before App's own listener would move the focus sideways.
    const on = (e: KeyboardEvent) => {
      const b = row.current;
      if (!b || !b.classList.contains('focused')) return;
      const k = keyFromEvent(e);
      if (!k || (k.key !== 'left' && k.key !== 'right')) return;
      e.preventDefault();
      e.stopPropagation();
      const c = live.current;
      let v = round(c.value + (k.key === 'right' ? 1 : -1) * (c.step || 1));
      if (c.min !== undefined && v < c.min) v = c.min;
      if (c.max !== undefined && v > c.max) v = c.max;
      if (v !== c.value) c.onChange(v);
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);
  return (
    <FieldRow id={id} label={label} hint={hint} rowRef={row}>
      <span class="number-arrow">‹</span>
      <span class="number-value">{value}</span>
      <span class="number-arrow">›</span>
    </FieldRow>
  );
}

/** One of a few choices: OK opens the list with the current one focused. */
export function SelectField<T extends string>({ id, label, hint, value, options, onChange }: Common & { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const nav = useNav();
  const at = Math.max(0, options.map((o) => o[0]).indexOf(value));
  const shown = options.filter((o) => o[0] === value)[0];
  return (
    <FieldRow
      id={id}
      label={label}
      hint={hint}
      onPress={() =>
        nav.push(
          choiceScreen({
            title: label,
            choices: options.map((o) => ({ label: o[1], onPick: () => onChange(o[0]) })),
            focus: at,
          }),
        )
      }
    >
      {shown ? shown[1] : value}
    </FieldRow>
  );
}

/** On or off: OK flips it. */
export function ToggleField({ id, label, hint, value, onChange }: Common & { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <FieldRow id={id} label={label} hint={hint} role="checkbox" checked={value} onPress={() => onChange(!value)}>
      <span class={'chip' + (value ? ' on' : '')}>
        <span class="chip-box" />
        {value ? 'On' : 'Off'}
      </span>
    </FieldRow>
  );
}

/** A few buttons of which one is current (Sub / Dub). */
export function SegmentField<T extends string>({ id, label, hint, value, options, onChange }: Common & { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div class="field-seg">
      <span class="field-row-label">{label}</span>
      <Segmented id={'f:' + id} options={options} value={value} onPick={onChange} />
      {hint && <span class="field-row-hint">{hint}</span>}
    </div>
  );
}
