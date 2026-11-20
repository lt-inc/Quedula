# Build context: naebalus/editor-gpu/
#   docker build -t registry.legendary-trio.me/lt-inc/naebalus-editor-gpu:latest naebalus/editor-gpu
#
# Как и terex-gpu-be: тяжёлые зависимости (torch cu126, whisper, transformers, minio, numpy)
# НЕ в образе — они стоят на хосте GPU-ноды (ru-lt-inc) в ~/.local и монтируются hostPath'ом
# (см. k3s/admin/naeb-editor-gpu.yml). Образ — тот же Ubuntu, что на хосте (ABI/версия python3
# должны совпасть с собранными C-расширениями), плюс ffmpeg и шрифт для субтитров.
FROM ubuntu:26.04
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg python3 ca-certificates fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY *.py ./
COPY ops ./ops
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["python3", "main.py"]
