/**
 * Smart Spend — Budget Management Engine
 * Supports:
 * - Manual daily limit (editable default sample: 16,000 UZS)
 * - Weekly budget & Monthly budget
 * - Category limits
 * - Adaptive daily budget (remaining monthly budget / remaining days)
 * - Budget calendar (day-by-day spend vs limit)
 * - Over-limit warnings (NEVER blocks recording real expenses)
 */

import {
  addMoney,
  subMoney,
  divideMoneyFloor,
  deserializeMinor,
  serializeMinor,
  parseMoneyToMinor,
  percentOf,
} from '../core/money.mjs';
import {
  getMonthKey,
  getDaysInMonth,
  getDaysRemainingInMonth,
  getIsoWeekRange,
  assertCivilDate,
} from '../core/civil-date.mjs';
import { summarizeCashflow, groupExpensesByCategory } from '../transactions/transaction-service.mjs';

export const DEFAULT_DAILY_LIMIT_UZS = 16000n;

export function createDefaultBudgetConfig(accountId, currency = 'UZS') {
  return {
    id: `bdg_${accountId}`,
    accountId,
    currency,
    manualDailyLimitMinor: serializeMinor(currency === 'UZS' ? DEFAULT_DAILY_LIMIT_UZS : 1000n),
    weeklyLimitMinor: serializeMinor(currency === 'UZS' ? 120000n : 7000n),
    monthlyLimitMinor: serializeMinor(currency === 'UZS' ? 500000n : 30000n),
    adaptiveEnabled: true,
    categoryLimits: {
      food: serializeMinor(currency === 'UZS' ? 220000n : 12000n),
      transport: serializeMinor(currency === 'UZS' ? 80000n : 5000n),
      education: serializeMinor(currency === 'UZS' ? 100000n : 6000n),
    },
    updatedAt: new Date().toISOString(),
  };
}

export function evaluateBudgetStatus(budgetConfig, transactions, todayCivilDate) {
  assertCivilDate(todayCivilDate);
  const monthKey = getMonthKey(todayCivilDate);
  const [year, month] = monthKey.split('-').map(Number);
  const daysInMonth = getDaysInMonth(year, month);
  const daysRemaining = getDaysRemainingInMonth(todayCivilDate);
  const weekRange = getIsoWeekRange(todayCivilDate);

  const monthStart = `${monthKey}-01`;
  const monthEnd = `${monthKey}-${String(daysInMonth).padStart(2, '0')}`;

  const todayFlow = summarizeCashflow(transactions, { dateFrom: todayCivilDate, dateTo: todayCivilDate });
  const weekFlow = summarizeCashflow(transactions, { dateFrom: weekRange.start, dateTo: weekRange.end });
  const monthFlow = summarizeCashflow(transactions, { dateFrom: monthStart, dateTo: monthEnd });

  const manualDailyMinor = deserializeMinor(budgetConfig.manualDailyLimitMinor);
  const weeklyLimitMinor = deserializeMinor(budgetConfig.weeklyLimitMinor);
  const monthlyLimitMinor = deserializeMinor(budgetConfig.monthlyLimitMinor);

  const monthRemainingMinor = subMoney(monthlyLimitMinor, monthFlow.expenseMinor);
  const adaptiveDailyMinor =
    monthRemainingMinor > 0n
      ? divideMoneyFloor(monthRemainingMinor, daysRemaining)
      : 0n;

  const activeDailyLimitMinor = budgetConfig.adaptiveEnabled && adaptiveDailyMinor > 0n
    ? (adaptiveDailyMinor < manualDailyMinor ? adaptiveDailyMinor : manualDailyMinor)
    : manualDailyMinor;

  const todayRemainingMinor = subMoney(activeDailyLimitMinor, todayFlow.expenseMinor);
  const isOverDailyLimit = todayFlow.expenseMinor > activeDailyLimitMinor;
  const isOverWeeklyLimit = weekFlow.expenseMinor > weeklyLimitMinor;
  const isOverMonthlyLimit = monthFlow.expenseMinor > monthlyLimitMinor;

  // Category limits breakdown
  const catSpend = groupExpensesByCategory(transactions, { dateFrom: monthStart, dateTo: monthEnd });
  const catSpendMap = new Map(catSpend.map((c) => [c.category, c.totalMinor]));
  const categoryStatuses = Object.entries(budgetConfig.categoryLimits || {}).map(([cat, limitStr]) => {
    const limitMinor = deserializeMinor(limitStr);
    const spentMinor = catSpendMap.get(cat) || 0n;
    return {
      category: cat,
      limitMinor,
      spentMinor,
      remainingMinor: subMoney(limitMinor, spentMinor),
      percentUsed: percentOf(spentMinor, limitMinor),
      overLimit: spentMinor > limitMinor,
    };
  });

  // Budget calendar for the active month
  const dailyMap = new Map();
  for (const tx of transactions) {
    if (tx.status === 'voided' || tx.type !== 'expense') continue;
    if (tx.civilDate < monthStart || tx.civilDate > monthEnd) continue;
    const prev = dailyMap.get(tx.civilDate) || 0n;
    dailyMap.set(tx.civilDate, addMoney(prev, deserializeMinor(tx.amountMinor)));
  }

  const calendar = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const cDate = `${monthKey}-${String(d).padStart(2, '0')}`;
    const spent = dailyMap.get(cDate) || 0n;
    let status = 'idle';
    if (cDate <= todayCivilDate) {
      if (spent === 0n) status = 'zero_spend';
      else if (spent <= manualDailyMinor) status = 'within_limit';
      else status = 'over_limit';
    }
    calendar.push({
      civilDate: cDate,
      day: d,
      spentMinor: spent,
      limitMinor: manualDailyMinor,
      status,
    });
  }

  return {
    todayCivilDate,
    daysRemaining,
    manualDailyMinor,
    adaptiveDailyMinor,
    activeDailyLimitMinor,
    todaySpentMinor: todayFlow.expenseMinor,
    todayRemainingMinor,
    todayPercentUsed: percentOf(todayFlow.expenseMinor, activeDailyLimitMinor),
    isOverDailyLimit,
    weeklyLimitMinor,
    weeklySpentMinor: weekFlow.expenseMinor,
    weeklyPercentUsed: percentOf(weekFlow.expenseMinor, weeklyLimitMinor),
    isOverWeeklyLimit,
    monthlyLimitMinor,
    monthlySpentMinor: monthFlow.expenseMinor,
    monthRemainingMinor,
    monthlyPercentUsed: percentOf(monthFlow.expenseMinor, monthlyLimitMinor),
    isOverMonthlyLimit,
    categoryStatuses,
    calendar,
  };
}

export function updateBudgetValues(currentConfig, updates) {
  const currency = currentConfig.currency || 'UZS';
  const next = { ...currentConfig };
  if (updates.manualDailyLimit !== undefined) {
    next.manualDailyLimitMinor = serializeMinor(
      parseMoneyToMinor(updates.manualDailyLimit, currency, { allowZero: false, allowNegative: false })
    );
  }
  if (updates.weeklyLimit !== undefined) {
    next.weeklyLimitMinor = serializeMinor(
      parseMoneyToMinor(updates.weeklyLimit, currency, { allowZero: false, allowNegative: false })
    );
  }
  if (updates.monthlyLimit !== undefined) {
    next.monthlyLimitMinor = serializeMinor(
      parseMoneyToMinor(updates.monthlyLimit, currency, { allowZero: false, allowNegative: false })
    );
  }
  if (updates.adaptiveEnabled !== undefined) {
    next.adaptiveEnabled = Boolean(updates.adaptiveEnabled);
  }
  next.updatedAt = new Date().toISOString();
  return next;
}
