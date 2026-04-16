# TikTok Audit Compliance — Group 3 (UX)

## Goal
Post-publish notification and frontend status polling for scheduled posts.

## Mode
Feature

## Subtasks
- [ ] [frontend-dev] FE-10: Show success notification after scheduling with message "After publishing, it may take a few minutes for the content to process and be visible on your profile"
- [ ] [frontend-dev] FE-11: Auto-poll schedule statuses — ScheduleList polls /schedules every 15s while any schedule is in pending/publishing state

## Parallel Groups
Group 1: FE-10 + FE-11 (different components, can be done together)

## Notes
- FE-10 is in ScheduleForm.tsx (success message after submit)
- FE-11 is in ScheduleList.tsx (polling logic)
- Backend already has GET /schedules endpoint, no backend changes needed
