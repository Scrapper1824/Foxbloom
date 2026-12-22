import type { Download } from './api';

/** The server's answer to blacklisting a release. */
export interface BlacklistAnswer {
  deletedFiles: number;
  /** Files of an imported download's title that weren't deleted. */
  keptFiles: number;
  searching: boolean;
}

/** What blacklisting this download does, asked before it happens. */
export function blacklistQuestion(d: Pick<Download, 'release_title' | 'state' | 'episode_ids' | 'file_count'>, title: string): string {
  const blocked = `won't be grabbed again for ${title}.`;
  if (d.state !== 'imported') {
    return `"${d.release_title}" will be removed and ${blocked} Foxbloom will look for another release if one is still needed.`;
  }
  // Older downloads don't know how many files they were: a pack for several episodes had several.
  const several = d.file_count === null ? (JSON.parse(d.episode_ids) as number[]).length > 1 : d.file_count > 1;
  return several
    ? `"${d.release_title}" ${blocked} Every file that came from this download is deleted${d.file_count ? ` (${d.file_count} files)` : ''}, and Foxbloom looks for another release.`
    : `"${d.release_title}" ${blocked} If it's still the file you have, that file is deleted and Foxbloom looks for another release.`;
}

/** What to say afterwards; null when everything went as asked. */
export function blacklistResult(r: BlacklistAnswer, release: string, title: string): string | null {
  if (!r.keptFiles) return null;
  const blocked = `"${release}" won't be grabbed again for ${title}.`;
  if (!r.deletedFiles) {
    return `${blocked} The file you have now was kept: a newer download or you replaced it, or Foxbloom can't tell that it came from this download.${r.searching ? '' : ' No search was started.'}`;
  }
  const [it, they] = r.keptFiles === 1 ? ['it', 'it'] : ['them', 'they'];
  return `${blocked} ${r.deletedFiles} file${r.deletedFiles === 1 ? '' : 's'} deleted. ${r.keptFiles} kept: a newer download or you replaced ${it}, or Foxbloom can't tell that ${they} came from this download.`;
}
