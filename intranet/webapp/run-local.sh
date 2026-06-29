#!/usr/bin/env bash
# Run the portal locally (backend serves the frontend at http://localhost:7860).
set -euo pipefail
cd "$(dirname "$0")/backend"

# Load .env if present (DEEPSEEK_API_KEY, DEEPSEEK_MODEL, ...)
if [ -f .env ]; then set -a; . ./.env; set +a; fi

if [ -z "${DEEPSEEK_API_KEY:-}" ]; then
  echo "⚠  DEEPSEEK_API_KEY not set — chat replies will show a key-missing error."
  echo "   Set it in webapp/backend/.env (see .env.example) and re-run."
fi

python3 -m pip install -q -r requirements.txt
exec python3 -m uvicorn app.main:app --reload --host 0.0.0.0 --port 7860
