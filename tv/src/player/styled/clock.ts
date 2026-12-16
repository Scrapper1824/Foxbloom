export interface SubClock {
  /** The position in seconds at `atMs` (the caller's timestamp). Re-reads the player at most every 250 ms, and only while running. */
  now(atMs: number): number;
  /** Re-reads the player's position straight away (after a seek). */
  resync(atMs: number): void;
  /** Tells the clock whether the video is advancing; a stopped clock holds its position. */
  setRunning(on: boolean, atMs: number): void;
}

/** The player is only asked for its time this often; in between the clock extrapolates. */
const READ_EVERY_MS = 250;

/**
 * A clock for subtitles. Reading the player's time is a slow, blocking call into the Android bridge, so it is
 * read at most every 250 ms and, while the video is running, extrapolated from the caller's timestamps between reads.
 */
export function createSubClock(read: () => number): SubClock {
  let last = 0;
  let lastAt = 0;
  let running = false;
  let hasRead = false;

  const reread = (atMs: number) => {
    last = read();
    lastAt = atMs;
    hasRead = true;
  };
  const position = (atMs: number) => (running ? last + (atMs - lastAt) / 1000 : last);

  return {
    now(atMs) {
      if (!hasRead || (running && atMs - lastAt >= READ_EVERY_MS)) reread(atMs);
      return position(atMs);
    },
    resync(atMs) {
      reread(atMs);
    },
    setRunning(on, atMs) {
      if (on === running) return;
      if (!on) last = position(atMs);
      lastAt = atMs;
      running = on;
    },
  };
}
