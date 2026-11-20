"""naeb-be internal API client (stdlib only) and a thin MinIO wrapper."""
from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from typing import Any, Optional

log = logging.getLogger("editor-gpu.client")


class JobCancelled(Exception):
    """BE answered 409: the job was cancelled / lease lost. Drop the work."""


class BEClient:
    def __init__(self, base_url: str, token: str = "", timeout: float = 20.0):
        self.base = base_url.rstrip("/")
        self.token = token
        self.timeout = timeout

    def _call(self, method: str, path: str, body: Optional[dict] = None) -> tuple[int, Any]:
        data = json.dumps(body).encode() if body is not None else None
        headers = {"Content-Type": "application/json"}
        if self.token:  # optional: the internal port is cluster-only
            headers["Authorization"] = f"Bearer {self.token}"
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read()
                return resp.status, (json.loads(raw) if raw else None)
        except urllib.error.HTTPError as e:
            if e.code == 409:
                raise JobCancelled(path) from None
            detail = e.read()[:300].decode("utf-8", "replace")
            raise RuntimeError(f"BE {method} {path} -> {e.code}: {detail}") from None

    def claim(self, worker_id: str, caps: list[str]) -> Optional[dict]:
        status, body = self._call("POST", "/internal/editor/claim", {"worker_id": worker_id, "caps": caps})
        return body if status == 200 else None

    def heartbeat(self, worker_id: str) -> None:
        self._call("POST", "/internal/editor/heartbeat", {"worker_id": worker_id})

    def progress(self, job_id: str, progress: int, message: str) -> None:
        self._call("POST", f"/internal/editor/jobs/{job_id}/progress",
                   {"progress": int(progress), "message": message})

    def complete(self, job_id: str, output_key: str) -> None:
        self._call("POST", f"/internal/editor/jobs/{job_id}/complete", {"output_key": output_key})

    def fail(self, job_id: str, error: str) -> None:
        self._call("POST", f"/internal/editor/jobs/{job_id}/fail", {"error": error[:500]})


class S3:
    """MinIO access to the `naeb` bucket (imports `minio` lazily)."""

    def __init__(self, endpoint: str, access_key: str, secret_key: str, bucket: str, secure: bool):
        from minio import Minio
        self.client = Minio(endpoint, access_key=access_key, secret_key=secret_key, secure=secure)
        self.bucket = bucket

    def download(self, key: str, path: str) -> None:
        self.client.fget_object(self.bucket, key, path)

    def upload(self, path: str, key: str, content_type: str = "video/mp4") -> None:
        self.client.fput_object(self.bucket, key, path, content_type=content_type)
