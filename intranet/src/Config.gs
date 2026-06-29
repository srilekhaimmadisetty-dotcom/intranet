/**
 * Config.gs
 * Shared constants + reader for the `Config` tab.
 *
 * Apps Script note: all .gs files share one global scope, so the constants and
 * functions defined here are visible to every other module.
 */

// ---- Sheet / tab names ------------------------------------------------------
var SHEET_BRIEF  = 'Brief';        // the operational milestone tracker
var SHEET_CONFIG = 'Config';       // settings + people + domain leads (we create it)
var SHEET_LOG    = 'Alert Log';    // append-only audit of every alert (we create it)

// ---- Brief column headers (we look columns up by header, not fixed index) ---
var COL = {
  SNO:        'S.No',
  MILESTONE:  'Milestone / Domain Phase',
  OWNER:      'Owner / Lead',
  START:      'Start Date',
  DURATION:   'Duration (Days)',
  TARGET_END: 'Target End Date',
  ACTUAL_END: 'Actual End Date',
  DEPENDS:    'Dependencies',
  STATUS:     'Status (R/A/G)',
  REMARKS:    'Remarks',
  // columns we add during setup():
  BLOCKER:      'Blocker',
  BLOCKER_NOTE: 'Blocker Note',
  LAST_ALERT:   'Last Alert'   // hidden; JSON of {type: 'yyyy-MM-dd'} for dedupe
};

// Statuses that mean "this item still needs work" (i.e. eligible for deadline alerts)
var OPEN_STATUSES = ['in progress', 'not started', 'delayed'];
var DONE_STATUSES = ['completed', 'done', 'closed'];

// Section markers used inside the Config tab
var CFG_SECTION = { SETTINGS: 'SETTINGS', PEOPLE: 'PEOPLE', DOMAINS: 'DOMAIN LEADS' };

/**
 * Reads the Config tab into a structured object:
 * {
 *   settings: { pmEmail, ceoEmail, daysBeforeDue, sendOnDue, overdueDaily,
 *               weeklyDigest, weeklyDigestDay, dryRun, enabled },
 *   people:   { 'praddumna': 'a@x.com', ... },   // keyed by lowercased name
 *   domains:  { 'hardware': 'lead@x.com', ... }  // keyed by lowercased domain
 * }
 * Throws a clear error if the Config tab is missing (run setup() first).
 */
function getConfig() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_CONFIG);
  if (!sh) {
    throw new Error('No "' + SHEET_CONFIG + '" tab found. Run setup() first.');
  }
  var values = sh.getDataRange().getValues();

  var settingsRaw = readKeyValueSection_(values, CFG_SECTION.SETTINGS);
  var people  = readTwoColTable_(values, CFG_SECTION.PEOPLE, 0, 1);   // Name -> Email
  var domains = readTwoColTable_(values, CFG_SECTION.DOMAINS, 0, 1);  // Domain -> Lead Email

  var settings = {
    pmEmail:         (settingsRaw['PM/Admin Email'] || '').toString().trim(),
    ceoEmail:        (settingsRaw['CEO Email'] || '').toString().trim(),
    daysBeforeDue:   parseInt(settingsRaw['Days Before Due'], 10) || 3,
    sendOnDue:       isYes_(settingsRaw['Send On Due (Y/N)']),
    overdueDaily:    isYes_(settingsRaw['Overdue Daily (Y/N)']),
    weeklyDigest:    isYes_(settingsRaw['Weekly Digest (Y/N)']),
    weeklyDigestDay: (settingsRaw['Weekly Digest Day'] || 'Monday').toString().trim(),
    dryRun:          isYes_(settingsRaw['Dry Run (Y/N)']),
    enabled:         isYes_(settingsRaw['Alerts Enabled (Y/N)'])
  };

  return { settings: settings, people: people, domains: domains };
}

/** Resolve an owner *name* (as written in Brief) to an email via the People table. */
function emailForName(name, config) {
  if (!name) return '';
  var key = name.toString().trim().toLowerCase();
  return config.people[key] || '';
}

/** Resolve a domain name to its lead email via the Domain Leads table. */
function emailForDomain(domain, config) {
  if (!domain) return '';
  var key = domain.toString().trim().toLowerCase();
  return config.domains[key] || '';
}

// ---- internal parsing helpers ----------------------------------------------

/** "Y", "yes", "true", "1" (case-insensitive) -> true. */
function isYes_(v) {
  if (v === true) return true;
  if (v === false || v == null) return false;
  var s = v.toString().trim().toLowerCase();
  return s === 'y' || s === 'yes' || s === 'true' || s === '1';
}

/** Reads rows under a section marker as Key/Value pairs (cols A/B) until blank/next section. */
function readKeyValueSection_(values, marker) {
  var out = {};
  var start = findSectionRow_(values, marker);
  if (start < 0) return out;
  // row after marker is the header ("Key"/"Value"); data starts 2 rows down
  for (var r = start + 2; r < values.length; r++) {
    var key = values[r][0];
    if (key === '' || key == null) break;            // blank row ends the section
    if (isSectionMarker_(key)) break;                // next section begins
    out[key.toString().trim()] = values[r][1];
  }
  return out;
}

/** Reads a 2-column lookup table under a marker into { lower(colA): colB }. */
function readTwoColTable_(values, marker, keyCol, valCol) {
  var out = {};
  var start = findSectionRow_(values, marker);
  if (start < 0) return out;
  for (var r = start + 2; r < values.length; r++) {   // +2 skips marker + header row
    var k = values[r][keyCol];
    if (k === '' || k == null) break;
    if (isSectionMarker_(k)) break;
    var v = values[r][valCol];
    out[k.toString().trim().toLowerCase()] = (v == null ? '' : v.toString().trim());
  }
  return out;
}

function findSectionRow_(values, marker) {
  for (var r = 0; r < values.length; r++) {
    var c = values[r][0];
    if (c && c.toString().trim().toUpperCase() === marker.toUpperCase()) return r;
  }
  return -1;
}

function isSectionMarker_(v) {
  if (!v) return false;
  var s = v.toString().trim().toUpperCase();
  return s === CFG_SECTION.SETTINGS || s === CFG_SECTION.PEOPLE || s === CFG_SECTION.DOMAINS;
}
