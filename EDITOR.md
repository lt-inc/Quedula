# Video Editor — контракт (BE ↔ FE ↔ GPU-воркер)

AI-видеоредактор Quedula: вкладка **Editor**. Пользователь выбирает видео из библиотеки,
описывает правки текстом или крутит ползунки, получает **новое видео** в той же библиотеке
(его сразу можно ставить в Schedule). Исходник не меняется.

## Архитектура

```
FE (/editor) ─► naeb-be (Go) ──► Postgres: таблица edit_jobs (очередь, lease)
                  │  стадии pre/post: ffmpeg прямо в naeb-be (CPU)
                  │  стадия gpu:      забирает editor-gpu через /internal/editor/*
                  └─► MinIO (bucket naeb): editor/{user}/{job}/...
editor-gpu (Python, ru-lt-inc, nvidia.com/gpu, time-slicing) ─► MinIO напрямую + /internal/editor/*
```

Пайплайн задания — до трёх стадий, пустые пропускаются:

1. **pre** (CPU, naeb-be): `trim` → `cut_silence` → `speed` → `reframe` → `denoise`
2. **gpu** (editor-gpu): `ai.remove_bg` → `ai.glow` → `ai.relight` → `ai.captions` (в таком порядке; `glow` вместе с `remove_bg` считается за один проход RVM)
3. **post** (CPU, naeb-be): `color` → `fade` → `audio`; затем результат кладётся в библиотеку как новое видео

Если у задания нет `ai.*` — стадия gpu пропускается, воркер GPU не нужен.

## EditSpec (JSON)

Все поля необязательны; отсутствие поля = «не применять». Один объект на задание.

```jsonc
{
  "trim":        { "start": 0.0, "end": 12.5 },            // сек исходника; end > start
  "cut_silence": { "threshold_db": -35, "min_silence": 0.4 }, // threshold -60..-15, min 0.15..2
  "speed":       1.25,                                      // 0.5..2
  "reframe":     { "mode": "blur" },                        // "blur" | "crop" | "fit" → 1080x1920
  "denoise":     0.4,                                       // 0..1
  "color": {
    "brightness": 0,     // -0.5..0.5   (0)
    "contrast": 1,       //  0.5..2     (1)
    "saturation": 1,     //  0..2       (1)
    "gamma": 1,          //  0.5..2     (1)
    "temperature": 0,    // -1..1  (− холоднее, + теплее)
    "tint": 0,           // -1..1  (− зелёный, + пурпурный)
    "shadows": 0,        // -1..1
    "highlights": 0,     // -1..1
    "vibrance": 0,       //  0..1
    "vignette": 0,       //  0..1
    "sharpen": 0,        //  0..1
    "grain": 0,          //  0..1
    "lut": "teal_orange",// id из capabilities.luts; "" = нет
    "lut_strength": 1    //  0..1
  },
  "fade":  { "in": 0.3, "out": 0.5 },                      // сек, 0..3
  "audio": { "normalize": true, "denoise": false },        // loudnorm -14 LUFS; afftdn
  "custom": { "vf": "split[a][b];[b]gblur=sigma=20[g];[a][g]blend=all_mode=screen:all_opacity=0.4", "description": "bloom" },
                                                           // свободный эффект, который пишет ИИ-планировщик: цепочка ffmpeg-фильтров в post-стадии после color.
                                                           // Только фильтры из белого списка (be/internal/editor/customfilter.go), без файлов/scale/overlay;
                                                           // перед постановкой задания проверяется пробным рендером кадра в ffmpeg
  "ai": {
    "remove_bg": { "background": { "kind": "color", "color": "#00b140" } },
                                                           // kind: "color" (hex) | "blur" (radius 5..60, поле "radius") | "video" (video_id видео из библиотеки пользователя;
                                                           // воркер получает вместо id объектный ключ в background.key; фон масштабируется как CSS object-fit: cover, зацикливается, звук фона не используется;
                                                           // положение: x, y в 0..1 (где окно кадра лежит в «вылезающей» части, 0.5 = по центру) и zoom 1..4; считается ffmpeg-выражением, браузерный предпросмотр использует ту же формулу)
    "glow":      { "color": "#ffb43c", "intensity": 0.8, "size": 18 },
                                                           // цветное свечение по контуру человека; intensity 0.05..1, size 2..60 (для кадра 1080x1920), color — hex
    "relight":   { "direction": "left", "intensity": 0.6, "warmth": 0.2 },
                                                           // direction: left|right|top|bottom|front; intensity 0..1; warmth -1..1
    "captions":  { "language": "auto", "style": "bold" }   // style: classic | bold | karaoke; language: "auto"|"ru"|"en"|…
  }
}
```

Значения вне диапазонов BE **зажимает** (clamp), неизвестные поля игнорирует; невалидные типы/режимы → 422.
`remove_bg` вместе с `reframe.mode = "blur"` → 422 (выбери `crop` или `fit`).
Пустой spec (нет ни одной операции) → 422.

## Пользовательский API (naeb-be, cookie-auth, префикс `/api`)

| Метод | Путь | Тело → ответ |
|---|---|---|
| GET | `/editor/capabilities` | → `{ gpu_online, planner_enabled, luts:[{id,name}], presets:[{id,name,description,color:{…}}], limits:{max_duration_sec} }` |
| POST | `/editor/preview` | multipart: `frame` (JPEG, ≤2 МБ), `spec` (JSON-строка EditSpec) → `image/jpeg`. Применяет только `color` (+ `denoise` не применяется). Кадр обычно берётся с `<video>` через canvas |
| POST | `/editor/plan` | `{ prompt, current?: EditSpec, video_id? }` → `{ spec, explanation, cost_usd, pending_cost_usd }` (cost_usd — цена этого запроса в OpenRouter в USD, pending_cost_usd — всё, что потрачено на это видео и ещё не привязано к заданию) (LLM через OpenRouter; 503 если `planner_enabled=false`). Результат валидируется и зажимается тем же кодом, что и jobs |
| GET / POST / DELETE | `/editor/looks`, `/editor/looks/{id}` | сохранённые looks пользователя: `{name, description?, color?, custom?}` (имя уникально для пользователя, до 50 штук; значения проходят ту же проверку, что и spec, custom проверяется пробным рендером). Последние 10 передаются планировщику как примеры |
| POST | `/editor/jobs` | `{ video_id, spec, title? }` → `Job` (201) |
| GET | `/editor/jobs` | → `Job[]` (новые первыми, последние 50) |
| GET | `/editor/jobs/{id}` | → `Job` |
| DELETE | `/editor/jobs/{id}` | отменяет (если идёт) и удаляет запись; 204. Готовое видео в библиотеке остаётся |

```ts
interface Job {
  id: string;
  video_id: string;                 // исходник
  output_video_id: string | null;   // появляется при status=done
  title: string;                    // заголовок результата
  spec: EditSpec;
  stage: 'pre' | 'gpu' | 'post';    // текущая/последняя стадия
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number;                 // 0..100 по всему заданию
  message: string | null;           // «Удаляю фон…», «Рендер…»
  error: string | null;
  cost_usd: number;                 // сумма OpenRouter-расходов планировщика по этому заданию
  created_at: string;
  finished_at: string | null;
}
```

Фронт опрашивает `GET /editor/jobs` раз в 2 с, пока есть `queued|running`.
Заголовок результата по умолчанию: `"<исходный заголовок> (edited)"`.

## Внутренний API для GPU-воркера (`/internal/editor/*`)

Не проходит через ingress наружу (доступен по `http://naeb-be.admin.svc:8000`); авторизация —
отдельный порт naeb-be `:8001` (`EDITOR_INTERNAL_ADDR`), который есть только в Service внутри кластера и не проходит через ingress; поэтому токена нет.

| Метод | Путь | Тело → ответ |
|---|---|---|
| POST | `/internal/editor/claim` | `{ worker_id, caps:["remove_bg","relight","captions"] }` → `200 {id, input_key, output_key, ai:{…часть spec.ai}, duration_sec}` или `204`. Вызов = heartbeat (по нему считается `gpu_online`: последний claim < 45 с назад). Воркер должен звать claim каждые ≤ 15 с даже когда занят — для этого `POST /internal/editor/heartbeat {worker_id}` → 204 |
| POST | `/internal/editor/jobs/{id}/progress` | `{ progress: 0..100, message }` → 204. Продлевает lease (10 мин). `progress` — внутри стадии gpu; BE сам мапит на общий |
| POST | `/internal/editor/jobs/{id}/complete` | `{ output_key }` → 204 (BE переводит задание в post) |
| POST | `/internal/editor/jobs/{id}/fail` | `{ error }` → 204 |

- Воркер сам читает `input_key` и пишет `output_key` в MinIO bucket `naeb` (S3 creds из `s3-secret`).
  `output_key` задаёт BE: `editor/{user_id}/{job_id}/gpu.mp4`. Формат выхода: H.264 yuv420p + AAC, тот же размер кадра и fps, что на входе.
- Если lease истёк (воркер умер) — BE возвращает задание в очередь (до 3 попыток), затем `failed`.
- Если задание отменено пользователем — `progress`/`complete` отвечают `409`; воркер бросает работу.
- `ai.captions` возвращает видео с вшитыми субтитрами; стили — см. ниже.

### Субтитры (captions)

- `classic` — белый текст с чёрной обводкой снизу по центру (в нижней трети, не ближе 12% к краю), 1–2 строки.
- `bold` — крупный (≈ 6% высоты кадра) жирный uppercase, жёлтая заливка, чёрная толстая обводка, по центру ниже середины.
- `karaoke` — как `bold`, но по словам: текущее слово подсвечено цветом (`\k` в ASS).
- Группировка: по 2–4 слова на показ. Whisper — с `word_timestamps=True`.

## Конфигурация naeb-be (новые env)

| Переменная | Описание |
|---|---|
| `EDITOR_INTERNAL_ADDR` | адрес внутреннего listener для GPU-воркера (по умолчанию `:8001`); пусто → GPU-стадия отключена, задания с `ai.*` отклоняются 422 |
| `OPENROUTER_API_KEY` | ключ OpenRouter для `/editor/plan` (в `naeb-secret`); пусто → `planner_enabled=false` |
| `OPENROUTER_MODEL` | модель планировщика (по умолчанию `anthropic/claude-sonnet-4.5`) |
| `EDITOR_CPU_CONCURRENCY` | параллельных ffmpeg-заданий в naeb-be (по умолчанию 1) |

## Выбор ИИ (вкладка AI панели terex)

Планировщик работает через OpenRouter или Anthropic; провайдер и модель выбираются в панели terex (scope `quedula`) и читаются из таблицы `llm_settings` при каждом запросе, без рестарта. Пока выбор не сохранён, берутся значения из env (`EDITOR_LLM_PROVIDER`, `OPENROUTER_MODEL`, `ANTHROPIC_MODEL`).
Панель ходит в кластерный порт `:8001` naeb-be (тот же, что у GPU-воркера, наружу не публикуется):

| Метод | Путь | Ответ |
|---|---|---|
| GET | `/internal/llm` | `llmctl.Overview`: сохранённый выбор, эффективные настройки, какие ключи есть, расход ключа OpenRouter |
| PUT | `/internal/llm` | сохраняет `llmctl.Settings` (422 + `detail`, если значение неверно или нет ключа выбранного провайдера) |
| GET | `/internal/llm/usage?days=N` | `llmctl.UsageReport` по дням, провайдерам и моделям (`service=quedula`, `operation=editor-plan`) |

Формат повторяет `terex/proto/llmctl` (копия в `be/internal/llmctl`): менять поля нельзя без правки terex.

## Что НЕ входит в первую версию

Таймлайн/нарезка по нескольким клипам, замена фона картинкой, апскейл (Real-ESRGAN слишком тяжёл для GTX 1060),
облачный video-to-video (Runway/Luma) — отдельная очередь `cloud`, позже.
