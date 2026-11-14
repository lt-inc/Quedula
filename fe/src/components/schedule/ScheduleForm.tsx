'use client';

/*
 * Post composer. Sections follow TikTok's Content Sharing Guidelines in order:
 *   1. Creator info (nickname, can-post status, max duration) — fetched fresh on render
 *   2. Video + preview (duration checked against the creator's limit)
 *   3. Caption — the exact text sent to TikTok (editable, <= 2200 chars)
 *   4. Privacy (no default) and interaction settings (none checked by default)
 *   5. Commercial content disclosure, consent declaration, publish button
 *   then: confirmation dialog (express consent) and status notification.
 */

import { useEffect, useState } from 'react';
import type { Account, Video } from '@/lib/api';
import { apiGet, apiPost, getVideoPreviewUrl } from '@/lib/api';
import { buildCaption, MAX_CAPTION_LENGTH } from '@/lib/caption';
import { privacyLabel } from '@/lib/privacy';
import { formatDuration, toLocalDatetimeInput } from '@/lib/utils';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Spinner from '@/components/ui/Spinner';

const BRANDED_PRIVATE_HINT = 'Branded content visibility cannot be set to private.';
const COMMERCIAL_REQUIRED_HINT = 'You need to indicate if your content promotes yourself, a third party, or both.';
const MUSIC_USAGE_URL = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
const BRANDED_POLICY_URL = 'https://www.tiktok.com/legal/page/global/bc-policy/en';

interface ScheduleFormProps {
  preselectedVideoId?: string;
  onScheduled?: () => void;
}

function Checkbox({
  label,
  description,
  checked,
  onChange,
  disabled,
  title,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <label
      title={title}
      className={`flex items-start gap-2.5 group ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
    >
      <div className="relative w-4 h-4 shrink-0 mt-0.5">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => !disabled && onChange(e.target.checked)}
          disabled={disabled}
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
      <span className="flex flex-col">
        <span className="text-sm text-text-secondary group-hover:text-text-light transition-colors">{label}</span>
        {description && <span className="text-xs text-text-helper">{description}</span>}
      </span>
    </label>
  );
}

function Section({ step, title, children }: { step: number; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3" aria-label={title}>
      <p className="text-xs font-medium text-text-secondary tracking-wide">
        <span className="text-text-helper mr-1.5">{step}.</span>{title}
      </p>
      {children}
    </section>
  );
}

export default function ScheduleForm({ preselectedVideoId, onScheduled }: ScheduleFormProps) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [refreshingCreator, setRefreshingCreator] = useState(false);

  const [videoId, setVideoId] = useState(preselectedVideoId ?? '');
  const [accountId, setAccountId] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [minAt, setMinAt] = useState('');
  const [privacy, setPrivacy] = useState('');
  const [caption, setCaption] = useState('');

  // Interaction settings: none checked by default.
  const [allowComment, setAllowComment] = useState(false);
  const [allowDuet, setAllowDuet] = useState(false);
  const [allowStitch, setAllowStitch] = useState(false);

  // Commercial content disclosure: off by default.
  const [commercialToggle, setCommercialToggle] = useState(false);
  const [brandOrganic, setBrandOrganic] = useState(false);
  const [brandContent, setBrandContent] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const selectedAccount = accounts.find((a) => a.id === accountId) || null;
  const selectedVideo = videos.find((v) => v.id === videoId) || null;
  const previewUrl = videoId ? getVideoPreviewUrl(videoId) : null;

  const privacyOptions = selectedAccount?.privacy_level_options?.options ?? [];
  const commentForced = selectedAccount?.comment_disabled ?? false;
  const duetForced = selectedAccount?.duet_disabled ?? false;
  const stitchForced = selectedAccount?.stitch_disabled ?? false;

  const commercialSelectionMissing = commercialToggle && !brandOrganic && !brandContent;
  const durationTooLong =
    selectedVideo?.duration_sec != null &&
    selectedAccount?.max_video_duration_sec != null &&
    selectedVideo.duration_sec > selectedAccount.max_video_duration_sec;
  const creatorBlocked = selectedAccount != null && !selectedAccount.can_post;
  const captionTooLong = caption.length > MAX_CAPTION_LENGTH;

  useEffect(() => {
    const nowStr = toLocalDatetimeInput();
    setScheduledAt(nowStr);
    setMinAt(nowStr);
  }, []);

  // Point 1a: fetch the latest creator info every time the composer renders.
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

  // Prefill the caption from the video's metadata; the user can edit it freely.
  useEffect(() => {
    setCaption(selectedVideo ? buildCaption(selectedVideo.title, selectedVideo.description, selectedVideo.hashtags) : '');
  }, [selectedVideo]);

  // Reset settings that the newly selected creator does not allow.
  useEffect(() => {
    if (privacy && !privacyOptions.includes(privacy)) setPrivacy('');
    if (commentForced) setAllowComment(false);
    if (duetForced) setAllowDuet(false);
    if (stitchForced) setAllowStitch(false);
  }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function refreshCreator() {
    if (!selectedAccount) return;
    setRefreshingCreator(true);
    try {
      const updated = await apiPost<Account>(`/accounts/${selectedAccount.id}/refresh`, {});
      setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshingCreator(false);
    }
  }

  function validateForm(): string | null {
    if (!accountId) return 'Select a TikTok account.';
    if (creatorBlocked) return selectedAccount?.can_post_reason || 'This account cannot post right now. Please try again later.';
    if (!videoId) return 'Select a video.';
    if (durationTooLong) return 'This video is longer than the creator is allowed to post.';
    if (captionTooLong) return `Caption is too long (maximum ${MAX_CAPTION_LENGTH} characters).`;
    if (!privacy) return 'Choose who can view this video.';
    if (commercialSelectionMissing) return COMMERCIAL_REQUIRED_HINT;
    if (brandContent && privacy === 'SELF_ONLY') return BRANDED_PRIVATE_HINT;
    if (!scheduledAt) return 'Choose when to publish.';
    return null;
  }

  async function submitSchedule() {
    const validationError = validateForm();
    setConfirmOpen(false);
    if (validationError) {
      setError(validationError);
      return;
    }
    setSuccess(false);
    setError('');
    setSubmitting(true);
    try {
      await apiPost('/schedules', {
        video_id: videoId,
        account_id: accountId,
        scheduled_at: new Date(scheduledAt).toISOString(),
        caption,
        privacy_level: privacy,
        disable_comments: commentForced || !allowComment,
        disable_duet: duetForced || !allowDuet,
        disable_stitch: stitchForced || !allowStitch,
        brand_content_toggle: commercialToggle && brandContent,
        brand_organic_toggle: commercialToggle && brandOrganic,
      });
      setVideoId('');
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
    'w-full bg-surface-darkest text-text-light text-sm border border-[rgb(97,104,117)] rounded-comfortable px-[11px] py-[11px] outline-none focus:border-action-blue transition-colors duration-150 appearance-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  const creatorName = selectedAccount
    ? selectedAccount.tiktok_nickname || `@${selectedAccount.tiktok_username}`
    : '';

  const publishDisabled = commercialSelectionMissing || creatorBlocked || durationTooLong || captionTooLong;
  const publishDisabledReason = commercialSelectionMissing
    ? COMMERCIAL_REQUIRED_HINT
    : creatorBlocked
    ? selectedAccount?.can_post_reason || 'This account cannot post right now. Please try again later.'
    : durationTooLong
    ? 'This video is longer than the creator is allowed to post.'
    : captionTooLong
    ? `Caption is too long (maximum ${MAX_CAPTION_LENGTH} characters).`
    : undefined;

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* ---- 1. Creator ---- */}
      <Section step={1} title="Post to TikTok account">
        {accounts.length === 0 ? (
          <p className="text-sm text-text-helper">
            No accounts connected. <a href="/api/auth/tiktok" className="text-link-blue hover:underline">Connect one first</a>.
          </p>
        ) : (
          <>
            {accounts.length > 1 && (
              <select
                aria-label="TikTok account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className={selectBase}
              >
                <option value="">-- Select account --</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.tiktok_nickname ? `${a.tiktok_nickname} (@${a.tiktok_username})` : `@${a.tiktok_username}`}
                  </option>
                ))}
              </select>
            )}
            {selectedAccount && (
              <div
                data-testid="creator-card"
                className="flex items-center gap-3 rounded-lg border border-border-subtle bg-[rgba(178,182,189,0.04)] p-3"
              >
                {selectedAccount.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={selectedAccount.avatar_url} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-surface-darkest shrink-0" />
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-text-light truncate">
                    Posting as <span data-testid="creator-nickname">{creatorName}</span>
                  </p>
                  <p className="text-xs text-text-helper truncate">
                    @{selectedAccount.tiktok_username}
                    {selectedAccount.max_video_duration_sec != null &&
                      ` · Max video length ${formatDuration(selectedAccount.max_video_duration_sec)}`}
                  </p>
                  {creatorBlocked ? (
                    <p className="text-xs text-[#f87171] mt-0.5">
                      {selectedAccount.can_post_reason || 'This account cannot post right now. Please try again later.'}
                    </p>
                  ) : (
                    <p className="text-xs text-[#4ade80] mt-0.5">Ready to post</p>
                  )}
                </div>
                <Button type="button" variant="secondary" size="sm" loading={refreshingCreator} onClick={refreshCreator}>
                  {creatorBlocked ? 'Try again' : 'Refresh'}
                </Button>
              </div>
            )}
          </>
        )}
      </Section>

      {/* ---- 2. Video ---- */}
      <Section step={2} title="Video">
        {videos.length === 0 ? (
          <p className="text-sm text-text-helper">
            No videos available. <a href="/upload" className="text-link-blue hover:underline">Upload one first</a>.
          </p>
        ) : (
          <select aria-label="Video" value={videoId} onChange={(e) => setVideoId(e.target.value)} className={selectBase}>
            <option value="">-- Select video --</option>
            {videos.map((v) => (
              <option key={v.id} value={v.id}>{v.title}</option>
            ))}
          </select>
        )}
        {selectedVideo && previewUrl && (
          <div data-testid="video-preview" className="rounded-lg bg-[rgba(178,182,189,0.04)] border border-border-subtle p-3 space-y-2">
            <video src={previewUrl} controls preload="metadata" className="w-full rounded max-h-[320px] bg-black" />
            <div className="flex items-center gap-3 text-xs text-text-helper">
              {selectedVideo.duration_sec != null && <span>{formatDuration(selectedVideo.duration_sec)}</span>}
              {selectedVideo.size_bytes != null && <span>{(selectedVideo.size_bytes / (1024 * 1024)).toFixed(1)} MB</span>}
            </div>
          </div>
        )}
        {durationTooLong && selectedAccount && selectedVideo && (
          <p className="text-xs text-[#f87171] bg-[rgba(240,82,82,0.08)] border border-[rgba(240,82,82,0.2)] rounded-standard px-3 py-2">
            This video ({formatDuration(selectedVideo.duration_sec!)}) is longer than {creatorName} can post
            ({formatDuration(selectedAccount.max_video_duration_sec!)}). Choose a shorter video.
          </p>
        )}
      </Section>

      {/* ---- 3. Caption ---- */}
      <Section step={3} title="Caption">
        <textarea
          aria-label="Caption"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          rows={4}
          placeholder="Describe your video. #hashtags and @mentions are supported."
          className="w-full bg-surface-darkest text-text-light text-sm border border-[rgb(97,104,117)] rounded-comfortable px-[11px] py-[11px] outline-none focus:border-action-blue transition-colors duration-150 resize-y"
        />
        <p className={`text-xs ${captionTooLong ? 'text-[#f87171]' : 'text-text-helper'}`}>
          This exact text is published as your TikTok caption. {caption.length}/{MAX_CAPTION_LENGTH}
        </p>
      </Section>

      {/* ---- 4. Privacy & interactions ---- */}
      <Section step={4} title="Who can view this video">
        <select
          aria-label="Who can view this video"
          value={privacy}
          onChange={(e) => setPrivacy(e.target.value)}
          disabled={!selectedAccount}
          className={selectBase}
        >
          <option value="">-- Select privacy --</option>
          {privacyOptions.map((opt) => {
            const blocked = opt === 'SELF_ONLY' && brandContent;
            return (
              <option key={opt} value={opt} disabled={blocked} title={blocked ? BRANDED_PRIVATE_HINT : undefined}>
                {privacyLabel(opt)}
              </option>
            );
          })}
        </select>
        {brandContent && privacyOptions.includes('SELF_ONLY') && (
          <p className="text-xs text-text-helper">{BRANDED_PRIVATE_HINT}</p>
        )}

        <p className="text-xs font-medium text-text-secondary tracking-wide pt-1">Allow users to</p>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {([
            ['Allow Comment', allowComment, setAllowComment, commentForced],
            ['Allow Duet', allowDuet, setAllowDuet, duetForced],
            ['Allow Stitch', allowStitch, setAllowStitch, stitchForced],
          ] as const).map(([label, checked, setter, forced]) => (
            <Checkbox
              key={label}
              label={label}
              checked={forced ? false : checked}
              onChange={setter}
              disabled={forced || !selectedAccount}
              title={forced ? 'Turned off in this creator\'s TikTok privacy settings' : undefined}
            />
          ))}
        </div>
      </Section>

      {/* ---- 5. Commercial content disclosure ---- */}
      <Section step={5} title="Content disclosure">
        <label className="flex items-start justify-between gap-4 cursor-pointer">
          <span className="flex flex-col">
            <span className="text-sm text-text-light">Disclose video content</span>
            <span className="text-xs text-text-helper">
              Turn on to disclose that this video promotes goods or services in exchange for something of value.
              Your video could promote yourself, a third party, or both.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-label="Disclose video content"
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
          <span
            aria-hidden
            className="relative mt-0.5 h-5 w-9 shrink-0 rounded-full bg-[rgb(60,64,74)] transition-colors peer-checked:bg-action-blue after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
          />
        </label>

        {commercialToggle && (
          <div className="ml-1 space-y-3">
            <Checkbox
              label="Your brand"
              description="You are promoting yourself or your own business. This video will be classified as Brand Organic."
              checked={brandOrganic}
              onChange={setBrandOrganic}
            />
            <Checkbox
              label="Branded content"
              description="You are promoting another brand or a third party. This video will be classified as Branded Content."
              checked={brandContent}
              onChange={setBrandContent}
              disabled={privacy === 'SELF_ONLY'}
              title={privacy === 'SELF_ONLY' ? BRANDED_PRIVATE_HINT : undefined}
            />
            {privacy === 'SELF_ONLY' && (
              <p className="text-xs text-text-helper">
                {BRANDED_PRIVATE_HINT} Change who can view this video to enable Branded content.
              </p>
            )}

            {brandOrganic && !brandContent && (
              <p className="text-xs text-[#f59e0b]">Your photo/video will be labeled as &apos;Promotional content&apos;</p>
            )}
            {brandContent && (
              <p className="text-xs text-[#f59e0b]">Your photo/video will be labeled as &apos;Paid partnership&apos;</p>
            )}
            {commercialSelectionMissing && (
              <p className="text-xs text-[#f87171]">{COMMERCIAL_REQUIRED_HINT}</p>
            )}
          </div>
        )}
      </Section>

      {/* Quedula: publish time */}
      <Input
        type="datetime-local"
        label="Publish time"
        value={scheduledAt}
        onChange={(e) => setScheduledAt(e.target.value)}
        min={minAt}
        required
      />

      {/* Consent declaration, right before the publish button */}
      <p data-testid="consent-declaration" className="text-xs text-text-helper leading-relaxed">
        By posting, you agree to TikTok&apos;s{' '}
        {commercialToggle && brandContent && (
          <>
            <a href={BRANDED_POLICY_URL} target="_blank" rel="noopener noreferrer" className="text-link-blue hover:underline">
              Branded Content Policy
            </a>
            {' '}and{' '}
          </>
        )}
        <a href={MUSIC_USAGE_URL} target="_blank" rel="noopener noreferrer" className="text-link-blue hover:underline">
          Music Usage Confirmation
        </a>
        .
      </p>

      {error && (
        <p className="text-sm text-[#f87171] bg-[rgba(240,82,82,0.08)] border border-[rgba(240,82,82,0.2)] rounded-standard px-3 py-2">
          {error}
        </p>
      )}

      <div className="inline-block" title={publishDisabledReason}>
        <Button type="submit" loading={submitting} disabled={publishDisabled}>
          Schedule Post
        </Button>
      </div>

      {success && (
        <div className="text-sm text-[#22c55e] bg-[rgba(34,197,94,0.08)] border border-[rgba(34,197,94,0.2)] rounded-standard px-3 py-2 space-y-1">
          <p className="font-medium">Post scheduled successfully!</p>
          <p className="text-xs text-text-helper">
            At the scheduled time it will be sent to TikTok. After publishing, it may take a few minutes for the
            content to process and be visible on your TikTok profile. You can follow its status below.
          </p>
        </div>
      )}

      {confirmOpen && selectedAccount && selectedVideo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-card border border-border-subtle bg-surface-dark p-5 space-y-4">
            <p className="text-sm font-semibold text-text-light">Confirm publication</p>
            <dl className="text-sm space-y-2">
              <div>
                <dt className="text-xs text-text-helper">TikTok account</dt>
                <dd className="text-text-light">{creatorName} (@{selectedAccount.tiktok_username})</dd>
              </div>
              <div>
                <dt className="text-xs text-text-helper">Caption</dt>
                <dd className="text-text-light whitespace-pre-wrap break-words max-h-32 overflow-y-auto">{caption || '(no caption)'}</dd>
              </div>
              <div>
                <dt className="text-xs text-text-helper">Who can view</dt>
                <dd className="text-text-light">{privacyLabel(privacy)}</dd>
              </div>
              <div>
                <dt className="text-xs text-text-helper">Publish time</dt>
                <dd className="text-text-light">{new Date(scheduledAt).toLocaleString()}</dd>
              </div>
            </dl>
            <p className="text-xs text-text-helper">
              Your video will be uploaded to TikTok only at the publish time, after you confirm.
            </p>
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
    </form>
  );
}
