/** A row of buttons where exactly one is current (Movies / Shows, the library filters). */
export function Segmented<T extends string>({ id, options, value, onPick }: { id: string; options: [T, string][]; value: T; onPick: (v: T) => void }) {
  return (
    <div class="segmented">
      {options.map(([v, label]) => (
        <button key={v} data-focusable data-key={id + ':' + v} class={'seg-btn' + (v === value ? ' on' : '')} onClick={() => onPick(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}
