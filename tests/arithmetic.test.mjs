import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseMoneyToMinor,
  addMoney,
  subMoney,
  divideMoneyFloor,
  formatMoney,
  MAX_SAFE_MINOR,
} from '../src/core/money.mjs';
import { toCivilDate, isValidCivilDate, getDaysRemainingInMonth, getIsoWeekRange } from '../src/core/civil-date.mjs';
import { ValidationError, OverflowError } from '../src/core/errors.mjs';

test('BigInt arithmetic avoids IEEE-754 float drift for USD/UZS', () => {
  const a = parseMoneyToMinor('0.10', 'USD');
  const b = parseMoneyToMinor('0.20', 'USD');
  assert.equal(addMoney(a, b), 30n);
  assert.equal(formatMoney(addMoney(a, b), 'USD'), '$0.30');

  const uzs = parseMoneyToMinor('16 000', 'UZS');
  assert.equal(uzs, 16000n);
  assert.equal(formatMoney(uzs, 'UZS'), "16 000 so'm");
  assert.equal(formatMoney(uzs, 'UZS', { masked: true }), "•••••• so'm");
});

test('Rejects zero, negative, NaN, Infinity, malformed strings, and fractional UZS', () => {
  assert.throws(() => parseMoneyToMinor('0', 'UZS'), ValidationError);
  assert.throws(() => parseMoneyToMinor('-5000', 'UZS'), ValidationError);
  assert.throws(() => parseMoneyToMinor(NaN, 'UZS'), ValidationError);
  assert.throws(() => parseMoneyToMinor(Infinity, 'UZS'), ValidationError);
  assert.throws(() => parseMoneyToMinor('abc123', 'UZS'), ValidationError);
  assert.throws(() => parseMoneyToMinor('16000.50', 'UZS'), ValidationError);
  assert.throws(() => parseMoneyToMinor('12.345', 'USD'), ValidationError);
});

test('Overflow protection blocks amounts above MAX_SAFE_MINOR', () => {
  assert.throws(() => addMoney(MAX_SAFE_MINOR, 1n), OverflowError);
  assert.throws(() => subMoney(-MAX_SAFE_MINOR, 1n), OverflowError);
  assert.throws(() => parseMoneyToMinor('99999999999999999999', 'UZS'), OverflowError);
});

test('Safe integer floor division for daily budget', () => {
  assert.equal(divideMoneyFloor(100000n, 3), 33333n);
  assert.throws(() => divideMoneyFloor(100000n, 0), ValidationError);
});

test('Civil date consistency across UTC midnight boundary in Asia/Tashkent (UTC+5)', () => {
  // 2026-05-10 21:30 UTC is 2026-05-11 02:30 in Tashkent
  const utcLate = new Date('2026-05-10T21:30:00Z');
  assert.equal(toCivilDate(utcLate, 'Asia/Tashkent'), '2026-05-11');
  assert.equal(toCivilDate(utcLate, 'UTC'), '2026-05-10');

  assert.equal(isValidCivilDate('2026-02-28'), true);
  assert.equal(isValidCivilDate('2026-02-29'), false); // 2026 is not a leap year
  assert.equal(getDaysRemainingInMonth('2026-05-31'), 1);

  const week = getIsoWeekRange('2026-05-10'); // Sunday
  assert.equal(week.start, '2026-05-04');
  assert.equal(week.end, '2026-05-10');
});
