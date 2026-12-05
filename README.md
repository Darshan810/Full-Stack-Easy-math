# Easy Math (MathMind)

Full-stack hybrid AI math solver built with **React**, **Vite**, **KaTeX**, **Node.js / Express**, **FastAPI / SymPy**, and **MongoDB**. Combines a local **Limite 1B** reasoning model (`paradigma-inc/limite-1b-violetto` via vLLM) with **AGY** vision/orchestration, SSE streaming, multi-image markup, deterministic math verification, and web cross-checking.

## Features
- **Multi-Modal Input:** Type math problems, drag & drop or paste (`Ctrl+V`) up to **3 images**, and circle/highlight regions directly with the built-in **Marker** tool.
- **AGY Orchestration & Math Gate:** Distills word problems and diagrams into pure math statements, rejects non-math inputs (`"Not Valid problem"`), and performs high-thinking final review.
- **Local Limite 1B Specialist:** Runs on WSL2 + vLLM (`:8000`) with streaming (`stream: true`) and MongoDB `DraftCheckpoint` recovery/stitching for long derivations.
- **Deterministic Verification:** `mathjs` + FastAPI **SymPy** sidecar (`:8001`) fast-path for arithmetic and symbolic equations.
- **Interactive UI:** Live SSE stage updates, staggered one-by-one KaTeX step reveal, light/dark themes, and MongoDB history drawer.

## Local Model
- **Limite 1B Violetto:** [`paradigma-inc/limite-1b-violetto`](https://huggingface.co/paradigma-inc/limite-1b-violetto) (runs locally on WSL2 + vLLM at `http://localhost:8000`)

## Quick Start

### 1. Configure Environment & Dependencies
1. Copy `Easy math/Backend/.env.example` to `Easy math/Backend/.env` and set `MONGODB_URI` (and optional `TAVILY_API_KEY`).
2. Install Node dependencies:
   ```powershell
   cd "Easy math\Backend"; npm install
   cd "..\Frontend"; npm install
   ```

### 2. Start Limite 1B on WSL2 (Ubuntu-24.04 + vLLM)
1. One-time setup inside WSL2 (installs `uv`, Python 3.12, and `limite-vllm`):
   ```powershell
   wsl -d Ubuntu-24.04 -- bash "AI model/setup_limite_wsl.sh"
   ```
2. Start the local vLLM inference server (`http://localhost:8000`):
   ```powershell
   powershell -ExecutionPolicy Bypass -File "AI model\start_limite_vllm_wsl.ps1"
   ```

### 3. Start FastAPI SymPy, Backend & Frontend
Run each in its own terminal:
```powershell
# Terminal 1: FastAPI + SymPy sidecar (http://127.0.0.1:8001)
powershell -ExecutionPolicy Bypass -File "Easy math\FastAPI\start_fastapi.ps1"

# Terminal 2: Express Backend (http://127.0.0.1:3000)
cd "Easy math\Backend"; npm run dev

# Terminal 3: React + Vite Frontend (http://localhost:5173)
cd "Easy math\Frontend"; npm run dev
```

## Tech Stack
- **Frontend:** React 19, Vite 8, KaTeX, HTML5 Canvas (Marker tool)
- **Backend:** Node.js, Express 5, Mongoose, Multer, Zod, `mathjs`, SSE (`text/event-stream`)
- **Symbolic Sidecar:** Python, FastAPI, SymPy
- **Local AI Model:** `paradigma-inc/limite-1b-violetto` on WSL2 + vLLM (`:8000`)
- **Cloud Orchestrator:** AGY CLI (`agy acp`) + optional Tavily Web Search
- **Database:** MongoDB / Atlas

## License
This project’s source code is licensed under the [MIT License](LICENSE). Local model weights (`paradigma-inc/limite-1b-violetto`) and external services (MongoDB, AGY, Tavily) remain subject to their respective licenses and terms.
