import type { SettingsFormApi } from './useSettingsForm';

/** At the bottom of the page, only while the form has unsaved changes: Save and Discard (and the server's message if a save was refused). */
export function SaveBar({ form }: { form: SettingsFormApi }) {
  if (!form.dirty) return null;
  return (
    <div class="save-bar glass">
      <span class="save-bar-text">
        <span class="save-bar-title">Unsaved changes</span>
        {form.error && <span class="save-bar-error">{form.error}</span>}
      </span>
      <button data-focusable data-key="savebar:save" aria-disabled={form.saving ? 'true' : undefined} class={'btn primary' + (form.saving ? ' disabled' : '')} onClick={() => !form.saving && form.save()}>
        {form.saving ? 'Saving…' : 'Save'}
      </button>
      <button data-focusable data-key="savebar:discard" aria-disabled={form.saving ? 'true' : undefined} class={'btn' + (form.saving ? ' disabled' : '')} onClick={() => !form.saving && form.discard()}>
        Discard
      </button>
    </div>
  );
}
