// Lumika Moneybird relay for Google Apps Script.
//
// A very small program that runs in YOUR OWN Google account and passes a few read-only Moneybird calls on for
// Lumika, because Moneybird does not answer calls made straight from a web page.
//
// - Reads only: every call is a GET to moneybird.com, and only for the lists listed below. Nothing can be
//   created, changed, paid or deleted with it.
// - Stores nothing and logs nothing: no database, no sheet, no Logger calls. The Moneybird token arrives in the body
//   of each request, is used for that one call and is forgotten.
// - Use your own copy in your own account. Do not use a script that somebody else made for you.
//
// Setup: see worker/README.md ("Moneybird zonder Cloudflare: Google Apps Script").

var MONEYBIRD_HOST = 'https://moneybird.com';

// The only Moneybird calls that are forwarded. Keep in step with worker/src/index.js.
var MONEYBIRD_PATH = /^\/api\/v2\/(?:administrations|\d{1,20}\/(?:contacts|sales_invoices|documents\/purchase_invoices|documents\/receipts|financial_accounts|financial_mutations|tax_rates))\.json$/;
var MONEYBIRD_QUERY = {
  page: /^\d{1,6}$/,
  per_page: /^\d{1,3}$/,
  filter: /^period:\d{8}\.\.\d{8}$/
};
var TOKEN_FORMAT = /^[\x21-\x7e]{10,200}$/;
var MAX_BODY_CHARS = 4000;

/** The answer Lumika reads: the status Moneybird gave (or ours), its Retry-After header and the text of the answer. */
function relayAnswer_(status, retryAfter, body) {
  return ContentService
    .createTextOutput(JSON.stringify({ status: status, retryAfter: retryAfter || '', body: body }))
    .setMimeType(ContentService.MimeType.JSON);
}

function relayRefusal_(status, message) {
  return relayAnswer_(status, '', JSON.stringify({ Error: [{ error_description: message, source: 'lumika-script' }] }));
}

/** Opening the address in a browser shows that the script is running. */
function doGet() {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, service: 'lumika-moneybird-relay', version: 1 }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var text = e && e.postData && typeof e.postData.contents === 'string' ? e.postData.contents : '';
  if (text === '' || text.length > MAX_BODY_CHARS) return relayRefusal_(400, 'De aanvraag is niet in orde.');
  var request;
  try {
    request = JSON.parse(text);
  } catch (error) {
    return relayRefusal_(400, 'De aanvraag is niet in orde.');
  }
  if (!request || typeof request !== 'object') return relayRefusal_(400, 'De aanvraag is niet in orde.');

  var path = request.path;
  if (typeof path !== 'string' || !MONEYBIRD_PATH.test(path)) return relayRefusal_(403, 'Deze Moneybird-aanroep wordt niet doorgegeven.');
  if (typeof request.token !== 'string' || !TOKEN_FORMAT.test(request.token)) return relayRefusal_(401, 'Het Moneybird-token ontbreekt.');

  var query = request.query === undefined || request.query === null ? {} : request.query;
  if (typeof query !== 'object' || Array.isArray(query)) return relayRefusal_(400, 'Deze zoekopdracht wordt niet doorgegeven.');
  var parts = [];
  var keys = Object.keys(query);
  for (var i = 0; i < keys.length; i += 1) {
    var key = keys[i];
    var value = query[key];
    if (!Object.prototype.hasOwnProperty.call(MONEYBIRD_QUERY, key) || typeof value !== 'string' || !MONEYBIRD_QUERY[key].test(value)) {
      return relayRefusal_(400, 'Deze zoekopdracht wordt niet doorgegeven.');
    }
    parts.push(key + '=' + encodeURIComponent(value));
  }

  var response;
  try {
    response = UrlFetchApp.fetch(MONEYBIRD_HOST + path + (parts.length ? '?' + parts.join('&') : ''), {
      method: 'get',
      headers: { Authorization: 'Bearer ' + request.token, Accept: 'application/json', 'Cache-Control': 'no-cache' },
      muteHttpExceptions: true,
      followRedirects: false
    });
  } catch (error) {
    // Google limits how many calls a script may make per day. Lumika waits and tries again on 429.
    if (/too many times|quota|limit/i.test(String(error && error.message))) return relayRefusal_(429, 'Google laat dit script nu even niet meer aanroepen.');
    return relayRefusal_(502, 'Moneybird is niet bereikbaar.');
  }
  var headers = response.getHeaders();
  var retryAfter = String(headers['Retry-After'] || headers['retry-after'] || '');
  return relayAnswer_(response.getResponseCode(), retryAfter, response.getContentText());
}
