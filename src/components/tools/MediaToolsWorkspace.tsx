import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, RotateCw, Upload } from 'lucide-react';
import { formatBytes } from '../../lib/format';
import {
  parseImageExifAndHeader,
  parseWavHeader,
  trimWavBuffer,
  verifyExifStripped,
  type ImageExifMetadata,
  type WavHeaderInfo,
} from '../../lib/exifAndMediaEngine';

const MEDIA_TABS = [
  { id: 'compress', label: 'Image Compress' },
  { id: 'convert', label: 'Convert Format' },
  { id: 'resize', label: 'Resize / Rotate' },
  { id: 'exif', label: 'EXIF & Strip Metadata' },
  { id: 'compare', label: 'Compare Images' },
  { id: 'video', label: 'Video Info & Frame' },
  { id: 'audio', label: 'Audio / WAV Trim' },
] as const;

type MediaTab = (typeof MEDIA_TABS)[number]['id'];

export function MediaToolsWorkspace({
  initialTab = 'compress',
  onNotify,
}: {
  initialTab?: string;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [tab, setTab] = useState<MediaTab>(
    MEDIA_TABS.some((t) => t.id === initialTab) ? (initialTab as MediaTab) : 'compress'
  );

  useEffect(() => {
    if (initialTab && MEDIA_TABS.some((t) => t.id === initialTab)) {
      setTab(initialTab as MediaTab);
    }
  }, [initialTab]);

  // Track all created object URLs so none leak on replace or unmount
  const blobUrlsRef = useRef<{
    img: string | null;
    out: string | null;
    left: string | null;
    right: string | null;
    video: string | null;
  }>({ img: null, out: null, left: null, right: null, video: null });

  const setTrackedBlobUrl = (
    key: 'img' | 'out' | 'left' | 'right' | 'video',
    nextUrl: string | null,
    setter: (val: string | null) => void
  ) => {
    const prev = blobUrlsRef.current[key];
    if (prev && prev !== nextUrl) {
      URL.revokeObjectURL(prev);
    }
    blobUrlsRef.current[key] = nextUrl;
    setter(nextUrl);
  };

  useEffect(() => {
    return () => {
      Object.values(blobUrlsRef.current).forEach((u) => {
        if (u) URL.revokeObjectURL(u);
      });
    };
  }, []);

  // Image processing state
  const [imgFile, setImgFile] = useState<File | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [imgMeta, setImgMeta] = useState<{ width: number; height: number } | null>(null);
  const [quality, setQuality] = useState(0.8);
  const [targetMime, setTargetMime] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/webp');
  const [resizeW, setResizeW] = useState(1280);
  const [resizeH, setResizeH] = useState(720);
  const [rotation, setRotation] = useState(0);
  const [outputBlobUrl, setOutputBlobUrl] = useState<string | null>(null);
  const [outputMime, setOutputMime] = useState<string>('image/jpeg');
  const [outputBytes, setOutputBytes] = useState<number>(0);

  // EXIF
  const [exifReport, setExifReport] = useState<ImageExifMetadata | null>(null);
  const [stripVerification, setStripVerification] = useState<{
    clean: boolean;
    remainingTags: number;
    hasGps: boolean;
  } | null>(null);

  // Compare two images
  const [cmpLeftUrl, setCmpLeftUrl] = useState<string | null>(null);
  const [cmpRightUrl, setCmpRightUrl] = useState<string | null>(null);
  const [cmpSplit, setCmpSplit] = useState(50);

  // Video
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoInfo, setVideoInfo] = useState<{ duration: number; width: number; height: number; name: string; size: number } | null>(null);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);

  // Audio / WAV
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioBytes, setAudioBytes] = useState<Uint8Array | null>(null);
  const [wavInfo, setWavInfo] = useState<WavHeaderInfo | null>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(5);

  const handleLoadImage = async (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setImgFile(file);
    setTrackedBlobUrl('img', url, setImgUrl);
    setTrackedBlobUrl('out', null, setOutputBlobUrl);
    setOutputBytes(0);
    setStripVerification(null);

    const buf = new Uint8Array(await file.arrayBuffer());
    setExifReport(parseImageExifAndHeader(buf));

    const image = new Image();
    image.onload = () => {
      setImgMeta({ width: image.naturalWidth, height: image.naturalHeight });
      setResizeW(image.naturalWidth);
      setResizeH(image.naturalHeight);
    };
    image.src = url;
  };

  const renderCanvasExport = (mode: 'compress' | 'convert' | 'resize' | 'strip_exif') => {
    if (!imgUrl || !imgMeta) return;
    const image = new Image();
    image.onload = () => {
      const MAX_DIM = 8192;
      const w = mode === 'resize' ? Math.min(MAX_DIM, Math.max(16, Math.round(resizeW))) : Math.min(MAX_DIM, image.naturalWidth);
      const h = mode === 'resize' ? Math.min(MAX_DIM, Math.max(16, Math.round(resizeH))) : Math.min(MAX_DIM, image.naturalHeight);
      const rot = mode === 'resize' ? ((rotation % 360) + 360) % 360 : 0;
      const swap = rot === 90 || rot === 270;
      const canvas = document.createElement('canvas');
      canvas.width = swap ? h : w;
      canvas.height = swap ? w : h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(image, -w / 2, -h / 2, w, h);

      const mime =
        mode === 'convert'
          ? targetMime
          : mode === 'strip_exif'
          ? 'image/jpeg'
          : imgFile?.type === 'image/png'
          ? 'image/webp'
          : 'image/jpeg';

      canvas.toBlob(
        (blob) => {
          canvas.width = 0;
          canvas.height = 0;
          if (!blob) {
            onNotify('Image export failed.', 'error');
            return;
          }
          setTrackedBlobUrl('out', URL.createObjectURL(blob), setOutputBlobUrl);
          setOutputMime(blob.type || mime);
          setOutputBytes(blob.size);
          if (mode === 'strip_exif') {
            void blob.arrayBuffer().then((ab) => {
              const check = verifyExifStripped(new Uint8Array(ab));
              setStripVerification({
                clean: check.verified,
                remainingTags: check.remainingTags,
                hasGps: check.hasGpsData,
              });
              onNotify(
                check.verified
                  ? `Verified clean copy (${formatBytes(blob.size)} · 0 EXIF / 0 GPS tags remaining).`
                  : `Warning: exported file still contains ${check.remainingTags} metadata tag(s).`,
                check.verified ? 'success' : 'error'
              );
            });
          } else {
            setStripVerification(null);
            onNotify(`Processed image (${formatBytes(blob.size)})`, 'success');
          }
        },
        mime,
        mode === 'compress' || mode === 'strip_exif' ? quality : 0.92
      );
    };
    image.src = imgUrl;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {MEDIA_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              tab === t.id
                ? 'bg-pink-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {(tab === 'compress' || tab === 'convert' || tab === 'resize' || tab === 'exif') && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-pink-600 text-white cursor-pointer hover:bg-pink-700">
              <Upload className="w-3.5 h-3.5" /> Choose Image File
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleLoadImage(file);
                }}
              />
            </label>
            {imgFile && imgMeta && (
              <span className="text-xs text-slate-600 dark:text-slate-300">
                {imgFile.name} · {imgMeta.width}×{imgMeta.height} · {formatBytes(imgFile.size)}
              </span>
            )}
          </div>

          {tab === 'compress' && imgUrl && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3">
              <div className="flex items-center gap-3 text-xs">
                <span>Quality: <strong>{Math.round(quality * 100)}%</strong></span>
                <input
                  type="range"
                  min={0.1}
                  max={0.98}
                  step={0.02}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="flex-1"
                />
                <button
                  type="button"
                  onClick={() => renderCanvasExport('compress')}
                  className="px-4 py-1.5 rounded-xl bg-pink-600 text-white font-semibold"
                >
                  Compress
                </button>
              </div>
            </div>
          )}

          {tab === 'convert' && imgUrl && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 flex flex-wrap items-center gap-2 text-xs">
              <span>Output Format:</span>
              {(['image/webp', 'image/jpeg', 'image/png'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setTargetMime(m)}
                  className={`px-3 py-1.5 rounded-lg font-semibold uppercase ${
                    targetMime === m ? 'bg-pink-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
                  }`}
                >
                  {m.replace('image/', '')}
                </button>
              ))}
              <button
                type="button"
                onClick={() => renderCanvasExport('convert')}
                className="px-4 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold"
              >
                Convert Now
              </button>
            </div>
          )}

          {tab === 'resize' && imgUrl && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 flex flex-wrap items-center gap-2.5 text-xs">
              <label>
                W:{' '}
                <input
                  type="number"
                  value={resizeW}
                  onChange={(e) => setResizeW(Number(e.target.value) || 16)}
                  className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1"
                />
              </label>
              <label>
                H:{' '}
                <input
                  type="number"
                  value={resizeH}
                  onChange={(e) => setResizeH(Number(e.target.value) || 16)}
                  className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1"
                />
              </label>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold"
              >
                <RotateCw className="w-3.5 h-3.5" /> Rotate ({rotation}°)
              </button>
              <button
                type="button"
                onClick={() => renderCanvasExport('resize')}
                className="px-4 py-1.5 rounded-xl bg-pink-600 text-white font-semibold"
              >
                Apply Resize & Rotate
              </button>
            </div>
          )}

          {tab === 'exif' && exifReport && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 text-xs space-y-2.5">
              {exifReport.hasGpsData && (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/60 px-3 py-2 text-amber-900 dark:text-amber-200 flex items-center gap-2 font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                  Privacy Notice: Embedded GPS location coordinates detected in this image. Use Strip EXIF / GPS before sharing publicly.
                </div>
              )}
              {exifReport.parseWarnings && exifReport.parseWarnings.length > 0 && (
                <div className="rounded-xl bg-slate-100 dark:bg-slate-900 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                  <div className="font-semibold">Metadata Parser Warnings:</div>
                  {exifReport.parseWarnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="font-bold">
                  Format: {exifReport.format} · EXIF: {exifReport.hasExif ? 'Present' : 'Not Found'} · GPS:{' '}
                  {exifReport.gpsLatitude != null && exifReport.gpsLongitude != null
                    ? `${exifReport.gpsLatitude.toFixed(5)}, ${exifReport.gpsLongitude.toFixed(5)}`
                    : 'None'}
                </div>
                <button
                  type="button"
                  onClick={() => renderCanvasExport('strip_exif')}
                  className="px-3.5 py-1.5 rounded-xl bg-rose-600 text-white font-semibold"
                >
                  Strip EXIF / GPS & Export Clean Copy
                </button>
              </div>
              {exifReport.rawTags.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  {exifReport.rawTags.map((t, idx) => (
                    <div key={`${t.tag}-${idx}`} className="font-mono text-[11px]">
                      <span className="text-slate-500">{t.tag}:</span> {t.value}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {outputBlobUrl && imgFile && (
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 p-4 bg-emerald-50/40 dark:bg-emerald-950/20 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs space-y-1">
                <div className="font-bold text-emerald-800 dark:text-emerald-300">
                  Output Ready: {formatBytes(outputBytes)} (Original: {formatBytes(imgFile.size)})
                </div>
                {stripVerification && (
                  <div
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                      stripVerification.clean
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {stripVerification.clean ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" /> Verified Clean Copy (0 EXIF / 0 GPS tags after re-parse)
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5" /> Verification failed ({stripVerification.remainingTags} tags remain)
                      </>
                    )}
                  </div>
                )}
              </div>
              <a
                href={outputBlobUrl}
                download={`processed_${imgFile.name.replace(/\.[^.]+$/, '')}.${
                  outputMime === 'image/png' ? 'png' : outputMime === 'image/webp' ? 'webp' : 'jpg'
                }`}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" /> Download Output
              </a>
            </div>
          )}
        </div>
      )}

      {tab === 'compare' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-3">
            <label className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold cursor-pointer">
              Upload Left Image
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) setTrackedBlobUrl('left', URL.createObjectURL(f), setCmpLeftUrl);
                }}
              />
            </label>
            <label className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold cursor-pointer">
              Upload Right Image
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) setTrackedBlobUrl('right', URL.createObjectURL(f), setCmpRightUrl);
                }}
              />
            </label>
          </div>
          {cmpLeftUrl && cmpRightUrl && (
            <div className="space-y-2">
              <div className="relative h-72 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900">
                <img src={cmpRightUrl} alt="Right" className="absolute inset-0 w-full h-full object-contain" />
                <img
                  src={cmpLeftUrl}
                  alt="Left"
                  className="absolute inset-0 w-full h-full object-contain"
                  style={{ clipPath: `inset(0 ${100 - cmpSplit}% 0 0)` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={cmpSplit}
                onChange={(e) => setCmpSplit(Number(e.target.value))}
                className="w-full"
              />
            </div>
          )}
        </div>
      )}

      {tab === 'video' && (
        <div className="space-y-3">
          <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-pink-600 text-white cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> Load Local Video
            <input
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                setTrackedBlobUrl('video', URL.createObjectURL(f), setVideoUrl);
                setVideoInfo({ duration: 0, width: 0, height: 0, name: f.name, size: f.size });
                setFrameUrl(null);
              }}
            />
          </label>
          {videoUrl && (
            <div className="space-y-3">
              <video
                ref={videoRef}
                src={videoUrl}
                controls
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  setVideoInfo((prev) =>
                    prev
                      ? { ...prev, duration: v.duration, width: v.videoWidth, height: v.videoHeight }
                      : null
                  );
                }}
                className="w-full max-h-72 rounded-2xl bg-black"
              />
              {videoInfo && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    {videoInfo.name} · {videoInfo.width}×{videoInfo.height} · {videoInfo.duration.toFixed(1)}s · {formatBytes(videoInfo.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const v = videoRef.current;
                      if (!v || !v.videoWidth) return;
                      const canvas = document.createElement('canvas');
                      canvas.width = v.videoWidth;
                      canvas.height = v.videoHeight;
                      canvas.getContext('2d')?.drawImage(v, 0, 0);
                      setFrameUrl(canvas.toDataURL('image/png'));
                      onNotify('Captured current video frame as PNG', 'success');
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-pink-600 text-white font-semibold"
                  >
                    Capture Frame as PNG
                  </button>
                </div>
              )}
              {frameUrl && (
                <a
                  href={frameUrl}
                  download="video_frame.png"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> Download Captured Frame
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'audio' && (
        <div className="space-y-3">
          <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-pink-600 text-white cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> Load PCM WAV Audio File
            <input
              type="file"
              accept="audio/wav,.wav,audio/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                setAudioFile(f);
                const arr = new Uint8Array(await f.arrayBuffer());
                setAudioBytes(arr);
                const parsed = parseWavHeader(arr);
                if (parsed.valid) {
                  setWavInfo(parsed);
                  setTrimStart(0);
                  setTrimEnd(Number(parsed.durationSec.toFixed(2)));
                } else {
                  setWavInfo(null);
                  onNotify(parsed.error || 'Lossless trimming supports uncompressed PCM WAV files.', 'info');
                }
              }}
            />
          </label>
          {wavInfo && audioBytes && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 text-xs space-y-3">
              <div className="font-bold">
                {audioFile?.name} · {wavInfo.sampleRate} Hz · {wavInfo.channels} ch · {wavInfo.bitsPerSample}-bit PCM · {wavInfo.durationSec.toFixed(2)}s
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label>
                  Start (s):{' '}
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={wavInfo.durationSec}
                    value={trimStart}
                    onChange={(e) => setTrimStart(Number(e.target.value) || 0)}
                    className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1"
                  />
                </label>
                <label>
                  End (s):{' '}
                  <input
                    type="number"
                    step={0.1}
                    min={0.1}
                    max={wavInfo.durationSec}
                    value={trimEnd}
                    onChange={(e) => setTrimEnd(Number(e.target.value) || 1)}
                    className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const trimmed = trimWavBuffer(audioBytes, trimStart, trimEnd);
                      const blob = new Blob([trimmed.slice().buffer], { type: 'audio/wav' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `trimmed_${audioFile?.name || 'clip.wav'}`;
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(url), 4000);
                      onNotify('Exported trimmed lossless WAV', 'success');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Trim failed', 'error');
                    }
                  }}
                  className="px-4 py-1.5 rounded-xl bg-emerald-600 text-white font-semibold"
                >
                  Trim & Download WAV
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
