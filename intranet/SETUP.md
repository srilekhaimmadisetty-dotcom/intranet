# Setup & Deployment Guide

This project adds an **interactive web dashboard** + an **email alerting/blocker system** on top of
your existing Google Sheet (`Milestones - Dual Lens Dome Camera`). Everything runs inside Google via
**Google Apps Script** — no server, no hosting, no separate login. Emails are sent from your own
Gmail/Workspace account.

There are two ways to install the code: **A) clasp** (command line, recommended if you'll keep editing)
or **B) manual copy/paste** (no tools needed). Both end at the same place.

---

## Step 0 — Open the script editor (creates the bound project)

1. Open the Google Sheet in your browser.
2. Menu: **Extensions → Apps Script**. This creates a script *bound* to the Sheet and opens the editor.
3. (For clasp only) note the **Script ID**: in the editor go to **Project Settings (⚙) → IDs → Script ID**.

---

## Step 1 — Install the code

### Option A — clasp (recommended)
> Requires Node.js. Node is **not** installed on this machine yet — install it first
> (e.g. `sudo apt install nodejs npm`) or just use Option B.

```bash
npm install -g @google/clasp
clasp login                                   # opens a browser to authorize
cp .clasp.json.example .clasp.json            # then edit .clasp.json:
#   "scriptId": "<the Script ID from Step 0>"
clasp push                                     # uploads appsscript.json + src/* into the project
```

### Option B — manual copy/paste (no tools)
In the Apps Script editor, recreate each file from this repo (use the **＋ → Script / HTML** buttons):

| In the editor create… | Type   | Paste contents of      |
|-----------------------|--------|------------------------|
| `Config`              | Script | `src/Config.gs`        |
| `Data`                | Script | `src/Data.gs`          |
| `Alerts`              | Script | `src/Alerts.gs`        |
| `Digest`              | Script | `src/Digest.gs`        |
| `Triggers`           | Script | `src/Triggers.gs`      |
| `WebApp`              | Script | `src/WebApp.gs`        |
| `Index`               | HTML   | `src/Index.html`       |

Then open **Project Settings → "Show appsscript.json manifest file"**, and replace its contents with
`appsscript.json` from this repo. Save all.

---

## Step 2 — Run `setup()` once

1. In the editor's function dropdown choose **`setup`** → click **Run**.
2. Approve the permission prompt (it asks for Sheets + Send Email + manage triggers — needed for alerts).
   - First time you may see "Google hasn't verified this app" → **Advanced → Go to … (unsafe)**. This is
     your own script; it's safe.
3. `setup()` will:
   - Add **Blocker**, **Blocker Note**, and a hidden **Last Alert** column to the `Brief` tab.
   - Create a **Config** tab (pre-filled with your owner names and domains — emails left blank).
   - Create an **Alert Log** tab.
   - Install a **daily alert trigger** (08:00) and a **weekly digest trigger**.

---

## Step 3 — Fill in the Config tab (the only manual data entry)

Open the new **Config** tab and fill:
- **SETTINGS**: `PM/Admin Email`, `CEO Email`, and tune `Days Before Due`, `Weekly Digest Day`, etc.
- **PEOPLE**: the **Email** for each owner name (Praddumna, Rajesh, Shyam, Jaydev, Srikanth, …).
  These must match the names used in the `Brief` "Owner / Lead" column.
- **DOMAIN LEADS**: a **Lead Email** for each domain (Hardware, Software, Mechanical, …).

Leave **`Dry Run (Y/N)` = `Y`** for now (safe testing — no one gets emailed except a preview to the PM).

---

## Step 4 — Test the alerts (dry run)

1. Sheet menu **Project Tracker → Run alerts now** (or run `runAlertScan` in the editor).
2. Check the **Alert Log** tab — every intended email is logged with `DRY-RUN`, the To, and the CC list.
3. The **PM/Admin** address receives one preview email listing exactly what *would* be sent.
4. Verify the recipients look right (owner in To; domain lead + PM in CC; **CEO added on overdue** items).

To force a real test row: set one milestone's `Target End Date` to today or yesterday and its status to
`In Progress`, then run again. Set `Blocker = Yes` on a row to test blocker alerts.

When happy, set **`Dry Run (Y/N)` = `N`** in Config. Real emails now go out (deduped to once/day/item).

---

## Step 5 — Deploy the web dashboard

1. Editor: **Deploy → New deployment → Select type: Web app**.
2. *Execute as:* **Me**. *Who has access:* choose **Anyone** (link) or **Anyone within your org**
   (Workspace) depending on how you want to share it.
3. Click **Deploy**, authorize if asked, and copy the **Web app URL** — that's your dashboard.
   (You can also retrieve it later via **Project Tracker → Show dashboard URL**.)

The dashboard shows summary cards, the countdown, filters, and lets you edit Status / Blocker / dates /
remarks inline — all writes go straight back to the `Brief` tab.

> After editing `.gs`/HTML later, run `clasp push` (or re-paste) and **Deploy → Manage deployments →
> edit → New version** to publish the change to the same URL.

---

## How alerts behave (all configurable in Config)

| Trigger        | Condition                                   | Recipients                          |
|----------------|---------------------------------------------|-------------------------------------|
| Due soon       | Open & due within `Days Before Due` (once)  | Owner → ; CC domain lead + PM       |
| Due today      | Open & due today (`Send On Due`)            | Owner → ; CC domain lead + PM       |
| Overdue        | Open & past due (daily if `Overdue Daily`)  | Owner → ; CC lead + PM + **CEO**    |
| Blocker raised | `Blocker = Yes` (once until cleared)        | Owner → ; CC domain lead + PM       |
| Weekly digest  | Configured weekday                          | PM + all domain leads + CEO         |

Dedupe is automatic (hidden `Last Alert` column) so people aren't spammed. Turn the whole system off any
time with `Alerts Enabled (Y/N) = N`.
