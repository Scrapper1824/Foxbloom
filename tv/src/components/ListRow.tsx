import type { ComponentChildren } from 'preact';

export type BadgeTone = 'ok' | 'warn' | 'danger' | 'muted' | 'info';

export interface RowAction {
  key: string;
  label: string;
  danger?: boolean;
  onPick: () => void;
  disabled?: boolean;
}

export interface ListRowProps {
  id: string | number;
  focusKey: string;
  title: string;
  sub?: string;
  badge?: { text: string; tone: BadgeTone };
  /** Small muted text after the badge ("by bob"). */
  badgeNote?: string;
  /** A poster at the left: its address, or null for the first letter of the title; omitted for no poster. */
  image?: string | null;
  /** More lines under the sub line (Downloads: the progress bar). */
  extra?: ComponentChildren;
  /** Let the sub line run over two lines instead of one (History messages). */
  wrapSub?: boolean;
  /** Let the title run over two lines (release names). */
  wrapTitle?: boolean;
  /** Red lines under the sub line (a failed action's message), one line each. */
  error?: string | string[];
  /** OK on the row's body. A row with action buttons gets a focusable body only when this is given. */
  onOpen?: () => void;
  actions: RowAction[];
}

const errorLines = (e: string | string[] | undefined): string[] => (!e ? [] : typeof e === 'string' ? [e] : e.filter(Boolean));

/** A list row in the section look: title, a muted line under it, an optional status badge, and its actions as buttons on the right. */
export function ListRow({ id, focusKey, title, sub, badge, badgeNote, image, extra, wrapSub, wrapTitle, error, onOpen, actions }: ListRowProps) {
  const body = (
    <>
      {image !== undefined && <span class="list-row-poster">{image ? <img src={image} alt="" /> : <span>{title.slice(0, 1)}</span>}</span>}
      <span class="list-row-main">
        <span class={'list-row-title' + (wrapTitle ? ' wrap' : '')}>{title}</span>
        {sub && <span class={'list-row-sub' + (wrapSub ? ' wrap' : '')}>{sub}</span>}
        {extra}
        {errorLines(error).map((line, i) => (
          <span key={i} class="list-row-error">
            {line}
          </span>
        ))}
      </span>
      {badge && <span class={'badge ' + badge.tone}>{badge.text}</span>}
      {badgeNote && <span class="list-row-note">{badgeNote}</span>}
    </>
  );
  if (!actions.length) {
    // Nothing to press, but the row can hold the focus, so a long list can be scrolled with the arrows.
    return (
      <button data-focusable data-key={focusKey} data-row={id} class="list-row list-row-body" onClick={onOpen}>
        {body}
      </button>
    );
  }
  return (
    <div data-row={id} class="list-row">
      {onOpen ? (
        <button data-focusable data-key={focusKey} class="list-row-open" onClick={onOpen}>
          {body}
        </button>
      ) : (
        <span class="list-row-open">{body}</span>
      )}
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
