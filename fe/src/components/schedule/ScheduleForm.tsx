'use client';

import { useEffect, useState } from 'react';
import type { Account, Video } from '@/lib/api';
import { apiGet, apiPost, getVideoPreviewUrl, updateVideo } from '@/lib/api';
import { toLocalDatetimeInput } from '@/lib/utils';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Spinner from '@/components/ui/Spinner';

const PRIVACY_LABELS: Record<string, string> = {
  PUBLIC_TO_EVERYONE: 'Public',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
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
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hashtags, setHashtags] = useState('');

  // Interaction settings — track "allow" (true = allow, false = disallow)
  const [allowComment, setAllowComment] = useState(false);
  const [allowDuet, setAllowDuet] = useState(false);
  const [allowStitch, setAllowStitch] = useState(false);

  // Commercial content disclosure
  const [commercialToggle, setCommercialToggle] = useState(false);
  const [brandOrganic, setBrandOrganic] = useState(false);
  const [brandContent, setBrandContent] = useState(false);

  const previewUrl = videoId ? getVideoPreviewUrl(videoId) : null;

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Derive selected account from accountId
  const selectedAccount = accounts.find((a) => a.id === accountId) || null;

  // Derive selected video from videoId
  const selectedVideo = videos.find((v) => v.id === videoId) || null;

  // Per-account forced restrictions
  const commentForced = selectedAccount?.comment_disabled ?? false;
  const duetForced = selectedAccount?.duet_disabled ?? false;
  const stitchForced = selectedAccount?.stitch_disabled ?? false;
  const commercialSelectionMissing = commercialToggle && !brandOrganic && !brandContent;

  useEffect(() => {
    const nowStr = toLocalDatetimeInput();
    setScheduledAt(nowStr);
    setMinAt(nowStr);
  }, []);

  useEffect(() => {
    Promise.all([apiGet<Account[]>('/accounts?fresh=true'), apiGet<Video[]>('/videos')])
      .then(([accs, vids]) => {
        setAccounts(accs);
        setVideos(vids);
        if (accs.length === 1) setAccountId(accs[0].id);
        if (!preselectedVideoId && vids.length === 1) setVideoId(vids[0].id);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoadingData(false));
  }, [preselectedVideoId]);

  useEffect(() => {
    if (!selectedVideo) {
      setTitle('');
      setDescription('');
      setHashtags('');
      return;
    }
    setTitle(selectedVideo.title ?? '');
    setDescription(selectedVideo.description ?? '');
    setHashtags(selectedVideo.hashtags ?? '');
  }, [selectedVideo?.id]);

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

  function validateForm(): string | null {
    if (!videoId) return 'Select a video.';
    if (!accountId) return 'Select an account.';
    if (selectedAccount && !selectedAccount.can_post) {
      return 'This account is currently rate-limited. Refresh the account or try later.';
    }
    if (selectedVideo?.duration_sec != null && selectedAccount?.max_video_duration_sec != null &&
        selectedVideo.duration_sec > selectedAccount.max_video_duration_sec) {
      return `Video duration exceeds the maximum allowed (${selectedAccount.max_video_duration_sec}s) for this account.`;
    }
    if (!title.trim()) return 'Title is required.';
    if (!privacy) return 'Select a privacy level.';
    if (commercialSelectionMissing) {
      return 'Select at least one commercial content option.';
    }
    return null;
  }

  async function submitSchedule() {
    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      setConfirmOpen(false);
      return;
    }

    setConfirmOpen(false);
    setSuccess(false);
    setError('');
    setSubmitting(true);

    try {
      if (selectedVideo) {
        const trimmedTitle = title.trim();
        const normalizedDescription = description.trim();
        const normalizedHashtags = hashtags.trim();
        const changes: { title?: string; description?: string | null; hashtags?: string | null } = {};

        if (trimmedTitle !== selectedVideo.title) {
          changes.title = trimmedTitle;
        }
        if ((selectedVideo.description ?? '') !== normalizedDescription) {
          changes.description = normalizedDescription ? normalizedDescription : null;
        }
        if ((selectedVideo.hashtags ?? '') !== normalizedHashtags) {
          changes.hashtags = normalizedHashtags ? normalizedHashtags : null;
        }

        if (Object.keys(changes).length > 0) {
          const updated = await updateVideo(selectedVideo.id, changes);
          setVideos((prev) => prev.map((v) => (v.id === updated.id ? { ...v, ...updated } : v)));
          setTitle(updated.title ?? '');
          setDescription(updated.description ?? '');
          setHashtags(updated.hashtags ?? '');
        }
      }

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
      setSuccess(true);
      setTimeout(() => setSuccess(false), 10000); // hide after 10s
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }
    setError('');
    setConfirmOpen(true);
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
  const displayTitle = title.trim() || selectedVideo?.title || 'Untitled video';
  const channelLabel = selectedAccount
    ? `@${selectedAccount.tiktok_username}${selectedAccount.tiktok_nickname ? ` — ${selectedAccount.tiktok_nickname}` : ''}`
    : 'selected channel';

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

      {/* FE-8: duration warning */}
      {selectedVideo && selectedAccount && selectedVideo.duration_sec != null && selectedAccount.max_video_duration_sec != null &&
       selectedVideo.duration_sec > selectedAccount.max_video_duration_sec && (
        <p className="text-xs text-[#f87171] bg-[rgba(240,82,82,0.08)] border border-[rgba(240,82,82,0.2)] rounded-standard px-3 py-2">
          Video duration ({Math.floor(selectedVideo.duration_sec / 60)}:{String(selectedVideo.duration_sec % 60).padStart(2, '0')}) exceeds the maximum allowed ({Math.floor(selectedAccount.max_video_duration_sec / 60)}:{String(selectedAccount.max_video_duration_sec % 60).padStart(2, '0')}) for this account.
        </p>
      )}

      {/* FE-9: video preview */}
      {selectedVideo && (
        <div className="rounded-lg bg-[rgba(178,182,189,0.04)] border border-border-subtle p-3 space-y-3">
          {/* Video player */}
          {previewUrl ? (
            <video
              src={previewUrl}
              controls
              preload="metadata"
              className="w-full rounded max-h-[300px] bg-black"
            />
          ) : (
            <div className="flex items-center justify-center py-6 text-text-helper text-xs">
              Preview not available
            </div>
          )}
          {/* Metadata */}
          <div className="flex items-center gap-3">
            <p className="text-sm font-medium text-text-light truncate flex-1">{displayTitle}</p>
            {selectedVideo.duration_sec != null && (
              <span className="text-xs text-text-helper shrink-0">
                {Math.floor(selectedVideo.duration_sec / 60)}:{String(selectedVideo.duration_sec % 60).padStart(2, '0')}
              </span>
            )}
            {selectedVideo.size_bytes != null && (
              <span className="text-xs text-text-helper shrink-0">
                {(selectedVideo.size_bytes / (1024 * 1024)).toFixed(1)} MB
              </span>
            )}
          </div>
        </div>
      )}

      {selectedVideo && (
        <div className="space-y-3">
          <p className="text-xs font-medium text-text-secondary tracking-wide">Post Details</p>
          <Input
            label="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <Input
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            multiline
            rows={3}
          />
          <Input
            label="Hashtags"
            value={hashtags}
            onChange={(e) => setHashtags(e.target.value)}
            hint="Space-separated hashtags, including # symbol"
          />
        </div>
      )}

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
              <option key={a.id} value={a.id}>
                @{a.tiktok_username}{a.tiktok_nickname ? ` — ${a.tiktok_nickname}` : ''}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* FE-7: can_post warning */}
      {selectedAccount && !selectedAccount.can_post && (
        <p className="text-xs text-[#f87171] bg-[rgba(240,82,82,0.08)] border border-[rgba(240,82,82,0.2)] rounded-standard px-3 py-2">
          This account is currently rate-limited by TikTok. Please try again later or refresh the account.
        </p>
      )}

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
        {brandContent && (selectedAccount?.privacy_level_options?.options || []).includes('SELF_ONLY') && (
          <p className="text-xs text-text-helper">Branded content visibility cannot be set to private.</p>
        )}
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
              <p className="text-xs text-[#f59e0b]">
                Your video will be labeled “Promotional content”. This cannot be changed once your video is posted.
              </p>
            )}
            {brandContent && (
              <p className="text-xs text-[#f59e0b]">
                Your video will be labeled “Paid partnership” and cannot be set to Private. This cannot be changed once your video is posted.
              </p>
            )}

            {/* Warning if neither selected */}
            {commercialSelectionMissing && (
              <p className="text-xs text-[#f87171]">
                You need to indicate if your content promotes yourself, a third party, or both.
              </p>
            )}
          </div>
        )}
      </div>

      {success && (
        <div className="text-sm text-[#22c55e] bg-[rgba(34,197,94,0.08)] border border-[rgba(34,197,94,0.2)] rounded-standard px-3 py-2 space-y-1">
          <p className="font-medium">Post scheduled successfully!</p>
          <p className="text-xs text-text-helper">
            After publishing, it may take a few minutes for the content to process and be visible on your TikTok profile.
          </p>
        </div>
      )}

      {error && (
        <p className="text-sm text-[#f87171] bg-[rgba(240,82,82,0.08)] border border-[rgba(240,82,82,0.2)] rounded-standard px-3 py-2">
          {error}
        </p>
      )}

      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-card border border-border-subtle bg-surface-dark p-5 space-y-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-text-light">Confirm publication</p>
              <p className="text-sm text-text-secondary">
                Do you really want to publish video <span className="text-text-light font-medium">{displayTitle}</span> on channel{' '}
                <span className="text-text-light font-medium">{channelLabel}</span>?
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirmOpen(false)} type="button">
                Cancel
              </Button>
              <Button onClick={submitSchedule} loading={submitting} type="button">
                Confirm
              </Button>
            </div>
          </div>
        </div>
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

      <div
        className="inline-block"
        title={commercialSelectionMissing
          ? 'You need to indicate if your content promotes yourself, a third party, or both.'
          : undefined}
      >
        <Button type="submit" loading={submitting} disabled={commercialSelectionMissing}>
          Schedule Post
        </Button>
      </div>
    </form>
  );
}
