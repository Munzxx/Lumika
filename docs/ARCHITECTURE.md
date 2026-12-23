# Architecture

Lumika is a client-side app: vanilla JavaScript (ES modules) bundled by esbuild into a single HTML file. No framework, no server. Code and comments are English, user-facing text is Dutch.

## Layers

```
src/js
  constants.js        shared constants (limits, VAT rates, storage keys, version)
  core/               pure helpers without app knowledge: money, dates, escape, ids, clock, format
  domain/             bookkeeping rules, pure functions of the data: vat, ledger, reports, recurring, numbering, csv, export
  store/              data shape, validation, migration, persistence, backup
  modules/            sector modules (uren, webshop, verhuur, transport) and their registry
  ui/                 state, rendering, views, forms, events, actions
  demo/               example data for "Bekijk met voorbeeldgegevens"
  main.js             imports the modules, then boots the UI
```

Dependencies point downwards only: `ui` may use everything, `modules` use `core`, `domain` and `ui/components`, `domain` and `store` use `core`. `core` imports nothing from the app (except `constants.js`). `modules/registry.js` is a leaf so the store and every module can use it without import cycles. `modules/index.js` registers the modules and must be imported before the store is used (`main.js` and the unit-test helpers do this).

## Money and quantities

- All money is an **integer number of cents**. Never store or add euros as floats.
- Sales store the **net** amount, expenses the **gross** amount.
- Btw is rounded **per document**, half away from zero (`core/money.js`, `domain/vat.js`). Totals are sums of rounded documents, so the figures on screen always add up.
- Under the KOR every rate is treated as 0.
- Hours and kilometres are integers in **hundredths** (`hours100`, `km100`). Dates are ISO strings (`2026-11-08`).
- User input is parsed by `parseMoney`: comma is the decimal separator, a dot followed by exactly three digits is a thousands separator, a dot followed by one or two digits is a decimal point.

## Data and storage

`store/schema.js` defines schema version 8 and is the only place that knows its shape:

```
{ schemaVersion, setup, demo,
  company: { name, kvk, btw, street, city, email, iban, invoiceNote, kor, payDays, autoNumber, reservePct, lastBackup, modules: { <id>: bool } },
  contacts[],                  // { id, name, type, kvk, btw, email, address, city, note }
  entries[]                    // 'inc' sales (an invoice is a sale with an `invoice`, see Invoices), 'exp' expenses, 'prv' private deposits/withdrawals (never in revenue, costs, profit or vat)
  recurring[],
  receipts[],                  // facts about a receipt (date, amount, party, entryId); the photo itself is in IndexedDB under the receipt id
  vatPayments[],               // { id, date, amount (cents; positive = paid to the tax office, negative = refund), note, lineId? (bank line it was made from) }
  opening: { date, bank, fixedAssets, otherReceivables, vat (signed, + = to pay), debts },  // opening balance for the balance sheet; empty date = none
  deleted[],                   // { id, at } of records that were deleted, kept for a year so two devices can later be merged
  bankLines[], importRules[],  // bank lines (date, amount, name, text, status open|linked|other|private, note, entryIds; never an IBAN) and recognition rules
  moduleData: { <moduleId>: <slice owned by the module> } }
```

- `parseData(raw)` migrates (v1, v2 ... v6 each step to the next), validates every field with the strict readers in `store/readers.js` and returns clean data, or throws a `DataError` with a path and reason. Everything from localStorage or a backup file goes through it.
- The **schema version is separate from the app version**. Change it only when a stored field changes type or meaning, and add a migration in `schema.js` plus a unit test with a fixture of the old format.
- Storage keys: `lumika.data` (current), `lumika.v1` (read once for migration, never deleted), `lumika.corrupt` and `lumika.corrupt.<timestamp>` (unreadable text kept as a safety copy, never overwritten).
- Schema 8 adds invoices (an optional `invoice` on a sale), the company's address, e-mail, IBAN and invoice note, and an address on contacts. All are optional, so migration 7 to 8 only raises the version; the version is raised on purpose so that an older Lumika refuses these data instead of dropping the invoice lines when it saves.
- Schema 7 adds `opening` and `vatPayments` (see Reports). Older data gets an empty opening balance and no payments; nothing else changes.
- Backup file: `{ app: 'lumika', format: 1, schemaVersion, appVersion, exportedAt, data }`. Version 1 backups (`v: 1`) are migrated on restore.
- Schema 6: contacts, entries, recurring bookings, bank lines, import rules and receipts may carry `updatedAt`, and `deleted` lists removed ids. They are not set by the code that changes data: `store/changes.js` compares the data with the snapshot of the last save and stamps what changed (a record without `updatedAt` counts as oldest). Module lists are tracked through `mod.collections`; a module validator that drops unknown fields also drops `updatedAt` (to be fixed with the merge in 6.1).
- Where the data lives is the store's **mode**: `vault` (the encrypted file; `store.save()` hands the data to the background saver and nothing is written to the browser), `browser` (localStorage, unencrypted, only for people who chose *Voorlopig zo doorgaan*) and `memory` (the example data; nothing is saved). `store.configure({ storage, sink })` sets it once at start-up.
- Timestamps use their own reader (`readTimestamp`). Do not validate them with the amount limit.

## Import

`domain/import/` turns exports into a check list; nothing there touches the UI or the stored data until `applyPlan`. Flow: `ingest.js` detects the kind of file from its header rows and parses it (`shopify-orders`, `mollie`, `shopify-payouts`, `paypal`, `google-ads`, `bank`; all on `csv-parse.js`, `amounts.js` and `dates.js`) into in-memory *sources*; `plan.js` builds the check list (`buildPlan`) from the sources and the stored data; the person's choices are `decisions` keyed by item id; `validatePlan` says what is still missing; `apply.js` books the selected items. `classify.js` recognises bank lines. UI side: `ui/importer.js` (controller, state in `state.importer`, memory only) and `ui/views/import.js`.

Rules that must keep holding (all covered by `tests/unit/import.test.js`):

- **Revenue only from Shopify orders.** Payouts, Mollie, PayPal, Google and bank lines can be matched to orders, or add costs and private movements; a bank line can never become an `inc` entry.
- **Source keys.** Every created entry has `src` (`shopify:order:#1002`, `mollie:fees:<ref>:<invoice>`, `shopify:payout:<date>:<total>:fees|adj`, `paypal:fee:<transaction reference>`, `gads:cost:YYYY-MM`, `gads:pay:<id>`, `bank:<accountHash>:<date>|<cents>|<hash>:<n>` plus `:prv` / `:exp`). `buildPlan` and `applyPlan` skip keys that already exist, so importing twice never books twice.
- **Privacy.** IBANs are masked while parsing; customer names and addresses are never read; bank files from a private account are only used to match and are never stored. Test fixtures are invented.
- Money is parsed strictly: an ambiguous amount such as `1.500` is refused, not guessed.

## Bank page and linking

Every imported bank line is kept in `bankLines` and shown on the Bank page. `domain/bank-lines.js` holds the rules; it works on `data` directly and returns `{ok}` or `{error}`. A line has a status: `open` (not linked), `linked` (money out: exactly one expense; money in: one or more sales), `other` (explained with a reason, no booking) or `private` (exactly one private booking made for it). `entryIds` holds the linked booking ids, and `checkBankLinks` in the schema enforces this (a booking belongs to at most one line; linked money out points at one `exp`, money in only at `inc`).

- **The bank never creates revenue.** Money in can only be linked to sales that already exist; linking marks an open sale as paid. The difference between bank and sales stays visible (`salesDifference`).
- `suggestExpensesFor` suggests a free expense with exactly the same amount and a date at most 7 days away; the person confirms by clicking. `bookExpenseFor` makes a new expense with the bank amount and date (source key `<line key>:exp`).
- `unlinkLine` makes a line open again; a private booking made for it is removed, a linked expense or sale stays. `releaseBankLines` is called when a booking is deleted.
- UI: `ui/transactions.js` (filters in `state.tx`, the window state in `state.tx.modal`, forms `txexp`, `txother`, `txprivate`) and `ui/views/bank-page.js`. Typing in a filter redraws the page and puts the cursor back; text fields in the window keep a draft so a redraw loses nothing.
- Import: a bank line that is not decided is kept as `open`; the action `drop` ("niet bewaren") is the only way a line is not kept.

## Receipts and photos

`domain/receipts.js` holds the rules: `suggestReceipts` (open receipt with an equal amount and a date at most 7 days from the payment), `rankReceipts`, `suggestExpenses`, `linkReceipt`/`unlinkReceipt`/`releaseReceipts`. A receipt links to an expense (`entryId`); linking sets the expense's `receipt` flag. The photo is shrunk by `core/image.js` (canvas, JPEG, 1600 px) and stored by `store/photos.js` in IndexedDB (key = receipt id; in memory when IndexedDB is unavailable). The photo is always written before its receipt, so a receipt never exists without one. Views are HTML strings, so `ui/photo-dom.js` fills `<img data-photo>` elements after each render. Backups carry photos as JPEG data URLs in a top-level `photos` object (validated per photo; photos without a receipt are dropped). In the import, `plan.js` offers open receipts for each debit and preselects a receipt only when exactly one fits and no other line took it. Phone navigation (`ui/views/phone-nav.js`: tab bar, "+" sheet, "Meer" sheet) is plain HTML; CSS shows it below 760 px and hides the top-bar menu.

## Moneybird import

Runs entirely in the browser; the token is passed to one run and kept only in a module variable of `ui/moneybird.js` (never in `state`, storage, data, backups, errors). It is cleared after a successful fetch, on 401/403 and by "Vergeet token". Read-only: GET only, also at the Worker (`worker/src/index.js` `/moneybird/...`: a path allowlist, only `page`, `per_page` and `filter=period:YYYYMMDD..YYYYMMDD` as query, Bearer token in the header, nothing else forwarded). Without a Worker address the browser calls `https://moneybird.com` directly (CSP `connect-src` allows it); whether Moneybird sends CORS headers is not documented, so a small relay of the person's own is the documented fallback: the Worker, or a Google Apps Script (`worker/apps-script/Code.gs`).

The Apps Script relay (9.1.0) has the same allowlist as the Worker (path regex and query keys kept in step by hand; the unit tests run the real `Code.gs` in a `vm` against a fake `ContentService`/`UrlFetchApp`). Apps Script cannot answer a CORS preflight or read request headers, so the client sends a *simple* request: `POST` to the `/exec` address, `Content-Type: text/plain`, no custom headers, `credentials: 'omit'`, and the body `{path, query, token}` as JSON text; the token is never in the URL. The script answers `{status, retryAfter, body}` as JSON text (status 200 whatever Moneybird said), which `createClient` unpacks into the same status handling as a direct call. `cleanRelayUrl` tells the two relays apart: `https://script.google.com/macros/s/<id>/exec` (or the `/a/macros/<domain>/s/<id>/exec` form) is a script, anything else must be a bare Worker origin. CSP `connect-src` therefore also lists `https://script.google.com` and `https://script.googleusercontent.com` (a web app redirects to the latter). Unverified against the real Google: whether the browser reads the answer after that redirect, as the usual pattern for simple requests suggests.

`bank/moneybird.js`: `createClient` (Bearer header, 140 requests per 5 minutes with a sliding window and waiting, 429 handling with `Retry-After` or 60 s, up to 3 tries, 5xx twice, errors by kind and without the token), `getAllPages` (`page`/`per_page=100` until a page is not full), `fetchMutations` (financial mutations are not paged: month by month, a range that comes back with 100 rows or a 400 is split in halves down to one day), `fetchAdministration` (tax rates, sales invoices, purchase invoices, receipts, contacts, mutations; the period filter is used on invoices and documents, the chosen bank accounts are filtered client side, a period is at most 10 years).

`domain/moneybird/map.js` turns the raw answers into a plan without touching the data; `apply.js` books it. Assumed fields (verified against the developer documentation, not against a live administration): sales invoice `id, invoice_id, state (draft/scheduled ignored; open, pending_payment, late, reminded, paid; uncollectible skipped), invoice_date, due_date, reference, currency, total_price_excl_tax, total_price_incl_tax, paid_at, sent_at, payments[].payment_date, original_sales_invoice_id (credit: skipped), contact{...}, details[].tax_rate_id/description/amount_decimal/total_price_excl_tax_with_discount/period`; purchase documents the same with `date`, `revenue_invoice`; mutation `id, financial_account_id, date, amount (signed), message, contra_account_name, payments[].invoice_type/invoice_id`; tax rate `id, name, percentage`. Amounts are exact decimal texts (`decimalToCents`, at most two decimals, anything else is refused).

- **Sale** → `inc` with the net total (`total_price_excl_tax`), one btw rate (all details must have the same Lumika rate 21/9/0, otherwise skipped), `number = invoice_id`, status paid/open, `due`, and an `invoice` whose line amounts are Moneybird's own net per line (discount included); lines are only kept when they add up to the net total, otherwise the sale is stored without lines and a note says so. A btw difference with Lumika's per-document rounding is imported with a note; under the KOR a rate other than 0 is noted. Key `src = moneybird:si:<id>`.
- **Purchase invoice / receipt** → `exp` with the gross total, one rate, `cat Overig`, 100% business, `paid` or `open`. With state `saved` Moneybird does not say whether it was paid (purchase invoices and receipts alike), so the payments decide (`paymentsOf`): the `payments` on the document plus the payments of fetched bank transactions that point to the document (`bankPaymentsByDocument`; a payment with the same id counts once). Paid in full (sum of `price` at least the gross total) is paid on the last `payment_date`; none, too little or an unreadable `price` is booked as not yet paid (the last two with a warning). A payment from before the start date or from an account that was not chosen is only seen when it is on the document itself. States `paid` and the open states are used as before; `new` and unknown states are skipped (the state is named). Unverified: that `payments[].price` and `payment_date` are present on documents and on mutation payments. Keys `moneybird:pi:` and `moneybird:rc:`.
- **Mutation** → bank line, key `moneybird:fm:<id>`. The counter account number is not kept; IBANs in the message are masked. Payments in Moneybird that point to imported (or earlier imported) documents become a link, only where the schema allows it (money out to exactly one expense, money in to sales, a booking in at most one line); otherwise the line is open.
- **Contacts** by name (case-insensitive): new ones are added, existing ones only filled where empty; type from use on the fetched documents.
- Skipped items carry a group, a label and a reason and are shown to the person; nothing is guessed. Already loaded items (same key) are counted as known and left alone, a sale number that already exists in Lumika is refused.

## Bank link (bunq)

`bank/bunq.js` is the whole bunq protocol and runs in the browser: it makes an RSA key pair (WebCrypto), registers it (`installation`), registers the device (`device-server`, all IP addresses allowed because the Worker has no fixed address), opens a session per fetch (`session-server`, body signed with RSA SHA-256) and reads accounts and payments (200 per page, `older_id` paging, newest first, stops at the start date). `worker/src/index.js` is a Cloudflare Worker that only forwards five allowed calls to bunq (fixed host, allowed query keys, a few headers, size limit, no storage). It exists because bunq does not answer calls from a web page and expects server-side requests. A payment becomes a bank line with key `bunq:<id>`; amounts are parsed strictly, non-euro payments are reported and skipped, IBANs are masked, and bunq's UTC timestamps are converted to the day in the Netherlands. Lines enter the import through `ingestBankLines`, so planning, rules, receipts and duplicate skipping are the same as for a bank file. `plan.js` also warns when a line of the other origin (file versus bank link) has the same day and amount. The secrets (API key, private key, installation token) are kept by `store/bank-link.js` under their own localStorage key, never in the data or a back-up. Response signatures from bunq are not verified (TLS only).

## Modules

A module is a descriptor registered with `registerModule` (see the comment at the top of `modules/registry.js` for every field). A module can add: a slice of `moduleData` with its own validator, expense categories, extra fields on the sale and expense forms (stored in `entry.x`), extra costs derived from a sale, an overview widget, a page with its own route, form handlers, CSV rows, and cleanup when one of its items is deleted. The core never mentions a specific module.

Form handlers return `{ error }`, `{ message }` or `{ confirm: { message, apply } }`. The confirm form is used when an action would create many bookings at once; nothing is changed until `apply` runs.

## Recurring bookings

`domain/recurring.js`. Booking number `k` of an item is on `start + step * k` months, so month ends never drift (31 Jan, 28 Feb, 31 Mar). `k` is the next number to create and `last` the date of the last booking, which makes running the generator any number of times safe. Items with more than 12 waiting bookings are held back until the person confirms; more than 240 is refused. Rentals generate a recurring item with id `rent-<rentalId>`.

## UI

### Reports (7.0)

`domain/reports.js` holds the pure rules; `ui/views/reports.js` the pages (`#resultaat`, `#balans`, `#beginbalans`, menu group "Rapporten"). `profitAndLoss(data, from, to, {kor, extraCosts})` gives turnover, costs per category (module extra costs such as webshop fees included) and profit for any date range; for a whole year it equals `calcYear` (a test guards this). `periodsOf(year, 'month'|'quarter'|'year')` makes the columns.

The balance sheet (`balanceAt(data, date, options)`) is derived from the bookings, not from a double-entry ledger. Cash = opening bank + paid sales in (on `paidOn`, never before the sale date) − paid expenses out (an expense counts as paid on its date unless it has `status: 'open'`; `expensePaidOn`) − platform fees (module extra costs) + private deposits − private withdrawals − btw payments. Debtors = sales not paid on that date, including btw. Creditors (`liabilities.payables`) = expenses not paid on that date, whole amount including btw; creditors open on the opening date are derived, like debtors. Btw = opening btw + btw on sales − deductible btw − payments (a negative result is a receivable). Equity at the opening date is what is left after the other items, so the opening balance always balances; after that it moves with the result, private deposits and withdrawals (the private share of a part-business expense counts as a withdrawal). Only bookings after `opening.date` count; invoices open on that date are derived as debtors, so they are not entered in the opening balance. Fixed assets and debts stay as entered (no depreciation or repayments). `assets.total === liabilities.total` always holds (unit tests over many situations); `bankControl` separately compares the cash with the opening balance plus the imported bank lines, and a difference means unprocessed lines or bookings without a bank line.

In 7.1 a report can be exported (`rep-csv`: `reportRows` turns the same rows the table shows into CSV) and printed (`@media print` in `styles/reports.css`). A bank line can be explained as a btw payment (`markVat`): it gets status `other` and a `vatPayments` entry with `lineId`; `reset()` removes that payment again, and deleting the payment reopens the line (`releaseVatLine`). Expenses are paid on their date unless `status: 'open'`; linking a bank line to an open expense marks it paid on the date of the line.

In 7.2 the report rows are nested (`rowDepths`): a row with `toggle` names a group, a row with `parent` belongs to it, and a collapsed group hides everything below it, also deeper levels. The balance shows `Vlottende activa` (bank + receivables + btw receivable + other receivables) as its own group beside `Vaste activa`; `assets.total` is unchanged. The comparison with last year (`state.report.compare`, action `rep-compare`) adds rows built with the same functions over `periodsOf(year - 1, kind)`; it is offered for month and quarter columns when last year holds bookings. The dashboard widget `balance` (group `now`) shows `balanceAt` for today or the end of the chosen year and only exists with an opening balance.

Report pages show one column per period on a wide screen and one period at a time on a phone (CSS hides the other `data-c` columns; `state.report.sel` is the chosen period); groups collapse with `rep-toggle`.

The dashboard groups its widgets (`GROUPS` in `widgets.js`: Nu, Geld en belasting, Bank en bonnen, Details, Modules); every widget names its `group`. Open/closed per group is a per-browser preference next to the hidden widgets in `store/dashboard-prefs.js`.

The top bar (`ui/views/topbar.js`) holds the main menu with drop-down groups (`<details class="dd">`, closed by a click outside or Escape), the company name, the bell (the same list as the dashboard's attention widget, `ui/views/attention.js`) and Settings. The dashboard (`ui/views/dashboard.js`) renders the widgets of `ui/views/widgets.js`; which ones are switched off is a per-browser preference in `store/dashboard-prefs.js` (not part of the data or a backup).

`ui/context.js` builds one context object per render (`data`, `state`, `year`, `years`, `today`, `kor`, `calc`). Views return HTML strings; **every user-supplied value goes through `esc()`**. Events are delegated from one place (`ui/events.js`): `data-act` for buttons, `data-form` for forms, `data-yr` for the year selector. Routes are hash routes and stay Dutch (`#overzicht` is the dashboard, `#verkoop` the sales page, `#uitgaven`, `#bonnen`, `#terugkerend`, `#prive`, `#contacten`, `#bank`, `#import`, `#resultaat`, `#balans`, `#beginbalans`, `#uren`, `#verhuur`, `#transport`, `#instellingen`). "Today" always comes from `core/clock.js`, so tests can fix the date.

## Invoices (8.0)

An invoice is a sale (`type: 'inc'`) with an `invoice`: `{ delivery, buyer: { address, city, email, btw }, lines: [{ desc, qty100 (hundredths), unit (cents) }], note?, sentAt? }`. The sale's `amount` is the net total of the lines and the btw is worked out from it like for every sale, so reports, btw and the balance need nothing new and nothing is counted twice. The buyer's address is a snapshot: changing the contact later does not change an invoice that was made. `domain/invoice.js` holds the arithmetic (`lineAmount` rounds per line half away from zero), `invoiceModel` (everything that is printed, built from the sale and the company) and `paymentText`. `pdf/` draws that model: `writer.js` is a small PDF writer (A4, Helvetica and Helvetica-Bold, text as WinAnsi hex strings, no library, no embedded font), `metrics.js` has the character widths for aligning and wrapping, `invoice.js` is the layout with page breaks and a footer. The screen (`ui/views/invoice.js`) and the PDF use the same model. Routes carry an item after a slash: `#factuur` (new), `#factuur/ID` (change), `#factuurweergave/ID` (view, PDF, share, print); `state.param` holds it. Under the KOR the invoice shows no btw and the statement `KOR_STATEMENT`. A number must be unique among sales; automatic numbers are the next one of the year (`domain/numbering.js`), so deleting the newest invoice frees its number. Changing a sale that is an invoice always goes through the invoice form.

### Settings pages and standard texts (8.4)

The settings are a menu with pages (`#instellingen/<page>`: bedrijf, nummering, teksten, mail, huisstijl, boekhouding, gegevens; the page is `state.param`). Every page that has fields is its own `form[data-form=settings]` with a hidden `section`; `submitSettings` (`ui/settings.js`) runs the saver of that section on a copy of the company and only then merges it, so one page never touches the fields of another. Schema 10 adds optional company fields: `payText`, `mailSubject`, `mailBody`, `korText`, `zeroText` and `numberFormat`, `numberDigits`, `numberStart`, `numberStartYear`. A standard text that is empty (or still equal to the built-in text) means: use the built-in logic, which is why old data behave exactly as before. Texts use `{field}` placeholders (`domain/templates.js`: `fillTemplate` leaves unknown names as typed, saving refuses them with `unknownFields`; values are inserted literally). `invoiceModel` carries `texts`, so the screen, the PDF and the mail all go through `paymentText` / `defaultMail`. Invoice numbers: `numberFormat` has one `{nr}` and at most one `{jaar}`, other characters are limited to letters, digits and `. - _ /`; `nextNumber` builds a matching pattern from it, counts per year when the format has `{jaar}`, and `numberStart` only counts in `numberStartYear`, so it cannot spill into next year. Everything that books a numbered sale uses `nextInvoiceNumber(data, year)`.

### Sales overview and actions on several sales (8.3)

`ui/views/sales.js` draws the list; `domain/sales-list.js` holds the pure parts (`saleStatus`: paid / late / open, `markPaid`, `salesCsv`). The ticked ids live in `state.selected` (cleared on a page change, a year change and a filter change; ids that are no longer on the list are ignored). Ticking redraws only `[data-salesbar]` and the boxes (`refreshSelection` in `ui/sales-actions.js`), so focus and scroll stay. Delete asks first (`state.selConfirm`) and uses `removeItem` (`ui/remove.js`) after `releaseBankLines`. Mail, PDF and CSV act on the ticked sales in list order. Mailing goes through the same window as one invoice: `openMail(ids)` puts the first invoice in `state.mail` and the rest in `state.mail.queue`; every message needs its own click on "Versturen", "Deze overslaan" moves on, "Stoppen" ends the queue, and the data are saved after each message that Gmail accepted. `invoicesPdf(models)` draws every invoice on its own pages of one document; page numbers count per invoice and the logo is embedded once.

### Invoice layout, logo and payment reference (8.2)

Schema 9 adds `invoice.ref` (own reference), `lines[].date`, `company.phone` and `company.logo`, all optional. `invoiceModel` also carries `reference` (`domain/reference.js`: the ISO 11649 "RF" reference made from the invoice number, check digits by mod 97, tested against the example of the standard) and, per line, the date and the btw rate. The screen sheet (`ui/views/invoice.js`) and the PDF (`pdf/invoice.js`) use the same layout: logo top left, seller block top right, buyer where an envelope window is, title with the dates, a table of quantity, description (with an optional "Datum:" line), unit price, line total and btw, totals, a rule and the payment text. The delivery date only shows when it differs from the invoice date. The logo is a JPEG data URL (`core/image.js` `shrinkLogo`: fit in 600 x 240, white behind transparency, quality lowered until under `LOGO_LIMITS.maxChars`); `pdf/writer.js` embeds it as a DCTDecode image object (`addImage`, size read from the JPEG header by `jpegInfo`) and leaves it out when it is not a usable JPEG.

### Mailing an invoice (8.1)

`ui/mail.js` is the window (`state.mail`, kept in memory) and `invoice.sentAt` (a timestamp, schema 8) is set only after Gmail accepted the message. `domain/mail.js` makes the default subject and text from `invoiceModel`. `mail/mime.js` builds the message: multipart/mixed with a base64 text part and the PDF as a base64 part, the subject as RFC 2047 encoded words when it has non-ASCII characters, line breaks stripped from header values, one plain address (no lists or names), boundary and file name restricted to safe characters. `mail/gmail.js` posts `{ raw }` (base64url) to `users.messages.send` and turns the answers into `MailError` codes (offline, auth, api-off, denied, limit, rejected, failed). Permission is the scope `gmail.send` only, kept in its own in-memory token next to the vault's Drive token (`vault/google-auth.js`: `loginGmail`, `currentMailToken`, cleared by `forgetToken`). The pop-up must open straight from the click, so `mail-send` asks for the token before awaiting anything. The standalone page's CSP allows `gmail.googleapis.com`. Not done: a copy to the sender, reminders, reading replies (Lumika has no permission to read mail).

## Vault

All data lives in one encrypted file, so Lumika runs as a web app on a PC and a phone without a server of its own. Code in `src/js/vault/`, screens in `src/js/ui/`.

- `vault.js`: the file format (`lumika-vault`, version 1). A random data key encrypts the data (AES-256-GCM). The data key is stored twice, wrapped by a key derived from the password (PBKDF2-SHA256, 600,000 rounds; the file names the method so Argon2id can be added) and by a recovery key shown once. Unencrypted fields (vault id, key settings, revision) are bound to the ciphertext as additional authenticated data. Passwords are normalised to Unicode NFKC. Weaknesses stated honestly: a replaced older copy of the file is only noticed through the revision number; PBKDF2 resists graphics cards less well than Argon2id.
- `storage/`: where the file lives, one contract (`read()` returns text and a version; `write(text, expectedVersion)` throws `ConflictError` when the stored version differs). `google-drive.js` uses the hidden app-data folder (scope `drive.appdata`) and the md5 checksum as version; Drive has no conditional write, so a very small window remains. `file-handle.js` uses a file chosen on the PC (Chrome and Edge). `memory.js` is for tests.
- `vault-store.js`: ties storage and encryption together, remembers the version this device last saw, and refuses to overwrite anything else. `reload()` reads a newer copy with the key already in memory.
- `saver.js`: the background saver the store hands its data to. It waits 1.5 s so a burst of changes is one save, never drops unsaved data, and has the phases idle, dirty, saving, offline, auth, conflict and error. On a conflict or an expired login it tries nothing until the person acts. Its default timers are wrapped in functions: a browser's `setTimeout` throws when called as a method of another object (Node does not, so unit tests cannot see this).
- `google-auth.js`: Google Identity Services, token model. The script is loaded at start so the pop-up can open straight from the click; the access token (about one hour) lives in memory only. `session.js` holds the running vault, locks it (also after inactivity) and warns before leaving with unsaved changes. `config.js` keeps small settings in localStorage (`lumika.mode`, `lumika.vault` with where and the highest revision seen, `lumika.idleLock`) and the PC file handle in IndexedDB.
- `ui/gate.js` is the start screen and runs before the app (`ui/boot.js`): welcome, unlock, create, the recovery-code screen, and migration of old browser data (back-up first, read back and check, wipe only after the recovery code is confirmed). `ui/sync.js` draws the saving chip and the banners; `ui/vault-actions.js` and `ui/views/vault-settings.js` hold the buttons and the settings card.
- Photos of receipts stay in IndexedDB per browser until 6.1; on another device the card says the photo is elsewhere.
- `src/lab/` builds `dist/vault-lab/index.html`, a separate test page (invented test lines only) for trying real Google sign-in on a PC and an iPhone. `tests/e2e/vault-lab.mjs` runs it against a fake Google.

Not done yet (6.1): photos as separate encrypted files, and real merging of the changes of two devices using the `updatedAt` and `deleted` data instead of only refusing the second one.

## Build

`scripts/build.mjs` bundles `src/js/main.js` (IIFE), concatenates the CSS, fills `src/index.html` and writes `dist/index.html` (a full document), `dist/lumika.artifact.html` (the same page as a fragment, for the Claude artifact) and `dist/vault-lab/index.html`. The three font families (Familjen Grotesk, Public Sans, DM Mono; SIL Open Font License; latin subset from the `@fontsource` packages) are embedded as base64, so no request goes to Google Fonts. `index.html` also gets a Content-Security-Policy meta tag: the inline script is allowed by its sha256 hash (computed from the final text), connections only to `www.googleapis.com`, `gmail.googleapis.com`, `accounts.google.com/gsi/` `*.workers.dev` (the Worker; a Worker on an own domain needs the policy changed) and `moneybird.com` (reading an administration), no frames except Google's, no forms, no objects. Inline styles stay allowed because the markup uses style attributes. The version from `package.json` is injected as `__APP_VERSION__`. The demo data is part of the bundle because the demo is a product feature.

## Testing and release

- `npm test`: unit tests (`node:test`) for core, domain, store and modules.
- `npm run test:e2e`: Playwright against `dist/index.html`, served over a local http server (Chromium's localStorage on `file://` sometimes comes back empty after a reload). `smoke.mjs` runs in browser mode with the date fixed at 2026-11-08; `vault-app.mjs` tests the start screen and the vault against a fake Google (the PC file through a mocked picker on the browser's private file system; the remembered handle itself cannot be reloaded in headless Chromium, which crashes); `vault-lab.mjs` tests the test page. `smoke.mjs` also compares the demo data with `tests/e2e/fixtures/baseline-v1.0.json` (sales-only figures exactly, expense figures within a few cents because of the new rounding) and covers the main flows.
- `npm run verify` runs everything, including `node --check` on every source file and on the built script. CI (`.github/workflows/lumika-ci.yml`) runs the same.
- Release: bump `version` in `package.json`, update `CHANGELOG.md`, run `npm run verify`, make one commit, tag `vX.Y`. A bugfix or improvement is a minor bump (1.0 to 1.1), a new feature a major bump (1 to 2.0).
