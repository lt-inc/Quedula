# CLAUDE.md — Naebalus (Quedula)

SaaS-платформа для планирования и автопубликации видео в TikTok через официальный API.

**Dev-название:** naebalus / naeb  
**Публичное название:** Quedula  
**URL:** https://www.quedula.me

---

## Архитектура

```
www.quedula.me/     → naeb-fe (Next.js, port 3000)
www.quedula.me/api/ → naeb-be (FastAPI, port 8000)
```

- **Backend:** Python 3.12 + FastAPI + SQLAlchemy async + asyncpg
- **Frontend:** Next.js 15 + TypeScript + TailwindCSS (HashiCorp dark design)
- **DB:** PostgreSQL 17, база `naeb`, юзер `naeb`, пароль в `naeb-secret`
- **Storage:** MinIO, бакет `naeb`
- **K8s namespace:** `admin`
- **Tracing:** OpenTelemetry → Tempo (OTLP gRPC)
- **Logging:** JSON stdout

## Running

```bash
# Backend (локально)
cd be && pip install -r requirements.txt
alembic upgrade head
uvicorn app.main:app --host 0.0.0.0 --port 8000

# Frontend (локально)
cd fe && npm install && npm run dev
```

## Структура

```
naebalus/
├── be/
│   ├── app/
│   │   ├── main.py          # FastAPI, root_path="/api", scheduler запускается тут
│   │   ├── config.py        # Pydantic Settings
│   │   ├── database.py      # AsyncEngine + get_db()
│   │   ├── models/          # user, account, video, schedule
│   │   ├── routers/         # auth, accounts, videos, schedules
│   │   ├── services/
│   │   │   ├── tiktok.py    # TikTok API client + Fernet шифрование токенов
│   │   │   ├── storage.py   # MinIO upload/download/delete
│   │   │   └── publisher.py # Полный flow публикации в TikTok
│   │   ├── scheduler/
│   │   │   └── worker.py    # asyncio loop каждые 30s
│   │   └── tracing.py       # OTel setup
│   ├── alembic/             # Миграции
│   ├── requirements.txt
│   └── docker/Dockerfile
├── fe/
│   ├── src/
│   │   ├── app/             # layout, page, dashboard, accounts, upload, schedule, calendar, privacy, terms
│   │   ├── components/      # ui/, layout/, accounts/, videos/, schedule/
│   │   └── lib/             # api.ts, utils.ts
│   └── docker/Dockerfile
├── .github/workflows/
│   └── deploy.yml           # trigger: push to master + release published
├── PLAN.md
├── DESIGN.md
└── CLAUDE.md
```

## K8s

- **Namespace:** `admin`
- **Манифест:** `k3s/admin/naebalus.yml`
- **Ingress:** `k3s/ingress/ingress.yml` → `naebalus-ingress` (без basic auth)
- **Secrets:** `naeb-secret` (DATABASE_URL, TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, ENCRYPTION_KEY)
- **Shared secrets:** `s3-secret` (S3_ACCESS_KEY, S3_SECRET_KEY)

## CI/CD

GitHub Actions: `.github/workflows/deploy.yml`  
Trigger: push to master или release published  
Images: `registry.legendary-trio.me/lt-inc/naebalus-be:latest` и `naebalus-fe:latest`  
Deploy: `actions-hub/kubectl` с `KUBE_HOST` / `KUBE_TOKEN` / `KUBE_CA`

## Environment Variables

| Переменная | Откуда | Описание |
|---|---|---|
| `DATABASE_URL` | `naeb-secret` | postgresql+asyncpg://naeb:PASSWORD@postgres.infra.svc:5432/naeb |
| `S3_ENDPOINT` | ConfigMap | minio.infra.svc:9000 |
| `S3_ACCESS_KEY` | `s3-secret` | MinIO access key |
| `S3_SECRET_KEY` | `s3-secret` | MinIO secret key |
| `S3_BUCKET` | ConfigMap | naeb |
| `TIKTOK_CLIENT_KEY` | `naeb-secret` | из TikTok Developer Portal |
| `TIKTOK_CLIENT_SECRET` | `naeb-secret` | из TikTok Developer Portal |
| `TIKTOK_REDIRECT_URI` | ConfigMap | https://www.quedula.me/api/auth/tiktok/callback |
| `FRONTEND_URL` | ConfigMap | https://www.quedula.me |
| `ENCRYPTION_KEY` | `naeb-secret` | Fernet ключ для шифрования токенов |
| `SCHEDULER_INTERVAL_SEC` | ConfigMap | 30 |
| `OTEL_SERVICE_NAME` | ConfigMap | naebalus |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | ConfigMap | http://tempo.monitoring.svc:4317 |
| `MEDIA_PUBLIC_BASE_URL` | ConfigMap | https://www.quedula.me/api/media/ — префикс, с которого TikTok скачивает видео (PULL_FROM_URL) |
| `TOKEN_REFRESH_BUFFER_SEC` | ConfigMap | 600 — обновлять access token, если до истечения меньше |
| `PUBLISH_STATUS_TIMEOUT_HOURS` | ConfigMap | 24 — сколько ждать финальный статус TikTok до `unconfirmed` |

## TikTok API

- **OAuth redirect:** `/api/auth/tiktok` → TikTok → `/api/auth/tiktok/callback`
- **Скоупы:** `video.publish`, `user.info.basic`
- **Direct Post:** включён в TikTok Developer Portal → Content Posting API
- **Загрузка видео:** только `PULL_FROM_URL`. TikTok скачивает файл с `MEDIA_PUBLIC_BASE_URL{token}` (`be/app/routers/media.py`, одноразовый токен на публикацию). Префикс `https://www.quedula.me/api/media/` должен быть верифицирован в TikTok Developer Portal → Manage URL properties; без редиректов.
- **creator_info:** в ответе нет флага «можно постить»; запрет приходит кодами ошибок (`spam_risk_*`, `reached_active_user_cap`) → `tiktok_accounts.can_post=false` + `can_post_reason`.
- **Подпись:** `schedules.caption` — ровно тот текст, который пользователь подтвердил; уходит в `post_info.title` (≤ 2200 UTF-16).
- **Sandbox ограничение:** до получения аудита можно публиковать только на приватные аккаунты (`SELF_ONLY` + аккаунт должен быть приватным в настройках TikTok)
- **Аудит:** не подан, ждём рабочее демо

## DB схема (база naeb)

- `users` — пользователи платформы
- `tiktok_accounts` — привязанные TikTok аккаунты (токены зашифрованы Fernet)
- `videos` — загруженные видео (хранятся в MinIO `naeb/videos/{user_id}/{filename}`)
- `schedules` — запланированные публикации (статусы: pending → publishing → published/failed/unconfirmed; unconfirmed = исход неизвестен, автоматически не переотправляется)

## Известные проблемы / TODO

- [ ] Нет авторизации — любой может зайти на сайт и увидеть аккаунты/видео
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
