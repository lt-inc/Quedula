"""Quedula editor GPU worker: pulls AI jobs from naeb-be, processes them on the local GPU."""
from __future__ import annotations

import logging
import os
import shutil
import signal
import socket
import tempfile
import threading
from typing import Callable, Optional

from client import BEClient, JobCancelled, S3
from ffutil import Aborted, Throttle
import jobrunner

log = logging.getLogger("editor-gpu")

HEARTBEAT_EVERY = 10.0  # contract: claim/heartbeat at least every 15 s
IDLE_POLL = 3.0
ERROR_BACKOFF = 5.0


class Worker:
    def __init__(self, client, s3, caps: list[str], worker_id: str,
                 run_job: Callable = jobrunner.run_job, tmp_root: Optional[str] = None,
                 idle_poll: float = IDLE_POLL, backoff: float = ERROR_BACKOFF,
                 heartbeat_every: float = HEARTBEAT_EVERY):
        self.client, self.s3, self.caps, self.worker_id = client, s3, caps, worker_id
        self.run_job, self.tmp_root = run_job, tmp_root
        self.idle_poll, self.backoff, self.heartbeat_every = idle_poll, backoff, heartbeat_every
        self.stop = threading.Event()

    # ---- heartbeat ----
    def _heartbeat_loop(self) -> None:
        while not self.stop.wait(self.heartbeat_every):
            try:
                self.client.heartbeat(self.worker_id)
            except Exception as e:  # noqa: BLE001
                log.warning("heartbeat failed: %s", e)

    # ---- one job ----
    def handle(self, job: dict) -> str:
        """Returns one of: done | cancelled | failed | aborted."""
        jid = job["id"]
        workdir = tempfile.mkdtemp(prefix=f"job-{jid[:8]}-", dir=self.tmp_root)
        throttle = Throttle(lambda p, m: self.client.progress(jid, p, m))
        log.info("job %s: start ai=%s", jid, sorted((job.get("ai") or {}).keys()))
        try:
            self.run_job(job, s3=self.s3, report=throttle, workdir=workdir, caps=self.caps,
                         should_stop=self.stop.is_set)
            self.client.complete(jid, job["output_key"])
            log.info("job %s: done", jid)
            return "done"
        except JobCancelled:
            log.info("job %s: cancelled by BE, dropping", jid)
            return "cancelled"
        except Aborted:
            # Shutdown: report nothing, the lease expires and BE re-queues the job.
            log.warning("job %s: aborted by shutdown (BE will re-queue after lease expiry)", jid)
            return "aborted"
        except Exception as e:  # noqa: BLE001
            log.exception("job %s failed", jid)
            msg = f"{type(e).__name__}: {e}"[:300]
            try:
                self.client.fail(jid, msg)
            except JobCancelled:
                pass
            except Exception as fe:  # noqa: BLE001
                log.error("could not report failure of %s: %s", jid, fe)
            return "failed"
        finally:
            shutil.rmtree(workdir, ignore_errors=True)
            try:
                from ops.tensor_ops import release_gpu
                release_gpu()
            except Exception:  # noqa: BLE001
                pass

    # ---- main loop ----
    def run(self) -> None:
        hb = threading.Thread(target=self._heartbeat_loop, name="heartbeat", daemon=True)
        hb.start()
        log.info("worker %s started, caps=%s", self.worker_id, self.caps)
        while not self.stop.is_set():
            try:
                job = self.client.claim(self.worker_id, self.caps)
            except Exception as e:  # noqa: BLE001
                log.warning("claim failed: %s", e)
                self.stop.wait(self.backoff)
                continue
            if job is None:
                self.stop.wait(self.idle_poll)
                continue
            self.handle(job)
        log.info("worker stopped")


def main() -> None:
    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"),
                        format='{"time":"%(asctime)s","level":"%(levelname)s","logger":"%(name)s","msg":"%(message)s"}')
    from ops import detect_caps
    caps = detect_caps()
    if not caps:
        log.warning("no capabilities detected — the worker will idle (claim with empty caps)")
    token = os.environ.get("EDITOR_WORKER_TOKEN", "")
    if not token:
        raise SystemExit("EDITOR_WORKER_TOKEN is required")
    client = BEClient(os.environ.get("BE_URL", "http://naeb-be.admin.svc:8000"), token)
    s3 = S3(os.environ.get("S3_ENDPOINT", "minio.infra.svc:9000"),
            os.environ["S3_ACCESS_KEY"], os.environ["S3_SECRET_KEY"],
            os.environ.get("S3_BUCKET", "naeb"),
            os.environ.get("S3_SECURE", "false").lower() in ("1", "true", "yes"))
    worker = Worker(client, s3, caps, os.environ.get("WORKER_ID") or socket.gethostname())

    def _term(*_a) -> None:
        log.info("signal received, shutting down")
        worker.stop.set()

    signal.signal(signal.SIGTERM, _term)
    signal.signal(signal.SIGINT, _term)
    worker.run()


if __name__ == "__main__":
    main()
