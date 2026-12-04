'use client';

/*
 * Post composer. TikTok sections follow TikTok's Content Sharing Guidelines in order:
 *   1. Creator info (nickname, can-post status, max duration) — fetched fresh on render
 *   2. Video + preview (duration checked against the creator's limit)
 *   3. Caption — the exact text sent to TikTok (editable, <= 2200 chars)
 *   4. Privacy (no default) and interaction settings (none checked by default)
 *   5. Commercial content disclosure, consent declaration, publish button
 *   then: confirmation dialog (express consent) and status notification.
 * For a YouTube account sections 3-5 are replaced by title/description/tags and visibility.
 */

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Account, Video } from '@/lib/api';
import { apiGet, apiPost, getVideoPreviewUrl } from '@/lib/api';
import { buildCaption, MAX_CAPTION_LENGTH } from '@/lib/caption';
import { usePrivacyLabel } from '@/lib/privacy';
import { formatDuration, toLocalDatetimeInput } from '@/lib/utils';
import { useFormatters } from '@/lib/useFormatters';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Spinner from '@/components/ui/Spinner';
import PrivacySelect from '@/components/schedule/PrivacySelect';

const MUSIC_USAGE_URL = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
const BRANDED_POLICY_URL = 'https://www.tiktok.com/legal/page/global/bc-policy/en';
const YOUTUBE_TERMS_URL = 'https://www.youtube.com/t/terms';
const GOOGLE_PRIVACY_URL = 'https://policies.google.com/privacy';

// YouTube Data API limits (mirrors be/internal/rules/youtube.go).
const YT_MAX_TITLE = 100;
const YT_MAX_DESCRIPTION_BYTES = 5000;
const YT_MAX_TAGS = 30;
const YT_MAX_TAGS_CHARS = 500;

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

function parseTags(raw: string): string[] {
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}

export default function ScheduleForm({ preselectedVideoId, onScheduled }: ScheduleFormProps) {
  const t = useTranslations('scheduleForm');
  const locale = useLocale();
  const { formatBytes } = useFormatters();
  const privacyLabel = usePrivacyLabel();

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

  // YouTube fields.
  const [ytTitle, setYtTitle] = useState('');
  const [ytDescription, setYtDescription] = useState('');
  const [ytTags, setYtTags] = useState('');
  const [ytMadeForKids, setYtMadeForKids] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const selectedAccount = accounts.find((a) => a.id === accountId) || null;
  const selectedVideo = videos.find((v) => v.id === videoId) || null;
  const previewUrl = videoId ? getVideoPreviewUrl(videoId) : null;

  const isYoutube = selectedAccount?.platform === 'youtube';
  const hasYoutube = accounts.some((a) => a.platform === 'youtube');

  const privacyOptions = selectedAccount?.privacy_level_options?.options ?? [];
  const commentForced = selectedAccount?.comment_disabled ?? false;
  const duetForced = selectedAccount?.duet_disabled ?? false;
  const stitchForced = selectedAccount?.stitch_disabled ?? false;

  const brandedPrivateHint = t('errors.brandedPrivate');
  const commercialRequiredHint = t('errors.commercialRequired');
  const cannotPostText = t('errors.cannotPost');

  const commercialSelectionMissing = !isYoutube && commercialToggle && !brandOrganic && !brandContent;
  const durationTooLong =
    !isYoutube &&
    selectedVideo?.duration_sec != null &&
    selectedAccount?.max_video_duration_sec != null &&
    selectedVideo.duration_sec > selectedAccount.max_video_duration_sec;
  const creatorBlocked = selectedAccount != null && !selectedAccount.can_post;
  const captionTooLong = !isYoutube && caption.length > MAX_CAPTION_LENGTH;

  const ytTagList = parseTags(ytTags);
  const ytTagsChars = ytTagList.reduce((n, tag) => n + tag.length, 0);
  const ytDescriptionBytes = utf8Length(ytDescription);
  const ytTitleTooLong = ytTitle.trim().length > YT_MAX_TITLE;
  const ytDescriptionTooLong = ytDescriptionBytes > YT_MAX_DESCRIPTION_BYTES;
  const ytTooManyTags = ytTagList.length > YT_MAX_TAGS;
  const ytTagsTooLong = ytTagsChars > YT_MAX_TAGS_CHARS;
  const ytBadChars = /[<>]/.test(ytTitle + ytDescription + ytTags);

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

  // Prefill the caption / YouTube details from the video's metadata; the user can edit them freely.
  useEffect(() => {
    setCaption(selectedVideo ? buildCaption(selectedVideo.title, selectedVideo.description, selectedVideo.hashtags) : '');
    setYtTitle(selectedVideo ? selectedVideo.title.slice(0, YT_MAX_TITLE) : '');
    setYtDescription(selectedVideo ? buildCaption(null, selectedVideo.description, selectedVideo.hashtags) : '');
  }, [selectedVideo]);

  // Reset settings that the newly selected account does not allow.
  useEffect(() => {
    if (privacy && !privacyOptions.includes(privacy)) setPrivacy('');
    if (commentForced) setAllowComment(false);
    if (duetForced) setAllowDuet(false);
    if (stitchForced) setAllowStitch(false);
    setYtMadeForKids(false);
    setCommercialToggle(false);
    setBrandOrganic(false);
    setBrandContent(false);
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
    if (!accountId) return hasYoutube ? t('errors.selectAnyAccount') : t('errors.selectAccount');
    if (creatorBlocked) return selectedAccount?.can_post_reason || cannotPostText;
    if (!videoId) return t('errors.selectVideo');
    if (isYoutube) {
      if (!ytTitle.trim()) return t('errors.ytTitleRequired');
      if (ytTitleTooLong) return t('errors.ytTitleTooLong', { max: YT_MAX_TITLE });
      if (ytDescriptionTooLong) return t('errors.ytDescriptionTooLong', { max: YT_MAX_DESCRIPTION_BYTES });
      if (ytBadChars) return t('errors.ytBadChars');
      if (ytTooManyTags) return t('errors.ytTooManyTags', { max: YT_MAX_TAGS });
      if (ytTagsTooLong) return t('errors.ytTagsTooLong', { max: YT_MAX_TAGS_CHARS });
      if (!privacy) return t('errors.chooseVisibility');
      if (!scheduledAt) return t('errors.chooseTime');
      return null;
    }
    if (durationTooLong) return t('errors.durationTooLong');
    if (captionTooLong) return t('errors.captionTooLong', { max: MAX_CAPTION_LENGTH });
    if (!privacy) return t('errors.choosePrivacy');
    if (commercialSelectionMissing) return commercialRequiredHint;
    if (brandContent && privacy === 'SELF_ONLY') return brandedPrivateHint;
    if (!scheduledAt) return t('errors.chooseTime');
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
      if (isYoutube) {
        await apiPost('/schedules', {
          video_id: videoId,
          account_id: accountId,
          scheduled_at: new Date(scheduledAt).toISOString(),
          youtube_privacy: privacy,
          youtube_title: ytTitle.trim(),
          youtube_description: ytDescription,
          youtube_tags: ytTagList,
          youtube_made_for_kids: ytMadeForKids,
        });
      } else {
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
      }
      setVideoId('');
      setScheduledAt(toLocalDatetimeInput());
      setPrivacy('');
      setAllowComment(false);
      setAllowDuet(false);
      setAllowStitch(false);
      setCommercialToggle(false);
      setBrandOrganic(false);
      setBrandContent(false);
      setYtMadeForKids(false);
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
  const textBase =
    'w-full bg-surface-darkest text-text-light text-sm border border-[rgb(97,104,117)] rounded-comfortable px-[11px] py-[11px] outline-none focus:border-action-blue transition-colors duration-150';

  const accountName = (a: Account): string =>
    a.platform === 'youtube'
      ? a.channel_title || a.tiktok_nickname || a.tiktok_username
      : a.tiktok_nickname || `@${a.tiktok_username}`;
  const creatorName = selectedAccount ? accountName(selectedAccount) : '';
  const optionLabel = (a: Account): string => {
    if (a.platform === 'youtube') {
      return t('account.optionWithPlatform', { platform: t('platform.youtube'), name: accountName(a) });
    }
    const base = a.tiktok_nickname
      ? t('account.optionTikTok', { nickname: a.tiktok_nickname, username: a.tiktok_username })
      : t('account.optionTikTokPlain', { username: a.tiktok_username });
    return hasYoutube ? t('account.optionWithPlatform', { platform: t('platform.tiktok'), name: base }) : base;
  };

  const ytInvalid = ytTitleTooLong || ytDescriptionTooLong || ytTooManyTags || ytTagsTooLong || ytBadChars;
  const publishDisabled = isYoutube
    ? creatorBlocked || ytInvalid
    : commercialSelectionMissing || creatorBlocked || durationTooLong || captionTooLong;
  const publishDisabledReason = creatorBlocked
    ? selectedAccount?.can_post_reason || cannotPostText
    : isYoutube
    ? ytTitleTooLong
      ? t('errors.ytTitleTooLong', { max: YT_MAX_TITLE })
      : ytDescriptionTooLong
      ? t('errors.ytDescriptionTooLong', { max: YT_MAX_DESCRIPTION_BYTES })
      : ytBadChars
      ? t('errors.ytBadChars')
      : ytTooManyTags
      ? t('errors.ytTooManyTags', { max: YT_MAX_TAGS })
      : ytTagsTooLong
      ? t('errors.ytTagsTooLong', { max: YT_MAX_TAGS_CHARS })
      : undefined
    : commercialSelectionMissing
    ? commercialRequiredHint
    : durationTooLong
    ? t('errors.durationTooLong')
    : captionTooLong
    ? t('errors.captionTooLong', { max: MAX_CAPTION_LENGTH })
    : undefined;

  const linkClass = 'text-link-blue hover:underline';
  const extLink = (href: string) => (chunks: React.ReactNode) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {chunks}
    </a>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* ---- 1. Creator ---- */}
      <Section step={1} title={hasYoutube ? t('section.accountAny') : t('section.accountTikTok')}>
        {accounts.length === 0 ? (
          <p className="text-sm text-text-helper">
            {t.rich('account.none', {
              link: (chunks) => <a href="/accounts" className={linkClass}>{chunks}</a>,
            })}
          </p>
        ) : (
          <>
            {accounts.length > 1 && (
              <select
                aria-label={hasYoutube ? t('account.ariaAny') : t('account.ariaTikTok')}
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className={selectBase}
              >
                <option value="">{t('account.select')}</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {optionLabel(a)}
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
                    {t.rich('account.postingAs', {
                      name: () => <span data-testid="creator-nickname">{creatorName}</span>,
                    })}
                  </p>
                  <p className="text-xs text-text-helper truncate">
                    {isYoutube ? t('platform.youtube') : `@${selectedAccount.tiktok_username}`}
                    {!isYoutube &&
                      selectedAccount.max_video_duration_sec != null &&
                      ` · ${t('account.maxLength', { duration: formatDuration(selectedAccount.max_video_duration_sec) })}`}
                  </p>
                  {creatorBlocked ? (
                    <p className="text-xs text-[#f87171] mt-0.5">
                      {selectedAccount.can_post_reason || cannotPostText}
                    </p>
                  ) : (
                    <p className="text-xs text-[#4ade80] mt-0.5">{t('account.ready')}</p>
                  )}
                </div>
                <Button type="button" variant="secondary" size="sm" loading={refreshingCreator} onClick={refreshCreator}>
                  {creatorBlocked ? t('account.tryAgain') : t('account.refresh')}
                </Button>
              </div>
            )}
          </>
        )}
      </Section>

      {/* ---- 2. Video ---- */}
      <Section step={2} title={t('section.video')}>
        {videos.length === 0 ? (
          <p className="text-sm text-text-helper">
            {t.rich('video.none', {
              link: (chunks) => <a href="/upload" className={linkClass}>{chunks}</a>,
            })}
          </p>
        ) : (
          <select aria-label={t('video.aria')} value={videoId} onChange={(e) => setVideoId(e.target.value)} className={selectBase}>
            <option value="">{t('video.select')}</option>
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
              {selectedVideo.size_bytes != null && <span>{formatBytes(selectedVideo.size_bytes)}</span>}
            </div>
          </div>
        )}
        {durationTooLong && selectedAccount && selectedVideo && (
          <p className="text-xs text-[#f87171] bg-[rgba(240,82,82,0.08)] border border-[rgba(240,82,82,0.2)] rounded-standard px-3 py-2">
            {t('video.tooLong', {
              duration: formatDuration(selectedVideo.duration_sec!),
              name: creatorName,
              max: formatDuration(selectedAccount.max_video_duration_sec!),
            })}
          </p>
        )}
      </Section>

      {isYoutube ? (
        <>
          {/* ---- 3 (YouTube). Title, description, tags ---- */}
          <Section step={3} title={t('section.ytDetails')}>
            <div className="space-y-1">
              <label htmlFor="yt-title" className="text-xs font-medium text-text-secondary">{t('youtube.title')}</label>
              <input
                id="yt-title"
                type="text"
                value={ytTitle}
                onChange={(e) => setYtTitle(e.target.value)}
                className={textBase}
              />
              <p className={`text-xs ${ytTitleTooLong ? 'text-[#f87171]' : 'text-text-helper'}`}>
                {t('youtube.titleHelp', { length: ytTitle.trim().length, max: YT_MAX_TITLE })}
              </p>
            </div>
            <div className="space-y-1">
              <label htmlFor="yt-description" className="text-xs font-medium text-text-secondary">{t('youtube.description')}</label>
              <textarea
                id="yt-description"
                value={ytDescription}
                onChange={(e) => setYtDescription(e.target.value)}
                rows={5}
                className={`${textBase} resize-y`}
              />
              <p className={`text-xs ${ytDescriptionTooLong ? 'text-[#f87171]' : 'text-text-helper'}`}>
                {t('youtube.descriptionHelp', { bytes: ytDescriptionBytes, max: YT_MAX_DESCRIPTION_BYTES })}
              </p>
            </div>
            <div className="space-y-1">
              <label htmlFor="yt-tags" className="text-xs font-medium text-text-secondary">{t('youtube.tags')}</label>
              <input
                id="yt-tags"
                type="text"
                value={ytTags}
                onChange={(e) => setYtTags(e.target.value)}
                placeholder={t('youtube.tagsPlaceholder')}
                className={textBase}
              />
              <p className={`text-xs ${ytTooManyTags || ytTagsTooLong ? 'text-[#f87171]' : 'text-text-helper'}`}>
                {t('youtube.tagsHelp', {
                  count: ytTagList.length,
                  maxCount: YT_MAX_TAGS,
                  chars: ytTagsChars,
                  maxChars: YT_MAX_TAGS_CHARS,
                })}
              </p>
            </div>
            {ytBadChars && <p className="text-xs text-[#f87171]">{t('errors.ytBadChars')}</p>}
          </Section>

          {/* ---- 4 (YouTube). Visibility ---- */}
          <Section step={4} title={t('section.ytVisibility')}>
            <PrivacySelect
              label={t('youtube.visibility')}
              value={privacy}
              options={privacyOptions}
              onChange={setPrivacy}
              disabled={!selectedAccount}
              placeholder={t('privacy.placeholder')}
            />
            <p className="text-xs text-text-helper">{t('youtube.visibilityNote')}</p>
            <Checkbox
              label={t('youtube.madeForKids')}
              description={t('youtube.madeForKidsHelp')}
              checked={ytMadeForKids}
              onChange={setYtMadeForKids}
              disabled={!selectedAccount}
            />
          </Section>
        </>
      ) : (
        <>
          {/* ---- 3. Caption ---- */}
          <Section step={3} title={t('section.caption')}>
            <textarea
              aria-label={t('caption.aria')}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              rows={4}
              placeholder={t('caption.placeholder')}
              className="w-full bg-surface-darkest text-text-light text-sm border border-[rgb(97,104,117)] rounded-comfortable px-[11px] py-[11px] outline-none focus:border-action-blue transition-colors duration-150 resize-y"
            />
            <p className={`text-xs ${captionTooLong ? 'text-[#f87171]' : 'text-text-helper'}`}>
              {t('caption.note', { length: caption.length, max: MAX_CAPTION_LENGTH })}
            </p>
          </Section>

          {/* ---- 4. Privacy & interactions ---- */}
          <Section step={4} title={t('section.privacy')}>
            <PrivacySelect
              label={t('privacy.label')}
              value={privacy}
              options={privacyOptions}
              onChange={setPrivacy}
              disabled={!selectedAccount}
              disabledReasons={brandContent ? { SELF_ONLY: brandedPrivateHint } : undefined}
              placeholder={t('privacy.placeholder')}
            />
            {brandContent && privacyOptions.includes('SELF_ONLY') && (
              <p className="text-xs text-text-helper">{brandedPrivateHint}</p>
            )}

            <p className="text-xs font-medium text-text-secondary tracking-wide pt-1">{t('privacy.allowUsersTo')}</p>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {([
                [t('privacy.allowComment'), allowComment, setAllowComment, commentForced],
                [t('privacy.allowDuet'), allowDuet, setAllowDuet, duetForced],
                [t('privacy.allowStitch'), allowStitch, setAllowStitch, stitchForced],
              ] as const).map(([label, checked, setter, forced]) => (
                <Checkbox
                  key={label}
                  label={label}
                  checked={forced ? false : checked}
                  onChange={setter}
                  disabled={forced || !selectedAccount}
                  title={forced ? t('privacy.forcedOff') : undefined}
                />
              ))}
            </div>
          </Section>

          {/* ---- 5. Commercial content disclosure ---- */}
          <Section step={5} title={t('section.disclosure')}>
            <label className="flex items-start justify-between gap-4 cursor-pointer">
              <span className="flex flex-col">
                <span className="text-sm text-text-light">{t('commercial.toggle')}</span>
                <span className="text-xs text-text-helper">
                  {t('commercial.toggleHelp')}
                </span>
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-label={t('commercial.toggle')}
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
                  label={t('commercial.brand')}
                  description={t('commercial.brandHelp')}
                  checked={brandOrganic}
                  onChange={setBrandOrganic}
                />
                <Checkbox
                  label={t('commercial.branded')}
                  description={t('commercial.brandedHelp')}
                  checked={brandContent}
                  onChange={setBrandContent}
                  disabled={privacy === 'SELF_ONLY'}
                  title={privacy === 'SELF_ONLY' ? brandedPrivateHint : undefined}
                />
                {privacy === 'SELF_ONLY' && (
                  <p className="text-xs text-text-helper">
                    {t('commercial.changePrivacy', { hint: brandedPrivateHint })}
                  </p>
                )}

                {brandOrganic && !brandContent && (
                  <p className="text-xs text-[#f59e0b]">{t('commercial.labelPromo')}</p>
                )}
                {brandContent && (
                  <p className="text-xs text-[#f59e0b]">{t('commercial.labelPaid')}</p>
                )}
                {commercialSelectionMissing && (
                  <p className="text-xs text-[#f87171]">{commercialRequiredHint}</p>
                )}
              </div>
            )}
          </Section>
        </>
      )}

      {/* Quedula: publish time */}
      <Input
        type="datetime-local"
        label={t('publishTime')}
        value={scheduledAt}
        onChange={(e) => setScheduledAt(e.target.value)}
        min={minAt}
        required
      />

      {/* Consent declaration, right before the publish button */}
      {isYoutube ? (
        <p data-testid="consent-declaration" className="text-xs text-text-helper leading-relaxed">
          {t.rich('youtube.consent', {
            terms: extLink(YOUTUBE_TERMS_URL),
            privacy: extLink(GOOGLE_PRIVACY_URL),
          })}
        </p>
      ) : (
        <p data-testid="consent-declaration" className="text-xs text-text-helper leading-relaxed">
          {commercialToggle && brandContent
            ? t.rich('consent.brandedMusic', {
                branded: extLink(BRANDED_POLICY_URL),
                music: extLink(MUSIC_USAGE_URL),
              })
            : t.rich('consent.music', { music: extLink(MUSIC_USAGE_URL) })}
        </p>
      )}

      {error && (
        <p className="text-sm text-[#f87171] bg-[rgba(240,82,82,0.08)] border border-[rgba(240,82,82,0.2)] rounded-standard px-3 py-2">
          {error}
        </p>
      )}

      <div className="inline-block" title={publishDisabledReason}>
        <Button type="submit" loading={submitting} disabled={publishDisabled}>
          {t('submit')}
        </Button>
      </div>

      {success && (
        <div className="text-sm text-[#22c55e] bg-[rgba(34,197,94,0.08)] border border-[rgba(34,197,94,0.2)] rounded-standard px-3 py-2 space-y-1">
          <p className="font-medium">{t('success.title')}</p>
          <p className="text-xs text-text-helper">
            {isYoutube ? t('youtube.successNote') : t('success.note')}
          </p>
        </div>
      )}

      {confirmOpen && selectedAccount && selectedVideo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-card border border-border-subtle bg-surface-dark p-5 space-y-4">
            <p className="text-sm font-semibold text-text-light">{t('confirm.title')}</p>
            <dl className="text-sm space-y-2">
              {isYoutube ? (
                <>
                  <div>
                    <dt className="text-xs text-text-helper">{t('confirm.youtubeChannel')}</dt>
                    <dd className="text-text-light">{creatorName}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-text-helper">{t('confirm.videoTitle')}</dt>
                    <dd className="text-text-light break-words">{ytTitle.trim()}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-text-helper">{t('confirm.description')}</dt>
                    <dd className="text-text-light whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                      {ytDescription || '—'}
                    </dd>
                  </div>
                  {ytTagList.length > 0 && (
                    <div>
                      <dt className="text-xs text-text-helper">{t('confirm.tags')}</dt>
                      <dd className="text-text-light break-words">{ytTagList.join(', ')}</dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-xs text-text-helper">{t('confirm.visibility')}</dt>
                    <dd className="text-text-light">{privacyLabel(privacy)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-text-helper">{t('confirm.madeForKids')}</dt>
                    <dd className="text-text-light">{ytMadeForKids ? t('youtube.kidsYes') : t('youtube.kidsNo')}</dd>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <dt className="text-xs text-text-helper">{t('confirm.tiktokAccount')}</dt>
                    <dd className="text-text-light">{creatorName} (@{selectedAccount.tiktok_username})</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-text-helper">{t('confirm.caption')}</dt>
                    <dd className="text-text-light whitespace-pre-wrap break-words max-h-32 overflow-y-auto">{caption || t('caption.none')}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-text-helper">{t('confirm.whoCanView')}</dt>
                    <dd className="text-text-light">{privacyLabel(privacy)}</dd>
                  </div>
                </>
              )}
              <div>
                <dt className="text-xs text-text-helper">{t('confirm.publishTime')}</dt>
                <dd className="text-text-light">{new Date(scheduledAt).toLocaleString(locale)}</dd>
              </div>
            </dl>
            <p className="text-xs text-text-helper">
              {isYoutube ? t('youtube.confirmNote') : t('confirm.note')}
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirmOpen(false)} type="button">
                {t('confirm.cancel')}
              </Button>
              <Button onClick={submitSchedule} loading={submitting} type="button">
                {t('confirm.confirm')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}
