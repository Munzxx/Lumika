import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildCsv, csvMoney, csvQuantity, csvText } from '../../src/js/domain/csv.js';

describe('csv', () => {
  test('plain text stays plain', () => assert.equal(csvText('Shopify'), 'Shopify'));
  test('semicolons, quotes and line breaks are quoted', () => {
    assert.equal(csvText('a;b'), '"a;b"');
    assert.equal(csvText('zeg "hoi"'), '"zeg ""hoi"""');
    assert.equal(csvText('a\nb'), '"a\nb"');
  });
  test('cells that start like a formula are defused', () => {
    for (const text of ['=1+1', '+31612345678', '-cmd', '@SUM(A1)', '\tx']) assert.ok(csvText(text).startsWith("'"), text);
    assert.equal(csvText('=HYPERLINK("x";"y")'), `"'=HYPERLINK(""x"";""y"")"`);
  });
  test('money has two decimals', () => {
    assert.equal(csvMoney(3600), '36,00');
    assert.equal(csvMoney(-250), '-2,50');
  });
  test('quantities drop empty decimals', () => {
    assert.equal(csvQuantity(150), '1,5');
    assert.equal(csvQuantity(12000), '120');
    assert.equal(csvQuantity(125), '1,25');
    assert.equal(csvQuantity(5), '0,05');
  });
  test('the file starts with a byte order mark and uses Windows line breaks', () => {
    const text = buildCsv([['a', 'b'], ['c', 'd']]);
    assert.ok(text.startsWith('﻿'));
    assert.equal(text, '﻿a;b\r\nc;d');
  });
});
