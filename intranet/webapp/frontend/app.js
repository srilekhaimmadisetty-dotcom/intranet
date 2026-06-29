/* Vconnect — frontend logic (no framework / no build step). */
// API base resolution (first non-empty wins):
//   1. config.js  window.API_BASE
//   2. ?api=<url> in the URL (persisted to localStorage so it sticks)
//   3. previously saved localStorage value
//   4. "" → same origin (when the backend serves this page)
function resolveApiBase() {
  const q = new URLSearchParams(location.search).get("api");
  if (q) { try { localStorage.setItem("vconnect_api", q); } catch (_) {} }
  return (
    (window.API_BASE && window.API_BASE.trim()) ||
    (() => { try { return localStorage.getItem("vconnect_api") || ""; } catch (_) { return ""; } })()
  );
}
const API = resolveApiBase().replace(/\/$/, "");

// Shared-password auth: send X-App-Password when one is stored.
function authHeaders() {
  try { const pw = localStorage.getItem("vconnect_pw"); return pw ? { "X-App-Password": pw } : {}; }
  catch (_) { return {}; }
}

const el = (id) => document.getElementById(id);
const state = { domains: [], hrDocs: [], llm: false };
const ctx = { mode: "none", domainId: null, projectId: null }; // mode: none|domain|hr
const threads = {}; // contextKey -> [{role, content}]
let streaming = false;
let view = "chat";   // "chat" | "dashboard"
let dashData = null;

// ---- tiny helpers ------------------------------------------------------------
function toast(msg) {
  let t = el("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2800);
}
async function api(path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {}, authHeaders());
  const res = await fetch(API + path, { ...opts, headers });
  if (res.status === 401) { showLogin("Enter the access password"); throw new Error("unauthorized"); }
  if (!res.ok) {
    let detail = res.statusText;
    try { detail = (await res.json()).detail || detail; } catch (_) {}
    throw new Error(detail);
  }
  return res.status === 204 ? null : res.json();
}
const jpost = (path, body) =>
  api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function ctxKey() {
  if (ctx.mode === "hr") return "hr";
  if (ctx.mode === "domain") return `d:${ctx.domainId}:${ctx.projectId || "all"}`;
  return "none";
}

// ---- load + render -----------------------------------------------------------
async function loadState() {
  const s = await api("/api/state");
  state.domains = s.domains || [];
  state.hrDocs = s.hr_documents || [];
  state.llm = !!s.llm_configured;
  el("llmStatus").textContent = state.llm ? "DeepSeek connected" : "⚠ LLM key not set on server";
  el("llmStatus").style.color = state.llm ? "var(--ok)" : "var(--danger)";
  renderSidebar();
  renderDomainSelect();
  updateContext();
}

function renderSidebar() {
  // domains + projects
  const list = el("domainList");
  list.innerHTML = "";
  if (!state.domains.length) {
    list.innerHTML = `<div class="muted">No domains yet. Add one above.</div>`;
  }
  for (const d of state.domains) {
    const box = document.createElement("div");
    box.className = "domain";
    box.innerHTML = `
      <div class="domain-head">
        <span class="domain-name">${esc(d.name)}</span>
        <button class="iconbtn" title="Delete domain" data-del-domain="${d.id}">✕</button>
      </div>`;
    for (const p of d.projects) {
      const row = document.createElement("div");
      row.className = "proj";
      const linked = !!p.sheet_url;
      const syncedTitle = p.last_synced ? "Synced " + p.last_synced.replace("T", " ") : "Not synced yet";
      row.innerHTML = `
        <span>${esc(p.name)} <small>(${p.milestone_count})</small>${linked ? ' <small title="' + syncedTitle + '">🔗</small>' : ""}</span>
        <span>
          <button class="iconbtn" title="${linked ? "Sync from Google Sheet" : "Link Google Sheet"}" data-sheet="${d.id}:${p.id}">${linked ? "🔄" : "🔗"}</button>
          <label class="mini" style="cursor:pointer" title="Import .xlsx file">
            <input type="file" accept=".xlsx" style="display:none" data-import="${d.id}:${p.id}">📥
          </label>
          <button class="iconbtn" title="Delete project" data-del-proj="${d.id}:${p.id}">✕</button>
        </span>`;
      box.appendChild(row);
    }
    const add = document.createElement("div");
    add.className = "addproj";
    add.innerHTML = `
      <input type="text" placeholder="New project name" data-proj-name="${d.id}">
      <button class="mini" data-add-proj="${d.id}">+ Project</button>`;
    box.appendChild(add);
    list.appendChild(box);
  }

  // HR documents
  const docs = el("hrDocList");
  docs.innerHTML = "";
  for (const doc of state.hrDocs) {
    const row = document.createElement("div");
    row.className = "doc";
    row.innerHTML = `<span>${esc(doc.name)}</span>
      <button class="iconbtn" title="Delete" data-del-doc="${doc.id}">✕</button>`;
    docs.appendChild(row);
  }
}

function renderDomainSelect() {
  const sel = el("domainSelect");
  const prev = sel.value;
  sel.innerHTML = `<option value="">— Select domain —</option>`;
  for (const d of state.domains) {
    sel.innerHTML += `<option value="${d.id}">${esc(d.name)}</option>`;
  }
  sel.innerHTML += `<option value="__hr__">🧑‍💼 HR Assistant</option>`;
  if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
  else if (state.domains.length) sel.value = state.domains[0].id;
  renderProjectSelect();
}

function renderProjectSelect() {
  const sel = el("projectSelect");
  const dval = el("domainSelect").value;
  if (!dval || dval === "__hr__") {
    sel.innerHTML = "";
    sel.disabled = true;
    return;
  }
  const d = state.domains.find((x) => x.id === dval);
  sel.disabled = false;
  sel.innerHTML = `<option value="">All projects in ${esc(d.name)}</option>`;
  for (const p of d.projects) {
    sel.innerHTML += `<option value="${p.id}">${esc(p.name)}</option>`;
  }
  // Default to the first project so the status cards show right away.
  if (d.projects.length) sel.value = d.projects[0].id;
}

// ---- context + chat ----------------------------------------------------------
function updateContext() {
  const dval = el("domainSelect").value;
  if (dval === "__hr__") {
    ctx.mode = "hr"; ctx.domainId = null; ctx.projectId = null;
  } else if (dval) {
    ctx.mode = "domain"; ctx.domainId = dval;
    ctx.projectId = el("projectSelect").value || null;
  } else {
    ctx.mode = "none"; ctx.domainId = null; ctx.projectId = null;
  }
  const hint = el("contextHint");
  if (ctx.mode === "hr") hint.textContent = "HR Assistant";
  else if (ctx.mode === "domain") {
    const d = state.domains.find((x) => x.id === ctx.domainId);
    const p = d && ctx.projectId ? d.projects.find((x) => x.id === ctx.projectId) : null;
    hint.textContent = d ? d.name + (p ? " › " + p.name : "") : "";
  } else hint.textContent = "grounded · cited";

  const active = ctx.mode !== "none";
  el("input").disabled = !active;
  el("sendBtn").disabled = !active;
  el("summaryBtn").disabled = ctx.mode !== "domain";  // summary needs a domain/project
  el("newChatBtn").disabled = ctx.mode === "none";
  el("dashBtn").disabled = !(ctx.mode === "domain" && ctx.projectId);
  renderMessages();
  loadStatStrip();
  if (view === "dashboard") {
    if (ctx.mode === "domain" && ctx.projectId) loadDashboard();
    else setView("chat");
  }
}

// ---- status dashboard cards ----
async function loadStatStrip() {
  const strip = el("statStrip");
  if (ctx.mode !== "domain" || !ctx.projectId) { strip.style.display = "none"; strip.innerHTML = ""; return; }
  try {
    const s = await api(`/api/domains/${ctx.domainId}/projects/${ctx.projectId}/snapshot`);
    strip.innerHTML = renderStats(s);
    strip.style.display = "flex";
  } catch (e) { strip.style.display = "none"; strip.innerHTML = ""; }
}
function renderStats(s) {
  const card = (n, l, cls = "") => `<div class="stat ${cls}"><div class="n">${n}</div><div class="l">${esc(l)}</div></div>`;
  const nd = s.next_deadline;
  const ndDays = nd ? (nd.days >= 0 ? `in ${nd.days}d` : `${Math.abs(nd.days)}d ago`) : "";
  return (
    `<div class="stat progress"><div class="n">${s.percent_complete}%</div><div class="l">Complete</div>` +
    `<div class="bar"><span style="width:${s.percent_complete}%"></span></div></div>` +
    card(s.done, "Completed", "green") +
    card(s.in_progress, "In progress") +
    card(s.overdue, "Overdue", s.overdue ? "red" : "") +
    card(s.blocked, "Blocked", s.blocked ? "purple" : "") +
    `<div class="stat wide"><div class="l">Next deadline</div>` +
    `<div class="n" style="font-size:15px">${nd ? nd.date : "—"}` +
    (ndDays ? ` <span style="font-size:12px;color:var(--muted)">· ${ndDays}</span>` : "") + `</div>` +
    `<div class="sub">${nd ? esc(nd.label) : "—"}</div></div>`
  );
}

// ---- executive dashboard ----
const STATUS_COLOR = {
  "completed": "#16a34a",   // green — done
  "in progress": "#f59e0b", // amber — underway
  "not started": "#3b82f6", // blue — just started
  "delayed": "#ef4444",     // red — delayed
  "on hold": "#8b5cf6",     // purple — on hold
};
function statusColor(s) { return STATUS_COLOR[(s || "").toLowerCase()] || "#94a3b8"; }
function statusClass(s) {
  const m = { "completed": "green", "in progress": "amber", "not started": "blue", "delayed": "red", "on hold": "purple" };
  return m[(s || "").toLowerCase()] || "grey";
}
function sectionClass(s) {
  if (s.percent >= 100) return "green";
  if (s.overdue) return "red";
  if (s.blocked) return "purple";
  if (s.percent > 0) return "amber";
  return "blue";
}

function setView(v) {
  view = v;
  const on = v === "dashboard";
  el("dashboard").style.display = on ? "flex" : "none";
  el("messages").style.display = on ? "none" : "";
  el("composer").style.display = on ? "none" : "flex";
  el("dashBtn").textContent = on ? "💬 Chat" : "📈 Dashboard";
  if (on) loadDashboard();
}

async function loadDashboard() {
  if (ctx.mode !== "domain" || !ctx.projectId) return;
  el("dashboard").innerHTML = '<div class="dash-card muted">Loading dashboard…</div>';
  try {
    dashData = await api(`/api/domains/${ctx.domainId}/projects/${ctx.projectId}/dashboard`);
    renderDashboard(dashData);
  } catch (e) {
    el("dashboard").innerHTML = `<div class="dash-card muted">Couldn't load dashboard: ${esc(e.message)}</div>`;
  }
}

function donutSVG(breakdown, total) {
  const R = 54, C = 2 * Math.PI * R; let off = 0;
  const done = (breakdown.find((b) => b.status.toLowerCase() === "completed") || { count: 0 }).count;
  const pct = total ? Math.round(100 * done / total) : 0;
  const segs = breakdown.map((b) => {
    const len = total ? (b.count / total) * C : 0;
    const c = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${statusColor(b.status)}" stroke-width="16" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"/>`;
    off += len; return c;
  }).join("");
  return `<svg width="140" height="140" viewBox="0 0 140 140">` +
    `<circle cx="70" cy="70" r="${R}" fill="none" stroke="var(--line)" stroke-width="16"/>${segs}` +
    `<text x="70" y="68" text-anchor="middle" class="donut-num">${pct}%</text>` +
    `<text x="70" y="86" text-anchor="middle" class="donut-lbl">complete</text></svg>`;
}

function ganttHTML(d) {
  const t0 = Date.parse(d.timeline.start), t1 = Date.parse(d.timeline.end);
  const span = Math.max(1, t1 - t0);
  const todayPct = ((Date.parse(d.timeline.today) - t0) / span) * 100;
  const rows = d.sections.filter((s) => s.start && s.end).map((s) => {
    const a = ((Date.parse(s.start) - t0) / span) * 100;
    const w = Math.max(1, ((Date.parse(s.end) - Date.parse(s.start)) / span) * 100);
    const cls = s.overdue ? "red" : (s.blocked ? "amber" : (s.done === s.total ? "green" : ""));
    return `<div class="gantt-row"><div class="gantt-label">${esc(s.name)}</div>` +
      `<div class="gantt-track"><div class="gantt-today" style="left:${todayPct}%"></div>` +
      `<div class="gantt-bar ${cls}" style="left:${a}%;width:${w}%" title="${s.start} → ${s.end}"></div></div></div>`;
  }).join("");
  return `<div class="gantt">${rows}</div><div class="gantt-axis"><div></div>` +
    `<div class="ends"><span>${d.timeline.start}</span><span>${d.timeline.end}</span></div></div>`;
}

function renderDashboard(d) {
  const total = d.summary.total;
  const legend = d.status_breakdown.map((b) =>
    `<div class="li"><span class="dot" style="background:${statusColor(b.status)}"></span>${esc(b.status)}<span class="c">${b.count}</span></div>`).join("");
  const statusCard = `<div class="dash-card"><h4>Status breakdown</h4><div class="donut-wrap">${donutSVG(d.status_breakdown, total)}<div class="legend">${legend}</div></div></div>`;

  const bars = d.sections.map((s) => {
    const badges = (s.overdue ? `<span class="pill red">${s.overdue} overdue</span>` : "") +
      (s.blocked ? `<span class="pill purple">${s.blocked} blocked</span>` : "");
    return `<div class="secbar" data-section="${esc(s.name)}"><div class="secbar-top">` +
      `<span class="secbar-name">${esc(s.name)}${badges}</span>` +
      `<span class="secbar-meta">${s.done}/${s.total} · ${s.percent}%</span></div>` +
      `<div class="track"><span class="${sectionClass(s)}" style="width:${s.percent}%"></span></div></div>`;
  }).join("");
  const sectionCard = `<div class="dash-card"><h4>Progress by section</h4><div class="secbars">${bars}</div></div>`;

  const ganttCard = `<div class="dash-card"><h4>Section timeline</h4>${ganttHTML(d)}</div>`;

  const bl = d.blockers.length
    ? d.blockers.map((b) => `<div class="blockitem"><div class="h">${esc((b.sno ? b.sno + " " : "") + b.milestone)}</div>` +
        `<div class="m">Owner ${esc(b.owner || "—")} · ${esc(b.status)}` +
        (b.depends ? " · depends: " + esc(b.depends) : "") + (b.remarks ? " · " + esc(b.remarks) : "") + `</div></div>`).join("")
    : `<div class="muted">No milestones are marked Delayed.</div>`;
  const blockerCard = `<div class="dash-card"><h4>Blockers (${d.blockers.length})</h4><div class="blocklist">${bl}</div></div>`;

  const tableCard = `<div class="dash-card"><h4>Milestones</h4>` +
    `<div class="dash-filters">` +
    `<select id="fStatus" class="select"></select><select id="fOwner" class="select"></select>` +
    `<select id="fSection" class="select"></select><input id="fSearch" type="text" placeholder="Search…">` +
    `<label><input type="checkbox" id="fOverdue"> Overdue</label>` +
    `<label><input type="checkbox" id="fBlocked"> Blocked</label></div>` +
    `<div class="tablewrap"><table class="mtable"><thead><tr><th>S.No</th><th>Milestone</th><th>Owner</th>` +
    `<th>Status</th><th>Target</th><th>Due</th><th>Notes</th></tr></thead><tbody id="mtbody"></tbody></table></div>` +
    `<div class="mcount" id="mcount"></div></div>`;

  el("dashboard").innerHTML = `<div class="dash-row">${statusCard}${sectionCard}</div>${ganttCard}${blockerCard}${tableCard}`;

  const fill = (id, all, items) => { el(id).innerHTML = `<option value="">${all}</option>` + items.map((x) => `<option>${esc(x)}</option>`).join(""); };
  fill("fStatus", "All statuses", d.facets.statuses);
  fill("fOwner", "All owners", d.facets.owners);
  fill("fSection", "All sections", d.facets.sections);
  ["fStatus", "fOwner", "fSection", "fOverdue", "fBlocked"].forEach((id) => el(id).addEventListener("change", filterTable));
  el("fSearch").addEventListener("input", filterTable);
  el("dashboard").querySelectorAll(".secbar").forEach((b) =>
    b.addEventListener("click", () => { el("fSection").value = b.dataset.section; filterTable(); el("mtbody").scrollIntoView({ behavior: "smooth", block: "center" }); }));
  filterTable();
}

function dueBadge(m) {
  if (m.done) return `<span class="badge green">Done</span>`;
  if (m.days_to_due === null || m.days_to_due === undefined) return `<span class="note">—</span>`;
  if (m.days_to_due < 0) return `<span class="badge red">${Math.abs(m.days_to_due)}d late</span>`;
  if (m.days_to_due === 0) return `<span class="badge amber">today</span>`;
  if (m.days_to_due <= 7) return `<span class="badge amber">${m.days_to_due}d</span>`;
  return `<span class="note">${m.days_to_due}d</span>`;
}
function rowHTML(m) {
  const note = m.blocked ? `<span class="badge red">Blocked</span> ${esc(m.remarks || m.depends || "")}` : esc(m.remarks || m.depends || "");
  return `<tr><td class="note">${esc(m.sno)}</td>` +
    `<td>${esc(m.milestone)}<div class="note">${esc(m.section)}</div></td>` +
    `<td>${esc(m.owner || "—")}</td>` +
    `<td><span class="sbadge ${statusClass(m.status)}">${esc(m.status || "—")}</span></td>` +
    `<td class="note">${esc(m.target_end || "—")}</td><td>${dueBadge(m)}</td><td class="note">${note}</td></tr>`;
}
function filterTable() {
  if (!dashData) return;
  const st = el("fStatus").value, ow = el("fOwner").value, se = el("fSection").value;
  const q = el("fSearch").value.trim().toLowerCase();
  const ov = el("fOverdue").checked, bl = el("fBlocked").checked;
  const rows = dashData.milestones.filter((m) => {
    if (st && m.status !== st) return false;
    if (ow && m.owner !== ow) return false;
    if (se && m.section !== se) return false;
    if (ov && !m.overdue) return false;
    if (bl && !m.blocked) return false;
    if (q) { const hay = (m.sno + " " + m.milestone + " " + m.owner + " " + m.remarks + " " + m.depends).toLowerCase(); if (hay.indexOf(q) < 0) return false; }
    return true;
  });
  el("mtbody").innerHTML = rows.map(rowHTML).join("") ||
    `<tr><td colspan="7" class="muted" style="padding:20px;text-align:center">No matching milestones.</td></tr>`;
  el("mcount").textContent = `${rows.length} of ${dashData.milestones.length} milestones`;
}

async function showSummary() {
  if (ctx.mode !== "domain" || streaming) return;
  const key = ctxKey();
  const thread = (threads[key] = threads[key] || []);
  const box = el("messages");
  const botDiv = thinkingBubble();
  if (!thread.length) box.innerHTML = "";
  box.appendChild(botDiv);
  box.scrollTop = box.scrollHeight;
  try {
    const r = await jpost("/api/summary", {
      domain_id: ctx.domainId, project_id: ctx.projectId, narrative: true,
    });
    const text = (r.narrative ? r.narrative.trim() + "\n\n———\n" : "") + r.digest;
    botDiv.classList.remove("thinking");
    botDiv.innerHTML = mdToHtml(text);
    addCopy(botDiv, text);
    thread.push({ role: "assistant", content: text });
  } catch (e) {
    botDiv.classList.remove("thinking");
    botDiv.textContent = "[error] " + e.message;
  }
  box.scrollTop = box.scrollHeight;
}

function heroHTML(eyebrow, headlineHtml, sub, suggestions) {
  const chips = (suggestions || []).map(
    (s) => `<button class="chip" data-suggest="${esc(s)}"><span class="arr">→</span><span>${esc(s)}</span></button>`
  ).join("");
  return `<div class="empty-state">
      <div class="eyebrow">${esc(eyebrow)}</div>
      <h2>${headlineHtml}</h2>
      <p>${esc(sub)}</p>
      ${chips ? `<div class="suggestions">${chips}</div>` : ""}
    </div>`;
}

function renderMessages() {
  const box = el("messages");
  const thread = threads[ctxKey()] || [];
  box.innerHTML = "";
  // Center the greeting + composer when the conversation is empty (Claude-style);
  // drop to the normal bottom composer once messages exist.
  const chatEl = document.querySelector(".chat");
  if (chatEl) chatEl.classList.toggle("centered", thread.length === 0);
  if (ctx.mode === "none") {
    box.innerHTML = heroHTML(
      "VConnecTech · Internal Intelligence",
      "Answers grounded<br>in your project sheet.",
      "Pick a domain and project above, or choose HR Assistant. Every answer is traced to the timesheet."
    );
    return;
  }
  if (!thread.length) {
    let eyebrow, sub, sugg;
    if (ctx.mode === "hr") {
      eyebrow = "HR Assistant";
      sub = "Ask about leave, appraisals or company policies. Answers come only from the documents HR has uploaded.";
      sugg = ["How many annual leave days do I get?", "What is the appraisal cycle?", "What is the work-from-home policy?"];
    } else {
      const d = state.domains.find((x) => x.id === ctx.domainId);
      const p = d && ctx.projectId ? d.projects.find((x) => x.id === ctx.projectId) : null;
      eyebrow = (d ? d.name : "") + (p ? " · " + p.name : "");
      sub = "Ask about milestones, deadlines, dependencies or blockers. Every answer is grounded in the timesheet.";
      sugg = ["What is currently overdue?", "What are the active blockers and how do they affect the deadline?", "What's the next deadline?"];
    }
    box.innerHTML = heroHTML(eyebrow, "What would you like to know?", sub, sugg);
    return;
  }
  for (const m of thread) box.appendChild(bubble(m.role, m.content));
  box.scrollTop = box.scrollHeight;
}

// Minimal, XSS-safe Markdown -> HTML. Everything is HTML-escaped first; only
// known markdown constructs are turned into tags. Handles headings, bold,
// italic, inline code, code fences, links, ul/ol lists, tables, hr, paragraphs.
function mdInline(t) {
  t = esc(t);
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  return t;
}
function mdToHtml(src) {
  const lines = String(src).replace(/\r\n?/g, "\n").split("\n");
  let html = "", i = 0;
  const isUl = (l) => /^\s*[-*+]\s+/.test(l);
  const isOl = (l) => /^\s*\d+\.\s+/.test(l);
  const isHr = (l) => /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l);
  const isH = (l) => /^\s*#{1,6}\s+/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const code = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
      i++;
      html += "<pre><code>" + esc(code.join("\n")) + "</code></pre>";
      continue;
    }
    if (isHr(line)) { html += "<hr>"; i++; continue; }
    const h = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (h) { const n = h[1].length; const lv = n <= 2 ? 3 : (n === 3 ? 4 : 5); html += `<h${lv}>` + mdInline(h[2]) + `</h${lv}>`; i++; continue; }
    if (/^\s*>\s?/.test(line)) {
      const q = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, "")); i++; }
      html += "<blockquote>" + q.map(mdInline).join("<br>") + "</blockquote>";
      continue;
    }
    if (/\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1])) {
      const row = (r) => r.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
      const heads = row(line); i += 2; let body = "";
      while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim() !== "") {
        body += "<tr>" + row(lines[i]).map((c) => "<td>" + mdInline(c) + "</td>").join("") + "</tr>"; i++;
      }
      html += "<table><thead><tr>" + heads.map((c) => "<th>" + mdInline(c) + "</th>").join("") +
        "</tr></thead><tbody>" + body + "</tbody></table>";
      continue;
    }
    if (isUl(line)) {
      let items = "";
      while (i < lines.length && isUl(lines[i])) { items += "<li>" + mdInline(lines[i].replace(/^\s*[-*+]\s+/, "")) + "</li>"; i++; }
      html += "<ul>" + items + "</ul>"; continue;
    }
    if (isOl(line)) {
      let items = "";
      while (i < lines.length && isOl(lines[i])) { items += "<li>" + mdInline(lines[i].replace(/^\s*\d+\.\s+/, "")) + "</li>"; i++; }
      html += "<ol>" + items + "</ol>"; continue;
    }
    if (line.trim() === "") { i++; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() !== "" && !isUl(lines[i]) && !isOl(lines[i])
           && !isH(lines[i]) && !isHr(lines[i]) && !/^\s*>\s?/.test(lines[i])
           && !/^\s*```/.test(lines[i])) { para.push(lines[i]); i++; }
    if (para.length) html += "<p>" + para.map(mdInline).join("<br>") + "</p>";
  }
  return html;
}

function addCopy(div, text) {
  const tools = document.createElement("div");
  tools.className = "msgtools";
  const b = document.createElement("button");
  b.className = "copybtn"; b.type = "button"; b.textContent = "Copy";
  b.addEventListener("click", () => {
    const done = (ok) => { b.textContent = ok ? "Copied" : "Copy failed"; setTimeout(() => (b.textContent = "Copy"), 1500); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => done(true)).catch(() => done(false));
    else done(false);
  });
  tools.appendChild(b);
  div.appendChild(tools);
}

function bubble(role, text) {
  const div = document.createElement("div");
  div.className = "msg " + (role === "user" ? "user" : "bot");
  if (role === "user") { div.textContent = text; return div; }
  div.innerHTML = mdToHtml(text);
  addCopy(div, text);
  return div;
}

function thinkingBubble() {
  const div = document.createElement("div");
  div.className = "msg bot thinking";
  div.innerHTML = '<span class="dots"><i></i><i></i><i></i></span>';
  return div;
}

async function sendMessage(text) {
  if (streaming) return;
  updateContext();
  if (ctx.mode === "none") {
    toast("Select a domain/project or HR Assistant first");
    return;
  }
  const key = ctxKey();
  const thread = (threads[key] = threads[key] || []);
  thread.push({ role: "user", content: text });
  renderMessages();

  const box = el("messages");
  const botDiv = thinkingBubble();
  box.appendChild(botDiv);
  box.scrollTop = box.scrollHeight;

  const payload = { messages: thread };
  if (ctx.mode === "hr") payload.hr = true;
  else { payload.domain_id = ctx.domainId; payload.project_id = ctx.projectId; }

  streaming = true; el("sendBtn").disabled = true;
  let acc = "";
  try {
    const res = await fetch(API + "/api/chat", {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json" }, authHeaders()),
      body: JSON.stringify(payload),
    });
    if (res.status === 401) { showLogin("Enter the access password"); throw new Error("unauthorized"); }
    if (!res.ok || !res.body) {
      let d = res.statusText; try { d = (await res.json()).detail || d; } catch (_) {}
      throw new Error(d);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    botDiv.classList.remove("thinking");
    botDiv.classList.add("streaming");
    botDiv.style.whiteSpace = "pre-wrap";   // show raw text while streaming
    botDiv.textContent = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      acc += dec.decode(value, { stream: true });
      botDiv.textContent = acc;
      box.scrollTop = box.scrollHeight;
    }
    botDiv.classList.remove("streaming");
    botDiv.style.whiteSpace = "";            // render formatted markdown when done
    botDiv.innerHTML = mdToHtml(acc);
    addCopy(botDiv, acc);
    box.scrollTop = box.scrollHeight;
  } catch (e) {
    botDiv.classList.remove("thinking");
    botDiv.classList.remove("streaming");
    botDiv.textContent = "[error] " + e.message;
    acc = botDiv.textContent;
  } finally {
    streaming = false;
    el("sendBtn").disabled = ctx.mode === "none";
    thread.push({ role: "assistant", content: acc || "(no response)" });
  }
}

// ---- events ------------------------------------------------------------------
function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

el("addDomainBtn").addEventListener("click", async () => {
  const name = el("newDomainName").value.trim();
  if (!name) return;
  try { await jpost("/api/domains", { name }); el("newDomainName").value = ""; await loadState(); }
  catch (e) { toast(e.message); }
});

// delegated clicks in the sidebar (delete domain/project/doc, add project)
el("domainList").addEventListener("click", async (e) => {
  const t = e.target;
  try {
    if (t.dataset.delDomain) {
      if (confirm("Delete this domain and all its projects?")) {
        await api("/api/domains/" + t.dataset.delDomain, { method: "DELETE" }); await loadState();
      }
    } else if (t.dataset.delProj) {
      const [d, p] = t.dataset.delProj.split(":");
      await api(`/api/domains/${d}/projects/${p}`, { method: "DELETE" }); await loadState();
    } else if (t.dataset.addProj) {
      const did = t.dataset.addProj;
      const input = el("domainList").querySelector(`[data-proj-name="${did}"]`);
      const name = input.value.trim();
      if (!name) return;
      await jpost(`/api/domains/${did}/projects`, { name }); await loadState();
    } else if (t.dataset.sheet) {
      const [d, p] = t.dataset.sheet.split(":");
      const proj = state.domains.find((x) => x.id === d)?.projects.find((x) => x.id === p);
      if (proj && proj.sheet_url) {
        toast("Syncing from Google Sheet…");
        const r = await jpost(`/api/domains/${d}/projects/${p}/sync`, {});
        toast(`Synced ${r.milestone_count} milestones`); await loadState();
      } else {
        const url = prompt("Paste the Google Sheet link (shared as 'Anyone with the link → Viewer'):");
        if (!url) return;
        toast("Linking & syncing…");
        const r = await jpost(`/api/domains/${d}/projects/${p}/link-sheet`, { url });
        toast(`Linked & synced ${r.milestone_count} milestones`); await loadState();
      }
    }
  } catch (err) { toast(err.message); }
});

// xlsx import (hidden file input inside the project row)
el("domainList").addEventListener("change", async (e) => {
  const t = e.target;
  if (!t.dataset.import || !t.files || !t.files[0]) return;
  const [d, p] = t.dataset.import.split(":");
  const fd = new FormData(); fd.append("file", t.files[0]);
  try {
    const r = await api(`/api/domains/${d}/projects/${p}/import`, { method: "POST", body: fd });
    toast(`Imported ${r.milestone_count} milestones`); await loadState();
  } catch (err) { toast(err.message); }
});

el("uploadHrBtn").addEventListener("click", async () => {
  const f = el("hrFile").files[0];
  if (!f) { toast("Choose a file first"); return; }
  const fd = new FormData(); fd.append("file", f);
  try {
    const r = await api("/api/hr/documents", { method: "POST", body: fd });
    toast(`Uploaded "${r.name}" (${r.chunk_count} chunks)`);
    el("hrFile").value = ""; await loadState();
  } catch (err) { toast(err.message); }
});

el("hrDocList").addEventListener("click", async (e) => {
  if (!e.target.dataset.delDoc) return;
  try { await api("/api/hr/documents/" + e.target.dataset.delDoc, { method: "DELETE" }); await loadState(); }
  catch (err) { toast(err.message); }
});

el("domainSelect").addEventListener("change", () => { renderProjectSelect(); updateContext(); });
el("projectSelect").addEventListener("change", updateContext);
el("summaryBtn").addEventListener("click", showSummary);
el("dashBtn").addEventListener("click", () => {
  if (ctx.mode !== "domain" || !ctx.projectId) return;
  setView(view === "dashboard" ? "chat" : "dashboard");
});
el("newChatBtn").addEventListener("click", () => {
  if (ctx.mode === "none") return;
  threads[ctxKey()] = [];
  renderMessages();
});
// Click a suggestion chip in the hero to ask it.
el("messages").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (chip) { const t = chip.getAttribute("data-suggest"); if (t) sendMessage(t); }
});

el("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = el("input");
  const text = input.value.trim();
  if (!text || ctx.mode === "none") return;
  input.value = ""; input.style.height = "auto";
  sendMessage(text);
});

// textarea: grow + Enter-to-send (Shift+Enter = newline)
el("input").addEventListener("input", (e) => {
  e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px";
});
el("input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); el("composer").requestSubmit(); }
});

// ---- login overlay ----
function showLogin(msg) {
  el("login").style.display = "flex";
  if (msg) el("loginErr").textContent = msg;
  el("loginPw").focus();
}
function hideLogin() { el("login").style.display = "none"; el("loginErr").textContent = ""; }

el("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pw = el("loginPw").value;
  if (!pw) return;
  el("loginBtn").disabled = true;
  try { localStorage.setItem("vconnect_pw", pw); } catch (_) {}
  try {
    await api("/api/state");          // validates the password
    hideLogin();
    await loadState();
  } catch (err) {
    try { localStorage.removeItem("vconnect_pw"); } catch (_) {}
    el("loginErr").textContent = "Incorrect password";
  } finally {
    el("loginBtn").disabled = false;
  }
});

// ---- theme ----
function applyTheme(t) {
  const dark = t === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "";
  const b = el("themeBtn"); if (b) b.textContent = dark ? "☀️" : "🌙";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#17131f" : "#f7f6f2");
}
(function () {
  let t = "light"; try { t = localStorage.getItem("vconnect_theme") || "light"; } catch (_) {}
  applyTheme(t);
})();
el("themeBtn").addEventListener("click", () => {
  const cur = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  const next = cur === "dark" ? "light" : "dark";
  try { localStorage.setItem("vconnect_theme", next); } catch (_) {}
  applyTheme(next);
});

// ---- boot ----
async function boot() {
  // The HF Space sleeps when idle; the first request can cold-start (~30s).
  let health = null;
  for (let attempt = 0; attempt < 5 && !health; attempt++) {
    try { health = await fetch(API + "/api/health").then((r) => r.json()); }
    catch (e) {
      if (attempt === 0) toast("Waking the server… first load can take ~30s");
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  if (!health) { toast("Cannot reach backend at " + (API || "same origin")); return; }
  let stored = "";
  try { stored = localStorage.getItem("vconnect_pw") || ""; } catch (_) {}
  if (health.auth_required && !stored) { showLogin(); return; }
  try {
    await loadState();
  } catch (e) {
    if (String(e.message).includes("unauthorized")) showLogin("Enter the access password");
    else toast("Failed to load: " + e.message);
  }
}
boot();
