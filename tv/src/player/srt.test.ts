import { describe, expect, it } from 'vitest';
import { cueAt, parseSrt } from './srt';

const SAMPLE = [
  '1',
  '00:00:01,000 --> 00:00:04,000',
  '<i>Hello</i> there',
  '',
  '2',
  '00:00:05,500 --> 00:00:07,250',
  '{\\an8}Top line',
  '<font color="#ffffff">second</font> line',
  '',
  '3',
  '01:00:00,000 --> 01:00:02,000',
  'Bye',
  '',
].join('\r\n');

describe('parseSrt', () => {
  it('reads cues, times in seconds, without tags', () => {
    expect(parseSrt(SAMPLE)).toEqual([
      { start: 1, end: 4, text: 'Hello there' },
      { start: 5.5, end: 7.25, text: 'Top line\nsecond line' },
      { start: 3600, end: 3602, text: 'Bye' },
    ]);
  });

  it('skips broken blocks and tolerates a BOM and dots in times', () => {
    const cues = parseSrt('\uFEFF1\n00:00:01.000 --> 00:00:02.000\nA\n\nnonsense\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n');
    expect(cues.map((c) => c.text)).toEqual(['A', 'B']);
  });
});

describe('cueAt', () => {
  const cues = parseSrt(SAMPLE);
  it('shows a cue from its start up to (not including) its end', () => {
    expect(cueAt(cues, 0.5)).toBe('');
    expect(cueAt(cues, 1)).toBe('Hello there');
    expect(cueAt(cues, 3.99)).toBe('Hello there');
    expect(cueAt(cues, 4)).toBe('');
    expect(cueAt(cues, 5.5)).toBe('Top line\nsecond line');
    expect(cueAt(cues, 3601)).toBe('Bye');
    expect(cueAt(cues, 3602)).toBe('');
    expect(cueAt(cues, 99999)).toBe('');
    expect(cueAt([], 1)).toBe('');
  });
});

// What the server's FFmpeg makes of anime subtitles (ASS signs): a drawn shape kept as its path, `\h` hard spaces
// kept as text, and a sign showing at the same time as the dialogue.
const ANIME = [
  '1',
  '00:00:01,000 --> 00:00:05,000',
  '<font size="40">{\\an8}m 0 0 l 345 0 345 540 l 0 540</font>',
  '',
  '2',
  '00:00:01,000 --> 00:00:05,000',
  '<font size="40">{\\an8}\\h\\h\\h\\hLv. 1\\h\\h\\h\\h',
  'Strength\\h...\\h999</font>',
  '',
  '3',
  '00:00:01,000 --> 00:00:05,000',
  '<font size="40">{\\an8}\\h\\h\\h\\hLv. 1\\h\\h\\h\\h',
  'Strength\\h...\\h999</font>',
  '',
  '4',
  '00:00:02,000 --> 00:00:04,000',
  '<font size="60">Hello there\\nfriend</font>',
  '',
].join('\n');

describe('anime subtitles', () => {
  const cues = parseSrt(ANIME);
  it('drops drawn shapes, which are pictures, not words', () => {
    expect(cues.map((c) => c.text)).not.toContain('m 0 0 l 345 0 345 540 l 0 540');
    expect(cues.length).toBe(3);
  });
  it('turns the \\h and \\n codes into spaces', () => {
    expect(cues[0].text).toBe('Lv. 1\nStrength ... 999');
    expect(cues[2].text).toBe('Hello there friend');
  });
  it('shows everything on screen at once (a sign and the dialogue), each text once', () => {
    expect(cueAt(cues, 1.5)).toBe('Lv. 1\nStrength ... 999');
    expect(cueAt(cues, 3)).toBe('Lv. 1\nStrength ... 999\nHello there friend');
    expect(cueAt(cues, 4.5)).toBe('Lv. 1\nStrength ... 999');
  });
});
