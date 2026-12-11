import { useNav } from '../app';
import { withAdminPin } from '../adminPin';
import { useActionState } from '../screens/actionState';
import type { Session } from '../session';
import type { Settings } from '../types';
import { NumberField, SegmentField, SelectField, ToggleField } from './fields';
import type { SettingsStore } from './useSettingsForm';

const RESOLUTIONS: [string, string][] = [['2160p', '2160p'], ['1080p', '1080p'], ['720p', '720p'], ['480p', '480p']];

/** Settings → Downloading: which releases to pick, and how often to look for new episodes. */
export function DownloadingSection({ session, store }: { session: Session; store: SettingsStore }) {
  const nav = useNav();
  const f = store.form as Settings;
  const set = (patch: Partial<Settings>) => store.set(patch);
  useActionState(store.actions, () => {});
  const busy = !!store.actions.busy.monitor;
  const checkNow = () => {
    if (busy) return;
    withAdminPin(nav, session, () =>
      store.actions.run(
        nav,
        session,
        'monitor',
        () =>
          session.send<{ searched: number; grabs: number }>('POST', '/api/system/monitor').then((r) => {
            store.monitor = 'Searched ' + (r ? r.searched : 0) + ', grabbed ' + (r ? r.grabs : 0);
          }),
        false,
      ),
    );
  };
  return (
    <div class="downloading">
      <h3 class="list-heading">Release rules</h3>
      <SelectField id="preferredResolution" label="Preferred resolution" value={f.preferredResolution} options={RESOLUTIONS} onChange={(v) => set({ preferredResolution: v })} />
      <NumberField id="minSeeders" label="Minimum seeders" hint="Releases with fewer are skipped." value={f.minSeeders} min={0} onChange={(v) => set({ minSeeders: v })} />
      <NumberField id="maxMovieSizeGb" label="Max movie size (GB)" value={f.maxMovieSizeGb} min={0} step={0.5} onChange={(v) => set({ maxMovieSizeGb: v })} />
      <NumberField id="maxEpisodeSizeGb" label="Max size per episode (GB)" value={f.maxEpisodeSizeGb} min={0} step={0.5} onChange={(v) => set({ maxEpisodeSizeGb: v })} />
      <ToggleField id="allow4k" label="Allow 4K releases" hint="When off, 4K is only used if nothing else is found." value={f.allow4k} onChange={(v) => set({ allow4k: v })} />
      <SegmentField id="defaultAnimeAudio" label="Default anime audio" hint="Pre-selected when requesting anime; can be changed per title." value={f.defaultAnimeAudio} options={[['sub', 'Sub'], ['dub', 'Dub']]} onChange={(v) => set({ defaultAnimeAudio: v })} />

      <h3 class="list-heading">Checking for new episodes</h3>
      <NumberField id="monitorIntervalMinutes" label="Check every (minutes)" hint="How often monitored titles are checked." value={f.monitorIntervalMinutes} min={5} step={5} onChange={(v) => set({ monitorIntervalMinutes: v })} />
      <NumberField id="researchIntervalHours" label="Retry missing after (hours)" hint="Newly aired episodes are always searched right away." value={f.researchIntervalHours} min={1} onChange={(v) => set({ researchIntervalHours: v })} />
      <div class="test-row">
        <button data-focusable data-key="monitor:now" aria-disabled={busy ? 'true' : undefined} class={'btn small' + (busy ? ' disabled' : '')} onClick={checkNow}>
          {busy ? 'Checking…' : 'Check now'}
        </button>
        {store.monitor && !busy && !store.actions.errors.monitor && <span class="test-result">{store.monitor}</span>}
        {store.actions.errors.monitor && <span class="test-result bad">{store.actions.errors.monitor}</span>}
      </div>
      {store.dirty && <p class="note">Save first to use your changes.</p>}
    </div>
  );
}
