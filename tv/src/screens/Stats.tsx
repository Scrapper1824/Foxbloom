import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { DayBars, LineChart, Legend, OTHER, SERIES, StorageBars, type StackSegment } from '../components/Bars';
import { ListPage } from '../components/ListPage';
import { ListRow } from '../components/ListRow';
import { PosterRow } from '../components/PosterRow';
import { Segmented } from '../components/Segmented';
import type { Session } from '../session';
import { formatBytes, formatHours, timeAgo } from '../time';
import { sized, type DriveUsage, type StatsReport } from '../types';
import { LoadError } from './useLoad';
import { usePoll } from './usePoll';
import { titleScreen } from './Title';

export function statsScreen(session: Session): Screen {
  return { name: 'stats', render: () => <Stats session={session} /> };
}

/** The ranges the website offers (0 = all time). */
const RANGES: [string, string][] = [['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['0', 'All time']];
const REFRESH_MS = 5 * 60000;

const TYPES: ['all' | 'movie' | 'show' | 'anime', string][] = [['all', 'All'], ['movie', 'Movies'], ['show', 'Shows'], ['anime', 'Anime']];

/** One colour per person, in id order and then guests; past eight, the rest are "Other" (the website's rule). */
function personSegments(people: StatsReport['people']): { segments: StackSegment[]; group: (key: string) => string } {
  const keys = people
    .filter((p) => p.seconds > 0)
    .map((p) => p.key)
    .sort((a, b) => (a === 'guests' ? 1 : b === 'guests' ? -1 : Number(a.slice(1)) - Number(b.slice(1))));
  const names: Record<string, string> = {};
  people.forEach((p) => (names[p.key] = p.name));
  const shown = keys.length > SERIES.length ? keys.slice(0, SERIES.length - 1) : keys;
  const segments: StackSegment[] = shown.map((k, i) => ({ key: k, label: names[k] || k, color: SERIES[i] }));
  if (keys.length > shown.length) segments.push({ key: 'other', label: 'Other', color: OTHER });
  return { segments, group: (k) => (shown.indexOf(k) >= 0 ? k : 'other') };
}

const Card = ({ title, children }: { title: string; children: ComponentChildren }) => (
  <section class="stats-card">
    <h2 class="list-heading">{title}</h2>
    {children}
  </section>
);

/** Admins: who watches what, and how much data streaming and torrents use. Refreshes every 5 minutes. */
function Stats({ session }: { session: Session }) {
  const nav = useNav();
  const [days, setDays] = useState(session.statsDays);
  const [type, setType] = useState<'all' | 'movie' | 'show' | 'anime'>('all');
  const stats = usePoll<StatsReport>(session, '/api/stats?days=' + days, () => REFRESH_MS);
  const storage = usePoll<DriveUsage[]>(session, '/api/system/storage', () => 2 * REFRESH_MS);
  const r = stats.data;
  // The page takes the focus once; changing the range reloads the numbers under the buttons without moving it.
  const seen = useRef(false);
  if (r || stats.error) seen.current = true;
  const top = r ? r.top.filter((x) => type === 'all' || x.type === type) : [];
  const persons = r ? personSegments(r.people) : null;
  const dayList = r ? r.daily.map((d) => d.day) : [];
  const watchValue = (i: number, seg: string) => {
    const w = r!.daily[i].watch;
    let sum = 0;
    for (const k in w) if (persons!.group(k) === seg) sum += w[k];
    return sum;
  };
  const lines = r
    ? [
        { key: 'streamed', label: 'Streaming to viewers', color: SERIES[0], values: r.daily.map((d) => d.streamed) },
        { key: 'down', label: 'Torrents downloaded', color: SERIES[1], values: r.daily.map((d) => d.torrentDown) },
        { key: 'up', label: 'Torrents uploaded', color: SERIES[2], values: r.daily.map((d) => d.torrentUp) },
      ]
    : [];

  let body;
  if (stats.error) body = <LoadError message={stats.error} onRetry={stats.retry} />;
  else if (!r) body = <p class="loading">Loading…</p>;
  else
    body = (
      <div>
        <div class="stats-tiles">
          <div class="stats-tile"><span>Watch time</span><strong>{formatHours(r.totals.watchSeconds)}</strong></div>
          <div class="stats-tile"><span>People watching</span><strong>{r.totals.viewers}</strong></div>
          <div class="stats-tile"><span>Streamed to viewers</span><strong>{formatBytes(r.totals.streamedBytes)}</strong></div>
          <div class="stats-tile"><span>Torrents ↓ / ↑</span><strong>{formatBytes(r.totals.torrentDown) + ' / ' + formatBytes(r.totals.torrentUp)}</strong></div>
        </div>

        {storage.data && storage.data.length > 0 && (
          <Card title="Storage">
            <StorageBars drives={storage.data} />
          </Card>
        )}

        <Card title="Data used per day">
          <Legend items={lines} />
          <LineChart days={dayList} series={lines} format={formatBytes} />
        </Card>

        <Card title="Watch time per day">
          {persons!.segments.length > 0 ? (
            <>
              <Legend items={persons!.segments} />
              <DayBars days={dayList} segments={persons!.segments} value={watchValue} format={formatHours} />
            </>
          ) : (
            <p class="note">Nobody has watched anything in this range yet.</p>
          )}
        </Card>

        <h2 class="list-heading">Most watched</h2>
        <div class="stats-top-type">
          <Segmented id="top-type" options={TYPES} value={type} onPick={setType} />
        </div>
        {top.length > 0 ? (
          <PosterRow
            rowId="top"
            title=""
            tiles={top.slice(0, 10).map((t) => ({
              key: 't' + t.mediaId,
              title: t.title,
              sub: formatHours(t.seconds) + ' · ' + t.viewers + (t.viewers === 1 ? ' person' : ' people'),
              image: sized(t.poster, 'w342'),
              onSelect: () => nav.push(titleScreen(session, t.mediaId)),
            }))}
          />
        ) : (
          <p class="note">Nothing watched in this range yet.</p>
        )}

        <Card title="People">
          {r.people.length ? (
            r.people.map((p) => (
              <ListRow
                key={p.key}
                id={p.key}
                focusKey={'person:' + p.key}
                title={p.name}
                sub={formatHours(p.seconds) + ' watched · ' + formatBytes(p.bytes) + ' streamed · ' + (p.lastWatched ? 'last ' + timeAgo(p.lastWatched) : 'never watched')}
                actions={[]}
              />
            ))
          ) : (
            <p class="note">Nobody has watched anything in this range yet.</p>
          )}
        </Card>
      </div>
    );

  return (
    <ListPage
      session={session}
      active="stats"
      ready={seen.current}
      title="Statistics"
      intro={r ? (r.since ? 'Counting since ' + new Date(r.since + 'T12:00:00').toLocaleDateString() + '.' : 'Counting starts now: watch time and data show up here as people watch.') : undefined}
    >
      <div class="stats-range">
        <Segmented
          id="days"
          options={RANGES}
          value={String(days)}
          onPick={(v) => {
            session.statsDays = Number(v);
            setDays(Number(v));
          }}
        />
      </div>
      {body}
    </ListPage>
  );
}
