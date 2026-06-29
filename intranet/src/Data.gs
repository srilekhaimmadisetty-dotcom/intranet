/**
 * Data.gs
 * Reads the `Brief` tab into clean milestone objects with derived fields.
 */

/**
 * Returns { sheet, headerIndex, rows } where rows is an array of milestone objects.
 * Each object carries both raw sheet values and derived fields used by alerts + the web app.
 */
function getMilestones() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_BRIEF);
  if (!sh) throw new Error('No "' + SHEET_BRIEF + '" tab found.');

  var values = sh.getDataRange().getValues();
  if (values.length < 2) return { sheet: sh, headerIndex: {}, rows: [] };

  var headerIndex = buildHeaderIndex_(values[0]);
  var tz = ss.getSpreadsheetTimeZone();
  var today = startOfDay_(new Date(), tz);

  var rows = [];
  var currentDomain = '';

  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var sno = cleanStr_(get_(row, headerIndex, COL.SNO));
    var milestone = cleanStr_(get_(row, headerIndex, COL.MILESTONE));

    // Skip fully empty rows and the stray "Total" summary row.
    if (!sno && !milestone) continue;
    if (milestone.toLowerCase() === 'total') continue;

    // Track the current domain: a top-level "x.0" S.No defines a new domain section.
    if (/^\d+\.0$/.test(sno) && milestone) currentDomain = milestone;

    var statusRaw  = cleanStr_(get_(row, headerIndex, COL.STATUS));
    var statusNorm = statusRaw.toLowerCase().trim();
    var targetEnd  = toDate_(get_(row, headerIndex, COL.TARGET_END));
    var isDone     = DONE_STATUSES.indexOf(statusNorm) >= 0;

    var blockerVal = cleanStr_(get_(row, headerIndex, COL.BLOCKER));
    var isBlocked  = isYes_(blockerVal) || statusNorm === 'delayed';

    var daysToDue = null, isOverdue = false;
    if (targetEnd && !isDone) {
      var due = startOfDay_(targetEnd, tz);
      daysToDue = Math.round((due.getTime() - today.getTime()) / 86400000);
      isOverdue = daysToDue < 0;
    }

    rows.push({
      rowIndex:   r + 1,                       // 1-based sheet row
      sno:        sno,
      milestone:  milestone,
      owner:      cleanStr_(get_(row, headerIndex, COL.OWNER)),
      start:      toDate_(get_(row, headerIndex, COL.START)),
      duration:   get_(row, headerIndex, COL.DURATION),
      targetEnd:  targetEnd,
      actualEnd:  toDate_(get_(row, headerIndex, COL.ACTUAL_END)),
      depends:    cleanStr_(get_(row, headerIndex, COL.DEPENDS)),
      status:     statusRaw,
      statusNorm: statusNorm,
      remarks:    cleanStr_(get_(row, headerIndex, COL.REMARKS)),
      blocker:    isYes_(blockerVal),
      blockerNote:cleanStr_(get_(row, headerIndex, COL.BLOCKER_NOTE)),
      lastAlert:  parseLastAlert_(get_(row, headerIndex, COL.LAST_ALERT)),
      domain:     currentDomain,
      // derived
      isDone:     isDone,
      isOpen:     !isDone,
      isBlocked:  isBlocked,
      daysToDue:  daysToDue,
      isOverdue:  isOverdue
    });
  }

  return { sheet: sh, headerIndex: headerIndex, rows: rows };
}

/** Map header name -> 0-based column index, tolerant of surrounding whitespace. */
function buildHeaderIndex_(headerRow) {
  var idx = {};
  for (var c = 0; c < headerRow.length; c++) {
    var h = headerRow[c];
    if (h != null && h.toString().trim() !== '') idx[h.toString().trim()] = c;
  }
  return idx;
}

function get_(row, headerIndex, headerName) {
  var c = headerIndex[headerName];
  return (c == null) ? '' : row[c];
}

/** Persist a milestone's lastAlert map back to the Brief sheet (for dedupe). */
function writeLastAlert(sheet, headerIndex, rowIndex, lastAlertObj) {
  var c = headerIndex[COL.LAST_ALERT];
  if (c == null) return;
  sheet.getRange(rowIndex, c + 1).setValue(JSON.stringify(lastAlertObj || {}));
}

// ---- value helpers ----------------------------------------------------------

/** Strip zero-width spaces and trim. The source S.No values contain U+200B. */
function cleanStr_(v) {
  if (v == null) return '';
  return v.toString().replace(/​/g, '').trim();
}

function toDate_(v) {
  if (v instanceof Date && !isNaN(v.getTime())) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    var d = new Date(v);
    if (!isNaN(d.getTime())) return d;
  }
  return null;
}

function startOfDay_(d, tz) {
  // Normalize to midnight in the spreadsheet timezone for stable day math.
  var ymd = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
  var parts = ymd.split('-');
  return new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
}

function fmtDate_(d, tz) {
  if (!d) return '';
  return Utilities.formatDate(d, tz, 'dd-MMM-yyyy');
}

function parseLastAlert_(v) {
  if (!v) return {};
  try { return JSON.parse(v.toString()); } catch (e) { return {}; }
}
