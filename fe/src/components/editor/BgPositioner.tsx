'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { getVideoPreviewUrl } from '@/lib/api';

export interface BgPos {
  x: number;
  y: number;
  zoom: number;
}

interface Props {
  bgVideoId: string;
  pos: BgPos;
  /** natural size of the edited video: the overlay is laid over its (letterboxed) picture */
  srcW: number;
  srcH: number;
  onChange: (pos: BgPos) => void;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Drag-and-zoom editor for a background video, drawn over the main player. The maths is CSS
 * object-fit: cover with object-position and a zoom, the same as the render uses, so what is
 * seen inside the dashed frame is what the result will contain. The background is shown
 * translucent so the person in the source video stays visible through it.
 */
export default function BgPositioner({ bgVideoId, pos, srcW, srcH, onChange }: Props) {
  const t = useTranslations('editor.bg');
  const wrapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ cw: 0, ch: 0 });
  const [bgDims, setBgDims] = useState<{ w: number; h: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  // keep the latest values reachable from the native wheel listener
  const latest = useRef({ pos, onChange });
  latest.current = { pos, onChange };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setBox({ cw: el.clientWidth, ch: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setBgDims(null);
  }, [bgVideoId]);

  // wheel zoom needs a non-passive listener to stop the page from scrolling
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { pos: p, onChange: cb } = latest.current;
      cb({ ...p, zoom: clamp(p.zoom * Math.exp(-e.deltaY * 0.0015), 1, 4) });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const scale = srcW > 0 && srcH > 0 ? Math.min(box.cw / srcW, box.ch / srcH) : 0;
  const rw = srcW * scale;
  const rh = srcH * scale;
  let sw = 0;
  let sh = 0;
  if (bgDims && rw > 0) {
    const s = Math.max(rw / bgDims.w, rh / bgDims.h) * pos.zoom;
    sw = bgDims.w * s;
    sh = bgDims.h * s;
  }
  const ox = Math.max(0, sw - rw); // how far the video sticks out horizontally
  const oy = Math.max(0, sh - rh);

  return (
    <div
      ref={wrapRef}
      className="absolute inset-0 select-none"
      style={{ touchAction: 'none', cursor: dragging ? 'grabbing' : 'grab' }}
      onPointerDown={(e) => {
        drag.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y };
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        // dragging the picture right moves the visible window left: x goes down
        const nx = ox > 0 ? clamp(d.x - (e.clientX - d.px) / ox, 0, 1) : d.x;
        const ny = oy > 0 ? clamp(d.y - (e.clientY - d.py) / oy, 0, 1) : d.y;
        onChange({ ...pos, x: nx, y: ny });
      }}
      onPointerUp={() => {
        drag.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setDragging(false);
      }}
    >
      {rw > 0 && (
        <div
          className="absolute overflow-hidden"
          style={{ left: (box.cw - rw) / 2, top: (box.ch - rh) / 2, width: rw, height: rh }}
        >
          <video
            key={bgVideoId}
            src={getVideoPreviewUrl(bgVideoId)}
            muted
            loop
            autoPlay
            playsInline
            onLoadedMetadata={(e) =>
              setBgDims({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })
            }
            className="absolute max-w-none pointer-events-none"
            style={{
              width: sw || undefined,
              height: sh || undefined,
              left: -ox * pos.x,
              top: -oy * pos.y,
              opacity: 0.6,
            }}
          />
          <div className="absolute inset-0 border-2 border-dashed border-[rgba(43,137,255,0.85)] pointer-events-none" />
        </div>
      )}
      <p className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-standard bg-black/70 px-2 py-1 text-[11px] text-white pointer-events-none whitespace-nowrap">
        {t('hint')}
      </p>
    </div>
  );
}
