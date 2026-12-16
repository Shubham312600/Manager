import JSZip from 'jszip';
import type {
  ApkAnalysisReport,
  ApkCertificateInfo,
  ApkComparisonReport,
  ApkComponentInfo,
  ApkDexHeaderInfo,
  ApkEntrySummary,
  ApkNativeLibGroup,
  ApkPermissionInfo,
  ApkStaticObservation,
  PermissionSeverity,
} from '../../server/lib/apkAnalyzerService';

/* ==================== Pure RFC 1321 MD5 ==================== */

const MD5_S = new Uint8Array([
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]);

const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

export function md5Bytes(input: Uint8Array): string {
  const origLen = input.length;
  const paddedLen = (((origLen + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(input);
  buf[origLen] = 0x80;

  const view = new DataView(buf.buffer);
  const bitLenLo = (origLen << 3) >>> 0;
  const bitLenHi = Math.floor(origLen / 0x20000000) >>> 0;
  view.setUint32(paddedLen - 8, bitLenLo, true);
  view.setUint32(paddedLen - 4, bitLenHi, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) & 15;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) & 15;
      }
      F = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const shift = MD5_S[i];
      B = (B + (((F << shift) | (F >>> (32 - shift))) >>> 0)) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return bytesToHex(out);
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function bytesToColonHex(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    parts.push(bytes[i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(':');
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API is unavailable in this environment.');
  }
  return subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function digestBytes(
  algorithm: 'SHA-1' | 'SHA-256' | 'SHA-512',
  bytes: Uint8Array
): Promise<Uint8Array> {
  const subtle = getSubtleCrypto();
  const digest = await subtle.digest(algorithm, toArrayBuffer(bytes));
  return new Uint8Array(digest);
}

export async function computeHashesForBytes(
  bytes: Uint8Array,
  algorithms: Array<'md5' | 'sha1' | 'sha256' | 'sha512'>
): Promise<Partial<Record<'md5' | 'sha1' | 'sha256' | 'sha512', string>>> {
  const hashes: Partial<Record<'md5' | 'sha1' | 'sha256' | 'sha512', string>> = {};
  for (const alg of algorithms) {
    if (alg === 'md5') {
      hashes.md5 = md5Bytes(bytes);
    } else if (alg === 'sha1') {
      hashes.sha1 = bytesToHex(await digestBytes('SHA-1', bytes));
    } else if (alg === 'sha256') {
      hashes.sha256 = bytesToHex(await digestBytes('SHA-256', bytes));
    } else if (alg === 'sha512') {
      hashes.sha512 = bytesToHex(await digestBytes('SHA-512', bytes));
    }
  }
  return hashes;
}

/* ==================== AES-256-GCM File Encryption (PBKDF2-SHA256) ==================== */

const ZMENC2_MAGIC = new Uint8Array([0x5a, 0x4d, 0x45, 0x4e, 0x43, 0x32]); // "ZMENC2" (6 bytes)
const ZMENC1_MAGIC = new Uint8Array([0x5a, 0x4d, 0x45, 0x4e, 0x43, 0x31]); // "ZMENC1" (6 bytes)
const PBKDF2_ITERATIONS = 210_000;

async function deriveAesGcmKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function bytesStartWith(data: Uint8Array, prefix: Uint8Array): boolean {
  if (data.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (data[i] !== prefix[i]) return false;
  }
  return true;
}

export async function encryptBytesAesGcm(
  plaintext: Uint8Array,
  password: string
): Promise<Uint8Array> {
  if (!password || password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  const subtle = getSubtleCrypto();
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesGcmKey(password, salt);
  const encryptedBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), tagLength: 128 },
    key,
    toArrayBuffer(plaintext)
  );
  const cipherAndTag = new Uint8Array(encryptedBuf);
  const out = new Uint8Array(ZMENC2_MAGIC.length + salt.length + iv.length + cipherAndTag.length);
  out.set(ZMENC2_MAGIC, 0);
  out.set(salt, ZMENC2_MAGIC.length);
  out.set(iv, ZMENC2_MAGIC.length + salt.length);
  out.set(cipherAndTag, ZMENC2_MAGIC.length + salt.length + iv.length);
  return out;
}

export async function decryptBytesAesGcm(
  payload: Uint8Array,
  password: string
): Promise<Uint8Array> {
  if (!password) {
    throw new Error('Password is required to decrypt this file.');
  }
  if (bytesStartWith(payload, ZMENC1_MAGIC)) {
    throw new Error(
      'This file uses desktop server scrypt envelope (ZMENC1). Decrypt it with the desktop backend or re-encrypt on-device.'
    );
  }
  if (!bytesStartWith(payload, ZMENC2_MAGIC) || payload.length < ZMENC2_MAGIC.length + 16 + 12 + 16) {
    throw new Error('File is not a valid ZManager encrypted container (.zmenc).');
  }
  const subtle = getSubtleCrypto();
  const saltOffset = ZMENC2_MAGIC.length;
  const ivOffset = saltOffset + 16;
  const bodyOffset = ivOffset + 12;
  const salt = payload.subarray(saltOffset, ivOffset);
  const iv = payload.subarray(ivOffset, bodyOffset);
  const cipherAndTag = payload.subarray(bodyOffset);

  const key = await deriveAesGcmKey(password, salt);
  try {
    const decrypted = await subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv), tagLength: 128 },
      key,
      toArrayBuffer(cipherAndTag)
    );
    return new Uint8Array(decrypted);
  } catch {
    throw new Error('Decryption failed. The password is incorrect or the file has been modified.');
  }
}

/* ==================== Minimal ASN.1 DER & X.509 Certificate Parser ==================== */

interface DerNode {
  tag: number;
  start: number;
  headerLen: number;
  length: number;
  end: number;
  children?: DerNode[];
}

function readDerNode(bytes: Uint8Array, offset: number, limit = bytes.length): DerNode | null {
  if (offset >= limit || offset + 2 > limit) return null;
  const tag = bytes[offset];
  const lenByte = bytes[offset + 1];
  let length = 0;
  let headerLen = 2;

  if ((lenByte & 0x80) === 0) {
    length = lenByte;
  } else {
    const numOctets = lenByte & 0x7f;
    if (numOctets === 0 || numOctets > 4 || offset + 2 + numOctets > limit) return null;
    for (let i = 0; i < numOctets; i++) {
      length = (length << 8) | bytes[offset + 2 + i];
    }
    headerLen = 2 + numOctets;
  }

  const end = offset + headerLen + length;
  if (end > limit || end < offset + headerLen) return null;

  const isConstructed = (tag & 0x20) !== 0;
  let children: DerNode[] | undefined;
  if (isConstructed) {
    children = [];
    let pos = offset + headerLen;
    while (pos < end) {
      const child = readDerNode(bytes, pos, end);
      if (!child) break;
      children.push(child);
      pos = child.end;
    }
  }

  return { tag, start: offset, headerLen, length, end, children };
}

function decodeOid(bytes: Uint8Array, start: number, end: number): string {
  if (start >= end) return '';
  const first = bytes[start];
  const parts = [Math.floor(first / 40), first % 40];
  let value = 0;
  for (let i = start + 1; i < end; i++) {
    const b = bytes[i];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) {
      parts.push(value);
      value = 0;
    }
  }
  return parts.join('.');
}

const OID_NAME_MAP: Record<string, string> = {
  '2.5.4.3': 'CN',
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.8': 'ST',
  '2.5.4.10': 'O',
  '2.5.4.11': 'OU',
  '1.2.840.113549.1.9.1': 'emailAddress',
};

const PUBKEY_OID_MAP: Record<string, string> = {
  '1.2.840.113549.1.1.1': 'RSA',
  '1.2.840.10045.2.1': 'EC',
  '1.2.840.10040.4.1': 'DSA',
  '1.3.101.112': 'Ed25519',
  '1.3.101.113': 'Ed448',
};

function decodeDerString(bytes: Uint8Array, node: DerNode): string {
  const slice = bytes.subarray(node.start + node.headerLen, node.end);
  if (node.tag === 0x1e) {
    // BMPString (UTF-16BE)
    let out = '';
    for (let i = 0; i + 1 < slice.length; i += 2) {
      out += String.fromCharCode((slice[i] << 8) | slice[i + 1]);
    }
    return out;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(slice);
}

function decodeDistinguishedName(bytes: Uint8Array, node: DerNode): string {
  if (!node.children) return '';
  const parts: string[] = [];
  for (const rdnSet of node.children) {
    if (!rdnSet.children) continue;
    for (const attrSeq of rdnSet.children) {
      if (!attrSeq.children || attrSeq.children.length < 2) continue;
      const oidNode = attrSeq.children[0];
      const valNode = attrSeq.children[1];
      if (oidNode.tag !== 0x06) continue;
      const oid = decodeOid(bytes, oidNode.start + oidNode.headerLen, oidNode.end);
      const label = OID_NAME_MAP[oid] || oid;
      const val = decodeDerString(bytes, valNode);
      if (val) parts.push(`${label}=${val}`);
    }
  }
  return parts.join(', ');
}

function decodeAsn1Time(bytes: Uint8Array, node: DerNode): Date | null {
  const str = decodeDerString(bytes, node).trim();
  if (node.tag === 0x17) {
    // UTCTime: YYMMDDHHMMSSZ
    const m = str.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z?$/);
    if (!m) return null;
    const yy = Number(m[1]);
    const year = yy >= 50 ? 1900 + yy : 2000 + yy;
    return new Date(
      Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0))
    );
  }
  if (node.tag === 0x18) {
    // GeneralizedTime: YYYYMMDDHHMMSSZ
    const m = str.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z?$/);
    if (!m) return null;
    return new Date(
      Date.UTC(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6] || 0)
      )
    );
  }
  return null;
}

export interface ParsedX509Certificate {
  path: string;
  name: string;
  subject: string;
  issuer: string;
  subjectAltName: string | null;
  serialNumber: string;
  validFrom: string;
  validTo: string;
  isCurrentlyValid: boolean;
  isSelfSigned: boolean;
  fingerprint: string;
  fingerprint256: string;
  fingerprint512: string;
  publicKeyType: string;
  ca: boolean;
}

function pemToDer(rawBytes: Uint8Array): Uint8Array {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(rawBytes);
  const m = text.match(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/);
  if (!m) return rawBytes;
  const b64 = m[1].replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const buf = Buffer.from(b64, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export async function parseX509CertificateBytes(
  rawBytes: Uint8Array,
  fileName: string,
  filePath: string
): Promise<ParsedX509Certificate> {
  const der = pemToDer(rawBytes);
  const root = readDerNode(der, 0);
  if (!root || root.tag !== 0x30 || !root.children || root.children.length < 3) {
    throw new Error('File is not a valid PEM or DER X.509 certificate.');
  }
  const certSlice = der.subarray(root.start, root.end);
  const tbs = root.children[0];
  if (tbs.tag !== 0x30 || !tbs.children || tbs.children.length < 6) {
    throw new Error('Malformed X.509 TBSCertificate structure.');
  }

  let idx = 0;
  // Optional [0] version
  if (tbs.children[0].tag === 0xa0) {
    idx = 1;
  }

  const serialNode = tbs.children[idx];
  const issuerNode = tbs.children[idx + 2];
  const validityNode = tbs.children[idx + 3];
  const subjectNode = tbs.children[idx + 4];
  const spkiNode = tbs.children[idx + 5];

  const serialBytes = der.subarray(serialNode.start + serialNode.headerLen, serialNode.end);
  const serialNumber = bytesToHex(serialBytes).toUpperCase().replace(/^0+/, '') || '0';
  const issuer = issuerNode ? decodeDistinguishedName(der, issuerNode) : 'Unknown';
  const subject = subjectNode ? decodeDistinguishedName(der, subjectNode) : 'Unknown';

  let validFromDate: Date | null = null;
  let validToDate: Date | null = null;
  if (validityNode?.children && validityNode.children.length >= 2) {
    validFromDate = decodeAsn1Time(der, validityNode.children[0]);
    validToDate = decodeAsn1Time(der, validityNode.children[1]);
  }
  const validFrom = validFromDate ? validFromDate.toUTCString() : 'Unknown';
  const validTo = validToDate ? validToDate.toUTCString() : 'Unknown';
  const now = Date.now();
  const isCurrentlyValid =
    validFromDate !== null &&
    validToDate !== null &&
    now >= validFromDate.getTime() &&
    now <= validToDate.getTime();

  let publicKeyType = 'Unknown';
  if (spkiNode?.children?.[0]?.children?.[0]?.tag === 0x06) {
    const algOidNode = spkiNode.children[0].children[0];
    const algOid = decodeOid(der, algOidNode.start + algOidNode.headerLen, algOidNode.end);
    publicKeyType = PUBKEY_OID_MAP[algOid] || algOid;
  }

  // Optional [3] extensions: BasicConstraints (2.5.29.19) & SAN (2.5.29.17)
  let ca = false;
  let subjectAltName: string | null = null;
  const extWrapper = tbs.children.find((c) => c.tag === 0xa3);
  const extSeq = extWrapper?.children?.[0];
  if (extSeq?.children) {
    for (const ext of extSeq.children) {
      if (!ext.children || ext.children.length < 2) continue;
      const oidNode = ext.children[0];
      if (oidNode.tag !== 0x06) continue;
      const oid = decodeOid(der, oidNode.start + oidNode.headerLen, oidNode.end);
      const valOctet = ext.children[ext.children.length - 1];
      if (valOctet.tag !== 0x04) continue;
      const inner = readDerNode(der, valOctet.start + valOctet.headerLen, valOctet.end);
      if (oid === '2.5.29.19' && inner?.children) {
        const boolNode = inner.children.find((c) => c.tag === 0x01);
        if (boolNode && der[boolNode.start + boolNode.headerLen] !== 0) {
          ca = true;
        }
      } else if (oid === '2.5.29.17' && inner?.children) {
        const sans: string[] = [];
        for (const gn of inner.children) {
          if (gn.tag === 0x82) {
            sans.push(`DNS:${decodeDerString(der, gn)}`);
          } else if (gn.tag === 0x81) {
            sans.push(`email:${decodeDerString(der, gn)}`);
          } else if (gn.tag === 0x86) {
            sans.push(`URI:${decodeDerString(der, gn)}`);
          }
        }
        if (sans.length > 0) subjectAltName = sans.join(', ');
      }
    }
  }

  const [sha1, sha256, sha512] = await Promise.all([
    digestBytes('SHA-1', certSlice),
    digestBytes('SHA-256', certSlice),
    digestBytes('SHA-512', certSlice),
  ]);

  return {
    path: filePath,
    name: fileName,
    subject,
    issuer,
    subjectAltName,
    serialNumber,
    validFrom,
    validTo,
    isCurrentlyValid,
    isSelfSigned: Boolean(subject && issuer && subject === issuer),
    fingerprint: bytesToColonHex(sha1),
    fingerprint256: bytesToColonHex(sha256),
    fingerprint512: bytesToColonHex(sha512),
    publicKeyType,
    ca,
  };
}

async function extractCertificatesFromPkcs7(
  bytes: Uint8Array,
  sourceEntry: string
): Promise<ApkCertificateInfo[]> {
  const certs: ApkCertificateInfo[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < bytes.length - 40; i++) {
    if (bytes[i] !== 0x30 || bytes[i + 1] !== 0x82) continue;
    const totalLen = ((bytes[i + 2] << 8) | bytes[i + 3]) + 4;
    if (totalLen < 128 || totalLen > 16384 || i + totalLen > bytes.length) continue;
    const candidate = bytes.subarray(i, i + totalLen);
    try {
      const parsed = await parseX509CertificateBytes(candidate, sourceEntry, sourceEntry);
      if (parsed.subject && !seen.has(parsed.fingerprint256)) {
        seen.add(parsed.fingerprint256);
        certs.push({
          sourceEntry,
          subject: parsed.subject,
          issuer: parsed.issuer,
          serialNumber: parsed.serialNumber,
          validFrom: parsed.validFrom,
          validTo: parsed.validTo,
          fingerprint256: parsed.fingerprint256,
          publicKeyType: parsed.publicKeyType,
          isSelfSigned: parsed.isSelfSigned,
        });
      }
    } catch {
      // Not an X.509 cert at this offset
    }
  }
  return certs;
}

/* ==================== Browser/Android APK, XAPK & APKS Analyzer ==================== */

const DANGEROUS_PERMISSIONS: Record<string, string> = {
  'android.permission.READ_CALENDAR': 'Read calendar events and details',
  'android.permission.WRITE_CALENDAR': 'Add or modify calendar events',
  'android.permission.CAMERA': 'Take pictures and record video',
  'android.permission.READ_CONTACTS': 'Read device contacts',
  'android.permission.WRITE_CONTACTS': 'Modify device contacts',
  'android.permission.GET_ACCOUNTS': 'Find accounts on the device',
  'android.permission.ACCESS_FINE_LOCATION': 'Access precise GPS location',
  'android.permission.ACCESS_COARSE_LOCATION': 'Access approximate network location',
  'android.permission.ACCESS_BACKGROUND_LOCATION': 'Access location in the background',
  'android.permission.RECORD_AUDIO': 'Record audio via microphone',
  'android.permission.READ_PHONE_STATE': 'Read phone state and identity',
  'android.permission.READ_PHONE_NUMBERS': 'Read device phone numbers',
  'android.permission.CALL_PHONE': 'Directly call phone numbers',
  'android.permission.READ_CALL_LOG': 'Read call log history',
  'android.permission.WRITE_CALL_LOG': 'Write call log history',
  'android.permission.SEND_SMS': 'Send SMS messages',
  'android.permission.RECEIVE_SMS': 'Receive SMS messages',
  'android.permission.READ_SMS': 'Read SMS messages',
  'android.permission.READ_EXTERNAL_STORAGE': 'Read shared external storage',
  'android.permission.WRITE_EXTERNAL_STORAGE': 'Write shared external storage',
  'android.permission.READ_MEDIA_IMAGES': 'Read shared photos and images',
  'android.permission.READ_MEDIA_VIDEO': 'Read shared videos',
  'android.permission.READ_MEDIA_AUDIO': 'Read shared audio files',
  'android.permission.POST_NOTIFICATIONS': 'Display user notifications',
  'android.permission.BLUETOOTH_CONNECT': 'Connect to paired Bluetooth devices',
  'android.permission.BLUETOOTH_SCAN': 'Discover nearby Bluetooth devices',
  'android.permission.NEARBY_WIFI_DEVICES': 'Discover nearby Wi-Fi devices',
  'android.permission.BODY_SENSORS': 'Access body sensor data',
  'android.permission.ACTIVITY_RECOGNITION': 'Recognize physical activity',
};

const SPECIAL_PERMISSIONS: Record<string, string> = {
  'android.permission.MANAGE_EXTERNAL_STORAGE': 'All Files Access across shared storage (special approval)',
  'android.permission.REQUEST_INSTALL_PACKAGES': 'Request installation of APK packages',
  'android.permission.SYSTEM_ALERT_WINDOW': 'Draw overlays over other apps',
  'android.permission.WRITE_SETTINGS': 'Modify system settings',
  'android.permission.PACKAGE_USAGE_STATS': 'Query app usage statistics',
  'android.permission.BIND_ACCESSIBILITY_SERVICE': 'Bind to an Android accessibility service',
  'android.permission.BIND_DEVICE_ADMIN': 'Device administrator capability',
  'android.permission.QUERY_ALL_PACKAGES': 'Query all installed applications on device',
  'android.permission.SCHEDULE_EXACT_ALARM': 'Schedule exact alarms',
};

const NORMAL_PERMISSIONS: Record<string, string> = {
  'android.permission.INTERNET': 'Open network sockets and internet connections',
  'android.permission.ACCESS_NETWORK_STATE': 'View network connectivity state',
  'android.permission.ACCESS_WIFI_STATE': 'View Wi-Fi state',
  'android.permission.WAKE_LOCK': 'Prevent device from sleeping during tasks',
  'android.permission.VIBRATE': 'Control device vibration',
  'android.permission.RECEIVE_BOOT_COMPLETED': 'Run background setup after device reboot',
  'android.permission.FOREGROUND_SERVICE': 'Run foreground services with notification',
  'android.permission.NFC': 'Perform NFC I/O operations',
  'android.permission.BLUETOOTH': 'Connect to paired Bluetooth devices (legacy)',
  'android.permission.USE_BIOMETRIC': 'Authenticate using biometric hardware',
};

const SIGNATURE_PERMISSIONS: Record<string, string> = {
  'android.permission.BIND_VPN_SERVICE': 'Bind to a VPN service (signature-level)',
  'android.permission.BIND_JOB_SERVICE': 'Bind to a JobService (signature-level)',
  'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE': 'Bind to notification listener service',
  'android.permission.CLEAR_APP_CACHE': 'Clear app caches (signature/privileged)',
  'android.permission.INSTALL_PACKAGES': 'Install packages silently (system/privileged only)',
  'android.permission.DELETE_PACKAGES': 'Delete packages silently (system/privileged only)',
};

const STATIC_GRANT_NOTE =
  'Manifest declaration only — runtime grant status requires Android PackageManager on an installed app.';

function classifyPermission(name: string): ApkPermissionInfo {
  const shortName = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name;
  if (SPECIAL_PERMISSIONS[name]) {
    return { name, shortName, severity: 'special', description: SPECIAL_PERMISSIONS[name], grantStatusNote: STATIC_GRANT_NOTE };
  }
  if (DANGEROUS_PERMISSIONS[name]) {
    return { name, shortName, severity: 'dangerous', description: DANGEROUS_PERMISSIONS[name], grantStatusNote: STATIC_GRANT_NOTE };
  }
  if (SIGNATURE_PERMISSIONS[name]) {
    return { name, shortName, severity: 'signature', description: SIGNATURE_PERMISSIONS[name], grantStatusNote: STATIC_GRANT_NOTE };
  }
  if (NORMAL_PERMISSIONS[name]) {
    return { name, shortName, severity: 'normal', description: NORMAL_PERMISSIONS[name], grantStatusNote: STATIC_GRANT_NOTE };
  }
  if (name.startsWith('android.permission.')) {
    return {
      name,
      shortName,
      severity: 'unknown',
      description: 'Android platform permission (protection level not listed in static table)',
      grantStatusNote: STATIC_GRANT_NOTE,
    };
  }
  const severity: PermissionSeverity = name.includes('.') ? 'custom' : 'unknown';
  return {
    name,
    shortName,
    severity,
    description:
      severity === 'custom'
        ? 'Custom or vendor-defined permission declared by app or library'
        : 'Unclassified permission identifier',
    grantStatusNote: STATIC_GRANT_NOTE,
  };
}

interface ParsedManifestResult {
  packageName: string | null;
  versionName: string | null;
  versionCode: string | null;
  minSdkVersion: number | null;
  targetSdkVersion: number | null;
  compileSdkVersion: number | null;
  debuggable: boolean | null;
  allowBackup: boolean | null;
  usesCleartextTraffic: boolean | null;
  permissions: string[];
  components: ApkComponentInfo[];
  xmlPreview: string;
}

const RES_XML_TYPE = 0x0003;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const RES_XML_END_ELEMENT_TYPE = 0x0103;
const UTF8_FLAG = 1 << 8;

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function parseAxmlStringPool(bytes: Uint8Array, view: DataView, chunkOffset: number): string[] {
  const stringCount = view.getUint32(chunkOffset + 8, true);
  const flags = view.getUint32(chunkOffset + 16, true);
  const stringsStart = view.getUint32(chunkOffset + 20, true);
  const isUtf8 = (flags & UTF8_FLAG) !== 0;

  const offsetsBase = chunkOffset + 28;
  const stringsBase = chunkOffset + stringsStart;
  const result: string[] = [];

  for (let i = 0; i < stringCount; i++) {
    const offPos = offsetsBase + i * 4;
    if (offPos + 4 > bytes.length) break;
    const strOffset = stringsBase + view.getUint32(offPos, true);
    if (strOffset >= bytes.length) {
      result.push('');
      continue;
    }

    if (isUtf8) {
      let pos = strOffset;
      let charLen = bytes[pos++];
      if (charLen & 0x80) pos++;
      let byteLen = bytes[pos++];
      if (byteLen & 0x80) {
        byteLen = ((byteLen & 0x7f) << 8) | bytes[pos++];
      }
      const end = Math.min(bytes.length, pos + byteLen);
      result.push(new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(pos, end)));
    } else {
      let pos = strOffset;
      if (pos + 2 > bytes.length) {
        result.push('');
        continue;
      }
      let charLen = view.getUint16(pos, true);
      pos += 2;
      if (charLen & 0x8000) {
        if (pos + 2 > bytes.length) {
          result.push('');
          continue;
        }
        charLen = ((charLen & 0x7fff) << 16) | view.getUint16(pos, true);
        pos += 2;
      }
      const end = Math.min(bytes.length, pos + charLen * 2);
      let s = '';
      for (let p = pos; p + 1 < end; p += 2) {
        s += String.fromCharCode(view.getUint16(p, true));
      }
      result.push(s);
    }
  }
  return result;
}

function parsePlainTextXmlManifest(xml: string): ParsedManifestResult {
  const pkgMatch = xml.match(/\bpackage="([^"]+)"/);
  const verNameMatch = xml.match(/\bandroid:versionName="([^"]+)"/);
  const verCodeMatch = xml.match(/\bandroid:versionCode="([^"]+)"/);
  const minSdkMatch = xml.match(/\bandroid:minSdkVersion="(\d+)"/);
  const targetSdkMatch = xml.match(/\bandroid:targetSdkVersion="(\d+)"/);
  const compileSdkMatch = xml.match(/\bandroid:compileSdkVersion="(\d+)"/);
  const debugMatch = xml.match(/\bandroid:debuggable="(true|false)"/);
  const backupMatch = xml.match(/\bandroid:allowBackup="(true|false)"/);
  const clearMatch = xml.match(/\bandroid:usesCleartextTraffic="(true|false)"/);

  const perms = new Set<string>();
  const permRe = /<uses-permission[^>]*\bandroid:name="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = permRe.exec(xml)) !== null) perms.add(m[1]);

  const components: ApkComponentInfo[] = [];
  const compRe = /<(activity|activity-alias|service|receiver|provider)\b([^>]+)>/g;
  while ((m = compRe.exec(xml)) !== null) {
    const attrs = m[2];
    const nameMatch = attrs.match(/\bandroid:name="([^"]+)"/);
    if (!nameMatch) continue;
    const expMatch = attrs.match(/\bandroid:exported="(true|false)"/);
    const compPerm = attrs.match(/\bandroid:permission="([^"]+)"/);
    components.push({
      type: m[1] as ApkComponentInfo['type'],
      name: nameMatch[1],
      exported: expMatch ? expMatch[1] === 'true' : null,
      permission: compPerm ? compPerm[1] : null,
    });
  }

  return {
    packageName: pkgMatch?.[1] ?? null,
    versionName: verNameMatch?.[1] ?? null,
    versionCode: verCodeMatch?.[1] ?? null,
    minSdkVersion: minSdkMatch ? Number(minSdkMatch[1]) : null,
    targetSdkVersion: targetSdkMatch ? Number(targetSdkMatch[1]) : null,
    compileSdkVersion: compileSdkMatch ? Number(compileSdkMatch[1]) : null,
    debuggable: debugMatch ? debugMatch[1] === 'true' : null,
    allowBackup: backupMatch ? backupMatch[1] === 'true' : null,
    usesCleartextTraffic: clearMatch ? clearMatch[1] === 'true' : null,
    permissions: Array.from(perms),
    components,
    xmlPreview: xml.slice(0, 12000),
  };
}

function parseBinaryAndroidManifest(bytes: Uint8Array): ParsedManifestResult {
  const empty: ParsedManifestResult = {
    packageName: null,
    versionName: null,
    versionCode: null,
    minSdkVersion: null,
    targetSdkVersion: null,
    compileSdkVersion: null,
    debuggable: null,
    allowBackup: null,
    usesCleartextTraffic: null,
    permissions: [],
    components: [],
    xmlPreview: '',
  };

  if (bytes.length < 16) return empty;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rootType = view.getUint16(0, true);
  if (rootType !== RES_XML_TYPE) {
    const asText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (asText.trimStart().startsWith('<')) {
      return parsePlainTextXmlManifest(asText);
    }
    return empty;
  }

  let strings: string[] = [];
  const permissions = new Set<string>();
  const components: ApkComponentInfo[] = [];
  const xmlLines: string[] = ['<?xml version="1.0" encoding="utf-8"?>'];
  let indent = 0;

  let offset = view.getUint16(2, true);
  while (offset + 8 <= bytes.length) {
    const chunkType = view.getUint16(offset, true);
    const headerSize = view.getUint16(offset + 2, true);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkSize < 8 || offset + chunkSize > bytes.length) break;

    if (chunkType === RES_STRING_POOL_TYPE) {
      strings = parseAxmlStringPool(bytes, view, offset);
    } else if (chunkType === RES_XML_START_ELEMENT_TYPE && offset + headerSize + 20 <= bytes.length) {
      const body = offset + headerSize;
      const nameIdx = view.getInt32(body + 4, true);
      const attrStart = view.getUint16(body + 8, true);
      const attrSize = view.getUint16(body + 10, true);
      const attrCount = view.getUint16(body + 12, true);
      const tagName = nameIdx >= 0 && nameIdx < strings.length ? strings[nameIdx] : 'unknown';

      const attrs: Record<string, string | number | boolean> = {};
      const renderedAttrs: string[] = [];
      for (let i = 0; i < attrCount; i++) {
        const aOff = body + attrStart + i * attrSize;
        if (aOff + 20 > bytes.length) break;
        const aNameIdx = view.getInt32(aOff + 4, true);
        const rawValIdx = view.getInt32(aOff + 8, true);
        const valType = bytes[aOff + 15];
        const valData = view.getInt32(aOff + 16, true);
        const attrName = aNameIdx >= 0 && aNameIdx < strings.length ? strings[aNameIdx] : `attr_${i}`;

        let decoded: string | number | boolean = '';
        if (rawValIdx >= 0 && rawValIdx < strings.length) {
          decoded = strings[rawValIdx];
        } else if (valType === 0x03 && valData >= 0 && valData < strings.length) {
          decoded = strings[valData];
        } else if (valType === 0x12) {
          decoded = valData !== 0;
        } else if (valType === 0x10 || valType === 0x11) {
          decoded = valData;
        } else if (valType === 0x01) {
          decoded = `@0x${(valData >>> 0).toString(16)}`;
        } else {
          decoded = String(valData);
        }
        attrs[attrName] = decoded;
        renderedAttrs.push(`${attrName}="${escapeXmlAttr(String(decoded))}"`);
      }

      if (xmlLines.length < 220) {
        const pad = '  '.repeat(Math.min(indent, 8));
        xmlLines.push(
          `${pad}<${tagName}${renderedAttrs.length > 0 ? ' ' + renderedAttrs.join(' ') : ''}>`
        );
      }
      indent++;

      if (tagName === 'manifest') {
        if (typeof attrs.package === 'string') empty.packageName = attrs.package;
        if (attrs.versionName !== undefined) empty.versionName = String(attrs.versionName);
        if (attrs.versionCode !== undefined) empty.versionCode = String(attrs.versionCode);
        if (typeof attrs.compileSdkVersion === 'number') empty.compileSdkVersion = attrs.compileSdkVersion;
      } else if (tagName === 'uses-sdk') {
        if (typeof attrs.minSdkVersion === 'number') empty.minSdkVersion = attrs.minSdkVersion;
        if (typeof attrs.targetSdkVersion === 'number') empty.targetSdkVersion = attrs.targetSdkVersion;
      } else if (tagName === 'uses-permission' || tagName === 'uses-permission-sdk-23') {
        if (typeof attrs.name === 'string' && attrs.name) permissions.add(attrs.name);
      } else if (tagName === 'application') {
        if (typeof attrs.debuggable === 'boolean') empty.debuggable = attrs.debuggable;
        if (typeof attrs.allowBackup === 'boolean') empty.allowBackup = attrs.allowBackup;
        if (typeof attrs.usesCleartextTraffic === 'boolean') {
          empty.usesCleartextTraffic = attrs.usesCleartextTraffic;
        }
      } else if (
        tagName === 'activity' ||
        tagName === 'activity-alias' ||
        tagName === 'service' ||
        tagName === 'receiver' ||
        tagName === 'provider'
      ) {
        const compName = typeof attrs.name === 'string' ? attrs.name : '';
        if (compName) {
          components.push({
            type: tagName,
            name: compName,
            exported: typeof attrs.exported === 'boolean' ? attrs.exported : null,
            permission: typeof attrs.permission === 'string' ? attrs.permission : null,
          });
        }
      }
    } else if (chunkType === RES_XML_END_ELEMENT_TYPE && offset + headerSize + 8 <= bytes.length) {
      indent = Math.max(0, indent - 1);
      const nameIdx = view.getInt32(offset + headerSize + 4, true);
      const tagName = nameIdx >= 0 && nameIdx < strings.length ? strings[nameIdx] : 'unknown';
      if (xmlLines.length < 220) {
        xmlLines.push(`${'  '.repeat(Math.min(indent, 8))}</${tagName}>`);
      }
    }

    offset += chunkSize;
  }

  empty.permissions = Array.from(permissions);
  empty.components = components;
  empty.xmlPreview = xmlLines.join('\n').slice(0, 12000);
  return empty;
}

function parseDexHeader(entryName: string, bytes: Uint8Array): ApkDexHeaderInfo | null {
  if (bytes.length < 112) return null;
  const magic = new TextDecoder('ascii').decode(bytes.subarray(0, 8));
  if (!magic.startsWith('dex\n')) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    entryName,
    version: magic.slice(4, 7),
    fileSize: view.getUint32(32, true),
    checksumAdler32: `0x${view.getUint32(8, true).toString(16).padStart(8, '0')}`,
    sha1Hex: bytesToHex(bytes.subarray(12, 32)),
    stringIdsCount: view.getUint32(56, true),
    typeIdsCount: view.getUint32(64, true),
    protoIdsCount: view.getUint32(72, true),
    fieldIdsCount: view.getUint32(80, true),
    methodIdsCount: view.getUint32(88, true),
    classDefsCount: view.getUint32(96, true),
    headerValid: true,
    isDecompiled: false,
    validationWarnings: [],
  };
}

function hasApkSigningBlockV2V3(bytes: Uint8Array): boolean {
  const sig = new TextEncoder().encode('APK Sig Block 42');
  const searchStart = Math.max(0, bytes.length - 512 * 1024);
  for (let i = bytes.length - sig.length; i >= searchStart; i--) {
    let ok = true;
    for (let j = 0; j < sig.length; j++) {
      if (bytes[i + j] !== sig[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function categorizeApkEntry(name: string): ApkEntrySummary['category'] {
  const lower = name.toLowerCase();
  if (lower === 'androidmanifest.xml') return 'manifest';
  if (/^classes\d*\.dex$/.test(lower)) return 'dex';
  if (lower.startsWith('lib/') && lower.endsWith('.so')) return 'native_lib';
  if (lower.startsWith('res/') || lower === 'resources.arsc') return 'resources';
  if (lower.startsWith('assets/')) return 'assets';
  if (lower.startsWith('meta-inf/')) return 'signature';
  if (lower.endsWith('.apk')) return 'split_apk';
  if (lower.endsWith('.obb')) return 'obb';
  return 'other';
}

export async function analyzeApkBytes(
  fileName: string,
  rawBytes: Uint8Array
): Promise<ApkAnalysisReport> {
  const MAX_APK_BYTES = 150 * 1024 * 1024;
  if (rawBytes.byteLength > MAX_APK_BYTES) {
    throw new Error('APK exceeds on-device 150 MB analysis cap.');
  }

  const sha256 = bytesToHex(await digestBytes('SHA-256', rawBytes));
  const lowerName = fileName.toLowerCase();
  let bundleType: 'apk' | 'xapk' | 'apks' = lowerName.endsWith('.xapk')
    ? 'xapk'
    : lowerName.endsWith('.apks')
    ? 'apks'
    : 'apk';

  const zip = await JSZip.loadAsync(rawBytes);
  let targetZip = zip;
  let targetBytes = rawBytes;
  const bundleSplits: ApkAnalysisReport['bundleSplits'] = [];
  const analysisNotes: string[] = [];

  if (!zip.file('AndroidManifest.xml')) {
    const nestedApks = Object.values(zip.files).filter(
      (f) => !f.dir && f.name.toLowerCase().endsWith('.apk')
    );
    const obbFiles = Object.values(zip.files).filter(
      (f) => !f.dir && f.name.toLowerCase().endsWith('.obb')
    );
    if (nestedApks.length > 0) {
      if (bundleType === 'apk') {
        bundleType = zip.file('manifest.json') ? 'xapk' : 'apks';
      }
      for (const f of nestedApks) {
        const d = (f as unknown as { _data?: { uncompressedSize?: number } })._data;
        bundleSplits.push({ name: f.name, size: d?.uncompressedSize || 0, type: 'split_apk' });
      }
      for (const f of obbFiles) {
        const d = (f as unknown as { _data?: { uncompressedSize?: number } })._data;
        bundleSplits.push({ name: f.name, size: d?.uncompressedSize || 0, type: 'obb' });
      }
      const baseApk =
        nestedApks.find((f) => /(^|\/)base\.apk$/i.test(f.name)) ||
        nestedApks.find((f) => !/config\./i.test(f.name)) ||
        nestedApks[0];
      targetBytes = await baseApk.async('uint8array');
      targetZip = await JSZip.loadAsync(targetBytes);
      analysisNotes.push(`Inspected base APK "${baseApk.name}" inside ${bundleType.toUpperCase()} bundle.`);
    } else {
      throw new Error('No AndroidManifest.xml or nested .apk package found inside this archive.');
    }
  }

  let manifest: ParsedManifestResult = {
    packageName: null,
    versionName: null,
    versionCode: null,
    minSdkVersion: null,
    targetSdkVersion: null,
    compileSdkVersion: null,
    debuggable: null,
    allowBackup: null,
    usesCleartextTraffic: null,
    permissions: [],
    components: [],
    xmlPreview: '',
  };

  const manifestEntry = targetZip.file('AndroidManifest.xml');
  if (manifestEntry) {
    const manifestBytes = await manifestEntry.async('uint8array');
    manifest = parseBinaryAndroidManifest(manifestBytes);
  }

  const allEntries: ApkEntrySummary[] = [];
  const dexFiles: ApkDexHeaderInfo[] = [];
  const abiMap = new Map<string, ApkNativeLibGroup>();
  const certificates: ApkCertificateInfo[] = [];
  let v1JarSignature = false;
  let totalUncompressedBytes = 0;

  for (const entry of Object.values(targetZip.files)) {
    const meta = (entry as unknown as {
      _data?: { uncompressedSize?: number; compressedSize?: number };
    })._data;
    const uncompressedSize = entry.dir ? 0 : meta?.uncompressedSize || 0;
    const compressedSize = entry.dir ? 0 : meta?.compressedSize || 0;
    totalUncompressedBytes += uncompressedSize;
    const category = categorizeApkEntry(entry.name);
    allEntries.push({
      name: entry.name,
      dir: entry.dir,
      compressedSize,
      uncompressedSize,
      category,
    });

    if (entry.dir) continue;

    if (category === 'dex' && dexFiles.length < 32) {
      const dexBytes = await entry.async('uint8array');
      const header = parseDexHeader(entry.name, dexBytes);
      if (header) dexFiles.push(header);
    } else if (category === 'native_lib') {
      const parts = entry.name.split('/');
      const abi = parts[1] || 'unknown';
      const libName = parts[parts.length - 1] || entry.name;
      const group = abiMap.get(abi) || { abi, libraries: [], totalBytes: 0 };
      group.libraries.push({ name: libName, path: entry.name, uncompressedSize, compressedSize });
      group.totalBytes += uncompressedSize;
      abiMap.set(abi, group);
    } else if (
      /^META-INF\/[^/]+\.(RSA|DSA|EC)$/i.test(entry.name) &&
      certificates.length < 8
    ) {
      v1JarSignature = true;
      const certBlock = await entry.async('uint8array');
      const extracted = await extractCertificatesFromPkcs7(certBlock, entry.name);
      certificates.push(...extracted);
    } else if (/^META-INF\/[^/]+\.SF$/i.test(entry.name)) {
      v1JarSignature = true;
    }
  }

  const apkSigningBlockV2V3Present = hasApkSigningBlockV2V3(targetBytes);
  const permissions = manifest.permissions.map(classifyPermission).sort((a, b) => {
    const rank: Record<PermissionSeverity, number> = {
      special: 0,
      dangerous: 1,
      signature: 2,
      custom: 3,
      unknown: 4,
      normal: 5,
    };
    return rank[a.severity] - rank[b.severity] || a.name.localeCompare(b.name);
  });

  const observations: ApkStaticObservation[] = [];
  if (manifest.debuggable === true) {
    observations.push({
      severity: 'warning',
      title: 'Debuggable flag enabled',
      detail: 'android:debuggable="true" allows debugger attachment; release builds should disable this.',
    });
  }
  if (manifest.usesCleartextTraffic === true) {
    observations.push({
      severity: 'notice',
      title: 'Cleartext HTTP traffic allowed',
      detail: 'android:usesCleartextTraffic="true" permits unencrypted HTTP connections.',
    });
  }
  const specialPerms = permissions.filter((p) => p.severity === 'special');
  if (specialPerms.length > 0) {
    observations.push({
      severity: 'notice',
      title: `${specialPerms.length} special permission(s) declared`,
      detail: specialPerms.map((p) => p.shortName).join(', '),
    });
  }
  const exportedComponents = manifest.components.filter((c) => c.exported === true && !c.permission);
  if (exportedComponents.length > 0) {
    observations.push({
      severity: 'info',
      title: `${exportedComponents.length} exported component(s) without explicit permission`,
      detail: exportedComponents
        .slice(0, 5)
        .map((c) => `${c.type}: ${c.name}`)
        .join(', '),
    });
  }
  if (!v1JarSignature && !apkSigningBlockV2V3Present) {
    observations.push({
      severity: 'warning',
      title: 'No APK signature detected',
      detail: 'Android requires APKs to be signed before installation.',
    });
  }

  const topEntries = [...allEntries]
    .filter((e) => !e.dir)
    .sort((a, b) => b.uncompressedSize - a.uncompressedSize)
    .slice(0, 40);

  const certificateParsed = certificates.length > 0;
  const signerTrustState: 'unsigned' | 'parsed_unverified_offline' =
    !v1JarSignature && !apkSigningBlockV2V3Present && !certificateParsed
      ? 'unsigned'
      : 'parsed_unverified_offline';

  return {
    fileName,
    fileSize: rawBytes.byteLength,
    sha256,
    bundleType,
    packageName: manifest.packageName,
    versionName: manifest.versionName,
    versionCode: manifest.versionCode,
    minSdkVersion: manifest.minSdkVersion,
    targetSdkVersion: manifest.targetSdkVersion,
    compileSdkVersion: manifest.compileSdkVersion,
    debuggable: manifest.debuggable,
    allowBackup: manifest.allowBackup,
    usesCleartextTraffic: manifest.usesCleartextTraffic,
    permissions,
    components: manifest.components,
    dexFiles,
    nativeLibs: Array.from(abiMap.values()),
    certificates,
    signatureSchemesDetected: {
      v1JarSignature,
      apkSigningBlockV2V3Present,
      schemes: {
        v1: v1JarSignature ? 'present_unverified' : 'absent',
        v2: apkSigningBlockV2V3Present ? 'present_unverified' : 'absent',
        v3: apkSigningBlockV2V3Present ? 'present_unverified' : 'absent',
        v4: 'unsupported',
      },
      certificateParsed,
      cryptographicallyVerified: false,
      signerCount: certificates.length,
      signerTrustState,
      verificationNote:
        signerTrustState === 'unsigned'
          ? 'No v1 JAR signature or APK Signing Block v2/v3 marker detected. Unsigned APKs cannot be installed on Android.'
          : 'Certificate metadata parsed offline, NOT cryptographically verified. Full signature validation requires Android PackageManager or apksigner.',
    },
    bundleSplits,
    entriesCount: allEntries.length,
    totalUncompressedBytes,
    topEntries,
    manifestXmlPreview: manifest.xmlPreview,
    observations,
    analysisNotes,
  };
}

export async function compareApkBytes(
  leftName: string,
  leftBytes: Uint8Array,
  rightName: string,
  rightBytes: Uint8Array
): Promise<ApkComparisonReport> {
  const [leftReport, rightReport, leftZip, rightZip] = await Promise.all([
    analyzeApkBytes(leftName, leftBytes),
    analyzeApkBytes(rightName, rightBytes),
    JSZip.loadAsync(leftBytes),
    JSZip.loadAsync(rightBytes),
  ]);

  const leftPerms = new Set(leftReport.permissions.map((p) => p.name));
  const rightPerms = new Set(rightReport.permissions.map((p) => p.name));
  const leftAbis = new Set(leftReport.nativeLibs.map((n) => n.abi));
  const rightAbis = new Set(rightReport.nativeLibs.map((n) => n.abi));
  const leftEntries = new Set(Object.keys(leftZip.files));
  const rightEntries = new Set(Object.keys(rightZip.files));

  const addedEntries = Array.from(rightEntries).filter((e) => !leftEntries.has(e));
  const removedEntries = Array.from(leftEntries).filter((e) => !rightEntries.has(e));
  const leftMethods = leftReport.dexFiles.reduce((s, d) => s + d.methodIdsCount, 0);
  const rightMethods = rightReport.dexFiles.reduce((s, d) => s + d.methodIdsCount, 0);

  const leftCerts = leftReport.certificates.map((c) => c.fingerprint256).sort();
  const rightCerts = rightReport.certificates.map((c) => c.fingerprint256).sort();
  const signingCertChanged =
    (leftCerts.length > 0 || rightCerts.length > 0) &&
    (leftCerts.length !== rightCerts.length || leftCerts.some((fp, idx) => fp !== rightCerts[idx]));

  return {
    left: {
      fileName: leftReport.fileName,
      packageName: leftReport.packageName,
      versionName: leftReport.versionName,
      versionCode: leftReport.versionCode,
      fileSize: leftReport.fileSize,
      sha256: leftReport.sha256,
      dexMethodCount: leftMethods,
      abis: Array.from(leftAbis),
      permissionCount: leftReport.permissions.length,
      certFingerprints: leftCerts,
    },
    right: {
      fileName: rightReport.fileName,
      packageName: rightReport.packageName,
      versionName: rightReport.versionName,
      versionCode: rightReport.versionCode,
      fileSize: rightReport.fileSize,
      sha256: rightReport.sha256,
      dexMethodCount: rightMethods,
      abis: Array.from(rightAbis),
      permissionCount: rightReport.permissions.length,
      certFingerprints: rightCerts,
    },
    samePackage: Boolean(
      leftReport.packageName &&
        rightReport.packageName &&
        leftReport.packageName === rightReport.packageName
    ),
    signingCertChanged,
    sizeDeltaBytes: rightReport.fileSize - leftReport.fileSize,
    methodCountDelta: rightMethods - leftMethods,
    addedPermissions: Array.from(rightPerms).filter((p) => !leftPerms.has(p)),
    removedPermissions: Array.from(leftPerms).filter((p) => !rightPerms.has(p)),
    addedAbis: Array.from(rightAbis).filter((a) => !leftAbis.has(a)),
    removedAbis: Array.from(leftAbis).filter((a) => !rightAbis.has(a)),
    addedEntriesCount: addedEntries.length,
    removedEntriesCount: removedEntries.length,
    addedEntriesSample: addedEntries.slice(0, 40),
    removedEntriesSample: removedEntries.slice(0, 40),
  };
}
