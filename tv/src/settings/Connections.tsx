import type { Session } from '../session';
import type { Settings } from '../types';
import { SecretField, TextField } from './fields';
import { TestRow } from './TestRow';
import type { SettingsStore } from './useSettingsForm';

/** Settings → Connections: the services Foxbloom talks to, each group with its Test button (the website's wording). */
export function ConnectionsSection({ session, store }: { session: Session; store: SettingsStore }) {
  const f = store.form as Settings;
  const set = (patch: Partial<Settings>) => store.set(patch);
  return (
    <div class="connections">
      <h3 class="list-heading">Movie & show info</h3>
      <SecretField id="tmdbApiKey" label="TMDB API key" hint="Free at themoviedb.org → Settings → API. v3 key or v4 read token. Anime uses AniList (no key needed)." value={f.tmdbApiKey} onChange={(v) => set({ tmdbApiKey: v })} />
      <TestRow session={session} store={store} service="tmdb" />
      <SecretField id="omdbApiKey" label="OMDb API key (optional)" hint="Adds IMDb and Rotten Tomatoes ratings to the details screen. Free at omdbapi.com (1,000 lookups a day)." value={f.omdbApiKey} onChange={(v) => set({ omdbApiKey: v })} />
      <TestRow session={session} store={store} service="omdb" />

      <h3 class="list-heading">Prowlarr · finds releases</h3>
      <TextField id="prowlarrUrl" label="URL" hint="For example http://localhost:9696" value={f.prowlarrUrl} onChange={(v) => set({ prowlarrUrl: v })} />
      <SecretField id="prowlarrApiKey" label="API key" hint="Prowlarr → Settings → General → API Key" value={f.prowlarrApiKey} onChange={(v) => set({ prowlarrApiKey: v })} />
      <TestRow session={session} store={store} service="prowlarr" />

      <h3 class="list-heading">qBittorrent · downloads them</h3>
      <TextField id="qbitUrl" label="Web UI URL" hint="qBittorrent → Tools → Options → Web UI must be turned on. For example http://localhost:8080" value={f.qbitUrl} onChange={(v) => set({ qbitUrl: v })} />
      <TextField id="qbitUsername" label="Username" value={f.qbitUsername} onChange={(v) => set({ qbitUsername: v })} />
      <SecretField id="qbitPassword" label="Password" value={f.qbitPassword} onChange={(v) => set({ qbitPassword: v })} />
      <TextField id="qbitCategory" label="Category" hint="Foxbloom only tracks torrents in this category." value={f.qbitCategory} onChange={(v) => set({ qbitCategory: v })} />
      <TestRow session={session} store={store} service="qbittorrent" />
    </div>
  );
}
