/**
 * Digest.gs
 * Weekly rollup email: upcoming (next 7 days), overdue, and blocked items.
 * Sent to the PM, all domain leads, and the CEO. Driven by a weekly trigger.
 */

function sendWeeklyDigest() {
  var config = getConfig();
  if (!config.settings.enabled || !config.settings.weeklyDigest) {
    Logger.log('Weekly digest disabled. Nothing sent.');
    return { sent: false };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone();
  var data = getMilestones();

  var overdue = [], dueSoon = [], blocked = [];
  data.rows.forEach(function (m) {
    if (!m.isOpen) return;
    if (m.isOverdue) overdue.push(m);
    else if (m.daysToDue !== null && m.daysToDue >= 0 && m.daysToDue <= 7) dueSoon.push(m);
    if (m.isBlocked) blocked.push(m);
  });

  // sort overdue most-overdue first; dueSoon soonest first
  overdue.sort(function (a, b) { return a.daysToDue - b.daysToDue; });
  dueSoon.sort(function (a, b) { return a.daysToDue - b.daysToDue; });

  var recipients = digestRecipients_(config);
  if (!recipients) { Logger.log('Weekly digest: no recipients configured.'); return { sent: false }; }

  if (config.settings.dryRun) {
    recipients = config.settings.pmEmail || recipients;
  }

  var html = digestHtml_(overdue, dueSoon, blocked, tz, config.settings.dryRun);
  MailApp.sendEmail({
    to: recipients,
    subject: (config.settings.dryRun ? '[DRY RUN] ' : '') +
      'Weekly Project Digest — ' + overdue.length + ' overdue, ' +
      dueSoon.length + ' due this week, ' + blocked.length + ' blocked',
    htmlBody: html,
    name: 'Project Tracker'
  });

  Logger.log('Weekly digest sent to %s', recipients);
  return { sent: true, overdue: overdue.length, dueSoon: dueSoon.length, blocked: blocked.length };
}

function digestRecipients_(config) {
  var set = {};
  if (config.settings.pmEmail) set[config.settings.pmEmail.toLowerCase()] = config.settings.pmEmail;
  if (config.settings.ceoEmail) set[config.settings.ceoEmail.toLowerCase()] = config.settings.ceoEmail;
  for (var d in config.domains) {
    if (config.domains.hasOwnProperty(d) && config.domains[d]) {
      set[config.domains[d].toLowerCase()] = config.domains[d];
    }
  }
  var list = Object.keys(set).map(function (k) { return set[k]; });
  return list.length ? list.join(',') : '';
}

function digestHtml_(overdue, dueSoon, blocked, tz, dry) {
  function section(title, items, color, render) {
    if (!items.length) {
      return '<h3 style="margin:18px 0 6px;color:' + color + '">' + title +
        ' <span style="color:#999;font-weight:normal">(none)</span></h3>';
    }
    return '<h3 style="margin:18px 0 6px;color:' + color + '">' + title + ' (' + items.length + ')</h3>' +
      '<ul style="margin:0;padding-left:20px">' + items.map(render).join('') + '</ul>';
  }

  var overdueHtml = section('Overdue', overdue, '#c0392b', function (m) {
    return '<li>' + escapeHtml_((m.sno ? m.sno + ' ' : '') + m.milestone) +
      ' — <b>' + Math.abs(m.daysToDue) + 'd late</b>, owner ' + escapeHtml_(m.owner || '—') +
      ', due ' + fmtDate_(m.targetEnd, tz) + '</li>';
  });
  var dueSoonHtml = section('Due this week', dueSoon, '#b9770e', function (m) {
    return '<li>' + escapeHtml_((m.sno ? m.sno + ' ' : '') + m.milestone) +
      ' — in ' + m.daysToDue + 'd, owner ' + escapeHtml_(m.owner || '—') +
      ', due ' + fmtDate_(m.targetEnd, tz) + '</li>';
  });
  var blockedHtml = section('Blocked', blocked, '#8e44ad', function (m) {
    return '<li>' + escapeHtml_((m.sno ? m.sno + ' ' : '') + m.milestone) +
      ' — owner ' + escapeHtml_(m.owner || '—') +
      (m.blockerNote ? ' — ' + escapeHtml_(m.blockerNote) : (m.statusNorm === 'delayed' ? ' (Delayed)' : '')) +
      '</li>';
  });

  return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;max-width:680px">' +
    '<h2 style="margin:0 0 4px">Weekly Project Digest</h2>' +
    (dry ? '<p style="color:#c0392b"><b>DRY RUN</b> — sent only to the PM for preview.</p>' : '') +
    overdueHtml + dueSoonHtml + blockedHtml +
    '<p style="margin:18px 0 4px;color:#888;font-size:12px">Automated weekly summary from the project tracker.</p>' +
    '</div>';
}
