/**
 * Smart Spend — Recurring Payments & Recurring Income Service (BUILD 2 Hardened)
 * Added idempotent recurring posting (`postRecurringIdempotent`) so the same cycle cannot be double-posted.
 */

import { parseMoneyToMinor, serializeMinor, deserializeMinor, addMoney } from '../core/money.mjs';
import { assertCivilDate, diffDays, addDays } from '../core/civil-date.mjs';
import { generateId } from '../core/ids.mjs';
import { sanitizeText } from '../core/validation.mjs';
import { ValidationError } from '../core/errors.mjs';

export const FREQUENCIES = Object.freeze(['weekly', 'monthly', 'yearly']);

export function createRecurringRecord(accountId, input, currency = 'UZS') {
  const title = sanitizeText(input.title, 80, 'recurring title');
  if (!title) throw new ValidationError('Recurring item title is required');
  const type = input.type === 'income' ? 'income' : 'expense';
  const frequency = FREQUENCIES.includes(input.frequency) ? input.frequency : 'monthly';
  const amountMinor = parseMoneyToMinor(input.amount, currency, { allowZero: false, allowNegative: false });
  const nextDueDate = assertCivilDate(input.nextDueDate, 'nextDueDate');

  return {
    id: generateId('rec'),
    accountId,
    title,
    type,
    category: sanitizeText(input.category || (type === 'income' ? 'stipend' : 'subscriptions'), 50, 'category'),
    walletId: input.walletId || null,
    currency,
    amountMinor: serializeMinor(amountMinor),
    frequency,
    nextDueDate,
    active: true,
    createdAt: new Date().toISOString(),
  };
}

export function advanceRecurringDate(civilDate, frequency) {
  assertCivilDate(civilDate);
  if (frequency === 'weekly') return addDays(civilDate, 7);
  if (frequency === 'yearly') {
    const [y, m, d] = civilDate.split('-').map(Number);
    return `${y + 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, 28)).padStart(2, '0')}`;
  }
  const [y, m, d] = civilDate.split('-').map(Number);
  const nextMonth = m === 12 ? 1 : m + 1;
  const nextYear = m === 12 ? y + 1 : y;
  const maxDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(Math.min(d, maxDay)).padStart(2, '0')}`;
}

export function buildRecurringIdempotencyKey(recurringId, cycleDate) {
  assertCivilDate(cycleDate, 'cycleDate');
  return `rec:${recurringId}:${cycleDate}`;
}

/**
 * Posts a recurring payment for a given cycleDate idempotently.
 * Calling it twice for the same (recurringId, cycleDate) replays the existing transaction without double-charging.
 */
export async function postRecurringIdempotent(ledgerEngine, accountId, recurringItem, walletId, cycleDate) {
  if (!recurringItem || recurringItem.accountId !== accountId) {
    throw new ValidationError('Recurring item not found in account');
  }
  const targetWalletId = walletId || recurringItem.walletId;
  if (!targetWalletId) {
    throw new ValidationError('Target walletId is required to post recurring item');
  }
  const idempotencyKey = buildRecurringIdempotencyKey(recurringItem.id, cycleDate);
  return ledgerEngine.addTransaction(
    accountId,
    {
      type: recurringItem.type,
      walletId: targetWalletId,
      amount: deserializeMinor(recurringItem.amountMinor),
      civilDate: cycleDate,
      category: recurringItem.category,
      merchant: recurringItem.title,
      note: `Takroriy (${recurringItem.frequency})`,
      idempotencyKey,
      source: 'recurring',
    },
    { allowDuplicate: true }
  );
}

export function getUpcomingRecurring(items, todayCivilDate, horizonDays = 14) {
  return items
    .filter((i) => i.active)
    .map((item) => {
      const daysUntil = diffDays(todayCivilDate, item.nextDueDate);
      return { ...item, daysUntil, overdue: daysUntil < 0 };
    })
    .filter((i) => i.daysUntil <= horizonDays)
    .sort((a, b) => a.daysUntil - b.daysUntil);
}

export function computeMonthlyRecurringLoad(items) {
  let expenseMinor = 0n;
  let incomeMinor = 0n;
  for (const item of items) {
    if (!item.active) continue;
    const amt = deserializeMinor(item.amountMinor);
    const monthlyEquiv =
      item.frequency === 'weekly' ? amt * 4n : item.frequency === 'yearly' ? amt / 12n : amt;
    if (item.type === 'income') incomeMinor = addMoney(incomeMinor, monthlyEquiv);
    else expenseMinor = addMoney(expenseMinor, monthlyEquiv);
  }
  return { expenseMinor, incomeMinor };
}
