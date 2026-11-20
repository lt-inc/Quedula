# Build context: naebalus/editor-gpu/
#   docker build -t registry.legendary-trio.me/lt-inc/naebalus-editor-gpu:latest naebalus/editor-gpu
#
# Самодостаточный образ: все Python-зависимости внутри (ничего не ставится на хост и не
# монтируется). На хосте нужен только NVIDIA-драйвер + nvidia-container-toolkit: CUDA-библиотеки
# идут в колёсах torch, драйверные либы подкладывает nvidia runtime.
FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg ca-certificates fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Pascal (GTX 1060, sm_61): только CUDA 12.6 — сборки CUDA >= 12.8 выкинули старые архитектуры.
# Версии те же, что уже работают на хосте ru-lt-inc.
RUN pip install --no-cache-dir torch==2.14.1 torchvision==0.29.1 \
      --index-url https://download.pytorch.org/whl/cu126
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY *.py ./
COPY ops ./ops
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["python3", "main.py"]
