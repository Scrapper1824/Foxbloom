import { useNav } from '../app';
import { withAdminPin } from '../adminPin';
import { useActionState } from '../screens/actionState';
import type { Session } from '../session';
import type { Settings } from '../types';
import { NumberField, SelectField, TextField, ToggleField } from './fields';
import { TestRow } from './TestRow';
import type { GpuTestResult, SettingsStore } from './useSettingsForm';

const HW: [Settings['hwAccel'], string][] = [
  ['auto', 'Automatic (best available)'],
  ['amf', 'AMD graphics (AMF)'],
  ['nvenc', 'NVIDIA graphics (NVENC)'],
  ['qsv', 'Intel graphics (Quick Sync)'],
  ['none', 'CPU only'],
];

/** How the server's own Windows session looks to the graphics card (a disconnected Remote Desktop session has none). */
const sessionText = (s: NonNullable<GpuTestResult['session']>) => {
  const disc = /^disc/i.test(s.state);
  if (/^console$/i.test(s.name)) return { text: 'On the server’s own screen (console)', good: true };
  if (disc) return { text: 'Disconnected Remote Desktop session', good: false };
  if (/^rdp/i.test(s.name)) return { text: 'Remote Desktop, connected (' + s.name + ')', good: true };
  return { text: (s.name || 'Unnamed session') + ' (' + s.state + ')', good: !disc };
};

/** The answer of the graphics card test, as lines of text. */
function GpuLines({ r }: { r: GpuTestResult }) {
  const session = r.session ? sessionText(r.session) : null;
  return (
    <div class="gpu-lines">
      <p class={'gpu-verdict ' + (r.verdict === 'gpu' ? 'ok' : 'bad')}>{r.verdict === 'gpu' ? '✓ Graphics card works' : r.verdict === 'gpu-off' ? 'Graphics card works, but it’s turned off' : '✕ Graphics card isn’t usable'}</p>
      <p class="gpu-line">{r.advice}</p>
      {r.wasFallingBack && r.verdict === 'gpu' && <p class="gpu-line">Videos had switched to the CPU after an earlier failure; they use the graphics card again now.</p>}
      {session && <p class={'gpu-line ' + (session.good ? 'ok' : 'bad')}>{'Windows session: ' + session.text}</p>}
      <p class="gpu-line">{'Videos convert with: ' + r.usingLabel}</p>
      {r.encoders.map((e) => (
        <p key={e.encoder} class={'gpu-line ' + (e.works ? 'ok' : '')}>
          {e.label + ': ' + (e.works ? '✓ works' : r.verdict === 'gpu' ? '✕ not available' : '✕ ' + (e.error || 'not available'))}
        </p>
      ))}
    </div>
  );
}

/** Settings → Playback: FFmpeg, the graphics card, streaming limits and the player's extras. */
export function PlaybackSection({ session, store }: { session: Session; store: SettingsStore }) {
  const nav = useNav();
  const f = store.form as Settings;
  const set = (patch: Partial<Settings>) => store.set(patch);
  useActionState(store.actions, () => {});
  const busy = !!store.actions.busy.gpu;
  const gpuTest = () => {
    if (busy) return;
    withAdminPin(nav, session, () =>
      store.actions.run(
        nav,
        session,
        'gpu',
        () =>
          session.send<GpuTestResult>('POST', '/api/system/gpu-test').then((r) => {
            if (r) store.gpu = r;
          }),
        false,
      ),
    );
  };
  return (
    <div class="playback">
      <h3 class="list-heading">FFmpeg</h3>
      <p class="note">Converts videos the TV or browser can’t play directly. Install it once with winget install Gyan.FFmpeg.</p>
      <TextField id="ffmpegPath" label="FFmpeg folder (optional)" hint="Leave empty to find it automatically. For example C:\ffmpeg\bin" value={f.ffmpegPath} onChange={(v) => set({ ffmpegPath: v })} />
      <TestRow session={session} store={store} service="ffmpeg" />
      <SelectField id="hwAccel" label="Convert with" hint="A graphics card is much faster than the CPU." value={f.hwAccel} options={HW} onChange={(v) => set({ hwAccel: v })} />

      <h3 class="list-heading">Test graphics card</h3>
      <p class="note">Tries a real conversion on the graphics card right now.</p>
      <div class="test-row">
        <button data-focusable data-key="gpu:test" aria-disabled={busy ? 'true' : undefined} class={'btn small' + (busy ? ' disabled' : '')} onClick={gpuTest}>
          {busy ? 'Testing…' : 'Test graphics card'}
        </button>
        {store.gpu && !busy && <span class="test-result">{'Tested ' + new Date(store.gpu.testedAt).toLocaleTimeString()}</span>}
        {store.actions.errors.gpu && <span class="test-result bad">{store.actions.errors.gpu}</span>}
      </div>
      {store.gpu && <GpuLines r={store.gpu} />}

      <h3 class="list-heading">Streaming</h3>
      <NumberField id="remoteMaxBitrateMbps" label="Away-from-home limit (Mbps)" hint="Quality “Auto” stays under this when watching remotely. Keep it below your upload speed." value={f.remoteMaxBitrateMbps} min={1} max={100} onChange={(v) => set({ remoteMaxBitrateMbps: v })} />
      <NumberField id="maxTranscodes" label="Videos converting at once" hint="More viewers than this see “server busy”." value={f.maxTranscodes} min={1} max={10} onChange={(v) => set({ maxTranscodes: v })} />

      <h3 class="list-heading">Player extras</h3>
      <ToggleField id="introDetection" label="Skip intro & credits" hint="Finds openings and endings from chapter names, or by matching the audio across a season’s episodes." value={f.introDetection} onChange={(v) => set({ introDetection: v })} />
      <ToggleField id="trickplay" label="Seek-bar previews" hint="A thumbnail every 10 seconds (about 1.5 MB per movie, made in under a minute)." value={f.trickplay} onChange={(v) => set({ trickplay: v })} />
    </div>
  );
}
