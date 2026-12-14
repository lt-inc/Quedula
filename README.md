https://www.quedula.me

## Quedula flows and Telegram

Migration 0010 enables /flows and the queue worker in the API process. See
[PUBLISHING_API.md](PUBLISHING_API.md#smart-publishing-queue). Existing users have no
automatic sources until they opt in. Upload flows watch web and API uploads, excluding
editor output. Review is the UI default. Use manual scheduling for commercial disclosures.

For Telegram, inject QUEDULA_TELEGRAM_BOT_TOKEN into naeb-be from Infisical staging /
via the k3s manifest. Restart after synchronization. Use a dedicated bot without a webhook.
The worker uses outbound HTTPS long polling and one dedicated PostgreSQL connection.
Without the token, the library and API still work. Never paste credentials into logs.

Connect via /flows and complete the single-use Telegram link within ten minutes.
Send an MP4 video up to 20 MB in a private conversation or add the bot as admin
in your own public channel and send /channel @username in private. Refresh /flows
and create the corresponding flow. Only new posts are imported. The first 150
characters of the caption become the title. Use /queue, /approve ID or /skip ID.
Disconnecting pauses Telegram flows, leaving calendar entries intact.
