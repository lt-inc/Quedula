'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Schedule } from '@/lib/api';
import { apiGet, apiDelete } from '@/lib/api';
import { useFormatters } from '@/lib/useFormatters';
import { usePrivacyLabel } from '@/lib/privacy';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Spinner from '@/components/ui/Spinner';

interface ScheduleListProps {
  limit?: number;
  refreshKey?: number;
}

function requestedPrivacy(s: Schedule): string {
  return s.platform === 'youtube' ? s.youtube_privacy ?? '' : s.privacy_level;
}

export default function ScheduleList({ limit, refreshKey }: ScheduleListProps) {
  const t = useTranslations('scheduleList');
  const privacyLabel = usePrivacyLabel();
  const { formatDate } = useFormatters();
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState<string | null>(null);

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  useEffect(() => {
    // Only poll if there are active schedules
    const hasActive = schedules.some(s => s.status === 'pending' || s.status === 'publishing');
    if (!hasActive || loading) return;

    const interval = setInterval(async () => {
      try {
        const data = await apiGet<Schedule[]>('/schedules');
        setSchedules(limit ? data.slice(0, limit) : data);
      } catch {
        // silent — don't overwrite existing data on poll failure
      }
    }, 15000); // 15 seconds

    return () => clearInterval(interval);
  }, [schedules, limit, loading]);

  async function load() {
    setLoading(true);
    try {
      const data = await apiGet<Schedule[]>('/schedules');
      setSchedules(limit ? data.slice(0, limit) : data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleCancel(id: string) {
    if (!confirm(t('cancelConfirm'))) return;
    setCancelling(id);
    try {
      await apiDelete(`/schedules/${id}`);
      setSchedules((prev) => prev.filter((s) => s.id !== id));
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setCancelling(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10">
        <Spinner size={20} color="#656a76" />
      </div>
    );
  }

  if (error) {
    return <p className="text-sm text-[#f87171] py-4">{error}</p>;
  }

  if (schedules.length === 0) {
    return (
      <p className="text-sm text-text-helper py-4">
        {t.rich('empty', {
          link: (chunks) => <a href="/schedule" className="text-link-blue hover:underline">{chunks}</a>,
        })}
      </p>
    );
  }

  return (
    <div className="space-y-0">
      {schedules.map((s) => (
        <div
          key={s.id}
          className="flex items-center gap-4 py-3 border-b border-border-subtle last:border-0"
        >
          {/* Info */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-medium text-text-light truncate">
                {s.video_title}
              </span>
              <Badge status={s.status} platform={s.platform} />
            </div>
            <div className="flex items-center gap-3 mt-1 flex-wrap">
              <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded-subtle border border-border-subtle text-text-helper">
                {s.platform === 'youtube' ? 'YouTube' : 'TikTok'}
              </span>
              <span className="text-xs text-text-helper">
                {s.platform === 'youtube' ? s.account_username : `@${s.account_username}`}
              </span>
              <span className="text-xs text-[#404450]">{formatDate(s.scheduled_at)}</span>
              <span className="text-xs text-[#404450]">{privacyLabel(requestedPrivacy(s))}</span>
              {s.platform === 'youtube' && s.youtube_privacy_actual && s.youtube_privacy_actual !== s.youtube_privacy && (
                <span className="text-xs text-[#fbbf24]" title={t('privacyActualHint')}>
                  {t('privacyActual', { privacy: privacyLabel(s.youtube_privacy_actual) })}
                </span>
              )}
              {s.platform === 'youtube' && s.youtube_url && (
                <a
                  href={s.youtube_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-link-blue hover:underline"
                >
                  {t('openOnYoutube')}
                </a>
              )}
            </div>
            {s.status === 'publishing' && (
              <p className="text-xs text-text-helper mt-1">
                {s.platform === 'youtube' ? t('processingYoutube') : t('processingTiktok')}
              </p>
            )}
            {s.error_message && (
              <p
                className={`text-xs mt-1 ${s.status === 'unconfirmed' ? 'text-[#fbbf24]' : 'text-[#f87171]'}`}
                title={s.error_message}
              >
                {s.error_message}
              </p>
            )}
          </div>

          {/* Cancel */}
          {(s.status === 'pending' || s.status === 'paused') && (
            <Button
              variant="danger"
              size="sm"
              loading={cancelling === s.id}
              onClick={() => handleCancel(s.id)}
            >
              {t('cancel')}
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
