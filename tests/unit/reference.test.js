import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { formatReference, isValidReference, paymentReference } from '../../src/js/domain/reference.js';

describe('structured payment reference (ISO 11649)', () => {
  test('matches the example of the standard', () => {
    assert.equal(paymentReference('539007547034'), 'RF18539007547034');
    assert.equal(formatReference('RF18539007547034'), 'RF18 5390 0754 7034');
  });
  test('is made from an invoice number, ignoring dashes and case', () => {
    assert.equal(paymentReference('2026-0026'), 'RF3520260026');
    assert.equal(paymentReference('f-2026/7'), paymentReference('F20267'));
  });
  test('the check digits are right for all kinds of numbers', () => {
    for (const number of ['1', '0001', '2026-0001', 'INV-2026-12345', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789']) {
      assert.equal(isValidReference(paymentReference(number)), true, number);
    }
  });
  test('uses at most the last 21 characters', () => {
    const reference = paymentReference('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
    assert.equal(reference.length, 4 + 21);
    assert.ok(reference.endsWith('FGHIJKLMNOPQRSTUVWXYZ0123456789'.slice(-21)));
  });
  test('a number without letters or digits has no reference', () => {
    assert.equal(paymentReference('---'), '');
    assert.equal(paymentReference(''), '');
    assert.equal(paymentReference(undefined), '');
  });
  test('a wrong check digit or shape is not valid', () => {
    assert.equal(isValidReference('RF19 5390 0754 7034'), false);
    assert.equal(isValidReference('RF1'), false);
    assert.equal(isValidReference('XX18539007547034'), false);
    assert.equal(isValidReference(''), false);
    assert.equal(isValidReference('RF18 5390 0754 7034'), true);
  });
});
