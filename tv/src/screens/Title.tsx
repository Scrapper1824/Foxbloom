import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Ambient } from '../components/Ambient';
import { useNav, type Nav, type Screen } from '../app';
import { focusElement } from '../focus';
import { SEARCH_MS, type Session, type SessionInfo } from '../session';
import { formatSize } from '../time';
import { sized, type Episode, type MediaDetail, type PlayItem, type Progress } from '../types';
import { withAdminPin } from '../adminPin';
import { choiceScreen } from '../components/Choice';
import { Segmented } from '../components/Segmented';
import { ToggleChip } from '../components/ToggleChip';
import { TopBar } from '../components/TopBar';
import { LoadError } from './useLoad';
import { usePoll } from './usePoll';
import { ActionState, useActionState } from './actionState';
import { peekPendingFocus, setPendingFocus } from '../restore';
import { useFocusWhenReady } from './useFocus';
import { useBannerScroll, useScrolled } from './useScrolled';
import { partyScreen } from '../party/Party';
import { playerScreen } from './Player';
import { resumePoint } from '../player/usePlayback';
import { releasesScreen } from './Releases';

/** The one place that starts playback. */
export function openPlayer(nav: Nav, session: Session, item: PlayItem): void {
  nav.push(playerScreen(session, item));
}

export function titleScreen(session: Session, mediaId: number): Screen {
  // Made once per opening: what the buttons are doing outlives the PIN screen and dialogs that cover the page.
  const actions = new ActionState();
  const screen: Screen = { name: 'title', render: () => <Title session={session} mediaId={mediaId} actions={actions} /> };
  actions.screen = screen;
  return screen;
}

/** While a search for releases runs the page asks again every 3 s; otherwise it only changes when the person does something. */
const SEARCH_POLL_MS = 3000;
const pollMs = (m: MediaDetail | null, searchBusy: boolean) => (searchBusy || (m && m.search && m.search.running) ? SEARCH_POLL_MS : 0);
/** A search button of the page (manage row, season or episode) has a request out. */
const anySearchBusy = (act: ActionState) => Object.keys(act.busy).some((k) => act.busy[k] && /(^|:)search$/.test(k));
/** A finished search's message stays on the page for this long. */
const NOTICE_MS = 30 * 60000;

const SPECIALS = 0;
const seasonName = (n: number) => (n === SPECIALS ? 'Specials' : 'Season ' + n);

/** "S01E05" -> "E5", or "S2 E5" when the show has more than one season. */
const playLabel = (label: string, manySeasons: boolean) => {
  const m = /^S0?(\d+)E0?(\d+)$/.exec(label);
  if (!m) return label;
  return manySeasons || m[1] !== '1' ? 'S' + m[1] + ' E' + m[2] : 'E' + m[2];
};

/** Downloaded / Downloading / Unaired / Missing, as on the website. */
function episodeStatus(e: Episode): { text: string; tone: string } {
  if (e.has_file) return { text: 'Downloaded', tone: 'ok' };
  if (e.downloading) return { text: 'Downloading', tone: 'info' };
  if (!e.aired) return { text: 'Unaired', tone: 'muted' };
  return { text: 'Missing', tone: e.monitored ? 'warn' : 'muted' };
}

interface EpisodeActions {
  onPlay: () => void;
  onWatched: (watched: boolean) => void;
  onWanted: (wanted: boolean) => void;
  onSearch: () => void;
  onReleases: () => void;
  /** The server's messages for this episode's buttons. */
  errors: string[];
  busy: (action: string) => boolean;
  /** Some search is running or being asked for (any of the page's search buttons waits then, as on the website). */
  searching: boolean;
}

/** One episode: its body plays it (when downloaded); its buttons mark it watched or wanted, search for it, or choose a release. */
function EpisodeRow({ e, progress, a }: { e: Episode; progress: Progress[string] | undefined; a: EpisodeActions }) {
  const watched = !!(progress && progress.watched);
  const partway = !watched && progress && progress.duration > 0 && progress.position > 30 ? Math.round((progress.position / progress.duration) * 100) : 0;
  const cls = 'episode' + (watched ? ' watched' : '') + (e.has_file ? '' : ' missing');
  const st = episodeStatus(e);
  const key = 'ep:' + e.id;
  const body = (
    <>
      <span class="ep-num">{e.episode}</span>
      <span class="ep-title">{e.title || 'Episode ' + e.episode}</span>
      {partway > 0 && <span class="ep-status">{partway + '%'}</span>}
      <span class={'badge ' + st.tone}>{st.text}</span>
    </>
  );
  const searchOff = !e.aired || a.searching || a.busy('search');
  return (
    <div class="ep-wrap">
      <div class={cls} data-ep={e.id} data-hrow>
        {/* Episodes that are not downloaded cannot be played, so the remote skips their body but not their buttons. */}
        {e.has_file ? (
          <button data-focusable data-key={key} class="ep-body" onClick={a.onPlay}>
            {body}
          </button>
        ) : (
          <div class="ep-body">{body}</div>
        )}
        <span class="ep-actions">
          <ToggleChip dataKey={key + ':watched'} on={watched} onToggle={() => a.onWatched(!watched)}>
            Watched
          </ToggleChip>
          <ToggleChip dataKey={key + ':wanted'} on={!!e.monitored} onToggle={() => a.onWanted(!e.monitored)}>
            Wanted
          </ToggleChip>
          <button data-focusable data-key={key + ':search'} aria-disabled={searchOff ? 'true' : undefined} class={'btn small' + (searchOff ? ' disabled' : '')} onClick={() => !searchOff && a.onSearch()}>
            Search
          </button>
          <button data-focusable data-key={key + ':releases'} class="btn small" onClick={a.onReleases}>
            Choose a release
          </button>
        </span>
      </div>
      {a.errors.map((m, i) => (
        <p key={i} class="manage-error">
          {m}
        </p>
      ))}
    </div>
  );
}

/** A movie or show: art, the Play/Resume button, and for shows the seasons with watched episodes ticked. */
export function Title({ session, mediaId, actions }: { session: Session; mediaId: number; actions?: ActionState }) {
  const nav = useNav();
  const own = useRef<ActionState | null>(null);
  if (!own.current) own.current = actions || new ActionState();
  const act = own.current;
  const media = usePoll<MediaDetail>(session, '/api/media/' + mediaId, (m) => pollMs(m, anySearchBusy(act)));
  const prog = usePoll<Progress>(session, '/api/play/progress/' + mediaId, () => 0);
  /** Fetches the title and the watched marks again, keeping the page as it is until they arrive. */
  const reloadTitle = () => Promise.all([media.reload(), prog.reload()]).then(() => {});
  useActionState(act, reloadTitle);
  // The title was removed while another screen was open over this page: leave now that the page is back on top.
  useEffect(() => {
    if (act.removed && (!act.screen || nav.isTop(act.screen))) nav.pop();
  }, []);
  const [info, setInfo] = useState<SessionInfo | null>(null);
  useEffect(() => {
    let live = true;
    session.info().then(
      (i) => live && setInfo(i),
      () => {}, // no answer: not an admin
    );
    return () => {
      live = false;
    };
  }, [session]);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const m = media.data;
  const scrolled = useScrolled(page, !!m);
  useBannerScroll(page, !!m);
  // The control with the focus is kept with the screen: the page is covered (PIN, dialogs) and comes back as a new instance,
  // possibly still loading when the next screen is pushed, so the key saved by the stack can be missing.
  useEffect(() => {
    const el = page.current;
    if (!el) return;
    const onFocus = (e: Event) => {
      const t = e.target as HTMLElement;
      if (root.current && root.current.contains(t)) act.focusKey = t.getAttribute('data-key');
    };
    el.addEventListener('foxfocus', onFocus);
    return () => el.removeEventListener('foxfocus', onFocus);
  }, [!!m]);
  const ready = !!m && (!!prog.data || !!prog.error);
  useLayoutEffect(() => {
    if (ready && !peekPendingFocus() && act.focusKey) setPendingFocus(act.focusKey);
  }, [ready]);
  // Watched marks are a nicety: wait for them, but never block the page on them.
  useFocusWhenReady(root, ready);

  if (media.error) return <div class="title-page" ref={root}><LoadError message={media.error} onRetry={media.retry} /></div>;
  if (!m) return <div class="title-page" ref={root}><p class="loading">Loading…</p></div>;

  const progress = prog.data || {};
  const seasons = Array.from(new Set(m.episodes.map((e) => e.season))).sort((a, b) => (a === SPECIALS ? 1 : b === SPECIALS ? -1 : a - b));
  const playing = m.play && m.play.kind === 'episode' ? m.episodes.filter((e) => e.id === m.play!.id)[0] : null;
  // The chosen season lives with the screen, so it is still the one open when the page comes back from Releases or a dialog.
  const open = act.season !== null && seasons.indexOf(act.season) >= 0 ? act.season : playing ? playing.season : seasons[0];
  const episodes = m.episodes.filter((e) => e.season === open).sort((a, b) => a.episode - b.episode);
  // A season counts as watched when every episode that is out is.
  const countable = episodes.filter((e) => e.aired || e.has_file);
  const seasonWatched = countable.length > 0 && countable.every((e) => !!(progress[String(e.id)] && progress[String(e.id)].watched));
  const allWanted = episodes.length > 0 && episodes.every((e) => !!e.monitored);
  const many = seasons.filter((s) => s > 1).length > 0;
  const play = (kind: 'movie' | 'episode', id: number, label: string | null) => openPlayer(nav, session, { kind: kind, id: id, title: m.title, label: label });
  const meta = [m.year, m.type === 'movie' ? 'Movie' : m.type === 'show' ? 'TV show' : 'Anime', m.type !== 'movie' && m.episodeCount ? m.episodeFileCount + ' of ' + m.episodeCount + ' episodes' : null]
    .filter(Boolean)
    .join(' · ');

  const art = sized(m.backdrop || m.poster, 'w1280');
  const isAdmin = !!info && info.role === 'admin';
  const searchState = m.search || { running: false, step: null, message: null, finishedAt: null };
  const searching = searchState.running || anySearchBusy(act);
  const recent = !!searchState.finishedAt && Date.now() - new Date(searchState.finishedAt).getTime() < NOTICE_MS;
  const showNotice = !searchState.running && !!searchState.message && recent && dismissed !== searchState.finishedAt;
  const MANAGE_KEYS = ['monitor', 'audio', 'search', 'refresh', 'remove'];
  const run = (key: string, work: () => Promise<unknown>, reload: boolean = true) => {
    // A message left by an earlier failed button of the manage row goes once a later one has worked.
    const worked = () =>
      work().then((v) => {
        if (MANAGE_KEYS.indexOf(key) >= 0) MANAGE_KEYS.forEach((k) => delete act.errors[k]);
        return v;
      });
    act.run(nav, session, key, worked, reload);
    // A search holds its request open until it is done: ask for the step now, and keep asking while it runs.
    if (/(^|:)search$/.test(key)) media.reload();
  };
  /** Watch together: starts a party for what Play would play, and opens it with the Invite panel over it. */
  const startParty = (kind: 'movie' | 'episode', id: number) => {
    // Where Resume would start (progress is keyed '0' for a movie, by episode id otherwise); 0 when Play starts from the top.
    const pg = (prog.data || {})[kind === 'movie' ? '0' : String(id)];
    const position = m.play && m.play.resume && pg ? resumePoint(pg.position, pg.duration) : 0;
    return act.run(nav, session, 'party', () => session.send<{ id: string }>('POST', '/api/party', { kind: kind, id: id, position: position }).then((r) => nav.push(partyScreen(session, r.id, { invite: true }))), false);
  };
  const postSearch = (key: string, body: object) => run(key, () => session.send('POST', '/api/media/' + m.id + '/search', body, SEARCH_MS));
  const putWatched = (key: string, episodeIds: number[], watched: boolean) => run(key, () => session.send('PUT', '/api/media/' + m.id + '/watched', { episodeIds: episodeIds, watched: watched }));
  const errorsFor = (prefix: string) => Object.keys(act.errors).filter((k) => k.indexOf(prefix) === 0).map((k) => act.errors[k]);
  const seasonLabel = (s: number) => m.title + (s === SPECIALS ? ' specials' : ' season ' + s);
  const epLabel = (e: Episode) => 'S' + (e.season < 10 ? '0' : '') + e.season + 'E' + (e.episode < 10 ? '0' : '') + e.episode;
  const patch = (key: string, body: object) => run(key, () => session.send('PATCH', '/api/media/' + m.id, body));
  /** Remove: look at what is on disk, ask what to do, then (behind the PIN) remove it and leave this page. */
  const askRemove = () => {
    const ask = (f: { count: number; bytes: number }) => {
      // Back was pressed while the files were being counted: this page is not the one to answer on.
      if (act.screen && !nav.isTop(act.screen)) return;
      const choices: { label: string; danger?: boolean; onPick: () => void }[] = [{ label: 'Remove from Foxbloom', onPick: () => doRemove(false) }];
      if (f.count > 0) choices.push({ label: 'Remove and delete files', danger: true, onPick: () => doRemove(true) });
      choices.push({ label: 'Keep it', onPick: () => {} });
      nav.push(
        choiceScreen({
          title: 'Remove ' + m.title + '?',
          message:
            (f.count > 0 ? f.count + (f.count === 1 ? ' file, ' : ' files, ') + formatSize(f.bytes) + ' on disk' : 'No files on disk') +
            '\nIt disappears from Foxbloom: no more searching or downloading for it, and its watch progress is forgotten. Deleting its files is permanent (not to the Recycle Bin), and anything still downloading for it is cancelled.',
          choices,
          focus: choices.length - 1,
        }),
      );
    };
    run('remove', () => session.get<{ count: number; bytes: number }>('/api/media/' + m.id + '/files').then(ask), false);
  };
  const doRemove = (deleteFiles: boolean) =>
    withAdminPin(nav, session, () =>
      act.run(
        nav,
        session,
        'remove',
        () =>
          session.send<{ errors?: string[] }>('DELETE', '/api/media/' + m.id + '?deleteFiles=' + deleteFiles).then((r) => {
            // The title is gone: this page goes with it, so Back never returns to it. If Back already took the person off this
            // page, whatever is on top now is not ours to pop.
            if (act.screen && !nav.isTop(act.screen)) {
              act.removed = true; // something else is open over this page: it goes when that is closed
              return;
            }
            nav.pop();
            if (r && r.errors && r.errors.length) {
              setTimeout(() => nav.push(choiceScreen({ title: "Removed, but some files couldn't be deleted", message: r.errors!.join('\n'), choices: [{ label: 'OK', onPick: () => {} }] })), 0);
            }
          }),
        false,
      ),
    );
  const manageErrors = ['monitor', 'audio', 'search', 'refresh', 'remove'].map((k) => act.errors[k]).filter(Boolean);
  const where = m.type === 'movie' && m.file_path ? m.file_path : (m.root_folder || '') + '\\' + (m.folder_name || '');
  return (
    <div class="title-page" ref={page}>
      <Ambient src={sized(art, 'w300')} />
      <TopBar session={session} over scrolled={scrolled} />
      <div class="title-body" ref={root}>
        <section class="banner title-banner">
          <div class="banner-media">
            {art && <img class="banner-art" src={art} alt="" />}
            <div class="banner-shade" />
          </div>
        </section>
        <div class="title-head">
          {m.poster && <img class="title-poster" src={sized(m.poster, 'w342')!} alt="" />}
          <div class="title-info">
            <h1>{m.title}</h1>
            <p class="title-meta">{meta}</p>
            {m.play ? (
              <div class="title-play-row">
                <button data-focusable data-key="play" class="btn btn-play" onClick={() => play(m.play!.kind, m.play!.id, m.play!.label)}>
                  {m.play.resume ? 'Resume' : 'Play'}
                  {m.play.kind === 'episode' && m.play.label ? ' ' + playLabel(m.play.label, many) : ''}
                  {m.play.resume && m.play.minutesLeft ? ' · ' + m.play.minutesLeft + ' min left' : ''}
                </button>
                <button data-focusable data-key="party" aria-disabled={act.busy.party ? 'true' : undefined} class={'btn btn-party' + (act.busy.party ? ' disabled' : '')} onClick={() => !act.busy.party && startParty(m.play!.kind, m.play!.id)}>
                  {act.busy.party ? 'Starting…' : 'Watch together'}
                </button>
                {act.errors.party && <p class="manage-error">{act.errors.party}</p>}
              </div>
            ) : (
              <>
                <p class="title-meta">Nothing downloaded yet.</p>
                <button
                  data-focusable
                  data-key="find"
                  aria-disabled={searching ? 'true' : undefined}
                  class={'btn btn-find' + (searching ? ' disabled' : '')}
                  onClick={() => !searching && postSearch('search', {})}
                >
                  {searching ? 'Searching…' : m.type === 'movie' ? 'Find a download' : 'Find episodes'}
                </button>
              </>
            )}
            {m.overview && <p class="title-overview">{m.overview}</p>}
          </div>
        </div>
        <div class="title-manage section">
          <div class="manage-row">
            <ToggleChip dataKey="monitor" on={!!m.monitored} onToggle={() => patch('monitor', { monitored: !m.monitored })}>
              {m.type === 'movie' ? 'Keep looking for it' : 'Get new episodes'}
            </ToggleChip>
            {m.type === 'anime' && (
              <Segmented
                id="audio"
                options={[['sub', 'Sub'], ['dub', 'Dub']]}
                value={(m.anime_audio || '') as 'sub' | 'dub'}
                onPick={(a) => {
                  if (a !== m.anime_audio) patch('audio', { animeAudio: a });
                }}
              />
            )}
            {m.play && (
              <button
                data-focusable
                data-key="search"
                aria-disabled={searching ? 'true' : undefined}
                class={'btn small' + (searching ? ' disabled' : '')}
                onClick={() => {
                  if (!searching) postSearch('search', {});
                }}
              >
                {searching ? 'Searching…' : m.type === 'movie' ? 'Search again' : 'Search missing'}
              </button>
            )}
            {m.type === 'movie' && (
              <button data-focusable data-key="releases" class="btn small" onClick={() => nav.push(releasesScreen(session, { mediaId: m.id, label: m.title }))}>
                Choose a release
              </button>
            )}
            <button
              data-focusable
              data-key="refresh"
              aria-disabled={act.busy.refresh ? 'true' : undefined}
              class={'btn small' + (act.busy.refresh ? ' disabled' : '')}
              onClick={() => run('refresh', () => session.send('POST', '/api/media/' + m.id + '/refresh'))}
            >
              Refresh info
            </button>
            {isAdmin && (
              <button data-focusable data-key="remove" aria-disabled={act.busy.remove ? 'true' : undefined} class={'btn small danger' + (act.busy.remove ? ' disabled' : '')} onClick={() => !act.busy.remove && askRemove()}>
                Remove
              </button>
            )}
          </div>
          {manageErrors.map((e, i) => (
            <p key={i} class="manage-error">
              {e}
            </p>
          ))}
          {isAdmin && <p class="note title-path">{where}</p>}
          {searchState.running && (
            <p class="manage-note searching">
              <strong>Searching for releases…</strong> {searchState.step || 'Asking your indexers.'} This can take a few minutes.
            </p>
          )}
          {showNotice && (
            <div class="manage-note">
              <span>{searchState.message}</span>
              <button data-focusable data-key="dismiss" class="btn small" onClick={() => {
                  // The button goes with the notice: hand the focus on first, or it falls back to the menu bar.
                  const next = root.current && (root.current.querySelector<HTMLElement>('[data-key="search"]') || root.current.querySelector<HTMLElement>('[data-key="monitor"]'));
                  if (next) focusElement(next, (root.current!.closest('.screen-root') as HTMLElement | null) || root.current!);
                  setDismissed(searchState.finishedAt);
                }}>
                Dismiss
              </button>
            </div>
          )}
        </div>
        {m.type !== 'movie' && seasons.length > 0 && (
          <div class="title-episodes section">
            {seasons.length > 1 && <Segmented id="season" options={seasons.map((s) => [String(s), seasonName(s)] as [string, string])} value={String(open)} onPick={(v) => {
              act.season = Number(v);
              redraw((n) => n + 1);
            }} />}
            <div class="manage-row season-actions">
              {countable.length > 0 && (
                <ToggleChip dataKey={'season:' + open + ':watched'} on={seasonWatched} onToggle={() => putWatched('season:' + open + ':watched', countable.map((e) => e.id), !seasonWatched)}>
                  {seasonWatched ? 'Watched' : 'Mark watched'}
                </ToggleChip>
              )}
              <ToggleChip
                dataKey={'season:' + open + ':wanted'}
                on={allWanted}
                onToggle={() => run('season:' + open + ':wanted', () => session.send('PATCH', '/api/media/' + m.id + '/seasons/' + open, { monitored: !allWanted }))}
              >
                Get this season
              </ToggleChip>
              <button
                data-focusable
                data-key={'season:' + open + ':search'}
                aria-disabled={searching ? 'true' : undefined}
                class={'btn small' + (searching ? ' disabled' : '')}
                onClick={() => !searching && postSearch('season:' + open + ':search', { season: open })}
              >
                Search
              </button>
              <button data-focusable data-key={'season:' + open + ':pack'} class="btn small" onClick={() => nav.push(releasesScreen(session, { mediaId: m.id, season: open, label: seasonLabel(open) }))}>
                {m.type === 'anime' ? 'Find batch' : 'Find pack'}
              </button>
            </div>
            {errorsFor('season:' + open + ':').map((e, i) => (
              <p key={i} class="manage-error">
                {e}
              </p>
            ))}
            <div class="episode-list">
              {episodes.map((e) => (
                <EpisodeRow
                  key={e.id}
                  e={e}
                  progress={progress[String(e.id)]}
                  a={{
                    onPlay: () => play('episode', e.id, epLabel(e)),
                    onWatched: (w) => putWatched('ep:' + e.id + ':watched', [e.id], w),
                    onWanted: (w) => run('ep:' + e.id + ':wanted', () => session.send('PATCH', '/api/episodes/' + e.id, { monitored: w })),
                    onSearch: () => postSearch('ep:' + e.id + ':search', { episodeIds: [e.id] }),
                    onReleases: () => nav.push(releasesScreen(session, { mediaId: m.id, episodeId: e.id, label: m.title + ' S' + e.season + 'E' + e.episode })),
                    errors: errorsFor('ep:' + e.id + ':'),
                    busy: (action) => !!act.busy['ep:' + e.id + ':' + action],
                    searching: searching,
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
