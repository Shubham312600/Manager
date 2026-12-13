import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ExternalLink,
  Info,
  Loader2,
  Music,
  Save,
  Scissors,
  Sliders,
} from 'lucide-react';
import {
  loadFileAsBlobUrl,
  loadFileAsUint8Array,
  openItemWithExternalApp,
  resolveFileMediaSource,
  uint8ArrayToBase64,
} from '../lib/fileMediaLoader';
import { encodePcmToWav } from '../lib/universalFormatParsers';
import type { StorageItem } from '../types/fileManager';
import { FileIcon } from './FileIcon';
import { UniversalSmartSaveModal } from './UniversalSmartSaveModal';
export { ImageStudioEditor } from './ImageStudioEditor';

interface MediaStudioProps {
  item: StorageItem;
  onSaved?: () => void;
  onGoToFile?: (savedPath: string) => void;
  onOpenTrash?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface MidiSummary {
  valid: boolean;
  format: number;
  trackCount: number;
  divisionPpqn: number;
  tempoBpm: number | null;
  noteOnCount: number;
  trackNames: string[];
}

export function parseMidiSummary(bytes: Uint8Array): MidiSummary {
  if (bytes.byteLength < 14) {
    return {
      valid: false,
      format: 0,
      trackCount: 0,
      divisionPpqn: 0,
      tempoBpm: null,
      noteOnCount: 0,
      trackNames: [],
    };
  }
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'MThd') {
    return {
      valid: false,
      format: 0,
      trackCount: 0,
      divisionPpqn: 0,
      tempoBpm: null,
      noteOnCount: 0,
      trackNames: [],
    };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = view.getUint32(4);
  const format = view.getUint16(8);
  const trackCount = view.getUint16(10);
  const divisionPpqn = view.getUint16(12);

  let pos = 8 + headerLen;
  let tempoBpm: number | null = null;
  let noteOnCount = 0;
  const trackNames: string[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: false });

  while (pos + 8 <= bytes.byteLength) {
    const chunkId = String.fromCharCode(
      bytes[pos],
      bytes[pos + 1],
      bytes[pos + 2],
      bytes[pos + 3]
    );
    const chunkLen = view.getUint32(pos + 4);
    const chunkStart = pos + 8;
    const chunkEnd = Math.min(bytes.byteLength, chunkStart + chunkLen);

    if (chunkId === 'MTrk') {
      let i = chunkStart;
      while (i < chunkEnd) {
        // Skip variable-length delta time
        while (i < chunkEnd && (bytes[i] & 0x80) !== 0) i++;
        i++;
        if (i >= chunkEnd) break;
        const status = bytes[i];
        if (status === 0xff && i + 2 < chunkEnd) {
          const metaType = bytes[i + 1];
          let lenPos = i + 2;
          let metaLen = 0;
          let vlqBytes = 0;
          while (lenPos < chunkEnd && vlqBytes < 4) {
            const b = bytes[lenPos++];
            metaLen = (metaLen << 7) | (b & 0x7f);
            vlqBytes++;
            if ((b & 0x80) === 0) break;
          }
          const dataStart = lenPos;
          const dataEnd = Math.min(chunkEnd, dataStart + metaLen);
          if (metaType === 0x03 && metaLen > 0 && dataEnd > dataStart) {
            const name = decoder.decode(bytes.subarray(dataStart, dataEnd)).trim();
            if (name) trackNames.push(name);
          } else if (metaType === 0x51 && metaLen === 3 && dataStart + 2 < chunkEnd) {
            const mpqn = (bytes[dataStart] << 16) | (bytes[dataStart + 1] << 8) | bytes[dataStart + 2];
            if (mpqn > 0 && tempoBpm === null) {
              tempoBpm = Math.round(60000000 / mpqn);
            }
          }
          i = dataEnd;
        } else if ((status & 0xf0) === 0x90 && i + 2 < chunkEnd) {
          if (bytes[i + 2] > 0) noteOnCount++;
          i += 3;
        } else if (
          (status & 0xf0) === 0x80 ||
          (status & 0xf0) === 0xa0 ||
          (status & 0xf0) === 0xb0 ||
          (status & 0xf0) === 0xe0
        ) {
          i += 3;
        } else if ((status & 0xf0) === 0xc0 || (status & 0xf0) === 0xd0) {
          i += 2;
        } else {
          i++;
        }
      }
    }
    pos = chunkEnd;
  }

  return { valid: true, format, trackCount, divisionPpqn, tempoBpm, noteOnCount, trackNames };
}

/* ==================== Audio, MIDI & Video Studio Player + Trim / Frame Capture ==================== */

export const MediaStudioPlayer: React.FC<MediaStudioProps> = ({
  item,
  onSaved,
  onGoToFile,
  onOpenTrash,
  onNotify,
}) => {
  const ext = (item.extension || item.name.split('.').pop() || '').toLowerCase();
  const isMidi = ext === 'mid' || ext === 'midi';
  const isAudio = ['mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'aiff', 'wma'].includes(ext);

  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [triedBlobFallback, setTriedBlobFallback] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  // MIDI Inspector state
  const [midiSummary, setMidiSummary] = useState<MidiSummary | null>(null);

  // Audio Trim & DSP state
  const [durationSec, setDurationSec] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(5);
  const [gain, setGain] = useState(1.0);
  const [normalizePeak, setNormalizePeak] = useState(false);
  const [fadeInSec, setFadeInSec] = useState(0);
  const [fadeOutSec, setFadeOutSec] = useState(0);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);

  // Verified Smart Save modal triggers
  const [audioSmartSaveOpen, setAudioSmartSaveOpen] = useState(false);
  const [videoFrameSaveOpen, setVideoFrameSaveOpen] = useState(false);
  const [capturedFrameBase64, setCapturedFrameBase64] = useState<string | null>(null);

  const activeBlobRef = useRef<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMediaError(null);
    setTriedBlobFallback(false);
    setMidiSummary(null);
    setWaveformPeaks([]);

    if (isMidi) {
      loadFileAsUint8Array(item)
        .then((bytes) => {
          if (!cancelled) setMidiSummary(parseMidiSummary(bytes));
        })
        .catch((err) => {
          if (!cancelled) setMediaError(err instanceof Error ? err.message : 'Unable to read MIDI.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    resolveFileMediaSource(item)
      .then((res) => {
        if (cancelled) {
          if (res.revokeOnCleanup) URL.revokeObjectURL(res.url);
          return;
        }
        if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current);
        activeBlobRef.current = res.revokeOnCleanup ? res.url : null;
        setMediaUrl(res.url);
      })
      .catch((err) => {
        if (!cancelled) setMediaError(err instanceof Error ? err.message : 'Unable to load media.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    // Decode waveform preview for playable audio
    if (isAudio) {
      loadFileAsUint8Array(item)
        .then(async (rawBytes) => {
          if (cancelled || rawBytes.byteLength === 0 || rawBytes.byteLength > 25 * 1024 * 1024) return;
          const copyBuf = new ArrayBuffer(rawBytes.byteLength);
          new Uint8Array(copyBuf).set(rawBytes);
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (!AudioCtx) return;
          const ctx = new AudioCtx();
          try {
            const decoded = await ctx.decodeAudioData(copyBuf);
            if (cancelled) return;
            const channel = decoded.getChannelData(0);
            const buckets = 96;
            const step = Math.max(1, Math.floor(channel.length / buckets));
            const peaks: number[] = [];
            for (let b = 0; b < buckets; b++) {
              let maxAbs = 0;
              const start = b * step;
              const end = Math.min(channel.length, start + step);
              for (let i = start; i < end; i++) {
                const v = Math.abs(channel[i]);
                if (v > maxAbs) maxAbs = v;
              }
              peaks.push(maxAbs);
            }
            setWaveformPeaks(peaks);
            setDurationSec(decoded.duration);
            setTrimEnd(Number(decoded.duration.toFixed(1)));
          } finally {
            await ctx.close();
          }
        })
        .catch(() => {
          // Non-decodable codec falls back to standard <audio> controls cleanly
        });
    }

    return () => {
      cancelled = true;
      if (activeBlobRef.current) {
        URL.revokeObjectURL(activeBlobRef.current);
        activeBlobRef.current = null;
      }
    };
  }, [item, isMidi, isAudio]);

  // Draw waveform preview with highlighted trim window
  useEffect(() => {
    if (!waveformCanvasRef.current || waveformPeaks.length === 0) return;
    const canvas = waveformCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0c091e';
    ctx.fillRect(0, 0, w, h);

    const startRatio = durationSec > 0 ? Math.max(0, Math.min(1, trimStart / durationSec)) : 0;
    const endRatio = durationSec > 0 ? Math.max(startRatio, Math.min(1, trimEnd / durationSec)) : 1;

    ctx.fillStyle = 'rgba(124, 92, 255, 0.18)';
    ctx.fillRect(startRatio * w, 0, (endRatio - startRatio) * w, h);

    const barW = w / waveformPeaks.length;
    waveformPeaks.forEach((pk, idx) => {
      const ratio = idx / waveformPeaks.length;
      const inRange = ratio >= startRatio && ratio <= endRatio;
      const barH = Math.max(4, pk * (h - 12));
      ctx.fillStyle = inRange ? '#8b74ff' : '#334155';
      ctx.fillRect(idx * barW + 1, (h - barH) / 2, Math.max(2, barW - 2), barH);
    });
  }, [waveformPeaks, trimStart, trimEnd, durationSec]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
    if (audioRef.current) audioRef.current.playbackRate = playbackRate;
  }, [playbackRate]);

  const triggerBlobFallback = async (msg: string) => {
    if (triedBlobFallback) {
      setMediaError(msg);
      return;
    }
    setTriedBlobFallback(true);
    try {
      const res = await loadFileAsBlobUrl(item);
      if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current);
      activeBlobRef.current = res.url;
      setMediaUrl(res.url);
      setMediaError(null);
    } catch {
      setMediaError(msg);
    }
  };

  const handlePrepareVideoSnapshot = () => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth) {
      onNotify('Play or load a video frame before capturing a snapshot.', 'error');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = vid.videoWidth;
    canvas.height = vid.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(vid, 0, 0);
    const dataUrl = canvas.toDataURL('image/png');
    canvas.width = 0;
    canvas.height = 0;
    setCapturedFrameBase64(dataUrl.slice(dataUrl.indexOf(',') + 1));
    setVideoFrameSaveOpen(true);
  };

  const buildProcessedWavPayload = async () => {
    if (trimEnd <= trimStart) {
      throw new Error('End time must be greater than start time.');
    }
    const rawBytes = await loadFileAsUint8Array(item);
    const copyBuf = new ArrayBuffer(rawBytes.byteLength);
    new Uint8Array(copyBuf).set(rawBytes);
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Audio processing is not supported in this browser environment.');
    }
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(copyBuf);
      const sr = decoded.sampleRate;
      const startSample = Math.max(0, Math.floor(trimStart * sr));
      const endSample = Math.min(decoded.length, Math.floor(trimEnd * sr));
      if (endSample <= startSample) {
        throw new Error('Selected trim range is outside the audio duration.');
      }
      const channels: Float32Array[] = [];
      let peak = 0;
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        const slice = decoded.getChannelData(c).slice(startSample, endSample);
        for (let i = 0; i < slice.length; i++) {
          const v = Math.abs(slice[i]);
          if (v > peak) peak = v;
        }
        channels.push(slice);
      }

      const normScale = normalizePeak && peak > 0.001 ? 0.98 / peak : 1;
      const totalScale = gain * normScale;
      const fadeInSamples = Math.floor(fadeInSec * sr);
      const fadeOutSamples = Math.floor(fadeOutSec * sr);

      for (const ch of channels) {
        const len = ch.length;
        for (let i = 0; i < len; i++) {
          let s = ch[i] * totalScale;
          if (fadeInSamples > 0 && i < fadeInSamples) {
            s *= i / fadeInSamples;
          }
          if (fadeOutSamples > 0 && i >= len - fadeOutSamples) {
            s *= Math.max(0, (len - i) / fadeOutSamples);
          }
          ch[i] = Math.max(-1, Math.min(1, s));
        }
      }

      const wavBytes = encodePcmToWav(channels, sr);
      return {
        base64: uint8ArrayToBase64(wavBytes),
        outputExtension: 'wav',
        formatLabel: 'PCM WAV Audio',
      };
    } finally {
      await ctx.close();
    }
  };

  if (isMidi) {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-[#080614] text-slate-100">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
            Inspecting MIDI sequence...
          </div>
        ) : (
          <div className="w-full max-w-lg rounded-3xl bg-[#13102b] border border-indigo-400/25 p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-[#2a2159] text-indigo-300 inline-flex items-center justify-center">
                <Music className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-white truncate">{item.name}</h3>
                <p className="text-xs text-slate-400">MIDI Sequence Inspector · View Only</p>
              </div>
            </div>

            {midiSummary?.valid ? (
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-2xl bg-[#0c0a1f] border border-indigo-400/15 p-3">
                  <div className="text-slate-400">SMF Format</div>
                  <div className="text-sm font-bold text-white mt-0.5">
                    Type {midiSummary.format}
                  </div>
                </div>
                <div className="rounded-2xl bg-[#0c0a1f] border border-indigo-400/15 p-3">
                  <div className="text-slate-400">Tracks</div>
                  <div className="text-sm font-bold text-white mt-0.5 tabular-nums">
                    {midiSummary.trackCount}
                  </div>
                </div>
                <div className="rounded-2xl bg-[#0c0a1f] border border-indigo-400/15 p-3">
                  <div className="text-slate-400">Tempo / Resolution</div>
                  <div className="text-sm font-bold text-white mt-0.5 tabular-nums">
                    {midiSummary.tempoBpm ? `${midiSummary.tempoBpm} BPM` : 'Default 120 BPM'} ·{' '}
                    {midiSummary.divisionPpqn} PPQN
                  </div>
                </div>
                <div className="rounded-2xl bg-[#0c0a1f] border border-indigo-400/15 p-3">
                  <div className="text-slate-400">Note-On Events</div>
                  <div className="text-sm font-bold text-white mt-0.5 tabular-nums">
                    {midiSummary.noteOnCount}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-amber-950/35 border border-amber-500/30 p-3 text-xs text-amber-200">
                Standard MIDI MThd header was not detected in this file.
              </div>
            )}

            {midiSummary && midiSummary.trackNames.length > 0 && (
              <div className="rounded-2xl bg-[#0c0a1f] border border-indigo-400/15 p-3 text-xs space-y-1">
                <div className="font-semibold text-slate-300">Track Names</div>
                <div className="text-slate-400">{midiSummary.trackNames.join(' · ')}</div>
              </div>
            )}

            <div className="flex items-start gap-2 text-[11px] text-slate-400">
              <Info className="w-3.5 h-3.5 text-indigo-400 shrink-0 mt-0.5" />
              <span>
                MIDI files store musical events rather than PCM audio waveforms. Open with an
                external synth/MIDI player for live playback.
              </span>
            </div>

            <button
              type="button"
              onClick={async () => {
                const res = await openItemWithExternalApp(item);
                onNotify(res.message, res.ok ? 'info' : 'error');
              }}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-bold cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              Open with External MIDI App
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#080614] text-slate-100">
      <div className="px-3 py-2 bg-[#110e26] border-b border-indigo-400/20 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
        <div className="flex items-center gap-1.5">
          <span className="text-slate-400">Speed:</span>
          {[0.5, 1, 1.25, 1.5, 2].map((rate) => (
            <button
              key={rate}
              type="button"
              onClick={() => setPlaybackRate(rate)}
              className={`min-h-[32px] px-2.5 py-1 rounded-xl font-mono tabular-nums cursor-pointer ${
                playbackRate === rate
                  ? 'bg-[#6c47ff] text-white'
                  : 'bg-[#1a1638] hover:bg-[#25204d]'
              }`}
            >
              {rate}x
            </button>
          ))}
        </div>

        {!isAudio && (
          <button
            type="button"
            onClick={handlePrepareVideoSnapshot}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" /> Capture Frame PNG
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-4 sm:p-6 overflow-auto">
        {loading ? (
          <div className="flex flex-col items-center gap-2 text-slate-300 text-sm">
            <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
            Loading media...
          </div>
        ) : mediaError || !mediaUrl ? (
          <div className="text-center space-y-3 max-w-md bg-[#13102b] border border-indigo-400/25 rounded-3xl p-5">
            <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
            <p className="text-sm text-rose-300">{mediaError || 'Unable to play media.'}</p>
            <button
              type="button"
              onClick={async () => {
                const res = await openItemWithExternalApp(item);
                onNotify(res.message, res.ok ? 'info' : 'error');
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#6c47ff] text-white text-xs font-semibold cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              Open with External Player
            </button>
          </div>
        ) : isAudio ? (
          <div className="w-full max-w-xl space-y-4">
            <div className="text-center space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-[#2a2159] text-indigo-300 mx-auto inline-flex items-center justify-center">
                <FileIcon
                  isDirectory={false}
                  extension={item.extension}
                  mimeType={item.mimeType}
                  size="lg"
                />
              </div>
              <div className="text-sm font-semibold text-white truncate">{item.name}</div>
              <audio
                ref={audioRef}
                controls
                src={mediaUrl}
                onLoadedMetadata={(e) => {
                  const dur = e.currentTarget.duration;
                  if (Number.isFinite(dur) && dur > 0) {
                    setDurationSec(dur);
                    setTrimEnd(Number(dur.toFixed(1)));
                  }
                }}
                onError={() =>
                  void triggerBlobFallback(
                    'This audio codec is not natively playable in WebView. Open with an external audio app.'
                  )
                }
                className="w-full"
              />
            </div>

            {waveformPeaks.length > 0 && (
              <div className="rounded-2xl border border-indigo-400/20 bg-[#0c091e] p-2">
                <canvas
                  ref={waveformCanvasRef}
                  width={540}
                  height={72}
                  aria-label="Audio waveform preview"
                  className="w-full h-[72px] rounded-xl block"
                />
              </div>
            )}

            <div className="rounded-2xl bg-[#13102b] border border-indigo-400/20 p-4 space-y-3 text-xs text-slate-200">
              <div className="font-semibold flex items-center gap-1.5 text-white">
                <Scissors className="w-4 h-4 text-emerald-400" />
                Audio Trim, Gain &amp; Fade Studio (Exports Verified .WAV)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <label className="space-y-1">
                  <span className="text-slate-400">Start (sec)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={trimStart}
                    onChange={(e) => setTrimStart(Math.max(0, Number(e.target.value)))}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-[#090716] border border-indigo-400/25 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">End (sec)</span>
                  <input
                    type="number"
                    min={0.1}
                    step={0.1}
                    value={trimEnd}
                    onChange={(e) => setTrimEnd(Math.max(0.1, Number(e.target.value)))}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-[#090716] border border-indigo-400/25 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Fade In (s)</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    step={0.1}
                    value={fadeInSec}
                    onChange={(e) => setFadeInSec(Math.max(0, Number(e.target.value)))}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-[#090716] border border-indigo-400/25 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Fade Out (s)</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    step={0.1}
                    value={fadeOutSec}
                    onChange={(e) => setFadeOutSec(Math.max(0, Number(e.target.value)))}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-[#090716] border border-indigo-400/25 font-mono"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2 flex-1 min-w-[160px]">
                  <Sliders className="w-3.5 h-3.5 text-indigo-300" />
                  <span className="text-slate-400">Gain {gain.toFixed(1)}x</span>
                  <input
                    type="range"
                    min={0.2}
                    max={2.0}
                    step={0.1}
                    value={gain}
                    onChange={(e) => setGain(Number(e.target.value))}
                    className="flex-1 accent-[#7c5cff]"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={normalizePeak}
                    onChange={(e) => setNormalizePeak(e.target.checked)}
                    className="accent-[#7c5cff]"
                  />
                  Normalize Peak
                </label>
              </div>

              <button
                type="button"
                onClick={() => setAudioSmartSaveOpen(true)}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white font-bold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Smart Save Processed .WAV
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 flex flex-col items-center max-w-full">
            <video
              ref={videoRef}
              controls
              playsInline
              src={mediaUrl}
              onError={() =>
                void triggerBlobFallback(
                  'This video codec is not supported by the built-in player. Open with an external video app.'
                )
              }
              className="max-w-full max-h-[68vh] rounded-2xl border border-indigo-400/20 shadow-2xl"
            />
            <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-indigo-400" />
              <span>
                Built-in player supports variable playback speed &amp; PNG frame snapshot capture
                (video transcoding requires an external editor).
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Audio Smart Save Modal */}
      <UniversalSmartSaveModal
        open={audioSmartSaveOpen}
        item={item}
        defaultOutputExtension="wav"
        allowReplaceOriginal={ext === 'wav'}
        replaceDisabledReason="Processed audio is encoded as uncompressed .WAV — saving creates a new .WAV copy so your original compressed track stays intact."
        preparePayload={buildProcessedWavPayload}
        onClose={() => setAudioSmartSaveOpen(false)}
        onGoToFile={onGoToFile}
        onOpenTrash={onOpenTrash}
        onSaved={(res) => {
          onSaved?.();
          onNotify(
            res.mode === 'replace_with_trash'
              ? `Replaced "${item.name}" — original moved to Trash`
              : `Saved processed audio "${res.savedPath.split('/').pop()}"`,
            'success'
          );
        }}
      />

      {/* Video Frame PNG Smart Save Modal */}
      <UniversalSmartSaveModal
        open={videoFrameSaveOpen}
        item={item}
        defaultOutputExtension="png"
        allowReplaceOriginal={false}
        replaceDisabledReason="Video frame capture always saves a new PNG snapshot copy so your video file remains untouched."
        preparePayload={() => {
          if (!capturedFrameBase64) throw new Error('No captured frame available.');
          return {
            base64: capturedFrameBase64,
            outputExtension: 'png',
            formatLabel: 'Video Frame Snapshot (PNG)',
          };
        }}
        onClose={() => setVideoFrameSaveOpen(false)}
        onGoToFile={onGoToFile}
        onOpenTrash={onOpenTrash}
        onSaved={(res) => {
          onSaved?.();
          onNotify(`Saved frame snapshot "${res.savedPath.split('/').pop()}"`, 'success');
        }}
      />
    </div>
  );
};
