/**
 * Smart Spend — Deterministic Smart Intelligence Engine
 *
 * Principles:
 * - 100% deterministic mathematics; AI is NEVER an authoritative calculation source.
 * - Opportunity Cost estimates are strictly flagged `isRealBalance: false` and never added to wallets.
 * - Financial Health Score uses a transparent component formula, returns N/A on insufficient data,
 *   never unfairly penalizes low-income users for income size, and is NOT a credit score or financial advice.
 */

import { addMoney, subMoney, deserializeMinor, percentOf } from '../core/money.mjs';
import { getMonthKey, getDaysInMonth, assertCivilDate } from '../core/civil-date.mjs';
import { summarizeCashflow, groupExpensesByCategory } from '../transactions/transaction-service.mjs';

export const UZ_MERCHANT_RULES = Object.freeze([
  { pattern: /korzinka|havas|makro|baraka|bi1|assorti|supermarket|bozor|osh|lavash|evos|oqtepa|max\s?way|kfc|feed\s?up|bellissimo|choyxona|kafe|non/i, category: 'food', merchant: 'Oziq-ovqat / Ovqatlanish' },
  { pattern: /yandex\s?go|atto|metro|avtobus|taksi|taxi|my\s?taxi|uzairways|temir\s?yo'?l|benzin|metan|ung\s?petro/i, category: 'transport', merchant: 'Transport' },
  { pattern: /universitet|adu|kitob|kurs|ielts|kontrakt|daftar|kantselyariya|edu|udemy|coursera/i, category: 'education', merchant: "Ta'lim" },
  { pattern: /beeline|ucell|mobiuz|uzmobile|uztelecom|sarkor|turon|paynet|kommunal|elektr|gaz|suv|issiq\s?suv/i, category: 'utilities', merchant: 'Aloqa va kommunal' },
  { pattern: /ijara|kvartira|arenda|yotoqxona/i, category: 'housing', merchant: 'Ijara' },
  { pattern: /uzum\s?market|olx|texnomart|mediapark|ishonch|kiyim|zoodmall/i, category: 'shopping', merchant: 'Xaridlar' },
  { pattern: /dorixona|apteka|shifoxona|klinika|tish|med|analiz/i, category: 'health', merchant: 'Salomatlik' },
  { pattern: /spotify|netflix|youtube|telegram\s?premium|icloud|chatgpt|gemini|yandex\s?plus/i, category: 'subscriptions', merchant: 'Obunalar' },
  { pattern: /kino|teatr|park|bouling|o'yin|playstation/i, category: 'entertainment', merchant: "Ko'ngilochar" },
  { pattern: /stipendiya|grant/i, category: 'stipend', merchant: 'Stipendiya' },
  { pattern: /maosh|oylik|avans|ish\s?haqi|salary/i, category: 'salary', merchant: 'Maosh' },
]);

/**
 * Deterministic Uzbekistan merchant recognition & category suggestion.
 */
export function smartCategorize(text, txType = 'expense') {
  const raw = String(text || '').trim();
  if (!raw) {
    return { category: txType === 'income' ? 'salary' : 'other', matchedMerchant: null, confidence: 'low' };
  }
  const orderedRules = txType === 'income'
    ? [...UZ_MERCHANT_RULES].sort((a, b) => (['stipend', 'salary'].includes(b.category) ? 1 : 0) - (['stipend', 'salary'].includes(a.category) ? 1 : 0))
    : UZ_MERCHANT_RULES;
  for (const rule of orderedRules) {
    if (rule.pattern.test(raw)) {
      return {
        category: rule.category,
        matchedMerchant: rule.merchant,
        confidence: 'high',
      };
    }
  }
  return {
    category: txType === 'income' ? 'other' : 'other',
    matchedMerchant: null,
    confidence: 'low',
  };
}

/**
 * Monthly spending forecast based on current month daily pace.
 */
export function forecastMonthlySpending(transactions, todayCivilDate) {
  assertCivilDate(todayCivilDate);
  const monthKey = getMonthKey(todayCivilDate);
  const [y, m, dayOfMonth] = todayCivilDate.split('-').map(Number);
  const daysInMonth = getDaysInMonth(y, m);
  const monthStart = `${monthKey}-01`;

  const mtd = summarizeCashflow(transactions, { dateFrom: monthStart, dateTo: todayCivilDate });
  const elapsedDays = Math.max(1, dayOfMonth);
  const avgDailyMinor = mtd.expenseMinor / BigInt(elapsedDays);
  const projectedMonthExpenseMinor = avgDailyMinor * BigInt(daysInMonth);

  return {
    monthKey,
    elapsedDays,
    daysInMonth,
    mtdExpenseMinor: mtd.expenseMinor,
    avgDailyExpenseMinor: avgDailyMinor,
    projectedMonthExpenseMinor,
  };
}

/**
 * Pure deterministic What-if Simulator.
 * Computes projected monthly & annual savings from reducing daily/monthly discretionary spend.
 */
export function runWhatIfSimulation({
  currentMonthlyExpenseMinor,
  currentMonthlyIncomeMinor,
  dailyCutMinor = 0n,
  extraMonthlyIncomeMinor = 0n,
  months = 12,
}) {
  const monthlyCut = BigInt(dailyCutMinor) * 30n;
  const newMonthlyExpense = currentMonthlyExpenseMinor > monthlyCut
    ? subMoney(currentMonthlyExpenseMinor, monthlyCut)
    : 0n;
  const newMonthlyIncome = addMoney(currentMonthlyIncomeMinor, BigInt(extraMonthlyIncomeMinor));
  const baselineMonthlySurplus = subMoney(currentMonthlyIncomeMinor, currentMonthlyExpenseMinor);
  const simulatedMonthlySurplus = subMoney(newMonthlyIncome, newMonthlyExpense);
  const monthlyDelta = subMoney(simulatedMonthlySurplus, baselineMonthlySurplus);

  return {
    months,
    baselineMonthlySurplusMinor: baselineMonthlySurplus,
    simulatedMonthlySurplusMinor: simulatedMonthlySurplus,
    monthlyGainMinor: monthlyDelta,
    totalProjectedGainMinor: monthlyDelta * BigInt(months),
    isRealBalance: false,
  };
}

/**
 * Opportunity Cost Calculator (strictly isolated from real wallet/savings balances).
 */
export function calculateOpportunityCost(avoidedAmountMinor, annualYieldBps = 1800, years = 1) {
  const principal = BigInt(avoidedAmountMinor);
  // Simple deterministic compound approximation using integer basis points per year
  let projected = principal;
  for (let i = 0; i < years; i++) {
    projected = projected + (projected * BigInt(annualYieldBps)) / 10000n;
  }
  return {
    avoidedAmountMinor: principal,
    annualYieldPercent: annualYieldBps / 100,
    years,
    projectedValueMinor: projected,
    estimatedGrowthMinor: subMoney(projected, principal),
    isRealBalance: false,
    disclaimer: 'Taxminiy hisob-kitob; real balans yoki jamg\'armaga qo\'shilmaydi.',
  };
}

/**
 * Detects potential recurring subscriptions by finding merchants with >= 2 similar expenses.
 */
export function detectSubscriptions(transactions) {
  const active = transactions.filter((t) => t.status !== 'voided' && t.type === 'expense' && t.merchant);
  const byMerchant = new Map();
  for (const tx of active) {
    const key = tx.merchant.trim().toLowerCase();
    if (!byMerchant.has(key)) byMerchant.set(key, []);
    byMerchant.get(key).push(tx);
  }

  const detected = [];
  for (const [merchantKey, list] of byMerchant.entries()) {
    if (list.length < 2) continue;
    const amounts = list.map((t) => deserializeMinor(t.amountMinor));
    const first = amounts[0];
    const allSimilar = amounts.every((a) => {
      const diff = a > first ? a - first : first - a;
      return first > 0n && diff * 10n <= first; // within 10%
    });
    if (allSimilar) {
      detected.push({
        merchant: list[0].merchant,
        occurrences: list.length,
        typicalAmountMinor: first,
        lastDate: list.map((t) => t.civilDate).sort().pop(),
      });
    }
  }
  return detected;
}

/**
 * Detects unusually large expenses (> 2.5x median within same category, min 4 transactions).
 */
export function detectUnusualExpenses(transactions) {
  const expenses = transactions.filter((t) => t.status !== 'voided' && t.type === 'expense');
  const byCat = new Map();
  for (const tx of expenses) {
    if (!byCat.has(tx.category)) byCat.set(tx.category, []);
    byCat.get(tx.category).push(tx);
  }

  const alerts = [];
  for (const [category, list] of byCat.entries()) {
    if (list.length < 4) continue;
    const sortedAmts = list
      .map((t) => deserializeMinor(t.amountMinor))
      .sort((a, b) => (a > b ? 1 : a < b ? -1 : 0));
    const median = sortedAmts[Math.floor(sortedAmts.length / 2)];
    if (median <= 0n) continue;

    for (const tx of list) {
      const amt = deserializeMinor(tx.amountMinor);
      if (amt * 10n > median * 25n) {
        alerts.push({
          txId: tx.id,
          category,
          merchant: tx.merchant || tx.note || category,
          civilDate: tx.civilDate,
          amountMinor: amt,
          medianMinor: median,
        });
      }
    }
  }
  return alerts;
}

/**
 * Transparent Financial Health Score (0–100 or N/A).
 *
 * Fairness & Transparency rules:
 * - Requires at least 5 posted non-transfer transactions; otherwise returns N/A.
 * - Evaluates habits & ratios (budget discipline, savings consistency, debt burden vs liquidity,
 *   spending stability) — NEVER penalizes users for having a modest or student income.
 * - Explicitly labeled as informational self-tracking metric, NOT a credit score or financial advice.
 */
export function computeFinancialHealthScore({
  transactions,
  budgetStatus,
  walletSummary,
  debtSummary,
}) {
  const posted = transactions.filter(
    (t) => t.status !== 'voided' && (t.type === 'expense' || t.type === 'income')
  );

  if (posted.length < 5) {
    return {
      score: null,
      display: 'N/A',
      reason: 'Yetarli ma\'lumot yo\'q (kamida 5 ta daromad/xarajat yozuvi kerak).',
      components: [],
      disclaimer: 'Bu ko\'rsatkich kredit reytingi yoki professional moliyaviy maslahat emas.',
    };
  }

  // 1. Budget discipline (35 pts): staying within monthly budget
  let budgetPts = 35;
  if (budgetStatus.monthlyPercentUsed > 100) {
    const over = Math.min(50, budgetStatus.monthlyPercentUsed - 100);
    budgetPts = Math.max(5, Math.round(35 - over * 0.6));
  } else if (budgetStatus.monthlyPercentUsed > 85) {
    budgetPts = 28;
  }

  // 2. Savings discipline (25 pts): having real savings relative to total balance (habit-based, not absolute sum)
  const savingsShare = percentOf(walletSummary.realSavingsMinor, walletSummary.totalMinor);
  const savingsPts =
    savingsShare >= 20 ? 25 : savingsShare >= 10 ? 20 : savingsShare > 0 ? 14 : 6;

  // 3. Debt manageability (25 pts): borrowed + nasiya compared to total liquid+savings balance
  const totalOwed = addMoney(debtSummary.totalBorrowedRemaining, debtSummary.totalNasiyaRemaining);
  let debtPts = 25;
  if (totalOwed > 0n) {
    if (walletSummary.totalMinor <= 0n) {
      debtPts = 5;
    } else {
      const debtRatio = percentOf(totalOwed, walletSummary.totalMinor);
      debtPts = debtRatio <= 20 ? 22 : debtRatio <= 50 ? 15 : debtRatio <= 100 ? 10 : 5;
    }
  }

  // 4. Expense stability (15 pts): absence of frequent unusual spikes
  const unusual = detectUnusualExpenses(transactions);
  const stabilityPts = unusual.length === 0 ? 15 : unusual.length === 1 ? 11 : 7;

  const totalScore = Math.min(100, Math.max(0, budgetPts + savingsPts + debtPts + stabilityPts));

  return {
    score: totalScore,
    display: `${totalScore}/100`,
    reason: null,
    components: [
      { key: 'budget', labelUz: 'Budjet intizomi', points: budgetPts, maxPoints: 35 },
      { key: 'savings', labelUz: "Jamg'arma ulushi", points: savingsPts, maxPoints: 25 },
      { key: 'debt', labelUz: 'Qarz yuki nisbati', points: debtPts, maxPoints: 25 },
      { key: 'stability', labelUz: 'Xarajat barqarorligi', points: stabilityPts, maxPoints: 15 },
    ],
    disclaimer: 'Bu ko\'rsatkich kredit reytingi yoki professional moliyaviy maslahat emas.',
  };
}

/**
 * Generates deterministic, human-readable Financial Insights.
 */
export function generateFinancialInsights({
  transactions,
  budgetStatus,
  walletSummary,
  debtSummary,
  todayCivilDate,
}) {
  const insights = [];
  const forecast = forecastMonthlySpending(transactions, todayCivilDate);
  const byCat = groupExpensesByCategory(transactions, {
    dateFrom: `${getMonthKey(todayCivilDate)}-01`,
    dateTo: todayCivilDate,
  });

  if (budgetStatus.isOverDailyLimit) {
    insights.push({
      level: 'warning',
      code: 'OVER_DAILY_LIMIT',
      titleUz: 'Bugungi kunlik limitdan oshildi',
      detailUz: 'Xarajat saqlandi (bloklanmadi). Qolgan kunlar uchun adaptiv limit qayta hisoblandi.',
    });
  } else if (budgetStatus.todaySpentMinor === 0n) {
    insights.push({
      level: 'positive',
      code: 'ZERO_SPEND_TODAY',
      titleUz: 'Bugun xarajat qayd etilmadi',
      detailUz: "Kunlik qoldiqni xavfsiz tarzda jamg'armaga o'tkazishingiz mumkin.",
    });
  }

  if (byCat.length > 0 && budgetStatus.monthlySpentMinor > 0n) {
    const top = byCat[0];
    const pct = percentOf(top.totalMinor, budgetStatus.monthlySpentMinor);
    insights.push({
      level: 'info',
      code: 'TOP_CATEGORY',
      titleUz: `Eng katta xarajat toifasi: ${top.category} (${pct}%)`,
      detailUz: 'Oylik xarajatlaringizning asosiy qismi shu toifaga to\'g\'ri kelmoqda.',
    });
  }

  if (forecast.projectedMonthExpenseMinor > budgetStatus.monthlyLimitMinor) {
    insights.push({
      level: 'warning',
      code: 'FORECAST_OVER_BUDGET',
      titleUz: 'Oylik prognoz budjetdan yuqori',
      detailUz: 'Joriy kunlik sur\'at saqlansa, oy oxirida oylik limitdan oshish ehtimoli bor.',
    });
  }

  const subs = detectSubscriptions(transactions);
  if (subs.length > 0) {
    insights.push({
      level: 'info',
      code: 'SUBSCRIPTIONS_FOUND',
      titleUz: `${subs.length} ta takroriy to'lov / obuna aniqlandi`,
      detailUz: `Misol: ${subs[0].merchant}. Keraksiz obunalarni tekshirib chiqing.`,
    });
  }

  if (debtSummary.upcomingReminders.length > 0) {
    const first = debtSummary.upcomingReminders[0];
    insights.push({
      level: first.overdue ? 'error' : 'warning',
      code: 'DEBT_DUE',
      titleUz: first.overdue ? `Muddati o'tgan qarz: ${first.counterparty}` : `Yaqinlashayotgan qarz muddati: ${first.counterparty}`,
      detailUz: `Muddat: ${first.dueDate}.`,
    });
  }

  if (walletSummary.realSavingsMinor === 0n && walletSummary.totalMinor > 0n) {
    insights.push({
      level: 'info',
      code: 'NO_SAVINGS_YET',
      titleUz: "Real jamg'arma hali boshlanmagan",
      detailUz: "Kichik bo'lsa ham alohida jamg'arma maqsadi va favqulodda fond yarating.",
    });
  }

  return insights;
}
