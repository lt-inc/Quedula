'use client';

import { useState } from 'react';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { planEdit, type EditSpec, type Look } from '@/lib/api';
import { cleanSpec, formatCost } from '@/lib/editor';
import { SaveLook } from './Looks';

const EXAMPLES = [
  'Cinematic teal & orange look',
  'Warm golden hour, soft vignette',
  'Cut the silences and normalize the sound',
  'Make it vertical, crisp and punchy',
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
        label="Describe the edit"
        placeholder="e.g. make it look like a moody night film, cut the pauses"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        disabled={!enabled || loading}
        hint={
          enabled
            ? 'The AI fills in the controls on the other tabs: review and tweak them before rendering.'
            : 'The AI planner is not configured on the server (OPENROUTER_API_KEY).'
        }
      />
      <div className="flex flex-wrap gap-1.5">
        {EXAMPLES.map((ex) => (
          <button
            key={ex}
            type="button"
            disabled={!enabled || loading}
            onClick={() => setPrompt(ex)}
            className="text-xs px-2.5 py-1 rounded-standard border border-border-subtle text-text-helper hover:text-text-secondary hover:border-[rgba(178,182,189,0.65)] transition-colors disabled:opacity-50"
          >
            {ex}
          </button>
        ))}
      </div>
      <div>
        <Button onClick={apply} loading={loading} disabled={!enabled || disabled || !prompt.trim()}>
          Apply
        </Button>
      </div>
      {error && <p className="text-xs text-[#f87171]">{error}</p>}
      {cost && cost.last > 0 && (
        <p className="text-xs text-text-helper tabular-nums">
          AI cost: {formatCost(cost.last)} for this request
          {cost.pending > cost.last ? ' \u00b7 ' + formatCost(cost.pending) + ' for this video so far' : ''}
        </p>
      )}
      {spec.custom && (
        <div className="flex items-start justify-between gap-3 rounded-comfortable border border-border-subtle bg-surface-darkest p-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-text-light">Custom effect written by the AI</p>
            <p className="mt-0.5 text-xs text-text-helper break-words">
              {spec.custom.description || 'ffmpeg filter chain'}
            </p>
            <SaveLook spec={spec} onSaved={onLookSaved} className="mt-2" />
            <details className="mt-1">
              <summary className="cursor-pointer text-xs text-text-helper">Show filter</summary>
              <code className="mt-1 block break-all text-[11px] text-text-secondary">{spec.custom.vf}</code>
            </details>
          </div>
          <button
            type="button"
            onClick={() => onApply({ ...spec, custom: undefined })}
            className="shrink-0 text-xs px-2.5 py-1 rounded-standard border border-border-subtle text-text-helper hover:text-text-secondary hover:border-[rgba(178,182,189,0.65)]"
          >
            Remove
          </button>
        </div>
      )}
      {explanation && (
        <p className="text-sm text-text-secondary bg-surface-darkest border border-border-subtle rounded-comfortable p-3 leading-relaxed">
          {explanation}
        </p>
      )}
    </div>
  );
}
