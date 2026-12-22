import { describe, expect, it } from 'vitest';
import { blacklistQuestion, blacklistResult } from './blacklistText';

const ask = (over: Partial<Parameters<typeof blacklistQuestion>[0]> = {}) =>
  blacklistQuestion({ release_title: 'Show.S01', state: 'imported', episode_ids: '[]', file_count: null, ...over }, 'Show');

describe('what the Blacklist dialog asks', () => {
  const single = `"Show.S01" won't be grabbed again for Show. If it's still the file you have, that file is deleted and Foxbloom looks for another release.`;

  it('says how many files go when the import placed more than one', () => {
    expect(ask({ file_count: 8, episode_ids: '[1]' })).toBe(
      `"Show.S01" won't be grabbed again for Show. Every file that came from this download is deleted (8 files), and Foxbloom looks for another release.`,
    );
  });
  it('says that every file goes when a pack’s files weren’t recorded', () => {
    expect(ask({ episode_ids: '[1,2]' })).toBe(
      `"Show.S01" won't be grabbed again for Show. Every file that came from this download is deleted, and Foxbloom looks for another release.`,
    );
  });
  it('speaks of one file otherwise', () => {
    expect(ask()).toBe(single);
    expect(ask({ episode_ids: '[1]' })).toBe(single);
    expect(ask({ file_count: 1, episode_ids: '[1,2]' })).toBe(single);
  });
  it.each(['queued', 'downloading', 'failed'] as const)('doesn’t speak of files for one that is %s', (state) => {
    expect(ask({ state, episode_ids: '[1,2]' })).toBe(
      `"Show.S01" will be removed and won't be grabbed again for Show. Foxbloom will look for another release if one is still needed.`,
    );
  });
});

describe('what the Blacklist dialog says afterwards', () => {
  const say = (deletedFiles: number, keptFiles: number, searching: boolean) => blacklistResult({ deletedFiles, keptFiles, searching }, 'Show.S01', 'Show');

  it('says nothing when no file was kept', () => {
    expect(say(1, 0, true)).toBeNull();
    expect(say(0, 0, true)).toBeNull();
    expect(say(0, 0, false)).toBeNull();
  });
  it('says that the file was kept, and when nothing is searched for', () => {
    const kept = `"Show.S01" won't be grabbed again for Show. The file you have now was kept: a newer download or you replaced it, or Foxbloom can't tell that it came from this download.`;
    expect(say(0, 1, true)).toBe(kept);
    expect(say(0, 1, false)).toBe(`${kept} No search was started.`);
  });
  it('counts what was deleted and what was kept', () => {
    expect(say(1, 1, true)).toBe(
      `"Show.S01" won't be grabbed again for Show. 1 file deleted. 1 kept: a newer download or you replaced it, or Foxbloom can't tell that it came from this download.`,
    );
    expect(say(6, 2, true)).toBe(
      `"Show.S01" won't be grabbed again for Show. 6 files deleted. 2 kept: a newer download or you replaced them, or Foxbloom can't tell that they came from this download.`,
    );
  });
});
