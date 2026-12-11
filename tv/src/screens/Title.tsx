import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useNav, type Nav, type Screen } from '../app';
import type { Session, SessionInfo } from '../session';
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
import { playerScreen } from './Player';
import { releasesScreen } from './Releases';

/** The one place that starts playback. */
export function openPlayer(nav: Nav, session: Session, item: PlayItem): void {
  nav.push(playerScreen(session, item));
}

export function titleScreen(session: Session, mediaId: number): Screen {
  // Made once per opening: what the buttons are doing outlives the PIN screen and dialogs that cover the page.
  const actions = new ActionState();
  return { name: 'title', render: () => <Title session={session} mediaId={mediaId} actions={actions} /> };
}

/** While a search for releases runs the page asks again every 3 s; otherwise it only changes when the person does something. */
const SEARCH_POLL_MS = 3000;
const pollMs = (m: MediaDetail | null) => (m && m.search && m.search.running ? SEARCH_POLL_MS : 0);
/** A finished search's message stays on the page for this long. */
const NOTICE_MS = 30 * 60000;
/** A search the server runs before it answers can take minutes. */
const SEARCH_MS = 600000;

const SPECIALS = 0;
const seasonName = (n: number) => (n === SPECIALS ? 'Specials' : 'Season ' + n);

/** "S01E05" -> "E5", or "S2 E5" when the show has more than one season. */
const playLabel = (label: string, manySeasons: boolean) => {
  const m = /^S0?(\d+)E0?(\d+)$/.exec(label);
  if (!m) return label;
  return manySeasons || m[1] !== '1' ? 'S' + m[1] + ' E' + m[2] : 'E' + m[2];
};

function EpisodeRow({ e, progress, onPlay }: { e: Episode; progress: Progress[string] | undefined; onPlay: () => void }) {
  const watched = !!(progress && progress.watched);
  const partway = !watched && progress && progress.duration > 0 && progress.position > 30 ? progress.position / progress.duration : 0;
  const cls = 'episode' + (watched ? ' watched' : '') + (e.has_file ? '' : ' missing');
  const body = (
    <>
      <span class="ep-num">{e.episode}</span>
      <span class="ep-title">{e.title || 'Episode ' + e.episode}</span>
      <span class="ep-status">{watched ? '✓ Watched' : partway ? Math.round(partway * 100) + '%' : e.has_file ? '' : e.aired ? 'Not downloaded' : 'Not aired yet'}</span>
    </>
  );
  // Episodes that are not downloaded cannot be played, so the remote skips them.
  return e.has_file ? (
    <button data-focusable data-key={'ep:' + e.id} class={cls} onClick={onPlay}>
      {body}
    </button>
  ) : (
    <div class={cls}>{body}</div>
  );
}

/** A movie or show: art, the Play/Resume button, and for shows the seasons with watched episodes ticked. */
export function Title({ session, mediaId, actions }: { session: Session; mediaId: number; actions?: ActionState }) {
  const nav = useNav();
  const media = usePoll<MediaDetail>(session, '/api/media/' + mediaId, pollMs);
  const prog = usePoll<Progress>(session, '/api/play/progress/' + mediaId, () => 0);
  const own = useRef<ActionState | null>(null);
  if (!own.current) own.current = actions || new ActionState();
  const act = own.current;
  /** Fetches the title and the watched marks again, keeping the page as it is until they arrive. */
  const reloadTitle = () => {
    media.reload();
    prog.reload();
  };
  useActionState(act, reloadTitle);
  const [info, setInfo] = useState<SessionInfo | null>(null);
  useEffect(() => {
    let live = true;
    session.info().then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, [session]);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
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
  const open = picked !== null ? picked : playing ? playing.season : seasons[0];
  const episodes = m.episodes.filter((e) => e.season === open).sort((a, b) => a.episode - b.episode);
  const many = seasons.filter((s) => s > 1).length > 0;
  const play = (kind: 'movie' | 'episode', id: number, label: string | null) => openPlayer(nav, session, { kind: kind, id: id, title: m.title, label: label });
  const meta = [m.year, m.type === 'movie' ? 'Movie' : m.type === 'show' ? 'TV show' : 'Anime', m.type !== 'movie' && m.episodeCount ? m.episodeFileCount + ' of ' + m.episodeCount + ' episodes' : null]
    .filter(Boolean)
    .join(' · ');

  const art = sized(m.backdrop || m.poster, 'w1280');
  const isAdmin = !!info && info.role === 'admin';
  const searchState = m.search || { running: false, step: null, message: null, finishedAt: null };
  const searching = searchState.running || !!act.busy.search;
  const recent = !!searchState.finishedAt && Date.now() - new Date(searchState.finishedAt).getTime() < NOTICE_MS;
  const showNotice = !searchState.running && !!searchState.message && recent && dismissed !== searchState.finishedAt;
  const run = (key: string, work: () => Promise<unknown>, reload: boolean = true) => act.run(nav, session, key, work, reload);
  const patch = (key: string, body: object) => run(key, () => session.send('PATCH', '/api/media/' + m.id, body));
  /** Remove: look at what is on disk, ask what to do, then (behind the PIN) remove it and leave this page. */
  const askRemove = () => {
    const ask = (f: { count: number; bytes: number }) => {
      const choices: { label: string; danger?: boolean; onPick: () => void }[] = [{ label: 'Remove from Foxbloom', onPick: () => doRemove(false) }];
      if (f.count > 0) choices.push({ label: 'Remove and delete files', danger: true, onPick: () => doRemove(true) });
      choices.push({ label: 'Keep it', onPick: () => {} });
      nav.push(
        choiceScreen({
          title: 'Remove ' + m.title + '?',
          message: f.count > 0 ? f.count + (f.count === 1 ? ' file, ' : ' files, ') + formatSize(f.bytes) + ' on disk' : 'No files on disk',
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
            // The title is gone: this page goes with it, so Back never returns to it.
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
      {art && <img class="ambient" src={sized(art, 'w300')!} alt="" />}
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
              <button data-focusable data-key="play" class="btn btn-play" onClick={() => play(m.play!.kind, m.play!.id, m.play!.label)}>
                {m.play.resume ? 'Resume' : 'Play'}
                {m.play.kind === 'episode' && m.play.label ? ' ' + playLabel(m.play.label, many) : ''}
                {m.play.resume && m.play.minutesLeft ? ' · ' + m.play.minutesLeft + ' min left' : ''}
              </button>
            ) : (
              <p class="title-meta">Nothing downloaded yet.</p>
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
                  if (!searching) run('search', () => session.send('POST', '/api/media/' + m.id + '/search', {}, SEARCH_MS));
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
              <button data-focusable data-key="dismiss" class="btn small" onClick={() => setDismissed(searchState.finishedAt)}>
                Dismiss
              </button>
            </div>
          )}
        </div>
        {m.type !== 'movie' && seasons.length > 0 && (
          <div class="title-episodes section">
            {seasons.length > 1 && <Segmented id="season" options={seasons.map((s) => [String(s), seasonName(s)] as [string, string])} value={String(open)} onPick={(v) => setPicked(Number(v))} />}
            <div class="episode-list">
              {episodes.map((e) => (
                <EpisodeRow key={e.id} e={e} progress={progress[String(e.id)]} onPlay={() => play('episode', e.id, 'S' + (e.season < 10 ? '0' : '') + e.season + 'E' + (e.episode < 10 ? '0' : '') + e.episode)} />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
