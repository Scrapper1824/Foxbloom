/** "just now", "5 min ago", "2 h ago", "3 d ago" (the website says "5m ago"; the TV spells the units out). */
export function timeAgo(d: string, now: number = Date.now()): string {
  const s = Math.round((now - new Date(d).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}

/** "—" for no size, else "1.50 GB" or "700 MB". */
export function formatSize(bytes: number | null | undefined): string {
  if (!bytes) return '—';
  const gb = bytes / Math.pow(1024, 3);
  return gb >= 1 ? gb.toFixed(2) + ' GB' : (bytes / Math.pow(1024, 2)).toFixed(0) + ' MB';
}

/** "45 s", "12 min", "2 h 5 min", "3 days". */
export function timeLeft(seconds: number): string {
  if (seconds < 60) return Math.max(1, Math.round(seconds)) + ' s';
  if (seconds < 3600) return Math.round(seconds / 60) + ' min';
  if (seconds < 86400) {
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    return m ? h + ' h ' + m + ' min' : h + ' h';
  }
  const d = Math.round(seconds / 86400);
  return d + ' day' + (d === 1 ? '' : 's');
}

/** A speed: '3.2 MB/s', '850 KB/s'. */
export function formatRate(bytesPerSecond: number): string {
  const kb = Math.max(1, Math.round(bytesPerSecond / 1024));
  if (kb >= 1024) return (bytesPerSecond / Math.pow(1024, 2)).toFixed(1) + ' MB/s'; // not '1024 KB/s'
  return kb + ' KB/s';
}
