import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { focusElement } from '../focus';
import { markSignedOut } from '../profiles';
import { androidBridge } from '../platform';
import { keyFromEvent, type Key } from '../remote';
import type { Session } from '../session';
import type { PlayExtras, PlayInfo, PlayItem, Segment, Trickplay } from '../types';
import { getPref, QUALITIES, setPref, type Quality } from '../prefs';
import { androidPlayer } from '../player/android';
import { avPlayer, hasAvPlay } from '../player/avplay';
import { html5Player } from '../player/html5';
import { cueAt, parseSrt, type Cue } from '../player/srt';
import { pickSubtitle, textSubtitles, trackName } from '../player/tracks';
import type { TvPlayer } from '../player/types';
import { usePlayback, type Playback } from '../player/usePlayback';
import { useStyledSubtitles } from '../player/styled/useStyledSubtitles';
import type { PartyBinding } from '../party/binding';
import { waitingLabel, type ClientCommand } from '../party/protocol';
import { READY_AHEAD_STEPS, readyAhead, recordStall } from '../party/readiness';
import { correction, expectedPosition } from '../party/sync';
import { partyScreen } from '../party/Party';
import { profilesScreen } from './Profiles';
import { LoadError, useLoad } from './useLoad';

export const defaultPlayer = (): TvPlayer => {
  const bridge = androidBridge();
  return bridge ? androidPlayer(bridge) : hasAvPlay() ? avPlayer() : html5Player();
};

export function playerScreen(session: Session, item: PlayItem, makePlayer: () => TvPlayer = defaultPlayer): Screen {
  return { name: 'player', render: () => <Player key={item.kind + item.id} session={session} item={item} makePlayer={makePlayer} /> };
}

const HIDE_MS = 5000;
const STEP = 10;
const HELD_STEP = 30;
/** Keydowns of the same key closer together than this are the key being held (Tizen doesn't always set `repeat`). */
const HELD_MS = 250;
/** Seeks wait until the arrows rest, so holding them doesn't restart a conversion for every step. */
const SEEK_SETTLE_MS = 600;
const COUNTDOWN = 10;
/** How often to ask for intro/credits and thumbnails the server is still making, and for how long (like the website). */
const EXTRAS_EVERY_MS = 5000;
const EXTRAS_TRIES = 120;
/** A jump you made yourself this recently means you want to watch that part: auto-skip leaves it alone. */
const OWN_SEEK_MS = 2500;
const NOTE_MS = 5000;
/** A paused party video this far (s) from the party's position is moved to it (a TV jump is slow, so not for small gaps). */
const PARTY_PAUSED_TOLERANCE = 2;
/** After our own jump, drift is not judged again for this long (ms); it doubles (up to the max) while jumps keep missing. */
const PARTY_SETTLE_MS = 3000;
const PARTY_SETTLE_MAX_MS = 12000;
/** A TV's jump lands this late (s, at most) and so aims that far ahead the next time. */
const PARTY_LAG_MAX = 5;
/** A stall that began after our own jump is the jump's rebuffer, and is not reported for this long (ms). */
const PARTY_JUMP_STALL_MS = 5000;
/** How often the party's position and the video are compared (ms). */
const PARTY_TICK_MS = 500;
const QUALITY_LABEL: Record<Quality, string> = { auto: 'Auto', original: 'Original', '1080': '1080p', '720': '720p', '480': '480p' };

const two = (n: number) => (n < 10 ? '0' : '') + n;
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? h + ':' + two(m) + ':' + two(s % 60) : m + ':' + two(s % 60);
}

/** Plays one title. Loads what to play, then hands over to Playing. */
export function Player({ session, item, makePlayer }: { session: Session; item: PlayItem; makePlayer: () => TvPlayer }) {
  const info = useLoad<PlayInfo>(session, '/api/play/' + item.kind + '/' + item.id + '/info');
  if (info.error) {
    return (
      <div class="player player-msg">
        <LoadError message={info.error} onRetry={info.retry} />
      </div>
    );
  }
  if (!info.data) {
    return (
      <div class="player player-msg">
        <p class="loading">Loading…</p>
      </div>
    );
  }
  return <Playing session={session} item={item} info={info.data} makePlayer={makePlayer} />;
}

/** The text subtitle track `order` as cues (fetched as SRT with the stream token); [] while loading or off. */
function useSubtitles(session: Session, info: PlayInfo, order: number | null, streamToken: string | null): Cue[] {
  const [cues, setCues] = useState<Cue[]>([]);
  const ready = streamToken !== null;
  useEffect(() => {
    setCues([]);
    if (order === null || !ready) return;
    let live = true;
    const path = '/api/play/' + info.kind + '/' + info.id + '/subtitle/' + order + '?format=srt';
    session
      .fetchFn(session.streamUrl(path, streamToken || undefined))
      .then((res) => (res.ok ? res.text() : ''))
      .then(
        (text) => live && setCues(parseSrt(text)),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [order, ready]);
  return cues;
}

const pct = (t: number, d: number) => (d > 0 ? Math.min(100, Math.max(0, (t / d) * 100)) : 0) + '%';

function SegmentMark({ seg, duration, kind }: { seg: Segment | undefined; duration: number; kind: string }) {
  if (!seg || duration <= 0) return null;
  return <div class={'player-seg ' + kind} style={{ left: pct(seg.start, duration), width: pct(seg.end - seg.start, duration) }} />;
}

/** The thumbnail of moment `t`, above the bar while you move through the video (cut from its sheet image). */
function Preview({ tp, t, duration, sheetUrl }: { tp: Trickplay; t: number; duration: number; sheetUrl: (sheet: number) => string }) {
  const perSheet = tp.columns * tp.rows;
  const i = Math.min(Math.max(0, Math.floor(t / tp.interval)), Math.max(0, tp.count - 1));
  const inSheet = i % perSheet;
  const style = {
    left: pct(t, duration),
    width: tp.width + 'px',
    height: tp.height + 'px',
    marginLeft: -tp.width / 2 + 'px',
    backgroundImage: 'url("' + sheetUrl(Math.floor(i / perSheet)) + '")',
    backgroundPosition: -(inSheet % tp.columns) * tp.width + 'px ' + -Math.floor(inSheet / tp.columns) * tp.height + 'px',
  };
  return (
    <div class="player-preview" style={style}>
      <span>{clock(t)}</span>
    </div>
  );
}

interface PartyActions {
  /** In a party: Invite / Leave / End (host). Otherwise Watch together. */
  party: PartyBinding | undefined;
  onInvite: () => void;
  onLeave: () => void;
  onEnd: () => void;
  onStart: () => void;
  starting: boolean;
}

function TracksMenu({ info, pb, subtitle, onAudio, onSubtitle, onQuality, autoSkip, onAutoSkip, pa }: { info: PlayInfo; pb: Playback; subtitle: number | null; onAudio: (o: number) => void; onSubtitle: (o: number | null) => void; onQuality: (q: Quality) => void; autoSkip: boolean; onAutoSkip: () => void; pa: PartyActions }) {
  const subs = textSubtitles(info);
  return (
    <div class="player-menu">
      <div class="player-menu-col">
        <h2>Audio</h2>
        {info.audio.length ? (
          info.audio.map((a, i) => (
            <button key={a.order} data-focusable data-key={'audio:' + a.order} class={'menu-option' + (a.order === pb.audio ? ' on' : '')} onClick={() => onAudio(a.order)}>
              {trackName(a, i)}
            </button>
          ))
        ) : (
          <p>No audio tracks</p>
        )}
      </div>
      <div class="player-menu-col">
        <h2>Subtitles</h2>
        <button data-focusable data-key="sub:off" class={'menu-option' + (subtitle === null ? ' on' : '')} onClick={() => onSubtitle(null)}>
          Off
        </button>
        {subs.map((s, i) => (
          <button key={s.order} data-focusable data-key={'sub:' + s.order} class={'menu-option' + (s.order === subtitle ? ' on' : '')} onClick={() => onSubtitle(s.order)}>
            {trackName(s, i) + (s.forced ? ' · Forced' : '')}
          </button>
        ))}
      </div>
      <div class="player-menu-col">
        <h2>Quality</h2>
        {QUALITIES.map((q) => (
          <button key={q} data-focusable data-key={'quality:' + q} class={'menu-option' + (q === pb.quality ? ' on' : '')} onClick={() => onQuality(q)}>
            {QUALITY_LABEL[q]}
          </button>
        ))}
        {!pa.party && (
          <>
            <h2 class="menu-gap">Skipping</h2>
            <button data-focusable data-key="autoskip" class={'menu-option' + (autoSkip ? ' on' : '')} onClick={onAutoSkip}>
              <span class="chip-box" />
              {'Auto-skip intros & credits: ' + (autoSkip ? 'On' : 'Off')}
            </button>
          </>
        )}
        <h2 class="menu-gap">Watch party</h2>
        {pa.party ? (
          <>
            <button data-focusable data-key="party:invite" class="menu-option" onClick={pa.onInvite}>
              Invite
            </button>
            <button data-focusable data-key="party:leave" class="menu-option" onClick={pa.onLeave}>
              Leave party
            </button>
            {pa.party.isHost && (
              <button data-focusable data-key="party:end" class="menu-option" onClick={pa.onEnd}>
                End party
              </button>
            )}
          </>
        ) : (
          <button data-focusable data-key="party:start" class="menu-option" onClick={pa.onStart}>
            {pa.starting ? 'Starting…' : 'Watch together'}
          </button>
        )}
      </div>
    </div>
  );
}

/** The player for one title, in a watch party when `party` is given (the party then decides play, pause and position). */
export function Playing({ session, item, info, makePlayer, party }: { session: Session; item: PlayItem; info: PlayInfo; makePlayer: () => TvPlayer; party?: PartyBinding }) {
  const nav = useNav();
  // A party starts where the party is, paused: its state says when to play.
  const first = useRef<{ at: number; play: boolean } | undefined>(undefined);
  if (!party && item.fromStart && !first.current) first.current = { at: 0, play: true };
  if (party && !first.current) first.current = { at: Math.min(Math.max(0, expectedPosition(party.state, party.clock.now())), Math.max(0, info.duration - 0.5)), play: false };
  const pb = usePlayback(
    session,
    info,
    makePlayer,
    () => {
      markSignedOut(session.profile.userId);
      nav.reset([profilesScreen(session.fetchFn)]);
    },
    first.current,
  );
  const [subtitle, setSubtitle] = useState<number | null>(() => pickSubtitle(info, pb.audio));
  const cues = useSubtitles(session, info, subtitle, pb.streamToken);
  // In the Android app text subtitles are drawn styled (as on the website); the plain text stays until they have drawn.
  const bridge = androidBridge();
  const styledHost = useRef<HTMLDivElement>(null);
  const styled = useStyledSubtitles({ session: session, info: info, order: subtitle, streamToken: pb.streamToken, pb: pb, host: styledHost, bridge: bridge });
  const [controls, setControls] = useState(true);
  const [menu, setMenu] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const timers = useRef({ hide: 0, scrub: 0, release: 0 });
  const lastKey = useRef<{ key: Key | null; at: number }>({ key: null, at: 0 });

  const uid = session.profile.userId;
  const base = '/api/play/' + info.kind + '/' + info.id;
  const [autoSkip, setAutoSkip] = useState(() => !!getPref(uid, 'autoSkip'));
  const [note, setNote] = useState<string | null>(null);
  const lastOwnSeek = useRef(0);
  const skipped = useRef<Record<string, boolean>>({});

  // Intro/credits and thumbnails the server is still making arrive later: ask again every few seconds for a while.
  const [extras, setExtras] = useState<PlayExtras>({ segments: info.segments, trickplay: info.trickplay || null });
  useEffect(() => {
    if (extras.trickplay && extras.segments.intro) return;
    let tries = 0;
    const id = window.setInterval(() => {
      if (++tries > EXTRAS_TRIES) return window.clearInterval(id);
      session.get<PlayExtras>(base + '/extras').then(
        (x) => {
          if (!x) return;
          setExtras({ segments: x.segments || {}, trickplay: x.trickplay || null });
          if (x.trickplay && x.segments && x.segments.intro) window.clearInterval(id);
        },
        () => {},
      );
    }, EXTRAS_EVERY_MS);
    return () => window.clearInterval(id);
  }, []);

  const duration = pb.duration;

  // ---- Watch party ----
  // The party (server) owns play, pause and position. The controls send commands; what the party pushes is applied here with
  // the player's own play, pause and jump (the TV can't change speed, so a TV that drifts jumps).
  const partyRef = useRef(party);
  partyRef.current = party;
  const pbRef = useRef(pb);
  pbRef.current = pb;
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [starting, setStarting] = useState(false);
  const pr = useRef({
    lastSeek: 0,
    playTimer: 0,
    /** This stream has not told the party it can play yet (after each start, and after reporting a stall). */
    needReady: true,
    /** We told the party we're buffering and haven't said we're ready since. */
    bufferingSent: false,
    stallSince: 0,
    readySince: 0,
    stalls: [] as number[],
    playOnReady: !!(party && party.playOnReady),
    sentSeek: false,
    /** How far (s) behind a jump of ours lands once it has settled: the next jump aims that far ahead. */
    lag: 0,
    /** How long (ms) to leave the video alone after a jump of ours: longer while jumps keep missing. */
    settleMs: PARTY_SETTLE_MS,
    /** Jumps in a row that did not bring the video within a second of the party. */
    missed: 0,
    /** The last jump of ours, until it has been measured (only a jump that went on playing says how late it lands). */
    jump: null as { running: boolean } | null,
    /** When the current buffering began (0 when not buffering). */
    bufSince: 0,
    /** A restart of an ended stream has been asked for and the phase has not changed yet. */
    restarting: false,
    restartedFor: -1,
    /** The party state last pushed (position, time, playing), to tell a real seek or play/pause from a repeat. */
    pushed: null as { playing: boolean; position: number; at: number } | null,
  }).current;

  const send = (cmd: ClientCommand): boolean => {
    const p = partyRef.current;
    if (!p) return false;
    const ok = p.send(cmd);
    if (!ok) setNote('Not connected to the watch party');
    return ok;
  };
  /** Play, pause and jump: the party's commands in a party, the player's own otherwise. */
  const act = {
    play: () => (partyRef.current ? void send({ t: 'play' }) : pb.play()),
    pause: () => (partyRef.current ? void send({ t: 'pause' }) : pb.pause()),
    toggle: () => {
      const p = partyRef.current;
      if (p) send({ t: p.state.playing ? 'pause' : 'play' });
      else pb.toggle();
    },
    seek: (to: number) => {
      if (partyRef.current) {
        pr.sentSeek = true;
        send({ t: 'seek', p: to });
      } else pb.seek(to);
    },
  };

  /** Where the party is now (s). */
  const partyPosition = (p: PartyBinding) => (p.state.playing ? expectedPosition(p.state, p.clock.now()) : p.state.position);
  /** The party is at the end of this video (a second or less from it). */
  const partyAtEnd = (p: PartyBinding) => {
    const b = pbRef.current;
    // Where this stream really ended (a converted stream can end a second or two short of the probed length).
    // Only trusted within 5 s of the length: a file or conversion cut minutes short must not move the whole party on.
    const stop = b.phase === 'ended' && b.endedAt > 0 ? Math.max(duration - 5, Math.min(duration, b.endedAt) - 2) : duration;
    return partyPosition(p) >= Math.min(duration - 1, stop);
  };
  /** Where the video is right now, from the player itself (the number the screen shows is up to 250 ms old, and frozen while paused). */
  const liveTime = (b: Playback) => b.liveTime();
  /**
   * Our own jump to where the party is (`want`). A playing video lands late and then plays on, so it aims `lag` seconds ahead;
   * `running` says whether the video plays on straight after.
   */
  const jumpTo = (b: Playback, want: number, running: boolean) => {
    const end = Math.max(0, duration - 0.5);
    const lead = running ? pr.lag : 0;
    pr.lastSeek = Date.now();
    pr.jump = { running: running };
    // Already out of data when we jump: this buffering is the jump's too (it gets the same excuse as a fresh one).
    if (b.buffering) pr.bufSince = pr.lastSeek;
    b.seek(Math.min(end, want + lead), lead);
  };
  /** The video ended while the party plays on earlier in it: starts the stream again where the party is. */
  const resumeEnded = (p: PartyBinding, b: Playback) => {
    if (pr.restarting || pr.restartedFor === p.state.version || partyAtEnd(p)) return;
    pr.restarting = true;
    pr.restartedFor = p.state.version; // one restart for each state the party pushes (a rebroadcast keeps its version)
    setCountdown(null);
    b.restartAt(Math.min(partyPosition(p), Math.max(0, duration - 0.5)), false);
  };

  /** Makes the video match the party's state: play or pause, and the position when it's off by more than a jump is worth. */
  const applyParty = (fresh: boolean = false) => {
    const p = partyRef.current;
    const b = pbRef.current;
    if (!p) return;
    if (p.title.kind !== info.kind || p.title.id !== info.id) return; // the next title: the party screen swaps the player
    if (b.phase === 'ended') return resumeEnded(p, b);
    if (b.phase !== 'playing') return;
    window.clearTimeout(pr.playTimer);
    const s = p.state;
    const now = p.clock.now();
    const end = Math.max(0, duration - 0.5);
    const at = liveTime(b);
    if (!s.playing) {
      if (Math.abs(at - Math.min(s.position, end)) > PARTY_PAUSED_TOLERANCE) jumpTo(b, Math.min(s.position, end), false);
      if (b.playing) b.pause();
      return;
    }
    const target = expectedPosition(s, now);
    if (target >= end) return; // the party is past the end: this video finishes (or stays finished)
    const delay = s.at - now;
    const aim = delay > 0 ? s.position : target;
    // Just after a jump of ours the position is not judged again (the tick keeps a playing video in step).
    if (Math.abs(at - aim) > 1 && (fresh || !b.playing || Date.now() - pr.lastSeek > pr.settleMs)) jumpTo(b, aim, delay <= 0);
    if (delay > 0) {
      // Everyone starts on the same server instant.
      if (b.playing) b.pause();
      pr.playTimer = window.setTimeout(() => {
        if (partyRef.current && partyRef.current.state === s && !pbRef.current.playing) pbRef.current.play();
      }, delay);
    } else if (!b.playing) b.play();
  };

  /** Tells the party this stream is out of data (a stall) or can play (ready). */
  const checkReady = (p: PartyBinding, b: Playback) => {
    const at = Date.now();
    if (b.buffering) {
      pr.readySince = 0;
      if (!pr.bufSince) pr.bufSince = at;
      // Out of data while playing for over 300 ms: hold the party. Not for the rebuffer of a jump of ours (a TV's jump lands
      // seconds late): that is excused until it ends, or for 5 s. Buffering that was already going on when we jumped is not.
      const ownJump = pr.lastSeek > 0 && at - pr.lastSeek <= PARTY_JUMP_STALL_MS && (pr.bufSince >= pr.lastSeek || at - pr.lastSeek <= 1000);
      if (!pr.needReady && !pr.bufferingSent && p.state.playing && b.playing) {
        if (!pr.stallSince) pr.stallSince = at;
        if (at - pr.stallSince > 300 && !ownJump && p.send({ t: 'buffering', on: true })) {
          pr.bufferingSent = true;
          pr.needReady = true;
          pr.stalls = recordStall(pr.stalls, at);
        }
      }
      return;
    }
    pr.bufSince = 0;
    pr.stallSince = 0;
    if (!pr.needReady) return;
    if (!pr.readySince) pr.readySince = at;
    // A TV can't see how much is buffered: after repeated stalls it waits as long as the website's bigger cushion would take.
    if (at - pr.readySince < (readyAhead(pr.stalls, at) - READY_AHEAD_STEPS[0]) * 1000) return;
    if (!p.send({ t: 'buffering', on: false })) return; // not connected: tried again on the next turn
    pr.needReady = false;
    pr.bufferingSent = false;
    // Started a party while the video was playing: play once this stream is first ready.
    if (pr.playOnReady) {
      pr.playOnReady = false;
      if (!p.state.playing) p.send({ t: 'play' });
    }
  };
  const partyTick = () => {
    const p = partyRef.current;
    const b = pbRef.current;
    if (!p) return;
    if (b.phase === 'ended') {
      if (p.title.kind === info.kind && p.title.id === info.id) resumeEnded(p, b);
      return;
    }
    if (b.phase !== 'playing') return;
    checkReady(p, b);
    const s = p.state;
    const settled = Date.now() - pr.lastSeek > pr.settleMs;
    const at = liveTime(b);
    if (!s.playing) {
      pr.jump = null;
      if (b.playing || (settled && Math.abs(at - s.position) > PARTY_PAUSED_TOLERANCE)) applyParty();
      return;
    }
    const now = p.clock.now();
    if (now < s.at) {
      pr.jump = null;
      return; // a scheduled start hasn't come yet
    }
    const expected = expectedPosition(s, now);
    if (expected >= duration - 0.5) return;
    if (!b.playing) {
      pr.jump = null;
      if (settled || !pr.lastSeek) applyParty();
      return;
    }
    // Not while loading or just after a jump of ours: another jump would only add to the wait.
    if (b.buffering || !settled) return;
    // The last jump has settled: how far behind did it land? The next jump aims that far ahead (a TV's jump lands seconds late,
    // and chasing it with plain jumps never ends). Jumps that keep missing make the wait before the next one longer.
    if (pr.jump) {
      if (pr.jump.running) {
        const behind = expected - at;
        pr.lag = Math.min(PARTY_LAG_MAX, Math.max(0, pr.lag + behind));
        if (Math.abs(behind) > 1) {
          pr.missed++;
          if (pr.missed >= 2) pr.settleMs = Math.min(PARTY_SETTLE_MAX_MS, pr.settleMs * 2);
        } else {
          pr.missed = 0;
          pr.settleMs = PARTY_SETTLE_MS;
        }
      }
      pr.jump = null;
      // Missed twice or more: the wait before the next jump is longer now, counted from the last jump.
      if (Date.now() - pr.lastSeek <= pr.settleMs) return;
    }
    const c = correction(at, expected, 1);
    if (c.kind === 'jump') jumpTo(b, c.to, true);
  };
  const tickRef = useRef(partyTick);
  tickRef.current = partyTick;
  const inParty = !!party;
  useEffect(() => {
    if (!inParty) return;
    const id = window.setInterval(() => tickRef.current(), PARTY_TICK_MS);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(pr.playTimer);
    };
  }, [inParty]);
  // Each pushed state is applied once, and so is a stream becoming ready to play.
  useEffect(() => {
    if (!party) return;
    // A real seek or play/pause by someone (the state's position, start instant or playing changed) is followed at once, whatever
    // wait the missed jumps left: that wait is about a TV that lands late, not about a party that moved.
    const st = party.state;
    const was = pr.pushed;
    const fresh = !!was && (was.playing !== st.playing || was.position !== st.position || was.at !== st.at);
    pr.pushed = { playing: st.playing, position: st.position, at: st.at };
    if (fresh) {
      pr.missed = 0;
      pr.settleMs = PARTY_SETTLE_MS;
      pr.jump = null;
    }
    applyParty(fresh);
    if (pr.sentSeek) {
      pr.sentSeek = false;
      setScrub(null); // the bar was held at the chosen time until the party answered
    }
  }, [party && party.state, pb.phase]);
  // A restarted stream tells the party again when it can play.
  useEffect(() => {
    if (pb.phase !== 'ended') pr.restarting = false;
    if (party && pb.phase === 'starting') {
      pr.needReady = true;
      pr.readySince = 0;
    }
  }, [pb.phase]);
  // After a reconnect the server has forgotten that we were buffering.
  useEffect(() => {
    if (party && party.connection > 1 && pr.bufferingSent) party.send({ t: 'buffering', on: true });
  }, [party && party.connection]);

  const startParty = () => {
    if (starting) return;
    setStarting(true);
    session.send<{ id: string }>('POST', '/api/party', { kind: info.kind, id: info.id, position: pb.time }).then(
      (r) => nav.replace(partyScreen(session, r.id, { invite: true, play: pb.playing }, makePlayer)),
      (e) => {
        setStarting(false);
        setNote(e && e.message ? e.message : 'Something went wrong, try again');
      },
    );
  };
  const t = scrub !== null ? scrub : pb.time;
  const intro = extras.segments.intro;
  const credits = extras.segments.credits;
  // Where the video really is (not where you're moving the bar to): passing through an intro shows no Skip button.
  const inIntro = !!intro && pb.time >= intro.start && pb.time < intro.end - 1;
  const inCredits = !!credits && pb.time >= credits.start && pb.time < credits.end - 1;
  const inviting = !!(party && party.inviting);
  const skip = pb.phase === 'playing' && countdown === null && !menu && !confirmEnd && !inviting && scrub === null && (inIntro || inCredits) ? (inIntro ? 'Skip intro' : info.next ? 'Next episode' : 'Skip credits') : null;
  const askingNext = countdown !== null && !!info.next;

  const goNext = () => {
    if (party) {
      if (info.next) send({ t: 'next', from: info.id }); // everyone moves to the next title together
      return;
    }
    if (info.next) nav.replace(playerScreen(session, { kind: 'episode', id: info.next.id, title: item.title, label: info.next.label }, makePlayer));
  };
  const doSkip = () => {
    lastOwnSeek.current = Date.now();
    if (inIntro) act.seek(intro!.end);
    else if (info.next) goNext();
    else if (credits) act.seek(credits.end);
  };

  // The page has to be see-through where the video is: AVPlay draws it under the web page.
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add('video-on');
    return () => {
      html.classList.remove('video-on');
      window.clearTimeout(timers.current.hide);
      window.clearTimeout(timers.current.scrub);
      window.clearTimeout(timers.current.release);
    };
  }, []);

  // Auto-skip (when turned on): reaching an intro or the credits skips it, once each. A part you jumped into yourself
  // is left to play, and the credits of an episode with a next one go straight to it.
  useEffect(() => {
    if (party || !autoSkip || !pb.playing || pb.phase !== 'playing' || countdown !== null || scrub !== null) return;
    const seg = inIntro ? intro! : inCredits ? credits! : null;
    if (!seg) return;
    const k = (inIntro ? 'intro:' : 'credits:') + seg.start;
    if (skipped.current[k]) return;
    skipped.current[k] = true;
    if (Date.now() - lastOwnSeek.current < OWN_SEEK_MS) return;
    if (!inIntro && info.next) return goNext();
    pb.seek(seg.end);
    setNote(inIntro ? 'Skipped the intro' : 'Skipped the credits');
  });
  useEffect(() => {
    if (pb.seekRefused) setNote('This TV couldn’t jump in this video');
  }, [pb.seekRefused]);
  useEffect(() => {
    if (!note) return;
    const id = window.setTimeout(() => setNote(null), NOTE_MS);
    return () => window.clearTimeout(id);
  }, [note]);

  // "Up next" when an episode ends, counting down to playing it.
  // In a party only when the party is at the end too: if it plays on earlier in the video, the stream restarts there instead.
  useEffect(() => {
    if (pb.phase === 'ended' && info.next && (!party || partyAtEnd(party))) setCountdown(COUNTDOWN);
  }, [pb.phase]);
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      // The party moves on to the next title only from its own end, and while it plays.
      if (party && !(party.state.playing && partyAtEnd(party))) setCountdown(null);
      else goNext();
      return;
    }
    const id = window.setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [countdown]);

  // The controls hide a few seconds after the last key while playing.
  const state = useRef({ playing: pb.playing, menu: menu });
  state.current = { playing: pb.playing, menu: menu };
  const poke = () => {
    setControls(true);
    window.clearTimeout(timers.current.hide);
    timers.current.hide = window.setTimeout(() => {
      if (state.current.playing && !state.current.menu) setControls(false);
    }, HIDE_MS);
  };
  useEffect(() => {
    if (pb.playing) poke();
    else setControls(true);
  }, [pb.playing]);

  // Where the focus ring goes: the dialog's first button, the menu's current choice, the Skip button while it shows, else the bar.
  // Not to Skip while you're moving through the video on the bar (you landed there yourself and may keep going).
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    if (party && party.inviting) return; // the Invite panel takes the focus
    const sr = (el.closest('.screen-root') as HTMLElement | null) || el;
    const seeking = Date.now() - lastOwnSeek.current < OWN_SEEK_MS && !!el.querySelector('.player-bar.focused');
    const target =
      el.querySelector<HTMLElement>('.player-dialog [data-focusable]') ||
      el.querySelector<HTMLElement>('.player-menu .menu-option.on') ||
      el.querySelector<HTMLElement>('.player-menu [data-focusable]') ||
      (seeking ? null : el.querySelector<HTMLElement>('.player-skip')) ||
      el.querySelector<HTMLElement>('.player-bar');
    // The focus is on the invite card (reached with Up): a change of phase leaves it there. A dialog or the menu still takes it.
    const onCard = !!el.ownerDocument.querySelector('.invite-popup .focused');
    if (onCard && target && (target.classList.contains('player-bar') || target.classList.contains('player-skip'))) return;
    if (target && !target.classList.contains('focused')) focusElement(target, sr);
  }, [pb.phase, menu, askingNext, skip !== null, confirmEnd, !!(party && party.inviting)]);

  const seekBy = (d: number) => {
    lastOwnSeek.current = Date.now();
    const from = scrub !== null ? scrub : pb.time;
    const to = Math.min(Math.max(0, from + d), Math.max(0, duration - 0.5));
    setScrub(to);
    window.clearTimeout(timers.current.scrub);
    window.clearTimeout(timers.current.release);
    timers.current.scrub = window.setTimeout(() => {
      act.seek(to);
      // In a party the bar stays on the chosen time until the party answers (or a few seconds pass).
      if (!partyRef.current) setScrub(null);
      else timers.current.release = window.setTimeout(() => setScrub((s) => (s === to ? null : s)), PARTY_SETTLE_MS);
    }, SEEK_SETTLE_MS);
  };

  /** The player's own keys; returns false for the ones App should handle (moving the focus ring, OK, Back to leave). */
  const onKey = (key: Key, e: KeyboardEvent): boolean => {
    const now = Date.now();
    const held = !!e.repeat || (lastKey.current.key === key && now - lastKey.current.at < HELD_MS);
    lastKey.current = { key: key, at: now };
    if (pb.phase === 'failed' || pb.phase === 'starting') return false;
    if (party && party.inviting) return false; // the Invite panel has the keys
    const hidden = !controls;
    poke();
    // The focus is on the invite popup (it was reached with Up): its buttons keep these keys, the video neither seeks nor skips.
    if ((key === 'left' || key === 'right' || key === 'ok' || key === 'up' || key === 'down') && document.querySelector('.invite-popup .focused')) return false;
    if (key === 'back') {
      if (confirmEnd) {
        setConfirmEnd(false);
        return true;
      }
      if (!menu) return false; // App leaves the screen; leaving saves the progress
      setMenu(false);
      return true;
    }
    if (key === 'play' || key === 'pause' || key === 'playpause') {
      if (key === 'play') act.play();
      else if (key === 'pause') act.pause();
      else act.toggle();
      return true;
    }
    if (menu || askingNext || confirmEnd) return false;
    if (key === 'ff' || key === 'rw') {
      seekBy(key === 'ff' ? HELD_STEP : -HELD_STEP);
      return true;
    }
    const el = root.current;
    const onBar = hidden || !!(el && el.querySelector('.player-bar.focused'));
    if ((key === 'left' || key === 'right') && onBar) {
      const step = held ? HELD_STEP : STEP;
      seekBy(key === 'right' ? step : -step);
      return true;
    }
    if (key === 'ok' && hidden) {
      if (skip) doSkip();
      return true;
    }
    return !!hidden && (key === 'up' || key === 'down');
  };
  const handler = useRef(onKey);
  handler.current = onKey;
  useEffect(() => {
    // Capture phase, so these keys are handled here before App's own listener sees them.
    const listen = (e: KeyboardEvent) => {
      const k = keyFromEvent(e);
      if (k && handler.current(k.key, e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', listen, true);
    return () => window.removeEventListener('keydown', listen, true);
  }, []);

  const openInvite = () => {
    setMenu(false);
    if (party) party.onInvite();
  };
  const leaveParty = () => {
    setMenu(false);
    if (party) party.onLeave();
  };
  const endParty = () => {
    setMenu(false);
    setConfirmEnd(true);
  };
  const chooseAudio = (o: number) => {
    pb.chooseAudio(o);
    setMenu(false);
  };
  const chooseSubtitle = (o: number | null) => {
    setSubtitle(o);
    setMenu(false);
  };
  const chooseQuality = (q: Quality) => {
    pb.chooseQuality(q);
    setMenu(false);
  };
  const toggleAutoSkip = () => {
    setPref(uid, 'autoSkip', !autoSkip);
    setAutoSkip(!autoSkip);
  };
  const sheetUrl = (sheet: number) => {
    try {
      return session.streamUrl(base + '/trickplay/' + sheet + '.jpg', pb.streamToken || undefined);
    } catch (_e) {
      return '';
    }
  };
  const line = pb.phase === 'playing' || pb.phase === 'ended' ? cueAt(cues, pb.time) : '';
  const showBar = controls && !menu && !askingNext && !confirmEnd && pb.phase !== 'failed';

  return (
    <div class={'player' + (showBar ? '' : ' hide-controls')} ref={root}>
      {bridge && <div class="player-styled-host" ref={styledHost} />}
      {line && !styled.drawing && <div class={'player-subs' + (showBar ? ' raised' : '')}>{line}</div>}
      {pb.buffering && pb.phase !== 'failed' && <div class="player-spinner" />}

      {pb.phase === 'failed' ? (
        <div class="dialog player-dialog">
          <h2>{pb.error}</h2>
          <div class="row">
            {pb.canRetry && (
              <button data-focusable data-key="retry" class="btn" onClick={pb.retry}>
                Try again
              </button>
            )}
            <button data-focusable data-key="back" class="btn" onClick={() => nav.pop()}>
              Back
            </button>
          </div>
        </div>
      ) : askingNext ? (
        <div class="dialog player-dialog">
          <h2>{'Up next: ' + info.next!.label}</h2>
          <div class="row">
            <button data-focusable data-key="next-now" class="btn" onClick={goNext}>
              {'Play now (' + countdown + ')'}
            </button>
            <button data-focusable data-key="next-cancel" class="btn" onClick={() => setCountdown(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : confirmEnd ? (
        <div class="dialog player-dialog">
          <h2>End the party for everyone?</h2>
          <div class="row">
            <button data-focusable data-key="end-keep" class="btn" onClick={() => setConfirmEnd(false)}>
              Keep watching
            </button>
            <button
              data-focusable
              data-key="end-now"
              class="btn danger"
              onClick={() => {
                setConfirmEnd(false);
                if (party) party.onEnd();
              }}
            >
              End party
            </button>
          </div>
        </div>
      ) : menu ? (
        <TracksMenu info={info} pb={pb} subtitle={subtitle} onAudio={chooseAudio} onSubtitle={chooseSubtitle} onQuality={chooseQuality} autoSkip={autoSkip} onAutoSkip={toggleAutoSkip} pa={{ party: party, onInvite: openInvite, onLeave: leaveParty, onEnd: endParty, onStart: startParty, starting: starting }} />
      ) : null}

      {party && (party.status === 'reconnecting' || party.waitingFor.length > 0) && (
        <div class="player-party-status" role="status">
          {party.status === 'reconnecting' ? 'Reconnecting…' : waitingLabel(party.waitingFor)}
        </div>
      )}
      {note && <div class="player-note">{note}</div>}
      {skip && (
        <button data-focusable data-key="skip" class="btn player-skip" onClick={doSkip}>
          {skip}
        </button>
      )}

      {!menu && !askingNext && !confirmEnd && !inviting && pb.phase !== 'failed' && (
        <div class="player-bottom">
          <div class="player-titles">
            <h2>{info.title}</h2>
            {info.subtitle && <p>{info.subtitle}</p>}
            {party && <p class="player-party">{party.members.filter((m) => m.connected).length + ' watching'}</p>}
          </div>
          <div class="player-bar-row">
            <span class="player-clock">{clock(t)}</span>
            <div data-focusable data-key="bar" class="player-bar" onClick={act.toggle}>
              <SegmentMark seg={intro} duration={duration} kind="intro" />
              <SegmentMark seg={credits} duration={duration} kind="credits" />
              <div class="player-fill" style={{ width: pct(t, duration) }} />
              <div class="player-knob" style={{ left: pct(t, duration) }} />
              {scrub !== null && extras.trickplay && <Preview tp={extras.trickplay} t={scrub} duration={duration} sheetUrl={sheetUrl} />}
            </div>
            <span class="player-clock">{clock(duration)}</span>
          </div>
          <div class="row player-buttons">
            <button data-focusable data-key="playpause" class="btn" onClick={act.toggle}>
              {(party ? party.state.playing : pb.playing) ? 'Pause' : 'Play'}
            </button>
            <button data-focusable data-key="tracks" class="btn" onClick={() => setMenu(true)}>
              Settings
            </button>
            {info.next && (
              <button data-focusable data-key="next" class="btn" onClick={goNext}>
                Next episode
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
