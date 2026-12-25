/**
 * Smart Spend — Transactions Query, Filter, Sort & Ledger Summary Service
 * Transfers and voided transactions are NEVER double-counted as income or expense.
 */

import { addMoney, deserializeMinor } from '../core/money.mjs';

export const DEFAULT_CATEGORIES = Object.freeze([
  { id: 'food', icon: '🍽️', uz: 'Ovqatlanish', ru: 'Еда', en: 'Food & Dining', type: 'expense' },
  { id: 'transport', icon: '🚌', uz: 'Transport', ru: 'Транспорт', en: 'Transport', type: 'expense' },
  { id: 'education', icon: '📚', uz: "Ta'lim", ru: 'Образование', en: 'Education', type: 'expense' },
  { id: 'housing', icon: '🏠', uz: 'Ijara va uy-joy', ru: 'Жильё и аренда', en: 'Housing & Rent', type: 'expense' },
  { id: 'utilities', icon: '💡', uz: 'Kommunal va aloqa', ru: 'Коммуналка и связь', en: 'Utilities & Telecom', type: 'expense' },
  { id: 'shopping', icon: '🛍️', uz: 'Xaridlar', ru: 'Покупки', en: 'Shopping', type: 'expense' },
  { id: 'health', icon: '💊', uz: 'Salomatlik', ru: 'Здоровье', en: 'Health', type: 'expense' },
  { id: 'subscriptions', icon: '🔄', uz: 'Obunalar', ru: 'Подписки', en: 'Subscriptions', type: 'expense' },
  { id: 'entertainment', icon: '🎬', uz: "Ko'ngilochar", ru: 'Развлечения', en: 'Entertainment', type: 'expense' },
  { id: 'other', icon: '📦', uz: 'Boshqa', ru: 'Другое', en: 'Other', type: 'expense' },
  { id: 'stipend', icon: '🎓', uz: 'Stipendiya', ru: 'Стипендия', en: 'Stipend', type: 'income' },
  { id: 'salary', icon: '💼', uz: 'Maosh', ru: 'Зарплата', en: 'Salary', type: 'income' },
  { id: 'freelance', icon: '💻', uz: 'Frilans / Loyiha', ru: 'Фриланс', en: 'Freelance', type: 'income' },
  { id: 'gift', icon: '🎁', uz: "Sovg'a / Yordam", ru: 'Подарок / Помощь', en: 'Gift / Support', type: 'income' },
  { id: 'transfer', icon: '↔️', uz: "O'tkazma", ru: 'Перевод', en: 'Transfer', type: 'transfer' },
  { id: 'reconciliation', icon: '⚖️', uz: 'Solishtiruv', ru: 'Сверка', en: 'Reconciliation', type: 'reconciliation' },
]);

export function filterAndSortTransactions(transactions, filters = {}) {
  const {
    query = '',
    type = 'all',
    category = 'all',
    walletId = 'all',
    dateFrom = '',
    dateTo = '',
    sortBy = 'date_desc',
    includeVoided = false,
  } = filters;

  const q = String(query).trim().toLowerCase();

  const filtered = transactions.filter((tx) => {
    if (!includeVoided && tx.status === 'voided') return false;
    if (type !== 'all' && tx.type !== type) return false;
    if (category !== 'all' && tx.category !== category) return false;
    if (walletId !== 'all' && tx.walletId !== walletId && tx.toWalletId !== walletId) return false;
    if (dateFrom && tx.civilDate < dateFrom) return false;
    if (dateTo && tx.civilDate > dateTo) return false;
    if (q) {
      const hay = `${tx.merchant || ''} ${tx.note || ''} ${tx.category || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    if (sortBy === 'date_asc') {
      return a.civilDate.localeCompare(b.civilDate) || a.createdAt.localeCompare(b.createdAt);
    }
    if (sortBy === 'amount_desc') {
      const diff = deserializeMinor(b.amountMinor) - deserializeMinor(a.amountMinor);
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    }
    if (sortBy === 'amount_asc') {
      const diff = deserializeMinor(a.amountMinor) - deserializeMinor(b.amountMinor);
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    }
    return b.civilDate.localeCompare(a.civilDate) || b.createdAt.localeCompare(a.createdAt);
  });
}

/**
 * Computes exact BigInt income, expense, and net cashflow.
 * Transfers and reconciliations are strictly excluded from income & expense totals.
 */
export function summarizeCashflow(transactions, { dateFrom = '', dateTo = '' } = {}) {
  let incomeMinor = 0n;
  let expenseMinor = 0n;
  let transferVolumeMinor = 0n;
  let count = 0;

  for (const tx of transactions) {
    if (tx.status === 'voided') continue;
    if (dateFrom && tx.civilDate < dateFrom) continue;
    if (dateTo && tx.civilDate > dateTo) continue;

    const amt = deserializeMinor(tx.amountMinor);
    if (tx.type === 'income') {
      incomeMinor = addMoney(incomeMinor, amt);
      count++;
    } else if (tx.type === 'expense') {
      expenseMinor = addMoney(expenseMinor, amt);
      count++;
    } else if (tx.type === 'transfer') {
      transferVolumeMinor = addMoney(transferVolumeMinor, amt);
    }
  }

  return {
    incomeMinor,
    expenseMinor,
    netMinor: incomeMinor - expenseMinor,
    transferVolumeMinor,
    count,
  };
}

export function groupExpensesByCategory(transactions, { dateFrom = '', dateTo = '' } = {}) {
  const totals = new Map();
  for (const tx of transactions) {
    if (tx.status === 'voided' || tx.type !== 'expense') continue;
    if (dateFrom && tx.civilDate < dateFrom) continue;
    if (dateTo && tx.civilDate > dateTo) continue;
    const prev = totals.get(tx.category) || 0n;
    totals.set(tx.category, addMoney(prev, deserializeMinor(tx.amountMinor)));
  }
  return Array.from(totals.entries())
    .map(([category, totalMinor]) => ({ category, totalMinor }))
    .sort((a, b) => (b.totalMinor > a.totalMinor ? 1 : b.totalMinor < a.totalMinor ? -1 : 0));
}
