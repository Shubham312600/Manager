import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';

const MAX_APK_BYTES = 200 * 1024 * 1024; // 200 MB
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const MAX_CERT_BYTES = 4 * 1024 * 1024;
const MAX_DEX_BYTES = 64 * 1024 * 1024;
const MAX_NESTED_APK_BYTES = 80 * 1024 * 1024;

async function readZipEntryBounded(entry: JSZip.JSZipObject, maxBytes: number): Promise<Buffer> {
  const internalData = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
  if (typeof internalData?.uncompressedSize === 'number' && internalData.uncompressedSize > maxBytes) {
    throw new Error(`APK entry "${entry.name}" exceeds safety size cap (${Math.round(maxBytes / (1024 * 1024))} MB).`);
  }
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const stream = entry.nodeStream('nodebuffer');
    stream.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        stream.pause();
        reject(new Error(`APK entry "${entry.name}" exceeded expanded safety limit.`));
        return;
      }
      chunks.push(chunk);
    });
    stream.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    stream.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks, total));
      }
    });
  });
}

export type PermissionSeverity =
  | 'normal'
  | 'dangerous'
  | 'signature'
  | 'special'
  | 'custom'
  | 'unknown';

export interface ApkPermissionInfo {
  name: string;
  shortName: string;
  severity: PermissionSeverity;
  description: string;
  grantStatusNote: string;
}

export interface ApkComponentInfo {
  type: 'activity' | 'activity-alias' | 'service' | 'receiver' | 'provider';
  name: string;
  exported: boolean | null;
  permission?: string | null;
}

export interface ApkDexHeaderInfo {
  entryName: string;
  version: string;
  fileSize: number;
  checksumAdler32: string;
  sha1Hex: string;
  stringIdsCount: number;
  typeIdsCount: number;
  protoIdsCount: number;
  fieldIdsCount: number;
  methodIdsCount: number;
  classDefsCount: number;
  headerValid: boolean;
  isDecompiled: false;
  validationWarnings: string[];
  sampleClasses?: string[];
  sampleStrings?: string[];
}

export interface ApkElfHeaderInfo {
  isValidElf: boolean;
  bits: 'ELF32' | 'ELF64' | 'Unknown';
  endianness: 'Little-Endian' | 'Big-Endian' | 'Unknown';
  elfType: string;
  machine: string;
  programHeaderCount: number;
  sectionHeaderCount: number;
}

export interface ApkNativeLibGroup {
  abi: string;
  libraries: Array<{
    name: string;
    path: string;
    uncompressedSize: number;
    compressedSize: number;
    elf?: ApkElfHeaderInfo | null;
  }>;
  totalBytes: number;
}

export interface ApkCertificateInfo {
  sourceEntry: string;
  subject: string;
  issuer: string;
  serialNumber: string;
  validFrom: string;
  validTo: string;
  fingerprint256: string;
  publicKeyType: string;
  isSelfSigned: boolean;
}

export interface ApkEntrySummary {
  name: string;
  dir: boolean;
  compressedSize: number;
  uncompressedSize: number;
  category:
    | 'manifest'
    | 'dex'
    | 'native_lib'
    | 'resources'
    | 'assets'
    | 'signature'
    | 'split_apk'
    | 'obb'
    | 'other';
}

export interface ApkStaticObservation {
  severity: 'info' | 'notice' | 'warning';
  title: string;
  detail: string;
}

export interface ApkAnalysisReport {
  fileName: string;
  fileSize: number;
  sha256: string;
  bundleType: 'apk' | 'xapk' | 'apks';
  packageName: string | null;
  versionName: string | null;
  versionCode: string | null;
  minSdkVersion: number | null;
  targetSdkVersion: number | null;
  compileSdkVersion: number | null;
  debuggable: boolean | null;
  allowBackup: boolean | null;
  usesCleartextTraffic: boolean | null;
  permissions: ApkPermissionInfo[];
  components: ApkComponentInfo[];
  dexFiles: ApkDexHeaderInfo[];
  nativeLibs: ApkNativeLibGroup[];
  certificates: ApkCertificateInfo[];
  signatureSchemesDetected: {
    v1JarSignature: boolean;
    apkSigningBlockV2V3Present: boolean;
    schemes: {
      v1: 'present_unverified' | 'absent';
      v2: 'present_unverified' | 'absent' | 'unknown';
      v3: 'present_unverified' | 'absent' | 'unknown';
      v4: 'unknown';
    };
    certificateParsed: boolean;
    cryptographicallyVerified: boolean;
    signerCount: number;
    signerTrustState: 'unsigned' | 'parsed_unverified_offline';
    verificationNote: string;
    trustedPublisherComparison?: {
      expectedSha256: string;
      status: 'matched' | 'mismatch' | 'invalid_format' | 'no_certificate_parsed';
      detail: string;
    };
  };
  deviceCompatibility?: {
    deviceSdk: number;
    deviceAbis: string[];
    compatible: boolean;
    warnings: string[];
  };
  bundleSplits: Array<{ name: string; size: number; type: 'split_apk' | 'obb' | 'metadata' }>;
  entriesCount: number;
  totalUncompressedBytes: number;
  topEntries: ApkEntrySummary[];
  manifestXmlPreview: string;
  observations: ApkStaticObservation[];
  analysisNotes: string[];
}

export interface ApkComparisonReport {
  left: {
    fileName: string;
    packageName: string | null;
    versionName: string | null;
    versionCode: string | null;
    fileSize: number;
    sha256: string;
    dexMethodCount: number;
    abis: string[];
    permissionCount: number;
    certFingerprints: string[];
  };
  right: {
    fileName: string;
    packageName: string | null;
    versionName: string | null;
    versionCode: string | null;
    fileSize: number;
    sha256: string;
    dexMethodCount: number;
    abis: string[];
    permissionCount: number;
    certFingerprints: string[];
  };
  samePackage: boolean;
  signingCertChanged: boolean;
  sizeDeltaBytes: number;
  methodCountDelta: number;
  addedPermissions: string[];
  removedPermissions: string[];
  addedAbis: string[];
  removedAbis: string[];
  addedEntriesCount: number;
  removedEntriesCount: number;
  addedEntriesSample: string[];
  removedEntriesSample: string[];
}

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
  'android.permission.RECEIVE_BOOT_COMPLETED': 'Run after device finishes booting',
  'android.permission.FOREGROUND_SERVICE': 'Run foreground services with notification',
  'android.permission.NFC': 'Perform NFC communication',
  'android.permission.USE_BIOMETRIC': 'Authenticate using device biometrics',
};

const SIGNATURE_PERMISSIONS: Record<string, string> = {
  'android.permission.INSTALL_PACKAGES': 'Signature/privileged permission to install packages without user prompt',
  'android.permission.DELETE_PACKAGES': 'Signature/privileged permission to remove packages',
  'android.permission.READ_LOGS': 'Signature/privileged permission to read low-level system log buffers',
  'android.permission.DUMP': 'Signature/privileged permission to retrieve state dump info from system services',
  'android.permission.WRITE_SECURE_SETTINGS': 'Signature/privileged permission to modify secure system settings',
  'android.permission.MOUNT_UNMOUNT_FILESYSTEMS': 'Signature/privileged permission to mount/unmount filesystems',
  'android.permission.INTERACT_ACROSS_USERS': 'Signature/privileged permission to interact across Android user profiles',
};

const GRANT_STATUS_STATIC_NOTE =
  'Manifest declaration only — runtime grant status is unknown unless queried on an installed app via Android PackageManager.';

export function classifyAndroidPermission(permName: string): ApkPermissionInfo {
  const shortName = permName.includes('.') ? permName.slice(permName.lastIndexOf('.') + 1) : permName;
  if (SPECIAL_PERMISSIONS[permName]) {
    return {
      name: permName,
      shortName,
      severity: 'special',
      description: SPECIAL_PERMISSIONS[permName],
      grantStatusNote: GRANT_STATUS_STATIC_NOTE,
    };
  }
  if (SIGNATURE_PERMISSIONS[permName]) {
    return {
      name: permName,
      shortName,
      severity: 'signature',
      description: SIGNATURE_PERMISSIONS[permName],
      grantStatusNote: GRANT_STATUS_STATIC_NOTE,
    };
  }
  if (DANGEROUS_PERMISSIONS[permName]) {
    return {
      name: permName,
      shortName,
      severity: 'dangerous',
      description: DANGEROUS_PERMISSIONS[permName],
      grantStatusNote: GRANT_STATUS_STATIC_NOTE,
    };
  }
  if (NORMAL_PERMISSIONS[permName]) {
    return {
      name: permName,
      shortName,
      severity: 'normal',
      description: NORMAL_PERMISSIONS[permName],
      grantStatusNote: GRANT_STATUS_STATIC_NOTE,
    };
  }
  if (!permName.startsWith('android.permission.')) {
    return {
      name: permName,
      shortName,
      severity: 'custom',
      description: 'App-defined or third-party vendor permission (protection level defined by declaring package)',
      grantStatusNote: GRANT_STATUS_STATIC_NOTE,
    };
  }
  return {
    name: permName,
    shortName,
    severity: 'unknown',
    description: 'Android platform permission not in built-in classification table',
    grantStatusNote: GRANT_STATUS_STATIC_NOTE,
  };
}

interface ParsedAxmlResult {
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

/**
 * Parses Android binary XML (AXML) AndroidManifest.xml.
 * Supports both UTF-8 and UTF-16LE string pools and extracts manifest metadata,
 * uses-sdk, uses-permission, application flags, and exported components.
 */
export function parseBinaryAndroidManifest(buf: Buffer): ParsedAxmlResult {
  const result: ParsedAxmlResult = {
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

  // Fallback: if someone passed plaintext XML (e.g. from source/test fixture)
  if (buf.length >= 5 && buf.subarray(0, 5).toString('utf8').startsWith('<?xml')) {
    const xml = buf.toString('utf8');
    result.xmlPreview = xml.slice(0, 16000);
    const pkgM = /\bpackage="([^"]+)"/.exec(xml);
    if (pkgM) result.packageName = pkgM[1];
    const vnM = /android:versionName="([^"]+)"/.exec(xml);
    if (vnM) result.versionName = vnM[1];
    const vcM = /android:versionCode="([^"]+)"/.exec(xml);
    if (vcM) result.versionCode = vcM[1];
    const minM = /android:minSdkVersion="(\d+)"/.exec(xml);
    if (minM) result.minSdkVersion = Number(minM[1]);
    const tgtM = /android:targetSdkVersion="(\d+)"/.exec(xml);
    if (tgtM) result.targetSdkVersion = Number(tgtM[1]);
    const permRe = /<uses-permission[^>]+android:name="([^"]+)"/g;
    let pm: RegExpExecArray | null;
    while ((pm = permRe.exec(xml)) !== null) {
      if (!result.permissions.includes(pm[1])) result.permissions.push(pm[1]);
    }
    return result;
  }

  if (buf.length < 16) return result;
  const rootChunkType = buf.readUInt16LE(0);
  if (rootChunkType !== 0x0003) {
    // Not a standard RES_XML_TYPE
    return result;
  }

  const strings: string[] = [];
  const xmlLines: string[] = ['<?xml version="1.0" encoding="utf-8"?>'];
  let indentLevel = 0;

  let offset = buf.readUInt16LE(2); // headerSize (usually 8)
  const totalSize = Math.min(buf.length, buf.readUInt32LE(4));

  const readString = (idx: number): string | null => {
    if (idx < 0 || idx >= strings.length) return null;
    return strings[idx];
  };

  while (offset + 8 <= totalSize) {
    const chunkType = buf.readUInt16LE(offset);
    const headerSize = buf.readUInt16LE(offset + 2);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkSize < 8 || offset + chunkSize > totalSize) break;

    if (chunkType === 0x0001) {
      // RES_STRING_POOL_TYPE
      if (offset + 28 <= totalSize) {
        const stringCount = buf.readUInt32LE(offset + 8);
        const flags = buf.readUInt32LE(offset + 16);
        const stringsStart = buf.readUInt32LE(offset + 20);
        const isUtf8 = (flags & (1 << 8)) !== 0;
        const offsetsBase = offset + headerSize;
        const poolBase = offset + stringsStart;

        for (let i = 0; i < stringCount && i < 20000; i++) {
          const strOffsetPos = offsetsBase + i * 4;
          if (strOffsetPos + 4 > offset + chunkSize) break;
          const relStrOff = buf.readUInt32LE(strOffsetPos);
          let pos = poolBase + relStrOff;
          if (pos >= offset + chunkSize) {
            strings.push('');
            continue;
          }
          if (isUtf8) {
            const chunkEnd = offset + chunkSize;
            // Skip char length (1 or 2 bytes) with bounds checks
            if (pos >= chunkEnd) {
              strings.push('');
              continue;
            }
            const b = buf[pos++];
            if (b & 0x80) pos++;
            if (pos >= chunkEnd) {
              strings.push('');
              continue;
            }
            // Read byte length (1 or 2 bytes)
            let byteLen = buf[pos++];
            if (byteLen & 0x80) {
              if (pos >= chunkEnd) {
                strings.push('');
                continue;
              }
              byteLen = ((byteLen & 0x7f) << 8) | buf[pos++];
            }
            const end = Math.min(pos + byteLen, chunkEnd);
            strings.push(pos <= end ? buf.subarray(pos, end).toString('utf8') : '');
          } else {
            if (pos + 2 > offset + chunkSize) {
              strings.push('');
              continue;
            }
            let charLen = buf.readUInt16LE(pos);
            pos += 2;
            if (charLen & 0x8000) {
              if (pos + 2 > offset + chunkSize) {
                strings.push('');
                continue;
              }
              charLen = ((charLen & 0x7fff) << 16) | buf.readUInt16LE(pos);
              pos += 2;
            }
            const end = Math.min(pos + charLen * 2, offset + chunkSize);
            strings.push(buf.subarray(pos, end).toString('utf16le'));
          }
        }
      }
    } else if (chunkType === 0x0102) {
      // RES_XML_START_ELEMENT_TYPE
      if (offset + 36 <= totalSize) {
        const nameIdx = buf.readInt32LE(offset + 20);
        const attrStart = buf.readUInt16LE(offset + 24);
        const attrSize = buf.readUInt16LE(offset + 26);
        const attrCount = buf.readUInt16LE(offset + 28);
        const tagName = readString(nameIdx) || 'unknown';

        const attrs: Record<string, string | number | boolean> = {};
        const attrBase = offset + headerSize + attrStart;
        const formattedAttrs: string[] = [];

        for (let a = 0; a < attrCount && a < 200; a++) {
          if (attrSize < 20) break;
          const aOff = attrBase + a * attrSize;
          if (aOff < offset || aOff + 20 > offset + chunkSize) break;
          const attrNameIdx = buf.readInt32LE(aOff + 4);
          const rawValueIdx = buf.readInt32LE(aOff + 8);
          const valueType = buf[aOff + 15];
          const valueData = buf.readInt32LE(aOff + 16);
          const attrName = readString(attrNameIdx) || `attr_${a}`;

          let val: string | number | boolean = '';
          if (valueType === 0x03) {
            // TYPE_STRING
            val = readString(valueData) ?? readString(rawValueIdx) ?? '';
          } else if (valueType === 0x12) {
            // TYPE_INT_BOOLEAN
            val = valueData !== 0;
          } else if (valueType === 0x10 || valueType === 0x11) {
            // TYPE_INT_DEC / HEX
            val = valueData;
          } else if (valueType === 0x01) {
            // TYPE_REFERENCE
            val = `@0x${(valueData >>> 0).toString(16)}`;
          } else if (rawValueIdx >= 0) {
            val = readString(rawValueIdx) ?? valueData;
          } else {
            val = valueData;
          }

          attrs[attrName] = val;
          if (xmlLines.length < 300) {
            formattedAttrs.push(`${attrName}="${String(val).replace(/"/g, '&quot;')}"`);
          }
        }

        if (xmlLines.length < 300) {
          const pad = '  '.repeat(Math.min(indentLevel, 8));
          xmlLines.push(
            formattedAttrs.length > 0
              ? `${pad}<${tagName} ${formattedAttrs.join(' ')}>`
              : `${pad}<${tagName}>`
          );
        }
        indentLevel++;

        if (tagName === 'manifest') {
          if (typeof attrs.package === 'string') result.packageName = attrs.package;
          if (attrs.versionName !== undefined) result.versionName = String(attrs.versionName);
          if (attrs.versionCode !== undefined) result.versionCode = String(attrs.versionCode);
          if (typeof attrs.compileSdkVersion === 'number') {
            result.compileSdkVersion = attrs.compileSdkVersion;
          }
        } else if (tagName === 'uses-sdk') {
          if (typeof attrs.minSdkVersion === 'number') result.minSdkVersion = attrs.minSdkVersion;
          if (typeof attrs.targetSdkVersion === 'number') {
            result.targetSdkVersion = attrs.targetSdkVersion;
          }
        } else if (tagName === 'uses-permission' || tagName === 'uses-permission-sdk-23') {
          if (typeof attrs.name === 'string' && attrs.name && !result.permissions.includes(attrs.name)) {
            result.permissions.push(attrs.name);
          }
        } else if (tagName === 'application') {
          if (typeof attrs.debuggable === 'boolean') result.debuggable = attrs.debuggable;
          if (typeof attrs.allowBackup === 'boolean') result.allowBackup = attrs.allowBackup;
          if (typeof attrs.usesCleartextTraffic === 'boolean') {
            result.usesCleartextTraffic = attrs.usesCleartextTraffic;
          }
        } else if (
          tagName === 'activity' ||
          tagName === 'activity-alias' ||
          tagName === 'service' ||
          tagName === 'receiver' ||
          tagName === 'provider'
        ) {
          const compName = typeof attrs.name === 'string' ? attrs.name : '(unnamed)';
          const exported = typeof attrs.exported === 'boolean' ? attrs.exported : null;
          const permission = typeof attrs.permission === 'string' ? attrs.permission : null;
          result.components.push({
            type: tagName,
            name: compName,
            exported,
            permission,
          });
        }
      }
    } else if (chunkType === 0x0103) {
      // RES_XML_END_ELEMENT_TYPE
      indentLevel = Math.max(0, indentLevel - 1);
      if (offset + 24 <= totalSize && xmlLines.length < 300) {
        const nameIdx = buf.readInt32LE(offset + 20);
        const tagName = readString(nameIdx) || 'unknown';
        xmlLines.push(`${'  '.repeat(Math.min(indentLevel, 8))}</${tagName}>`);
      }
    }

    offset += chunkSize;
  }

  result.xmlPreview = xmlLines.join('\n').slice(0, 16000);
  return result;
}

function readUleb128(buf: Buffer, startOffset: number): { value: number; nextOffset: number } {
  let result = 0;
  let shift = 0;
  let pos = startOffset;
  for (let i = 0; i < 5 && pos < buf.length; i++) {
    const byte = buf[pos++];
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result >>> 0, nextOffset: pos };
}

function readDexStringAt(buf: Buffer, stringDataOff: number): string | null {
  if (stringDataOff <= 0 || stringDataOff >= buf.length) return null;
  const { nextOffset } = readUleb128(buf, stringDataOff);
  let end = nextOffset;
  const cap = Math.min(buf.length, nextOffset + 256);
  while (end < cap && buf[end] !== 0) {
    end++;
  }
  if (end <= nextOffset) return '';
  return buf.subarray(nextOffset, end).toString('utf8');
}

export function parseElfHeader(buf: Buffer): ApkElfHeaderInfo | null {
  if (buf.length < 52) return null;
  if (buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) {
    return null;
  }
  const eiClass = buf[4];
  const eiData = buf[5];
  const is64 = eiClass === 2;
  const is32 = eiClass === 1;
  if (!is64 && !is32) return null;
  if (is64 && buf.length < 64) return null;

  const littleEndian = eiData !== 2;
  const read16 = (off: number) => (littleEndian ? buf.readUInt16LE(off) : buf.readUInt16BE(off));

  const eType = read16(16);
  const eMachine = read16(18);
  const phNum = is64 ? read16(56) : read16(44);
  const shNum = is64 ? read16(60) : read16(48);

  const typeMap: Record<number, string> = {
    1: 'ET_REL (Relocatable)',
    2: 'ET_EXEC (Executable)',
    3: 'ET_DYN (Shared Object)',
    4: 'ET_CORE (Core)',
  };
  const machineMap: Record<number, string> = {
    3: 'x86 (IA-32)',
    8: 'MIPS',
    40: 'ARM (32-bit)',
    62: 'x86-64 (AMD64)',
    183: 'AArch64 (ARM64)',
    243: 'RISC-V',
  };

  return {
    isValidElf: true,
    bits: is64 ? 'ELF64' : 'ELF32',
    endianness: littleEndian ? 'Little-Endian' : 'Big-Endian',
    elfType: typeMap[eType] || `0x${eType.toString(16)}`,
    machine: machineMap[eMachine] || `Machine 0x${eMachine.toString(16)}`,
    programHeaderCount: phNum,
    sectionHeaderCount: shNum,
  };
}

export function parseDexHeader(entryName: string, buf: Buffer): ApkDexHeaderInfo | null {
  if (buf.length < 112) return null;
  if (buf[0] !== 0x64 || buf[1] !== 0x65 || buf[2] !== 0x78 || buf[3] !== 0x0a) {
    return null;
  }
  const validationWarnings: string[] = [];
  const version = buf.subarray(4, 7).toString('ascii');
  if (!/^\d{3}$/.test(version) || buf[7] !== 0x00) {
    validationWarnings.push(`Non-standard DEX version magic ("${version}").`);
  }
  const checksumAdler32 = `0x${buf.readUInt32LE(8).toString(16).padStart(8, '0')}`;
  const sha1Hex = buf.subarray(12, 32).toString('hex');
  const fileSize = buf.readUInt32LE(32);
  const headerSize = buf.readUInt32LE(36);
  const endianTag = buf.readUInt32LE(40);
  const stringIdsCount = buf.readUInt32LE(56);
  const stringIdsOff = buf.readUInt32LE(60);
  const typeIdsCount = buf.readUInt32LE(64);
  const typeIdsOff = buf.readUInt32LE(68);
  const protoIdsCount = buf.readUInt32LE(72);
  const protoIdsOff = buf.readUInt32LE(76);
  const fieldIdsCount = buf.readUInt32LE(80);
  const fieldIdsOff = buf.readUInt32LE(84);
  const methodIdsCount = buf.readUInt32LE(88);
  const methodIdsOff = buf.readUInt32LE(92);
  const classDefsCount = buf.readUInt32LE(96);
  const classDefsOff = buf.readUInt32LE(100);
  const dataSize = buf.readUInt32LE(104);
  const dataOff = buf.readUInt32LE(108);

  if (headerSize !== 0x70) {
    validationWarnings.push(`Unexpected DEX header_size (0x${headerSize.toString(16)}, expected 0x70).`);
  }
  if (endianTag !== 0x12345678 && endianTag !== 0x78563412) {
    validationWarnings.push(`Invalid DEX endian_tag (0x${endianTag.toString(16)}).`);
  }
  if (fileSize > buf.length) {
    validationWarnings.push(
      `DEX declared file_size (${fileSize} bytes) exceeds actual buffer length (${buf.length} bytes).`
    );
  }

  const checkSectionBounds = (label: string, count: number, off: number, itemBytes: number) => {
    if (count === 0) return;
    if (off < 112 || off >= buf.length) {
      validationWarnings.push(`DEX ${label} offset (${off}) is out of bounds.`);
      return;
    }
    const end = off + count * itemBytes;
    if (!Number.isSafeInteger(end) || end > buf.length) {
      validationWarnings.push(
        `DEX ${label} table (${count} x ${itemBytes}B at ${off}) exceeds buffer length (${buf.length}).`
      );
    }
  };

  checkSectionBounds('string_ids', stringIdsCount, stringIdsOff, 4);
  checkSectionBounds('type_ids', typeIdsCount, typeIdsOff, 4);
  checkSectionBounds('proto_ids', protoIdsCount, protoIdsOff, 12);
  checkSectionBounds('field_ids', fieldIdsCount, fieldIdsOff, 8);
  checkSectionBounds('method_ids', methodIdsCount, methodIdsOff, 8);
  checkSectionBounds('class_defs', classDefsCount, classDefsOff, 32);
  if (dataSize > 0 && (dataOff < 112 || dataOff + dataSize > buf.length)) {
    validationWarnings.push(
      `DEX data section (${dataSize}B at ${dataOff}) exceeds buffer length (${buf.length}).`
    );
  }

  // Extract bounded DEX string & class descriptor index samples safely
  const sampleStrings: string[] = [];
  const sampleClasses: string[] = [];

  const getStringByIndex = (idx: number): string | null => {
    if (idx < 0 || idx >= stringIdsCount) return null;
    const pos = stringIdsOff + idx * 4;
    if (pos < 112 || pos + 4 > buf.length) return null;
    const dataPos = buf.readUInt32LE(pos);
    return readDexStringAt(buf, dataPos);
  };

  if (stringIdsOff >= 112 && stringIdsOff < buf.length) {
    const scanMax = Math.min(stringIdsCount, 240);
    for (let i = 0; i < scanMax && sampleStrings.length < 60; i++) {
      const s = getStringByIndex(i);
      if (s && s.length >= 2 && /^[\x20-\x7e]+$/.test(s)) {
        sampleStrings.push(s);
      }
    }
  }

  if (classDefsOff >= 112 && classDefsOff < buf.length && typeIdsOff >= 112 && typeIdsOff < buf.length) {
    const classMax = Math.min(classDefsCount, 80);
    for (let i = 0; i < classMax; i++) {
      const defPos = classDefsOff + i * 32;
      if (defPos + 4 > buf.length) break;
      const classTypeIdx = buf.readUInt32LE(defPos);
      if (classTypeIdx >= typeIdsCount) continue;
      const typePos = typeIdsOff + classTypeIdx * 4;
      if (typePos + 4 > buf.length) continue;
      const descStringIdx = buf.readUInt32LE(typePos);
      const desc = getStringByIndex(descStringIdx);
      if (desc) {
        const readable =
          desc.startsWith('L') && desc.endsWith(';')
            ? desc.slice(1, -1).replace(/\//g, '.')
            : desc;
        sampleClasses.push(readable);
      }
    }
  }

  return {
    entryName,
    version,
    fileSize,
    checksumAdler32,
    sha1Hex,
    stringIdsCount,
    typeIdsCount,
    protoIdsCount,
    fieldIdsCount,
    methodIdsCount,
    classDefsCount,
    headerValid: validationWarnings.length === 0,
    isDecompiled: false,
    validationWarnings,
    sampleClasses,
    sampleStrings,
  };
}

/**
 * Extracts embedded X.509 DER certificates from PKCS#7 (.RSA/.DSA/.EC) signature blocks.
 */
function extractCertificatesFromSignatureBlock(
  sourceEntry: string,
  buf: Buffer
): ApkCertificateInfo[] {
  const certs: ApkCertificateInfo[] = [];
  const seenFingerprints = new Set<string>();

  // Try whole buffer directly first (in case raw DER/PEM cert)
  const tryParse = (slice: Buffer) => {
    try {
      const cert = new crypto.X509Certificate(slice);
      if (seenFingerprints.has(cert.fingerprint256)) return;
      seenFingerprints.add(cert.fingerprint256);
      certs.push({
        sourceEntry,
        subject: cert.subject.replace(/\n/g, ', '),
        issuer: cert.issuer.replace(/\n/g, ', '),
        serialNumber: cert.serialNumber,
        validFrom: cert.validFrom,
        validTo: cert.validTo,
        fingerprint256: cert.fingerprint256,
        publicKeyType: cert.publicKey?.asymmetricKeyType || 'unknown',
        isSelfSigned: cert.subject === cert.issuer,
      });
    } catch {
      // Not a standalone X.509 sequence at this offset
    }
  };

  tryParse(buf);
  if (certs.length > 0) return certs;

  // Scan DER ASN.1 SEQUENCE (0x30 0x82 lenHi lenLo) headers inside PKCS#7 SignedData
  for (let i = 0; i < buf.length - 4 && certs.length < 4; i++) {
    if (buf[i] === 0x30 && buf[i + 1] === 0x82) {
      const len = (buf[i + 2] << 8) | buf[i + 3];
      const total = 4 + len;
      if (len >= 120 && i + total <= buf.length) {
        // Check if nested child starts with TBSCertificate SEQUENCE (0x30 0x82)
        if (buf[i + 4] === 0x30 && (buf[i + 5] === 0x82 || buf[i + 5] === 0x81)) {
          tryParse(buf.subarray(i, i + total));
        }
      }
    }
  }
  return certs;
}

function detectApkSigningBlockMagic(buf: Buffer): boolean {
  // APK Signature Scheme v2/v3 magic "APK Sig Block 42" appears right before ZIP Central Directory
  return buf.includes(Buffer.from('APK Sig Block 42', 'ascii'));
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

export function evaluateApkCompatibility(
  report: Pick<ApkAnalysisReport, 'minSdkVersion' | 'nativeLibs'>,
  deviceSdk?: number,
  deviceAbis?: string[]
): NonNullable<ApkAnalysisReport['deviceCompatibility']> | undefined {
  if (!deviceSdk && (!deviceAbis || deviceAbis.length === 0)) return undefined;
  const warnings: string[] = [];
  if (deviceSdk && report.minSdkVersion && report.minSdkVersion > deviceSdk) {
    warnings.push(
      `APK requires Android API ${report.minSdkVersion}, which is newer than this device's API ${deviceSdk}.`
    );
  }
  const apkAbis = report.nativeLibs.map((n) => n.abi);
  if (apkAbis.length > 0 && deviceAbis && deviceAbis.length > 0) {
    const overlap = apkAbis.filter((a) => deviceAbis.includes(a));
    if (overlap.length === 0) {
      warnings.push(
        `ABI mismatch: APK bundles [${apkAbis.join(', ')}], but device supports [${deviceAbis.join(', ')}].`
      );
    }
  }
  return {
    deviceSdk: deviceSdk || 0,
    deviceAbis: deviceAbis || [],
    compatible: warnings.length === 0,
    warnings,
  };
}

function detectSigningSchemeIds(buf: Buffer): { hasV2: boolean; hasV3: boolean } {
  const magicIdx = buf.indexOf(Buffer.from('APK Sig Block 42', 'ascii'));
  if (magicIdx < 0) return { hasV2: false, hasV3: false };
  // APK Signing Block v2 ID = 0x7109871a (LE: 1a 87 09 71), v3 ID = 0xf05368c0 (LE: c0 68 53 f0)
  const searchStart = Math.max(0, magicIdx - 65536);
  const windowBuf = buf.subarray(searchStart, magicIdx);
  const hasV2 = windowBuf.includes(Buffer.from([0x1a, 0x87, 0x09, 0x71]));
  const hasV3 = windowBuf.includes(Buffer.from([0xc0, 0x68, 0x53, 0xf0]));
  return { hasV2, hasV3 };
}

function compareTrustedPublisherSha256(
  certificates: ApkCertificateInfo[],
  expectedSha256?: string
): ApkAnalysisReport['signatureSchemesDetected']['trustedPublisherComparison'] | undefined {
  if (!expectedSha256 || !expectedSha256.trim()) return undefined;
  const normalizedExpected = expectedSha256.replace(/[:\s-]/g, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedExpected)) {
    return {
      expectedSha256: expectedSha256.trim(),
      status: 'invalid_format',
      detail: 'Trusted publisher SHA-256 fingerprint must be 64 hexadecimal characters (colons/spaces allowed).',
    };
  }
  if (certificates.length === 0) {
    return {
      expectedSha256: normalizedExpected,
      status: 'no_certificate_parsed',
      detail: 'No embedded X.509 certificate could be parsed offline to compare against the trusted fingerprint.',
    };
  }
  const matched = certificates.some(
    (c) => c.fingerprint256.replace(/[:\s-]/g, '').toLowerCase() === normalizedExpected
  );
  return {
    expectedSha256: normalizedExpected,
    status: matched ? 'matched' : 'mismatch',
    detail: matched
      ? 'Parsed certificate SHA-256 matches the provided trusted publisher fingerprint (note: full cryptographic signature verification still requires apksigner or Android PackageManager).'
      : 'WARNING: Parsed certificate SHA-256 DOES NOT match the provided trusted publisher fingerprint.',
  };
}

export async function analyzeApkBuffer(
  fileName: string,
  buffer: Buffer,
  options?: {
    trustedPublisherSha256?: string;
    deviceSdk?: number;
    deviceAbis?: string[];
  }
): Promise<ApkAnalysisReport> {
  if (buffer.length === 0) {
    throw new Error('APK file is empty.');
  }
  if (buffer.length > MAX_APK_BYTES) {
    throw new Error('APK exceeds 200 MB analysis safety limit.');
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const lowerName = fileName.toLowerCase();
  const bundleType: ApkAnalysisReport['bundleType'] = lowerName.endsWith('.xapk')
    ? 'xapk'
    : lowerName.endsWith('.apks')
    ? 'apks'
    : 'apk';

  const zip = await JSZip.loadAsync(buffer);
  const allEntries: ApkEntrySummary[] = [];
  const nativeLibMap = new Map<string, ApkNativeLibGroup>();
  const dexFiles: ApkDexHeaderInfo[] = [];
  const certificates: ApkCertificateInfo[] = [];
  const bundleSplits: ApkAnalysisReport['bundleSplits'] = [];
  let v1JarSignature = false;
  let totalUncompressedBytes = 0;

  let parsedManifest: ParsedAxmlResult | null = null;
  let xapkMeta: Record<string, unknown> | null = null;

  for (const [entryName, entry] of Object.entries(zip.files)) {
    const internalData = (entry as unknown as {
      _data?: { compressedSize?: number; uncompressedSize?: number };
    })._data;
    const compressedSize = Number(internalData?.compressedSize || 0);
    const uncompressedSize = Number(internalData?.uncompressedSize || 0);
    if (!entry.dir) totalUncompressedBytes += uncompressedSize;

    const category = categorizeApkEntry(entryName);
    allEntries.push({
      name: entryName,
      dir: entry.dir,
      compressedSize,
      uncompressedSize,
      category,
    });

    if (entry.dir) continue;

    if (entryName === 'AndroidManifest.xml') {
      const mBuf = await readZipEntryBounded(entry, MAX_MANIFEST_BYTES);
      parsedManifest = parseBinaryAndroidManifest(mBuf);
    } else if (entryName === 'manifest.json' && bundleType === 'xapk') {
      try {
        const txt = (await readZipEntryBounded(entry, 2 * 1024 * 1024)).toString('utf8');
        xapkMeta = JSON.parse(txt) as Record<string, unknown>;
      } catch {
        // ignore malformed xapk manifest
      }
      bundleSplits.push({ name: entryName, size: uncompressedSize, type: 'metadata' });
    } else if (category === 'dex') {
      const dexBuf = await readZipEntryBounded(entry, MAX_DEX_BYTES);
      const header = parseDexHeader(entryName, dexBuf);
      if (header) dexFiles.push(header);
    } else if (category === 'native_lib') {
      const parts = entryName.split('/');
      const abi = parts[1] || 'unknown';
      const libName = parts[parts.length - 1] || entryName;
      let elf: ApkElfHeaderInfo | null = null;
      try {
        const elfSample = await readZipEntryBounded(entry, Math.min(MAX_CERT_BYTES, 1024 * 1024 * 4));
        elf = parseElfHeader(elfSample);
      } catch {
        elf = null;
      }
      const existing = nativeLibMap.get(abi) || { abi, libraries: [], totalBytes: 0 };
      existing.libraries.push({
        name: libName,
        path: entryName,
        uncompressedSize,
        compressedSize,
        elf,
      });
      existing.totalBytes += uncompressedSize;
      nativeLibMap.set(abi, existing);
    } else if (category === 'signature') {
      const upper = entryName.toUpperCase();
      if (upper.endsWith('.RSA') || upper.endsWith('.DSA') || upper.endsWith('.EC')) {
        v1JarSignature = true;
        const sigBuf = await readZipEntryBounded(entry, MAX_CERT_BYTES);
        const extracted = extractCertificatesFromSignatureBlock(entryName, sigBuf);
        certificates.push(...extracted);
      } else if (upper.endsWith('.SF')) {
        v1JarSignature = true;
      }
    } else if (category === 'split_apk') {
      bundleSplits.push({ name: entryName, size: uncompressedSize, type: 'split_apk' });
    } else if (category === 'obb') {
      bundleSplits.push({ name: entryName, size: uncompressedSize, type: 'obb' });
    }
  }

  if (!parsedManifest && bundleSplits.some((s) => s.type === 'split_apk')) {
    const baseSplit =
      bundleSplits.find((s) => /base\.apk$/i.test(s.name)) ||
      bundleSplits.find((s) => s.type === 'split_apk');
    if (baseSplit && zip.files[baseSplit.name]) {
      try {
        const innerApkBuf = await readZipEntryBounded(zip.files[baseSplit.name], MAX_NESTED_APK_BYTES);
        const innerZip = await JSZip.loadAsync(innerApkBuf);
        const innerManifest = innerZip.files['AndroidManifest.xml'];
        if (innerManifest) {
          parsedManifest = parseBinaryAndroidManifest(
            await readZipEntryBounded(innerManifest, MAX_MANIFEST_BYTES)
          );
        }
      } catch {
        // Keep bundle-level report if nested APK cannot be read
      }
    }
  }

  const apkSigningBlockV2V3Present = detectApkSigningBlockMagic(buffer);
  const schemeIds = detectSigningSchemeIds(buffer);
  const permissions = (parsedManifest?.permissions || []).map(classifyAndroidPermission);
  const components = parsedManifest?.components || [];
  const observations: ApkStaticObservation[] = [];

  if (parsedManifest?.debuggable === true) {
    observations.push({
      severity: 'warning',
      title: 'android:debuggable="true" declared',
      detail: 'Static manifest attribute indicates debuggable build configuration.',
    });
  }
  if (parsedManifest?.usesCleartextTraffic === true) {
    observations.push({
      severity: 'notice',
      title: 'android:usesCleartextTraffic="true" declared',
      detail: 'Manifest permits unencrypted HTTP network traffic unless restricted by Network Security Config.',
    });
  }
  const exportedCount = components.filter((c) => c.exported === true).length;
  if (exportedCount > 0) {
    observations.push({
      severity: 'info',
      title: `${exportedCount} explicitly exported component(s)`,
      detail: 'Review exported activities, services, receivers, and providers for intended access control.',
    });
  }
  const dangerousCount = permissions.filter((p) => p.severity === 'dangerous' || p.severity === 'special').length;
  if (dangerousCount > 0) {
    observations.push({
      severity: 'info',
      title: `${dangerousCount} runtime/special permission(s) declared`,
      detail: 'Permissions listed are statically declared in AndroidManifest.xml and do not imply misuse.',
    });
  }
  if (!v1JarSignature && !apkSigningBlockV2V3Present && bundleType === 'apk') {
    observations.push({
      severity: 'warning',
      title: 'No APK signature block detected',
      detail: 'Neither JAR v1 META-INF signature nor APK Signing Block v2/v3 magic was found.',
    });
  }
  if (dexFiles.some((d) => !d.headerValid)) {
    observations.push({
      severity: 'warning',
      title: 'Malformed DEX header bounds detected',
      detail: 'One or more DEX files had header offsets or lengths exceeding file boundaries.',
    });
  }

  const packageName =
    parsedManifest?.packageName ||
    (typeof xapkMeta?.package_name === 'string' ? xapkMeta.package_name : null);
  const versionName =
    parsedManifest?.versionName ||
    (typeof xapkMeta?.version_name === 'string' ? xapkMeta.version_name : null);
  const versionCode =
    parsedManifest?.versionCode ||
    (xapkMeta?.version_code !== undefined ? String(xapkMeta.version_code) : null);

  const topEntries = [...allEntries]
    .filter((e) => !e.dir)
    .sort((a, b) => b.uncompressedSize - a.uncompressedSize)
    .slice(0, 80);

  const nativeLibs = Array.from(nativeLibMap.values()).sort((a, b) => b.totalBytes - a.totalBytes);
  const trustedPublisherComparison = compareTrustedPublisherSha256(
    certificates,
    options?.trustedPublisherSha256
  );
  const deviceCompatibility = evaluateApkCompatibility(
    { minSdkVersion: parsedManifest?.minSdkVersion ?? null, nativeLibs },
    options?.deviceSdk,
    options?.deviceAbis
  );

  const analysisNotes = [
    'Static APK inspection parses ZIP structure, binary AndroidManifest.xml (AXML), DEX headers, native ABI libraries, and embedded X.509 certificates without executing the APK.',
    'DEX inspection displays header metadata and method/class counts only; full Java/Smali decompilation is NOT performed.',
    'Full cryptographic verification of APK Signature Scheme v2/v3/v4 requires Android PackageManager or apksigner.',
  ];

  return {
    fileName,
    fileSize: buffer.length,
    sha256,
    bundleType,
    packageName,
    versionName,
    versionCode,
    minSdkVersion: parsedManifest?.minSdkVersion ?? null,
    targetSdkVersion: parsedManifest?.targetSdkVersion ?? null,
    compileSdkVersion: parsedManifest?.compileSdkVersion ?? null,
    debuggable: parsedManifest?.debuggable ?? null,
    allowBackup: parsedManifest?.allowBackup ?? null,
    usesCleartextTraffic: parsedManifest?.usesCleartextTraffic ?? null,
    permissions,
    components,
    dexFiles,
    nativeLibs,
    certificates,
    signatureSchemesDetected: {
      v1JarSignature,
      apkSigningBlockV2V3Present,
      schemes: {
        v1: v1JarSignature ? 'present_unverified' : 'absent',
        v2: apkSigningBlockV2V3Present
          ? schemeIds.hasV2
            ? 'present_unverified'
            : 'unknown'
          : 'absent',
        v3: apkSigningBlockV2V3Present
          ? schemeIds.hasV3
            ? 'present_unverified'
            : 'unknown'
          : 'absent',
        v4: 'unknown',
      },
      certificateParsed: certificates.length > 0,
      cryptographicallyVerified: false,
      signerCount: certificates.length,
      signerTrustState:
        certificates.length > 0 || v1JarSignature || apkSigningBlockV2V3Present
          ? 'parsed_unverified_offline'
          : 'unsigned',
      verificationNote: apkSigningBlockV2V3Present
        ? 'Certificate parsed / APK Signing Block (v2/v3) marker detected. NOT cryptographically verified offline — full verification requires Android PackageManager or apksigner.'
        : v1JarSignature
        ? 'Certificate parsed from JAR v1 META-INF entries. NOT cryptographically verified offline — full verification requires jarsigner/apksigner.'
        : 'No APK signing structure detected in this archive.',
      ...(trustedPublisherComparison ? { trustedPublisherComparison } : {}),
    },
    ...(deviceCompatibility ? { deviceCompatibility } : {}),
    bundleSplits,
    entriesCount: allEntries.filter((e) => !e.dir).length,
    totalUncompressedBytes,
    topEntries,
    manifestXmlPreview:
      parsedManifest?.xmlPreview ||
      (xapkMeta ? JSON.stringify(xapkMeta, null, 2) : 'No AndroidManifest.xml found in archive.'),
    observations,
    analysisNotes,
  };
}

export async function analyzeApkFile(
  fullPath: string,
  options?: {
    trustedPublisherSha256?: string;
    deviceSdk?: number;
    deviceAbis?: string[];
  }
): Promise<ApkAnalysisReport> {
  const stat = await fsp.stat(fullPath);
  if (!stat.isFile()) {
    throw new Error('Selected path is not a file.');
  }
  if (stat.size > MAX_APK_BYTES) {
    throw new Error('APK file exceeds 200 MB analysis safety limit.');
  }
  const buffer = await fsp.readFile(fullPath);
  return analyzeApkBuffer(path.basename(fullPath), buffer, options);
}

export async function compareApkFiles(
  leftFullPath: string,
  rightFullPath: string
): Promise<ApkComparisonReport> {
  const [leftStat, rightStat] = await Promise.all([
    fsp.stat(leftFullPath),
    fsp.stat(rightFullPath),
  ]);
  if (!leftStat.isFile() || !rightStat.isFile()) {
    throw new Error('APK comparison requires two regular files.');
  }
  if (leftStat.size > MAX_APK_BYTES || rightStat.size > MAX_APK_BYTES) {
    throw new Error('APK file exceeds 200 MB analysis safety limit.');
  }
  const [leftBuf, rightBuf] = await Promise.all([
    fsp.readFile(leftFullPath),
    fsp.readFile(rightFullPath),
  ]);
  const [leftReport, rightReport, leftZip, rightZip] = await Promise.all([
    analyzeApkBuffer(path.basename(leftFullPath), leftBuf),
    analyzeApkBuffer(path.basename(rightFullPath), rightBuf),
    JSZip.loadAsync(leftBuf),
    JSZip.loadAsync(rightBuf),
  ]);

  const leftPerms = new Set(leftReport.permissions.map((p) => p.name));
  const rightPerms = new Set(rightReport.permissions.map((p) => p.name));
  const addedPermissions = [...rightPerms].filter((p) => !leftPerms.has(p)).sort();
  const removedPermissions = [...leftPerms].filter((p) => !rightPerms.has(p)).sort();

  const leftAbis = leftReport.nativeLibs.map((n) => n.abi).sort();
  const rightAbis = rightReport.nativeLibs.map((n) => n.abi).sort();
  const addedAbis = rightAbis.filter((a) => !leftAbis.includes(a));
  const removedAbis = leftAbis.filter((a) => !rightAbis.includes(a));

  const leftEntrySet = new Set(Object.keys(leftZip.files).filter((k) => !leftZip.files[k].dir));
  const rightEntrySet = new Set(Object.keys(rightZip.files).filter((k) => !rightZip.files[k].dir));
  const addedEntries = [...rightEntrySet].filter((e) => !leftEntrySet.has(e)).sort();
  const removedEntries = [...leftEntrySet].filter((e) => !rightEntrySet.has(e)).sort();

  const leftMethods = leftReport.dexFiles.reduce((s, d) => s + d.methodIdsCount, 0);
  const rightMethods = rightReport.dexFiles.reduce((s, d) => s + d.methodIdsCount, 0);

  const leftCertFingerprints = leftReport.certificates.map((c) => c.fingerprint256).sort();
  const rightCertFingerprints = rightReport.certificates.map((c) => c.fingerprint256).sort();
  const signingCertChanged =
    leftCertFingerprints.join('|') !== rightCertFingerprints.join('|');

  return {
    left: {
      fileName: leftReport.fileName,
      packageName: leftReport.packageName,
      versionName: leftReport.versionName,
      versionCode: leftReport.versionCode,
      fileSize: leftReport.fileSize,
      sha256: leftReport.sha256,
      dexMethodCount: leftMethods,
      abis: leftAbis,
      permissionCount: leftReport.permissions.length,
      certFingerprints: leftCertFingerprints,
    },
    right: {
      fileName: rightReport.fileName,
      packageName: rightReport.packageName,
      versionName: rightReport.versionName,
      versionCode: rightReport.versionCode,
      fileSize: rightReport.fileSize,
      sha256: rightReport.sha256,
      dexMethodCount: rightMethods,
      abis: rightAbis,
      permissionCount: rightReport.permissions.length,
      certFingerprints: rightCertFingerprints,
    },
    samePackage: Boolean(
      leftReport.packageName &&
        rightReport.packageName &&
        leftReport.packageName === rightReport.packageName
    ),
    signingCertChanged,
    sizeDeltaBytes: rightReport.fileSize - leftReport.fileSize,
    methodCountDelta: rightMethods - leftMethods,
    addedPermissions,
    removedPermissions,
    addedAbis,
    removedAbis,
    addedEntriesCount: addedEntries.length,
    removedEntriesCount: removedEntries.length,
    addedEntriesSample: addedEntries.slice(0, 40),
    removedEntriesSample: removedEntries.slice(0, 40),
  };
}
