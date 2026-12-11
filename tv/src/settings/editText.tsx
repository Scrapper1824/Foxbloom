import { useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { Field, Keyboard } from '../keyboard';

export interface EditTextOptions {
  label: string;
  value: string;
  /** Shown as dots. */
  secret?: boolean;
  hint?: string;
  /** Called with the new text when Save is pressed; the screen closes right after. Back or Cancel just closes it. */
  onSave: (v: string) => void;
}

/** Types short or long text with the on-screen keyboard: the label, the hint, the text so far, Save (on the keyboard) and Cancel. */
export const editTextScreen = (opts: EditTextOptions): Screen => ({ name: 'edit-text', render: () => <EditText {...opts} /> });

const MAX_LENGTH = 400;
/** A backslash too: Windows folder paths. */
const KEYS = [':', '/', '\\', '@'];

function EditText({ label, value, secret, hint, onSave }: EditTextOptions) {
  const nav = useNav();
  const [text, setText] = useState(value);
  const save = () => {
    onSave(text);
    nav.pop();
  };
  return (
    <div class="edit-text">
      <h1>{label}</h1>
      {hint && <p class="note edit-hint">{hint}</p>}
      <Field label={label} value={text} onValue={(v) => setText(v.slice(0, MAX_LENGTH))} active onActivate={() => {}} secret={secret} />
      <Keyboard extra={KEYS} onType={(c) => setText((v) => (v + c).slice(0, MAX_LENGTH))} onBackspace={() => setText((v) => v.slice(0, -1))} onDone={save} doneLabel="Save" />
      <div class="edit-actions">
        <button data-focusable data-key="edit:cancel" class="btn" onClick={() => nav.pop()}>
          Cancel
        </button>
      </div>
    </div>
  );
}
