'use client';

import { useEffect, useState } from 'react';
import type { Account, Video } from '@/lib/api';
import { apiGet, apiPost } from '@/lib/api';
import { toLocalDatetimeInput } from '@/lib/utils';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Spinner from '@/components/ui/Spinner';

const PRIVACY_LABELS: Record<string, string> = {
  PUBLIC_TO_EVERYONE: 'Public',
  MUTUAL_FOLLOW_FRIENDS: 'Mutual followers',
  FOLLOWER_OF_CREATOR: 'Followers',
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
  const [privacy, setPrivacy] = useState('');

  // Interaction settings — track "allow" (true = allow, false = disallow)
  const [allowComment, setAllowComment] = useState(false);
  const [allowDuet, setAllowDuet] = useState(false);
  const [allowStitch, setAllowStitch] = useState(false);

  // Commercial content disclosure
  const [commercialToggle, setCommercialToggle] = useState(false);
  const [brandOrganic, setBrandOrganic] = useState(false);
  const [brandContent, setBrandContent] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Derive selected account from accountId
  const selectedAccount = accounts.find((a) => a.id === accountId) || null;

  // Per-account forced restrictions
  const commentForced = selectedAccount?.comment_disabled ?? false;
  const duetForced = selectedAccount?.duet_disabled ?? false;
  const stitchForced = selectedAccount?.stitch_disabled ?? false;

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

  // When accountId changes, reset privacy if it's no longer in the new account's options
  useEffect(() => {
    if (!selectedAccount) return;
    const options = selectedAccount.privacy_level_options?.options ?? [];
    if (privacy && !options.includes(privacy)) {
      setPrivacy('');
    }
  }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  // When brandContent is enabled and current privacy is SELF_ONLY, clear privacy
  useEffect(() => {
    if (brandContent && privacy === 'SELF_ONLY') {
      setPrivacy('');
    }
  }, [brandContent, privacy]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!videoId) { setError('Select a video.'); return; }
    if (!accountId) { setError('Select an account.'); return; }
    if (!privacy) { setError('Select a privacy level.'); return; }
    if (commercialToggle && !brandOrganic && !brandContent) {
      setError('Select at least one commercial content option.');
      return;
    }

    setError('');
    setSubmitting(true);

    try {
      await apiPost('/schedules', {
        video_id: videoId,
        account_id: accountId,
        scheduled_at: new Date(scheduledAt).toISOString(),
        privacy_level: privacy,
        disable_comments: commentForced ? true : !allowComment,
        disable_duet: duetForced ? true : !allowDuet,
        disable_stitch: stitchForced ? true : !allowStitch,
        brand_content_toggle: brandContent,
        brand_organic_toggle: brandOrganic,
      });
      setScheduledAt(toLocalDatetimeInput());
      setPrivacy('');
      setAllowComment(false);
      setAllowDuet(false);
      setAllowStitch(false);
      setCommercialToggle(false);
      setBrandOrganic(false);
      setBrandContent(false);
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

      {/* Privacy — dynamic options from selected account */}
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-text-secondary tracking-wide">
          Privacy <span className="text-[#f05252]">*</span>
        </label>
        <select
          value={privacy}
          onChange={(e) => setPrivacy(e.target.value)}
          required
          className={selectBase}
        >
          <option value="">-- Select privacy --</option>
          {(selectedAccount?.privacy_level_options?.options || []).map((opt) => (
            <option key={opt} value={opt} disabled={opt === 'SELF_ONLY' && brandContent}>
              {PRIVACY_LABELS[opt] || opt}
              {opt === 'SELF_ONLY' && brandContent ? ' (unavailable for branded content)' : ''}
            </option>
          ))}
        </select>
      </div>

      {/* Interaction settings */}
      <div className="space-y-2.5">
        <p className="text-xs font-medium text-text-secondary tracking-wide">Interaction Settings</p>
        {([
          ['allowComment', allowComment, setAllowComment, 'Allow Comments', commentForced],
          ['allowDuet', allowDuet, setAllowDuet, 'Allow Duet', duetForced],
          ['allowStitch', allowStitch, setAllowStitch, 'Allow Stitch', stitchForced],
        ] as const).map(([key, checked, setter, label, forced]) => (
          <label
            key={key}
            className={`flex items-center gap-2.5 cursor-pointer group ${forced ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            <div className="relative w-4 h-4 shrink-0">
              <input
                type="checkbox"
                checked={forced ? false : checked}
                onChange={(e) => !forced && setter(e.target.checked)}
                disabled={forced}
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
            <span className="text-sm text-text-secondary group-hover:text-text-light transition-colors">
              {label}{forced ? ' (disabled by creator)' : ''}
            </span>
          </label>
        ))}
      </div>

      {/* Commercial content disclosure */}
      <div className="space-y-3">
        <label className="flex items-center gap-2.5 cursor-pointer group">
          <div className="relative w-4 h-4 shrink-0">
            <input
              type="checkbox"
              checked={commercialToggle}
              onChange={(e) => {
                setCommercialToggle(e.target.checked);
                if (!e.target.checked) {
                  setBrandOrganic(false);
                  setBrandContent(false);
                }
              }}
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
          <span className="text-sm text-text-secondary group-hover:text-text-light transition-colors">
            Content promotes a brand or business
          </span>
        </label>

        {commercialToggle && (
          <div className="ml-6 space-y-2.5">
            {/* Your Brand */}
            <label className="flex items-center gap-2.5 cursor-pointer group">
              <div className="relative w-4 h-4 shrink-0">
                <input
                  type="checkbox"
                  checked={brandOrganic}
                  onChange={(e) => setBrandOrganic(e.target.checked)}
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
              <span className="text-sm text-text-secondary group-hover:text-text-light transition-colors">
                Your Brand
              </span>
            </label>

            {/* Branded Content */}
            <label className="flex items-center gap-2.5 cursor-pointer group">
              <div className="relative w-4 h-4 shrink-0">
                <input
                  type="checkbox"
                  checked={brandContent}
                  onChange={(e) => setBrandContent(e.target.checked)}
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
              <span className="text-sm text-text-secondary group-hover:text-text-light transition-colors">
                Branded Content
              </span>
            </label>

            {/* Contextual labels */}
            {brandOrganic && !brandContent && (
              <p className="text-xs text-[#f59e0b]">Your video will be labeled as &apos;Promotional content&apos;</p>
            )}
            {brandContent && (
              <p className="text-xs text-[#f59e0b]">Your video will be labeled as &apos;Paid partnership&apos;</p>
            )}

            {/* Warning if neither selected */}
            {!brandOrganic && !brandContent && (
              <p className="text-xs text-[#f87171]">Select at least one option to proceed with publishing.</p>
            )}
          </div>
        )}
      </div>

      {error && (
        <p className="text-sm text-[#f87171] bg-[rgba(240,82,82,0.08)] border border-[rgba(240,82,82,0.2)] rounded-standard px-3 py-2">
          {error}
        </p>
      )}

      {/* TikTok compliance declaration */}
      <p className="text-xs text-text-helper leading-relaxed">
        By posting, you agree to TikTok&apos;s{' '}
        {commercialToggle && brandContent ? (
          <>
            <a
              href="https://www.tiktok.com/legal/page/global/bc-policy/en"
              target="_blank"
              rel="noopener noreferrer"
              className="text-link-blue hover:underline"
            >
              Branded Content Policy
            </a>
            {' '}and{' '}
          </>
        ) : null}
        <a
          href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
          target="_blank"
          rel="noopener noreferrer"
          className="text-link-blue hover:underline"
        >
          Music Usage Confirmation
        </a>
        .
      </p>

      <Button type="submit" loading={submitting}>
        Schedule Post
      </Button>
    </form>
  );
}
