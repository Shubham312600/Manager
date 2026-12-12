import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ExternalLink,
  Loader2,
  Save,
  Scissors,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  loadFileAsBlobUrl,
  loadFileAsUint8Array,
  openItemWithExternalApp,
  resolveFileMediaSource,
  saveFileBinaryBytes,
} from '../lib/fileMediaLoader';
import { encodePcmToWav } from '../lib/universalFormatParsers';
import type { StorageItem } from '../types/fileManager';
import { FileIcon } from './FileIcon';
export { ImageStudioEditor } from './ImageStudioEditor';

interface MediaStudioProps {
  item: StorageItem;
  onSaved?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

/* ==================== Audio & Video Studio Player + Trim / Frame Capture ==================== */

export const MediaStudioPlayer: React.FC<MediaStudioProps> = ({ item, onSaved, onNotify }) => {
  const ext = (item.extension || item.name.split('.').pop() || '').toLowerCase();
  const isAudio = [
    'mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'aiff', 'wma', 'mid', 'midi',
  ].includes(ext);

  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [triedBlobFallback, setTriedBlobFallback] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  // Audio Trim state
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(5);
  const [trimming, setTrimming] = useState(false);

  const activeBlobRef = useRef<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMediaError(null);
    setTriedBlobFallback(false);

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

    return () => {
      cancelled = true;
      if (activeBlobRef.current) {
        URL.revokeObjectURL(activeBlobRef.current);
        activeBlobRef.current = null;
      }
    };
  }, [item]);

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

  const handleCaptureVideoFrame = async () => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth) {
      onNotify('Play or load a frame before capturing.', 'error');
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = vid.videoWidth;
      canvas.height = vid.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(vid, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const targetPath = `${item.path.replace(/\.[^.]+$/, '')}_frame_${Math.round(vid.currentTime)}s.png`;
      await api.saveBinaryContent(item.storageProviderId, item.accountId, targetPath, base64);
      onNotify(`Saved snapshot "${targetPath.split('/').pop()}"`, 'success');
      onSaved?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to capture video frame.', 'error');
    }
  };

  const handleTrimAudioToWav = async () => {
    if (trimEnd <= trimStart) {
      onNotify('End time must be greater than start time.', 'error');
      return;
    }
    setTrimming(true);
    try {
      const rawBytes = await loadFileAsUint8Array(item);
      const copyBuf = new ArrayBuffer(rawBytes.byteLength);
      new Uint8Array(copyBuf).set(rawBytes);
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(copyBuf);
      const sr = decoded.sampleRate;
      const startSample = Math.max(0, Math.floor(trimStart * sr));
      const endSample = Math.min(decoded.length, Math.floor(trimEnd * sr));
      if (endSample <= startSample) {
        await ctx.close();
        throw new Error('Selected trim range is outside the audio duration.');
      }
      const channels: Float32Array[] = [];
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        channels.push(decoded.getChannelData(c).slice(startSample, endSample));
      }
      await ctx.close();
      const wavBytes = encodePcmToWav(channels, sr);
      const targetPath = `${item.path.replace(/\.[^.]+$/, '')}_trimmed.wav`;
      await saveFileBinaryBytes(item, wavBytes, targetPath);
      onNotify(`Saved trimmed audio "${targetPath.split('/').pop()}"`, 'success');
      onSaved?.();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'This audio format cannot be decoded for trimming.',
        'error'
      );
    } finally {
      setTrimming(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-slate-950">
      <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
        <div className="flex items-center gap-1.5">
          <span className="text-slate-400">Speed:</span>
          {[0.5, 1, 1.25, 1.5, 2].map((rate) => (
            <button
              key={rate}
              type="button"
              onClick={() => setPlaybackRate(rate)}
              className={`px-2 py-1 rounded-md font-mono tabular-nums cursor-pointer ${
                playbackRate === rate ? 'bg-blue-600 text-white' : 'bg-slate-800 hover:bg-slate-700'
              }`}
            >
              {rate}x
            </button>
          ))}
        </div>

        {!isAudio && (
          <button
            type="button"
            onClick={() => void handleCaptureVideoFrame()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" /> Save Frame PNG
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-6 overflow-auto">
        {loading ? (
          <div className="flex flex-col items-center gap-2 text-slate-300 text-sm">
            <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
            Loading media...
          </div>
        ) : mediaError || !mediaUrl ? (
          <div className="text-center space-y-3 max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
            <p className="text-sm text-rose-300">{mediaError || 'Unable to play media.'}</p>
            <button
              type="button"
              onClick={async () => {
                const res = await openItemWithExternalApp(item);
                onNotify(res.message, res.ok ? 'info' : 'error');
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              Open with External Player
            </button>
          </div>
        ) : isAudio ? (
          <div className="w-full max-w-xl space-y-5">
            <div className="text-center space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-blue-500/15 text-blue-400 mx-auto inline-flex items-center justify-center">
                <FileIcon isDirectory={false} extension={item.extension} mimeType={item.mimeType} size="lg" />
              </div>
              <div className="text-sm font-semibold text-white truncate">{item.name}</div>
              <audio
                ref={audioRef}
                controls
                src={mediaUrl}
                onLoadedMetadata={(e) => {
                  const dur = e.currentTarget.duration;
                  if (Number.isFinite(dur) && dur > 0) setTrimEnd(Number(dur.toFixed(1)));
                }}
                onError={() =>
                  void triggerBlobFallback(
                    'This audio codec is not natively playable in WebView. Open with an external audio app.'
                  )
                }
                className="w-full"
              />
            </div>

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3 text-xs text-slate-200">
              <div className="font-semibold flex items-center gap-1.5">
                <Scissors className="w-4 h-4 text-emerald-400" />
                Trim &amp; Export WAV Clip
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-400">Start (sec)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={trimStart}
                    onChange={(e) => setTrimStart(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">End (sec)</span>
                  <input
                    type="number"
                    min={0.1}
                    step={0.1}
                    value={trimEnd}
                    onChange={(e) => setTrimEnd(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 font-mono"
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={trimming}
                onClick={() => void handleTrimAudioToWav()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {trimming ? 'Encoding WAV...' : 'Save Trimmed .WAV'}
              </button>
            </div>
          </div>
        ) : (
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
            className="max-w-full max-h-[70vh] rounded-xl"
          />
        )}
      </div>
    </div>
  );
};
