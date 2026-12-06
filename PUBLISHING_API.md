# Quedula Publishing API

See the [public integration guide](https://www.quedula.me/developers/api) and [agent instructions](https://www.quedula.me/quedula-api-agent.md) for user-facing setup and examples.

## Enablement

Deploy ltID product access before enabling the API. Register the Quedula OAuth client in ltID with `"product":"quedula"` and the callback `https://www.quedula.me/api/auth/ltid/callback`. Use the actual Quedula frontend URL on other deployments. The client does not need AI wallet access.

Set `LTID_CLIENT_SECRET` in the backend secret store. Set `LTID_CLIENT_ID` if it differs from `quedula`. `LTID_PUBLIC_URL` is the issuer and `LTID_INTERNAL_URL` is the backend address. Both default to `https://auth.legendary-trio.me`. Existing deployments use local sign-in until the secret is configured. Existing users can choose **Link an existing Quedula profile** on their first sign-in and confirm their old credentials. An existing profile with a matching email also leads to that confirmation step.

Assign a Quedula tariff in ltID. Connect channels through TikTok and YouTube OAuth in **Accounts**. In **Settings → Publishing API**, select the channels available to the API and create a key. Keep it on the calling server and send `Authorization: Bearer <key>`.

## Endpoints

Paths are relative to `https://www.quedula.me/api/v1`.

| Method and path | Purpose |
| --- | --- |
| `GET /accounts` | List API-active channels and publishing settings. |
| `POST /videos/upload` | Upload multipart `file` with optional `title`, `description` and `hashtags`. |
| `POST /schedules` | Create a calendar entry. Include an `Idempotency-Key` header with 1–128 bytes. |
| `GET /schedules` | List API publications. Optional filters are `start`, `end` and `account_id`. |
| `GET /schedules/{id}/status` | Read a publication's status and any provider result. |
| `PATCH /schedules/{id}` | Change time or platform settings before dispatch. |
| `DELETE /schedules/{id}` | Cancel an unsubmitted publication. A repeated cancellation returns `204`. |

Example YouTube schedule body. Use your own IDs and a time inside the assigned tariff.

```json
{
  "video_id": "00000000-0000-4000-8000-000000000001",
  "account_id": "00000000-0000-4000-8000-000000000002",
  "scheduled_at": "2027-01-05T18:00:00+07:00",
  "youtube_title": "Example video",
  "youtube_privacy": "unlisted"
}
```

For TikTok, send `caption` and `privacy_level`. Use the options from `privacy_level_options.options`. Specify any applicable commercial content disclosure and interaction settings in accordance with the published rules and the approved integration.

A create returns `201` with a schedule ID. An exact body replay with the same idempotency key returns that schedule. A different body with the same key returns `409`. An exhausted publication limit returns `429`. An inactive tariff or a date outside its period returns `402`.

## Quota and recovery

Each scheduled channel reserves a separate slot. A confirmed result spends the reservation. YouTube processing is checked through [videos.list](https://developers.google.com/youtube/data/reference/rest/v3/videos/list). Cancellation before dispatch and definitive failure release the slot. Review an `unconfirmed` result against the provider before scheduling a replacement.

After a product block, unsubmitted posts are paused. The user signs in again, issues a new API key, and resumes paused entries explicitly in the calendar. The worker continues to check the results of submissions already started.

For a local reservation integration test, set `QUEDULA_TEST_DATABASE_URL` to a disposable PostgreSQL database and run `go test ./internal/store` from `be`.
