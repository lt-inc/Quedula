'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Card, { CardHeader } from '@/components/ui/Card';
import type { EditJob, JobStatus } from '@/lib/api';
import { describeSpec, formatCost, jobIsActive } from '@/lib/editor';

const BADGE: Record<JobStatus, { status: 'pending' | 'publishing' | 'published' | 'failed' }> = {
  queued: { status: 'pending' },
  running: { status: 'publishing' },
  done: { status: 'published' },
  failed: { status: 'failed' },
  cancelled: { status: 'pending' },
};

interface Props {
  jobs: EditJob[];
  error?: string;
  onDelete: (id: string) => void;
}

export default function JobsPanel({ jobs, error, onDelete }: Props) {
  const t = useTranslations('editor.jobs');
  const te = useTranslations('editor');
  const locale = useLocale();
  const formatDateShort = (iso: string) =>
    new Date(iso).toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  return (
    <Card padding="lg">
      <CardHeader title={t('title')} description={t('description')} />
      {error && <p className="text-xs text-[#f87171] mb-3">{error}</p>}
      {jobs.length === 0 ? (
        <p className="text-sm text-text-helper">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-[rgba(178,182,189,0.15)]">
          {jobs.map((job) => {
            const b = BADGE[job.status] ?? BADGE.queued;
            const active = jobIsActive(job);
            const ops = describeSpec(job.spec, te);
            return (
              <li key={job.id} className="py-3 first:pt-0 last:pb-0 flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-text-light truncate">{job.title}</p>
                    <p className="text-xs text-text-helper mt-0.5">
                      {formatDateShort(job.created_at)}
                      {ops.length > 0 && ` · ${ops.join(', ')}`}
                      {job.cost_usd > 0 && (
                        <span className="tabular-nums" title={t('costTitle')}>
                          {' · ' + formatCost(job.cost_usd)}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge status={b.status} label={t(`status.${job.status in BADGE ? job.status : 'queued'}`)} />
                  </div>
                </div>

                {active && (
                  <div className="flex flex-col gap-1">
                    <div className="h-1 rounded-full bg-[rgba(178,182,189,0.15)] overflow-hidden">
                      <div
                        className="h-full bg-action-blue transition-all duration-300"
                        style={{ width: `${Math.max(2, Math.min(100, job.progress))}%` }}
                      />
                    </div>
                    <p className="text-xs text-text-helper">
                      {job.message || (job.status === 'queued' ? t('waiting') : t('working'))} ·{' '}
                      {Math.round(job.progress)}%
                    </p>
                  </div>
                )}

                {job.status === 'failed' && job.error && (
                  <p className="text-xs text-[#f87171] break-words">{job.error}</p>
                )}

                <div className="flex items-center gap-2">
                  {job.status === 'done' && job.output_video_id && (
                    <Link
                      href="/schedule"
                      className="text-xs px-3 py-2 rounded-standard border border-border-subtle text-text-secondary hover:text-text-light hover:border-[rgba(178,182,189,0.65)] transition-colors"
                    >
                      {t('openInSchedule')}
                    </Link>
                  )}
                  <Button size="sm" variant="danger" onClick={() => onDelete(job.id)}>
                    {active ? t('cancel') : t('delete')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
