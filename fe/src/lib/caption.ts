// TikTok post caption: one text the user sees, edits and that is sent as post_info.title.
// Must stay in sync with be/app/services/caption.py.

export const MAX_CAPTION_LENGTH = 2200; // UTF-16 code units, same as JS string length

export function buildCaption(
  title?: string | null,
  description?: string | null,
  hashtags?: string | null,
): string {
  return [title, description, hashtags]
    .map((p) => (p ?? '').trim())
    .filter(Boolean)
    .join('\n');
}
