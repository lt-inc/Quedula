'use client';

import { useTranslations } from 'next-intl';
import Badge from '@/components/ui/Badge';
import Slider, { Select, Toggle } from './Slider';
import type { CaptionStyle, EditSpec, RelightDirection, Video } from '@/lib/api';
import { formatDuration } from '@/lib/utils';

interface Props {
  spec: EditSpec;
  gpuOnline: boolean | null;
  gpuCaps: string[] | null;
  videos: Video[];
  sourceVideoId: string;
  editingBg: boolean;
  onEditBg: (on: boolean) => void;
  onChange: (spec: EditSpec) => void;
}

const LANGS = ['auto', 'ru', 'en', 'uk', 'es', 'de', 'fr'];

function setAi(spec: EditSpec, patch: NonNullable<EditSpec['ai']>, drop?: keyof NonNullable<EditSpec['ai']>) {
  const ai = { ...(spec.ai ?? {}), ...patch };
  if (drop) delete ai[drop];
  return { ...spec, ai };
}

export default function AiPanel({
  spec,
  gpuOnline,
  gpuCaps,
  videos,
  sourceVideoId,
  editingBg,
  onEditBg,
  onChange,
}: Props) {
  const t = useTranslations('editor.ai');
  const ai = spec.ai ?? {};
  // any other video of the library can be the background (not the one being edited)
  const bgCandidates = videos.filter((v) => v.id !== sourceVideoId);
  // Only meaningful while the worker is online: it announces what it can actually run.
  const missing = (op: string) => !!gpuOnline && gpuCaps !== null && !gpuCaps.includes(op);
  const unavailable = ' ' + t('unavailable');
  const bg = ai.remove_bg?.background;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <p className="text-xs text-text-helper">{t('runsOn')}</p>
        {gpuOnline === null ? null : gpuOnline ? (
          <Badge status="published" label={t('gpuOnline')} />
        ) : (
          <Badge status="failed" label={t('gpuOffline')} />
        )}
      </div>

      <section className="flex flex-col gap-3">
        <Toggle
          label={t('removeBg')}
          hint={
            t('removeBgHint') +
            (missing('remove_bg') ? unavailable : '')
          }
          checked={!!ai.remove_bg}
          onChange={(on) =>
            onChange(
              on
                ? setAi(spec, { remove_bg: { background: { kind: 'color', color: '#00b140' } } })
                : setAi(spec, {}, 'remove_bg'),
            )
          }
        />
        {bg && (
          <>
            <Select
              label={t('background')}
              value={bg.kind}
              onChange={(k) =>
                onChange(
                  setAi(spec, {
                    remove_bg: {
                      background:
                        k === 'blur'
                          ? { kind: 'blur', radius: 25 }
                          : k === 'video'
                            ? { kind: 'video', video_id: bgCandidates[0]?.id ?? '' }
                            : { kind: 'color', color: '#00b140' },
                    },
                  }),
                )
              }
              options={[
                { value: 'color', label: t('bgKinds.color') },
                { value: 'blur', label: t('bgKinds.blur') },
                { value: 'video', label: t('bgKinds.video') },
              ]}
            />
            {bg.kind === 'video' ? (
              bgCandidates.length === 0 ? (
                <p className="text-xs text-text-helper">
                  {t('uploadAnother')}
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <Select
                    label={t('backgroundVideo')}
                    value={bg.video_id}
                    onChange={(id) =>
                      onChange(
                        setAi(spec, {
                          remove_bg: { background: { kind: 'video', video_id: id, x: bg.x, y: bg.y, zoom: bg.zoom } },
                        }),
                      )
                    }
                    options={bgCandidates.map((v) => ({
                      value: v.id,
                      label: v.title + (v.duration_sec != null ? ' (' + formatDuration(v.duration_sec) + ')' : ''),
                    }))}
                  />
                  <p className="text-xs text-text-helper">
                    {t('bgVideoHint')}
                  </p>
                  <Slider
                    label={t('backgroundZoom')}
                    value={bg.zoom ?? 1}
                    min={1}
                    max={4}
                    step={0.01}
                    def={1}
                    format={(v) => v.toFixed(2) + 'x'}
                    onChange={(v) =>
                      onChange(setAi(spec, { remove_bg: { background: { ...bg, kind: 'video', zoom: v } } }))
                    }
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => onEditBg(!editingBg)}
                      className="text-xs px-2.5 py-1 rounded-standard border border-border-subtle text-text-secondary hover:border-[rgba(178,182,189,0.65)]"
                    >
                      {editingBg ? t('donePositioning') : t('positionInPlayer')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChange(
                          setAi(spec, {
                            remove_bg: { background: { kind: 'video', video_id: bg.video_id } },
                          }),
                        )
                      }
                      className="text-xs px-2.5 py-1 rounded-standard border border-border-subtle text-text-helper hover:text-text-secondary"
                    >
                      {t('resetPosition')}
                    </button>
                  </div>
                </div>
              )
            ) : bg.kind === 'color' ? (
              <div className="flex items-center gap-3">
                <input
                  type="color"
                  value={bg.color}
                  onChange={(e) =>
                    onChange(setAi(spec, { remove_bg: { background: { kind: 'color', color: e.target.value } } }))
                  }
                  className="h-9 w-12 bg-transparent border border-[rgb(97,104,117)] rounded-comfortable cursor-pointer"
                />
                <span className="text-xs text-text-helper tabular-nums">{bg.color}</span>
              </div>
            ) : (
              <Slider
                label={t('blurRadius')}
                value={bg.radius}
                min={5}
                max={60}
                step={1}
                def={25}
                format={(v) => `${v}`}
                onChange={(v) =>
                  onChange(setAi(spec, { remove_bg: { background: { kind: 'blur', radius: v } } }))
                }
              />
            )}
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <Toggle
          label={t('rimGlow')}
          hint={
            t('rimGlowHint') + (missing('glow') ? unavailable : '')
          }
          checked={!!ai.glow}
          onChange={(on) =>
            onChange(
              on
                ? setAi(spec, { glow: { color: '#ffb43c', intensity: 0.8, size: 18 } })
                : setAi(spec, {}, 'glow'),
            )
          }
        />
        {ai.glow && (
          <>
            <div className="flex items-center gap-3">
              <input
                type="color"
                value={ai.glow.color}
                onChange={(e) => onChange(setAi(spec, { glow: { ...ai.glow!, color: e.target.value } }))}
                className="h-9 w-12 bg-transparent border border-[rgb(97,104,117)] rounded-comfortable cursor-pointer"
              />
              <span className="text-xs text-text-helper tabular-nums">{ai.glow.color}</span>
            </div>
            <Slider
              label={t('glowIntensity')}
              value={ai.glow.intensity}
              min={0.05}
              max={1}
              step={0.01}
              def={0.8}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onChange(setAi(spec, { glow: { ...ai.glow!, intensity: v } }))}
            />
            <Slider
              label={t('glowSize')}
              value={ai.glow.size}
              min={2}
              max={60}
              step={1}
              def={18}
              format={(v) => `${v}`}
              onChange={(v) => onChange(setAi(spec, { glow: { ...ai.glow!, size: v } }))}
            />
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <Toggle
          label={t('relight')}
          hint={
            t('relightHint') +
            (missing('relight') ? unavailable : '')
          }
          checked={!!ai.relight}
          onChange={(on) =>
            onChange(
              on
                ? setAi(spec, { relight: { direction: 'left', intensity: 0.6, warmth: 0 } })
                : setAi(spec, {}, 'relight'),
            )
          }
        />
        {ai.relight && (
          <>
            <Select
              label={t('lightDirection')}
              value={ai.relight.direction}
              onChange={(v) => onChange(setAi(spec, { relight: { ...ai.relight!, direction: v as RelightDirection } }))}
              options={[
                { value: 'left', label: t('directions.left') },
                { value: 'right', label: t('directions.right') },
                { value: 'top', label: t('directions.top') },
                { value: 'bottom', label: t('directions.bottom') },
                { value: 'front', label: t('directions.front') },
              ]}
            />
            <Slider
              label={t('intensity')}
              value={ai.relight.intensity}
              min={0}
              max={1}
              step={0.01}
              def={0.6}
              onChange={(v) => onChange(setAi(spec, { relight: { ...ai.relight!, intensity: v } }))}
            />
            <Slider
              label={t('warmth')}
              value={ai.relight.warmth}
              min={-1}
              max={1}
              step={0.01}
              def={0}
              onChange={(v) => onChange(setAi(spec, { relight: { ...ai.relight!, warmth: v } }))}
            />
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <Toggle
          label={t('autoCaptions')}
          hint={
            t('autoCaptionsHint') +
            (missing('captions') ? unavailable : '')
          }
          checked={!!ai.captions}
          onChange={(on) =>
            onChange(
              on
                ? setAi(spec, { captions: { language: 'auto', style: 'bold' } })
                : setAi(spec, {}, 'captions'),
            )
          }
        />
        {ai.captions && (
          <div className="grid grid-cols-2 gap-3">
            <Select
              label={t('style')}
              value={ai.captions.style}
              onChange={(v) => onChange(setAi(spec, { captions: { ...ai.captions!, style: v as CaptionStyle } }))}
              options={[
                { value: 'classic', label: t('captionStyles.classic') },
                { value: 'bold', label: t('captionStyles.bold') },
                { value: 'karaoke', label: t('captionStyles.karaoke') },
              ]}
            />
            <Select
              label={t('language')}
              value={ai.captions.language}
              onChange={(v) => onChange(setAi(spec, { captions: { ...ai.captions!, language: v } }))}
              options={LANGS.map((l) => ({ value: l, label: t(`languages.${l}`) }))}
            />
          </div>
        )}
      </section>
    </div>
  );
}
