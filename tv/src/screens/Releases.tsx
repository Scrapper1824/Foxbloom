import { useState } from 'preact/hooks';
import type { Screen } from '../app';
import { ListPage } from '../components/ListPage';
import { ListRow, type RowAction } from '../components/ListRow';
import { ToggleChip } from '../components/ToggleChip';
import type { Session } from '../session';
import { formatSize } from '../time';
import type { Release } from '../types';
import { ActionState, useActionState } from './actionState';
import { useNav } from '../app';
import { LoadError, useLoad } from './useLoad';

export interface ReleaseScope {
  mediaId: number;
  /** Shown in the heading: the title, "Title season 2", "Title S1E3". */
  label: string;
  season?: number;
  episodeId?: number;
}

/** Choose a release to download by hand: what the indexers found for the title, a season or an episode. */
export function releasesScreen(session: Session, scope: ReleaseScope): Screen {
  const actions = new ActionState();
  const grabbed: Record<string, boolean> = {};
  return { name: 'releases', render: () => <Releases session={session} scope={scope} actions={actions} grabbed={grabbed} /> };
}

/** The path with its query built by hand (the TV's browser has no URLSearchParams). */
export function releasesPath(scope: ReleaseScope): string {
  const q: string[] = [];
  if (scope.season !== undefined) q.push('season=' + scope.season);
  if (scope.episodeId !== undefined) q.push('episodeId=' + scope.episodeId);
  return '/api/media/' + scope.mediaId + '/releases' + (q.length ? '?' + q.join('&') : '');
}

/** How long a search through the indexers may take before the TV gives up (the default 20 s is for ordinary requests). */
export const LONG_MS = 180000;
const noReload = () => {};

function Releases({ session, scope, actions, grabbed }: { session: Session; scope: ReleaseScope; actions: ActionState; grabbed: Record<string, boolean> }) {
  const nav = useNav();
  const list = useLoad<Release[]>(session, releasesPath(scope), LONG_MS); // asking the indexers can take a while
  useActionState(actions, noReload); // a grab does not search the indexers again
  const [showRejected, setShowRejected] = useState(false);

  const all = list.data || [];
  const rejected = all.filter((r) => r.rejections.length > 0).length;
  const rows = all.map((r, i) => ({ r, i })).filter((x) => showRejected || !x.r.rejections.length);

  const grab = (i: number, r: Release, onlySeason: number | undefined) => {
    const key = 'rel:' + i;
    actions.run(nav, session, key, () =>
      session
        .send('POST', '/api/media/' + scope.mediaId + '/grab', {
          onlySeason: onlySeason,
          title: r.title,
          indexer: r.indexer,
          size: r.size,
          magnetUrl: r.magnetUrl,
          downloadUrl: r.downloadUrl,
          episodeId: scope.episodeId,
        })
        .then(() => {
          grabbed[key] = true;
        }),
    );
  };

  const rowFor = ({ r, i }: { r: Release; i: number }) => {
    const key = 'rel:' + i;
    const busy = !!actions.busy[key];
    const done = !!grabbed[key];
    const buttons: RowAction[] = [];
    if (done) buttons.push({ key: 'grab', label: 'Grabbed ✓', disabled: true, onPick: () => {} });
    else if (r.coverage === 'bundle' && scope.season !== undefined) {
      buttons.push({ key: 'only', label: 'Only season ' + scope.season, disabled: busy, onPick: () => grab(i, r, scope.season) });
      buttons.push({ key: 'all', label: 'Whole bundle', disabled: busy, onPick: () => grab(i, r, undefined) });
    } else {
      // A season's pack: skip the extras (OVAs, openings) inside it.
      buttons.push({ key: 'grab', label: busy ? 'Sending…' : 'Grab', disabled: busy, onPick: () => grab(i, r, scope.season) });
    }
    const sub = [r.indexer, formatSize(r.size), (r.seeders || 0) + ' seeds', 'score ' + r.score].join(' · ');
    const extra = (
      <span class="rel-line">
        {r.coverage === 'bundle' && <span class="chip">{'Bundle' + (r.covers && r.covers.length > 1 ? ' S' + r.covers[0] + '–S' + r.covers[r.covers.length - 1] : '')}</span>}
        {r.parsed && r.parsed.resolution && <span class="chip">{r.parsed.resolution}</span>}
        {r.parsed && r.parsed.source && <span class="chip">{r.parsed.source}</span>}
        {r.parsed && r.parsed.audio && <span class="chip">{r.parsed.audio}</span>}
        {r.rejections.length > 0 && <span class="rel-reasons">{r.rejections.join(' · ')}</span>}
      </span>
    );
    return <ListRow key={i} id={i} focusKey={key} title={r.title} wrapTitle sub={sub} extra={extra} error={actions.errors[key]} actions={buttons} />;
  };

  let body;
  if (list.error) body = <LoadError message={list.error} onRetry={list.retry} />;
  else if (!list.data) body = <p class="loading">Searching your indexers…</p>;
  else if (!all.length) body = <p class="note">No releases found.</p>;
  else
    body = (
      <div>
        {rejected > 0 && (
          <div class="rel-toggle">
            <ToggleChip dataKey="show-rejected" on={showRejected} onToggle={() => setShowRejected(!showRejected)}>
              {'Show ' + rejected + ' rejected'}
            </ToggleChip>
          </div>
        )}
        {rows.length ? rows.map(rowFor) : <p class="note">No acceptable releases. Turn on "Show {rejected} rejected" to see why.</p>}
      </div>
    );

  return (
    <ListPage
      session={session}
      name="releases"
      ready={!!list.data || !!list.error}
      title={'Choose a release · ' + scope.label}
      intro={list.data && all.length ? all.length + ' results · ' + (all.length - rejected) + ' acceptable' : undefined}
    >
      {body}
    </ListPage>
  );
}
