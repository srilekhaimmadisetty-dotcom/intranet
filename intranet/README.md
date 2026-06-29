# Vconnect — internal company portal

This repository has two parts:

## 1. `webapp/` — Vconnect chat app  ← active

A chat portal where staff pick a **domain → project** to talk to that domain's
assistant, or use the **HR assistant** (grounded in uploaded policy docs). Answers
are grounded strictly in the project timesheet (no guessing), it produces status
summaries on demand and every 3 days, and it refuses off-topic questions.

- **Backend:** FastAPI → Hugging Face Space (Docker). DeepSeek LLM.
- **Frontend:** static chat UI → Vercel.
- Full docs: [`webapp/README.md`](webapp/README.md),
  [`webapp/backend/README.md`](webapp/backend/README.md),
  [`webapp/frontend/README.md`](webapp/frontend/README.md).

## 2. `src/` + `appsscript.json` — Google Apps Script alerting  ← paused

An earlier email alerting/dashboard system bound to the Google Sheet. Currently
paused; kept for reference. See [`SETUP.md`](SETUP.md).

---

Quick start for the chat app: `bash webapp/run-local.sh` (set `DEEPSEEK_API_KEY`
and `DEEPSEEK_MODEL` first — see `webapp/backend/.env.example`).
