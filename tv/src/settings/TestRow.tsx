import type { Session } from '../session';
import type { SettingsStore } from './useSettingsForm';

/** A Test button with its answer beside it ("✓ Connected" in green, "✕ why" in red). Tests the settings as they are on screen; changes nothing, so no PIN. */
export function TestRow({ session, store, service }: { session: Session; store: SettingsStore; service: string }) {
  const r = store.results[service];
  const busy = !!r && r.loading;
  return (
    <div class="test-row">
      <button data-focusable data-key={'test:' + service} aria-disabled={busy ? 'true' : undefined} class={'btn small' + (busy ? ' disabled' : '')} onClick={() => !busy && store.runTest(session, service)}>
        {busy ? 'Testing…' : 'Test'}
      </button>
      {r && !r.loading && <span class={'test-result ' + (r.ok ? 'ok' : 'bad')}>{(r.ok ? '✓ ' : '✕ ') + r.message}</span>}
    </div>
  );
}
