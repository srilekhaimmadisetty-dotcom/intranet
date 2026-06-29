#!/usr/bin/env bash
# Deploy the backend to a Hugging Face Space (Docker).
#
# Usage:
#   bash webapp/deploy-hf.sh https://huggingface.co/spaces/<user>/<space>
#
# Prereqs: create the Space first (huggingface.co → New Space → Docker → blank).
# For the push you'll authenticate with a Hugging Face access token (write scope)
# from huggingface.co/settings/tokens — use it as the password when git prompts.
set -euo pipefail

SPACE_URL="${1:-}"
if [ -z "$SPACE_URL" ]; then
  echo "Pass your HF Space git URL, e.g.:"
  echo "  bash webapp/deploy-hf.sh https://huggingface.co/spaces/<user>/<space>"
  exit 1
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
echo "Cloning Space into $TMP/space ..."
git clone "$SPACE_URL" "$TMP/space"

echo "Copying backend files to Space root ..."
cp -r "$HERE"/backend/app "$TMP/space"/
cp "$HERE"/backend/Dockerfile "$HERE"/backend/requirements.txt \
   "$HERE"/backend/README.md "$HERE"/backend/seed.json "$TMP/space"/
cp "$HERE"/backend/.gitignore "$TMP/space"/ 2>/dev/null || true

cd "$TMP/space"
git add -A
git commit -m "Deploy Vconnect API" || echo "(nothing changed)"
git push
echo
echo "✅ Pushed. Watch the build in the Space → Logs tab."
echo "   Then set DEEPSEEK_API_KEY (secret), DEEPSEEK_MODEL, ALLOWED_ORIGINS in Space Settings."
