import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../clients/http.js';
import { deleteTorrent, listTorrents } from '../clients/qbittorrent.js';
import { db, getMedia, logHistory, type DownloadRow, type MediaRow } from '../db.js';
import { blockRelease, downloadTargets, forgetFiles, renamedFiles } from './downloads.js';
import { isInside } from './importer.js';
import { titleDirs } from './rootFolders.js';

const key = (file: string) => path.resolve(file).toLowerCase();
const BEING_IMPORTED = 'This download is being imported right now. Try again in a moment.';
const episodeIdsOf = (dl: Pick<DownloadRow, 'episode_ids'>) => JSON.parse(dl.episode_ids || '[]') as number[];

/** A just-queued download has no hash yet: its torrent is found by the tag it was added with. */
async function torrentHash(dl: DownloadRow): Promise<string | null> {
  if (dl.qbit_hash) return dl.qbit_hash;
  const torrents = await listTorrents();
  return torrents.find((t) => t.tags.split(',').some((tag) => tag.trim() === dl.tag))?.hash ?? null;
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
 * The title's current video files that this imported download put there, each with the episodes using it
 * (none for a movie). Anything a later download covers is left out, even under the same path: clean names are
 * reused, so it may well be the newer release's file.
 */
function filesFrom(dl: DownloadRow, m: MediaRow): { file: string; episodeIds: number[] }[] {
  // Later: grabbed after this one, or finished after it (an older download can finish last and overwrite).
  const later = db
    .prepare(
      `SELECT episode_ids, renamed, imported_files FROM downloads WHERE media_id = ? AND id != ?
       AND ((id > ? AND state IN ('queued','downloading','importing','imported')) OR (state = 'imported' AND updated_at > ?))`,
    )
    .all(dl.media_id, dl.id, dl.id, dl.updated_at) as Pick<DownloadRow, 'episode_ids' | 'renamed' | 'imported_files'>[];
  const replacedFiles = new Set(later.flatMap((d) => [...(importedFiles(d) ?? [])]));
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

  const replaced = new Set(later.flatMap((d) => [...coveredEpisodes(d)]));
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
  const expected = active ? ['queued', 'downloading'] : [dl.state];
  let hash = dl.qbit_hash;
  let deletedFiles = 0;
  let goneFiles = 0;
  let searchFor = episodeIdsOf(dl);
  if (active) {
    // Throws when qBittorrent can't be reached, before anything is changed.
    hash = await torrentHash(dl);
    requireState(id, expected); // the import may have started while we asked
    if (hash) await deleteTorrent(hash, true);
    requireState(id, expected);
    forgetFiles(dl.media_id, downloadTargets(dl));
  } else if (dl.state === 'failed' && hash) {
    // A torrent with errors or missing files is still in qBittorrent. Not worth failing over if it can't be asked.
    await deleteTorrent(hash, true).catch((err) => console.warn(`[blacklist] couldn't remove "${dl.release_title}" from qBittorrent: ${(err as Error).message}`));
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
