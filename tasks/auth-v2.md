# Auth V2: Изоляция данных, Настройки аккаунта, Сброс пароля

## Статус: DONE

## Описание

Три направления:
1. Аудит и фикс пробелов в изоляции данных между пользователями
2. Страница настроек аккаунта (смена имени, email, пароля, удаление)
3. Полный flow сброса пароля через email (noreply@legendary-trio.me)

---

## Аудит изоляции — найденные проблемы

| # | Проблема | Файл | Критичность |
|---|----------|------|-------------|
| GAP-1 | MinIO object key не содержит user_id (используется random UUID) | `be/app/routers/videos.py:58` | Низкая (нет прямой утечки) |
| GAP-2 | Schedule не имеет прямого user_id — изоляция через JOIN с Video | `be/app/models/schedule.py` | Низкая (работает, но хрупко) |

**Критических утечек не обнаружено.** Все API endpoints фильтруют по current_user, IDOR проверки на месте.

---

## Подзадачи

### Phase 1: Фиксы изоляции

| ID | Задача | Владелец | Зависит от | Статус |
|----|--------|----------|------------|--------|
| BE-1 | MinIO path: `videos/{user_id}/{uuid}/{filename}` | backend | — | ✅ |
| BE-2 | Добавить `user_id` FK в Schedule + миграция 0003 с backfill | backend | — | ✅ |

### Phase 2: Настройки аккаунта

| ID | Задача | Владелец | Зависит от | Статус |
|----|--------|----------|------------|--------|
| BE-3 | Эндпоинты: `PATCH /auth/profile`, `POST /auth/change-password`, `DELETE /auth/account` | backend | — | ✅ |
| FE-1 | Страница `/settings` (профиль, смена пароля, danger zone) + ссылка в Nav | frontend | BE-3 | ✅ |

### Phase 3: Сброс пароля

| ID | Задача | Владелец | Зависит от | Статус |
|----|--------|----------|------------|--------|
| BE-4 | Email сервис: `aiosmtplib` + SMTP config + шаблон письма | backend | — | ✅ |
| BE-5 | Модель `PasswordResetToken` + миграция 0004 + эндпоинты forgot/reset | backend | BE-4 | ✅ |
| FE-2 | Страницы `/forgot-password`, `/reset-password` + ссылка в login | frontend | BE-5 | ✅ |

### Phase 4: Инфра

| ID | Задача | Владелец | Зависит от | Статус |
|----|--------|----------|------------|--------|
| INFRA-1 | SMTP env vars в K8s ConfigMap/Secret + create-secrets.sh | devops | BE-4 | ✅ |

---

## Файлы

### Создать
- `be/app/services/email.py` — async SMTP клиент
- `be/app/models/password_reset.py` — модель токенов сброса
- `be/alembic/versions/0003_add_user_id_to_schedules.py`
- `be/alembic/versions/0004_password_reset_tokens.py`
- `fe/src/app/settings/page.tsx`
- `fe/src/app/forgot-password/page.tsx`
- `fe/src/app/reset-password/page.tsx`

### Изменить
- `be/app/routers/videos.py` — MinIO path с user_id
- `be/app/models/schedule.py` — добавить user_id FK
- `be/app/routers/schedules.py` — прямая фильтрация по user_id
- `be/app/routers/auth.py` — profile, change-password, delete-account, forgot/reset
- `be/app/config.py` — SMTP настройки
- `be/requirements.txt` — aiosmtplib
- `fe/src/app/login/page.tsx` — ссылка "Forgot password?"
- `fe/src/components/layout/Nav.tsx` — ссылка Settings
- `fe/src/lib/auth.tsx` — refreshUser после обновления профиля
- `k3s/admin/naebalus.yml` — SMTP env vars

---

## Новые env vars

| Variable | Значение | Куда |
|----------|----------|------|
| `SMTP_HOST` | `stalwart-mail.mail.svc` (или external) | ConfigMap |
| `SMTP_PORT` | `587` | ConfigMap |
| `SMTP_USERNAME` | `noreply@legendary-trio.me` | naeb-secret |
| `SMTP_PASSWORD` | (пароль аккаунта Stalwart) | naeb-secret |
| `SMTP_FROM_EMAIL` | `noreply@legendary-trio.me` | ConfigMap |
| `SMTP_USE_TLS` | `true` | ConfigMap |

---

## Параллелизация

```
BE-1 ──────────────────────────┐
BE-2 ──────────────────────────┤
BE-3 ──────── FE-1 ───────────┤
BE-4 ── BE-5 ── FE-2 ─────────┤──► INFRA-1 ──► Done
```

BE-1, BE-2, BE-3, BE-4 запускаются параллельно.

---

## Риски

1. **SMTP из K8s пода** — нужно проверить сетевой путь до Stalwart
2. **SPF/DKIM/DMARC** — без них письма попадут в спам
3. **CASCADE при удалении** — нужно чистить MinIO объекты перед удалением юзера
4. **Backfill миграция 0003** — заполнить user_id из videos.user_id через JOIN
5. **Токен сброса** — хранить только SHA256 хэш, plaintext отправлять по email
