# editor-gpu — GPU-воркер видеоредактора Quedula

Python-воркер: забирает задания с `ai.*` у `naeb-be` (`/internal/editor/*`, контракт — `../EDITOR.md`),
обрабатывает на локальной GPU и кладёт результат в MinIO. Порядок внутри задания:
`remove_bg` (RVM) → `relight` (Depth Anything V2 Small + RVM) → `captions` (whisper → ASS → ffmpeg).

Образ: `registry.legendary-trio.me/lt-inc/naebalus-editor-gpu:latest`.

## Возможности (caps)
Воркер сообщает в `claim` только то, что реально может: `remove_bg` — есть torch + CUDA
(без CUDA нужен `ALLOW_CPU=1`), `relight` — ещё и `transformers`, `captions` — `openai-whisper`.
Нет ffmpeg/ffprobe → caps пустые, воркер простаивает.

## Локальный запуск
```bash
cd naebalus/editor-gpu
export BE_URL=http://localhost:8001 \
       S3_ENDPOINT=localhost:9000 S3_ACCESS_KEY=... S3_SECRET_KEY=... S3_BUCKET=naeb \
       MODEL_CACHE_DIR=$PWD/.models
python3 warmup.py        # один раз: скачать веса
python3 main.py
python3 -m unittest discover -s tests -v   # тесты логики, GPU не нужен
```
Env: `WORKER_ID` (по умолчанию hostname), `WHISPER_MODEL` (small), `USE_NVENC` (auto|0), `FONTS_DIR`, `LOG_LEVEL`.

## Деплой
1. На хосте ru-lt-inc поставить только тяжёлые ИИ-зависимости (`requirements.txt`, как для terex-gpu-be, hostPath `~/.local`). Лёгкие (`minio` и т.п.) уже в образе (`requirements-light.txt`).
2. Воркер ходит во внутренний порт naeb-be (`:8001`, только внутри кластера); секретов для этого не нужно.
3. Собрать/запушить образ, `kubectl apply -f k3s/admin/naeb-editor-gpu.yml`.
4. `kubectl exec deploy/naeb-editor-gpu -n admin -- python3 warmup.py` (веса попадут в PVC `/models`).

## Поведение
- Heartbeat каждые 10 с (для `gpu_online`), claim раз в 3 с в простое, при ошибке BE — пауза 5 с.
- BE ответил 409 (отмена/потерян lease) → работа бросается, `fail`/`complete` не шлются.
- SIGTERM → задание прерывается **без** fail: BE вернёт его в очередь по истечении lease.
- Любое исключение → `fail` с короткой причиной. Модели выгружаются из VRAM после каждого задания
  (GPU делится с terex-gpu-be, 6 ГБ общие). fp32 везде: у Pascal нет быстрого fp16.
