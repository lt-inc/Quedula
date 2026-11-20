"""Small torch helpers shared by the GPU ops (torch is imported lazily)."""
from __future__ import annotations


def gaussian_blur(x, sigma: float):
    """Separable gaussian blur of a (1,C,H,W) float tensor. Large sigmas run on a 4x downscale."""
    import torch
    import torch.nn.functional as F

    if sigma < 0.5:
        return x
    _, c, h, w = x.shape
    ds = 4 if sigma >= 8 else 1
    y = F.interpolate(x, scale_factor=1 / ds, mode="area") if ds > 1 else x
    s = sigma / ds
    r = max(1, int(3 * s))
    k = torch.arange(-r, r + 1, device=x.device, dtype=x.dtype)
    k = torch.exp(-(k * k) / (2 * s * s))
    k = k / k.sum()
    kh = k.view(1, 1, 1, -1).repeat(c, 1, 1, 1)
    kv = k.view(1, 1, -1, 1).repeat(c, 1, 1, 1)
    y = F.conv2d(F.pad(y, (r, r, 0, 0), mode="reflect"), kh, groups=c)
    y = F.conv2d(F.pad(y, (0, 0, r, r), mode="reflect"), kv, groups=c)
    if ds > 1:
        y = F.interpolate(y, size=(h, w), mode="bilinear", align_corners=False)
    return y


def frame_to_tensor(frame, device):
    """HxWx3 uint8 numpy -> (1,3,H,W) float32 in 0..1 on `device`."""
    import torch
    t = torch.from_numpy(frame).to(device, non_blocking=True)
    return t.permute(2, 0, 1).unsqueeze(0).float().div_(255.0)


def tensor_to_frame(t):
    """(1,3,H,W) float 0..1 -> HxWx3 uint8 numpy."""
    return (t.clamp(0, 1).mul(255.0).round().byte().squeeze(0).permute(1, 2, 0).contiguous().cpu().numpy())


def pick_device():
    import torch
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def release_gpu() -> None:
    try:
        import gc
        import torch
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:  # noqa: BLE001
        pass
