'use client';

import { useEffect, useState } from 'react';
import type { Account, Video } from '@/lib/api';
import { apiGet, apiPost } from '@/lib/api';
import { toLocalDatetimeInput } from '@/lib/utils';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Spinner from '@/components/ui/Spinner';

type Privacy = 'PUBLIC_TO_EVERYONE' | 'MUTUAL_FOLLOW_FRIENDS' | 'SELF_ONLY';

const PRIVACY_LABELS: Record<Privacy, string> = {
  PUBLIC_TO_EVERYONE: 'Public',
  MUTUAL_FOLLOW_FRIENDS: 'Mutual followers',
  SELF_ONLY: 'Private (only me)',
};

interface ScheduleFormProps {
  preselectedVideoId?: string;
  onScheduled?: () => void;
}

export default function ScheduleForm({ preselectedVideoId, onScheduled }: ScheduleFormProps) {

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  const [videoId, setVideoId] = useState(preselectedVideoId ?? '');
  const [accountId, setAccountId] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [minAt, setMinAt] = useState('');
  const [privacy, setPrivacy] = useState<Privacy>('PUBLIC_TO_EVERYONE');
  const [disableComment, setDisableComment] = useState(false);
  const [disableDuet, setDisableDuet] = useState(false);
  const [disableStitch, setDisableStitch] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const nowStr = toLocalDatetimeInput();
    setScheduledAt(nowStr);
    setMinAt(nowStr);
  }, []);

  useEffect(() => {
    Promise.all([apiGet<Account[]>('/accounts'), apiGet<Video[]>('/videos')])
      .then(([accs, vids]) => {
        setAccounts(accs);
        setVideos(vids);
        if (accs.length === 1) setAccountId(accs[0].id);
        if (!preselectedVideoId && vids.length === 1) setVideoId(vids[0].id);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoadingData(false));
  }, [preselectedVideoId]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!videoId) { setError('Select a video.'); return; }
    if (!accountId) { setError('Select an account.'); return; }

    setError('');
    setSubmitting(true);

    try {
      await apiPost('/schedules', {
        video_id: videoId,
        account_id: accountId,
        scheduled_at: new Date(scheduledAt).toISOString(),
        privacy_level: privacy,
        disable_comment: disableComment,
        disable_duet: disableDuet,
        disable_stitch: disableStitch,
      });
      setScheduledAt(toLocalDatetimeInput());
      if (onScheduled) onScheduled();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  if (loadingData) {
    return (
      <div className="flex items-center justify-center py-12">
        <Spinner size={20} color="#656a76" />
      </div>
    );
  }

  const selectBase =
    'w-full bg-surface-darkest text-text-light text-sm border border-[rgb(97,104,117)] rounded-comfortable px-[11px] py-[11px] outline-none focus:border-action-blue transition-colors duration-150 appearance-none cursor-pointer';

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Video select */}
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-text-secondary tracking-wide">
          Video <span className="text-[#f05252]">*</span>
        </label>
        {videos.length === 0 ? (
          <p className="text-sm text-text-helper">
            No videos available. <a href="/upload" className="text-link-blue hover:underline">Upload one first</a>.
          </p>
        ) : (
          <select
            value={videoId}
            onChange={(e) => setVideoId(e.target.value)}
            required
            className={selectBase}
          >
            <option value="">-- Select video --</option>
            {videos.map((v) => (
              <option key={v.id} value={v.id}>{v.title}</option>
            ))}
          </select>
        )}
      </div>

      {/* Account select */}
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-text-secondary tracking-wide">
          TikTok Account <span className="text-[#f05252]">*</span>
        </label>
        {accounts.length === 0 ? (
          <p className="text-sm text-text-helper">
            No accounts connected. <a href="/api/auth/tiktok" className="text-link-blue hover:underline">Connect one first</a>.
          </p>
        ) : (
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            required
            className={selectBase}
          >
            <option value="">-- Select account --</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>@{a.tiktok_username}</option>
            ))}
          </select>
        )}
      </div>

      {/* Scheduled at */}
      <Input
        type="datetime-local"
        label="Scheduled Time"
        value={scheduledAt}
        onChange={(e) => setScheduledAt(e.target.value)}
        min={minAt}
        required
      />

      {/* Privacy */}
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-text-secondary tracking-wide">Privacy</label>
        <select
          value={privacy}
          onChange={(e) => setPrivacy(e.target.value as Privacy)}
          className={selectBase}
        >
          {(Object.keys(PRIVACY_LABELS) as Privacy[]).map((k) => (
            <option key={k} value={k}>{PRIVACY_LABELS[k]}</option>
          ))}
        </select>
      </div>

      {/* Checkboxes */}
      <div className="space-y-2.5">
        <p className="text-xs font-medium text-text-secondary tracking-wide">Interaction Settings</p>
        {([
          ['disableComment', disableComment, setDisableComment, 'Disable Comments'],
          ['disableDuet', disableDuet, setDisableDuet, 'Disable Duet'],
          ['disableStitch', disableStitch, setDisableStitch, 'Disable Stitch'],
        ] as const).map(([key, checked, setter, label]) => (
          <label key={key} className="flex items-center gap-2.5 cursor-pointer group">
            <div className="relative w-4 h-4 shrink-0">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => setter(e.target.checked)}
                className="peer sr-only"
              />
              <div className="w-4 h-4 rounded-subtle border border-[rgb(97,104,117)] bg-surface-darkest peer-checked:bg-action-blue peer-checked:border-action-blue transition-colors" />
              <svg
                className="absolute inset-0 m-auto w-2.5 h-2.5 text-white opacity-0 peer-checked:opacity-100 transition-opacity pointer-events-none"
                viewBox="0 0 10 10" fill="none"
              >
                <path d="M2 5l2.5 2.5L8 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <span className="text-sm text-text-secondary group-hover:text-text-light transition-colors">{label}</span>
          </label>
        ))}
      </div>

      {error && (
        <p className="text-sm text-[#f87171] bg-[rgba(240,82,82,0.08)] border border-[rgba(240,82,82,0.2)] rounded-standard px-3 py-2">
          {error}
        </p>
      )}

      <Button type="submit" loading={submitting}>
        Schedule Post
      </Button>
    </form>
  );
}
