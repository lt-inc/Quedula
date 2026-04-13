import asyncio
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from prometheus_fastapi_instrumentator import Instrumentator
from pythonjsonlogger import jsonlogger

from app.config import settings
from app.tracing import setup_tracing
from app.routers import auth, accounts, videos, schedules
from app.scheduler.worker import scheduler_loop


# ------------------------------------------------------------------
# Logging — JSON to stdout
# ------------------------------------------------------------------

def _setup_logging() -> None:
    handler = logging.StreamHandler()
    formatter = jsonlogger.JsonFormatter(
        fmt="%(asctime)s %(name)s %(levelname)s %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%S",
    )
    handler.setFormatter(formatter)
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(logging.INFO)


_setup_logging()
logger = logging.getLogger(__name__)


# ------------------------------------------------------------------
# Tracing
# ------------------------------------------------------------------

setup_tracing()


# ------------------------------------------------------------------
# App
# ------------------------------------------------------------------

app = FastAPI(
    title="Naebalus API",
    version="1.0.0",
    root_path="/api",
)

# CORS — allow frontend origin
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Prometheus metrics at /metrics
Instrumentator().instrument(app).expose(app, include_in_schema=False)

# OpenTelemetry FastAPI instrumentation
FastAPIInstrumentor.instrument_app(app)

# Routers
app.include_router(auth.router)
app.include_router(accounts.router)
app.include_router(videos.router)
app.include_router(schedules.router)


# ------------------------------------------------------------------
# Lifespan — start scheduler
# ------------------------------------------------------------------

_scheduler_task: asyncio.Task | None = None


@app.on_event("startup")
async def startup_event() -> None:
    global _scheduler_task
    _scheduler_task = asyncio.create_task(scheduler_loop(), name="scheduler")
    logger.info("Naebalus API started")


@app.on_event("shutdown")
async def shutdown_event() -> None:
    if _scheduler_task is not None:
        _scheduler_task.cancel()
        try:
            await _scheduler_task
        except asyncio.CancelledError:
            pass
    logger.info("Naebalus API stopped")


# ------------------------------------------------------------------
# Health
# ------------------------------------------------------------------

@app.get("/health", tags=["ops"])
async def health() -> dict:
    return {"status": "ok"}
