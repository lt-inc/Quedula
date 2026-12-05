'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import EmptyState from '@/components/ui/EmptyState';
import HelpTip from '@/components/ui/HelpTip';
import Meter from '@/components/ui/Meter';
import { SkeletonRows } from '@/components/ui/Skeleton';
import type { EditJob, JobStatus } from '@/lib/api';
import { describeSpec, formatCost, jobIsActive } from '@/lib/editor';
import { cn } from '@/lib/utils';

type BadgeStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'cancelled';

const BADGE: Record<JobStatus, BadgeStatus> = {
  queued: 'pending',
  running: 'publishing',
  done: 'published',
  failed: 'failed',
  cancelled: 'cancelled',
};

type Stage = EditJob['stage'];

/** The stages this job goes through: empty ones are skipped by the backend (EDITOR.md). */
function stagesOf(job: EditJob): Stage[] {
  const s = job.spec ?? {};
  const out: Stage[] = [];
  if (s.trim || s.cut_silence || s.speed || s.reframe || s.denoise) out.push('pre');
  if (s.ai && Object.keys(s.ai).length) out.push('gpu');
  out.push('post');
  if (!out.includes(job.stage)) out.push(job.stage);
  const order: Stage[] = ['pre', 'gpu', 'post'];
  return order.filter((x) => out.includes(x));
}

interface Props {
  jobs: EditJob[];
  loading?: boolean;
  error?: string;
  onReload: () => void;
  /** Cancels (if running) and removes the job; resolves when done. */
  onDelete: (id: string) => Promise<void>;
  /** Queues the same edit again. */
  onRetry: (job: EditJob) => Promise<void>;
}

export default function JobsPanel({ jobs, loading, error, onReload, onDelete, onRetry }: Props) {
  const t = useTranslations('editor.jobs');
  const te = useTranslations('editor');
  const tu = useTranslations('ui');
  const locale = useLocale();
  const [pending, setPending] = useState<EditJob | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);

  const formatDateShort = (iso: string) =>
    new Date(iso).toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  const pendingActive = pending ? jobIsActive(pending) : false;

  async function confirmDelete() {
    if (!pending) return;
    setDeleting(true);
    try {
      await onDelete(pending.id);
    } finally {
      setDeleting(false);
      setPending(null);
    }
  }

  async function retry(job: EditJob) {
    setRetrying(job.id);
    try {
      await onRetry(job);
    } finally {
      setRetrying(null);
    }
  }

  return (
    <Card padding="lg" as="section">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg text-ink">
            {t('title')}
            <HelpTip>{t('stagesHelp')}</HelpTip>
          </h2>
          <p className="text-sm text-muted mt-1">{t('description')}</p>
        </div>
      </div>

      {error && (
        <div className="flex flex-wrap items-center gap-3 mb-4" role="alert">
          <p className="text-sm text-error">{error}</p>
          <Button size="sm" variant="secondary" onClick={onReload}>
            {tu('retry')}
          </Button>
        </div>
      )}

      {loading && jobs.length === 0 ? (
        <SkeletonRows rows={2} />
      ) : jobs.length === 0 ? (
        !error && <EmptyState compact title={t('empty')} body={t('emptyBody')} />
      ) : (
        <ul className="flex flex-col divide-y divide-rule">
          {jobs.map((job) => {
            const status = job.status in BADGE ? job.status : 'queued';
            const active = jobIsActive(job);
            const ops = describeSpec(job.spec, te);
            const stages = stagesOf(job);
            const current = stages.indexOf(job.stage);
            return (
              <li key={job.id} className="py-4 first:pt-0 last:pb-0 flex flex-col gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm text-ink truncate">{job.title}</h3>
                    <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted mt-1">
                      <span className="tabular-nums">{formatDateShort(job.created_at)}</span>
                      {ops.length > 0 && <span>{ops.join(', ')}</span>}
                      {job.cost_usd > 0 && (
                        <span className="tabular-nums" title={t('costTitle')}>
                          {formatCost(job.cost_usd)}
                        </span>
                      )}
                    </p>
                  </div>
                  <Badge status={BADGE[status]} label={t(`status.${status}`)} className="shrink-0" />
                </div>

                {active && (
                  <div className="flex flex-col gap-2">
                    <Meter value={job.progress} label={t('progress')} />
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
                      {job.status === 'running' ? (
                        <ol className="flex flex-wrap items-center gap-x-3" aria-label={t('stagesLabel')}>
                          {stages.map((s, i) => (
                            <li
                              key={s}
                              aria-current={i === current ? 'step' : undefined}
                              className={cn(i === current ? 'text-ink font-medium' : i < current ? 'text-ink-2' : 'text-muted')}
                            >
                              {t(`stages.${s}`)}
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <span className="text-muted">{t('waiting')}</span>
                      )}
                      <span className="flex items-center gap-3 text-muted">
                        {job.status === 'running' && <span>{job.message || t('working')}</span>}
                        <span className="tabular-nums text-ink-2">{Math.round(job.progress)}%</span>
                      </span>
                    </div>
                  </div>
                )}

                {job.status === 'failed' && job.error && (
                  <p className="text-xs text-error break-words">{job.error}</p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {job.status === 'done' && job.output_video_id && (
                    <Button
                      size="sm"
                      variant="secondary"
                      href={`/schedule?video=${encodeURIComponent(job.output_video_id)}`}
                    >
                      {t('openInSchedule')}
                    </Button>
                  )}
                  {job.status === 'failed' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={retrying === job.id}
                      onClick={() => void retry(job)}
                    >
                      {t('retry')}
                    </Button>
                  )}
                  <Button size="sm" variant="danger" onClick={() => setPending(job)}>
                    {active ? t('cancel') : t('delete')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={!!pending}
        tone="danger"
        loading={deleting}
        title={pendingActive ? t('cancelTitle') : t('deleteTitle')}
        body={pendingActive ? t('cancelBody') : t('deleteBody')}
        confirmLabel={pendingActive ? t('cancelConfirm') : t('delete')}
        cancelLabel={t('keep')}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPending(null)}
      />
    </Card>
  );
}
