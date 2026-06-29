# Vconnect — Application Report

_Internal company portal for the VConnecTech "Dual Lens Dome Camera" programme._

## 1. What it is

Vconnect is an AI chat portal that lets staff ask natural-language questions about
project status and HR policy, with answers **grounded strictly in source data**:

- **Project assistant** — pick a **domain → project**, then ask about milestones,
  deadlines, owners, dependencies, blockers, and how delays ripple through the
  schedule. Project data is pulled **live from a Google Sheet**.
- **HR assistant** — answers leave / appraisal / policy questions from **uploaded
  HR documents** (retrieval); it won't invent policy.
- **Status summaries** — a deterministic, no-guessing digest (overdue / blocked /
  at-risk / due-soon / deadlines) on demand and on a recurring schedule.
- **Scope guardrail** — off-topic requests (math, trivia, coding help) are refused
  with a fixed "Vconnect assistant" message.

## 2. Architecture

```
 Browser ─▶ Vercel (static UI)  ──HTTPS+CORS──▶  Hugging Face Space (FastAPI)  ──▶ DeepSeek API
   login                                          │
   gate                                           ├─ Google Sheet  (live milestone sync)
                                                  └─ JSON store    (domains, projects, HR docs)
```

- **Frontend** — plain HTML/CSS/JS (no build step), deployed on **Vercel**.
- **Backend** — **FastAPI** (Python) in a Docker **Hugging Face Space** (port 7860).
- **LLM** — **DeepSeek `deepseek-v4-flash`** via its OpenAI-compatible API (streamed).
- **Data** — Google Sheet exported as XLSX and parsed; cached in a JSON store.

### Backend modules (`webapp/backend/app/`)
| File | Responsibility |
|---|---|
| `main.py` | FastAPI app, routes, CORS, password middleware, schedulers |
| `store.py` | JSON persistence (domains, projects, HR docs) — swappable |
| `sheets.py` | Pull a link-viewable Google Sheet as XLSX |
| `importer.py` | Parse the milestone workbook (Brief sheet); extract HR doc text |
| `analytics.py` | **Deterministic** date math, overdue/blocked/at-risk, digest |
| `agents.py` | Per-domain "subagent" prompts + HR retrieval + grounding rules |
| `llm.py` | DeepSeek streaming client |

## 3. How grounding works (no guessing)

The hard facts are computed in Python and handed to the model, which is instructed
to quote them and never invent:

- **Dates/overdue/% complete/next & final deadline** — computed in `analytics.py`.
- **Dependencies** — surfaced verbatim from the sheet's free-text field; "not
  recorded" when blank.
- **Blocked** = status `Delayed`; **at-risk** = remarks flag a schedule risk.
- The system prompt forbids inventing dates/owners/links and requires reasoning
  about blocker→deadline impact only from recorded dependencies + the schedule
  order (clearly labelling any inference).

## 4. Key endpoints

`GET /api/health` · `GET /api/state` · domain & project CRUD ·
`POST …/projects/{id}/link-sheet` · `POST …/projects/{id}/sync` ·
`POST …/projects/{id}/import` (xlsx) · HR doc upload/list/delete ·
`POST /api/chat` (streaming) · `POST /api/summary` · `GET /api/digests`.

## 5. Automation

- **Live sync** — linked Google Sheets re-pulled every `SYNC_INTERVAL_SECONDS`
  (default 10 min); manual 🔄 in the UI.
- **Self-restoring** — on a fresh boot, `seed.json` recreates domains/projects and
  pulls their sheets (survives ephemeral HF restarts).
- **Recurring digest** — every `DIGEST_INTERVAL_SECONDS` (default 3 days) the
  status digest is recomputed and cached (`/api/digests`); an email/Slack delivery
  hook is stubbed for when a channel is chosen.

## 6. Security

- **Shared-password gate** (`APP_PASSWORD`) — middleware protects all `/api/*`
  except health; UI shows a login screen. Active in production.
- **CORS** locked to the Vercel origin.
- **DeepSeek key** held server-side in HF secrets — never sent to the browser.
- Chat rendering is **XSS-safe** (HTML-escaped first; only known Markdown tags added).

## 7. Verification (this pass)

| Check | Result |
|---|---|
| Live backend health | ✅ `llm_configured:true`, `model:deepseek-v4-flash` |
| Google Sheet live sync | ✅ 80 milestones, `last_synced` stamped |
| Deterministic digest (overdue/blocked/at-risk/due-soon) | ✅ matches sheet |
| Live Q&A — deadline + blocker-impact reasoning | ✅ (grounded, labels inference) |
| Off-topic guardrail | ✅ refuses with Vconnect message |
| Password gate | ✅ 401 without header, 200 with, CORS intact on 401 |
| Frontend assets (Vercel) | ✅ all 200 |
| Markdown renderer (headings, table, bold/italic, lists, blockquote, hr) | ✅ verified |
| UI screenshots (home, suggestions, formatted answer, login) | ✅ captured |

## 8. Known limitations / roadmap

- **Ephemeral storage** — HR uploads and manual edits are lost on an HF restart
  (domains/projects/sheets auto-restore). → add durable DB (e.g. Supabase) behind
  `store.py`.
- **Cold starts** — free HF Spaces sleep when idle; first hit ~30s (UI shows a
  "waking the server" notice and retries).
- **HR retrieval** is keyword-overlap. → upgrade to embeddings for better recall.
- **Digest delivery** — recurring digest is computed/cached but not yet emailed;
  the hook is ready.
- **Read-only assistants** — they answer about data but don't yet update it.
- **No per-user accounts** — single shared password (sufficient for internal use).
