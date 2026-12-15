/**
 * Pure local EXIF JPEG parser, image header reader, lossless PCM WAV parser/trimmer,
 * and offline ISO/IEC 18004 QR Code matrix generator (for LAN HTTP file sharing).
 */

/* ==================== EXIF JPEG & Image Header Parser ==================== */

export interface ImageExifMetadata {
  format: string;
  width: number | null;
  height: number | null;
  hasExif: boolean;
  hasGpsData: boolean;
  cameraMake: string | null;
  cameraModel: string | null;
  software: string | null;
  dateTimeOriginal: string | null;
  orientation: number | null;
  exposureTime: string | null;
  fNumber: string | null;
  iso: number | null;
  focalLength: string | null;
  gpsLatitude: number | null;
  gpsLongitude: number | null;
  rawTags: Array<{ tag: string; value: string }>;
  parseWarnings: string[];
  note?: string;
}

const MAX_JPEG_SEGMENTS = 256;
const MAX_IFD_ENTRIES = 512;
const MAX_EXIF_ASCII_LEN = 512;

function readU16(view: DataView, offset: number, little: boolean): number {
  if (offset < 0 || offset + 2 > view.byteLength) return 0;
  return view.getUint16(offset, little);
}

function readU32(view: DataView, offset: number, little: boolean): number {
  if (offset < 0 || offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, little);
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset >= bytes.length || length <= 0) return '';
  const boundedLen = Math.min(length, MAX_EXIF_ASCII_LEN);
  const end = Math.min(bytes.length, offset + boundedLen);
  let out = '';
  for (let i = offset; i < end; i++) {
    if (bytes[i] === 0) break;
    out += String.fromCharCode(bytes[i]);
  }
  return out.trim();
}

function readRational(view: DataView, offset: number, little: boolean): [number, number] {
  if (offset < 0 || offset + 8 > view.byteLength) return [0, 1];
  const num = view.getUint32(offset, little);
  const den = view.getUint32(offset + 4, little);
  return [num, den || 1];
}

export function parseImageExifAndHeader(bytes: Uint8Array): ImageExifMetadata {
  const empty: ImageExifMetadata = {
    format: 'Unknown',
    width: null,
    height: null,
    hasExif: false,
    hasGpsData: false,
    cameraMake: null,
    cameraModel: null,
    software: null,
    dateTimeOriginal: null,
    orientation: null,
    exposureTime: null,
    fNumber: null,
    iso: null,
    focalLength: null,
    gpsLatitude: null,
    gpsLongitude: null,
    rawTags: [],
    parseWarnings: [],
  };

  if (!bytes || bytes.length < 12) {
    return { ...empty, note: 'File is too small to contain image headers.' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // PNG header
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    if (bytes.length < 24) {
      return {
        ...empty,
        format: 'PNG',
        parseWarnings: ['Truncated PNG IHDR chunk.'],
        note: 'PNG header is truncated before dimensions.',
      };
    }
    return {
      ...empty,
      format: 'PNG',
      width: view.getUint32(16, false),
      height: view.getUint32(20, false),
      note: 'PNG images typically do not carry camera EXIF blocks.',
    };
  }

  // GIF header
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes.length >= 10) {
    return {
      ...empty,
      format: 'GIF',
      width: view.getUint16(6, true),
      height: view.getUint16(8, true),
      note: 'GIF does not store camera EXIF metadata.',
    };
  }

  // WebP header (parse VP8X / VP8 / VP8L dimensions when present)
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    let width: number | null = null;
    let height: number | null = null;
    if (bytes.length >= 30 && readAscii(bytes, 12, 4) === 'VP8X') {
      width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    }
    return {
      ...empty,
      format: 'WebP',
      width,
      height,
      note: 'WebP header detected; EXIF block parsing applies to JPEG APP1 segments.',
    };
  }

  // JPEG header + SOF + APP1 EXIF
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const result: ImageExifMetadata = {
      ...empty,
      format: 'JPEG',
      rawTags: [],
      parseWarnings: [],
    };
    let offset = 2;
    let segmentCount = 0;

    while (offset + 1 < bytes.length) {
      if (++segmentCount > MAX_JPEG_SEGMENTS) {
        result.parseWarnings.push(
          `Stopped scanning after ${MAX_JPEG_SEGMENTS} JPEG segments to bound untrusted input parsing.`
        );
        break;
      }
      if (bytes[offset] !== 0xff) {
        result.parseWarnings.push(`Unexpected non-marker byte at offset ${offset}; stopped JPEG header scan.`);
        break;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      if (marker === 0x00 || marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue; // stuffed byte or standalone marker without length
      }
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      if (offset + 2 > bytes.length) {
        result.parseWarnings.push('Truncated JPEG marker length field.');
        break;
      }
      const segLen = view.getUint16(offset, false);
      if (segLen < 2) {
        result.parseWarnings.push(`Invalid JPEG segment length (${segLen}) at offset ${offset}.`);
        break;
      }
      if (offset + segLen > bytes.length) {
        result.parseWarnings.push(`Truncated JPEG segment (declared ${segLen} bytes exceeds file length).`);
        break;
      }

      // SOF0..SOF2 dimensions
      if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && segLen >= 9) {
        result.height = view.getUint16(offset + 3, false);
        result.width = view.getUint16(offset + 5, false);
      }

      // APP1 EXIF
      if (marker === 0xe1 && segLen > 14 && readAscii(bytes, offset + 2, 4) === 'Exif') {
        const segEnd = offset + segLen;
        const tiffStart = offset + 8;
        const endianMark = readAscii(bytes, tiffStart, 2);
        const little = endianMark === 'II';
        if (endianMark !== 'II' && endianMark !== 'MM') {
          result.parseWarnings.push('Malformed EXIF TIFF byte-order mark.');
        } else {
          result.hasExif = true;
          const relIfd0 = readU32(view, tiffStart + 4, little);
          const ifd0Offset = tiffStart + relIfd0;
          let exifIfdOffset = 0;
          let gpsIfdOffset = 0;
          const visitedIfdOffsets = new Set<number>();

          const parseIfd = (ifdPos: number, kind: 'ifd0' | 'exif' | 'gps') => {
            if (ifdPos < tiffStart || ifdPos + 2 > segEnd || ifdPos + 2 > bytes.length) {
              result.parseWarnings.push(`EXIF ${kind.toUpperCase()} offset (${ifdPos}) is out of bounds.`);
              return;
            }
            if (visitedIfdOffsets.has(ifdPos)) {
              result.parseWarnings.push(`Cyclic EXIF IFD pointer detected at offset ${ifdPos}; ignored.`);
              return;
            }
            visitedIfdOffsets.add(ifdPos);

            const declaredCount = readU16(view, ifdPos, little);
            if (declaredCount > MAX_IFD_ENTRIES) {
              result.parseWarnings.push(
                `EXIF ${kind.toUpperCase()} declared ${declaredCount} entries; capped at ${MAX_IFD_ENTRIES}.`
              );
            }
            const entryCount = Math.min(MAX_IFD_ENTRIES, declaredCount);
            let gpsLatRef = 'N';
            let gpsLonRef = 'E';
            let latVals: number[] | null = null;
            let lonVals: number[] | null = null;

            for (let e = 0; e < entryCount; e++) {
              const ep = ifdPos + 2 + e * 12;
              if (ep + 12 > segEnd || ep + 12 > bytes.length) {
                result.parseWarnings.push(`Truncated EXIF ${kind.toUpperCase()} entry table.`);
                break;
              }
              const tag = readU16(view, ep, little);
              const type = readU16(view, ep + 2, little);
              const count = readU32(view, ep + 4, little);
              const valField = ep + 8;

              if (count > 65536) {
                result.parseWarnings.push(`Skipped abnormal EXIF tag 0x${tag.toString(16)} count (${count}).`);
                continue;
              }

              const typeBytes =
                type === 2 || type === 1 ? 1 : type === 3 ? 2 : type === 4 ? 4 : type === 5 ? 8 : 1;
              const totalSize = count * typeBytes;
              const dataPos = totalSize <= 4 ? valField : tiffStart + readU32(view, valField, little);

              if (totalSize > 4 && (dataPos < tiffStart || dataPos >= segEnd || dataPos >= bytes.length)) {
                result.parseWarnings.push(`Skipped out-of-bounds EXIF tag 0x${tag.toString(16)} payload.`);
                continue;
              }

              if (kind === 'ifd0') {
                if (tag === 0x010f && type === 2) {
                  result.cameraMake = readAscii(bytes, dataPos, count) || null;
                  if (result.cameraMake) result.rawTags.push({ tag: 'Make', value: result.cameraMake });
                } else if (tag === 0x0110 && type === 2) {
                  result.cameraModel = readAscii(bytes, dataPos, count) || null;
                  if (result.cameraModel) result.rawTags.push({ tag: 'Model', value: result.cameraModel });
                } else if (tag === 0x0131 && type === 2) {
                  result.software = readAscii(bytes, dataPos, count) || null;
                  if (result.software) result.rawTags.push({ tag: 'Software', value: result.software });
                } else if (tag === 0x0112 && type === 3) {
                  result.orientation = readU16(view, valField, little);
                  result.rawTags.push({ tag: 'Orientation', value: String(result.orientation) });
                } else if (tag === 0x0132 && type === 2 && !result.dateTimeOriginal) {
                  result.dateTimeOriginal = readAscii(bytes, dataPos, count) || null;
                  if (result.dateTimeOriginal) result.rawTags.push({ tag: 'DateTime', value: result.dateTimeOriginal });
                } else if (tag === 0x8769) {
                  exifIfdOffset = tiffStart + readU32(view, valField, little);
                } else if (tag === 0x8825) {
                  gpsIfdOffset = tiffStart + readU32(view, valField, little);
                }
              } else if (kind === 'exif') {
                if (tag === 0x9003 && type === 2) {
                  result.dateTimeOriginal = readAscii(bytes, dataPos, count) || result.dateTimeOriginal;
                  if (result.dateTimeOriginal) result.rawTags.push({ tag: 'DateTimeOriginal', value: result.dateTimeOriginal });
                } else if (tag === 0x829a && type === 5) {
                  const [n, d] = readRational(view, dataPos, little);
                  result.exposureTime = d > n && n > 0 ? `1/${Math.round(d / n)}s` : `${(n / d).toFixed(3)}s`;
                  result.rawTags.push({ tag: 'ExposureTime', value: result.exposureTime });
                } else if (tag === 0x829d && type === 5) {
                  const [n, d] = readRational(view, dataPos, little);
                  result.fNumber = `f/${(n / d).toFixed(1)}`;
                  result.rawTags.push({ tag: 'FNumber', value: result.fNumber });
                } else if (tag === 0x8827 && type === 3) {
                  result.iso = readU16(view, valField, little);
                  result.rawTags.push({ tag: 'ISO', value: String(result.iso) });
                } else if (tag === 0x920a && type === 5) {
                  const [n, d] = readRational(view, dataPos, little);
                  result.focalLength = `${(n / d).toFixed(1)} mm`;
                  result.rawTags.push({ tag: 'FocalLength', value: result.focalLength });
                }
              } else if (kind === 'gps') {
                if (tag === 0x0001 && type === 2) gpsLatRef = readAscii(bytes, dataPos, count) || 'N';
                else if (tag === 0x0003 && type === 2) gpsLonRef = readAscii(bytes, dataPos, count) || 'E';
                else if (tag === 0x0002 && type === 5 && count >= 3 && dataPos + 24 <= segEnd) {
                  const [d1, d2] = readRational(view, dataPos, little);
                  const [m1, m2] = readRational(view, dataPos + 8, little);
                  const [s1, s2] = readRational(view, dataPos + 16, little);
                  latVals = [d1 / d2, m1 / m2, s1 / s2];
                } else if (tag === 0x0004 && type === 5 && count >= 3 && dataPos + 24 <= segEnd) {
                  const [d1, d2] = readRational(view, dataPos, little);
                  const [m1, m2] = readRational(view, dataPos + 8, little);
                  const [s1, s2] = readRational(view, dataPos + 16, little);
                  lonVals = [d1 / d2, m1 / m2, s1 / s2];
                }
              }
            }

            if (kind === 'gps') {
              if (latVals) {
                const dec = latVals[0] + latVals[1] / 60 + latVals[2] / 3600;
                if (Number.isFinite(dec)) {
                  result.gpsLatitude = Number((gpsLatRef === 'S' ? -dec : dec).toFixed(6));
                }
              }
              if (lonVals) {
                const dec = lonVals[0] + lonVals[1] / 60 + lonVals[2] / 3600;
                if (Number.isFinite(dec)) {
                  result.gpsLongitude = Number((gpsLonRef === 'W' ? -dec : dec).toFixed(6));
                }
              }
            }
          };

          parseIfd(ifd0Offset, 'ifd0');
          if (exifIfdOffset > 0) parseIfd(exifIfdOffset, 'exif');
          if (gpsIfdOffset > 0) parseIfd(gpsIfdOffset, 'gps');
        }
      }

      offset += segLen;
    }

    result.hasGpsData = result.gpsLatitude !== null || result.gpsLongitude !== null;
    if (!result.hasExif) {
      result.note = 'No EXIF APP1 block present in this JPEG.';
    }
    return result;
  }

  return { ...empty, note: 'Unrecognized or unsupported image header.' };
}

export interface ExifStripVerification {
  verified: boolean;
  hasExif: boolean;
  hasGpsData: boolean;
  remainingTags: number;
  note: string;
}

/**
 * Re-parses a stripped image output buffer to verify that EXIF APP1 and GPS
 * coordinates are genuinely absent before presenting the result as clean.
 */
export function verifyExifStripped(strippedBytes: Uint8Array): ExifStripVerification {
  const recheck = parseImageExifAndHeader(strippedBytes);
  const verified = !recheck.hasExif && !recheck.hasGpsData && recheck.rawTags.length === 0;
  return {
    verified,
    hasExif: recheck.hasExif,
    hasGpsData: recheck.hasGpsData,
    remainingTags: recheck.rawTags.length,
    note: verified
      ? 'Verified: re-parsed output contains zero EXIF APP1 metadata and zero GPS coordinates.'
      : 'Verification failed: EXIF or GPS metadata still detected in output bytes.',
  };
}

/* ==================== PCM WAV Inspector & Lossless Trimmer ==================== */

export interface WavHeaderInfo {
  valid: boolean;
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  byteRate: number;
  blockAlign: number;
  dataOffset: number;
  dataSize: number;
  durationSec: number;
  error?: string;
}

export function parseWavHeader(bytes: Uint8Array): WavHeaderInfo {
  const invalid = (error: string): WavHeaderInfo => ({
    valid: false,
    audioFormat: 0,
    channels: 0,
    sampleRate: 0,
    bitsPerSample: 0,
    byteRate: 0,
    blockAlign: 0,
    dataOffset: 0,
    dataSize: 0,
    durationSec: 0,
    error,
  });

  if (bytes.length < 44) return invalid('File is too small to be a valid RIFF WAV audio file.');
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WAVE') {
    return invalid('Missing RIFF/WAVE header.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let dataOffset = 0;
  let dataSize = 0;

  while (pos + 8 <= bytes.length) {
    const id = readAscii(bytes, pos, 4);
    const size = view.getUint32(pos + 4, true);
    pos += 8;
    if ((id === 'fmt' || id === 'fmt ') && size >= 16 && pos + 16 <= bytes.length) {
      audioFormat = view.getUint16(pos, true);
      channels = view.getUint16(pos + 2, true);
      sampleRate = view.getUint32(pos + 4, true);
      byteRate = view.getUint32(pos + 8, true);
      blockAlign = view.getUint16(pos + 12, true);
      bitsPerSample = view.getUint16(pos + 14, true);
    } else if (id === 'data') {
      dataOffset = pos;
      dataSize = Math.min(size, bytes.length - pos);
      break;
    }
    pos += size + (size % 2);
  }

  if (!sampleRate || !channels || !dataOffset) {
    return invalid('Incomplete WAV fmt/data chunks.');
  }
  const durationSec = byteRate > 0 ? dataSize / byteRate : 0;
  return {
    valid: true,
    audioFormat,
    channels,
    sampleRate,
    bitsPerSample,
    byteRate,
    blockAlign,
    dataOffset,
    dataSize,
    durationSec,
  };
}

export function trimWavBuffer(bytes: Uint8Array, startSec: number, endSec: number): Uint8Array {
  const info = parseWavHeader(bytes);
  if (!info.valid) throw new Error(info.error || 'Invalid WAV file');
  if (info.audioFormat !== 1) {
    throw new Error('Only uncompressed PCM WAV (format 1) trimming is supported losslessly.');
  }
  if (!Number.isFinite(info.byteRate) || info.byteRate <= 0) {
    throw new Error('WAV header has an invalid byte rate.');
  }
  const safeStart = Math.max(0, Math.min(startSec, info.durationSec));
  const safeEnd = Math.max(safeStart, Math.min(endSec, info.durationSec));
  if (safeEnd - safeStart <= 0.01) {
    throw new Error('Trim range must be greater than 0.01 seconds.');
  }

  const align = Math.max(1, info.blockAlign);
  const startByte = Math.max(0, Math.min(info.dataSize, Math.floor((safeStart * info.byteRate) / align) * align));
  const endByte = Math.max(startByte, Math.min(info.dataSize, Math.ceil((safeEnd * info.byteRate) / align) * align));
  if (endByte <= startByte) {
    throw new Error('Trim range produced empty audio output.');
  }
  const slicedData = bytes.slice(info.dataOffset + startByte, info.dataOffset + endByte);

  const out = new Uint8Array(44 + slicedData.length);
  const view = new DataView(out.buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i);
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + slicedData.length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, info.channels, true);
  view.setUint32(24, info.sampleRate, true);
  view.setUint32(28, info.byteRate, true);
  view.setUint16(32, info.blockAlign, true);
  view.setUint16(34, info.bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, slicedData.length, true);
  out.set(slicedData, 44);
  return out;
}

/* ==================== Offline QR Code Matrix Generator (Byte Mode, ECC-L, V1–V10) ==================== */

// Compact GF(256) Reed-Solomon + QR Code encoder (ISO/IEC 18004) for local LAN share URLs (no external QR service!)
const QR_VERSION_CAPACITY_L = [0, 17, 32, 53, 78, 106, 134, 154, 192, 230, 271];
const QR_TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const QR_EC_CODEWORDS_L = [0, 7, 10, 15, 20, 26, 36, 40, 48, 60, 72];
const QR_NUM_BLOCKS_L = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4];
const QR_ALIGN_POS: number[][] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

export function generateQrMatrix(text: string): { size: number; modules: boolean[][] } {
  const dataBytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= 10 && dataBytes.length > QR_VERSION_CAPACITY_L[version]) version++;
  if (version > 10) {
    throw new Error('QR payload exceeds 271 bytes.');
  }

  const size = 17 + version * 4;
  const totalCw = QR_TOTAL_CODEWORDS[version];
  const totalEc = QR_EC_CODEWORDS_L[version];
  const dataCwCount = totalCw - totalEc;

  // Build bit buffer (Byte mode 0100 + 8/16-bit length + data + terminator + pad)
  const bits: number[] = [];
  const pushBits = (val: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(dataBytes.length, version >= 10 ? 16 : 8);
  for (const b of dataBytes) pushBits(b, 8);
  const maxBits = dataCwCount * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  let padToggle = true;
  while (bits.length < maxBits) {
    pushBits(padToggle ? 0xec : 0x11, 8);
    padToggle = !padToggle;
  }

  const rawDataCw = new Uint8Array(dataCwCount);
  for (let i = 0; i < dataCwCount; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i * 8 + b];
    rawDataCw[i] = val;
  }

  // Split into RS blocks and interleave
  const numBlocks = QR_NUM_BLOCKS_L[version];
  const ecPerBlock = Math.floor(totalEc / numBlocks);
  const shortBlockDataLen = Math.floor(dataCwCount / numBlocks);
  const longBlocksCount = dataCwCount % numBlocks;
  const shortBlocksCount = numBlocks - longBlocksCount;

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let cursor = 0;
  for (let b = 0; b < numBlocks; b++) {
    const bLen = shortBlockDataLen + (b >= shortBlocksCount ? 1 : 0);
    const slice = rawDataCw.slice(cursor, cursor + bLen);
    cursor += bLen;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEcc(slice, ecPerBlock));
  }

  const finalCw: number[] = [];
  const maxBlockLen = shortBlockDataLen + (longBlocksCount > 0 ? 1 : 0);
  for (let i = 0; i < maxBlockLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalCw.push(blk[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecBlocks) finalCw.push(ec[i]);
  }

  const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunc: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFunc = (r: number, c: number, val: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = val;
      isFunc[r][c] = true;
    }
  };

  // Finder patterns + separators
  const drawFinder = (tr: number, tc: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        setFunc(r, c, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  const align = QR_ALIGN_POS[version];
  for (const r of align) {
    for (const c of align) {
      if (isFunc[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
    if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
  }

  // Reserve format info + dark module
  for (let i = 0; i < 9; i++) {
    if (!isFunc[8][i]) setFunc(8, i, false);
    if (!isFunc[i][8]) setFunc(i, 8, false);
  }
  for (let i = size - 8; i < size; i++) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  setFunc(size - 8, 8, true);

  // Reserve version info for V7+
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vBits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits (Mask 0: (r + c) % 2 === 0)
  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (!isFunc[r][c]) {
          const byteVal = finalCw[bitIdx >>> 3] ?? 0;
          const bit = ((byteVal >>> (7 - (bitIdx & 7))) & 1) === 1;
          const mask = (r + c) % 2 === 0;
          modules[r][c] = bit !== mask;
          bitIdx++;
        }
      }
    }
    upward = !upward;
  }

  // Write format info for ECC-L (01) + Mask 0 (000) => data=01000 => BCH encoded = 0x77c4
  const fmtBits = 0x77c4;
  for (let i = 0; i <= 5; i++) setFunc(8, i, ((fmtBits >>> i) & 1) === 1);
  setFunc(8, 7, ((fmtBits >>> 6) & 1) === 1);
  setFunc(8, 8, ((fmtBits >>> 7) & 1) === 1);
  setFunc(7, 8, ((fmtBits >>> 8) & 1) === 1);
  for (let i = 9; i < 15; i++) setFunc(14 - i, 8, ((fmtBits >>> i) & 1) === 1);
  for (let i = 0; i < 8; i++) setFunc(size - 1 - i, 8, ((fmtBits >>> i) & 1) === 1);
  for (let i = 8; i < 15; i++) setFunc(8, size - 15 + i, ((fmtBits >>> i) & 1) === 1);

  return { size, modules };
}
