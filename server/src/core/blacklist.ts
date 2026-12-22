import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../clients/http.js';
import { deleteTorrent, listTorrents } from '../clients/qbittorrent.js';
import { db, logHistory, type DownloadRow } from '../db.js';
import { blockRelease, downloadTargets, forgetFiles } from './downloads.js';

const key = (file: string) => path.resolve(file).toLowerCase();
const episodeIdsOf = (dl: Pick<DownloadRow, 'episode_ids'>) => JSON.parse(dl.episode_ids || '[]') as number[];

/** A just-queued download has no hash yet: its torrent is found by the tag it was added with. */
async function torrentHash(dl: DownloadRow): Promise<string | null> {
  if (dl.qbit_hash) return dl.qbit_hash;
  const torrents = await listTorrents();
  return torrents.find((t) => t.tags.split(',').some((tag) => tag.trim() === dl.tag))?.hash ?? null;
}

/**
 * The title's current video files that this imported download put there, each with the episodes using it
 * (none for a movie). Anything a later download covers is left out, even under the same path: clean names are
 * reused, so it may well be the newer release's file.
 */
function filesFrom(dl: DownloadRow): { file: string; episodeIds: number[] }[] {
  const later = db
    .prepare("SELECT episode_ids FROM downloads WHERE media_id = ? AND id > ? AND state IN ('queued','downloading','importing','imported')")
    .all(dl.media_id, dl.id) as Pick<DownloadRow, 'episode_ids'>[];
  const targets = new Set(downloadTargets(dl).map(key));
  const putThere = (file: string) => !targets.size || targets.has(key(file));

  const media = db.prepare('SELECT type, file_path FROM media WHERE id = ?').get(dl.media_id) as { type: string; file_path: string | null };
  if (media.type === 'movie') {
    return !later.length && media.file_path && putThere(media.file_path) ? [{ file: media.file_path, episodeIds: [] }] : [];
  }

  const replaced = new Set(later.flatMap(episodeIdsOf));
  const mine = new Set([...episodeIdsOf(dl), ...Object.values(JSON.parse(dl.renamed ?? '{}') as Record<string, number[]>).flat()]);
  const episodes = db.prepare('SELECT id, file_path FROM episodes WHERE media_id = ? AND file_path IS NOT NULL').all(dl.media_id) as { id: number; file_path: string }[];
  // By file: one can hold several episodes, and it stays if any of them was replaced.
  const byFile = new Map<string, typeof episodes>();
  for (const e of episodes) byFile.set(key(e.file_path), [...(byFile.get(key(e.file_path)) ?? []), e]);
  return [...byFile.values()]
    .filter((users) => users.some((e) => mine.has(e.id)) && !users.some((e) => replaced.has(e.id)) && putThere(users[0].file_path))
    .map((users) => ({ file: users[0].file_path, episodeIds: users.map((e) => e.id) }));
}

/**
 * An admin's "never this release again": blocks it for its title, removes it (the torrent, or the files it was
 * imported as) and searches for another one.
 */
export async function blacklistDownload(id: number): Promise<{ deletedFiles: number; searching: boolean }> {
  const dl = db.prepare('SELECT * FROM downloads WHERE id = ?').get(id) as DownloadRow | undefined;
  if (!dl) throw new HttpError('Download not found', 404);
  // Its torrent is already gone from qBittorrent and its files are being moved.
  if (dl.state === 'importing') throw new HttpError('This download is being imported right now. Try again in a moment.', 409);

  const active = dl.state === 'queued' || dl.state === 'downloading';
  let hash = dl.qbit_hash;
  let deletedFiles = 0;
  let searchFor = episodeIdsOf(dl);
  if (active) {
    // Throws when qBittorrent can't be reached, before anything is changed.
    hash = await torrentHash(dl);
    if (hash) await deleteTorrent(hash, true);
    forgetFiles(dl.media_id, downloadTargets(dl));
  } else if (dl.state === 'imported') {
    searchFor = [];
    for (const { file, episodeIds } of filesFrom(dl)) {
      try {
        await fs.rm(file, { force: true });
      } catch (err) {
        throw new HttpError(`Could not delete ${file} (is it being played?): ${(err as Error).message}`, 409);
      }
      // One at a time, so a later failure leaves the files already deleted forgotten.
      forgetFiles(dl.media_id, [file]);
      deletedFiles++;
      searchFor.push(...episodeIds);
    }
  }

  const searching = active || dl.state === 'failed' || deletedFiles > 0;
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
  return Number(db.prepare('DELETE FROM release_blocklist WHERE id = ?').run(id).changes) > 0;
}
