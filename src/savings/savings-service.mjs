/**
 * Smart Spend — Real Savings Goals & Emergency Fund Service
 * Strictly separates REAL savings balances from estimated Opportunity Cost savings.
 */

import {
  addMoney,
  subMoney,
  deserializeMinor,
  serializeMinor,
  parseMoneyToMinor,
  percentOf,
} from '../core/money.mjs';
import { addDays, assertCivilDate } from '../core/civil-date.mjs';
import { generateId } from '../core/ids.mjs';
import { sanitizeText } from '../core/validation.mjs';
import { ValidationError } from '../core/errors.mjs';

export function createSavingsGoalRecord(accountId, input, currency = 'UZS') {
  const name = sanitizeText(input.name, 80, 'goal name');
  if (!name) throw new ValidationError('Savings goal name is required');
  const targetMinor = parseMoneyToMinor(input.targetAmount, currency, { allowZero: false, allowNegative: false });
  const savedMinor = parseMoneyToMinor(input.savedAmount ?? '0', currency, { allowZero: true, allowNegative: false });

  return {
    id: generateId('sav'),
    accountId,
    name,
    currency,
    targetMinor: serializeMinor(targetMinor),
    savedMinor: serializeMinor(savedMinor),
    isEmergencyFund: Boolean(input.isEmergencyFund),
    autoRulePercent: Math.max(0, Math.min(50, Number(input.autoRulePercent || 0))),
    linkedWalletId: input.linkedWalletId || null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function contributeToGoalRecord(goal, amountInput) {
  const amt = parseMoneyToMinor(amountInput, goal.currency || 'UZS', { allowZero: false, allowNegative: false });
  const nextSaved = addMoney(deserializeMinor(goal.savedMinor), amt);
  return {
    ...goal,
    savedMinor: serializeMinor(nextSaved),
    updatedAt: new Date().toISOString(),
  };
}

export function evaluateSavingsGoal(goal, avgDailyContributionMinor, todayCivilDate) {
  assertCivilDate(todayCivilDate);
  const targetMinor = deserializeMinor(goal.targetMinor);
  const savedMinor = deserializeMinor(goal.savedMinor);
  const remainingMinor = targetMinor > savedMinor ? subMoney(targetMinor, savedMinor) : 0n;
  const percent = Math.min(100, percentOf(savedMinor, targetMinor));

  let projectedDate = null;
  let daysNeeded = null;
  if (remainingMinor === 0n) {
    projectedDate = todayCivilDate;
    daysNeeded = 0;
  } else if (avgDailyContributionMinor > 0n) {
    // Ceiling integer division
    const days = Number((remainingMinor + avgDailyContributionMinor - 1n) / avgDailyContributionMinor);
    daysNeeded = Math.min(days, 3650);
    projectedDate = addDays(todayCivilDate, daysNeeded);
  }

  return {
    ...goal,
    targetMinorBig: targetMinor,
    savedMinorBig: savedMinor,
    remainingMinorBig: remainingMinor,
    percent,
    daysNeeded,
    projectedDate,
  };
}

/**
 * Evaluates Emergency Fund coverage in months of essential expenses.
 */
export function evaluateEmergencyFund(goals, monthlyExpenseMinor) {
  const efGoals = goals.filter((g) => g.isEmergencyFund);
  let totalEfMinor = 0n;
  for (const g of efGoals) {
    totalEfMinor = addMoney(totalEfMinor, deserializeMinor(g.savedMinor));
  }
  const monthsCovered =
    monthlyExpenseMinor > 0n
      ? Number((totalEfMinor * 10n) / monthlyExpenseMinor) / 10
      : null;

  return {
    totalEmergencyFundMinor: totalEfMinor,
    monthsCovered,
    recommendedMonths: 3,
  };
}
