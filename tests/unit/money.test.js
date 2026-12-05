import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { formatMoney, formatPlain, parseMoney, percentOf, roundHalfAway, toInputValue, vatInGross, vatOnNet } from '../../src/js/core/money.js';

describe('parseMoney', () => {
  const valid = [
    ['1.234,56', 123456],
    ['49.95', 4995],
    ['1.500', 150000],
    ['1500', 150000],
    ['12,5', 1250],
    ['12,', 1200],
    ['-2,50', -250],
    ['+7', 700],
    ['€ 36', 3600],
    ['1.5', 150],
    ['0,05', 5],
    ['1.234.567,89', 123456789],
  ];
  for (const [input, cents] of valid) {
    test(`"${input}" is ${cents} cents`, () => assert.equal(parseMoney(input), cents));
  }

  const invalid = ['', '   ', 'abc', '1,234,56', '12,345', '1.5000', '.5', '5.', '1.50.0', '--3', '1e5', '99999999999999999', null, undefined];
  for (const input of invalid) {
    test(`${JSON.stringify(input)} is rejected`, () => assert.ok(Number.isNaN(parseMoney(input))));
  }

  test('zero is positive zero', () => assert.ok(Object.is(parseMoney('-0,00'), 0)));
});

describe('rounding', () => {
  test('rounds half away from zero', () => {
    assert.equal(roundHalfAway(2.5), 3);
    assert.equal(roundHalfAway(-2.5), -3);
    assert.equal(roundHalfAway(0.5), 1);
    assert.equal(roundHalfAway(2.4), 2);
  });
  test('never returns negative zero', () => {
    assert.ok(Object.is(roundHalfAway(-0.4), 0));
    assert.ok(!formatMoney(-0).includes('-'));
  });
  test('percentOf rounds to whole cents', () => assert.equal(percentOf(1005, 50), 503));
});

describe('btw amounts', () => {
  test('btw on a net amount', () => {
    assert.equal(vatOnNet(1000, 21), 210);
    assert.equal(vatOnNet(4995, 21), 1049); // 1048,95 rounds up
    assert.equal(vatOnNet(1000, 0), 0);
  });
  test('btw inside a gross amount', () => {
    assert.equal(vatInGross(12100, 21), 2100);
    assert.equal(vatInGross(100, 21), 17);
    assert.equal(vatInGross(1000, 9), 83);
    assert.equal(vatInGross(1000, 0), 0);
  });
  test('a credit note rounds symmetrically', () => {
    assert.equal(vatInGross(-100, 21), -17);
    assert.equal(vatOnNet(-4995, 21), -1049);
  });
});

describe('formatting', () => {
  test('toInputValue', () => {
    assert.equal(toInputValue(123456), '1234,56');
    assert.equal(toInputValue(5), '0,05');
    assert.equal(toInputValue(-250), '-2,50');
    assert.equal(toInputValue(0), '0,00');
  });
  test('toInputValue and parseMoney are inverse', () => {
    for (const cents of [0, 1, 99, 100, 123456, -5, -100000]) assert.equal(parseMoney(toInputValue(cents)), cents);
  });
});

describe('formatPlain', () => {
  test('two decimals, Dutch separators, no currency sign', () => {
    assert.equal(formatPlain(123456), '1.234,56');
    assert.equal(formatPlain(5), '0,05');
    assert.equal(formatPlain(-250), '-2,50');
    assert.equal(formatPlain(0), '0,00');
  });
});
