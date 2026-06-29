/**
 * Alerts.gs
 * Core deadline + blocker alert engine.
 *
 * Entry points:
 *   runAlertScan()      - called by the daily trigger and the web app "Send alerts now" button.
 *   sendAlertsNow()     - alias used by the web app handler; returns a summary string.
 *
 * Alert types (each item gets at most ONE combined email per run):
 *   upcoming  - open & due within `Days Before Due` (sent once)
 *   due       - open & due today (sent once, if Send On Due)
 *   overdue   - open & past due (daily if Overdue Daily, else once); CCs the CEO
 *   blocker   - open & Blocker = Yes (sent once until cleared & re-raised)
 *
 * Dedupe is persisted per row in the hidden `Last Alert` column as a JSON map
 * { type: 'yyyy-MM-dd' }. Dry Run mode logs + emails a single preview to the PM
 * instead of notifying real recipients.
 */

function runAlertScan() {
  var config = getConfig();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone();

  if (!config.settings.enabled) {
    Logger.log('Alerts disabled (Config: Alerts Enabled = N). Nothing sent.');
    return { scanned: 0, sent: 0, skipped: 0, dryRun: config.settings.dryRun, disabled: true };
  }

  var data = getMilestones();
  var todayStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var dry = config.settings.dryRun;

  var sent = 0, skipped = 0;
  var dryPreview = [];

  for (var i = 0; i < data.rows.length; i++) {
    var m = data.rows[i];
    var reasons = evaluateAlerts_(m, config.settings, todayStr);

    // Keep the dedupe map current even when nothing fires (clears stale flags so
    // a re-raised blocker / new overdue cycle can alert again later).
    var newLastAlert = refreshLastAlert_(m, reasons, todayStr);
    if (!dry && JSON.stringify(newLastAlert) !== JSON.stringify(m.lastAlert)) {
      writeLastAlert(data.sheet, data.headerIndex, m.rowIndex, newLastAlert);
    }

    if (reasons.length === 0) { skipped++; continue; }

    var recipients = buildRecipients_(m, reasons, config);
    var subject = buildSubject_(m, reasons);
    var html = alertEmailHtml_(m, reasons, tz);

    if (dry) {
      dryPreview.push({ m: m, reasons: reasons, recipients: recipients });
      logAlert_(ss, m, reasons, recipients, 'DRY-RUN');
      sent++;
      continue;
    }

    try {
      if (!recipients.to) { logAlert_(ss, m, reasons, recipients, 'SKIPPED: no recipient'); skipped++; continue; }
      MailApp.sendEmail({
        to: recipients.to,
        cc: recipients.cc,
        subject: subject,
        htmlBody: html,
        name: 'Project Tracker'
      });
      logAlert_(ss, m, reasons, recipients, 'SENT');
      sent++;
    } catch (err) {
      logAlert_(ss, m, reasons, recipients, 'ERROR: ' + err.message);
    }
  }

  if (dry && dryPreview.length > 0 && config.settings.pmEmail) {
    sendDryRunPreview_(config.settings.pmEmail, dryPreview, tz);
  }

  Logger.log('Alert scan: scanned=%s sent=%s skipped=%s dryRun=%s',
    data.rows.length, sent, skipped, dry);
  return { scanned: data.rows.length, sent: sent, skipped: skipped, dryRun: dry };
}

/** Web-app friendly wrapper returning a human-readable summary. */
function sendAlertsNow() {
  var s = runAlertScan();
  if (s.disabled) return 'Alerts are disabled in Config (Alerts Enabled = N).';
  return (s.dryRun ? '[DRY RUN] ' : '') +
    s.sent + ' alert(s) ' + (s.dryRun ? 'previewed' : 'sent') +
    ', ' + s.skipped + ' item(s) had nothing due. Scanned ' + s.scanned + ' milestones.';
}

/** Decide which alert reasons apply to a milestone right now (respecting dedupe). */
function evaluateAlerts_(m, settings, todayStr) {
  var reasons = [];
  if (!m.isOpen) return reasons;
  var la = m.lastAlert || {};

  if (m.isOverdue) {
    var sendOverdue = settings.overdueDaily ? (la.overdue !== todayStr) : !la.overdue;
    if (sendOverdue) {
      reasons.push({ type: 'overdue', stamp: todayStr, label: 'OVERDUE',
        detail: Math.abs(m.daysToDue) + ' day(s) past due' });
    }
  } else if (m.daysToDue === 0 && settings.sendOnDue) {
    if (la.due !== todayStr) {
      reasons.push({ type: 'due', stamp: todayStr, label: 'DUE TODAY', detail: 'Due today' });
    }
  } else if (m.daysToDue !== null && m.daysToDue > 0 && m.daysToDue <= settings.daysBeforeDue) {
    if (!la.upcoming) {  // one reminder per item, robust to a missed trigger day
      reasons.push({ type: 'upcoming', stamp: todayStr, label: 'DUE SOON',
        detail: 'Due in ' + m.daysToDue + ' day(s)' });
    }
  }

  if (m.blocker && !la.blocker) {  // fire once until cleared & re-raised
    reasons.push({ type: 'blocker', stamp: todayStr, label: 'BLOCKER',
      detail: m.blockerNote || 'Blocker raised' });
  }

  return reasons;
}

/** Build the next dedupe map: carry forward, stamp fired reasons, drop stale flags. */
function refreshLastAlert_(m, reasons, todayStr) {
  var la = {};
  var prev = m.lastAlert || {};
  for (var k in prev) { if (prev.hasOwnProperty(k)) la[k] = prev[k]; }

  reasons.forEach(function (r) { la[r.type] = r.stamp; });

  // Clear flags whose condition no longer holds, so the cycle can re-alert later.
  if (!m.isOpen)                                        { return {}; }
  if (!m.isOverdue)                                     { delete la.overdue; }
  if (!(m.daysToDue === 0))                             { delete la.due; }
  if (!(m.daysToDue !== null && m.daysToDue > 0))       { delete la.upcoming; }
  if (!m.blocker)                                       { delete la.blocker; }
  return la;
}

/** Resolve To/CC. Owner -> To; CC domain lead + PM; CC CEO if any reason is overdue. */
function buildRecipients_(m, reasons, config) {
  var ownerEmail = emailForName(m.owner, config);
  var pm = config.settings.pmEmail;
  var to = ownerEmail || pm || '';   // fall back to PM if owner is a team/vendor bucket

  var ccSet = {};
  var lead = emailForDomain(m.domain, config);
  if (lead) ccSet[lead.toLowerCase()] = lead;
  if (pm) ccSet[pm.toLowerCase()] = pm;

  var isOverdue = reasons.some(function (r) { return r.type === 'overdue'; });
  if (isOverdue && config.settings.ceoEmail) {
    ccSet[config.settings.ceoEmail.toLowerCase()] = config.settings.ceoEmail;
  }

  // Don't CC the To address.
  if (to) delete ccSet[to.toLowerCase()];

  var cc = Object.keys(ccSet).map(function (k) { return ccSet[k]; }).join(',');
  return { to: to, cc: cc };
}

function buildSubject_(m, reasons) {
  var tags = reasons.map(function (r) { return r.label; }).join(' + ');
  return '[' + tags + '] ' + (m.sno ? m.sno + ' ' : '') + m.milestone;
}

function alertEmailHtml_(m, reasons, tz) {
  var reasonItems = reasons.map(function (r) {
    return '<li><b>' + escapeHtml_(r.label) + ':</b> ' + escapeHtml_(r.detail) + '</li>';
  }).join('');

  var rows = [
    ['Milestone', (m.sno ? m.sno + '  ' : '') + m.milestone],
    ['Domain', m.domain || '—'],
    ['Owner / Lead', m.owner || '—'],
    ['Status', m.status || '—'],
    ['Target End Date', fmtDate_(m.targetEnd, tz) || '—'],
    ['Dependencies', m.depends || '—'],
    ['Remarks', m.remarks || '—']
  ];
  if (m.blocker) rows.push(['Blocker Note', m.blockerNote || '(none)']);

  var tableRows = rows.map(function (kv) {
    return '<tr><td style="padding:4px 12px 4px 0;color:#555;white-space:nowrap;vertical-align:top">' +
      escapeHtml_(kv[0]) + '</td><td style="padding:4px 0;font-weight:500">' +
      escapeHtml_(kv[1]) + '</td></tr>';
  }).join('');

  return '' +
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;max-width:620px">' +
      '<h2 style="margin:0 0 8px">Project Alert</h2>' +
      '<ul style="margin:0 0 16px;padding-left:20px">' + reasonItems + '</ul>' +
      '<table style="border-collapse:collapse;font-size:14px">' + tableRows + '</table>' +
      '<p style="margin:18px 0 4px;color:#888;font-size:12px">' +
        'Automated message from the Dual Lens Dome Camera project tracker. ' +
        'Update the status in the project Sheet/dashboard to stop further reminders.' +
      '</p>' +
    '</div>';
}

function logAlert_(ss, m, reasons, recipients, result) {
  var sh = ss.getSheetByName(SHEET_LOG);
  if (!sh) return;
  var tz = ss.getSpreadsheetTimeZone();
  sh.appendRow([
    Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss'),
    m.sno,
    m.milestone,
    reasons.map(function (r) { return r.type; }).join('+'),
    recipients.to || '',
    recipients.cc || '',
    result
  ]);
}

function sendDryRunPreview_(pmEmail, previews, tz) {
  var items = previews.map(function (p) {
    var tags = p.reasons.map(function (r) { return r.label; }).join(' + ');
    return '<li style="margin-bottom:6px">' +
      '<b>' + escapeHtml_(tags) + '</b> — ' + escapeHtml_((p.m.sno ? p.m.sno + ' ' : '') + p.m.milestone) +
      '<br><span style="color:#666;font-size:13px">To: ' + escapeHtml_(p.recipients.to || '(none)') +
      ' &nbsp; CC: ' + escapeHtml_(p.recipients.cc || '(none)') + '</span></li>';
  }).join('');

  MailApp.sendEmail({
    to: pmEmail,
    subject: '[DRY RUN] Project tracker would send ' + previews.length + ' alert(s)',
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px">' +
      '<p>Dry Run is ON. No alerts were sent to owners. The following ' + previews.length +
      ' alert(s) <b>would</b> be sent once you set <code>Dry Run = N</code> in the Config tab:</p>' +
      '<ul>' + items + '</ul></div>',
    name: 'Project Tracker (Dry Run)'
  });
}

function escapeHtml_(s) {
  if (s == null) return '';
  return s.toString()
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
