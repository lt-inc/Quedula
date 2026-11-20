# Build context: naebalus/editor-gpu/
#   docker build -t registry.legendary-trio.me/lt-inc/naebalus-editor-gpu:latest naebalus/editor-gpu
#
# Как и terex-gpu-be: тяжёлые ИИ-зависимости (torch cu126, torchvision, numpy, whisper,
# transformers) НЕ в образе — они стоят на хосте GPU-ноды (ru-lt-inc) в ~/.local и монтируются
# hostPath'ом (см. k3s/admin/naeb-editor-gpu.yml). Образ — тот же Ubuntu, что на хосте (ABI/версия
# python3 должны совпасть с собранными C-расширениями). ЛЁГКИЕ зависимости (minio и его certifi,
# urllib3 и т.д.) ставятся в образ, чтобы на хосте их не готовить.
FROM ubuntu:26.04
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg python3 python3-pip ca-certificates fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
COPY requirements-light.txt /tmp/
RUN pip3 install --no-cache-dir --break-system-packages -r /tmp/requirements-light.txt \
    && rm /tmp/requirements-light.txt
WORKDIR /app
COPY *.py ./
COPY ops ./ops
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["python3", "main.py"]
