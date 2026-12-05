#!/usr/bin/env bash
set -euo pipefail

PORT="${1:-8000}"
MAX_MODEL_LEN="${2:-8192}"
GPU_MEM_UTIL="${3:-0.75}"

export PATH="$HOME/.local/bin:$PATH"
export UV_PROJECT_ENVIRONMENT="$HOME/.venvs/limite-violetto"
export VLLM_PLUGINS=limite
export VLLM_USE_V2_MODEL_RUNNER=0
export VLLM_USE_FLASHINFER_SAMPLER=0

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/limite-violetto"

exec uv run --locked vllm serve paradigma-inc/limite-1b-violetto \
  --host 0.0.0.0 \
  --port "$PORT" \
  --max-model-len "$MAX_MODEL_LEN" \
  --gpu-memory-utilization "$GPU_MEM_UTIL"
