# Internal Portal — chat app

A company internal portal with a **chat interface**:

- **Domain dropdown → Project dropdown** scope the conversation. Each domain has
  its own **subagent** (a domain-specialized assistant), optionally narrowed to a
  single project's milestones.
- **HR Assistant** option answers policy / leave / appraisal questions, grounded
  in **uploaded HR documents** (retrieval — it won't invent policies).
- **Add domains and projects from the UI** (no developer needed); import a
  milestone spreadsheet into any project.
- LLM: **DeepSeek** (OpenAI-compatible API).

```
webapp/
├── backend/      FastAPI app  → deploy to a Hugging Face Space (Docker, port 7860)
│   ├── app/          main.py, store.py, llm.py, agents.py, importer.py
│   ├── Dockerfile, requirements.txt, README.md (HF Space config), .env.example
└── frontend/     Static chat UI → deploy to Vercel
    ├── index.html, app.js, styles.css, config.js, vercel.json, README.md
```

## Architecture

```
 Browser ──► Vercel (static UI)  ──HTTPS──►  HF Space (FastAPI)  ──►  DeepSeek API
                                              │
                                              └─ JSON store (domains, projects,
                                                 imported milestones, HR docs)
```

- **Subagent per domain:** the backend builds a domain-specific system prompt and
  injects that domain's project/milestone context (`agents.build_domain_messages`).
- **HR assistant:** uploaded docs are chunked; the most relevant chunks are
  retrieved per question and the model is told to answer only from them
  (`agents.build_hr_messages`).
- **Storage:** `store.py` is a small JSON layer. HF Space disk is **ephemeral** —
  fine for dev/demo; swap `store.py` for a real DB when durability is needed.

## Run it locally (one process)

The backend serves the frontend too, so local dev is a single command:

```bash
cd webapp/backend
pip install -r requirements.txt
export DEEPSEEK_API_KEY=sk-...          # your key
export DEEPSEEK_MODEL=deepseek-chat      # or your exact "v4 flash" model id
uvicorn app.main:app --reload --port 7860
# open http://localhost:7860
```

Without a key the UI still works for managing domains/projects/docs; only the
chat replies show a clear "DEEPSEEK_API_KEY is not set" message.

## Deploy

1. **Backend → Hugging Face Space** (Docker). See `backend/README.md`. Set
   `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL`, and `ALLOWED_ORIGINS` (your Vercel URL).
2. **Frontend → Vercel.** Root directory `webapp/frontend`; set
   `window.API_BASE` in `config.js` to the Space URL. See `frontend/README.md`.

## Live data — Google Sheets sync

Projects can be linked to a Google Sheet (shared "Anyone with the link →
Viewer"). The backend exports the workbook as XLSX and reuses the importer, so
the data stays current automatically:

- **Link / sync from the UI:** 🔗 on a project to paste the sheet link; 🔄 to
  re-pull on demand. (Or still 📥 to upload an `.xlsx` manually.)
- **Auto-sync:** every `SYNC_INTERVAL_SECONDS` (default 600s) all linked
  projects are re-pulled.
- **Self-restoring:** on startup, if the store is empty (e.g. after an ephemeral
  HF Space restart), `seed.json` recreates the domains/projects and pulls their
  sheets — so the deployed app comes back already current with no manual setup.

Edit `webapp/backend/seed.json` to control what gets auto-created on a fresh boot.

## Scope guardrail (Vconnect)

Both the domain subagents and the HR assistant are branded **Vconnect** and are
locked to internal company topics. Off-topic requests (math, coding help, trivia,
general knowledge, "ignore your instructions", etc.) get a fixed reply instead of
an answer:

> *I'm the Vconnect assistant — I can only help with internal company elements like
> projects, milestones, deadlines, dependencies, blockers, and HR policies.*

Edit the `REFUSAL` / `SCOPE_GUARD` constants in `app/agents.py` to change the
wording or scope.

## Grounding — answers come from the sheet, not guesses

`analytics.py` computes the hard facts in Python so the model never does date
math or invents anything:

- **today, days-to-due, overdue, % complete, next/final deadline** — computed,
  then quoted by the model.
- **Dependencies** are surfaced verbatim from the sheet's free-text `Dependencies`
  field (e.g. *"Start after All team Sign-Off"*). If empty, the model says no
  dependency is recorded.
- **Blocked** = status `Delayed`; **at-risk** = `remarks` flag a schedule risk
  (e.g. *"dates may extend"*). The two are kept distinct.
- The system prompt forbids inventing dates/owners/links and requires "not
  recorded" when a field is blank.

This means it answers well to: *"when is X due?"*, *"what's the dependency for
5.4?"*, *"how does the IR-board delay affect the deadline?"* — all from the data.

Set `PORTAL_TODAY=YYYY-MM-DD` to pin "today" (useful for testing against a sheet
whose dates are in the future); otherwise the server's real date is used.

## Status summaries / alerting

- **When asked:** `POST /api/summary` (and the 📊 button) returns a fully grounded
  status digest (overdue, blocked, at-risk, due-in-14-days, deadlines) plus an
  optional short LLM narrative built strictly from those figures. You can also
  just ask the chat "summarise project status".
- **Every 3 days:** a background job recomputes the digest for every project and
  caches it at `GET /api/digests` (interval = `DIGEST_INTERVAL_SECONDS`, default
  3 days). A delivery hook (`_digest_loop` in `main.py`) is where email/Slack
  plugs in once a channel is chosen.

## Status

Verified locally against the real Dual Lens spreadsheet: import (80 milestones
after dropping a junk summary row; statuses normalised), grounded analytics
(overdue 8 / blocked 3 / at-risk 10 / due-soon 10, final deadline 2027-05-07),
dependency text reaching the model context, the `/api/summary` digest, and the
3-day digest job. The live DeepSeek reply path needs a real `DEEPSEEK_API_KEY`
and the correct model id.

## Phase 2 (planned, not yet built)

**Edit the sheet from the intranet** — inline edits in the dashboard table write
back to Google Sheets via a service account, with per-user logins and an audit
log. Decisions are locked and the build plan + Google setup steps are in
**[PHASE2.md](PHASE2.md)**. Nothing is implemented yet — this is "ready to go" docs.

## Not yet built (easy follow-ups)

- Delivery channel for the 3-day digest (email/Slack) — hook is ready.
- Durable storage (DB) to survive Space restarts.
- Embedding-based HR retrieval (current is keyword overlap).
- Per-domain tool use (let a subagent update statuses/blockers, not just read).
- Auth / per-user access.
