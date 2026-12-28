"""Entry point: uvicorn app.main:app --reload"""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from psycopg import errors

from app.api.router import api_router
from app.config import get_settings
from app import db as database
from app.db import close_pool, open_pool
from app.notifier import run_jobs


@asynccontextmanager
async def lifespan(_app: FastAPI):
    open_pool()
    task = asyncio.create_task(_notifier_loop()) if database._pool is not None else None
    yield
    if task:
        task.cancel()
    close_pool()


JOBS_EVERY = 300  # seconds between new-event alerts and reminder checks


def _run_jobs_once() -> None:
    with database._pool.connection() as conn:
        run_jobs(conn)


async def _notifier_loop() -> None:
    """New-event alerts and reminders every few minutes. Safe to run on two servers at once (notes are de-duplicated)."""
    while True:
        try:
            await asyncio.to_thread(_run_jobs_once)
        except Exception:  # a failed round must never stop the next one
            logging.getLogger("pbj.notifier").exception("notification jobs failed")
        await asyncio.sleep(JOBS_EVERY)


def create_app() -> FastAPI:
    settings = get_settings()
    docs = settings.api_docs  # off on the live server: the help pages would list every route
    app = FastAPI(title=settings.app_name, lifespan=lifespan, docs_url="/docs" if docs else None,
                  redoc_url="/redoc" if docs else None, openapi_url="/openapi.json" if docs else None)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        max_age=7200,  # the browser asks "may I?" before signed-in calls; let it remember the answer for 2 hours, not 10 minutes
    )
    app.include_router(api_router)

    @app.exception_handler(errors.CheckViolation)
    @app.exception_handler(errors.NotNullViolation)
    async def invalid_value(_request: Request, _exc: Exception) -> JSONResponse:
        # The database refused a value (too long, wrong shape, empty where it can't be): that's the sender's mistake, not a crash
        return JSONResponse({"detail": "One of the values isn't allowed"}, status_code=422)

    # feeds, chats and lists are repetitive text that shrinks several times over (matters on mobile data); tiny replies aren't worth it
    app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=6)  # 9 costs much more processor for barely smaller
    return app


app = create_app()
