import { useTranslations } from 'next-intl';

export type PrivacyLevel =
  | 'PUBLIC_TO_EVERYONE'
  | 'MUTUAL_FOLLOW_FRIENDS'
  | 'FOLLOWER_OF_CREATOR'
  | 'SELF_ONLY'
  // YouTube
  | 'public'
  | 'unlisted'
  | 'private';

export const PRIVACY_LABELS: Record<PrivacyLevel, string> = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me',
  public: 'Public',
  unlisted: 'Unlisted',
  private: 'Private',
};

/** Plain English label (non-React contexts such as e2e helpers). */
export function privacyLabel(level: string): string {
  return PRIVACY_LABELS[level as PrivacyLevel] ?? level;
}

/** Locale-aware label lookup. */
export function usePrivacyLabel(): (level: string) => string {
  const t = useTranslations('privacy');
  return (level: string) => (level in PRIVACY_LABELS ? t(level as PrivacyLevel) : level);
}
