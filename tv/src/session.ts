import { Api, OfflineError } from './api';
import { defaultFetch, pickBase, type FetchFn } from './connection';
import { loadState, saveState, setAvatar, type Profile } from './profiles';
import type { Filters, Page, WatchLinks, WatchStatus } from './discover/data';
import { emptyFilters } from './discover/data';
import type { AuthStatus, MediaType } from './types';

const RESULT_GRIDS = 5;

/** A search through the indexers (POST search, the releases list) can run for minutes before the server answers. */
export const SEARCH_MS = 600000;
/** A grab asks the download client, which usually answers in seconds. */
export const GRAB_MS = 60000;

export interface SessionInfo {
  where: 'home' | 'away' | null;
  version: string | null;
  /** The address in use (for the person's picture); '' when the server could not be reached. */
  base: string;
  /** The signed-in person's role (null when the status lists no one). */
  role: 'admin' | 'user' | null;
  /** Their requests wait for an admin's approval. */
  needsApproval: boolean;
}

/**
 * One person's connection to the server while they browse: picks the Home or Away address once, signs requests with that
 * person's token, and when the server stops answering looks for the address again (once per request) before giving up.
 */
export class Session {
  where: 'home' | 'away' | null = null;
  /** The Search screen's text, kept here so Back from a result finds it again. */
  searchQuery = '';
  /** What Library's search box holds (it filters the grid by name), kept while you open a title and come back. */
  libraryQuery = '';
  /** What Discover's search box holds: the current type's titles matching it replace the banner and rows. */
  discoverQuery = '';
  /** Discover's tab and filters, kept so Back from a title finds them again. */
  discoverType: MediaType = 'movie';
  discoverFilters: Record<MediaType, Filters> = { movie: emptyFilters(), show: emptyFilters(), anime: emptyFilters() };
  /** The Watchlist's status tab and type filter, kept so Back from a title finds them again. */
  watchStatus: WatchStatus = 'watching';
  watchType: MediaType | 'all' = 'all';
  /** Statistics: the range shown (days; 0 = all time), kept so Back from a title finds it again. */
  statsDays = 30;
  /** Result pages already loaded, by the path of page 1: Back from a title finds every page again without asking. */
  resultPages: Record<string, Page[]> = {};
  /** The grids whose pages are kept, oldest first (only the last RESULT_GRIDS are). */
  private resultOrder: string[] = [];
  private api: Api | null = null;
  private linksP: Promise<WatchLinks | null> | null = null;
  private picking: Promise<void> | null = null;
  private infoP: Promise<SessionInfo> | null = null;
  /** The answer of info() once it has come (not the 'nobody answered' one), so a screen can start with it at once. */
  cachedInfo: SessionInfo | null = null;

  constructor(public profile: Profile, public fetchFn: FetchFn = defaultFetch) {}

  private pick(force: boolean): Promise<void> {
    if (this.picking && !force) return this.picking;
    const servers = loadState().servers;
    const token = this.profile.token;
    const fetchFn = this.fetchFn;
    const self = this;
    this.picking = servers
      ? pickBase(servers, fetchFn).then(function (r) {
          self.where = r.where;
          self.api = new Api(r.base, token, fetchFn);
        })
      : Promise.reject(new OfflineError());
    return this.picking;
  }

  get<T>(path: string, timeoutMs?: number): Promise<T> {
    return this.send<T>('GET', path, undefined, timeoutMs);
  }

  /**
   * A request that finds nobody there looks for the address again and is sent once more. A write that asked for a long timeout
   * (a search or a grab) is not: it may well have arrived and still be running, and sending it again would start a second one.
   */
  send<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
    const self = this;
    const attempt = function (): Promise<T> {
      return self.pick(false).then(function () { return self.api!.send<T>(method, path, body, timeoutMs); });
    };
    return attempt().then(undefined, function (e) {
      if (!(e instanceof OfflineError)) throw e;
      if (timeoutMs && method !== 'GET') throw e;
      return self.pick(true).then(function () { return self.api!.send<T>(method, path, body, timeoutMs); });
    });
  }

  /** A video or subtitle URL on the address in use, with the stream token (`st`) the TV uses instead of a header. */
  streamUrl(url: string, streamToken: string | undefined): string {
    if (!this.api) throw new OfflineError();
    return streamToken ? this.api.streamUrl(url, streamToken) : this.api.streamUrl(url, '').replace(/[?&]st=$/, '');
  }

  /** Home or Away, and the server's version. Never rejects (a missing answer is just null). */
  info(): Promise<SessionInfo> {
    const self = this;
    if (!this.infoP) {
      this.infoP = this.get<AuthStatus>('/api/auth/status').then(
        function (st) {
          // The signed-in status lists the server's home addresses: keep them fresh, so a new LAN IP is learned here
          // rather than only when a person is added.
          if (st && Array.isArray(st.localUrls)) {
            const s = loadState();
            if (s.servers) saveState({ servers: { publicUrl: s.servers.publicUrl, localUrls: st.localUrls }, profiles: s.profiles });
          }
          // The person's picture may have changed on the website: keep it with the profile.
          if (st && st.user && st.user.avatar !== undefined) {
            const avatar = st.user.avatar || null;
            setAvatar(self.profile.userId, avatar);
            self.profile = { ...self.profile, avatar: avatar };
          }
          const u = st && st.user;
          const got: SessionInfo = {
            where: self.where,
            version: st && st.version ? st.version : null,
            base: self.api ? self.api.base : '',
            role: u && u.role ? u.role : null,
            needsApproval: !!(u && u.needsApproval),
          };
          self.cachedInfo = got;
          return got;
        },
        function () { self.infoP = null; return { where: self.where, version: null, base: '', role: null, needsApproval: false }; },
      );
    }
    return this.infoP;
  }

  /** Keeps the pages of one result grid for Back, dropping the oldest grid once more than 5 are kept. */
  keepPages(firstPath: string, pages: Page[]): void {
    const at = this.resultOrder.indexOf(firstPath);
    if (at >= 0) this.resultOrder.splice(at, 1);
    this.resultOrder.push(firstPath);
    this.resultPages[firstPath] = pages;
    while (this.resultOrder.length > RESULT_GRIDS) delete this.resultPages[this.resultOrder.shift()!];
  }

  /**
   * Which watchlist services the server has and the person has linked; null when it can't be read. An answer with a service
   * connected is kept for the session; "nothing linked" and failures are asked again (a list may be linked on the website meanwhile).
   */
  watchLinks(): Promise<WatchLinks | null> {
    const self = this;
    if (!this.linksP) {
      this.linksP = this.get<WatchLinks>('/api/watchlist/links').then(
        function (l) {
          if (!l || !(l.simkl.connected || l.anilist.connected)) self.linksP = null;
          return l || null;
        },
        function () { self.linksP = null; return null; },
      );
    }
    return this.linksP;
  }
}
