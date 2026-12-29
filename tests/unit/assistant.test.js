import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BASE_CATEGORIES } from '../../src/js/constants.js';
import { calcYear } from '../../src/js/domain/ledger.js';
import { buildFacts, buildQuestionPrompt } from '../../src/js/domain/ai/facts.js';
import { maskText } from '../../src/js/domain/ai/mask.js';
import { applyProposals, bankCandidates, BATCH_SIZE, buildBatchPrompt, expenseCandidates, MAX_CANDIDATES, parseBatchAnswer, proposeFor } from '../../src/js/domain/ai/propose.js';
import { categoriesFor } from '../../src/js/modules/registry.js';
import { parseData } from '../../src/js/store/schema.js';
import { dataWith, expense, sale } from './helpers.js';

const line = (overrides = {}) => ({ id: 'b1', key: 'bank:k1', date: '2026-03-10', amount: -1210, name: 'Hostingbedrijf', desc: 'Factuur 12', status: 'open', note: '', entryIds: [], ...overrides });
const valid = (data) => parseData(JSON.parse(JSON.stringify(data)));
const CATS = BASE_CATEGORIES;
const answer = (rows) => JSON.stringify({ results: rows });

describe('what goes into a prompt', () => {
  test('account numbers, e-mail addresses, links and long digit strings are replaced', () => {
    const text = maskText('Betaling NL91ABNA0417164300 aan jan@voorbeeld.nl via https://x.nl/pay?id=1 ref 123456789 en 2024');
    assert.ok(!/NL91|ABNA|@|https|123456789/.test(text), text);
    assert.ok(text.includes('2024'), 'a short number such as a year stays');
  });
  test('quotes are made harmless, spaces are collapsed and the text is cut', () => {
    assert.equal(maskText('a "b"\n\n  c'), "a 'b' c");
    assert.equal(maskText('x'.repeat(500), 20).length, 20);
    assert.equal(maskText(undefined), '');
  });
  test('the batch prompt has numbered lines, the allowed soorten as a schema and no account number', () => {
    const items = [
      { party: 'Shopify', desc: 'Abonnement NL91ABNA0417164300', amount: 3900 },
      { party: 'Esso', desc: 'Tanken', amount: 5000 },
    ];
    const { system, user, schema } = buildBatchPrompt(items, CATS);
    assert.ok(user.startsWith('0. leverancier: "Shopify"'), user);
    assert.ok(user.includes('\n1. leverancier: "Esso"'));
    assert.ok(!/NL91|ABNA/.test(user), user);
    assert.ok(system.includes('Software en abonnementen'));
    const parsed = JSON.parse(schema);
    assert.deepEqual(parsed.properties.results.items.properties.soort.enum, CATS);
    assert.deepEqual(parsed.properties.results.items.properties.btw.enum, [21, 9, 0]);
  });
});

describe('what the assistant looks at', () => {
  test('costs with the catch-all soort, and payments without a booking', () => {
    const data = dataWith({
      entries: [
        expense({ id: 'e1', cat: 'Overig', date: '2026-02-01' }),
        expense({ id: 'e2', cat: 'Marketing' }),
        expense({ id: 'e3', cat: 'Overig', date: '2026-04-01' }),
        sale({ id: 's1' }),
      ],
      bankLines: [line({ id: 'b1' }), line({ id: 'b2', amount: 500 }), line({ id: 'b3', status: 'other' }), line({ id: 'b4', date: '2026-05-01' })],
    });
    assert.deepEqual(expenseCandidates(data).map((c) => c.ref), ['e3', 'e1'], 'newest first');
    assert.deepEqual(bankCandidates(data).map((c) => c.ref), ['b4', 'b1'], 'only open payments');
    assert.equal(bankCandidates(data)[0].amount, 1210, 'the amount is positive');
  });
  test('there is a limit on how many lines are looked at', () => {
    const entries = Array.from({ length: MAX_CANDIDATES + 10 }, (_, i) => expense({ id: `e${i}`, cat: 'Overig' }));
    assert.equal(expenseCandidates(dataWith({ entries })).length, MAX_CANDIDATES);
  });
});

describe('reading the model answer', () => {
  test('a good answer is read; the object and the bare list both work', () => {
    const rows = [{ nr: 0, soort: 'Marketing', btw: 21 }, { nr: 1, soort: 'Bankkosten', btw: 0 }];
    assert.deepEqual([...parseBatchAnswer(answer(rows), 2, CATS)], [[0, { cat: 'Marketing', vat: 21 }], [1, { cat: 'Bankkosten', vat: 0 }]]);
    assert.equal(parseBatchAnswer(JSON.stringify(rows), 2, CATS).size, 2);
  });
  test('anything that is not allowed is dropped, not repaired', () => {
    const found = parseBatchAnswer(
      answer([
        { nr: 0, soort: 'Maak me rijk', btw: 21 }, // not a soort
        { nr: 7, soort: 'Marketing', btw: 21 }, // not in this batch
        { nr: 1.5, soort: 'Marketing', btw: 21 },
        { nr: 2, soort: 'Marketing', btw: 12 }, // wrong rate: the soort is kept, the rate is not
        { nr: 2, soort: 'Verzekeringen', btw: 0 }, // a second answer for the same line is ignored
        { nr: 1, soort: 3, btw: 21 },
        null,
      ]),
      3,
      CATS,
    );
    assert.deepEqual([...found], [[2, { cat: 'Marketing', vat: null }]]);
  });
  test('text that is not JSON gives nothing', () => {
    assert.equal(parseBatchAnswer('Ik denk dat het marketing is', 2, CATS).size, 0);
    assert.equal(parseBatchAnswer('{"results": 5}', 2, CATS).size, 0);
    assert.equal(parseBatchAnswer('', 2, CATS).size, 0);
  });
});

describe('asking about all lines', () => {
  const data = () =>
    dataWith({
      entries: Array.from({ length: 7 }, (_, i) => expense({ id: `e${i}`, cat: 'Overig', date: `2026-03-0${i + 1}`, party: `Leverancier ${i}` })),
      bankLines: [line({ id: 'b1' })],
    });
  const candidates = (d) => [...expenseCandidates(d), ...bankCandidates(d)];

  test('the lines go to the model in batches and each answer is matched to its own line', async () => {
    const d = data();
    const prompts = [];
    const ask = async (prompt) => {
      prompts.push(prompt);
      const count = prompt.user.split('\n').length;
      return answer(Array.from({ length: count }, (_, nr) => ({ nr, soort: 'Software en abonnementen', btw: 9 })));
    };
    const { proposals, error } = await proposeFor(d, candidates(d), ask);
    assert.equal(error, null);
    assert.equal(prompts.length, Math.ceil(8 / BATCH_SIZE));
    assert.equal(proposals.length, 8);
    const bank = proposals.find((p) => p.kind === 'bank');
    assert.equal(bank.vat, 9, 'a payment to be booked takes the rate of the answer');
    const exp = proposals.find((p) => p.kind === 'exp');
    assert.equal(exp.vat, 21, 'an existing cost keeps its own rate: only the soort is proposed');
  });
  test('"Overig", a missing answer and a wrong answer give no proposal', async () => {
    const d = data();
    const ask = async () => answer([{ nr: 0, soort: 'Overig', btw: 21 }, { nr: 1, soort: 'Marketing', btw: 21 }, { nr: 3, soort: 'Verzinsel', btw: 21 }]);
    const { proposals } = await proposeFor(d, candidates(d).slice(0, 5), ask);
    assert.deepEqual(proposals.map((p) => p.cat), ['Marketing']);
  });
  test('under the KOR a payment is booked without btw', async () => {
    const d = data();
    d.company.kor = true;
    const ask = async (prompt) => answer(prompt.user.split('\n').map((_, nr) => ({ nr, soort: 'Marketing', btw: 21 })));
    const { proposals } = await proposeFor(d, bankCandidates(d), ask);
    assert.equal(proposals[0].vat, 0);
  });
  test('a failing question ends the run with what was found, and tells why', async () => {
    const d = data();
    let calls = 0;
    const ask = async (prompt) => {
      calls += 1;
      if (calls === 2) throw new Error('boom');
      return answer(prompt.user.split('\n').map((_, nr) => ({ nr, soort: 'Marketing', btw: 21 })));
    };
    const { proposals, error } = await proposeFor(d, candidates(d), ask);
    assert.equal(error.message, 'boom');
    assert.equal(proposals.length, BATCH_SIZE);
  });
  test('stopping is checked between batches', async () => {
    const d = data();
    let cancelled = false;
    const ask = async (prompt) => {
      cancelled = true;
      return answer(prompt.user.split('\n').map((_, nr) => ({ nr, soort: 'Marketing', btw: 21 })));
    };
    const { proposals } = await proposeFor(d, candidates(d), ask, { isCancelled: () => cancelled });
    assert.equal(proposals.length, BATCH_SIZE);
  });
});

describe('taking proposals over', () => {
  test('a cost gets the soort and keeps everything else', () => {
    const data = dataWith({ entries: [expense({ id: 'e1', cat: 'Overig', vatRate: 9, amount: 1090 })] });
    const result = applyProposals(data, [{ key: 'exp:e1', kind: 'exp', ref: 'e1', cat: 'Marketing', vat: 21 }]);
    assert.deepEqual(result, { changed: 1, booked: 0, skipped: 0 });
    assert.equal(data.entries[0].cat, 'Marketing');
    assert.equal(data.entries[0].vatRate, 9);
    assert.equal(data.entries[0].amount, 1090);
    valid(data);
  });
  test('a payment is booked as an expense with exactly the bank amount, and linked', () => {
    const data = dataWith({ bankLines: [line({ amount: -12100 })] });
    const result = applyProposals(data, [{ key: 'bank:b1', kind: 'bank', ref: 'b1', cat: 'Software en abonnementen', vat: 9 }]);
    assert.deepEqual(result, { changed: 0, booked: 1, skipped: 0 });
    const entry = data.entries[0];
    assert.equal(entry.amount, 12100);
    assert.equal(entry.cat, 'Software en abonnementen');
    assert.equal(entry.vatRate, 9);
    assert.equal(data.bankLines[0].status, 'linked');
    assert.deepEqual(data.bankLines[0].entryIds, [entry.id]);
    valid(data);
  });
  test('what changed in the meantime is skipped, never overwritten', () => {
    const data = dataWith({
      entries: [expense({ id: 'e1', cat: 'Verzekeringen' })],
      bankLines: [line({ id: 'b1', status: 'other', note: 'x' }), line({ id: 'b2', amount: 500 })],
    });
    const result = applyProposals(data, [
      { key: 'exp:e1', kind: 'exp', ref: 'e1', cat: 'Marketing', vat: 21 }, // set by hand since
      { key: 'exp:gone', kind: 'exp', ref: 'gone', cat: 'Marketing', vat: 21 },
      { key: 'bank:b1', kind: 'bank', ref: 'b1', cat: 'Marketing', vat: 21 }, // explained since
      { key: 'bank:b2', kind: 'bank', ref: 'b2', cat: 'Marketing', vat: 21 }, // money coming in
      { key: 'bank:zz', kind: 'bank', ref: 'zz', cat: 'Marketing', vat: 21 },
    ]);
    assert.deepEqual(result, { changed: 0, booked: 0, skipped: 5 });
    assert.equal(data.entries.length, 1);
    assert.equal(data.entries[0].cat, 'Verzekeringen');
  });
  test('a soort that does not exist is refused, and an odd rate falls back to 21', () => {
    const data = dataWith({ entries: [expense({ id: 'e1', cat: 'Overig' })], bankLines: [line()] });
    assert.deepEqual(applyProposals(data, [{ key: 'exp:e1', kind: 'exp', ref: 'e1', cat: 'Verzinsel', vat: 21 }]), { changed: 0, booked: 0, skipped: 1 });
    applyProposals(data, [{ key: 'bank:b1', kind: 'bank', ref: 'b1', cat: 'Marketing', vat: 12 }]);
    assert.equal(data.entries.at(-1).vatRate, 21);
  });
  test('the soorten of an enabled module are allowed', () => {
    const data = dataWith({ entries: [expense({ id: 'e1', cat: 'Overig' })] });
    data.company.modules.webshop = true;
    const extra = categoriesFor(data, BASE_CATEGORIES).find((c) => !BASE_CATEGORIES.includes(c));
    assert.ok(extra, 'the webshop module adds a soort');
    assert.equal(applyProposals(data, [{ key: 'exp:e1', kind: 'exp', ref: 'e1', cat: extra, vat: 21 }]).changed, 1);
  });
});

describe('the figures for a question', () => {
  test('they come from Lumika\'s own calculation', () => {
    const data = dataWith({
      entries: [
        sale({ id: 's1', amount: 10000, vatRate: 21, date: '2026-02-01', status: 'paid', due: '' }),
        sale({ id: 's2', amount: 20000, vatRate: 21, date: '2026-08-01', due: '2026-08-15' }),
        expense({ id: 'e1', amount: 12100, vatRate: 21, cat: 'Marketing', date: '2026-02-03' }),
        expense({ id: 'e2', amount: 6050, vatRate: 21, cat: 'Overig', date: '2026-08-05', status: 'open', receipt: false }),
      ],
      bankLines: [line()],
    });
    const calc = calcYear(data, 2026, { kor: false });
    const facts = buildFacts({ data, calc, kor: false, year: 2026, today: '2026-11-08' });
    const text = facts.join('\n').replace(/\u00a0/g, ' ');
    assert.ok(text.includes('Omzet 2026 (zonder btw): € 300,00'), text);
    assert.ok(text.includes('Kosten 2026'), text);
    assert.ok(text.includes('Kwartaal 3: omzet € 200,00'), text);
    assert.ok(text.includes('Openstaande verkopen (alle jaren): 1'), text);
    assert.ok(text.includes('waarvan 1 te laat'), text);
    assert.ok(text.includes('Uitgaven die nog betaald moeten worden (alle jaren): 1'), text);
    assert.ok(text.includes('zonder bon of factuur: 1'), text);
    assert.ok(text.includes('Bankregels (alle jaren) zonder koppeling: 1'), text);
    assert.ok(text.includes('Marketing'), text);
  });
  test('under the KOR there are no btw lines', () => {
    const data = dataWith({ entries: [sale({ id: 's1' })] });
    const calc = calcYear(data, 2026, { kor: true });
    const text = buildFacts({ data, calc, kor: true, year: 2026, today: '2026-11-08' }).join('\n');
    assert.ok(text.includes('KOR): ja'));
    assert.ok(!text.includes('Btw te betalen'), text);
  });
  test('the question prompt puts the figures first and tells the model not to calculate', () => {
    const { system, user } = buildQuestionPrompt('  Wat is mijn winst? ', ['Winst 2026: € 1,00.']);
    assert.ok(user.startsWith('Cijfers:\nWinst 2026'));
    assert.ok(user.endsWith('Vraag: Wat is mijn winst?'));
    assert.ok(/Reken niet zelf/.test(system));
  });
});
