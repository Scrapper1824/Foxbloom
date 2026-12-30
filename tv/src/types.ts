// Response shapes of the Foxbloom server, copied from web/src (api.ts, home.ts, libraryType.ts): only the fields the TV uses.

export type MediaType = 'movie' | 'show' | 'anime';
export const TYPE_LABEL: Record<MediaType, string> = { movie: 'Movies', show: 'Shows', anime: 'Anime' };
export const TYPES: MediaType[] = ['movie', 'show', 'anime'];

/** A downloaded title, as /api/home sends it. */
export interface HomeTitle {
  mediaId: number;
  type: MediaType;
  title: string;
  year: number | null;
  poster: string | null;
  backdrop: string | null;
  overview: string;
  episodeFiles: number;
}
export interface PlayTarget {
  kind: 'movie' | 'episode';
  id: number;
  label: string | null;
  episodeTitle: string | null;
  resume: boolean;
  position: number;
  duration: number;
  minutesLeft: number | null;
}
export interface HomeFeatured extends HomeTitle {
  play: PlayTarget;
  reason: 'continue' | 'upnext' | 'new' | 'pick';
}
export interface PlayableTitle extends HomeTitle {
  play: PlayTarget | null;
}
export interface ContinueItem extends HomeTitle, PlayTarget {
  upNext: boolean;
  /** This episode's still, when known. */
  still: string | null;
}
export interface HomeData {
  featured: HomeFeatured[];
  continue: ContinueItem[];
  recent: PlayableTitle[];
  libraries: Record<MediaType, PlayableTitle[]>;
}

/** One title in /api/media (the library list). */
export interface Media {
  id: number;
  type: MediaType;
  title: string;
  year: number | null;
  poster: string | null;
  backdrop: string | null;
  overview: string | null;
  status: string | null;
  has_file: boolean;
  episodeCount: number;
  episodeFileCount: number;
  season_names: Record<string, string>;
}

/** One collection in /api/collections: made by Foxbloom (auto) or by an admin. */
export interface CollectionSummary {
  id: number;
  name: string;
  auto: boolean;
  poster: string | null;
  items: { id: number; type: MediaType; downloaded: boolean }[];
}
/** /api/collections/:id */
export interface CollectionDetail extends CollectionSummary {
  titles: Media[];
}

export interface Episode {
  id: number;
  season: number;
  episode: number;
  title: string | null;
  air_date: string | null;
  overview: string | null;
  has_file: boolean;
  aired: boolean;
  /** Wanted: Foxbloom downloads it when it is missing. */
  monitored: boolean;
  downloading: boolean;
}

/** /api/media/:id */
export interface MediaDetail extends Media {
  /** Keeps looking for the movie / downloads new episodes. */
  monitored: boolean;
  anime_audio: 'sub' | 'dub' | null;
  /** Where the title lives on the server's disk (shown to admins). */
  root_folder: string;
  folder_name: string;
  file_path: string | null;
  /** The search for releases: running now, or how the last one ended. */
  search: { running: boolean; step: string | null; message: string | null; finishedAt: string | null };
  episodes: Episode[];
  /** What the Play button starts; null when nothing is downloaded. */
  play: { kind: 'movie' | 'episode'; id: number; label: string | null; episodeTitle: string | null; resume: boolean; minutesLeft: number | null } | null;
}

/** /api/play/progress/:mediaId, keyed by episode id (0 = the movie). */
export type Progress = Record<string, { position: number; duration: number; watched: boolean }>;

/** /api/auth/status: `version` is only there when signed in. */
export interface AuthStatus {
  /** The signed-in person (only when signed in); avatar is their picture's address on the server, or null. */
  user?: { avatar?: string | null; role?: 'admin' | 'user'; needsApproval?: boolean } | null;
  version?: string;
  /** The server's home (LAN) addresses, also only when signed in. */
  localUrls?: string[];
}

/** What the player screen is asked to play. */
export interface PlayItem {
  kind: 'movie' | 'episode';
  id: number;
  title: string;
  label?: string | null;
  /** Start at the beginning, not where it was left (Start over). */
  fromStart?: boolean;
}

/** "S01E05" -> "S1 E5". */
export const shortEp = (label: string) => label.replace(/^S0?(\d+)E0?(\d+)$/, 'S$1 E$2');

/** TMDB images come at a fixed size in the URL; ask for the one that fills the tile (w342 for posters). */
export function sized(url: string | null, size: string): string | null {
  return url ? url.replace(/image\.tmdb\.org\/t\/p\/(?:w\d+|original)\//, 'image.tmdb.org/t/p/' + size + '/') : null;
}

/** An audio or subtitle track of the file, as /api/play/:kind/:id/info lists them (`order` among tracks of its kind). */
export interface PlayTrack {
  order: number;
  language: string | null;
  title: string | null;
  codec: string;
  isDefault: boolean;
}
export interface SubtitleTrack extends PlayTrack {
  /** A text track (can be fetched as SRT); picture subtitles are false. */
  text: boolean;
  forced: boolean;
}
export type Segment = { start: number; end: number };

/** /api/play/:kind/:id/info (only what the TV player uses; see web/src/pages/Watch.tsx). */
export interface PlayInfo {
  kind: 'movie' | 'episode';
  id: number;
  title: string;
  /** The episode's "S01E02 · Name" line, null for movies. */
  subtitle: string | null;
  duration: number;
  audioPreference: 'sub' | 'dub' | null;
  audio: (PlayTrack & { channels: number })[];
  subtitles: SubtitleTrack[];
  segments: Partial<Record<'intro' | 'credits', Segment>>;
  /** Preview thumbnails, or null while they're still being made (or turned off on the server). */
  trickplay?: Trickplay | null;
  position: number;
  next: { kind: 'episode'; id: number; label: string } | null;
  /** The title has subtitle fonts (attachments): listed at `/fonts`, each at `/fonts/:name` (older servers: absent). */
  hasFonts?: boolean;
}

/** Preview thumbnail sheets: one thumbnail every `interval` s, `columns` x `rows` per sheet image. */
export interface Trickplay {
  interval: number;
  width: number;
  height: number;
  columns: number;
  rows: number;
  count: number;
  sheets: number;
}

/** GET /api/play/:kind/:id/extras: intro/credits and thumbnails as the server finishes them. */
export interface PlayExtras {
  segments: Partial<Record<'intro' | 'credits', Segment>>;
  trickplay: Trickplay | null;
}

/** POST /api/play/:kind/:id/start */
export interface StartResult {
  mode: 'direct' | 'hls';
  url: string;
  sessionId?: string;
  reason: string;
  /** Present for bearer (TV) requests: goes in the video and subtitle URLs as `st`. */
  streamToken?: string;
}

/** /api/requests: one title a person asked for. */
export interface MediaRequest {
  id: number;
  username: string;
  type: MediaType;
  title: string;
  year: number | null;
  poster: string | null;
  seasons: number[] | null;
  status: 'pending' | 'approved' | 'denied';
  mediaId: number | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/** /api/queue: a download (live from qBittorrent while downloading). */
export interface Download {
  id: number;
  media_id: number;
  media_title?: string;
  release_title: string;
  size: number | null;
  state: 'queued' | 'downloading' | 'importing' | 'imported' | 'failed';
  progress: number;
  error: string | null;
  save_path: string;
  select_files: number;
  created_at: string;
  speed?: number | null;
  eta?: number | null;
}

/** /api/history: one thing that happened. */
export interface HistoryItem {
  id: number;
  media_id: number | null;
  media_title: string | null;
  event: string;
  message: string;
  created_at: string;
}

/** One release the indexers offered (GET /api/media/:id/releases). */
export interface Release {
  guid: string;
  title: string;
  size: number;
  seeders: number;
  leechers: number;
  indexer: string;
  magnetUrl?: string;
  downloadUrl?: string;
  infoHash?: string;
  publishDate?: string;
  score: number;
  /** Why it would not be picked by itself; empty for an acceptable release. */
  rejections: string[];
  coverage: 'exact' | 'bundle' | null;
  covers: number[];
  parsed: { resolution: string | null; audio: 'sub' | 'dub' | 'dual'; source: string | null; group: string | null };
}

/** The server's settings (admins get all of it, secrets as "********"), copied from web/src/api.ts. */
export interface Settings {
  tmdbApiKey: string;
  omdbApiKey: string;
  prowlarrUrl: string;
  prowlarrApiKey: string;
  qbitUrl: string;
  qbitUsername: string;
  qbitPassword: string;
  qbitCategory: string;
  moviesRoots: string[];
  showsRoots: string[];
  animeRoots: string[];
  minFreeSpaceGb: number;
  libraryScanHours: number;
  autoCollections: boolean;
  preferredResolution: string;
  allow4k: boolean;
  minSeeders: number;
  maxMovieSizeGb: number;
  maxEpisodeSizeGb: number;
  monitorIntervalMinutes: number;
  researchIntervalHours: number;
  defaultAnimeAudio: 'sub' | 'dub';
  simklClientId: string;
  simklClientSecret: string;
  anilistClientId: string;
  ffmpegPath: string;
  hwAccel: 'auto' | 'amf' | 'nvenc' | 'qsv' | 'none';
  remoteMaxBitrateMbps: number;
  maxTranscodes: number;
  introDetection: boolean;
  trickplay: boolean;
  autoCheckUpdates: boolean;
}

/** /api/stats (admins), copied from web/src/api.ts. */
export interface StatsReport {
  days: number;
  from: string;
  to: string;
  since: string | null;
  totals: { watchSeconds: number; viewers: number; streamedBytes: number; torrentDown: number; torrentUp: number };
  daily: { day: string; streamed: number; torrentDown: number; torrentUp: number; watch: Record<string, number> }[];
  people: { key: string; name: string; seconds: number; bytes: number; lastWatched: string | null }[];
  top: { mediaId: number; title: string; type: MediaType; poster: string | null; seconds: number; viewers: number }[];
}

/** /api/system/storage: one library drive. */
export interface DriveUsage {
  label: string;
  totalBytes: number;
  freeBytes: number;
  mediaBytes: number;
  libraries: string[];
}

// ---- Watch parties and notifications (copied from web/src/api.ts) ----

export interface PartyTitle {
  kind: 'movie' | 'episode';
  id: number;
}
/** Server-time playback state: `position` (s) is valid at server ms `at`, and advances from then while playing. */
export interface PartyPlayState {
  playing: boolean;
  position: number;
  at: number;
  version: number;
}
export interface PartyMember {
  key: string;
  name: string;
  connected: boolean;
  buffering: boolean;
}
export interface PartyInfo {
  id: string;
  title: PartyTitle;
  mediaId: number;
  titleLabel: string;
  subtitle: string | null;
  poster: string | null;
  hostUserId: number;
  isHost: boolean;
  guestInviteAllowed: boolean;
  members: PartyMember[];
  state: PartyPlayState;
  ended: boolean;
}
