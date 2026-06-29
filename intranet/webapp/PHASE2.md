# Phase 2 — Edit the sheet from the intranet (write-back)

**Status: Planned.** Phase 1 (read-only portal — chat with grounded answers, the
executive dashboard, live Google-Sheet sync, password gate) is built and live.
Phase 2 adds the ability to **update the milestone sheet from the app**.

## Locked decisions
- **Edit method:** inline edit in the **dashboard milestone table** (click a row →
  change fields → write to the sheet, with a confirm). No free-form rewrite.
- **Write access:** a **Google service account** with **Editor** access to the
  sheet (user will set this up — see prerequisite below).
- **Identity:** **per-user logins** — attribute every edit ("updated by <name>"),
  and optionally restrict who can edit.
- **Editable fields (whitelist):** Status, Target End Date, Actual End Date,
  Remarks, Blocker. (Not S.No, milestone name, or owner — those stay sheet-owned.)

## Prerequisite (user action) — Google service account
The current sync uses the public *view-only* export, which cannot write. To write
back we need the Google Sheets API with edit rights:
1. **Google Cloud Console** → create/select a project.
2. **Enable the Google Sheets API.**
3. **Create a Service Account** → create a **JSON key** (downloads a key file).
4. **Share the Google Sheet** with the service account's email
   (`...@...iam.gserviceaccount.com`) as **Editor**.
5. Add to the **HF Space secrets**: `GOOGLE_SERVICE_ACCOUNT_JSON` (the key file
   contents) and `SHEET_ID`. The JSON stays server-side only — never in the frontend.

## Backend work
- Add a Sheets **write** client (`gspread` or `google-api-python-client`) using the
  service account; keep the existing read sync for pulling external changes.
- `PATCH /api/domains/{did}/projects/{pid}/milestones/{sno}` — updates whitelisted
  fields: locate the row by **S.No** in the `Brief` tab → update those cells →
  refresh the local store → return the updated row. Normalize Status to the sheet's
  exact casing; Blocker = Yes/No.
- **Users:** small user store (name + password) or per-user tokens; auth middleware
  identifies the editor. Record `updated_by` + timestamp.
- **Audit log:** append every change (who / when / S.No / field / old→new) to an
  `Audit` tab or a store table; expose `GET /api/audit`.
- **Safety:** field whitelist enforced server-side; reject unknown S.No; confirm on
  the client before the PATCH.

## Frontend work
- Dashboard table rows get an **Edit** affordance → inline controls / small modal:
  Status (dropdown), Target/Actual dates (date pickers), Remarks (text),
  Blocker (Yes/No) → **Confirm** → PATCH → optimistic update + toast + refresh cards.
- Replace the single shared password with **per-user login** (name + password);
  show the current user; surface "updated by" in the table / audit view.

## Verification plan (both layers, end-to-end)
1. **Local:** PATCH writes to a *test* sheet via the service account → confirm the
   cell actually changed in Google Sheets → confirm audit recorded → confirm a
   subsequent read-sync is consistent.
2. **Deploy** backend (HF) **and** frontend (Vercel); do one **live test edit**;
   verify the production sheet changed and the dashboard reflects it.
3. Screenshot the edit flow (light + dark) before sign-off.

## Risks / notes
- Writing to the **live production sheet is consequential** → confirmation +
  audit + field whitelist are non-negotiable.
- **Concurrency:** last-write-wins; external sheet edits appear on the next sync
  (~10 min). Consider briefly locking a row while it's being edited.
- The service-account JSON is a powerful credential — store only in HF secrets,
  rotate if exposed, and grant Editor on **only** this sheet.
