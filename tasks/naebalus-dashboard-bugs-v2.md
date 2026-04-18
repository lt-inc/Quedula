# Naebalus Dashboard Bugs v2

## Goal
Fix 3 production UI/UX bugs reported by users: (1) TikTok avatars don't load in Yandex/Opera browsers; (2) dashboard "Recent Videos" shows placeholder icon instead of actual video preview thumbnails; (3) email verification page shows "Verification failed" even when the email is already verified (caused by email clients prefetching the verification link).

## Mode
Bugfix

## Subtasks
- [ ] [backend-dev] Bug 1 (avatar proxy): Download TikTok avatar to MinIO when account is created / refreshed. Add GET `/accounts/{id}/avatar` endpoint that streams the stored image. Add `avatar_url` field in AccountOut pointing to `/api/accounts/{id}/avatar` (overriding the original TikTok CDN URL). Store a sha256 or original URL in DB so we know when to re-download on refresh.
- [ ] [backend-dev] Bug 2 (video thumbnails): On video upload, use ffmpeg to extract a single frame at ~1s (`ffmpeg -ss 1 -i input -vframes 1 -q:v 3 out.jpg`), upload to MinIO at `naeb/thumbnails/{video_id}.jpg`, save `thumbnail_key` on Video. Add GET `/videos/{id}/thumbnail` endpoint. Expose `thumbnail_url` in VideoOut (pointing to `/api/videos/{id}/thumbnail` when thumbnail_key exists, otherwise null). Also add a backfill migration/script or do lazy generation for existing videos (generate on first GET if missing).
- [ ] [backend-dev] Bug 3 (verify-email idempotent): In `/auth/verify-email` (be/app/routers/auth.py:296), when the token lookup fails, additionally look up the token by hash regardless of `used_at` — if found, used_at is within last 24h, and the associated user has `email_verified=True`, redirect to `/dashboard?verified=true` instead of `?error=invalid`. This handles email-client link prefetching (Outlook SafeLinks, Mail.ru antivirus, etc.) where the token gets consumed before the user clicks.
- [ ] [frontend-dev] Bug 1 FE: Ensure AccountCard uses the backend-provided `avatar_url` (already the case) and switch the Next.js `<Image>` to `unoptimized` for avatars (since they are now same-origin and small) OR keep Image but make sure new `/api/accounts/{id}/avatar` host (same origin) works without remotePatterns. Verify in Yandex/Opera.
- [ ] [frontend-dev] Bug 2 FE: Verify VideoCard already consumes `video.thumbnail_url`; add `unoptimized` or confirm same-origin loader. Make sure dashboard Recent Videos and /upload video list show thumbnails.
- [ ] [cto] Code review of backend & frontend changes (idempotency of verify-email, MinIO key layout, ffmpeg invocation safety, auth on avatar/thumbnail endpoints).

## Parallel Groups
Group 1 (backend work — sequential within itself but independent from FE): backend-dev
Group 2 (after backend endpoints exist): frontend-dev
Group 3: cto review

## Notes
- Root cause of bug 1 is almost certainly Yandex Browser / Opera tracking-protection block-lists flagging `*.tiktokcdn-us.com` as a tracker. Proxying through own domain eliminates the problem once and for all and also makes avatars survive TikTok URL expiry.
- Root cause of bug 3 is email-provider link prefetching (very common with Microsoft SafeLinks, Mail.ru, some corporate gateways) — the token is consumed before the user clicks. Idempotent handling is the correct fix; an alternative (requiring POST / user click confirmation page) would require email template changes.
- For ffmpeg in backend container: check Dockerfile includes ffmpeg (`apt-get install -y ffmpeg`). If not, add it.
- Avatar caching: set `Cache-Control: public, max-age=86400` on the proxy endpoint; do not require auth (it's a public-ish image; or require user session depending on policy — decide with CTO).
- Thumbnail endpoint: require auth (same-user only), since video may be private.
