export interface PosixModeBits {
  ownerRead: boolean;
  ownerWrite: boolean;
  ownerExec: boolean;
  groupRead: boolean;
  groupWrite: boolean;
  groupExec: boolean;
  otherRead: boolean;
  otherWrite: boolean;
  otherExec: boolean;
  setUid: boolean;
  setGid: boolean;
  sticky: boolean;
}

export interface IdentityOption {
  id: number;
  name: string;
}

export const DEFAULT_OWNER_OPTIONS: IdentityOption[] = [
  { id: 10000, name: 'u0_a0' },
  { id: 0, name: 'root' },
  { id: 1000, name: 'system' },
  { id: 1001, name: 'radio' },
  { id: 1023, name: 'media_rw' },
  { id: 2000, name: 'shell' },
];

export const DEFAULT_GROUP_OPTIONS: IdentityOption[] = [
  { id: 1023, name: 'media_rw' },
  { id: 1015, name: 'sdcard_rw' },
  { id: 9997, name: 'everybody' },
  { id: 0, name: 'root' },
  { id: 1000, name: 'system' },
  { id: 2000, name: 'shell' },
  { id: 10000, name: 'u0_a0' },
];

export function normalizeOctalModeString(mode: number | string | null | undefined, isDirectory = false): string {
  const fallback = isDirectory ? '0755' : '0644';
  if (mode === null || mode === undefined) return fallback;
  if (typeof mode === 'number' && Number.isFinite(mode)) {
    const masked = Math.trunc(mode) & 0o7777;
    return masked.toString(8).padStart(4, '0');
  }
  const raw = String(mode).trim();
  if (/^[0-7]{3,4}$/.test(raw)) {
    return raw.padStart(4, '0');
  }
  // Handle symbolic string fallback like "drwxr-xr-x" or "rwxrws---"
  const symMatch = raw.match(/^[dlcbps-]?([r-][w-][xsStT-]){3}/);
  if (symMatch) {
    const body = raw.length === 10 ? raw.slice(1) : raw.slice(0, 9);
    let num = 0;
    if (body[0] === 'r') num |= 0o400;
    if (body[1] === 'w') num |= 0o200;
    if (body[2] === 'x' || body[2] === 's') num |= 0o100;
    if (body[2] === 's' || body[2] === 'S') num |= 0o4000;
    if (body[3] === 'r') num |= 0o040;
    if (body[4] === 'w') num |= 0o020;
    if (body[5] === 'x' || body[5] === 's') num |= 0o010;
    if (body[5] === 's' || body[5] === 'S') num |= 0o2000;
    if (body[6] === 'r') num |= 0o004;
    if (body[7] === 'w') num |= 0o002;
    if (body[8] === 'x' || body[8] === 't') num |= 0o001;
    if (body[8] === 't' || body[8] === 'T') num |= 0o1000;
    return num.toString(8).padStart(4, '0');
  }
  return fallback;
}

export function parseOctalMode(mode: number | string | null | undefined, isDirectory = false): PosixModeBits {
  const octal = normalizeOctalModeString(mode, isDirectory);
  const num = parseInt(octal, 8) & 0o7777;
  return {
    ownerRead: Boolean(num & 0o400),
    ownerWrite: Boolean(num & 0o200),
    ownerExec: Boolean(num & 0o100),
    groupRead: Boolean(num & 0o040),
    groupWrite: Boolean(num & 0o020),
    groupExec: Boolean(num & 0o010),
    otherRead: Boolean(num & 0o004),
    otherWrite: Boolean(num & 0o002),
    otherExec: Boolean(num & 0o001),
    setUid: Boolean(num & 0o4000),
    setGid: Boolean(num & 0o2000),
    sticky: Boolean(num & 0o1000),
  };
}

export function bitsToNumericMode(bits: PosixModeBits): number {
  let num = 0;
  if (bits.ownerRead) num |= 0o400;
  if (bits.ownerWrite) num |= 0o200;
  if (bits.ownerExec) num |= 0o100;
  if (bits.groupRead) num |= 0o040;
  if (bits.groupWrite) num |= 0o020;
  if (bits.groupExec) num |= 0o010;
  if (bits.otherRead) num |= 0o004;
  if (bits.otherWrite) num |= 0o002;
  if (bits.otherExec) num |= 0o001;
  if (bits.setUid) num |= 0o4000;
  if (bits.setGid) num |= 0o2000;
  if (bits.sticky) num |= 0o1000;
  return num;
}

export function bitsToOctal(bits: PosixModeBits): string {
  return bitsToNumericMode(bits).toString(8).padStart(4, '0');
}

export function bitsToSymbolicRwx(bits: PosixModeBits): string {
  const oX = bits.setUid ? (bits.ownerExec ? 's' : 'S') : bits.ownerExec ? 'x' : '-';
  const gX = bits.setGid ? (bits.groupExec ? 's' : 'S') : bits.groupExec ? 'x' : '-';
  const tX = bits.sticky ? (bits.otherExec ? 't' : 'T') : bits.otherExec ? 'x' : '-';
  return (
    (bits.ownerRead ? 'r' : '-') +
    (bits.ownerWrite ? 'w' : '-') +
    oX +
    (bits.groupRead ? 'r' : '-') +
    (bits.groupWrite ? 'w' : '-') +
    gX +
    (bits.otherRead ? 'r' : '-') +
    (bits.otherWrite ? 'w' : '-') +
    tX
  );
}

export function formatPosixSymbolic(mode: number | string | null | undefined, isDirectory: boolean): string {
  const bits = parseOctalMode(mode, isDirectory);
  return `${isDirectory ? 'd' : '-'}${bitsToSymbolicRwx(bits)}`;
}

export function formatPosixDisplay(mode: number | string | null | undefined, isDirectory: boolean): string {
  const octal = normalizeOctalModeString(mode, isDirectory);
  const symbolic = formatPosixSymbolic(octal, isDirectory);
  return `${symbolic}(${octal})`;
}

export function formatMtDateTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '1970-01-01 00:00:00';
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

export function parseMtDateTime(input: string): { valid: boolean; ms: number; error?: string } {
  const trimmed = input.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) {
    return {
      valid: false,
      ms: 0,
      error: 'Use exact format YYYY-MM-DD HH:mm:ss (e.g. 2026-12-03 08:57:56).',
    };
  }
  const [, yStr, mStr, dStr, hStr, minStr, sStr] = match;
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const hour = Number(hStr);
  const minute = Number(minStr);
  const second = Number(sStr);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return { valid: false, ms: 0, error: 'Date or time value is out of valid range.' };
  }

  const date = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return { valid: false, ms: 0, error: 'Calendar date does not exist.' };
  }

  return { valid: true, ms: date.getTime() };
}

export function formatMtSizeCompact(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) return `${safe}B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb.toFixed(2)}K`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)}M`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)}G`;
}

export function formatMtSizeWithBytes(bytes: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(bytes) ? bytes : 0));
  return `${formatMtSizeCompact(safe)} (${safe})`;
}

export function mergeIdentityOptions(
  currentName: string,
  currentId: number,
  defaults: IdentityOption[]
): IdentityOption[] {
  const map = new Map<number, IdentityOption>();
  if (Number.isFinite(currentId) && currentId >= 0) {
    map.set(currentId, { id: currentId, name: currentName || String(currentId) });
  }
  for (const opt of defaults) {
    if (!map.has(opt.id)) {
      map.set(opt.id, opt);
    }
  }
  return Array.from(map.values());
}
