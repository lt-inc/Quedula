# TikTok Audit Compliance — Group 1 (Critical)

## Goal
Implement 4 critical TikTok API compliance features required to pass audit: dynamic privacy dropdown, commercial content disclosure, music usage confirmation, greyed-out interactions.

## Mode
Feature

## Subtasks

### Backend
- [ ] [backend-dev] BE-1: Add interaction restriction fields (comment_disabled, duet_disabled, stitch_disabled) to Account model, AccountOut schema, refresh/create logic + Alembic migration
- [ ] [backend-dev] BE-2: Add commercial content fields (brand_content_toggle, brand_organic_toggle) to Schedule model, ScheduleCreate/Out schemas, publisher + tiktok client + Alembic migration. Validate branded content can't use SELF_ONLY privacy.

### Frontend
- [ ] [frontend-dev] FE-1: Update Account interface in api.ts with new fields: privacy_level_options, max_video_duration_sec, comment_disabled, duet_disabled, stitch_disabled
- [ ] [frontend-dev] FE-2: Dynamic privacy dropdown — populate from account.privacy_level_options, no default value, "-- Select privacy --" placeholder
- [ ] [frontend-dev] FE-3: Grey out disabled interactions — check selected account's restriction fields, disable and grey out checkboxes
- [ ] [frontend-dev] FE-4: Commercial content disclosure UI — toggle + "Your Brand" / "Branded Content" checkboxes + labels + privacy constraints
- [ ] [frontend-dev] FE-5: Music Usage Confirmation declaration — text before submit button, changes based on commercial content state

### Testing
- [ ] [tester-unit] TEST-1: Unit tests for new backend fields and validation logic
- [ ] [tester-e2e] E2E-1: Full schedule flow with all new fields

## Parallel Groups
Group 1 (backend, parallel): BE-1 + BE-2
Group 2 (frontend prereq): FE-1
Group 3 (frontend, parallel): FE-2 + FE-3
Group 4 (frontend, sequential): FE-4 (depends on FE-2)
Group 5 (frontend, sequential): FE-5 (depends on FE-4)
Group 6 (testing): TEST-1 (after BE-1, BE-2), then E2E-1 (after all)

## Notes
- BE-1 and BE-2 touch different models (account vs schedule) — safe to parallelize
- FE-2 through FE-5 all modify ScheduleForm.tsx — must be sequential despite different sections
- Alembic migration ordering: BE-1 → 0006, BE-2 → 0007 (must coordinate down_revision)
- Verify TikTok creator_info field names against actual API responses (comment_disabled vs comment_enabled)
- Verify publish payload field names (brand_content_toggle, brand_organic_toggle) against TikTok docs
- Backend should also validate privacy_level against account's privacy_level_options in create_schedule
