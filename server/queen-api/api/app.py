"""FastAPI entrypoint for the Queen chess teaching API."""
from __future__ import annotations

import asyncio
import contextlib
import os
from collections.abc import Awaitable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import TypeVar

import uvicorn
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from api.engine import QueenAsyncService
from api.schemas import (
    AnalyzeRequest,
    AnalyzeResponse,
    EvaluateMoveRequest,
    EvaluateMoveResponse,
    HealthResponse,
    PolicyRequest,
    PolicyResponse,
)

_DEFAULT_MODEL_DIR = str(Path(__file__).resolve().parent.parent / "queen_pawn-8")
_DEFAULT_CORS_ORIGINS = (
    "tauri://localhost,"
    "http://tauri.localhost,"
    "https://tauri.localhost,"
    "http://localhost:1421,"
    "http://127.0.0.1:1421,"
    "http://localhost:5173,"
    "http://127.0.0.1:5173"
)
_service: QueenAsyncService | None = None
_T = TypeVar("_T")


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _service
    model_dir = os.environ.get("QUEEN_MODEL_DIR", _DEFAULT_MODEL_DIR)
    gpu_mem = float(os.environ.get("QUEEN_GPU_MEM_UTIL", "0.28"))
    max_seqs = int(os.environ.get("QUEEN_MAX_NUM_SEQS", "16"))
    max_len = int(os.environ.get("QUEEN_MAX_MODEL_LEN", "2304"))
    max_conc = int(os.environ.get("QUEEN_MAX_CONCURRENCY", "12"))
    _service = QueenAsyncService(
        model_dir,
        gpu_memory_utilization=gpu_mem,
        max_num_seqs=max_seqs,
        max_model_len=max_len,
        max_concurrency=max_conc,
    )
    yield
    if _service is not None:
        _service.close()
    _service = None


app = FastAPI(
    title="Queen Chess Teaching API",
    version="0.2.0",
    lifespan=lifespan,
)

# Desktop/web clients (e.g. POSITION ZERO's Tauri webview at tauri://localhost or the
# Vite dev server) call this API cross-origin. Override with a comma-separated list or "*".
_cors_origins = [
    o.strip()
    for o in os.environ.get("QUEEN_CORS_ORIGINS", _DEFAULT_CORS_ORIGINS).split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


def _require_service() -> QueenAsyncService:
    if _service is None:
        raise HTTPException(status_code=503, detail="Queen service is still initializing.")
    return _service


async def _run_until_disconnect(request: Request, coro: Awaitable[_T]) -> _T | Response:
    """Run a slow GPU coroutine, cancelling it (and aborting vLLM work) if the client disconnects."""
    task = asyncio.create_task(coro)

    async def _watch_disconnect() -> None:
        while not task.done():
            if await request.is_disconnected():
                task.cancel()
                return
            await asyncio.sleep(0.25)

    watcher = asyncio.create_task(_watch_disconnect())
    try:
        return await task
    except asyncio.CancelledError:
        if await request.is_disconnected():
            return Response(status_code=499)
        raise
    finally:
        watcher.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await watcher


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    if _service is None:
        model_dir = os.environ.get("QUEEN_MODEL_DIR", _DEFAULT_MODEL_DIR)
        return HealthResponse(
            status="initializing",
            model_name=os.path.basename(model_dir.rstrip("/")),
            model_dir=model_dir,
            active_requests=0,
            max_concurrency=int(os.environ.get("QUEEN_MAX_CONCURRENCY", "12")),
            max_num_seqs=int(os.environ.get("QUEEN_MAX_NUM_SEQS", "16")),
            gpu_memory_utilization=float(os.environ.get("QUEEN_GPU_MEM_UTIL", "0.28")),
        )
    return HealthResponse(
        status="ok",
        model_name=_service.model_name,
        model_dir=str(_service.model_dir),
        active_requests=_service.active_requests,
        max_concurrency=_service.max_concurrency,
        max_num_seqs=_service.max_num_seqs,
        gpu_memory_utilization=_service.gpu_memory_utilization,
    )


@app.post("/v1/analyze", response_model=AnalyzeResponse)
async def analyze(req: AnalyzeRequest, request: Request) -> AnalyzeResponse | Response:
    svc = _require_service()
    try:
        return await _run_until_disconnect(request, svc.analyze(req))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/v1/policy", response_model=PolicyResponse)
async def policy(req: PolicyRequest) -> PolicyResponse:
    svc = _require_service()
    try:
        return await svc.policy(req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/v1/evaluate-move", response_model=EvaluateMoveResponse)
async def evaluate_move(req: EvaluateMoveRequest, request: Request) -> EvaluateMoveResponse | Response:
    svc = _require_service()
    try:
        return await _run_until_disconnect(request, svc.evaluate_move(req))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


if __name__ == "__main__":
    host = os.environ.get("QUEEN_HOST", "127.0.0.1")
    port = int(os.environ.get("QUEEN_PORT", "18765"))
    # Must stay single-worker because Flamingo cross-attention states ride an in-process registry.
    uvicorn.run(app, host=host, port=port, workers=1)
