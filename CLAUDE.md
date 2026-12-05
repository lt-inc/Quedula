# CLAUDE.md — Naebalus (Quedula)

SaaS-платформа для планирования и автопубликации видео в TikTok через официальный API.

**Dev-название:** naebalus / naeb  
**Публичное название:** Quedula  
**URL:** https://www.quedula.me

---

## Архитектура

```
www.quedula.me/     → naeb-fe (Next.js, port 3000)
www.quedula.me/api/ → naeb-be (Go, port 8000; ingress не срезает /api — сервер срезает префикс сам)
```

- **Backend:** Go (net/http + pgx), один бинарь: HTTP API + воркер публикации
- **Frontend:** Next.js 15 + TypeScript + TailwindCSS. Дизайн-система — `DESIGN.md` (Hallmark, тема Midnight): токены в `fe/src/styles/tokens.css`, утилиты из `fe/tailwind.config.ts`; литеральные цвета в компонентах запрещены
- **DB:** PostgreSQL 17, база `naeb`, юзер `naeb`, пароль в `naeb-secret`
- **Storage:** MinIO, бакет `naeb`
- **K8s namespace:** `admin`
- **Tracing:** OpenTelemetry → Tempo (OTLP gRPC)
- **Logging:** JSON stdout (slog; поля `level`/`msg`, promtail их разбирает)

## Running

```bash
# Backend (локально): нужны Postgres, MinIO, ffmpeg/ffprobe в PATH
cd be && go test ./... && go run ./cmd/naebalus   # env — см. be/docker/.env.example

# Frontend (локально)
cd fe && npm install && npm run dev
```

Миграции применяются автоматически при старте (встроены в бинарь).

## Структура

```
naebalus/
├── be/
│   ├── cmd/naebalus/main.go     # entrypoint: конфиг, миграции, воркер, HTTP, graceful shutdown
│   ├── internal/
│   │   ├── config/              # env-конфиг (имена переменных те же, что у старого Python-сервиса)
│   │   ├── migrate/sql/*.sql    # миграции (embed). 0001_baseline = схема после Alembic 0010
│   │   ├── model/, store/       # сущности и SQL (pgx)
│   │   ├── api/                 # HTTP: auth, accounts, videos, schedules, media, middleware
│   │   ├── publisher/           # TikTok Direct Post: creator sync, start/poll, worker (lease, unconfirmed)
│   │   ├── tiktok/              # клиент TikTok API + классификация ошибок
│   │   ├── rules/               # caption (UTF-16 лимит) и post_rules (валидация по creator_info)
│   │   ├── storage/, media/     # MinIO; ffprobe/ffmpeg (duration, thumbnail)
│   │   ├── editor/              # AI-видеоредактор: EditSpec, ffmpeg-фильтры, LUT, LLM-планировщик, CPU-воркер (см. EDITOR.md)
│   │   ├── crypto/              # Fernet (совместим с токенами, зашифрованными Python-версией)
│   │   ├── mail/                # SMTP (STARTTLS)
│   │   └── obs/                 # Prometheus + OpenTelemetry
│   ├── go.mod
│   └── docker/Dockerfile
├── fe/                          # Next.js (вкладка /editor — components/editor/)
├── editor-gpu/                  # Python GPU-воркер редактора (RVM, Depth Anything, Whisper) на ru-lt-inc
├── EDITOR.md                    # контракт редактора: EditSpec, API, внутренний API GPU-воркера
├── .github/workflows/deploy.yml
├── PLAN.md
├── DESIGN.md
└── CLAUDE.md
```

## Studio AI assistant

Вкладка `/studio` (FilmCraft/EffectCraft в iframe) + чат `fe/src/components/studio/StudioChat.tsx`. Цикл агента живёт в браузере: страница шлёт диалог в `POST /api/studio/agent/step` (`be/internal/api/studio.go`, `be/internal/editor/agent.go`, провайдер и модель те же, что у планировщика), получает tool_use, выполняет его через `window.effectcraft` (`execute/commands/inspect/screenshot/renderFrame`) в iframe и возвращает результат следующим шагом. Бэк без состояния; расход пишется в `edit_plan_usage`. У FilmCraft в веб-сборке такого API пока нет (чат для него отключён, пока не появится `window.filmcraft.execute`).

## K8s

- **Namespace:** `admin`
- **Манифест:** `k3s/admin/naebalus.yml`
- **Ingress:** `k3s/ingress/ingress.yml` → `naebalus-ingress` (без basic auth)
- **Secrets:** `naeb-secret` (DATABASE_URL, TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, ENCRYPTION_KEY)
- **Shared secrets:** `s3-secret` (S3_ACCESS_KEY, S3_SECRET_KEY)

## CI/CD

GitHub Actions: `.github/workflows/deploy.yml`  
Trigger: push to master / workflow_dispatch. Перед сборкой образа бэкенда — `go vet` и `go test`  
Images: `registry.legendary-trio.me/lt-inc/naebalus-be:latest` и `naebalus-fe:latest`  
Deploy: `actions-hub/kubectl` с `KUBE_HOST` / `KUBE_TOKEN` / `KUBE_CA`

## Environment Variables

| Переменная | Откуда | Описание |
|---|---|---|
| `DATABASE_URL` | `naeb-secret` | postgresql://naeb:PASSWORD@postgres.infra.svc:5432/naeb (старый префикс `postgresql+asyncpg://` тоже принимается) |
| `S3_ENDPOINT` | ConfigMap | minio.infra.svc:9000 |
| `S3_ACCESS_KEY` | `s3-secret` | MinIO access key |
| `S3_SECRET_KEY` | `s3-secret` | MinIO secret key |
| `S3_BUCKET` | ConfigMap | naeb |
| `TIKTOK_CLIENT_KEY` | `naeb-secret` | из TikTok Developer Portal |
| `TIKTOK_CLIENT_SECRET` | `naeb-secret` | из TikTok Developer Portal |
| `TIKTOK_REDIRECT_URI` | ConfigMap | https://www.quedula.me/api/auth/tiktok/callback |
| `GOOGLE_CLIENT_ID` | `naeb-secret` | Google OAuth web client (YouTube); пусто → YouTube выключен |
| `GOOGLE_CLIENT_SECRET` | `naeb-secret` | секрет Google OAuth клиента |
| `GOOGLE_REDIRECT_URI` | ConfigMap | https://www.quedula.me/api/auth/youtube/callback |
| `FRONTEND_URL` | ConfigMap | https://www.quedula.me |
| `ENCRYPTION_KEY` | `naeb-secret` | Fernet ключ для шифрования токенов (обязателен: без него сервис не стартует) |
| `SCHEDULER_INTERVAL_SEC` | ConfigMap | 30 |
| `OTEL_SERVICE_NAME` | ConfigMap | naebalus |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | ConfigMap | http://tempo.monitoring.svc:4317 |
| `MEDIA_PUBLIC_BASE_URL` | ConfigMap | https://www.quedula.me/api/media/ — префикс, с которого TikTok скачивает видео (PULL_FROM_URL) |
| `TOKEN_REFRESH_BUFFER_SEC` | ConfigMap | 600 — обновлять access token, если до истечения меньше |
| `PUBLISH_STATUS_TIMEOUT_HOURS` | ConfigMap | 24 — сколько ждать финальный статус TikTok до `unconfirmed` |
| `EDITOR_INTERNAL_ADDR` | — | внутренний listener для GPU-воркера (`:8001`, только в кластере); пусто → стадия GPU (`ai.*`) отключена |
| `OPENROUTER_API_KEY` | `naeb-secret` | ключ для текстового планировщика редактора; пусто → планировщик выключен |
| `OPENROUTER_MODEL` | — | модель планировщика через OpenRouter (по умолчанию `anthropic/claude-sonnet-4.5`) |
| `ANTHROPIC_API_KEY` | `naeb-secret` | ключ Anthropic (тот же, что у terex); нужен, если во вкладке AI панели terex выбран Anthropic |
| `ANTHROPIC_MODEL`, `EDITOR_LLM_PROVIDER`, `EDITOR_LLM_EFFORT` | — | значения по умолчанию, пока выбор не сохранён в панели (`claude-sonnet-5-5`, `openrouter`, пусто) |
| `EDITOR_CPU_CONCURRENCY` | — | параллельных ffmpeg-заданий редактора в naeb-be (1) |

## TikTok API

- **OAuth redirect:** `/api/auth/tiktok` → TikTok → `/api/auth/tiktok/callback`
- **Скоупы:** `video.publish`, `user.info.basic`
- **Direct Post:** включён в TikTok Developer Portal → Content Posting API
- **Загрузка видео:** только `PULL_FROM_URL`. TikTok скачивает файл с `MEDIA_PUBLIC_BASE_URL{token}` (`be/app/routers/media.py`, одноразовый токен на публикацию). Префикс `https://www.quedula.me/api/media/` должен быть верифицирован в TikTok Developer Portal → Manage URL properties; без редиректов.
- **creator_info:** в ответе нет флага «можно постить»; запрет приходит кодами ошибок (`spam_risk_*`, `reached_active_user_cap`) → `tiktok_accounts.can_post=false` + `can_post_reason`.
- **Подпись:** `schedules.caption` — ровно тот текст, который пользователь подтвердил; уходит в `post_info.title` (≤ 2200 UTF-16).
- **Sandbox ограничение:** до получения аудита можно публиковать только на приватные аккаунты (`SELF_ONLY` + аккаунт должен быть приватным в настройках TikTok)
- **Аудит:** не подан, ждём рабочее демо

## YouTube API

- **OAuth:** `GET /api/auth/youtube` (авторизованный, редирект на Google; state = Fernet(`user_id.PKCE verifier`), 5 мин) → `/api/auth/youtube/callback`. Скоуп только `youtube.force-ssl`, `access_type=offline`, `prompt=consent`, PKCE S256. После обмена `channels.list?mine=true` — ровно один канал.
- **Аккаунты:** строки `tiktok_accounts` с `platform='youtube'` (`tiktok_username` = id канала, `tiktok_nickname` = название). Токены шифруются как у TikTok. `invalid_grant` → `can_post=false` (нужно переподключить).
- **Загрузка:** resumable `videos.insert`, чанки 8 MiB из MinIO; `schedules.youtube_session_uri/youtube_offset` переживают рестарт. `init_sent_at` ставится перед последним чанком; потерянный ответ на него → `unconfirmed` (не переотправляется).
- **Ограничения:** квота ~1600 units на загрузку (10 000/день по умолчанию); у непроверенных (unaudited) проектов видео принудительно `private` — реальная приватность в `youtube_privacy_actual`.

## DB схема (база naeb)

- `users` — пользователи платформы
- `tiktok_accounts` — привязанные TikTok аккаунты (токены зашифрованы Fernet)
- `videos` — загруженные видео (хранятся в MinIO `naeb/videos/{user_id}/{filename}`)
- `edit_jobs` — задания AI-редактора (spec jsonb, стадии pre → gpu → post, lease; результат — новая строка в `videos`)
- `edit_looks` — сохранённые пользователем looks (цвет и/или custom-эффект от ИИ); показываются чипами «My looks» и даются планировщику как примеры
- `llm_settings` — выбор провайдера/модели планировщика из вкладки AI панели terex (scope `quedula`)
- `edit_plan_usage` — расход OpenRouter на планировщик редактора (cost_usd из usage.cost; привязывается к `edit_jobs` при создании задания)
- `schedules` — запланированные публикации (статусы: pending → publishing → published/failed/unconfirmed; unconfirmed = исход неизвестен, автоматически не переотправляется)

## Миграции БД

Схема раньше вела Alembic (0001–0010), теперь — встроенные SQL-файлы `be/internal/migrate/sql/NNNN_name.sql`
(таблица `schema_migrations`). Новая миграция = новый файл со следующим номером; изменённые файлы не редактировать.
На существующей БД с `alembic_version = 0010` baseline не выполняется, а помечается применённым.
Если Alembic на другой ревизии — сервис не стартует с понятной ошибкой (сначала доведите БД последним Python-образом).

## Известные проблемы / TODO

- [ ] Нет TikTok аудита — публикация только на приватные аккаунты
- [ ] Promtail не собирает логи из namespace `admin` (смотреть через `kubectl logs`)
- [ ] DNS `www.quedula.me` нужно добавить A-запись → 194.34.238.253

## Полезные команды

```bash
# Логи backend
kubectl logs -n admin deployment/naeb-be --follow

# Рестарт
kubectl rollout restart deployment/naeb-be -n admin
kubectl rollout restart deployment/naeb-fe -n admin

# Сбросить failed расписания
kubectl exec -it -n infra $(kubectl get pod -n infra -l app=postgres -o name) -- \
  psql -U postgres -d naeb -c "UPDATE schedules SET status='pending' WHERE status='failed';"

# Применить манифесты
cd ~/lt-inc/k3s && kubectl apply -f admin/naebalus.yml

# Секреты
kubectl get secret naeb-secret -n admin -o jsonpath='{.data.TIKTOK_CLIENT_KEY}' | base64 -d
```
