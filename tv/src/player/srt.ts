export interface Cue {
  start: number;
  end: number;
  text: string;
}

const TIME = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/;

/** An ASS drawing's outline: drawing commands (m, n, l, b, s, p, c) and numbers only, starting with a move. */
const DRAWING = /^m\s+-?[\d.]+\s+-?[\d.]+[\smnlbspc\d.-]*$/i;

const secs = (h: string, m: string, s: string, ms: string) => Number(h) * 3600 + Number(m) * 60 + Number(s) + Number((ms + '00').slice(0, 3)) / 1000;

/**
 * Reads SRT text into cues sorted by start time (seconds). Styling is dropped: ASS override tags left in by the
 * conversion (`{\an8}`) and HTML-ish tags (`<i>`, `<font …>`), since the TV shows subtitles as plain text.
 * Anime subtitles (ASS) also leave `\h` (a hard space) and `\n` (a soft line break) as text, which become spaces,
 * and drawn shapes as their outline (`m 0 0 l 345 0 …`), which are dropped: they're pictures, not words.
 */
export function parseSrt(text: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/);
  for (let b = 0; b < blocks.length; b++) {
    const lines = blocks[b].split('\n');
    let i = 0;
    while (i < lines.length && !TIME.test(lines[i])) i++;
    if (i >= lines.length) continue;
    const m = TIME.exec(lines[i])!;
    const body = lines
      .slice(i + 1)
      .join('\n')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/<[^>]*>/g, '')
      .replace(/\\[hn]/g, ' ')
      .replace(/ {2,}/g, ' ')
      .replace(/^[ \t]+|[ \t]+$/gm, '')
      .replace(/^\n+|\n+$/g, '');
    if (!body || DRAWING.test(body)) continue;
    cues.push({ start: secs(m[1], m[2], m[3], m[4]), end: secs(m[5], m[6], m[7], m[8]), text: body });
  }
  cues.sort((a, b) => a.start - b.start);
  return cues;
}

/**
 * The text showing at `t` seconds ('' for none): every cue that has started and not ended, in start order (a sign
 * and the dialogue can show at once), each text once (anime subtitles often repeat a sign in layers).
 */
export function cueAt(cues: Cue[], t: number): string {
  let lo = 0;
  let hi = cues.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  // Earlier, longer cues may still be showing; looking 200 back covers any real subtitle file.
  const shown: string[] = [];
  for (let i = found; i >= 0 && i > found - 200; i--) {
    if (t < cues[i].end && shown.indexOf(cues[i].text) < 0) shown.unshift(cues[i].text);
  }
  return shown.join('\n');
}
