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

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Account, Video } from '@/lib/api';
import { apiGet, apiPost, getVideoPreviewUrl } from '@/lib/api';
import { buildCaption, MAX_CAPTION_LENGTH } from '@/lib/caption';
import { usePrivacyLabel } from '@/lib/privacy';
import { cn, formatDuration, toLocalDatetimeInput } from '@/lib/utils';
import { useFormatters } from '@/lib/useFormatters';
import Button from '@/components/ui/Button';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import HelpTip from '@/components/ui/HelpTip';
import { fieldClasses, labelClasses } from '@/components/ui/Input';
import Skeleton from '@/components/ui/Skeleton';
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
  help,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  title?: string;
  /** Shown in a HelpTip beside the label (outside the <label>, so it never toggles the box). */
  help?: string;
}) {
  return (
    <span className="flex items-start gap-2">
      <label
        title={title}
        className={cn('flex items-start gap-2.5 group', disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer')}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => !disabled && onChange(e.target.checked)}
          disabled={disabled}
          className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
        />
        <span className="flex flex-col">
          <span className="text-sm text-ink-2 group-hover:text-ink transition-colors duration-micro">{label}</span>
          {description && <span className="text-xs text-muted">{description}</span>}
        </span>
      </label>
      {help && <HelpTip>{help}</HelpTip>}
    </span>
  );
}

/** One step of the composer: a hairline, its number and title, then the controls. aria-label makes it a named region. */
function Section({ step, title, children }: { step: number; title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-rule pt-5 space-y-3" aria-label={title}>
      <h3 className="flex items-baseline gap-2 text-base text-ink">
        <span className="text-sm font-bold inline-grid place-items-center rounded-full w-7 h-7 bg-paper-3 text-accent tabular-nums">{step}</span>
        {title}
      </h3>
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

type TimePreset = 'h1' | 'h3' | 'tomorrowNoon' | 'tomorrowEvening';

function presetDate(kind: TimePreset): Date {
  const now = new Date();
  if (kind === 'h1') return new Date(now.getTime() + 60 * 60 * 1000);
  if (kind === 'h3') return new Date(now.getTime() + 3 * 60 * 60 * 1000);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, kind === 'tomorrowNoon' ? 12 : 18, 0);
}

/** The default publish time: a quarter of an hour ahead, so it is still in the future when the form is sent. */
function defaultPublishTime(): string {
  return toLocalDatetimeInput(new Date(Date.now() + 15 * 60 * 1000).toISOString());
}

export default function ScheduleForm({ preselectedVideoId, onScheduled }: ScheduleFormProps) {
  const t = useTranslations('scheduleForm');
  const tu = useTranslations('ui');
  const locale = useLocale();
  const { formatBytes } = useFormatters();
  const privacyLabel = usePrivacyLabel();

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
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
  const [timeError, setTimeError] = useState('');
  const timeInputRef = useRef<HTMLInputElement>(null);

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
    setScheduledAt(defaultPublishTime());
    setMinAt(toLocalDatetimeInput());
  }, []);

  // Point 1a: fetch the latest creator info every time the composer renders.
  useEffect(() => {
    setLoadingData(true);
    setLoadError('');
    Promise.all([apiGet<Account[]>('/accounts?fresh=true'), apiGet<Video[]>('/videos')])
      .then(([accs, vids]) => {
        setAccounts(accs);
        setVideos(vids);
        if (accs.length === 1) setAccountId(accs[0].id);
        if (!preselectedVideoId && vids.length === 1) setVideoId(vids[0].id);
      })
      .catch((e) => setLoadError((e as Error).message))
      .finally(() => setLoadingData(false));
  }, [preselectedVideoId, reloadKey]);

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
      return null;
    }
    if (durationTooLong) return t('errors.durationTooLong');
    if (captionTooLong) return t('errors.captionTooLong', { max: MAX_CAPTION_LENGTH });
    if (!privacy) return t('errors.choosePrivacy');
    if (commercialSelectionMissing) return commercialRequiredHint;
    if (brandContent && privacy === 'SELF_ONLY') return brandedPrivateHint;
    return null;
  }

  /** The publish time is checked at submit: a time picked earlier can have passed while the form was filled. */
  function validateTime(): string | null {
    if (!scheduledAt) return t('errors.chooseTime');
    const at = new Date(scheduledAt).getTime();
    if (!Number.isFinite(at) || at <= Date.now()) return t('errors.pastTime');
    return null;
  }

  function showTimeError(message: string) {
    setTimeError(message);
    setMinAt(toLocalDatetimeInput());
    timeInputRef.current?.focus();
  }

  function applyPreset(kind: TimePreset) {
    setScheduledAt(toLocalDatetimeInput(presetDate(kind).toISOString()));
    setMinAt(toLocalDatetimeInput());
    setTimeError('');
  }

  async function submitSchedule() {
    const validationError = validateForm();
    if (validationError) {
      setConfirmOpen(false);
      setError(validationError);
      return;
    }
    const timeProblem = validateTime();
    if (timeProblem) {
      setConfirmOpen(false);
      showTimeError(timeProblem);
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
      setConfirmOpen(false);
      setVideoId('');
      setScheduledAt(defaultPublishTime());
      setMinAt(toLocalDatetimeInput());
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
      setConfirmOpen(false);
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
    const timeProblem = validateTime();
    if (timeProblem) {
      showTimeError(timeProblem);
      return;
    }
    setTimeError('');
    setConfirmOpen(true);
  }

  if (loadingData) {
    return (
      <div className="space-y-6" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="border-t border-rule pt-5 space-y-3">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-10 w-full max-w-xl" />
          </div>
        ))}
      </div>
    );
  }

  if (loadError) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 py-6">
        <p className="text-sm text-error">{tu('loadError')}</p>
        <p className="text-xs text-muted">{loadError}</p>
        <Button variant="secondary" size="sm" onClick={() => setReloadKey((k) => k + 1)}>
          {tu('retry')}
        </Button>
      </div>
    );
  }

  const selectClasses = cn(fieldClasses, 'cursor-pointer');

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

  const linkClass =
    'text-ink underline decoration-rule-2 underline-offset-2 hover:text-accent hover:decoration-accent transition-colors duration-micro';
  const extLink = (href: string) => (chunks: React.ReactNode) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {chunks}
    </a>
  );
  const countClass = (over: boolean) => cn('text-xs tabular-nums', over ? 'text-error' : 'text-muted');
  const clockLabel = (hour: number) =>
    new Date(2000, 0, 1, hour, 0).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const presets: { kind: TimePreset; label: string }[] = [
    { kind: 'h1', label: t('time.plusHours', { count: 1 }) },
    { kind: 'h3', label: t('time.plusHours', { count: 3 }) },
    { kind: 'tomorrowNoon', label: t('time.tomorrowAt', { time: clockLabel(12) }) },
    { kind: 'tomorrowEvening', label: t('time.tomorrowAt', { time: clockLabel(18) }) },
  ];
  const showPreview = Boolean(selectedVideo && previewUrl);

  return (
    <form onSubmit={handleSubmit} className={cn('relative space-y-6', showPreview && 'lg:pr-72')}>
      {/* ---- 1. Creator ---- */}
      <Section step={1} title={hasYoutube ? t('section.accountAny') : t('section.accountTikTok')}>
        {accounts.length === 0 ? (
          <p className="text-sm text-muted">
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
                className={cn(selectClasses, 'max-w-xl')}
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
              <div data-testid="creator-card" className="flex items-center gap-3 max-w-xl">
                {selectedAccount.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={selectedAccount.avatar_url} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-paper-3 shrink-0" aria-hidden="true" />
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-ink truncate">
                    {t.rich('account.postingAs', {
                      name: () => <span data-testid="creator-nickname">{creatorName}</span>,
                    })}
                  </p>
                  <p className="flex flex-wrap gap-x-3 text-xs text-muted">
                    <span className="truncate">{isYoutube ? t('platform.youtube') : `@${selectedAccount.tiktok_username}`}</span>
                    {!isYoutube && selectedAccount.max_video_duration_sec != null && (
                      <span className="tabular-nums">
                        {t('account.maxLength', { duration: formatDuration(selectedAccount.max_video_duration_sec) })}
                      </span>
                    )}
                  </p>
                  {creatorBlocked ? (
                    <p className="text-xs text-error mt-0.5">{selectedAccount.can_post_reason || cannotPostText}</p>
                  ) : (
                    <p className="text-xs text-success mt-0.5">{t('account.ready')}</p>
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
          <p className="text-sm text-muted">
            {t.rich('video.none', {
              link: (chunks) => <a href="/upload" className={linkClass}>{chunks}</a>,
            })}
          </p>
        ) : (
          <select
            aria-label={t('video.aria')}
            value={videoId}
            onChange={(e) => setVideoId(e.target.value)}
            className={cn(selectClasses, 'max-w-xl')}
          >
            <option value="">{t('video.select')}</option>
            {videos.map((v) => (
              <option key={v.id} value={v.id}>{v.title}</option>
            ))}
          </select>
        )}
        {/* On wide screens the preview sits beside the fields, in the form's right gutter. */}
        {showPreview && selectedVideo && previewUrl && (
          <div data-testid="video-preview" className="space-y-2 max-w-xs lg:absolute lg:right-0 lg:top-0 lg:w-64">
            <video src={previewUrl} poster={selectedVideo.thumbnail_url ?? undefined} controls preload="metadata" className="w-full max-h-[480px] object-contain bg-paper" />
            <div className="flex items-center gap-3 text-xs text-muted tabular-nums">
              {selectedVideo.duration_sec != null && <span>{formatDuration(selectedVideo.duration_sec)}</span>}
              {selectedVideo.size_bytes != null && <span>{formatBytes(selectedVideo.size_bytes)}</span>}
            </div>
          </div>
        )}
        {durationTooLong && selectedAccount && selectedVideo && (
          <p role="alert" className="text-xs text-error max-w-xl">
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
            <div className="space-y-1.5 max-w-xl">
              <label htmlFor="yt-title" className={labelClasses}>{t('youtube.title')}</label>
              <input
                id="yt-title"
                type="text"
                value={ytTitle}
                onChange={(e) => setYtTitle(e.target.value)}
                aria-invalid={ytTitleTooLong || undefined}
                aria-describedby="yt-title-help"
                className={fieldClasses}
              />
              <p id="yt-title-help" className={countClass(ytTitleTooLong)}>
                {t('youtube.titleHelp', { length: ytTitle.trim().length, max: YT_MAX_TITLE })}
              </p>
            </div>
            <div className="space-y-1.5 max-w-xl">
              <label htmlFor="yt-description" className={labelClasses}>{t('youtube.description')}</label>
              <textarea
                id="yt-description"
                value={ytDescription}
                onChange={(e) => setYtDescription(e.target.value)}
                rows={5}
                aria-invalid={ytDescriptionTooLong || undefined}
                aria-describedby="yt-description-help"
                className={cn(fieldClasses, 'resize-y min-h-24 leading-relaxed')}
              />
              <p id="yt-description-help" className={countClass(ytDescriptionTooLong)}>
                {t('youtube.descriptionHelp', { bytes: ytDescriptionBytes, max: YT_MAX_DESCRIPTION_BYTES })}
              </p>
            </div>
            <div className="space-y-1.5 max-w-xl">
              <label htmlFor="yt-tags" className={labelClasses}>{t('youtube.tags')}</label>
              <input
                id="yt-tags"
                type="text"
                value={ytTags}
                onChange={(e) => setYtTags(e.target.value)}
                placeholder={t('youtube.tagsPlaceholder')}
                aria-invalid={ytTooManyTags || ytTagsTooLong || undefined}
                aria-describedby="yt-tags-help"
                className={fieldClasses}
              />
              <p id="yt-tags-help" className={countClass(ytTooManyTags || ytTagsTooLong)}>
                {t('youtube.tagsHelp', {
                  count: ytTagList.length,
                  maxCount: YT_MAX_TAGS,
                  chars: ytTagsChars,
                  maxChars: YT_MAX_TAGS_CHARS,
                })}
              </p>
            </div>
            {ytBadChars && <p role="alert" className="text-xs text-error">{t('errors.ytBadChars')}</p>}
          </Section>

          {/* ---- 4 (YouTube). Visibility ---- */}
          <Section step={4} title={t('section.ytVisibility')}>
            <div className="flex items-center gap-2 max-w-xl">
              <div className="flex-1 min-w-0">
                <PrivacySelect
                  label={t('youtube.visibility')}
                  value={privacy}
                  options={privacyOptions}
                  onChange={setPrivacy}
                  disabled={!selectedAccount}
                  placeholder={t('privacy.placeholder')}
                />
              </div>
              <HelpTip>{t('youtube.visibilityNote')}</HelpTip>
            </div>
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
            <div className="space-y-1.5 max-w-xl">
              <textarea
                aria-label={t('caption.aria')}
                aria-describedby="caption-note"
                aria-invalid={captionTooLong || undefined}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                rows={4}
                placeholder={t('caption.placeholder')}
                className={cn(fieldClasses, 'resize-y min-h-24 leading-relaxed')}
              />
              <p id="caption-note" className={countClass(captionTooLong)}>
                {t('caption.note', { length: caption.length, max: MAX_CAPTION_LENGTH })}
              </p>
            </div>
          </Section>

          {/* ---- 4. Privacy & interactions ---- */}
          <Section step={4} title={t('section.privacy')}>
            <div className="max-w-xl space-y-1.5">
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
                <p className="text-xs text-muted">{brandedPrivateHint}</p>
              )}
            </div>

            <p className={cn(labelClasses, 'pt-1')}>{t('privacy.allowUsersTo')}</p>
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
                  help={forced ? t('privacy.forcedOff') : undefined}
                />
              ))}
            </div>
          </Section>

          {/* ---- 5. Commercial content disclosure ---- */}
          <Section step={5} title={t('section.disclosure')}>
            <label className="flex items-start justify-between gap-4 cursor-pointer max-w-xl">
              <span className="flex flex-col">
                <span className="text-sm text-ink">{t('commercial.toggle')}</span>
                <span className="text-xs text-muted">{t('commercial.toggleHelp')}</span>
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
                className={cn(
                  'relative mt-0.5 h-5 w-9 shrink-0 bg-rule-2 transition-colors duration-short ease-out motion-reduce:transition-none',
                  'peer-checked:bg-accent peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus',
                  'after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-ink',
                  'after:transition-transform after:duration-short after:ease-out peer-checked:after:translate-x-4 peer-checked:after:bg-accent-ink motion-reduce:after:transition-none',
                )}
              />
            </label>

            {commercialToggle && (
              <div className="space-y-3 border-l border-rule pl-4 max-w-xl">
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
                  <p className="text-xs text-muted">{t('commercial.changePrivacy', { hint: brandedPrivateHint })}</p>
                )}

                {brandOrganic && !brandContent && <p className="text-xs text-warning">{t('commercial.labelPromo')}</p>}
                {brandContent && <p className="text-xs text-warning">{t('commercial.labelPaid')}</p>}
                {commercialSelectionMissing && <p className="text-xs text-error">{commercialRequiredHint}</p>}
              </div>
            )}
          </Section>
        </>
      )}

      {/* Quedula: publish time */}
      <div className="border-t border-rule pt-5 space-y-2 max-w-xl">
        <label htmlFor="publish-time" className={labelClasses}>
          {t('publishTime')}
          <span className="text-error ml-0.5" aria-hidden="true">*</span>
        </label>
        <div role="group" aria-label={t('time.presets')} className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <Button key={p.kind} type="button" variant="secondary" size="sm" onClick={() => applyPreset(p.kind)}>
              <span className="tabular-nums">{p.label}</span>
            </Button>
          ))}
        </div>
        <input
          ref={timeInputRef}
          id="publish-time"
          type="datetime-local"
          value={scheduledAt}
          onChange={(e) => {
            setScheduledAt(e.target.value);
            setTimeError('');
          }}
          min={minAt}
          required
          aria-invalid={timeError ? true : undefined}
          aria-describedby={timeError ? 'publish-time-error' : undefined}
          className={cn(fieldClasses, 'tabular-nums sm:max-w-xs')}
        />
        {timeError && (
          <p id="publish-time-error" role="alert" className="text-xs text-error">
            {timeError}
          </p>
        )}
      </div>

      {/* Consent declaration, right before the publish button */}
      {isYoutube ? (
        <p data-testid="consent-declaration" className="text-xs text-muted leading-relaxed max-w-xl">
          {t.rich('youtube.consent', {
            terms: extLink(YOUTUBE_TERMS_URL),
            privacy: extLink(GOOGLE_PRIVACY_URL),
          })}
        </p>
      ) : (
        <p data-testid="consent-declaration" className="text-xs text-muted leading-relaxed max-w-xl">
          {commercialToggle && brandContent
            ? t.rich('consent.brandedMusic', {
                branded: extLink(BRANDED_POLICY_URL),
                music: extLink(MUSIC_USAGE_URL),
              })
            : t.rich('consent.music', { music: extLink(MUSIC_USAGE_URL) })}
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-error max-w-xl">
          {error}
        </p>
      )}

      <div className="inline-block" title={publishDisabledReason}>
        <Button type="submit" loading={submitting} disabled={publishDisabled}>
          {t('submit')}
        </Button>
      </div>

      {success && (
        <div role="status" className="space-y-1 max-w-xl">
          <p className="text-sm font-medium text-success">{t('success.title')}</p>
          <p className="text-xs text-muted">{isYoutube ? t('youtube.successNote') : t('success.note')}</p>
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen && selectedAccount != null && selectedVideo != null}
        title={t('confirm.title')}
        confirmLabel={t('confirm.confirm')}
        cancelLabel={t('confirm.cancel')}
        loading={submitting}
        onConfirm={submitSchedule}
        onCancel={() => setConfirmOpen(false)}
      >
        {selectedAccount && selectedVideo && (
          <>
            <dl className="text-sm divide-y divide-rule">
              {isYoutube ? (
                <>
                  <ConfirmRow term={t('confirm.youtubeChannel')}>{creatorName}</ConfirmRow>
                  <ConfirmRow term={t('confirm.videoTitle')}>
                    <span className="break-words">{ytTitle.trim()}</span>
                  </ConfirmRow>
                  <ConfirmRow term={t('confirm.description')}>
                    <span className="block whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                      {ytDescription || '—'}
                    </span>
                  </ConfirmRow>
                  {ytTagList.length > 0 && (
                    <ConfirmRow term={t('confirm.tags')}>
                      <span className="break-words">{ytTagList.join(', ')}</span>
                    </ConfirmRow>
                  )}
                  <ConfirmRow term={t('confirm.visibility')}>{privacyLabel(privacy)}</ConfirmRow>
                  <ConfirmRow term={t('confirm.madeForKids')}>
                    {ytMadeForKids ? t('youtube.kidsYes') : t('youtube.kidsNo')}
                  </ConfirmRow>
                </>
              ) : (
                <>
                  <ConfirmRow term={t('confirm.tiktokAccount')}>
                    {creatorName} (@{selectedAccount.tiktok_username})
                  </ConfirmRow>
                  <ConfirmRow term={t('confirm.caption')}>
                    <span className="block whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                      {caption || t('caption.none')}
                    </span>
                  </ConfirmRow>
                  <ConfirmRow term={t('confirm.whoCanView')}>{privacyLabel(privacy)}</ConfirmRow>
                </>
              )}
              <ConfirmRow term={t('confirm.publishTime')}>
                <span className="tabular-nums">{new Date(scheduledAt).toLocaleString(locale)}</span>
              </ConfirmRow>
            </dl>
            <p className="text-xs text-muted">{isYoutube ? t('youtube.confirmNote') : t('confirm.note')}</p>
          </>
        )}
      </ConfirmDialog>
    </form>
  );
}

function ConfirmRow({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="py-2 first:pt-0">
      <dt className="text-xs text-muted">{term}</dt>
      <dd className="text-ink">{children}</dd>
    </div>
  );
}
