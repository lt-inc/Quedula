'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import Spinner from '@/components/ui/Spinner';
import { getVideoPreviewUrl, previewFrame, type EditSpec, type Video } from '@/lib/api';
import BgPositioner, { type BgPos } from './BgPositioner';

interface Props {
  video: Video;
  spec: EditSpec;
  videoRef: RefObject<HTMLVideoElement | null>;
  onMetadata: (durationSec: number) => void;
  /** a video background is chosen: its id and position (editable by dragging over the player) */
  bg?: ({ video_id: string } & BgPos) | null;
  editBg: boolean;
  onEditBg: (on: boolean) => void;
  onBgChange: (pos: BgPos) => void;
}

const MAX_FRAME_WIDTH = 640;

/** Player plus a before/after still: the still is graded server-side by the same ffmpeg chain as the render. */
export default function VideoStage({ video, spec, videoRef, onMetadata, bg, editBg, onEditBg, onBgChange }: Props) {
  const t = useTranslations('editor.stage');
  const [dims, setDims] = useState({ w: 0, h: 0 });
  const [frame, setFrame] = useState<Blob | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [gradedUrl, setGradedUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const grabFrame = useCallback(() => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const scale = Math.min(1, MAX_FRAME_WIDTH / v.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(v.videoWidth * scale);
    canvas.height = Math.round(v.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    try {
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((b) => b && setFrame(b), 'image/jpeg', 0.85);
    } catch {
      // tainted canvas / decode error: keep the previous frame
    }
  }, [videoRef]);

  // A new video invalidates the stills.
  useEffect(() => {
    setFrame(null);
    setGradedUrl(null);
    setError('');
  }, [video.id]);

  useEffect(() => {
    if (!frame) {
      setOriginalUrl(null);
      return;
    }
    const url = URL.createObjectURL(frame);
    setOriginalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [frame]);

  // Only the look is previewed (contract: /editor/preview applies `color` and `custom`).
  const hasLook = !!(spec.color && Object.keys(spec.color).length) || !!spec.custom?.vf?.trim();
  const colorKey = hasLook ? JSON.stringify({ color: spec.color, custom: spec.custom }) : '';

  useEffect(() => {
    if (!frame || !colorKey) {
      setGradedUrl(null);
      setBusy(false);
      setError('');
      return;
    }
    const ctrl = new AbortController();
    setBusy(true);
    const timer = setTimeout(async () => {
      try {
        const blob = await previewFrame(frame, JSON.parse(colorKey) as EditSpec, ctrl.signal);
        if (ctrl.signal.aborted) return;
        setGradedUrl(URL.createObjectURL(blob));
        setError('');
      } catch (e) {
        if (!ctrl.signal.aborted) setError((e as Error).message);
      } finally {
        if (!ctrl.signal.aborted) setBusy(false);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [frame, colorKey]);

  // Free the previous graded blob URL when it is replaced or the component unmounts.
  const lastGraded = useRef<string | null>(null);
  useEffect(() => {
    if (lastGraded.current && lastGraded.current !== gradedUrl) URL.revokeObjectURL(lastGraded.current);
    lastGraded.current = gradedUrl;
  }, [gradedUrl]);
  useEffect(
    () => () => {
      if (lastGraded.current) URL.revokeObjectURL(lastGraded.current);
    },
    [],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <video
          key={video.id}
          ref={videoRef}
          src={getVideoPreviewUrl(video.id)}
          controls
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => {
            onMetadata(e.currentTarget.duration);
            setDims({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight });
          }}
          onLoadedData={grabFrame}
          onSeeked={grabFrame}
          onPause={grabFrame}
          className="w-full max-h-[420px] bg-black rounded-card border border-border-subtle"
        />
        {bg && editBg && dims.w > 0 && (
          <BgPositioner bgVideoId={bg.video_id} pos={bg} srcW={dims.w} srcH={dims.h} onChange={onBgChange} />
        )}
        {bg && (
          <button
            type="button"
            onClick={() => onEditBg(!editBg)}
            className="absolute top-2 right-2 z-10 rounded-standard border border-border-subtle bg-black/70 px-2.5 py-1 text-xs text-white hover:border-[rgba(178,182,189,0.65)]"
          >
            {editBg ? t('done') : t('positionBackground')}
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <StillBox label={t('original')} url={originalUrl} empty={t('captureHint')} />
        <StillBox
          label={t('withEdits')}
          url={colorKey ? gradedUrl : null}
          busy={busy}
          error={error}
          empty={colorKey ? t('rendering') : t('noChanges')}
        />
      </div>
    </div>
  );
}

function StillBox({
  label,
  url,
  busy,
  error,
  empty,
}: {
  label: string;
  url: string | null;
  busy?: boolean;
  error?: string;
  empty: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-text-secondary tracking-wide">{label}</span>
        {busy && <Spinner size={12} color="#656a76" />}
      </div>
      <div className="relative aspect-video bg-surface-darkest rounded-comfortable border border-border-subtle overflow-hidden flex items-center justify-center">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={label} className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-xs text-text-helper px-3 text-center">{empty}</span>
        )}
      </div>
      {error && <p className="text-xs text-[#f87171]">{error}</p>}
    </div>
  );
}
