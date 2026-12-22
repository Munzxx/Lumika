// A made-up Moneybird server for tests. It checks the token, pages lists like the real one (page and per_page, at most
// 100) and answers the period filter of the bank transactions. Only invented data: no name, number or amount is real.

// The answers are plain objects, so a fake of Google Apps Script (which works synchronously) can use them too.
const json = (status, body, headers = {}) => ({ status, body, headers });
const asResponse = ({ status, body, headers }) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export const TOKEN = 'test-token-abcdefghijklmnop';

const detail = (taxRateId, description, amountDecimal, price, total) => ({
  id: `d-${description}`, tax_rate_id: taxRateId, description, amount: `${amountDecimal} x`, amount_decimal: amountDecimal, price, total_price_excl_tax_with_discount: total,
});

export const CONTACTS = [
  { id: '9001', company_name: 'Klant Een BV', firstname: '', lastname: '', address1: 'Teststraat 1', address2: '', zipcode: '1234 AB', city: 'Testdorp', email: 'info@klant-een.example', send_invoices_to_email: 'factuur@klant-een.example', tax_number: 'NL000000000B01', chamber_of_commerce: '12345678' },
  { id: '9002', company_name: '', firstname: 'Piet', lastname: 'Proef', address1: 'Voorbeeldlaan 2', zipcode: '4321 BA', city: 'Teststad', email: 'piet@proef.example' },
  { id: '9003', company_name: '', firstname: '', lastname: '' },
  { id: '9004', company_name: 'Leverancier X', address1: 'Industrieweg 9', zipcode: '9999 ZZ', city: 'Testhaven' },
  { id: '9005', company_name: 'Klant Een BV' },
];

export const SALES = [
  { // paid, one line with a quantity of 2.5
    id: '5001', contact_id: '9001', contact: CONTACTS[0], invoice_id: '2026-0001', state: 'paid', invoice_date: '2026-10-05', due_date: '2026-10-19', reference: 'Order 77', currency: 'EUR',
    total_price_excl_tax: '100.0', total_price_incl_tax: '121.0', paid_at: '2026-10-20', sent_at: '2026-10-05T09:00:00.000Z', payments: [{ payment_date: '2026-10-20' }],
    details: [detail('1', 'Advies', '2.5', '40.0', '100.0')],
  },
  { // late, two lines, one of them a discount
    id: '5002', contact_id: '9002', contact: CONTACTS[1], invoice_id: '2026-0002', state: 'late', invoice_date: '2026-11-01', due_date: '2026-11-15', reference: '', currency: 'EUR',
    total_price_excl_tax: '89.99', total_price_incl_tax: '108.89', payments: [],
    details: [detail('1', 'Dienst', '3.0', '33.33', '99.99'), detail('1', 'Korting', '1.0', '-10.0', '-10.0')],
  },
  { // two btw rates: skipped
    id: '5003', contact_id: '9001', contact: CONTACTS[0], invoice_id: '2026-0003', state: 'open', invoice_date: '2026-11-02', currency: 'EUR', total_price_excl_tax: '200.0', total_price_incl_tax: '230.0', payments: [],
    details: [detail('1', 'Werk', '1.0', '100.0', '100.0'), detail('2', 'Boek', '1.0', '100.0', '100.0')],
  },
  { // credit invoice: skipped
    id: '5004', contact_id: '9001', contact: CONTACTS[0], invoice_id: '2026-0004', state: 'paid', invoice_date: '2026-11-03', currency: 'EUR', original_sales_invoice_id: '5001', total_price_excl_tax: '-10.0', total_price_incl_tax: '-12.1', payments: [],
    details: [detail('1', 'Credit', '1.0', '-10.0', '-10.0')],
  },
  { // draft: not counted
    id: '5005', contact_id: '9001', contact: CONTACTS[0], invoice_id: null, state: 'draft', invoice_date: '2026-11-04', currency: 'EUR', total_price_excl_tax: '10.0', total_price_incl_tax: '12.1', payments: [], details: [],
  },
  { // btw off by a cent compared with Lumika's own calculation: imported with a note
    id: '5006', contact_id: '9001', contact: CONTACTS[0], invoice_id: '2026-0005', state: 'open', invoice_date: '2026-11-05', due_date: '2026-11-19', currency: 'EUR', total_price_excl_tax: '10.0', total_price_incl_tax: '12.11', payments: [],
    details: [detail('1', 'Klein werk', '1.0', '10.0', '10.0')],
  },
];

export const PURCHASES = [
  { id: '6001', contact_id: '9004', contact: CONTACTS[3], reference: 'INK-1', date: '2026-10-10', state: 'paid', currency: 'EUR', total_price_excl_tax: '50.0', total_price_incl_tax: '60.5', paid_at: '2026-10-12', payments: [{ payment_date: '2026-10-12' }], details: [detail('1', 'Spullen', '1.0', '50.0', '50.0')] },
  { id: '6002', contact_id: '9004', contact: CONTACTS[3], reference: 'INK-2', date: '2026-11-02', state: 'open', currency: 'EUR', total_price_excl_tax: '10.0', total_price_incl_tax: '10.9', payments: [], details: [detail('2', 'Boeken', '1.0', '10.0', '10.0')] },
  { id: '6003', contact_id: '9004', contact: CONTACTS[3], reference: 'INK-3', date: '2026-11-03', state: 'new', currency: 'EUR', total_price_excl_tax: '1.0', total_price_incl_tax: '1.21', payments: [], details: [detail('1', 'Nieuw', '1.0', '1.0', '1.0')] },
];

export const RECEIPTS = [
  { id: '7001', contact_id: null, contact: null, reference: 'Bon 1', date: '2026-10-15', state: 'saved', currency: 'EUR', total_price_excl_tax: '10.0', total_price_incl_tax: '12.1', payments: [], details: [detail('1', 'Pennen', '1.0', '10.0', '10.0')] },
  { id: '7002', contact_id: null, contact: null, reference: 'Bon 2', date: '2026-10-16', state: 'saved', currency: 'USD', total_price_excl_tax: '10.0', total_price_incl_tax: '10.0', payments: [], details: [detail('3', 'Dollars', '1.0', '10.0', '10.0')] },
];

export const MUTATIONS = [
  { id: '8001', financial_account_id: '501', date: '2026-10-20', amount: '121.0', message: 'Betaling factuur 2026-0001', contra_account_name: 'Klant Een BV', contra_account_number: 'NL00TEST0000000001', payments: [{ invoice_type: 'SalesInvoice', invoice_id: '5001' }] },
  { id: '8002', financial_account_id: '501', date: '2026-10-12', amount: '-60.5', message: 'Inkoop INK-1 van NL00TEST0123456789', contra_account_name: 'Leverancier X', payments: [{ invoice_type: 'Document', invoice_id: '6001' }] },
  { id: '8003', financial_account_id: '501', date: '2026-11-04', amount: '-9.99', message: 'Abonnement', contra_account_name: 'Testhosting', payments: [] },
  { id: '8004', financial_account_id: '501', date: '2026-11-06', amount: '50.0', message: 'Deelbetaling', contra_account_name: 'Piet Proef', payments: [{ invoice_type: 'SalesInvoice', invoice_id: '5002' }] },
  { id: '8005', financial_account_id: '501', date: '2026-11-07', amount: '5.0', message: 'Tweede betaling van factuur 1', contra_account_name: 'Klant Een BV', payments: [{ invoice_type: 'SalesInvoice', invoice_id: '5001' }] },
  { id: '8006', financial_account_id: '502', date: '2026-11-07', amount: '1.0', message: 'Andere rekening', payments: [] },
];

export const ACCOUNTS = [
  { id: '501', name: 'Zakelijk', type: 'bank_account', currency: 'EUR', identifier: 'NL00TEST0123456789', active: true },
  { id: '502', name: 'Dollars', type: 'bank_account', currency: 'USD', identifier: 'NL00TEST0000000099', active: true },
];

export const TAX_RATES = [
  { id: '1', name: 'BTW hoog', percentage: '21.0', tax_rate_type: 'sales_invoice' },
  { id: '2', name: 'BTW laag', percentage: '9.0', tax_rate_type: 'sales_invoice' },
  { id: '3', name: 'BTW 0%', percentage: '0.0', tax_rate_type: 'sales_invoice' },
  { id: '4', name: 'BTW verlegd', percentage: '21.0', tax_rate_type: 'purchase_invoice' },
];

/**
 * @param {{token?: string, tooMany?: {fails: number, retryAfter?: number}, mutations?: object[], sales?: object[]}} options
 * `handle(request)` answers like the Moneybird API; `log` holds the "METHOD path?query" of every call.
 */
export function mockMoneybird({ token = TOKEN, tooMany, mutations = MUTATIONS, sales = SALES } = {}) {
  const log = [];
  const headersSeen = [];
  let refusals = tooMany?.fails ?? 0;

  function page(url, rows) {
    const per = Math.min(Number(url.searchParams.get('per_page') ?? 50), 100);
    const number = Number(url.searchParams.get('page') ?? 1);
    return rows.slice((number - 1) * per, number * per);
  }

  /** The whole server, synchronously: `method`, the full address and the request headers (names in lower case). */
  function answer(method, address, headers) {
    const url = new URL(address);
    log.push(`${method} ${url.pathname}${url.search}`);
    headersSeen.push(headers);
    if (method !== 'GET') return json(405, { error: 'method not allowed' });
    if (headers.authorization !== `Bearer ${token}`) return json(401, { error: 'Invalid token' });
    if (refusals > 0) {
      refusals -= 1;
      return json(429, { error: 'Too many requests' }, tooMany.retryAfter ? { 'Retry-After': String(tooMany.retryAfter) } : {});
    }
    const path = url.pathname.replace(/^\/(?:moneybird\/)?api\/v2\//, '');
    if (path === 'administrations.json') return json(200, [{ id: 1001, name: 'Testbedrijf', currency: 'EUR', country: 'NL' }]);
    const match = /^1001\/(.+)\.json$/.exec(path);
    if (!match) return json(404, { error: 'not found' });
    switch (match[1]) {
      case 'tax_rates': return json(200, page(url, TAX_RATES));
      case 'contacts': return json(200, page(url, CONTACTS));
      case 'sales_invoices': return json(200, page(url, sales));
      case 'documents/purchase_invoices': return json(200, page(url, PURCHASES));
      case 'documents/receipts': return json(200, page(url, RECEIPTS));
      case 'financial_accounts': return json(200, page(url, ACCOUNTS));
      case 'financial_mutations': {
        const range = /^period:(\d{8})\.\.(\d{8})$/.exec(url.searchParams.get('filter') ?? '');
        if (!range) return json(400, { error: 'period is required' });
        const day = (m) => m.date.replaceAll('-', '');
        return json(200, mutations.filter((m) => day(m) >= range[1] && day(m) <= range[2]));
      }
      default: return json(404, { error: 'not found' });
    }
  }
  async function handle(request) {
    return asResponse(answer(request.method, request.url, Object.fromEntries(request.headers)));
  }
  return { handle, answer, log, headersSeen };
}
