# Naebalus Dashboard Bugs

## Goal
Fix 3 UI bugs: broken account card display, wrong timezone in date picker, infinite loading on schedule submit.

## Mode
Bugfix

## Subtasks
- [x] [frontend-dev] Bug 1: Fix AccountCard — avatar not loading (Next.js Image missing remotePatterns), field mismatch (backend returns `created_at` not `connected_at`), nested Card causing layout squeeze
- [x] [frontend-dev] Bug 2: Fix toLocalDatetimeInput() — uses toISOString() which returns UTC, but datetime-local expects local time
- [x] [frontend-dev] Bug 3: Fix ScheduleForm — after successful submit, submitting state not reset + ScheduleList not refreshed (router.push to same page is no-op)

## Parallel Groups
Group 1: frontend-dev (all 3 bugs are frontend-only)
Group 2: cto review

## Notes
- Backend AccountOut returns created_at/updated_at, frontend Account interface expects connected_at — need to align
- TikTok avatar URLs are on p16-sign.tiktokcdn-us.com or similar CDN domains — need Next.js remotePatterns
- toLocalDatetimeInput slices ISO string which is UTC — must format using local Date methods instead
- ScheduleForm.handleSubmit does router.push('/schedule') on success but that's already the current page — need router.refresh() or callback pattern
