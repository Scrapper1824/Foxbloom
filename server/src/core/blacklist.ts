import { existsSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../clients/http.js';
import { deleteTorrent, listTorrents, type QbitTorrent } from '../clients/qbittorrent.js';
import { db, getEpisodes, getMedia, logHistory, now, type DownloadRow, type EpisodeRow, type MediaRow } from '../db.js';
import { blockRelease, downloadTargets, forgetFiles, renamedFiles } from './downloads.js';
import { isInside } from './importer.js';
import { episodeFileName, movieFileName, seasonFolder } from './naming.js';
import { titleDirs } from './rootFolders.js';
import { BLACKLISTED } from './scoring.js';

const key = (file: string) => path.resolve(file).toLowerCase();
const BEING_IMPORTED = 'This download is being imported right now. Try again in a moment.';
const IMPORTED_SINCE =
  'This download has finished importing since. Blacklisting it now would also delete its file: press Blacklist again if you want that.';
const episodeIdsOf = (dl: Pick<DownloadRow, 'episode_ids'>) => JSON.parse(dl.episode_ids || '[]') as number[];

/** One of our own refusals: `statusCode` is what the app's error handler answers with (`status` is for upstream errors). */
const refusal = (message: string, status: 404 | 409) => Object.assign(new HttpError(message, status), { statusCode: status });

const tagsOf = (t: QbitTorrent) => t.tags.split(',').map((tag) => tag.trim()).filter(Boolean);

/**
 * The download's own torrent, if qBittorrent has it, and the tags of the torrents still fetching their metadata.
 * Its own is the one with its tag and, once known, its hash. The hash alone isn't enough: the same torrent may have
 * been grabbed again since. So one that lost the tag is only its own when no other download has a claim on it.
 */
async function askQbit(dl: DownloadRow): Promise<{ torrent: QbitTorrent | undefined; fetching: Set<string> }> {
  const torrents = await listTorrents();
  const hash = dl.qbit_hash?.toLowerCase();
  const same = torrents.filter((t) => !hash || t.hash.toLowerCase() === hash);
  const othersTag = db.prepare('SELECT 1 FROM downloads WHERE id != ? AND tag = ?');
  const sameInFlight = db.prepare("SELECT 1 FROM downloads WHERE id != ? AND LOWER(qbit_hash) = ? AND state IN ('queued','downloading','importing')");
  const lostTag = (t: QbitTorrent) => !!hash && !tagsOf(t).some((tag) => othersTag.get(dl.id, tag)) && !sameInFlight.get(dl.id, hash);
  return {
    torrent: same.find((t) => tagsOf(t).includes(dl.tag)) ?? same.find(lostTag),
    fetching: new Set(torrents.filter((t) => t.state === 'metaDL' || t.state === 'forcedMetaDL').flatMap(tagsOf)),
  };
}

/** The episodes a download is for: the ones it was grabbed for and the ones its files were named after. */
function coveredEpisodes(dl: Pick<DownloadRow, 'episode_ids' | 'renamed'>): Set<number> {
  return new Set([...episodeIdsOf(dl), ...Object.values(renamedFiles(dl)).flat()]);
}

/** The paths the import recorded (compared form), or null on a download imported before they were recorded. */
function importedFiles(dl: Pick<DownloadRow, 'imported_files'>): Set<string> | null {
  return dl.imported_files ? new Set((JSON.parse(dl.imported_files) as string[]).map(key)) : null;
}

type OtherDownload = Pick<DownloadRow, 'id' | 'tag' | 'state' | 'episode_ids' | 'renamed' | 'imported_files' | 'save_path' | 'files_selected'>;

/**
 * The title's other downloads that may have files where this one's are: any still in flight, and any that finished
 * and was grabbed after this one or changed after `since` (an older download can finish last and overwrite). One whose
 * import failed had finished downloading and may have placed files first; other failed ones don't count.
 */
function otherDownloads(dl: DownloadRow, since: string): OtherDownload[] {
  return db
    .prepare(
      `SELECT id, tag, state, episode_ids, renamed, imported_files, save_path, files_selected FROM downloads WHERE media_id = ? AND id != ?
       AND (state IN ('queued','downloading','importing')
         OR ((state = 'imported' OR (state = 'failed' AND error LIKE 'Import failed%')) AND (id > ? OR updated_at > ?)))`,
    )
    .all(dl.media_id, dl.id, dl.id, since) as unknown as OtherDownload[];
}

const isRunning = (d: Pick<DownloadRow, 'state'>) => d.state === 'queued' || d.state === 'downloading';
const inFlight = (d: Pick<DownloadRow, 'state'>) => isRunning(d) || d.state === 'importing';
const filesOf = (downloads: OtherDownload[]) => new Set(downloads.flatMap((d) => [...(importedFiles(d) ?? [])]));
const episodesOf = (downloads: OtherDownload[]) => new Set(downloads.flatMap((d) => [...coveredEpisodes(d)]));

/**
 * Whether a download's row tells where all its files are.
 * - Running: once its files have been given their names. Any it couldn't name (the name was taken on disk) are still
 *   in the torrent's own folder; only its import, which hasn't started, will move them over what's there now.
 * - After that: when the import recorded its files. Before that was recorded, a movie's one file is where it was
 *   named, but a show's names can be only some of its files: the import places the others itself.
 */
function accountsForFiles(d: OtherDownload, movie: boolean): boolean {
  if (isRunning(d)) return !!d.files_selected;
  return (d.state === 'imported' && !!d.imported_files) || (movie && Object.keys(renamedFiles(d)).length > 0);
}

/** The files the library has as a title's movie or episodes (compared form). */
function libraryFiles(mediaId: number): string[] {
  const rows = db
    .prepare('SELECT file_path FROM media WHERE id = ? AND file_path IS NOT NULL UNION SELECT file_path FROM episodes WHERE media_id = ? AND file_path IS NOT NULL')
    .all(mediaId, mediaId) as { file_path: string }[];
  return rows.map((r) => key(r.file_path));
}

/**
 * The paths of a running or failed download that can only hold its own half-written files. What proves it: the name
 * is one its torrent was given, and none of the others can have a finished file there:
 * - One that says where its files are doesn't have this path or its episodes.
 * - One that finished without saying (imported, or its import failed) put its files in the library as it placed them,
 *   and any it never got to are still under the names it was given. So it's neither of those.
 * - One in flight that doesn't say could be about to have a finished file at any of them, so then it's none of them:
 *   a leftover partial file can be cleaned up, a finished one that was deleted can't be brought back.
 */
function onlyIts(dl: DownloadRow, others: OtherDownload[]): string[] {
  if (!others.length) return downloadTargets(dl);
  const movie = getMedia(dl.media_id)!.type === 'movie';
  if (others.some((d) => inFlight(d) && !accountsForFiles(d, movie))) return [];
  const theirs = new Set([...filesOf(others), ...others.flatMap((d) => downloadTargets(d).map(key))]);
  if (others.some((d) => !inFlight(d) && !d.imported_files)) for (const file of libraryFiles(dl.media_id)) theirs.add(file);
  const covered = episodesOf(others.filter((d) => accountsForFiles(d, movie)));
  return Object.entries(renamedFiles(dl))
    .filter(([, ids]) => movie || (ids.length > 0 && !ids.some((id) => covered.has(id))))
    .map(([rel]) => path.resolve(dl.save_path, rel))
    .filter((file) => !theirs.has(key(file)));
}

/**
 * The other downloads that matter to a running or failed one. Not those whose torrent was still fetching its metadata
 * (`fetching`): it has no files yet, so it can't have any of these paths, whichever episodes it's for.
 */
function besides(dl: DownloadRow, fetching: Set<string>): OtherDownload[] {
  // Since it was grabbed, not since it last changed: every check on a running download updates it.
  return otherDownloads(dl, dl.created_at).filter((d) => !(isRunning(d) && !d.files_selected && fetching.has(d.tag)));
}

/**
 * Whether what's at one of a running or failed download's paths was there before it: last written long before the
 * download was grabbed, so the owner put it there. One that can't be looked at may have been, too.
 * (Until now, not when its row last changed: it can have been writing since.)
 */
const isOwners = (dl: DownloadRow, file: string) => !canBeFrom({ ...dl, updated_at: now() }, file, false);

/** The download's half-written files to delete when its torrent has to be removed without them. */
const ownFiles = (dl: DownloadRow, fetching: Set<string>) => onlyIts(dl, besides(dl, fetching)).filter((file) => !isOwners(dl, file));

/**
 * Whether qBittorrent must keep the files when it removes this download's torrent: a name is only taken once its file
 * is on disk, so another download can have been given the same one, or the owner can have put a file there.
 */
function mustKeepFiles(dl: DownloadRow, fetching: Set<string>): boolean {
  if (ownFiles(dl, fetching).length < downloadTargets(dl).length) return true;
  const others = besides(dl, fetching);
  if (!others.length) return false;
  if (getMedia(dl.media_id)!.type === 'movie') return true;
  const mine = coveredEpisodes(dl);
  const covered = episodesOf(others);
  return (
    !mine.size || // no episodes to compare: it could be any of them
    !others.every((d) => accountsForFiles(d, false)) ||
    [...mine].some((id) => covered.has(id))
  );
}

/** Deletes those files. The torrent is already gone, so one that can't be deleted is only warned about. */
async function deleteOwnFiles(dl: DownloadRow, expected: string[], fetching: Set<string>): Promise<void> {
  for (const file of ownFiles(dl, fetching)) {
    for (let attempt = 0; ; attempt++) {
      requireState(dl.id, expected); // never once it's being imported
      // Asked again each time: a new download may have been given this name while we waited.
      if (!ownFiles(dl, fetching).includes(file)) break;
      try {
        await fs.rm(file, { force: true });
        forgetFiles(dl.media_id, [file]);
      } catch (err) {
        // qBittorrent can take a moment to let go of a file (Windows).
        if (['EBUSY', 'EPERM', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '') && attempt < 4) {
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
        console.warn(`[downloads] couldn't delete ${file}: ${(err as Error).message}`);
      }
      break;
    }
  }
}

/** A running download's states while it's being removed: the background check marks it failed when it sees its torrent go. */
const RUNNING = ['queued', 'downloading', 'failed'];

/**
 * Removes a running download's torrent and the files that can only be its own; any other finished file at its paths
 * stays, and still counts as one you have. Throws when qBittorrent can't be reached (nothing is changed then), and
 * when the download is being imported or was removed meanwhile. Returns the torrent's hash, if known.
 */
export async function removeRunning(dl: DownloadRow): Promise<string | null> {
  requireState(dl.id, RUNNING);
  const { torrent, fetching } = await askQbit(dl);
  requireState(dl.id, RUNNING); // the import may have started while we asked
  const keepFiles = mustKeepFiles(dl, fetching);
  // Before anything is deleted: a file Windows is still deleting can't be looked at.
  const owners = downloadTargets(dl).filter((file) => isOwners(dl, file));
  // Not there (removed by hand, or not added yet): nothing to remove, and no telling who wrote what's at its paths.
  if (torrent) await deleteTorrent(torrent.hash, !keepFiles);
  requireState(dl.id, RUNNING);
  // Its half-written files don't count as ones you have. What another download or the owner has put at those paths does.
  const its = onlyIts(dl, besides(dl, fetching).filter((d) => !isRunning(d)));
  forgetFiles(dl.media_id, its.filter((file) => !owners.includes(file)));
  if (torrent && keepFiles) await deleteOwnFiles(dl, RUNNING, fetching);
  return dl.qbit_hash ?? torrent?.hash ?? null;
}

/** Clocks aren't exact, and a file can be written just before its row is. */
const MINUTE = 60_000;
/** How much older than its download a file may look: drives and network folders can keep a clock of their own. */
const DAY = 86400_000;

/** The file's details; null when it isn't there, undefined when that can't be told. */
function look(file: string) {
  try {
    return statSync(file);
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
}

/**
 * Whether what's at a path an imported download put a file at can still be that file. The path alone doesn't say:
 * the owner may have put their own there since. An import's file (moved, or copied to another drive) was
 * - created before the import finished, unlike one that was put there, restored or moved to another drive later;
 * - written while the download ran. A file copied over it on Windows keeps the creation time of the one it replaced,
 *   and one moved over it brings its own, but both keep the time the owner's file was last written.
 * `mustKnow`: a file whose creation time the drive doesn't tell doesn't pass. One that's gone does: nothing to lose.
 */
function canBeFrom(dl: DownloadRow, file: string, mustKnow: boolean): boolean {
  const st = look(file);
  if (!st) return st === null;
  const finished = Date.parse(dl.updated_at) + MINUTE;
  const created = st.birthtimeMs > 0 ? st.birthtimeMs : null;
  if (created === null ? mustKnow : created > finished) return false;
  return st.mtimeMs >= Date.parse(dl.created_at) - DAY && st.mtimeMs <= finished;
}

/** Whether a file has the name and folder the importer would have given the movie, or the episodes in it. */
function hasImportName(dl: DownloadRow, m: MediaRow, file: string, users: EpisodeRow[]): boolean {
  const dirs = [...titleDirs(m), dl.save_path];
  let names: string[];
  if (m.type === 'movie') {
    names = dirs.flatMap((d) => [null, '480p', '720p', '1080p', '2160p'].map((res) => path.join(d, movieFileName(m.folder_name, res, ''))));
  } else {
    const { season, title } = users[0];
    const nums = users.map((e) => e.episode).sort((a, b) => a - b);
    // An episode that had no title yet when it was imported was named without one.
    names = dirs.flatMap((d) => [title, null].map((t) => path.join(d, seasonFolder(season), episodeFileName(m.folder_name, season, nums, t, ''))));
  }
  return names.some((name) => key(name) === key(file.slice(0, -path.extname(file).length)));
}

/**
 * The title's current video files that this imported download put there, each with the episodes using it
 * (none for a movie). What proves it, all of:
 * - The path: the import recorded it, or on older rows qBittorrent was given that name for it. An older row with neither
 *   only counts when it was for one title or episode, and the file has the name the importer gives that.
 * - No later download covers it, even under the same path: clean names are reused, so it may well be the newer
 *   release's file.
 * - The file's times fit the import (`canBeFrom`), so the owner hasn't replaced it.
 */
function filesFrom(dl: DownloadRow, m: MediaRow): { file: string; episodeIds: number[] }[] {
  // An older one that's still running hasn't replaced anything yet.
  const later = otherDownloads(dl, dl.updated_at).filter((d) => d.id > dl.id || !isRunning(d));
  const replacedFiles = filesOf(later);
  const recorded = importedFiles(dl);
  const targets = new Set(downloadTargets(dl).map(key));
  const mine = coveredEpisodes(dl);
  const putThere = (file: string, users: EpisodeRow[]) => {
    if (recorded ? recorded.has(key(file)) : targets.has(key(file))) return canBeFrom(dl, file, false);
    // A pack only owns the files it names: never guess which others were its.
    const guessable = !recorded && !targets.size && (m.type === 'movie' || (mine.size === 1 && users.some((e) => mine.has(e.id))));
    return guessable && hasImportName(dl, m, file, users) && canBeFrom(dl, file, true);
  };

  if (m.type === 'movie') {
    const file = m.file_path;
    return file && !later.length && putThere(file, []) ? [{ file, episodeIds: [] }] : [];
  }

  // One that placed files and says nothing about which could have replaced any of them.
  if (later.some((d) => !isRunning(d) && !d.imported_files && !coveredEpisodes(d).size)) return [];
  const replaced = episodesOf(later);
  // By file: one can hold several episodes, and it stays if any of them was replaced.
  const byFile = new Map<string, EpisodeRow[]>();
  for (const e of getEpisodes(m.id)) if (e.file_path) byFile.set(key(e.file_path), [...(byFile.get(key(e.file_path)) ?? []), e]);
  return [...byFile]
    .filter(([file, users]) => !replacedFiles.has(file) && !users.some((e) => replaced.has(e.id)) && putThere(users[0].file_path!, users))
    .map(([, users]) => ({ file: users[0].file_path!, episodeIds: users.map((e) => e.id) }));
}

/** The library folder a title's file is in. */
const libraryFolder = (m: MediaRow, file: string) => titleDirs(m).map((d) => path.dirname(d)).find((r) => isInside(file, r)) ?? m.root_folder;

/** Whether a file is really gone: on an unplugged drive it only looks that way. */
const isGone = (m: MediaRow, file: string) => look(file) === null && existsSync(libraryFolder(m, file));

/** An unplugged drive must not look like a deleted file (the same guard as the library scan's). */
function requireLibraryFolder(m: MediaRow, file: string) {
  const root = libraryFolder(m, file);
  if (!existsSync(root)) throw refusal(`Could not delete ${file}: its library folder ${root} isn't there (is the drive connected?)`, 409);
}

/** Re-reads a row after waiting on something: it may have been removed, or moved on, meanwhile. */
function requireState(id: number, state: string[]) {
  const row = db.prepare('SELECT state FROM downloads WHERE id = ?').get(id) as { state: string } | undefined;
  if (!row) throw refusal('Download not found', 404);
  if (!state.includes(row.state)) throw refusal(BEING_IMPORTED, 409);
}

/** Removes a title's block list entries for a release, by name or hash. Returns the hash they knew, if any. */
function removeBlocks(mediaId: number, title: string, hash: string | null): string | null {
  const name = title.trim().toLowerCase();
  const wanted = hash?.toLowerCase() ?? null;
  const rows = db.prepare('SELECT id, info_hash, title FROM release_blocklist WHERE media_id = ?').all(mediaId) as { id: number; info_hash: string | null; title: string }[];
  const same = rows.filter((r) => r.title.trim().toLowerCase() === name || (wanted !== null && r.info_hash === wanted));
  for (const r of same) db.prepare('DELETE FROM release_blocklist WHERE id = ?').run(r.id);
  return wanted ?? same.find((r) => r.info_hash)?.info_hash ?? null;
}

export interface BlacklistResult {
  deletedFiles: number;
  /** An imported download's title still has this many files it was for: they weren't, or may not have been, its own. */
  keptFiles: number;
  searching: boolean;
}

/**
 * An admin's "never this release again": blocks it for its title, removes it (the torrent, or the files it was
 * imported as) and searches for another one. `saidImported` false: they weren't told that an imported file goes too.
 */
export async function blacklistDownload(id: number, saidImported?: boolean): Promise<BlacklistResult> {
  const dl = db.prepare('SELECT * FROM downloads WHERE id = ?').get(id) as DownloadRow | undefined;
  if (!dl) throw refusal('Download not found', 404);
  // Its torrent is already gone from qBittorrent and its files are being moved.
  if (dl.state === 'importing') throw refusal(BEING_IMPORTED, 409);
  if (dl.state === 'imported' && saidImported === false) throw refusal(IMPORTED_SINCE, 409);

  const active = dl.state === 'queued' || dl.state === 'downloading';
  const expected = active ? RUNNING : [dl.state];
  let hash = dl.qbit_hash;
  let deletedFiles = 0;
  const kept = new Set<string>();
  let searchFor = episodeIdsOf(dl);
  let searching = true;
  if (active) {
    hash = await removeRunning(dl);
  } else if (dl.state === 'failed' && hash) {
    // A torrent with errors or missing files is still in qBittorrent; most others are long gone. Not worth failing
    // over if it can't be asked, but then nothing is deleted.
    const warn = (err: Error) => console.warn(`[blacklist] couldn't remove "${dl.release_title}" from qBittorrent: ${err.message}`);
    const found = await askQbit(dl).catch(warn);
    requireState(id, expected);
    if (found?.torrent) {
      const { torrent, fetching } = found;
      const keepFiles = mustKeepFiles(dl, fetching);
      const removed = await deleteTorrent(torrent.hash, !keepFiles).then(() => true, warn);
      if (removed && keepFiles) await deleteOwnFiles(dl, expected, fetching);
    }
  } else if (dl.state === 'imported') {
    const m = getMedia(dl.media_id)!;
    const files = filesFrom(dl, m);
    const recorded = importedFiles(dl);
    const covered = new Set([...coveredEpisodes(dl), ...files.flatMap((f) => f.episodeIds)]);
    for (const e of getEpisodes(m.id)) if (e.file_path && recorded?.has(key(e.file_path))) covered.add(e.id);
    for (const { file } of files) requireLibraryFolder(m, file);
    for (const { file } of files) {
      try {
        await fs.rm(file);
        deletedFiles++;
      } catch (err) {
        // Already gone: nothing to delete, but it still needs forgetting.
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw refusal(`Could not delete ${file} (is it being played?): ${(err as Error).message}`, 409);
        }
      }
      // One at a time, so a later failure leaves the files already deleted forgotten.
      forgetFiles(dl.media_id, [file]);
    }
    // What it was for and has no file now, however that came about, is searched for; the rest was kept.
    const rows = m.type === 'movie' ? [getMedia(m.id)!] : getEpisodes(m.id).filter((e) => covered.has(e.id));
    const missing = rows.filter((r) => !r.file_path || isGone(m, r.file_path));
    for (const r of rows) if (r.file_path && !missing.includes(r)) kept.add(key(r.file_path));
    forgetFiles(dl.media_id, missing.flatMap((r) => r.file_path ?? []));
    searchFor = m.type === 'movie' ? [] : missing.map((e) => e.id);
    searching = missing.length > 0;
  }
  requireState(id, expected); // a second click may have got here first

  hash = removeBlocks(dl.media_id, dl.release_title, hash);
  blockRelease(dl.media_id, hash, dl.release_title, BLACKLISTED);
  // Bundles offered for the title: this one isn't a choice any more.
  const name = dl.release_title.trim().toLowerCase();
  for (const s of db.prepare("SELECT id, title FROM suggestions WHERE media_id = ? AND status = 'pending'").all(dl.media_id) as { id: number; title: string }[]) {
    if (s.title.trim().toLowerCase() === name) db.prepare('DELETE FROM suggestions WHERE id = ?').run(s.id);
  }
  db.prepare('DELETE FROM downloads WHERE id = ?').run(dl.id);
  const deleted = deletedFiles > 1 ? ` and deleted its ${deletedFiles} files` : deletedFiles ? ' and deleted its file' : '';
  logHistory(
    dl.media_id,
    'removed',
    `Blacklisted "${dl.release_title}"${deleted}${searching ? '. Looking for another release.' : ''}`,
  );
  if (searching) {
    // Not awaited: a search can take a while.
    void import('./grabber.js')
      .then(({ queueSearch }) => queueSearch(dl.media_id, searchFor))
      .catch((err) => console.warn(`[blacklist] re-search after "${dl.release_title}" failed: ${(err as Error).message}`));
  }
  return { deletedFiles, keptFiles: kept.size, searching };
}

export function listBlocked(mediaId: number): { id: number; title: string; reason: string | null; created_at: string }[] {
  return db
    .prepare('SELECT id, title, reason, created_at FROM release_blocklist WHERE media_id = ? ORDER BY id DESC')
    .all(mediaId) as { id: number; title: string; reason: string | null; created_at: string }[];
}

/** Lets a blocked release be grabbed again. False when there was no such entry. */
export function unblock(id: number): boolean {
  const row = db.prepare('SELECT media_id, info_hash, title FROM release_blocklist WHERE id = ?').get(id) as
    | { media_id: number; info_hash: string | null; title: string }
    | undefined;
  if (!row) return false;
  // Older entries for the same release would keep it blocked.
  removeBlocks(row.media_id, row.title, row.info_hash);
  return true;
}
