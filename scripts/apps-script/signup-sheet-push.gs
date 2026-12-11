/**
 * LEAD Program Signup 2026 -> LEAD CRM (seat counts).
 *
 * What it does: once an hour it reads each class tab of THIS sheet and posts a
 * snapshot of the rows to the CRM: name, company, email, WhatsApp number, HRDC
 * or not, the PAID tick, and the row's colour (green = confirmed, orange =
 * waiting payment, grey = not joining, blue = free, white = nothing yet).
 *
 * What it never does: it never writes to, colours, sorts or deletes anything in
 * the sheet. It never sends the Remarks column, the ID-number column or any
 * other column not listed above. The CRM key lives in Script properties, never
 * in a cell.
 *
 * Setup (once, by someone who can edit the sheet): see
 * docs/signup-sheet-script-setup.md or the note Shawn forwarded.
 *   1. Extensions > Apps Script. Paste this file in. Save.
 *   2. Project Settings > Script properties > add:
 *        SIGNUP_SYNC_KEY  the key Shawn gives you (never type it into a cell)
 *        CRM_URL          https://crm.thelead.io/api/sync/signups
 *   3. Run install() once, accept the permission prompt (it asks to see the
 *      spreadsheet and to connect to an external service: that is the CRM).
 *   4. Menu "LEAD CRM" > "Show colours used" and tell Shawn what it shows.
 *   5. Menu "LEAD CRM" > "Check only (no changes)". Send the result to Shawn.
 */

var CFG = {
  // Tabs that are not classes.
  SKIP_TABS: ['Key', 'Dashboard', 'LEADERS Club'],
  TZ: 'Asia/Kuala_Lumpur',
  // The CRM only answers dry runs for now (it reports differences, writes
  // nothing). Flip to true only when Shawn says the CRM can apply.
  APPLY_ENABLED: false,
  // Header names, matched case-insensitively, by the start of the header.
  H: { name: 'name', company: 'company', email: 'email', phone: 'wa', status: 'status', paid: 'paid' }
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('LEAD CRM')
    .addItem('Check only (no changes)', 'checkOnly')
    .addItem('Send to CRM now', 'syncNow')
    .addItem('Show colours used', 'showColours')
    .addToUi();
}

function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  // The hourly trigger is added once the CRM can apply (APPLY_ENABLED).
  if (CFG.APPLY_ENABLED) ScriptApp.newTrigger('syncNow').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('onOpen').forSpreadsheet(SpreadsheetApp.getActive()).onOpen().create();
}

function checkOnly() { run_(true); }
function syncNow() { run_(false); }

function prop_(k) {
  var v = PropertiesService.getScriptProperties().getProperty(k);
  if (!v) throw new Error('Add ' + k + ' under Project Settings > Script properties.');
  return v;
}

function classTabs_() {
  return SpreadsheetApp.getActive().getSheets().filter(function (s) {
    return CFG.SKIP_TABS.indexOf(s.getName()) < 0 && !s.isSheetHidden();
  });
}

function colIndex_(header, wanted) {
  for (var i = 0; i < header.length; i++) {
    if (String(header[i]).trim().toLowerCase().indexOf(wanted) === 0) return i;
  }
  return -1;
}

// "#rrggbb" -> one of green, orange, grey, blue, none, other.
// A guess from the colour's hue; "Show colours used" lets a person check it.
function classify_(hex) {
  if (!hex || hex.toLowerCase() === '#ffffff') return 'none';
  var r = parseInt(hex.substr(1, 2), 16) / 255;
  var g = parseInt(hex.substr(3, 2), 16) / 255;
  var b = parseInt(hex.substr(5, 2), 16) / 255;
  var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.06) return 'grey';
  var h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h >= 75 && h < 165) return 'green';
  if (h >= 15 && h < 50) return 'orange';
  if (h >= 180 && h < 260) return 'blue';
  return 'other';
}

function readTab_(sheet) {
  var last = sheet.getLastRow();
  var cols = sheet.getLastColumn();
  if (last < 2 || cols < 1) return null;
  var values = sheet.getRange(1, 1, last, cols).getValues();
  var header = values[0];
  var ix = {};
  for (var k in CFG.H) ix[k] = colIndex_(header, CFG.H[k]);
  if (ix.name < 0 || (ix.email < 0 && ix.phone < 0)) return { problem: 'no Name and Email/WA header' };
  var bgs = sheet.getRange(1, 1, last, 1).getBackgrounds();
  var rows = [];
  for (var r = 1; r < last; r++) {
    var v = values[r];
    var name = String(v[ix.name] || '').trim();
    var email = ix.email >= 0 ? String(v[ix.email] || '').trim() : '';
    var phone = ix.phone >= 0 ? String(v[ix.phone] || '').trim() : '';
    if (!name && !email && !phone) continue;
    var status = ix.status >= 0 ? String(v[ix.status] || '').trim() : '';
    rows.push({
      name: name,
      company: ix.company >= 0 ? String(v[ix.company] || '').trim() : '',
      email: email,
      phone: phone,
      hrdc: /hrdc/i.test(status),
      paid: ix.paid >= 0 ? v[ix.paid] === true : false,
      color: classify_(bgs[r][0]),
      colorHex: bgs[r][0]
    });
  }
  return { rows: rows };
}

function run_(dryRun) {
  var ui = SpreadsheetApp.getUi();
  var tabs = [];
  var problems = [];
  classTabs_().forEach(function (s) {
    var t = readTab_(s);
    if (!t) return;
    if (t.problem) { problems.push(s.getName() + ': ' + t.problem); return; }
    tabs.push({ gid: s.getSheetId(), name: s.getName(), rows: t.rows });
  });
  var out = [];
  // One request per tab: the CRM needs a tab's full list to know a row is gone.
  tabs.forEach(function (tab) {
    var res = UrlFetchApp.fetch(prop_('CRM_URL'), {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-api-key': prop_('SIGNUP_SYNC_KEY') },
      payload: JSON.stringify({ dryRun: dryRun || !CFG.APPLY_ENABLED, tab: tab }),
      muteHttpExceptions: true
    });
    out.push(tab.name + ': HTTP ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
  });
  var text = out.concat(problems).join('\n') || 'No class tabs found.';
  Logger.log(text);
  try { ui.alert(dryRun ? 'Check only (nothing changed)' : 'Sent to CRM', text, ui.ButtonSet.OK); } catch (e) { /* hourly run: no screen */ }
}

function showColours() {
  var seen = {};
  classTabs_().forEach(function (s) {
    var last = s.getLastRow();
    if (last < 2) return;
    s.getRange(2, 1, last - 1, 1).getBackgrounds().forEach(function (row) {
      var hex = row[0];
      var key = hex + ' -> ' + classify_(hex);
      seen[key] = (seen[key] || 0) + 1;
    });
  });
  var lines = Object.keys(seen).map(function (k) { return k + ': ' + seen[k] + ' rows'; });
  SpreadsheetApp.getUi().alert('Row colours used (colour -> meaning guessed by the script)', lines.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
}
