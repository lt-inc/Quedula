# TikTok Audit Compliance — Group 2

## Goal
Implement 4 TikTok audit requirements: display creator nickname in form, check can_post, validate video duration, show video preview in schedule form.

## Mode
Feature

## Subtasks
- [ ] [backend-dev] BE-3: Add `can_post` field — persist from creator_info response, return in AccountOut. Refresh it on account refresh + OAuth callback.
- [ ] [frontend-dev] FE-6: Show creator nickname in account select dropdown (e.g. "@username — Nickname")
- [ ] [frontend-dev] FE-7: Check `can_post` — when account selected, if can_post is false, show warning and disable submit
- [ ] [frontend-dev] FE-8: Validate video duration — when video selected, check against selected account's max_video_duration_sec, show error if exceeds
- [ ] [frontend-dev] FE-9: Video preview — show thumbnail or video player when video is selected in schedule form

## Parallel Groups
Group 1: BE-3 (backend)
Group 2 (after BE-3): FE-6 + FE-7 + FE-8 + FE-9 (all frontend, same file)

## Notes
- can_post field name in TikTok API response needs verification — might be under creator_info data
- Video duration is already stored in videos table (duration_sec), max is in account (max_video_duration_sec)
- Video thumbnail_url is already in Video model but may be null
