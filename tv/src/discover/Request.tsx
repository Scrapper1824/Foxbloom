import { useEffect, useRef, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { TopBar } from '../components/TopBar';
import { Segmented } from '../components/Segmented';
import type { Session } from '../session';
import { sized } from '../types';
import { LoadError, useLoad } from '../screens/useLoad';
import { useFocusWhenReady } from '../screens/useFocus';
import { titleScreen } from '../screens/Title';
import { watchId, type SearchResult } from './data';

interface ShowDetails {
  seasons: { season: number; name: string; episodeCount: number }[];
}
type Audio = 'sub' | 'dub';

/** `overDetails`: opened from that title's Details page, which then goes too (the new title replaces both). */
export function requestScreen(session: Session, r: SearchResult, opts?: { overDetails?: boolean }): Screen {
  return { name: 'request', render: () => <Request session={session} r={r} overDetails={!!(opts && opts.overDetails)} /> };
}

function contains(list: number[], n: number): boolean {
  for (let i = 0; i < list.length; i++) if (list[i] === n) return true;
  return false;
}

/** Adds a title to the library (or asks an admin to), mirroring the website's Add dialog. */
function Request({ session, r, overDetails }: { session: Session; r: SearchResult; overDetails: boolean }) {
  const nav = useNav();
  const id = watchId(r);
  const isSeries = r.type !== 'movie';
  const [asking, setAsking] = useState<boolean | null>(null);
  const [defaultAudio, setDefaultAudio] = useState<Audio | null>(r.type === 'anime' ? null : 'sub');
  const [monitored, setMonitored] = useState(true);
  const [searchNow, setSearchNow] = useState(true);
  const [audio, setAudio] = useState<Audio | null>(null);
  const [picked, setPicked] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [infoError, setInfoError] = useState(false);
  const [tries, setTries] = useState(0);
  const mounted = useRef(true);
  const sending = useRef(false);
  const details = useLoad<ShowDetails>(session, isSeries && id !== undefined ? '/api/discover/details?type=' + r.type + '&id=' + id : null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setInfoError(false);
    session.info().then(
      (i) => live && setAsking(i.needsApproval),
      () => live && setInfoError(true),
    );
    if (r.type === 'anime') {
      session.get<{ defaultAnimeAudio?: Audio }>('/api/settings').then(
        (s) => live && setDefaultAudio(s && s.defaultAnimeAudio === 'dub' ? 'dub' : 'sub'),
        () => live && setDefaultAudio('sub'),
      );
    }
    return () => {
      live = false;
    };
  }, [session, tries]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const allSeasons = details.data ? details.data.seasons : [];
  const selected = picked || allSeasons.filter((s) => s.season > 0).map((s) => s.season);
  const effectiveAudio: Audio = audio || defaultAudio || 'sub';
  const noSeasons = isSeries && !!details.data && allSeasons.length > 0 && selected.length === 0;
  const ready = asking !== null && defaultAudio !== null && (!isSeries || !!details.data || !!details.error);
  useFocusWhenReady(root, ready || infoError);
  useFocusWhenReady(root, pending);

  const toggleSeason = (n: number) => setPicked(contains(selected, n) ? selected.filter((x) => x !== n) : selected.concat([n]));

  const send = () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { type: r.type, tmdbId: r.tmdbId, anilistId: r.anilistId, monitored: monitored, searchNow: searchNow };
    if (isSeries && details.data) body.seasons = selected;
    if (r.type === 'anime') body.animeAudio = effectiveAudio;
    session.send<{ id?: number; pending?: boolean }>('POST', '/api/media', body).then(
      (res) => {
        sending.current = false;
        if (!mounted.current) return; // left while it was sending: the add happened, but this screen is gone
        setBusy(false);
        if (res && res.pending) setPending(true);
        else if (res && res.id) {
          if (overDetails) nav.pop();
          nav.replace(titleScreen(session, res.id));
        }
      },
      (e) => {
        sending.current = false;
        if (!mounted.current) return;
        setBusy(false);
        setError(e && e.message ? e.message : 'Something went wrong. Try again.');
      },
    );
  };

  const poster = sized(r.poster, 'w342');
  const title = r.title + (r.year ? ' (' + r.year + ')' : '');
  const canSend = !busy && !noSeasons;
  let content;
  if (details.error) content = <LoadError message={details.error} onRetry={details.retry} />;
  else if (infoError) content = <LoadError message="Can't reach Foxbloom" onRetry={() => setTries(tries + 1)} />;
  else if (!ready) content = <p class="loading">Loading…</p>;
  else if (pending)
    content = (
      <div class="request-form">
        <p class="request-ok">Request sent. It's waiting for an admin to approve it.</p>
        <div class="request-actions">
          <button data-focusable data-key="request:done" class="btn btn-play" onClick={() => nav.pop()}>
            Done
          </button>
        </div>
      </div>
    );
  else
    content = (
      <div class="request-form">
        {r.type === 'anime' && (
          <div class="request-field">
            <p class="filter-label">Audio</p>
            <Segmented<Audio>
              id="audio"
              options={[['sub', 'Subbed (Japanese audio)'], ['dub', 'Dubbed (English audio)']]}
              value={effectiveAudio}
              onPick={setAudio}
            />
            <p class="note">{effectiveAudio === 'dub' ? 'Only releases marked Dub / Dual Audio will be downloaded.' : 'Dub-only releases are skipped; plain subbed releases are preferred.'}</p>
          </div>
        )}
        {isSeries && (
          <div class="request-field">
            <p class="filter-label">Seasons to download</p>
            <div class="chip-wrap">
              {allSeasons.map((s) => (
                <button key={s.season} data-focusable data-key={'season:' + s.season} class={'chip' + (contains(selected, s.season) ? ' on' : '')} onClick={() => toggleSeason(s.season)}>
                  {(s.season === 0 ? 'Specials' : 'Season ' + s.season) + ' (' + s.episodeCount + ')' + (r.type === 'anime' && s.name ? ' · ' + s.name : '')}
                </button>
              ))}
            </div>
          </div>
        )}
        <div class="request-field">
          <div class="chip-wrap">
            <button data-focusable data-key="opt:monitored" class={'chip' + (monitored ? ' on' : '')} onClick={() => setMonitored(!monitored)}>
              {isSeries ? 'Also get new episodes & seasons as they air' : 'Keep looking until it’s downloaded'}
            </button>
            <button data-focusable data-key="opt:search" class={'chip' + (searchNow ? ' on' : '')} onClick={() => setSearchNow(!searchNow)}>
              Start searching now
            </button>
          </div>
          {isSeries && <p class="note">The seasons ticked above are downloaded either way.</p>}
        </div>
        {asking && <p class="note">An admin approves your requests before anything downloads.</p>}
        {noSeasons && <p class="note">Tick at least one season to request.</p>}
        {error && <p class="error request-error">{error}</p>}
        <div class="request-actions">
          <button
            {...(canSend ? { 'data-focusable': true } : { disabled: true })}
            data-key="request:send"
            class="btn btn-play"
            onClick={canSend ? send : undefined}
          >
            {asking ? (busy ? 'Sending…' : 'Send request') : busy ? 'Adding…' : 'Add & request'}
          </button>
          <button data-focusable data-key="request:cancel" class="btn" onClick={() => nav.pop()}>
            Cancel
          </button>
        </div>
      </div>
    );

  return (
    <div class="request-page" data-screen="request">
      <TopBar session={session} active="discover" />
      <div class="request-body" ref={root}>
        {poster && <img class="request-poster" src={poster} alt="" />}
        <div class="request-main">
          <h1>{(pending ? '' : 'Add ') + title}</h1>
          {!pending && r.overview && <p class="request-overview">{r.overview}</p>}
          {content}
        </div>
      </div>
    </div>
  );
}
