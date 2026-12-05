'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { planEdit, type EditSpec, type Look } from '@/lib/api';
import { cleanSpec, formatCost } from '@/lib/editor';
import { SaveLook } from './Looks';

// Prompt payloads stay in English (sent to the AI planner); only the chip labels are translated.
const EXAMPLES: { id: string; prompt: string }[] = [
  { id: 'cinematic', prompt: 'Cinematic teal & orange look' },
  { id: 'goldenHour', prompt: 'Warm golden hour, soft vignette' },
  { id: 'silences', prompt: 'Cut the silences and normalize the sound' },
  { id: 'vertical', prompt: 'Make it vertical, crisp and punchy' },
];

interface Props {
  spec: EditSpec;
  videoId?: string;
  onLookSaved: (look: Look) => void;
  enabled: boolean;
  disabled?: boolean;
  onApply: (spec: EditSpec) => void;
}

export default function PromptPanel({ spec, videoId, onLookSaved, enabled, disabled, onApply }: Props) {
  const t = useTranslations('editor.prompt');
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [explanation, setExplanation] = useState('');
  const [cost, setCost] = useState<{ last: number; pending: number } | null>(null);

  async function apply() {
    if (!prompt.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await planEdit(prompt.trim(), cleanSpec(spec), videoId);
      onApply(res.spec ?? {});
      setExplanation(res.explanation ?? '');
      setCost({ last: res.cost_usd ?? 0, pending: res.pending_cost_usd ?? 0 });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Input
        multiline
        rows={4}
        label={t('describe')}
        placeholder={t('placeholder')}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        disabled={!enabled || loading}
        hint={
          enabled
            ? t('hintEnabled')
            : t('hintDisabled')
        }
      />
      <div className="flex flex-wrap gap-1.5">
        {EXAMPLES.map((ex) => (
          <button
            key={ex.id}
            type="button"
            disabled={!enabled || loading}
            onClick={() => setPrompt(ex.prompt)}
            className="h-8 px-3 text-xs border border-rule-2 text-ink-2 hover:text-ink hover:bg-paper-3 transition-colors duration-micro disabled:opacity-50 disabled:pointer-events-none"
          >
            {t(`examples.${ex.id}`)}
          </button>
        ))}
      </div>
      <div>
        <Button
          variant="secondary"
          onClick={apply}
          loading={loading}
          disabled={!enabled || disabled || !prompt.trim()}
        >
          {t('apply')}
        </Button>
      </div>
      {error && (
        <p className="text-xs text-error" role="alert">
          {error}
        </p>
      )}
      {cost && cost.last > 0 && (
        <p className="flex flex-wrap gap-x-3 text-xs text-muted tabular-nums">
          <span>{t('costRequest', { cost: formatCost(cost.last) })}</span>
          {cost.pending > cost.last && <span>{t('costVideo', { cost: formatCost(cost.pending) })}</span>}
        </p>
      )}
      {spec.custom && (
        <div className="flex items-start justify-between gap-3 border-t border-rule pt-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{t('customTitle')}</p>
            <p className="mt-0.5 text-xs text-muted break-words">{spec.custom.description || t('filterChain')}</p>
            <SaveLook spec={spec} onSaved={onLookSaved} className="mt-2" />
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-muted hover:text-ink transition-colors duration-micro">
                {t('showFilter')}
              </summary>
              <code className="mt-1 block break-all text-xs text-ink-2">{spec.custom.vf}</code>
            </details>
          </div>
          <Button size="sm" variant="ghost" onClick={() => onApply({ ...spec, custom: undefined })}>
            {t('remove')}
          </Button>
        </div>
      )}
      {explanation && <p className="border-t border-rule pt-3 text-sm text-ink-2 leading-relaxed">{explanation}</p>}
    </div>
  );
}
