#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$SCRIPT_DIR/limite-violetto"
VENV_DIR="$HOME/.venvs/limite-violetto"

echo "=== 1. Checking GPU passthrough in WSL2 ==="
if ! command -v nvidia-smi >/dev/null 2>&1; then
  echo "ERROR: nvidia-smi not found in WSL2. Check Windows NVIDIA drivers." >&2
  exit 1
fi
nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader

echo "=== 2. Installing uv (if missing) ==="
export PATH="$HOME/.local/bin:$PATH"
if ! command -v uv >/dev/null 2>&1; then
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi
uv --version

echo "=== 3. Ensuring Python 3.12 is available ==="
uv python install 3.12

echo "=== 4. Syncing limite-violetto into $VENV_DIR ==="
mkdir -p "$HOME/.venvs"
export UV_PROJECT_ENVIRONMENT="$VENV_DIR"
cd "$PROJECT_DIR"
uv sync --locked

echo "=== 5. Verifying vLLM & limite_vllm plugin ==="
uv run --locked python -c "import torch, vllm, limite_vllm; print('torch:', torch.__version__, 'cuda:', torch.cuda.is_available(), 'vllm:', vllm.__version__)"

echo "=== Setup complete! ==="
