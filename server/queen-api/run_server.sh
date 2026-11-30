#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

if [[ -n "${PYTHON_BIN:-}" ]]; then
  PY="$PYTHON_BIN"
elif [[ -x "$SCRIPT_DIR/.venv/bin/python" ]]; then
  PY="$SCRIPT_DIR/.venv/bin/python"
else
  PY="$(command -v python3 || command -v python)"
fi

export CUDA_VISIBLE_DEVICES="${CUDA_VISIBLE_DEVICES:-0}"
export QUEEN_HOST="${QUEEN_HOST:-127.0.0.1}"
export QUEEN_PORT="${QUEEN_PORT:-18765}"
export QUEEN_MODEL_DIR="${QUEEN_MODEL_DIR:-$SCRIPT_DIR/queen_pawn-8}"
export QUEEN_GPU_MEM_UTIL="${QUEEN_GPU_MEM_UTIL:-0.28}"
export QUEEN_MAX_NUM_SEQS="${QUEEN_MAX_NUM_SEQS:-16}"
export QUEEN_MAX_MODEL_LEN="${QUEEN_MAX_MODEL_LEN:-2304}"
export QUEEN_MAX_CONCURRENCY="${QUEEN_MAX_CONCURRENCY:-12}"

exec "$PY" -m api.app
