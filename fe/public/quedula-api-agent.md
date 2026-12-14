# Quedula Publishing API instructions for agents

Reference: https://www.quedula.me/developers/api
API base URL: https://www.quedula.me/api/v1

## Credentials and first request

Read QUEDULA_API_KEY from the execution environment. Send it only to the API base URL in the Authorization: Bearer header. Keep it out of chat, source files, logs, and tool output. The account owner issues the key in Quedula → API access after connecting and selecting channels. Free access includes three active channels and up to 120 publications within the current UTC calendar month. Allow up to five TikTok posts per channel per rolling 24 hours and two YouTube uploads per user per Pacific day. Quedula counts other dispatch attempts against daily capacity. Shared platform limits can pause a schedule. Inspect the reason and wait for capacity before resuming in the calendar.

Start with a read-only channel check:

    curl --fail-with-body https://www.quedula.me/api/v1/accounts \
      -H "Authorization: Bearer $QUEDULA_API_KEY"

Use the returned id as account_id. Match the intended platform and channel, check can_post, and use privacy_level_options.options. An empty list means the owner should check channel selection and limits in settings.

## Upload, schedule, verify

1. Confirm the intended channel, video file, publication time and time zone, visibility, and platform metadata from the user's request. Resolve ambiguities before writing. Choose a timestamp inside the plan's active period.
2. POST /videos/upload as multipart/form-data with the video in the file part and a required title. Optional parts are description and hashtags (string). Free API uploads must fit within 2 GiB across the video library. On 413 check remaining space. Read id from the response. Reuse that video_id for additional posts with the same asset.
3. POST /schedules with Content-Type: application/json and Idempotency-Key (1–128 bytes). Include video_id, account_id, and a future scheduled_at in RFC 3339 with an offset.
4. A new schedule returns HTTP 201. Store its id. The response confirms creation in the calendar. Use GET /schedules/{id}/status to verify publication.

For YouTube send youtube_privacy (public, unlisted, or private) and the intended youtube_title. Optional settings include youtube_description, youtube_tags (array of strings), youtube_made_for_kids (boolean), and youtube_category_id (string).

For TikTok send caption and privacy_level (one of the values returned for the selected account). Set the relevant commercial disclosures with brand_content_toggle and brand_organic_toggle. Interaction flags are disable_comments, disable_duet, and disable_stitch. The API defaults all three to true. Respect the destination account's interaction flags and allowed privacy settings.

## Other operations

- GET /schedules lists API posts. Use start, end (RFC 3339), and account_id to narrow the list.
- GET /schedules/{id}/status returns status, platform, published_at, error_message, and platform fields such as youtube_url or tiktok_publish_id.
- PATCH /schedules/{id} updates scheduled_at and platform settings before dispatch.
- DELETE /schedules/{id} cancels an unsubmitted post and returns 204, including on repeat cancellation.

## Safe retries and error handling

- When a create times out or returns an ambiguous server error, retry only with the same Idempotency-Key and byte-for-byte request body. An accepted replay returns the same schedule with 200. Use a new key for each intentionally separate publication. A different body with an existing key returns 409.
- pending, publishing, and paused are unfinished. Poll with backoff. Report published as success. If failed, surface error_message. For unconfirmed, check the result on the platform before trying to create another post.
- 401 means check the API key. 402 means check the active plan and publication date. 403 means check the selected API channel. 409 can mean a conflicting idempotency key or a post that is already being dispatched. 422 means correct the named field or platform constraint. 429 means check the daily posting window, plan usage and reserved slots.
- A scheduled post reserves a slot. A confirmed publication spends it. Cancellation before dispatch or a definitive failure releases it.
- Summarize the schedule id, channel, scheduled time and time zone, privacy, and current status for the user.

## Integrations

- Local MCP stdio server and setup: https://www.quedula.me/guides/mcp
- Importable n8n publishing workflow: https://www.quedula.me/guides/n8n
- Signed webhook events: https://www.quedula.me/guides/webhooks
- Each verified ltID FREE+ channel subscription adds one active API account while subscribed.
- Optional cleanup removes published media after 7, 14 or 30 days. Reuse an ID only while the file remains available.

## Smart publishing queue

Create a flow in https://www.quedula.me/flows and select an active API destination,
visibility, weekdays, local times and an IANA time zone. Each flow has one destination.
For selective imports use Library and API. For automatic intake use new web/API uploads,
direct bot videos or posts from one verified Telegram channel. Multiple flows can consume
the same input. Check existing flows BEFORE uploading to avoid duplicate publications.

Use the same Bearer token as for publishing. Get the user's approval for the flow,
video order and privacy before enqueuing. Do not separately schedule the same video.

```sh
curl -H "Authorization: Bearer $QUEDULA_API_KEY" https://www.quedula.me/api/v1/flows
curl -X POST https://www.quedula.me/api/v1/flows/queue \
  -H "Authorization: Bearer $QUEDULA_API_KEY" -H "Content-Type: application/json" \
  -d '{"id":"FLOW_UUID","videos":["VIDEO_UUID_1","VIDEO_UUID_2"]}'
```

Replace placeholders with UUIDs. Submit 1–100 videos per call in the desired order.
A video can enter a given flow once. The result contains the number added, which may
be smaller than requested. Unavailable, paused or all-duplicate submissions return 422.
Read flows again to inspect the first 100 items per flow. Review mode requires approval.
Ready items wait for a free slot within the current tariff, looking up to 31 days ahead.
Once scheduled, quota is reserved and normal calendar controls apply. Pausing or deleting
a flow does not cancel scheduled posts. Verify the schedule status before reporting success.
