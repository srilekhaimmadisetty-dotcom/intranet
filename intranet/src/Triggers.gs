/**
 * Triggers.gs
 * One-time setup() that provisions the Sheet (tabs, columns, triggers),
 * plus the spreadsheet custom menu.
 *
 * Run setup() ONCE from the Apps Script editor (or the "Project Tracker" menu).
 * It is idempotent: re-running will not overwrite an existing Config tab or
 * duplicate columns; it only adds what is missing and refreshes the triggers.
 */

function setup() {
  ensureBriefColumns_();
  ensureLogTab_();
  ensureConfigTab_();
  installTriggers_();
  SpreadsheetApp.getActive().toast('Setup complete. Fill in emails in the Config tab.', 'Project Tracker', 8);
}

/** Adds Blocker, Blocker Note and the hidden Last Alert columns to Brief if absent. */
function ensureBriefColumns_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_BRIEF);
  if (!sh) throw new Error('No "' + SHEET_BRIEF + '" tab found.');

  var lastCol = sh.getLastColumn();
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return h == null ? '' : h.toString().trim();
  });

  [COL.BLOCKER, COL.BLOCKER_NOTE, COL.LAST_ALERT].forEach(function (name) {
    if (headers.indexOf(name) === -1) {
      lastCol += 1;
      sh.getRange(1, lastCol).setValue(name).setFontWeight('bold');
      headers.push(name);
    }
  });

  // Yes/No dropdown on the Blocker column for the data rows.
  var blockerCol = headers.indexOf(COL.BLOCKER) + 1;
  var rowCount = Math.max(sh.getLastRow() - 1, 1);
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInList(['Yes', 'No'], true).setAllowInvalid(true).build();
  sh.getRange(2, blockerCol, rowCount, 1).setDataValidation(rule);

  // Hide the dedupe bookkeeping column.
  sh.hideColumns(headers.indexOf(COL.LAST_ALERT) + 1);
}

function ensureLogTab_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_LOG);
  if (!sh) {
    sh = ss.insertSheet(SHEET_LOG);
    sh.appendRow(['Timestamp', 'S.No', 'Milestone', 'Alert Type', 'To', 'CC', 'Result']);
    sh.getRange(1, 1, 1, 7).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
}

/** Creates the Config tab pre-populated with owners + domains found in Brief. Never overwrites. */
function ensureConfigTab_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName(SHEET_CONFIG)) return;  // preserve any existing config

  var sh = ss.insertSheet(SHEET_CONFIG);

  // Discover owners + domains from the current data so the user just fills emails.
  var data = getMilestones();
  var ownerSet = {}, domainSet = {};
  data.rows.forEach(function (m) {
    if (m.owner) ownerSet[m.owner] = true;
    if (m.domain) domainSet[m.domain] = true;
  });
  var owners = Object.keys(ownerSet).sort();
  var domains = Object.keys(domainSet).sort();

  var rows = [];
  rows.push(['SETTINGS', '', '']);
  rows.push(['Key', 'Value', '']);
  rows.push(['PM/Admin Email', '', '']);
  rows.push(['CEO Email', '', '']);
  rows.push(['Days Before Due', 3, '']);
  rows.push(['Send On Due (Y/N)', 'Y', '']);
  rows.push(['Overdue Daily (Y/N)', 'Y', '']);
  rows.push(['Weekly Digest (Y/N)', 'Y', '']);
  rows.push(['Weekly Digest Day', 'Monday', '']);
  rows.push(['Dry Run (Y/N)', 'Y', '']);
  rows.push(['Alerts Enabled (Y/N)', 'Y', '']);
  rows.push(['', '', '']);
  rows.push(['PEOPLE', '', '']);
  rows.push(['Name', 'Email', 'Role']);
  owners.forEach(function (o) { rows.push([o, '', '']); });
  rows.push(['', '', '']);
  rows.push(['DOMAIN LEADS', '', '']);
  rows.push(['Domain', 'Lead Email', '']);
  domains.forEach(function (d) { rows.push([d, '', '']); });

  sh.getRange(1, 1, rows.length, 3).setValues(rows);

  // Light styling: bold section markers + header rows.
  for (var i = 0; i < rows.length; i++) {
    var first = rows[i][0];
    if (first === 'SETTINGS' || first === 'PEOPLE' || first === 'DOMAIN LEADS') {
      sh.getRange(i + 1, 1, 1, 3).setFontWeight('bold').setBackground('#e8eef7');
    } else if (first === 'Key' || first === 'Name' || first === 'Domain') {
      sh.getRange(i + 1, 1, 1, 3).setFontWeight('bold');
    }
  }
  sh.setColumnWidth(1, 200);
  sh.setColumnWidth(2, 260);
  sh.setColumnWidth(3, 160);
}

/** Removes our existing time triggers and installs a daily scan + weekly digest. */
function installTriggers_() {
  var handlers = ['runAlertScan', 'sendWeeklyDigest'];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (handlers.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });

  // Daily deadline/blocker scan at ~08:00 in the script timezone.
  ScriptApp.newTrigger('runAlertScan').timeBased().everyDays(1).atHour(8).create();

  // Weekly digest on the configured weekday at ~08:00.
  var day = weekDayFromConfig_();
  ScriptApp.newTrigger('sendWeeklyDigest').timeBased().onWeekDay(day).atHour(8).create();
}

function weekDayFromConfig_() {
  var map = {
    sunday: ScriptApp.WeekDay.SUNDAY, monday: ScriptApp.WeekDay.MONDAY,
    tuesday: ScriptApp.WeekDay.TUESDAY, wednesday: ScriptApp.WeekDay.WEDNESDAY,
    thursday: ScriptApp.WeekDay.THURSDAY, friday: ScriptApp.WeekDay.FRIDAY,
    saturday: ScriptApp.WeekDay.SATURDAY
  };
  try {
    var cfg = getConfig();
    var key = (cfg.settings.weeklyDigestDay || 'monday').toString().trim().toLowerCase();
    return map[key] || ScriptApp.WeekDay.MONDAY;
  } catch (e) {
    return ScriptApp.WeekDay.MONDAY;
  }
}

/** Spreadsheet custom menu (appears on open). */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Project Tracker')
    .addItem('Run setup', 'setup')
    .addSeparator()
    .addItem('Run alerts now', 'menuRunAlerts_')
    .addItem('Send weekly digest now', 'menuRunDigest_')
    .addItem('Show dashboard URL', 'menuShowUrl_')
    .addToUi();
}

function menuRunAlerts_() {
  SpreadsheetApp.getUi().alert(sendAlertsNow());
}

function menuRunDigest_() {
  var r = sendWeeklyDigest();
  SpreadsheetApp.getUi().alert(r.sent ? 'Weekly digest sent.' : 'Digest not sent (disabled or no recipients).');
}

function menuShowUrl_() {
  var url = ScriptApp.getService().getUrl();
  SpreadsheetApp.getUi().alert(url
    ? 'Dashboard URL:\n\n' + url
    : 'Not deployed yet. Use Deploy > New deployment > Web app, then check here again.');
}
