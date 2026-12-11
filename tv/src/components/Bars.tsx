import { formatBytes } from '../time';
import type { DriveUsage } from '../types';

/** The chart colours: blue, green and purple read apart on the dark screen and none is the orange that means focus. */
export const SERIES = ['#3987e5', '#199e70', '#9085e9', '#d55181', '#6fc3d6', '#b8c34a', '#e66767', '#8a93a6'];
export const OTHER = '#6b7283';

export interface Swatch {
  label: string;
  color: string;
}

/** What each colour stands for, as text beside a colour square (colour is never the only clue). */
export function Legend({ items }: { items: Swatch[] }) {
  return (
    <div class="chart-legend">
      {items.map((i) => (
        <span key={i.label} class="chart-legend-item">
          <i style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** The labels under a chart: the first day, the middle one and the last. */
export function DayAxis({ days }: { days: string[] }) {
  if (!days.length) return null;
  const short = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return (
    <div class="chart-axis">
      <span>{short(days[0])}</span>
      <span>{days.length > 2 ? short(days[Math.floor((days.length - 1) / 2)]) : ''}</span>
      <span>{days.length > 1 ? short(days[days.length - 1]) : ''}</span>
    </div>
  );
}

export interface LineSeries extends Swatch {
  key: string;
  values: number[];
}

const W = 1000;
const H = 200;

/** A line per series over the days, all on one scale, with the top of the scale written at the corner. No hover: a TV has no pointer. */
export function LineChart({ days, series, format }: { days: string[]; series: LineSeries[]; format: (v: number) => string }) {
  const max = Math.max(0, ...series.map((s) => Math.max(0, ...s.values)));
  const x = (i: number) => (days.length <= 1 ? W / 2 : (i / (days.length - 1)) * W);
  const y = (v: number) => H - 4 - (max > 0 ? (v / max) * (H - 8) : 0);
  return (
    <div class="chart">
      <span class="chart-top">{format(max)}</span>
      <svg class="chart-lines" viewBox={'0 0 ' + W + ' ' + H} preserveAspectRatio="none">
        <line x1="0" x2={W} y1={H - 1} y2={H - 1} stroke="#2a2a30" stroke-width="2" />
        {series.map((s) => (
          <polyline key={s.key} data-series={s.key} fill="none" stroke={s.color} stroke-width="4" stroke-linejoin="round" vector-effect="non-scaling-stroke" points={s.values.map((v, i) => x(i) + ',' + y(v)).join(' ')} />
        ))}
      </svg>
      <DayAxis days={days} />
    </div>
  );
}

export interface StackSegment extends Swatch {
  key: string;
}

/** One bar per day, stacked by person, every height a share of the tallest day. */
export function DayBars({ days, segments, value, format }: { days: string[]; segments: StackSegment[]; value: (day: number, seg: string) => number; format: (v: number) => string }) {
  const totals = days.map((_, i) => segments.reduce((s, g) => s + value(i, g.key), 0));
  const max = Math.max(0, ...totals);
  return (
    <div class="chart">
      <span class="chart-top">{format(max)}</span>
      <div class="day-bars">
        {days.map((d, i) => (
          <div key={d} class={'day-col' + (days.length > 200 ? ' tight' : '')} data-day={d}>
            {segments.map((g) => {
              const v = value(i, g.key);
              return v > 0 && max > 0 ? <span key={g.key} class="day-seg" data-seg={g.key} style={{ height: (v / max) * 100 + '%', background: g.color }} /> : null;
            })}
          </div>
        ))}
      </div>
      <DayAxis days={days} />
    </div>
  );
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.max(0, Math.min(100, (part / whole) * 100)) : 0);

/** One bar per library drive: media, everything else, and what is free. */
export function StorageBars({ drives }: { drives: DriveUsage[] }) {
  return (
    <div class="storage-drives">
      {drives.map((d) => {
        const used = Math.max(0, d.totalBytes - d.freeBytes);
        const other = Math.max(0, used - d.mediaBytes);
        const low = d.totalBytes > 0 && d.freeBytes / d.totalBytes < 0.1;
        return (
          <div key={d.label} class={'storage-drive' + (low ? ' low' : '')}>
            <div class="storage-head">
              <span class="storage-name">{d.label}</span>
              <span class="storage-free">{formatBytes(d.freeBytes) + ' free of ' + formatBytes(d.totalBytes)}</span>
            </div>
            <div class="storage-bar">
              <span class="storage-media" style={{ width: pct(d.mediaBytes, d.totalBytes) + '%' }} />
              <span class="storage-other" style={{ width: pct(other, d.totalBytes) + '%' }} />
            </div>
            <div class="storage-legend">{'Media ' + formatBytes(d.mediaBytes) + ' · Other ' + formatBytes(other)}</div>
          </div>
        );
      })}
    </div>
  );
}
