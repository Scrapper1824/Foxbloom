/** A button that is on or off: a check box that says which, then the label. Neutral colours; orange is only the focus ring. */
export function ToggleChip({ dataKey, on, onToggle, children }: { dataKey: string; on: boolean; onToggle: () => void; children?: any }) {
  return (
    <button data-focusable data-key={dataKey} role="checkbox" aria-checked={on ? 'true' : 'false'} class={'chip' + (on ? ' on' : '')} onClick={onToggle}>
      <span class="chip-box" />
      {children}
    </button>
  );
}
