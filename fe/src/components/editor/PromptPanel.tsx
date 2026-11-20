'use client';

import { useState } from 'react';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { planEdit, type EditSpec } from '@/lib/api';
import { cleanSpec } from '@/lib/editor';

const EXAMPLES = [
  'Cinematic teal & orange look',
  'Warm golden hour, soft vignette',
  'Cut the silences and normalize the sound',
  'Make it vertical, crisp and punchy',
];

interface Props {
  spec: EditSpec;
  enabled: boolean;
  disabled?: boolean;
  onApply: (spec: EditSpec) => void;
}

export default function PromptPanel({ spec, enabled, disabled, onApply }: Props) {
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [explanation, setExplanation] = useState('');

  async function apply() {
    if (!prompt.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await planEdit(prompt.trim(), cleanSpec(spec));
      onApply(res.spec ?? {});
      setExplanation(res.explanation ?? '');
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
      {explanation && (
        <p className="text-sm text-text-secondary bg-surface-darkest border border-border-subtle rounded-comfortable p-3 leading-relaxed">
          {explanation}
        </p>
      )}
    </div>
  );
}
