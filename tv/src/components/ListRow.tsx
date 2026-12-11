export type BadgeTone = 'ok' | 'warn' | 'danger' | 'muted' | 'info';

export interface RowAction {
  key: string;
  label: string;
  danger?: boolean;
  onPick: () => void;
  disabled?: boolean;
}

/** A list row in the section look: title, a muted line under it, an optional status badge, and its actions as buttons on the right. */
export function ListRow({ id, focusKey, title, sub, badge, actions }: { id: string | number; focusKey: string; title: string; sub?: string; badge?: { text: string; tone: BadgeTone }; actions: RowAction[] }) {
  const body = (
    <>
      <span class="list-row-main">
        <span class="list-row-title">{title}</span>
        {sub && <span class="list-row-sub">{sub}</span>}
      </span>
      {badge && <span class={'badge ' + badge.tone}>{badge.text}</span>}
    </>
  );
  if (!actions.length) {
    // Nothing to press, but the row can hold the focus, so a long list can be scrolled with the arrows.
    return (
      <button data-focusable data-key={focusKey} data-row={id} class="list-row list-row-body">
        {body}
      </button>
    );
  }
  return (
    <div data-row={id} class="list-row">
      {body}
      <span class="list-row-actions">
        {actions.map((a) => (
          <button
            key={a.key}
            data-focusable
            data-key={focusKey + ':' + a.key}
            aria-disabled={a.disabled ? 'true' : undefined}
            class={'btn' + (a.danger ? ' danger' : '') + (a.disabled ? ' disabled' : '')}
            onClick={() => {
              if (!a.disabled) a.onPick();
            }}
          >
            {a.label}
          </button>
        ))}
      </span>
    </div>
  );
}
