import type { Session } from '../session';
import type { Settings } from '../types';
import { SecretField, TextField } from './fields';
import type { SettingsStore } from './useSettingsForm';
import { WatchLinks } from './WatchLinks';

/** Settings → Watchlists: the app IDs the server needs once, then your own accounts. */
export function WatchlistsSection({ session, store }: { session: Session; store: SettingsStore }) {
  const f = store.form as Settings;
  return (
    <div class="watchlists">
      <h3 class="list-heading">Watchlist apps</h3>
      <p class="note">Set up once so everyone can connect their own lists. Leave a field empty to turn that service off.</p>
      <TextField id="simklClientId" label="Simkl client ID" hint="simkl.com/settings/developer → New app. Choose “TV, devices & command line” (no secret needed)." value={f.simklClientId} onChange={(v) => store.set({ simklClientId: v })} />
      <SecretField id="simklClientSecret" label="Simkl client secret (optional)" hint="Only if the Simkl app was registered as “Server apps & services”." value={f.simklClientSecret} onChange={(v) => store.set({ simklClientSecret: v })} />
      <TextField id="anilistClientId" label="AniList client ID" hint="anilist.co/settings/developer → Create new client, with redirect URL exactly https://anilist.co/api/v2/oauth/pin." value={f.anilistClientId} onChange={(v) => store.set({ anilistClientId: v })} />
      {store.dirty ? <p class="note">Save your changes to connect your own accounts.</p> : <WatchLinks session={session} />}
    </div>
  );
}
