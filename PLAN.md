# Naebalus — Step-by-Step Implementation Plan

SaaS-платформа для планирования и автопубликации видео в TikTok через официальный API.

## Архитектура

```
                    +-------------------+
                    |   Next.js (FE)    |
                    |  www.legendary-trio.me |
                    |                   |
                    +--------+----------+
                             |
                             | REST API
                             v
                    +-------------------+
                    |   Python (BE)     |
                    |   FastAPI         |
                    +---+--------+------+
                        |        |
              +---------+        +----------+
              v                             v
     +----------------+          +-------------------+
     |  PostgreSQL     |          |   MinIO            |
     |  DB: naeb       |          |   Bucket: naeb     |
     +----------------+          +-------------------+
              |
              v
     +-------------------+
     |  Scheduler Worker  |
     |  (cron / asyncio)  |
     +--------+----------+
              |
              v
     +-------------------+
     |  TikTok API       |
     |  Content Posting   |
     +-------------------+
```

**Стек:**
- **FE:** Next.js 15 + TypeScript + TailwindCSS (дизайн по DESIGN.md — HashiCorp style)
- **BE:** Python 3.12 + FastAPI + SQLAlchemy + asyncpg
- **DB:** PostgreSQL 17 (база `naeb`, shared инстанс из infra)
- **Storage:** MinIO (бакет `naeb`)
- **Tracing:** OpenTelemetry → Tempo (OTLP gRPC)
- **Logging:** stdout JSON → Promtail → Loki → Grafana
- **Infra:** k3s, namespace `admin` (рядом с terex)

---

## Фаза 0 — Подготовка инфраструктуры

> Цель: подготовить всё что нужно до написания кода.

### 0.1 TikTok Developer Portal
- [ ] Зарегистрировать приложение на developers.tiktok.com
- [ ] Добавить Login Kit + Content Posting API (Direct Post)
- [ ] Получить `client_key` и `client_secret`
- [ ] Подать на аудит скоупа `video.publish` (упрощённая схема — 3 своих аккаунта)

### 0.2 Privacy Policy страница
- [ ] Создать `legendary-trio.me/privacy` — статическая страница
- [ ] Минимум: какие данные, зачем, кому не передаём
- [ ] Добавить nginx location в ingress для этой страницы

### 0.3 PostgreSQL — база naeb
- [ ] Создать базу `naeb` в существующем PostgreSQL инстансе
- [ ] Создать пользователя `naeb` с доступом только к этой базе
- [ ] Добавить секрет `naeb-db-secret` в `k3s/secrets/create-secrets.sh`

### 0.4 MinIO — бакет naeb
- [ ] Создать бакет `naeb` в существующем MinIO
- [ ] Секреты S3 уже есть (`s3-secret`), переиспользуем

### 0.5 DNS + Ingress
- [ ] Домен: `www.legendary-trio.me` (сабдомен `www`)
- [ ] DNS: A-запись `www.legendary-trio.me` → IP кластера (194.34.238.253)
- [ ] TLS: переиспользовать wildcard `*.legendary-trio.me` cert (`legendary-trio-tls`)

---

## Фаза 1 — Backend: Core API

> Цель: рабочий API без фронта. Тестируем через Swagger/curl.

### 1.1 Проект и структура

```
naebalus/
├── be/
│   ├── app/
│   │   ├── main.py              # FastAPI app, lifespan, middleware
│   │   ├── config.py            # Pydantic Settings (env vars)
│   │   ├── database.py          # SQLAlchemy async engine + session
│   │   ├── models/              # SQLAlchemy ORM models
│   │   │   ├── user.py          # Пользователь (TikTok OAuth)
│   │   │   ├── account.py       # Привязанный TikTok аккаунт
│   │   │   ├── video.py         # Загруженное видео
│   │   │   └── schedule.py      # Запланированная публикация
│   │   ├── routers/             # API endpoints
│   │   │   ├── auth.py          # TikTok OAuth flow
│   │   │   ├── accounts.py      # CRUD TikTok аккаунтов
│   │   │   ├── videos.py        # Upload / list / delete видео
│   │   │   └── schedules.py     # CRUD расписаний публикаций
│   │   ├── services/            # Business logic
│   │   │   ├── tiktok.py        # TikTok API client (OAuth + Content Posting)
│   │   │   ├── storage.py       # MinIO upload/download
│   │   │   └── publisher.py     # Логика публикации видео в TikTok
│   │   ├── scheduler/           # Background worker
│   │   │   └── worker.py        # Asyncio loop: проверяет schedule, публикует
│   │   └── tracing.py           # OpenTelemetry setup
│   ├── alembic/                 # Миграции БД
│   │   └── versions/
│   ├── alembic.ini
│   ├── requirements.txt
│   └── docker/
│       ├── Dockerfile
│       └── .env.example
├── fe/                          # (Фаза 2)
├── DESIGN.md
└── PLAN.md
```

### 1.2 Модели БД (PostgreSQL `naeb`)

```sql
-- Пользователь платформы (пока = владелец, потом = SaaS юзер)
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    name VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT now()
);

-- Привязанный TikTok аккаунт
CREATE TABLE tiktok_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    tiktok_username VARCHAR(255) NOT NULL,
    tiktok_nickname VARCHAR(255),
    avatar_url TEXT,
    access_token TEXT NOT NULL,        -- зашифрован
    refresh_token TEXT NOT NULL,       -- зашифрован
    token_expires_at TIMESTAMPTZ NOT NULL,
    privacy_level_options JSONB,       -- доступные уровни приватности
    max_video_duration_sec INT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- Загруженное видео
CREATE TABLE videos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(500) NOT NULL,
    description TEXT,
    hashtags TEXT,
    filename VARCHAR(255) NOT NULL,
    minio_object_key VARCHAR(500) NOT NULL,  -- путь в бакете naeb
    file_size BIGINT NOT NULL,
    duration_sec INT,
    thumbnail_key VARCHAR(500),               -- превью в MinIO
    status VARCHAR(50) DEFAULT 'uploaded',    -- uploaded, scheduled, publishing, published, failed
    created_at TIMESTAMPTZ DEFAULT now()
);

-- Запланированная публикация
CREATE TABLE schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    video_id UUID REFERENCES videos(id) ON DELETE CASCADE,
    account_id UUID REFERENCES tiktok_accounts(id) ON DELETE CASCADE,
    scheduled_at TIMESTAMPTZ NOT NULL,        -- дата + время публикации
    privacy_level VARCHAR(50) DEFAULT 'PUBLIC_TO_EVERYONE',
    disable_comments BOOLEAN DEFAULT false,
    disable_duet BOOLEAN DEFAULT false,
    disable_stitch BOOLEAN DEFAULT false,
    status VARCHAR(50) DEFAULT 'pending',     -- pending, publishing, published, failed
    tiktok_publish_id VARCHAR(255),           -- publish_id от TikTok API
    error_message TEXT,
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now()
);
```

### 1.3 API Endpoints

| Method | Path | Описание |
|--------|------|----------|
| `GET` | `/auth/tiktok` | Redirect на TikTok OAuth |
| `GET` | `/auth/tiktok/callback` | OAuth callback, сохраняет токены |
| `GET` | `/accounts` | Список привязанных TikTok аккаунтов |
| `DELETE` | `/accounts/{id}` | Отвязать аккаунт |
| `POST` | `/accounts/{id}/refresh` | Принудительно обновить creator info |
| `POST` | `/videos/upload` | Загрузить видео (multipart → MinIO) |
| `GET` | `/videos` | Список видео пользователя |
| `DELETE` | `/videos/{id}` | Удалить видео (MinIO + DB) |
| `POST` | `/schedules` | Создать публикацию (video_id + account_id + datetime) |
| `GET` | `/schedules` | Список запланированных публикаций |
| `PATCH` | `/schedules/{id}` | Изменить время / параметры |
| `DELETE` | `/schedules/{id}` | Отменить публикацию |
| `GET` | `/schedules/{id}/status` | Статус публикации (polling TikTok) |

### 1.4 TikTok OAuth Flow

```
1. FE вызывает GET /auth/tiktok
2. BE генерирует state, сохраняет в session/cookie
3. BE редиректит на:
   https://www.tiktok.com/v2/auth/authorize/
     ?client_key={TIKTOK_CLIENT_KEY}
     &scope=video.publish
     &response_type=code
     &redirect_uri=https://www.legendary-trio.me/api/auth/tiktok/callback
     &state={state}
4. Пользователь авторизуется в TikTok
5. TikTok редиректит на callback с ?code=...&state=...
6. BE обменивает code → access_token + refresh_token
7. BE вызывает Query Creator Info → сохраняет username, avatar, privacy_levels
8. BE сохраняет аккаунт в tiktok_accounts
9. Redirect на FE: /dashboard?account_added=true
```

### 1.5 Scheduler Worker

Фоновый процесс (asyncio) внутри того же контейнера:

```python
async def scheduler_loop():
    """Каждые 30 секунд проверяет schedule на публикации."""
    while True:
        now = datetime.utcnow()
        # Найти все schedules где scheduled_at <= now AND status = 'pending'
        pending = await get_pending_schedules(now)
        for schedule in pending:
            await publish_video(schedule)  # TikTok API: init → upload → status
        await asyncio.sleep(30)
```

### 1.6 Tracing + Logging

- **OpenTelemetry:** `OTEL_EXPORTER_OTLP_ENDPOINT=http://tempo.monitoring.svc:4317`
- **Logging:** JSON format в stdout, Promtail подхватывает автоматически из `/var/log/pods/`
- Трейсы: каждый API request + каждая публикация в TikTok = отдельный trace
- Spans: `oauth_callback`, `upload_video_to_minio`, `tiktok_init_publish`, `tiktok_upload_chunk`, `tiktok_check_status`

---

## Фаза 2 — Frontend: UI

> Цель: рабочий интерфейс по дизайн-системе из DESIGN.md.

### 2.1 Проект и структура

```
naebalus/
├── fe/
│   ├── src/
│   │   ├── app/
│   │   │   ├── layout.tsx           # Root layout, fonts, theme
│   │   │   ├── page.tsx             # Landing / login
│   │   │   ├── dashboard/
│   │   │   │   └── page.tsx         # Основная страница: аккаунты + видео + расписание
│   │   │   ├── accounts/
│   │   │   │   └── page.tsx         # Управление TikTok аккаунтами
│   │   │   ├── upload/
│   │   │   │   └── page.tsx         # Загрузка видео
│   │   │   └── schedule/
│   │   │       └── page.tsx         # Планирование публикаций
│   │   ├── components/
│   │   │   ├── ui/                  # Базовые компоненты (Button, Input, Card, Badge)
│   │   │   ├── layout/              # Nav, Sidebar, Footer
│   │   │   ├── accounts/            # AccountCard, ConnectButton
│   │   │   ├── videos/              # VideoCard, UploadForm, VideoList
│   │   │   └── schedule/            # ScheduleForm, ScheduleList, DateTimePicker
│   │   ├── lib/
│   │   │   ├── api.ts               # Fetch wrapper для BE
│   │   │   └── utils.ts
│   │   └── styles/
│   │       └── globals.css          # TailwindCSS + HashiCorp design tokens
│   ├── public/
│   ├── next.config.ts
│   ├── tailwind.config.ts           # Кастомная тема по DESIGN.md
│   ├── package.json
│   └── docker/
│       ├── Dockerfile
│       └── .env.example
```

### 2.2 Дизайн-система (DESIGN.md → TailwindCSS)

Конвертировать токены из DESIGN.md в `tailwind.config.ts`:

```ts
// tailwind.config.ts — ключевые маппинги
{
  theme: {
    extend: {
      colors: {
        'surface-dark': '#15181e',
        'surface-darkest': '#0d0e12',
        'text-light': '#efeff1',
        'text-secondary': '#d5d7db',
        'text-helper': '#656a76',
        'border-subtle': 'rgba(178, 182, 189, 0.4)',
        'action-blue': '#1060ff',
        'link-blue': '#2264d6',
      },
      fontFamily: {
        brand: ['var(--font-brand)', 'system-ui'],  // Inter или Geist как замена HashiCorp Sans
        body: ['system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        'subtle': '3px',
        'standard': '4px',
        'comfortable': '5px',
        'card': '8px',
      },
      boxShadow: {
        'whisper': 'rgba(97,104,117,0.05) 0px 1px 1px, rgba(97,104,117,0.05) 0px 2px 2px',
      },
    },
  },
}
```

### 2.3 Страницы

**Landing (`/`)**
- Dark hero (#15181e) — заголовок 82px, описание сервиса
- CTA: "Connect TikTok Account"

**Dashboard (`/dashboard`)**
- Список подключённых аккаунтов (аватар, username, статус)
- Последние загруженные видео
- Ближайшие запланированные публикации
- Quick actions: Upload Video, Schedule Post

**Accounts (`/accounts`)**
- Карточки аккаунтов (аватар, username, privacy options, max duration)
- Кнопка "Connect New Account" → OAuth flow
- Кнопка "Disconnect" для каждого аккаунта

**Upload (`/upload`)**
- Drag & drop зона для видео
- Поля: title, description, hashtags
- Preview загруженного видео
- Прогресс-бар загрузки

**Schedule (`/schedule`)**
- Список всех видео (выбрать одно)
- Выбор аккаунта (dropdown)
- DateTimePicker — дата + время публикации
- Настройки: privacy, comments, duet, stitch
- Список запланированных с статусами (pending / publishing / published / failed)

---

## Фаза 3 — Scheduler Worker + TikTok Publishing

> Цель: автоматическая публикация по расписанию.

### 3.1 Publishing Flow

```
1. Scheduler находит schedule где scheduled_at <= now AND status = 'pending'
2. Обновляет status → 'publishing'
3. Скачивает видео из MinIO (бакет naeb)
4. Вызывает TikTok API:
   a. POST /v2/post/publish/creator_info/query/ — проверить что аккаунт живой
   b. POST /v2/post/publish/video/init/ — получить upload_url
   c. PUT {upload_url} — загрузить файл чанками
   d. POST /v2/post/publish/status/fetch/ — проверить статус
5. Обновляет status → 'published' или 'failed' + error_message
6. Обновляет video.status → 'published'
```

### 3.2 Token Refresh

```
- При каждом запросе к TikTok API проверяем token_expires_at
- Если < 7 дней до истечения → refresh
- POST https://open.tiktokapis.com/v2/oauth/token/
    grant_type=refresh_token
    refresh_token={refresh_token}
- Обновляем access_token, refresh_token, token_expires_at в БД
```

### 3.3 Error Handling

| Ошибка | Действие |
|--------|----------|
| `access_token_invalid` | Попробовать refresh. Если не помог — пометить аккаунт как disconnected |
| `spam_risk_too_many_posts` | Отложить на 24 часа, status → 'pending', reschedule |
| `rate_limit_exceeded` | Retry через 60 секунд (exponential backoff) |
| `reached_active_user_cap` | Отложить на 24 часа |
| Network error | Retry 3 раза с backoff |

---

## Фаза 4 — K3s Deployment

> Цель: развернуть в кластере рядом с остальными сервисами.

### 4.1 Namespace

Деплоим в `admin` namespace (рядом с terex-be / terex-fe).

### 4.2 K8s манифесты

Создать `k3s/admin/naebalus.yml`:

```yaml
# --- ConfigMap ---
apiVersion: v1
kind: ConfigMap
metadata:
  name: naeb-config
  namespace: admin
data:
  DATABASE_URL: "postgresql+asyncpg://naeb:PASSWORD@postgres.infra.svc:5432/naeb"
  S3_ENDPOINT: "minio.infra.svc:9000"
  S3_BUCKET: "naeb"
  TIKTOK_REDIRECT_URI: "https://www.legendary-trio.me/api/auth/tiktok/callback"
  OTEL_SERVICE_NAME: "naebalus"
  OTEL_EXPORTER_OTLP_ENDPOINT: "http://tempo.monitoring.svc:4317"
  FRONTEND_URL: "https://www.legendary-trio.me"
  SCHEDULER_INTERVAL_SEC: "30"

---
# --- Backend Deployment ---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: naeb-be
  namespace: admin
spec:
  replicas: 1
  template:
    spec:
      priorityClassName: pipeline-worker
      containers:
        - name: naeb-be
          image: registry.legendary-trio.me/lt-inc/naebalus-be:latest
          ports:
            - containerPort: 8000
          envFrom:
            - configMapRef:
                name: naeb-config
          env:
            - name: S3_ACCESS_KEY
              valueFrom:
                secretKeyRef: { name: s3-secret, key: S3_ACCESS_KEY }
            - name: S3_SECRET_KEY
              valueFrom:
                secretKeyRef: { name: s3-secret, key: S3_SECRET_KEY }
            # + naeb-secret для TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, DB password, ENCRYPTION_KEY

---
# --- Frontend Deployment ---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: naeb-fe
  namespace: admin
spec:
  replicas: 1
  template:
    spec:
      priorityClassName: pipeline-worker
      containers:
        - name: naeb-fe
          image: registry.legendary-trio.me/lt-inc/naebalus-fe:latest
          ports:
            - containerPort: 3000
          env:
            - name: NEXT_PUBLIC_API_URL
              value: "https://www.legendary-trio.me/api"

---
# --- Services ---
apiVersion: v1
kind: Service
metadata:
  name: naeb-be
  namespace: admin
spec:
  selector: { app: naeb-be }
  ports:
    - port: 8000

---
apiVersion: v1
kind: Service
metadata:
  name: naeb-fe
  namespace: admin
spec:
  selector: { app: naeb-fe }
  ports:
    - port: 3000
```

### 4.3 Ingress

Добавить в `k3s/ingress/ingress.yml` (admin-ingress):

```yaml
- host: www.legendary-trio.me
  http:
    paths:
      - path: /api
        pathType: Prefix
        backend:
          service: { name: naeb-be, port: { number: 8000 } }
      - path: /
        pathType: Prefix
        backend:
          service: { name: naeb-fe, port: { number: 3000 } }
```

### 4.4 Secrets

Добавить в `k3s/secrets/create-secrets.sh`:

```bash
kubectl create secret generic naeb-secret -n admin \
  --from-literal=TIKTOK_CLIENT_KEY="$TIKTOK_CLIENT_KEY" \
  --from-literal=TIKTOK_CLIENT_SECRET="$TIKTOK_CLIENT_SECRET" \
  --from-literal=DB_PASSWORD="$NAEB_DB_PASSWORD" \
  --from-literal=ENCRYPTION_KEY="$NAEB_ENCRYPTION_KEY"  # для шифрования токенов
```

### 4.5 Observability

- **Логи:** JSON stdout → Promtail подбирает автоматически (уже настроен для `/var/log/pods/**`)
- **Трейсы:** OTLP gRPC → Tempo → Grafana (trace ID в логах для корреляции)
- **Метрики:** FastAPI `/metrics` endpoint → добавить scrape job в Prometheus ConfigMap

Добавить в `k3s/monitoring/prometheus.yml` ConfigMap:

```yaml
- job_name: 'naebalus'
  static_configs:
    - targets: ['naeb-be.admin.svc:8000']
  metrics_path: '/metrics'
```

### 4.6 CI/CD — GitHub Actions

Два workflow (аналогично terex):
- `naebalus-be.yml` — build + push image + `kubectl set image deployment/naeb-be`
- `naebalus-fe.yml` — build + push image + `kubectl set image deployment/naeb-fe`

Trigger: on release published (как принято в проекте).

### 4.7 VPA

Добавить в `k3s/vpa.yml`:

```yaml
- apiVersion: autoscaling.k8s.io/v1
  kind: VerticalPodAutoscaler
  metadata:
    name: naeb-be-vpa
    namespace: admin
  spec:
    targetRef: { kind: Deployment, name: naeb-be }
    updatePolicy: { updateMode: "Off" }
```

### 4.8 deploy.sh

Добавить `kubectl apply -f admin/naebalus.yml` в секцию admin деплоя.

---

## Фаза 5 — Privacy Policy + TikTok Audit Demo

> Цель: получить одобрение TikTok.

### 5.1 Privacy Policy страница

Статическая HTML/Next.js страница на `www.legendary-trio.me/privacy`:
- Какие данные: TikTok username, avatar, access token (зашифрован)
- Зачем: публикация видео от имени пользователя по расписанию
- Хранение: зашифровано в PostgreSQL, удаляется при отвязке аккаунта
- Передача третьим лицам: нет

### 5.2 Terms of Service

`www.legendary-trio.me/terms` — минимальный ToS.

### 5.3 Демо для аудита

Записать screencast рабочего приложения:
1. Логин → OAuth → привязка TikTok аккаунта
2. Загрузка видео
3. Создание расписания (дата + время)
4. Показать что видео публикуется (Sandbox mode)

### 5.4 Подача заявки

С рабочим UI + Privacy Policy + демо — подать на аудит `video.publish`.

---

## Порядок реализации (Timeline)

| Фаза | Что | Зависимости | Параллельно |
|------|-----|-------------|-------------|
| **0** | Инфра: DB, bucket, DNS, TikTok app | Ничего | TikTok регистрация + infra setup |
| **1** | Backend API | Фаза 0 | — |
| **2** | Frontend UI | Фаза 1 (API endpoints) | Можно начать layout/design параллельно с Фазой 1 |
| **3** | Scheduler + Publishing | Фаза 1 + TikTok audit одобрение | — |
| **4** | K8s deploy | Фазы 1-2 готовы | Манифесты можно писать параллельно с Фазой 2 |
| **5** | Privacy + Audit | Фазы 1-2 deployed | Подать как только есть рабочее демо |

**Критический путь:** Фаза 0 (TikTok app) → Фаза 5 (аудит) = 2-4 недели ожидания. Начать регистрацию сразу, код писать параллельно.
