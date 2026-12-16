/**
 * Binary Media Container Probing & Verified Lossless PCM WAV Trimmer.
 *
 * Probing covers MP4/MOV (ISO BMFF ftyp/mvhd/stsd codec FourCCs), WebM/MKV (EBML),
 * RIFF PCM WAV, MP3 (ID3v2 + MPEG frame headers), FLAC (STREAMINFO), and OGG (OggS).
 *
 * Strictly enforces honest capability boundaries:
 *  - Lossless PCM WAV trimming is genuinely implemented with atomic staging,
 *    output verification, cancellation, and source preservation.
 *  - General video re-encoding (H.264/HEVC/AV1) and lossy audio transcoding
 *    (MP3/AAC/Opus) are NOT bundled (FFmpeg LGPL/GPL size & licensing boundary)
 *    and are explicitly reported as unsupported rather than simulated.
 */

import fsp from 'node:fs/promises';
import path from 'node:path';

export interface MediaProbeReport {
  container: 'mp4' | 'mov' | 'webm' | 'wav' | 'mp3' | 'flac' | 'ogg' | 'unknown';
  mediaKind: 'video' | 'audio' | 'unknown';
  fileSizeBytes: number;
  durationSec: number | null;
  codecs: string[];
  width?: number | null;
  height?: number | null;
  sampleRateHz?: number | null;
  channels?: number | null;
  bitsPerSample?: number | null;
  bitrateKbps?: number | null;
  isLosslessPcmWav?: boolean;
  warnings: string[];
  transcodingSupport: {
    losslessWavTrimSupported: boolean;
    generalVideoTranscodingSupported: false;
    lossyAudioTranscodingSupported: false;
    limitationNote: string;
  };
}

export interface WavTrimResult {
  outputPath: string;
  inputBytes: number;
  outputBytes: number;
  durationSec: number;
  sampleRateHz: number;
  channels: number;
  bitsPerSample: number;
}

const MAX_PROBE_BYTES = 2 * 1024 * 1024; // Read only header/metadata window (never loads multi-GB files into RAM)
const MAX_WAV_TRIM_BYTES = 256 * 1024 * 1024;

const TRANSCODING_LIMITATION =
  'Container probing and lossless PCM WAV trimming are supported natively. General H.264/HEVC video re-encoding and lossy MP3/AAC/Opus transcoding are unsupported without bundling FFmpeg (LGPL/GPL size and licensing boundary).';

function probeWavBuffer(buf: Buffer, totalSize: number): MediaProbeReport {
  const warnings: string[] = [];
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return unknownReport(totalSize, ['Invalid RIFF/WAVE header.']);
  }

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let bitsPerSample = 0;
  let dataSize = 0;
  let foundFmt = false;
  let foundData = false;

  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const payloadStart = off + 8;
    if (id === 'fmt ' && payloadStart + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(payloadStart);
      channels = buf.readUInt16LE(payloadStart + 2);
      sampleRate = buf.readUInt32LE(payloadStart + 4);
      byteRate = buf.readUInt32LE(payloadStart + 8);
      bitsPerSample = buf.readUInt16LE(payloadStart + 14);
      foundFmt = true;
    } else if (id === 'data') {
      dataSize = size;
      foundData = true;
      break;
    }
    off = payloadStart + size + (size % 2);
  }

  if (!foundFmt) warnings.push('WAV missing fmt chunk.');
  if (!foundData) warnings.push('WAV missing data chunk.');

  const isPcm = foundFmt && audioFormat === 1 && channels > 0 && sampleRate > 0 && bitsPerSample > 0;
  const durationSec = byteRate > 0 && dataSize > 0 ? Number((dataSize / byteRate).toFixed(3)) : null;

  return {
    container: 'wav',
    mediaKind: 'audio',
    fileSizeBytes: totalSize,
    durationSec,
    codecs: isPcm ? [`pcm_s${bitsPerSample}le`] : [`wav_format_0x${audioFormat.toString(16)}`],
    sampleRateHz: sampleRate || null,
    channels: channels || null,
    bitsPerSample: bitsPerSample || null,
    bitrateKbps: byteRate > 0 ? Math.round((byteRate * 8) / 1000) : null,
    isLosslessPcmWav: isPcm && foundData,
    warnings,
    transcodingSupport: {
      losslessWavTrimSupported: Boolean(isPcm && foundData),
      generalVideoTranscodingSupported: false,
      lossyAudioTranscodingSupported: false,
      limitationNote: TRANSCODING_LIMITATION,
    },
  };
}

function probeMp4Buffer(buf: Buffer, totalSize: number): MediaProbeReport {
  const codecs = new Set<string>();
  const warnings: string[] = [];
  let durationSec: number | null = null;
  let container: 'mp4' | 'mov' = 'mp4';

  const brand = buf.length >= 12 ? buf.toString('ascii', 8, 12) : '';
  if (brand === 'qt  ') container = 'mov';

  const scanBoxes = (start: number, end: number, depth: number) => {
    if (depth > 6) return;
    let off = start;
    while (off + 8 <= end) {
      let size = buf.readUInt32BE(off);
      const type = buf.toString('ascii', off + 4, off + 8);
      let headerSize = 8;
      if (size === 1 && off + 16 <= end) {
        size = Number(buf.readBigUInt64BE(off + 8));
        headerSize = 16;
      } else if (size === 0) {
        size = end - off;
      }
      if (!Number.isFinite(size) || size < headerSize || off + size > end) {
        break;
      }
      const payload = off + headerSize;
      const boxEnd = off + size;

      if (type === 'mvhd' && payload + 20 <= boxEnd) {
        const version = buf[payload];
        if (version === 0 && payload + 20 <= boxEnd) {
          const timescale = buf.readUInt32BE(payload + 12);
          const dur = buf.readUInt32BE(payload + 16);
          if (timescale > 0) durationSec = Number((dur / timescale).toFixed(3));
        } else if (version === 1 && payload + 32 <= boxEnd) {
          const timescale = buf.readUInt32BE(payload + 20);
          const dur = Number(buf.readBigUInt64BE(payload + 24));
          if (timescale > 0 && Number.isFinite(dur)) durationSec = Number((dur / timescale).toFixed(3));
        }
      } else if (type === 'stsd' && payload + 16 <= boxEnd) {
        const entryCount = Math.min(buf.readUInt32BE(payload + 4), 8);
        let entryOff = payload + 8;
        for (let i = 0; i < entryCount && entryOff + 8 <= boxEnd; i++) {
          const eSize = buf.readUInt32BE(entryOff);
          const fourCc = buf.toString('ascii', entryOff + 4, entryOff + 8);
          if (/^[a-zA-Z0-9._ -]{4}$/.test(fourCc)) {
            codecs.add(fourCc.trim());
          }
          if (eSize < 8) break;
          entryOff += eSize;
        }
      } else if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(type)) {
        scanBoxes(payload, boxEnd, depth + 1);
      }

      off = boxEnd;
    }
  };

  scanBoxes(0, buf.length, 0);
  if (durationSec === null) {
    warnings.push('moov/mvhd duration atom was not within the leading metadata window (fast-start moov may be at EOF).');
  }

  return {
    container,
    mediaKind: 'video',
    fileSizeBytes: totalSize,
    durationSec,
    codecs: [...codecs],
    warnings,
    transcodingSupport: {
      losslessWavTrimSupported: false,
      generalVideoTranscodingSupported: false,
      lossyAudioTranscodingSupported: false,
      limitationNote: TRANSCODING_LIMITATION,
    },
  };
}

function probeMp3Buffer(buf: Buffer, totalSize: number): MediaProbeReport {
  let off = 0;
  if (buf.length >= 10 && buf.toString('ascii', 0, 3) === 'ID3') {
    // Synchsafe 28-bit ID3v2 tag size
    const id3Size =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    off = Math.min(buf.length, 10 + id3Size);
  }
  const bitratesMpeg1L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const sampleRatesMpeg1 = [44100, 48000, 32000, 0];

  let bitrateKbps: number | null = null;
  let sampleRateHz: number | null = null;
  let channels: number | null = null;

  for (let i = off; i + 4 <= Math.min(buf.length, off + 4096); i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
      const b1 = buf[i + 1];
      const b2 = buf[i + 2];
      const b3 = buf[i + 3];
      const versionBits = (b1 >>> 3) & 0x03;
      const layerBits = (b1 >>> 1) & 0x03;
      const brIdx = (b2 >>> 4) & 0x0f;
      const srIdx = (b2 >>> 2) & 0x03;
      const chMode = (b3 >>> 6) & 0x03;
      if (versionBits === 3 && layerBits === 1 && brIdx > 0 && brIdx < 15 && srIdx < 3) {
        bitrateKbps = bitratesMpeg1L3[brIdx];
        sampleRateHz = sampleRatesMpeg1[srIdx];
        channels = chMode === 3 ? 1 : 2;
        break;
      }
    }
  }

  const durationSec =
    bitrateKbps && bitrateKbps > 0 ? Number((((totalSize - off) * 8) / (bitrateKbps * 1000)).toFixed(2)) : null;

  return {
    container: 'mp3',
    mediaKind: 'audio',
    fileSizeBytes: totalSize,
    durationSec,
    codecs: ['mp3'],
    sampleRateHz,
    channels,
    bitrateKbps,
    warnings: [],
    transcodingSupport: {
      losslessWavTrimSupported: false,
      generalVideoTranscodingSupported: false,
      lossyAudioTranscodingSupported: false,
      limitationNote: TRANSCODING_LIMITATION,
    },
  };
}

function probeFlacBuffer(buf: Buffer, totalSize: number): MediaProbeReport {
  let sampleRateHz: number | null = null;
  let channels: number | null = null;
  let bitsPerSample: number | null = null;
  let durationSec: number | null = null;

  if (buf.length >= 42 && (buf[4] & 0x7f) === 0) {
    // STREAMINFO starts at byte 8 (34 bytes)
    const srChBps = (buf[18] << 16) | (buf[19] << 8) | buf[20];
    sampleRateHz = srChBps >>> 4;
    channels = ((buf[20] >>> 1) & 0x07) + 1;
    bitsPerSample = (((buf[20] & 0x01) << 4) | (buf[21] >>> 4)) + 1;
    const totalSamplesHi = buf[21] & 0x0f;
    const totalSamplesLo = buf.readUInt32BE(22);
    const totalSamples = totalSamplesHi * 0x100000000 + totalSamplesLo;
    if (sampleRateHz > 0 && totalSamples > 0) {
      durationSec = Number((totalSamples / sampleRateHz).toFixed(3));
    }
  }

  return {
    container: 'flac',
    mediaKind: 'audio',
    fileSizeBytes: totalSize,
    durationSec,
    codecs: ['flac'],
    sampleRateHz,
    channels,
    bitsPerSample,
    warnings: [],
    transcodingSupport: {
      losslessWavTrimSupported: false,
      generalVideoTranscodingSupported: false,
      lossyAudioTranscodingSupported: false,
      limitationNote: TRANSCODING_LIMITATION,
    },
  };
}

function unknownReport(totalSize: number, warnings: string[]): MediaProbeReport {
  return {
    container: 'unknown',
    mediaKind: 'unknown',
    fileSizeBytes: totalSize,
    durationSec: null,
    codecs: [],
    warnings,
    transcodingSupport: {
      losslessWavTrimSupported: false,
      generalVideoTranscodingSupported: false,
      lossyAudioTranscodingSupported: false,
      limitationNote: TRANSCODING_LIMITATION,
    },
  };
}

export function probeMediaBuffer(buf: Buffer, totalSize = buf.length): MediaProbeReport {
  if (!buf || buf.length < 12) {
    return unknownReport(totalSize, ['File is too small to contain a valid media container header.']);
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') {
    return probeWavBuffer(buf, totalSize);
  }
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    return probeMp4Buffer(buf, totalSize);
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return {
      container: 'webm',
      mediaKind: 'video',
      fileSizeBytes: totalSize,
      durationSec: null,
      codecs: ['ebml'],
      warnings: [],
      transcodingSupport: {
        losslessWavTrimSupported: false,
        generalVideoTranscodingSupported: false,
        lossyAudioTranscodingSupported: false,
        limitationNote: TRANSCODING_LIMITATION,
      },
    };
  }
  if (buf.toString('ascii', 0, 4) === 'fLaC') {
    return probeFlacBuffer(buf, totalSize);
  }
  if (buf.toString('ascii', 0, 4) === 'OggS') {
    return {
      container: 'ogg',
      mediaKind: 'audio',
      fileSizeBytes: totalSize,
      durationSec: null,
      codecs: ['ogg'],
      warnings: [],
      transcodingSupport: {
        losslessWavTrimSupported: false,
        generalVideoTranscodingSupported: false,
        lossyAudioTranscodingSupported: false,
        limitationNote: TRANSCODING_LIMITATION,
      },
    };
  }
  if (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) {
    return probeMp3Buffer(buf, totalSize);
  }
  return unknownReport(totalSize, ['Unrecognized or unsupported media container signature.']);
}

export async function probeMediaFile(filePath: string): Promise<MediaProbeReport> {
  const stat = await fsp.stat(filePath);
  if (!stat.isFile()) {
    throw new Error('Media path must reference a regular file.');
  }
  const readLen = Math.min(stat.size, MAX_PROBE_BYTES);
  const fh = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(readLen);
    await fh.read(buf, 0, readLen, 0);
    return probeMediaBuffer(buf, stat.size);
  } finally {
    await fh.close();
  }
}

/**
 * Losslessly trims a PCM WAV file to [startSec, endSec], staging to a temp file,
 * validating the resulting WAV header & byte length, and preserving the original source.
 */
export async function trimPcmWavFileSafe(
  inputPath: string,
  outputPath: string,
  startSec: number,
  endSec: number,
  signal?: AbortSignal
): Promise<WavTrimResult> {
  if (signal?.aborted) throw new Error('WAV trim cancelled by user.');
  if (path.resolve(inputPath) === path.resolve(outputPath)) {
    throw new Error('Output path must differ from source WAV path to preserve the original file.');
  }
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec) {
    throw new Error('Invalid trim range: endSec must be greater than startSec >= 0.');
  }

  const stat = await fsp.stat(inputPath);
  if (!stat.isFile()) throw new Error('Input WAV must be a regular file.');
  if (stat.size > MAX_WAV_TRIM_BYTES) {
    throw new Error('Input WAV exceeds 256 MB safety cap.');
  }

  const src = await fsp.readFile(inputPath);
  const probe = probeWavBuffer(src, src.length);
  if (!probe.isLosslessPcmWav || !probe.sampleRateHz || !probe.channels || !probe.bitsPerSample) {
    throw new Error('Only uncompressed PCM WAV audio can be trimmed losslessly.');
  }

  // Locate data chunk offset and length
  let dataStart = -1;
  let dataLen = 0;
  let off = 12;
  while (off + 8 <= src.length) {
    const id = src.toString('ascii', off, off + 4);
    const sz = src.readUInt32LE(off + 4);
    if (id === 'data') {
      dataStart = off + 8;
      dataLen = Math.min(sz, src.length - dataStart);
      break;
    }
    off = off + 8 + sz + (sz % 2);
  }
  if (dataStart < 0 || dataLen <= 0) {
    throw new Error('WAV data chunk is missing or empty.');
  }

  const blockAlign = probe.channels * (probe.bitsPerSample / 8);
  const byteRate = probe.sampleRateHz * blockAlign;
  const startFrame = Math.floor(startSec * probe.sampleRateHz);
  const endFrame = Math.min(Math.floor(dataLen / blockAlign), Math.ceil(endSec * probe.sampleRateHz));
  if (endFrame <= startFrame) {
    throw new Error('Trim range falls outside the WAV audio duration.');
  }

  if (signal?.aborted) throw new Error('WAV trim cancelled by user.');

  const sliceStart = dataStart + startFrame * blockAlign;
  const sliceLen = (endFrame - startFrame) * blockAlign;
  const pcmSlice = src.subarray(sliceStart, sliceStart + sliceLen);

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + sliceLen, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(probe.channels, 22);
  header.writeUInt32LE(probe.sampleRateHz, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(probe.bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(sliceLen, 40);

  const tempPath = `${outputPath}.tmp-${Date.now()}`;
  try {
    await fsp.writeFile(tempPath, Buffer.concat([header, pcmSlice]));
    if (signal?.aborted) {
      await fsp.rm(tempPath, { force: true }).catch(() => {});
      throw new Error('WAV trim cancelled by user.');
    }
    const verify = await probeMediaFile(tempPath);
    if (!verify.isLosslessPcmWav || verify.fileSizeBytes !== 44 + sliceLen) {
      throw new Error('Trimmed WAV output failed post-write verification.');
    }
    await fsp.rename(tempPath, outputPath);
    return {
      outputPath,
      inputBytes: src.length,
      outputBytes: 44 + sliceLen,
      durationSec: Number(((endFrame - startFrame) / probe.sampleRateHz).toFixed(3)),
      sampleRateHz: probe.sampleRateHz,
      channels: probe.channels,
      bitsPerSample: probe.bitsPerSample,
    };
  } catch (err) {
    await fsp.rm(tempPath, { force: true }).catch(() => {});
    throw err;
  }
}

export function rejectUnsupportedTranscoding(targetFormat: string): never {
  throw new Error(
    `General media transcoding to "${targetFormat}" is unsupported in this runtime (${TRANSCODING_LIMITATION})`
  );
}
