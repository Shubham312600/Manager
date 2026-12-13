export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return 'Unavailable';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function formatDateTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function isArchiveExtension(ext: string): boolean {
  return ['zip', 'tar', 'gz', 'tgz', '7z', 'bz2', 'tbz2', 'tbz', 'xz', 'txz'].includes(ext.toLowerCase());
}

export function isImageExtension(ext: string): boolean {
  return ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp'].includes(ext.toLowerCase());
}

export function isVideoOrAudioExtension(ext: string): boolean {
  return ['mp4', 'webm', 'mov', 'mkv', 'mp3', 'wav', 'ogg'].includes(ext.toLowerCase());
}

export function isTextCodeExtension(ext: string): boolean {
  return [
    'txt', 'md', 'json', 'xml', 'html', 'css', 'js', 'ts', 'tsx', 'jsx',
    'kt', 'java', 'py', 'csv', 'log', 'yaml', 'yml', 'sh', 'sql', 'ini', 'env',
  ].includes(ext.toLowerCase());
}
