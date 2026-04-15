# Auth: Регистрация/Авторизация + Изоляция данных по пользователям

## Статус: DONE (code complete, BE-6 pending deploy)

## Описание

Добавить регистрацию и авторизацию (email + пароль) в Наебалус. Все данные (TikTok аккаунты, видео, расписания) должны быть видны только тому пользователю, который их создал.

### Два слоя авторизации

| Слой | Механизм | Зачем |
|------|----------|-------|
| **Вход в Наебалус** | Email + пароль → JWT (httpOnly cookie) | Идентификация пользователя |
| **Подключение TikTok** | TikTok OAuth (уже работает) | Получение токенов для публикации |

TikTok OAuth НЕ используется для логина — только для привязки аккаунта к уже авторизованному юзеру.

## Архитектурные решения (по ревью CTO)

- **httpOnly cookies** вместо localStorage — безопаснее от XSS, frontend уже использует `credentials: 'include'`
- **PyJWT** вместо python-jose — python-jose заброшен, есть CVE
- **bcrypt напрямую** вместо passlib — проще, меньше зависимостей
- **IDOR защита** — каждый mutation endpoint проверяет `resource.user_id == current_user.id`
- **Fernet state с TTL 5мин** — для OAuth state параметра
- **JWT_SECRET отдельно от ENCRYPTION_KEY** — разные ключи для разных целей

## Подзадачи

### Backend

| # | Задача | Статус |
|---|--------|--------|
| BE-1 | Alembic миграция: `password_hash` (nullable), `is_active` в `users` | ✅ |
| BE-2 | Модуль auth: bcrypt хэширование, PyJWT (access 15мин + refresh 7дн в httpOnly cookies), `get_current_user` dependency | ✅ |
| BE-3 | Эндпоинты: `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `GET /auth/me`, `POST /auth/logout` | ✅ |
| BE-4 | Защита всех существующих эндпоинтов + фильтрация по `user_id` + IDOR проверки | ✅ |
| BE-5 | Переделка TikTok OAuth: user_id в Fernet-encrypted state (TTL 5мин) → привязка к залогиненному юзеру | ✅ |
| BE-6 | Обновить K8s секреты: `JWT_SECRET_KEY` (отдельный от ENCRYPTION_KEY) | ⬜ |

### Frontend

| # | Задача | Статус |
|---|--------|--------|
| FE-1 | AuthContext (cookie-based, вызов GET /auth/me для проверки), AuthGuard | ✅ |
| FE-2 | Страницы `/login` и `/register` (тёмный HashiCorp стиль) | ✅ |
| FE-3 | Обновление Nav (логин/логаут), обновление лендинга, защита страниц AuthGuard | ✅ |

## Параллелизация

Backend и Frontend стартуют параллельно.

```
BE-1 ──┐
BE-2 ──┼── BE-3 ── BE-4 ── BE-5 ── BE-6
       │
FE-1 ────── FE-2 ──┐
            FE-3 ──┘
```

## Риски

1. **TikTok OAuth state** — Fernet-encrypted user_id с TTL 5мин
2. **XHR upload** — уже использует `withCredentials = true`, cookie отправится автоматически
3. **Существующий юзер** — nullable `password_hash`, нужна проверка `is_password_set` в login
4. **Scheduler worker** — работает server-side без user context, auth НЕ нужен

## Технические детали

- **Password hashing:** bcrypt (напрямую)
- **JWT:** PyJWT с cryptography
- **Access token TTL:** 15 минут (httpOnly cookie)
- **Refresh token TTL:** 7 дней (httpOnly cookie)
- **Cookie settings:** httpOnly, Secure, SameSite=Lax
- **Protected endpoints:** все кроме register, login, refresh, health
- **Frontend auth check:** GET /auth/me на mount, 401 → redirect to /login
