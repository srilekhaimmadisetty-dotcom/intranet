/**
 * WebApp.gs
 * Serves the interactive dashboard (doGet) and provides server functions the
 * client calls via google.script.run: getDashboardData, updateMilestone, sendAlertsNow.
 */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Dual Lens Dome Camera — Project Tracker')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** Everything the dashboard needs in one round-trip. */
function getDashboardData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone();
  var data = getMilestones();

  var summary = { total: 0, completed: 0, inProgress: 0, notStarted: 0, delayed: 0, overdue: 0, blocked: 0 };
  var domains = {}, owners = {};
  var latest = null;

  var milestones = data.rows.map(function (m) {
    summary.total++;
    if (m.statusNorm === 'completed') summary.completed++;
    else if (m.statusNorm === 'in progress') summary.inProgress++;
    else if (m.statusNorm === 'not started') summary.notStarted++;
    else if (m.statusNorm === 'delayed') summary.delayed++;
    if (m.isOverdue) summary.overdue++;
    if (m.isBlocked) summary.blocked++;
    if (m.domain) domains[m.domain] = true;
    if (m.owner) owners[m.owner] = true;
    if (m.targetEnd && (!latest || m.targetEnd.getTime() > latest.targetEnd.getTime())) latest = m;
    return serializeMilestone_(m, tz);
  });

  var today = startOfDay_(new Date(), tz);
  var countdown = null;
  if (latest && latest.targetEnd) {
    var due = startOfDay_(latest.targetEnd, tz);
    countdown = {
      days: Math.round((due.getTime() - today.getTime()) / 86400000),
      date: fmtDate_(latest.targetEnd, tz),
      label: latest.milestone
    };
  }

  return {
    summary: summary,
    countdown: countdown,
    milestones: milestones,
    domains: Object.keys(domains).sort(),
    owners: Object.keys(owners).sort(),
    statuses: ['Completed', 'In Progress', 'Not Started', 'Delayed']
  };
}

function serializeMilestone_(m, tz) {
  return {
    rowIndex: m.rowIndex,
    sno: m.sno,
    milestone: m.milestone,
    domain: m.domain,
    owner: m.owner,
    status: m.status,
    statusNorm: m.statusNorm,
    targetEnd: fmtDate_(m.targetEnd, tz),
    actualEnd: fmtDate_(m.actualEnd, tz),
    daysToDue: m.daysToDue,
    isOverdue: m.isOverdue,
    isBlocked: m.isBlocked,
    blocker: m.blocker ? 'Yes' : 'No',
    blockerNote: m.blockerNote,
    depends: m.depends,
    remarks: m.remarks
  };
}

/**
 * Writes edits back to the Brief tab. `payload` may include:
 *   { rowIndex, status, blocker ('Yes'/'No'), blockerNote, actualEnd (yyyy-MM-dd), remarks }
 * Only provided fields are written. Returns the refreshed milestone.
 */
function updateMilestone(payload) {
  if (!payload || !payload.rowIndex) throw new Error('Missing rowIndex.');

  var lock = LockService.getDocumentLock();
  lock.waitLock(15000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_BRIEF);
    var headerIndex = buildHeaderIndex_(sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0]);
    var row = payload.rowIndex;

    function setCol(headerName, value) {
      var c = headerIndex[headerName];
      if (c != null) sh.getRange(row, c + 1).setValue(value);
    }

    if (payload.status != null)      setCol(COL.STATUS, payload.status);
    if (payload.blocker != null)     setCol(COL.BLOCKER, payload.blocker);
    if (payload.blockerNote != null) setCol(COL.BLOCKER_NOTE, payload.blockerNote);
    if (payload.remarks != null)     setCol(COL.REMARKS, payload.remarks);
    if (payload.actualEnd != null && payload.actualEnd !== '') {
      var d = new Date(payload.actualEnd);
      if (!isNaN(d.getTime())) setCol(COL.ACTUAL_END, d);
    }

    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  // Return the refreshed row so the UI can update in place.
  var tz = ss2tz_();
  var fresh = getMilestones().rows.filter(function (m) { return m.rowIndex === payload.rowIndex; })[0];
  return fresh ? serializeMilestone_(fresh, tz) : null;
}

function ss2tz_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
}
