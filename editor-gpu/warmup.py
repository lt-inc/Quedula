"""Pre-download model weights into MODEL_CACHE_DIR (run once: `python3 warmup.py`)."""
import os
import sys

root = os.environ.get("MODEL_CACHE_DIR", "/models")
os.makedirs(root, exist_ok=True)

import torch  # noqa: E402

torch.hub.set_dir(os.path.join(root, "torch-hub"))
torch.hub.load("PeterL1n/RobustVideoMatting", "mobilenetv3", trust_repo=True)
print("RVM ok")

try:
    from transformers import AutoModelForDepthEstimation
    AutoModelForDepthEstimation.from_pretrained(
        os.environ.get("DEPTH_MODEL", "depth-anything/Depth-Anything-V2-Small-hf"),
        cache_dir=os.path.join(root, "hf"))
    print("Depth Anything V2 Small ok")
except Exception as e:  # noqa: BLE001
    print("depth skipped:", e, file=sys.stderr)

try:
    import whisper
    whisper.load_model(os.environ.get("WHISPER_MODEL", "small"), device="cpu",
                       download_root=os.path.join(root, "whisper"))
    print("whisper ok")
except Exception as e:  # noqa: BLE001
    print("whisper skipped:", e, file=sys.stderr)
