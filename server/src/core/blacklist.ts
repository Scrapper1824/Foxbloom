import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../clients/http.js';
import { deleteTorrent, listTorrents, type QbitTorrent } from '../clients/qbittorrent.js';
import { db, getMedia, logHistory, type DownloadRow, type MediaRow } from '../db.js';
import { blockRelease, downloadTargets, forgetFiles, renamedFiles } from './downloads.js';
import { isInside } from './importer.js';
import { titleDirs } from './rootFolders.js';

const key = (file: string) => path.resolve(file).toLowerCase();
const BEING_IMPORTED = 'This download is being imported right now. Try again in a moment.';
const episodeIdsOf = (dl: Pick<DownloadRow, 'episode_ids'>) => JSON.parse(dl.episode_ids || '[]') as number[];

/**
 * The download's torrent, if qBittorrent has it: by hash, or for a just-queued download that has none yet, by the tag
 * it was added with. Asked because qBittorrent also says yes to removing a torrent it no longer has.
 */
async function findTorrent(dl: DownloadRow): Promise<QbitTorrent | undefined> {
  const torrents = await listTorrents();
  const hash = dl.qbit_hash?.toLowerCase();
  return torrents.find((t) => (hash ? t.hash.toLowerCase() === hash : t.tags.split(',').some((tag) => tag.trim() === dl.tag)));
}

/** The episodes a download is for: the ones it was grabbed for and the ones its files were named after. */
function coveredEpisodes(dl: Pick<DownloadRow, 'episode_ids' | 'renamed'>): Set<number> {
  return new Set([...episodeIdsOf(dl), ...Object.values(renamedFiles(dl)).flat()]);
}

/** The paths the import recorded (compared form), or null on a download imported before they were recorded. */
function importedFiles(dl: Pick<DownloadRow, 'imported_files'>): Set<string> | null {
  return dl.imported_files ? new Set((JSON.parse(dl.imported_files) as string[]).map(key)) : null;
}

/**
 * The title's other downloads that may have put their files where this one's are: grabbed after it, or finished
 * after `since` (an older download can finish last and overwrite). One whose import failed had finished downloading
 * and may have placed files before failing; other failed ones don't count.
 */
function laterDownloads(dl: DownloadRow, since: string) {
  return db
    .prepare(
      `SELECT state, episode_ids, renamed, imported_files, save_path, files_selected FROM downloads WHERE media_id = ? AND id != ?
       AND ((id > ? AND state IN ('queued','downloading','importing','imported'))
         OR (state = 'imported' AND updated_at > ?)
         OR (state = 'failed' AND error LIKE 'Import failed%' AND (id > ? OR updated_at > ?)))`,
    )
    .all(dl.media_id, dl.id, dl.id, since, dl.id, since) as Pick<DownloadRow, 'state' | 'episode_ids' | 'renamed' | 'imported_files' | 'save_path' | 'files_selected'>[];
}

const filesOf = (downloads: Pick<DownloadRow, 'imported_files'>[]) => new Set(downloads.flatMap((d) => [...(importedFiles(d) ?? [])]));
const episodesOf = (downloads: Pick<DownloadRow, 'episode_ids' | 'renamed'>[]) => new Set(downloads.flatMap((d) => [...coveredEpisodes(d)]));

/**
 * What removing a download's torrent may touch. A name is only taken once its file is on disk, so a newer download
 * can be given the same one: then qBittorrent keeps the files. `unfinished` are the paths that still only ever held
 * this download's half-written files.
 */
function torrentFilesOf(dl: DownloadRow): { keepFiles: boolean; unfinished: string[] } {
  // Since it was grabbed, not since it last changed: every check on a running download updates it.
  const later = laterDownloads(dl, dl.created_at);
  const targets = downloadTargets(dl);
  if (!later.length) return { keepFiles: false, unfinished: targets };
  const movie = getMedia(dl.media_id)!.type === 'movie';
  const mine = coveredEpisodes(dl);
  const replaced = episodesOf(later);
  const newerFiles = filesOf(later);
  // A show download with no episodes to compare could be any of them.
  const keepFiles = movie || !mine.size || [...mine].some((id) => replaced.has(id)) || targets.some((t) => newerFiles.has(key(t)));

  // Paths a newer download has already filled hold its file, which still counts.
  const placed = later.filter((d) => d.state !== 'queued' && d.state !== 'downloading');
  const placedFiles = filesOf(placed);
  const placedEpisodes = episodesOf(placed);
  const renamed = renamedFiles(dl);
  const unfinished = Object.keys(renamed)
    .filter((rel) => !(movie ? placed.length : !mine.size || renamed[rel].some((id) => placedEpisodes.has(id))))
    .map((rel) => path.resolve(dl.save_path, rel))
    .filter((t) => !placedFiles.has(key(t)));
  return { keepFiles, unfinished };
}

/**
 * A download's own half-written files that no later download has a claim on: the ones to delete when its torrent
 * had to be removed without its files, or the library scan would take them for episodes you have.
 */
function ownFiles(dl: DownloadRow): string[] {
  const later = laterDownloads(dl, dl.created_at);
  const movie = getMedia(dl.media_id)!.type === 'movie';
  // A movie download that may be using any of these paths: one still waiting for its file names, or one whose import
  // put files somewhere it never named. (A running one that got no clean names has no claim.)
  const unnamed = (d: (typeof later)[number]) =>
    d.state === 'queued' || d.state === 'downloading'
      ? !d.files_selected
      : d.state !== 'imported' && !Object.keys(renamedFiles(d)).length;
  if (movie && later.some(unnamed)) return [];
  const theirs = new Set([...filesOf(later), ...later.flatMap((d) => downloadTargets(d).map(key))]);
  const replaced = episodesOf(later);
  return Object.entries(renamedFiles(dl))
    .filter(([, ids]) => movie || (ids.length > 0 && !ids.some((id) => replaced.has(id))))
    .map(([rel]) => path.resolve(dl.save_path, rel))
    .filter((file) => !theirs.has(key(file)));
}

/** Deletes those files. The torrent is already gone, so one that can't be deleted is only warned about. */
async function deleteOwnFiles(dl: DownloadRow, expected: string[]): Promise<void> {
  for (const file of ownFiles(dl)) {
    for (let attempt = 0; ; attempt++) {
      requireState(dl.id, expected); // never once it's being imported
      // Asked again each time: a new download may have been given this name while we waited.
      if (!ownFiles(dl).includes(file)) break;
      try {
        await fs.rm(file, { force: true });
        forgetFiles(dl.media_id, [file]);
      } catch (err) {
        // qBittorrent can take a moment to let go of a file (Windows).
        if (['EBUSY', 'EPERM', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '') && attempt < 4) {
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
        console.warn(`[blacklist] couldn't delete ${file}: ${(err as Error).message}`);
      }
      break;
    }
  }
}

/**
 * The title's current video files that this imported download put there, each with the episodes using it
 * (none for a movie). Anything a later download covers is left out, even under the same path: clean names are
 * reused, so it may well be the newer release's file.
 */
function filesFrom(dl: DownloadRow, m: MediaRow): { file: string; episodeIds: number[] }[] {
  const later = laterDownloads(dl, dl.updated_at);
  const replacedFiles = filesOf(later);
  const recorded = importedFiles(dl);
  const targets = new Set(downloadTargets(dl).map(key));
  const mine = coveredEpisodes(dl);
  // Without a record, a download of one title or episode may have been renamed at import, so any current file of it
  // counts when nothing was named up front. A pack only owns the files it names: never guess which others were its.
  const guessable = m.type === 'movie' || mine.size === 1;
  const putThere = (file: string) => (recorded ? recorded.has(key(file)) : targets.has(key(file)) || (guessable && !targets.size));

  if (m.type === 'movie') {
    const file = m.file_path;
    return file && !later.length && putThere(file) ? [{ file, episodeIds: [] }] : [];
  }

  const replaced = episodesOf(later);
  const episodes = db.prepare('SELECT id, file_path FROM episodes WHERE media_id = ? AND file_path IS NOT NULL').all(dl.media_id) as { id: number; file_path: string }[];
  // By file: one can hold several episodes, and it stays if any of them was replaced.
  const byFile = new Map<string, typeof episodes>();
  for (const e of episodes) byFile.set(key(e.file_path), [...(byFile.get(key(e.file_path)) ?? []), e]);
  return [...byFile]
    .filter(([file, users]) => {
      if (replacedFiles.has(file) || users.some((e) => replaced.has(e.id)) || !putThere(file)) return false;
      // With nothing naming the file, it must at least hold the episode the download was for.
      return !!recorded || targets.has(file) || users.some((e) => mine.has(e.id));
    })
    .map(([, users]) => ({ file: users[0].file_path, episodeIds: users.map((e) => e.id) }));
}

/** An unplugged drive must not look like a deleted file (the same guard as the library scan's). */
function requireLibraryFolder(m: MediaRow, file: string) {
  const root = titleDirs(m).map((d) => path.dirname(d)).find((r) => isInside(file, r)) ?? m.root_folder;
  if (!existsSync(root)) throw new HttpError(`Could not delete ${file}: its library folder ${root} isn't there (is the drive connected?)`, 409);
}

/** Re-reads a row after waiting on something: it may have been removed, or moved on, meanwhile. */
function requireState(id: number, state: string[]) {
  const row = db.prepare('SELECT state FROM downloads WHERE id = ?').get(id) as { state: string } | undefined;
  if (!row) throw new HttpError('Download not found', 404);
  if (!state.includes(row.state)) throw new HttpError(BEING_IMPORTED, 409);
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

/**
 * An admin's "never this release again": blocks it for its title, removes it (the torrent, or the files it was
 * imported as) and searches for another one.
 */
export async function blacklistDownload(id: number): Promise<{ deletedFiles: number; searching: boolean }> {
  const dl = db.prepare('SELECT * FROM downloads WHERE id = ?').get(id) as DownloadRow | undefined;
  if (!dl) throw new HttpError('Download not found', 404);
  // Its torrent is already gone from qBittorrent and its files are being moved.
  if (dl.state === 'importing') throw new HttpError(BEING_IMPORTED, 409);

  const active = dl.state === 'queued' || dl.state === 'downloading';
  // The background check marks a running row failed when it sees our removal of its torrent: that's no reason to stop.
  const expected = active ? ['queued', 'downloading', 'failed'] : [dl.state];
  let hash = dl.qbit_hash;
  let deletedFiles = 0;
  let goneFiles = 0;
  let searchFor = episodeIdsOf(dl);
  if (active) {
    // Throws when qBittorrent can't be reached, before anything is changed.
    const torrent = await findTorrent(dl);
    hash = dl.qbit_hash ?? torrent?.hash ?? null;
    requireState(id, expected); // the import may have started while we asked
    const { keepFiles, unfinished } = torrentFilesOf(dl);
    if (hash) await deleteTorrent(hash, !keepFiles);
    requireState(id, expected);
    forgetFiles(dl.media_id, unfinished);
    // Without the torrent there's no telling that what's at those paths is still what it wrote.
    if (keepFiles && torrent) await deleteOwnFiles(dl, expected);
  } else if (dl.state === 'failed' && hash) {
    // A torrent with errors or missing files is still in qBittorrent; most others are long gone. Not worth failing
    // over if it can't be asked, but then nothing is deleted.
    const warn = (err: Error) => console.warn(`[blacklist] couldn't remove "${dl.release_title}" from qBittorrent: ${err.message}`);
    const torrent = await findTorrent(dl).catch(warn);
    requireState(id, expected);
    if (torrent) {
      const { keepFiles } = torrentFilesOf(dl);
      const removed = await deleteTorrent(hash, !keepFiles).then(() => true, warn);
      if (removed && keepFiles) await deleteOwnFiles(dl, expected);
    }
  } else if (dl.state === 'imported') {
    searchFor = [];
    const m = getMedia(dl.media_id)!;
    const files = filesFrom(dl, m);
    for (const { file } of files) requireLibraryFolder(m, file);
    for (const { file, episodeIds } of files) {
      try {
        await fs.rm(file);
        deletedFiles++;
      } catch (err) {
        // Already gone: nothing to delete, but it still needs forgetting and replacing.
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw new HttpError(`Could not delete ${file} (is it being played?): ${(err as Error).message}`, 409);
        }
      }
      // One at a time, so a later failure leaves the files already deleted forgotten.
      forgetFiles(dl.media_id, [file]);
      goneFiles++;
      searchFor.push(...episodeIds);
    }
  }
  requireState(id, expected); // a second click may have got here first

  const searching = active || dl.state === 'failed' || goneFiles > 0;
  hash = removeBlocks(dl.media_id, dl.release_title, hash);
  blockRelease(dl.media_id, hash, dl.release_title, 'blacklisted by you');
  db.prepare('DELETE FROM downloads WHERE id = ?').run(dl.id);
  logHistory(
    dl.media_id,
    'removed',
    `Blacklisted "${dl.release_title}"${deletedFiles ? ' and deleted its file' : ''}${searching ? '. Looking for another release.' : ''}`,
  );
  if (searching) {
    // Not awaited: a search can take a while.
    void import('./grabber.js')
      .then(({ autoSearch }) => autoSearch(dl.media_id, { force: true, ...(searchFor.length ? { episodeIds: searchFor } : {}) }))
      .catch((err) => console.warn(`[blacklist] re-search after "${dl.release_title}" failed: ${(err as Error).message}`));
  }
  return { deletedFiles, searching };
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
