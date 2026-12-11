import { describe, expect, it } from 'vitest';
import { formatRate, formatSize, timeAgo, timeLeft } from './time';

describe('time helpers', () => {
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  const ago = (s: number) => new Date(now - s * 1000).toISOString();
  it('timeAgo spells the units out', () => {
    expect(timeAgo(ago(20), now)).toBe('just now');
    expect(timeAgo(ago(300), now)).toBe('5 min ago');
    expect(timeAgo(ago(7200), now)).toBe('2 h ago');
    expect(timeAgo(ago(3 * 86400), now)).toBe('3 d ago');
  });
  it('timeLeft', () => {
    expect(timeLeft(30)).toBe('30 s');
    expect(timeLeft(720)).toBe('12 min');
    expect(timeLeft(7500)).toBe('2 h 5 min');
    expect(timeLeft(7200)).toBe('2 h');
    expect(timeLeft(86400)).toBe('1 day');
    expect(timeLeft(3 * 86400)).toBe('3 days');
  });
  it('formatSize', () => {
    expect(formatSize(null)).toBe('—');
    expect(formatSize(700 * 1024 * 1024)).toBe('700 MB');
    expect(formatSize(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB');
  });
  it('formatRate', () => {
    expect(formatRate(3.2 * 1024 * 1024)).toBe('3.2 MB/s');
    expect(formatRate(850 * 1024)).toBe('850 KB/s');
    expect(formatRate(1023 * 1024)).toBe('1023 KB/s');
    expect(formatRate(1048100)).toBe('1.0 MB/s'); // would round to "1024 KB/s"
    expect(formatRate(1048575)).toBe('1.0 MB/s');
  });
});
