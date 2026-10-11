/**
 * Greenroom "demo version" sign-ups into this Google Sheet.
 *
 * In the sheet: Extensions → Apps Script, replace the code with this file,
 * then Deploy → New deployment → type "Web app", Execute as "Me",
 * Who has access "Anyone" → Deploy, allow access, and copy the web app URL
 * (https://script.google.com/macros/s/…/exec). That URL is the dashboard's
 * NEXT_PUBLIC_SIGNUP_URL (repository variable GREENROOM_SIGNUP_URL).
 *
 * The dashboard POSTs `email` and `source`; each sign-up becomes one row:
 * time, email, source. Repeated emails are added once. The answer is JSON
 * ({ok: true} saved, {ok: false} not a valid address) and the page reads it:
 * visitors see "Thanks" only after the row is saved.
 *
 * Each new sign-up also sends you (the sheet's owner) a short email, so you
 * see them as they come in. Set NOTIFY_OWNER to false to turn that off. After
 * changing this file: Deploy → Manage deployments → Edit → Version "New
 * version" → Deploy (the web app URL stays the same).
 */
var NOTIFY_OWNER = true;

function doPost(e) {
  // the forms' hidden "website" field: people never see it, bots fill it in; answer as usual, save nothing
  if (e && e.parameter && e.parameter.website) {
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }
  var email = String((e && e.parameter && e.parameter.email) || "").trim().toLowerCase();
  var source = String((e && e.parameter && e.parameter.source) || "").slice(0, 60);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false })).setMimeType(ContentService.MimeType.JSON);
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    if (sheet.getLastRow() === 0) sheet.appendRow(["Time", "Email", "Source"]);
    var emails = sheet.getLastRow() > 1 ? sheet.getRange(2, 2, sheet.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]).toLowerCase(); }) : [];
    if (emails.indexOf(email) === -1) {
      sheet.appendRow([new Date(), email, source]);
      if (NOTIFY_OWNER) notifyOwner(email, source, sheet.getLastRow() - 1);
    }
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}

function notifyOwner(email, source, total) {
  try {
    var owner = Session.getEffectiveUser().getEmail();
    if (!owner) return;
    MailApp.sendEmail(owner, "Greenroom: new sign-up (" + total + " in all)", email + " signed up for Greenroom updates (from " + (source || "the website") + ").\n\nAll sign-ups: " + SpreadsheetApp.getActiveSpreadsheet().getUrl());
  } catch (err) {
    // the sign-up is saved either way; a mail quota or permission problem must not lose it
  }
}
