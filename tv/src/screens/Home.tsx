import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';
import { Ambient } from '../components/Ambient';
import { bannerTextClass } from '../components/banner';
import { useCarousel } from '../components/useCarousel';
import { focusElement } from '../focus';
import { useNav, type Nav, type Screen } from '../app';
import { choiceScreen } from '../components/Choice';
import { PosterRow, type TileData } from '../components/PosterRow';
import { TopBar } from '../components/TopBar';
import { defaultFetch, type FetchFn } from '../connection';
import { Session } from '../session';
import { sized, shortEp, TYPE_LABEL, TYPES, type ContinueItem, type HomeData, type HomeTitle, type PlayableTitle, type PlayTarget } from '../types';
import { openPlayer, titleScreen } from './Title';
import { LoadError } from './useLoad';
import { usePoll } from './usePoll';
import { ActionState, useActionState } from './actionState';
import { useFocusWhenReady } from './useFocus';
import { useBannerScroll } from './useScrolled';

/** The Home screen for one person; pass an existing session to keep its chosen address. */
export function homeScreen(profile: Session['profile'], fetchFn?: FetchFn, existing?: Session): Screen {
  const session = existing || new Session(profile, fetchFn || defaultFetch);
  // Made once per opening: a removal started from the dialog finishes after the page has come back as a new instance.
  const actions = new ActionState();
  return { name: 'home', render: () => <Home session={session} actions={actions} /> };
}

/** Under the Resume / Start over buttons: where the other choices went. */
export const HOLD_HINT = 'Hold OK on the tile to go to the title or remove it';

const playItem = (title: string, p: PlayTarget) => ({ kind: p.kind, id: p.id, title: title, label: p.label });

/** What a poster tile says under the name: "2020 · 12 eps". */
export function posterSub(t: PlayableTitle): string {
  const eps = t.type !== 'movie' && t.episodeFiles ? t.episodeFiles + (t.episodeFiles === 1 ? ' ep' : ' eps') : '';
  return [t.year, eps].filter(Boolean).join(' · ');
}

export function posterTile(nav: Nav, session: Session, t: PlayableTitle): TileData {
  return {
    key: 'm' + t.mediaId,
    title: t.title,
    sub: posterSub(t),
    image: sized(t.poster, 'w342'),
    onSelect: () => nav.push(titleScreen(session, t.mediaId)),
    onPlay: t.play ? () => openPlayer(nav, session, playItem(t.title, t.play!)) : undefined,
  };
}

function continueTile(nav: Nav, session: Session, actions: ActionState, c: ContinueItem, index: number): TileData {
  const sub = c.upNext
    ? 'Up next · ' + shortEp(c.label || '')
    : [c.label ? shortEp(c.label) : null, c.minutesLeft ? c.minutesLeft + ' min left' : null].filter(Boolean).join(' · ');
  const play = () => openPlayer(nav, session, playItem(c.title, c));
  const episode = c.label ? ' ' + shortEp(c.label) : '';
  // OK: Resume or Start over when there's a place to resume from, otherwise it plays. Holding OK: Go to title or Remove.
  // The remote's Play key still plays at once.
  const resumable = !!c.resume && !c.upNext;
  const ask = () =>
    nav.push(
      choiceScreen({
        title: c.title,
        message: c.episodeTitle || undefined,
        choices: [
          { label: 'Resume' + episode, onPick: play },
          { label: 'Start over', onPick: () => openPlayer(nav, session, Object.assign(playItem(c.title, c), { fromStart: true })) },
        ],
        hint: HOLD_HINT,
      }),
    );
  const more = () =>
    nav.push(
      choiceScreen({
        title: c.title,
        message: c.episodeTitle || undefined,
        choices: [
          { label: 'Go to title', onPick: () => nav.push(titleScreen(session, c.mediaId)) },
          { label: 'Remove from Continue watching', danger: true, onPick: () => {
              actions.refocus = { index: index, mediaId: c.mediaId };
              actions.run(nav, session, 'continue:' + c.mediaId, () =>
                session.send('DELETE', '/api/continue/' + c.mediaId).catch((e) => {
                  actions.refocus = null; // nothing was removed: no tile to hand the focus on from
                  throw e;
                }),
              );
            },
          },
        ],
      }),
    );
  return {
    key: c.kind + c.id,
    title: c.title,
    sub: sub,
    image: sized(c.still || c.backdrop || c.poster, c.still ? 'w300' : 'w780'),
    progress: !c.upNext && c.duration > 0 ? c.position / c.duration : undefined,
    onSelect: resumable ? ask : play,
    onPlay: play,
    onHold: more,
  };
}

interface HeroData {
  /** What the website shows above the title: Continue watching, Up next, New in your library, From your library. */
  kicker: string | null;
  title: string;
  mediaId: number;
  line: string;
  overview: string;
  image: string | null;
  play: PlayTarget | null;
}

const KICKER: Record<string, string> = { continue: 'Continue watching', upnext: 'Up next', pick: 'From your library', new: 'New in your library' };

function heroFrom(src: HomeTitle, play: PlayTarget | null, kicker: string | null): HeroData {
  const line = play
    ? [play.label ? shortEp(play.label) : null, play.resume && play.minutesLeft ? play.minutesLeft + ' min left' : null].filter(Boolean).join(' · ')
    : '';
  return { kicker: kicker, title: src.title, mediaId: src.mediaId, line: line, overview: src.overview, image: sized(src.backdrop || src.poster, 'w1280'), play: play };
}

/**
 * The banner's titles: the server's featured titles (the banner goes through them, like the website's), otherwise the
 * first Continue watching item, otherwise the newest.
 */
function pickHeroes(d: HomeData): HeroData[] {
  if (d.featured.length) return d.featured.map((f) => heroFrom(f, f.play, KICKER[f.reason] || null));
  if (d.continue.length) return [heroFrom(d.continue[0], d.continue[0], null)];
  if (d.recent.length) return [heroFrom(d.recent[0], d.recent[0].play, null)];
  return [];
}

function Banner({ heroes, index, session, box }: { heroes: HeroData[]; index: number; session: Session; box: RefObject<HTMLElement> }) {
  const nav = useNav();
  const hero = heroes[index];
  const p = hero.play;
  // The next title's picture loads while this one shows, so the change doesn't flash an empty banner.
  useEffect(() => {
    const next = heroes.length > 1 ? heroes[(index + 1) % heroes.length].image : null;
    if (next) new Image().src = next;
  }, [index, heroes.length]);
  return (
    <section class="banner" ref={box}>
      <div class="banner-media">
        {hero.image && <img class="banner-art" src={hero.image} alt="" />}
        <div class="banner-shade" />
      </div>
      <div class={bannerTextClass(hero.title)}>
        {hero.kicker && <p class="banner-kicker">{hero.kicker}</p>}
        <h1>{hero.title}</h1>
        {hero.line && <p class="banner-line">{hero.line}</p>}
        <p class="banner-overview">{hero.overview}</p>
        <div class="banner-buttons">
          {p && (
            <button data-focusable data-key="hero:play" class="btn btn-play" onClick={() => openPlayer(nav, session, playItem(hero.title, p))}>
              {p.resume ? 'Resume' : 'Play'}
            </button>
          )}
          <button data-focusable data-key="hero:details" class="btn btn-round" aria-label="More info" onClick={() => nav.push(titleScreen(session, hero.mediaId))}>
            i
          </button>
        </div>
        {heroes.length > 1 && (
          <div class="banner-dots">
            {heroes.map((h, i) => (
              <span key={h.mediaId + ':' + i} class={'banner-dot' + (i === index ? ' on' : '')} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** Home: a banner, then Continue watching, Recently added and one row per library. */
export function Home({ session, actions }: { session: Session; actions?: ActionState }) {
  const nav = useNav();
  const own = useRef<ActionState | null>(null);
  if (!own.current) own.current = actions || new ActionState();
  const act = own.current;
  const { data, error, retry, reload } = usePoll<HomeData>(session, '/api/home', () => 0);
  useActionState(act, reload);
  // A message about a failed removal goes with the next answer from the server.
  const seen = useRef<HomeData | null>(null);
  if (data && data !== seen.current) {
    if (seen.current) act.errors = {};
    seen.current = data;
  }
  const failed = Object.keys(act.errors).map((k) => act.errors[k]);
  // The tile that was removed held the focus: give it to the one that took its place (or the one before, at the end of the row).
  useLayoutEffect(() => {
    const want = act.refocus;
    const root = content.current;
    if (!want || !data || !root) return;
    if (data.continue.some((c) => c.mediaId === want.mediaId)) return; // an answer from before the removal
    act.refocus = null;
    const at = want.index;
    const screen = (root.closest('.screen-root') as HTMLElement | null) || root;
    if (screen.querySelector('.focused')) return;
    const n = data.continue.length;
    const el = (n ? root.querySelector<HTMLElement>('[data-key="continue:' + Math.min(at, n - 1) + '"]') : null) || root.querySelector<HTMLElement>('[data-focusable]');
    if (el) focusElement(el, screen);
  }, [data]);
  const content = useRef<HTMLDivElement>(null);
  useFocusWhenReady(content, !!data || !!error);

  const heroes = data ? pickHeroes(data) : [];
  const bannerBox = useRef<HTMLElement>(null);
  const { index } = useCarousel(heroes.length, bannerBox);
  const hero = heroes.length ? heroes[index] : null;
  useBannerScroll(content, heroes.length ? 1 : 0);
  const empty = !!data && !hero && !data.recent.length;
  return (
    <div class="browse">
      <Ambient src={hero ? sized(hero.image, 'w300') : null} />
      <TopBar session={session} active="home" over />
      <div class="browse-body" data-scroll-area ref={content}>
        {error && <LoadError message={error} onRetry={retry} />}
        {!data && !error && <p class="loading">Loading…</p>}
        {empty && <p class="loading">Nothing to watch yet. Add titles from the Foxbloom website.</p>}
        {failed.map((e, i) => (
          <p key={i} class="error">
            {e}
          </p>
        ))}
        {hero && <Banner heroes={heroes} index={index} session={session} box={bannerBox} />}
        {data && data.continue.length > 0 && <PosterRow rowId="continue" title="Continue watching" wide tiles={data.continue.map((c, i) => continueTile(nav, session, act, c, i))} />}
        {data && data.recent.length > 0 && <PosterRow rowId="recent" title="Recently added" tiles={data.recent.map((t) => posterTile(nav, session, t))} />}
        {data &&
          TYPES.map((type) =>
            data.libraries[type].length ? <PosterRow key={type} rowId={type} title={TYPE_LABEL[type]} tiles={data.libraries[type].map((t) => posterTile(nav, session, t))} /> : null,
          )}
      </div>
    </div>
  );
}
