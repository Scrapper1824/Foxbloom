export interface SlowCheck {
  /** Playback (re)started or jumped at `atMs`: events in the next 3 s are ignored and the window is cleared. */
  grace(atMs: number): void;
  /** Turns counting on or off (off while paused or buffering); either way the window is cleared. */
  counting(on: boolean): void;
  /** A frame was drawn at `atMs` and took `tookMs`. */
  rendered(atMs: number, tookMs: number): void;
  /** A frame was due at `atMs` but skipped because a render was still in flight. */
  skipped(atMs: number): void;
  /** True once styled subtitles have been too slow; stays true. */
  tooSlow(): boolean;
}

const WINDOW_MS = 5000;
const GRACE_MS = 3000;
const AVERAGE_LIMIT_MS = 250;

interface Sample {
  at: number;
  took: number; // -1 for a skipped frame
}

/**
 * Decides when styled subtitles should give up: an average render over 250 ms, or more than a third of frames
 * skipped, across 5 s of counted playback. Needs a full 5 s of counting before it can fire, so one slow first
 * frame can't trip it.
 */
export function createSlowCheck(): SlowCheck {
  let samples: Sample[] = [];
  let on = true;
  let ignoreUntil = 0;
  let startedAt = -1; // time of the first counted event (or the end of grace); -1 until known
  let slow = false;

  const reset = () => {
    samples = [];
    startedAt = -1;
  };

  const add = (atMs: number, took: number) => {
    if (slow || !on || atMs < ignoreUntil) return;
    if (startedAt < 0) startedAt = atMs;
    samples.push({ at: atMs, took: took });
    while (samples.length && samples[0].at <= atMs - WINDOW_MS) samples.shift();
    if (atMs - startedAt < WINDOW_MS) return;

    let skipped = 0;
    let rendered = 0;
    let total = 0;
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].took < 0) skipped++;
      else {
        rendered++;
        total += samples[i].took;
      }
    }
    if (skipped * 3 > skipped + rendered || (rendered > 0 && total / rendered > AVERAGE_LIMIT_MS)) slow = true;
  };

  return {
    grace(atMs) {
      reset();
      ignoreUntil = atMs + GRACE_MS;
      startedAt = ignoreUntil;
    },
    counting(next) {
      on = next;
      ignoreUntil = 0;
      reset();
    },
    rendered(atMs, tookMs) {
      add(atMs, tookMs);
    },
    skipped(atMs) {
      add(atMs, -1);
    },
    tooSlow() {
      return slow;
    },
  };
}
