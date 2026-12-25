/**
 * Smart Spend — Debt & Nasiya Management Service
 * Supports: Lent (berilgan), Borrowed (olingan), Nasiya, partial payments, payment history, due dates.
 */

import {
  addMoney,
  subMoney,
  deserializeMinor,
  serializeMinor,
  parseMoneyToMinor,
  percentOf,
} from '../core/money.mjs';
import { assertCivilDate, diffDays } from '../core/civil-date.mjs';
import { generateId } from '../core/ids.mjs';
import { sanitizeText, DEBT_DIRECTIONS } from '../core/validation.mjs';
import { ValidationError } from '../core/errors.mjs';

export function createDebtRecord(accountId, input, currency = 'UZS') {
  const counterparty = sanitizeText(input.counterparty, 80, 'counterparty');
  if (!counterparty) throw new ValidationError('Counterparty name is required');
  if (!DEBT_DIRECTIONS.includes(input.direction)) {
    throw new ValidationError(`Invalid debt direction: ${input.direction}`);
  }
  const principalMinor = parseMoneyToMinor(input.principalAmount, currency, {
    allowZero: false,
    allowNegative: false,
  });
  const dueDate = input.dueDate ? assertCivilDate(input.dueDate, 'dueDate') : null;

  return {
    id: generateId('dbt'),
    accountId,
    direction: input.direction, // 'lent' | 'borrowed' | 'nasiya'
    counterparty,
    currency,
    principalMinor: serializeMinor(principalMinor),
    paidMinor: '0',
    dueDate,
    note: sanitizeText(input.note || '', 160, 'note'),
    status: 'active', // 'active' | 'settled'
    payments: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Records a partial or full payment against a debt, preventing overpayment.
 */
export function applyDebtPayment(debt, amountInput, civilDate, note = '') {
  assertCivilDate(civilDate, 'paymentDate');
  const payAmt = parseMoneyToMinor(amountInput, debt.currency || 'UZS', {
    allowZero: false,
    allowNegative: false,
  });
  const principal = deserializeMinor(debt.principalMinor);
  const alreadyPaid = deserializeMinor(debt.paidMinor);
  const remaining = subMoney(principal, alreadyPaid);

  if (payAmt > remaining) {
    throw new ValidationError('Payment amount exceeds remaining debt balance');
  }

  const nextPaid = addMoney(alreadyPaid, payAmt);
  const isSettled = nextPaid === principal;
  const paymentEntry = {
    id: generateId('dpay'),
    amountMinor: serializeMinor(payAmt),
    civilDate,
    note: sanitizeText(note, 120, 'payment note'),
    recordedAt: new Date().toISOString(),
  };

  return {
    ...debt,
    paidMinor: serializeMinor(nextPaid),
    status: isSettled ? 'settled' : 'active',
    payments: [...(debt.payments || []), paymentEntry],
    updatedAt: new Date().toISOString(),
  };
}

export function summarizeDebts(debts, todayCivilDate) {
  let totalLentRemaining = 0n;
  let totalBorrowedRemaining = 0n;
  let totalNasiyaRemaining = 0n;
  const upcomingReminders = [];

  for (const d of debts) {
    const principal = deserializeMinor(d.principalMinor);
    const paid = deserializeMinor(d.paidMinor);
    const remaining = subMoney(principal, paid);
    if (remaining <= 0n) continue;

    if (d.direction === 'lent') totalLentRemaining = addMoney(totalLentRemaining, remaining);
    else if (d.direction === 'borrowed') totalBorrowedRemaining = addMoney(totalBorrowedRemaining, remaining);
    else if (d.direction === 'nasiya') totalNasiyaRemaining = addMoney(totalNasiyaRemaining, remaining);

    if (d.dueDate) {
      const daysUntilDue = diffDays(todayCivilDate, d.dueDate);
      if (daysUntilDue <= 7) {
        upcomingReminders.push({
          debtId: d.id,
          counterparty: d.counterparty,
          direction: d.direction,
          remainingMinor: remaining,
          dueDate: d.dueDate,
          daysUntilDue,
          overdue: daysUntilDue < 0,
        });
      }
    }
  }

  return {
    totalLentRemaining,
    totalBorrowedRemaining,
    totalNasiyaRemaining,
    netDebtPositionMinor: subMoney(totalLentRemaining, addMoney(totalBorrowedRemaining, totalNasiyaRemaining)),
    upcomingReminders: upcomingReminders.sort((a, b) => a.daysUntilDue - b.daysUntilDue),
  };
}

export function getDebtProgress(debt) {
  const principal = deserializeMinor(debt.principalMinor);
  const paid = deserializeMinor(debt.paidMinor);
  return {
    principal,
    paid,
    remaining: subMoney(principal, paid),
    percentPaid: percentOf(paid, principal),
  };
}
