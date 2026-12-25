/**
 * Smart Spend — BUILD 3 Modular UI Controller (Full Parity + Zero Inline Styles)
 * Strictly complies with `style-src 'self'` CSP (zero inline style attributes).
 * Imports decoupled financial core from ../src/* and persists strictly to IndexedDB.
 */

import { FinancialStore } from '../src/storage/indexeddb-store.mjs';
import { AtomicLedgerEngine } from '../src/finance/atomic-engine.mjs';
import { loadUiPrefs, saveUiPrefs } from '../src/storage/ui-prefs.mjs';
import { formatMoney, deserializeMinor, parseMoneyToMinor, percentOf } from '../src/core/money.mjs';
import { toCivilDate, addDays } from '../src/core/civil-date.mjs';
import { escapeHtml } from '../src/core/validation.mjs';
import { DEFAULT_CATEGORIES, filterAndSortTransactions, summarizeCashflow, groupExpensesByCategory } from '../src/transactions/transaction-service.mjs';
import { computeWalletSummary } from '../src/wallets/wallet-service.mjs';
import { createDefaultBudgetConfig, evaluateBudgetStatus, updateBudgetValues } from '../src/budgets/budget-service.mjs';
import { createSavingsGoalRecord, evaluateSavingsGoal } from '../src/savings/savings-service.mjs';
import { createDebtRecord, applyDebtPayment, summarizeDebts, getDebtProgress } from '../src/debts/debt-service.mjs';
import { createRecurringRecord, postRecurringIdempotent } from '../src/analytics/recurring-service.mjs';
import {
  smartCategorize,
  computeFinancialHealthScore,
  generateFinancialInsights,
  calculateOpportunityCost,
  runWhatIfSimulation,
  detectSubscriptions,
} from '../src/intelligence/smart-engine.mjs';
import { AppPinLock } from '../src/security/security-service.mjs';
import { prepareCsvImportPreview, commitImportPreview, parseSoliqQrDemo, transactionsToCsv } from '../src/import-export/import-pipeline.mjs';
import { t } from '../src/localization/i18n.mjs';
import { CloudSyncAdapter } from '../src/sync/cloud-sync-adapter.mjs';
import { renderCategoryBarSvg, renderProgressRingSvg } from './components/charts.mjs';

const store = new FinancialStore();
const engine = new AtomicLedgerEngine(store);
const syncAdapter = new CloudSyncAdapter({ enabled: false });

const WIDGET_LABELS = {
  balance_hero: 'Umumiy balans va salomatlik',
  daily_limit: 'Kunlik limit progress ring',
  quick_actions: 'Tezkor amallar',
  wallets_strip: 'Hamyonlar',
  insights_card: 'Moliyaviy tahlil (Insights)',
  savings_goals: "Jamg'arma maqsadlari",
  upcoming_bills: "Kelgusi to'lovlar",
  recent_tx: "So'nggi tranzaksiyalar",
};

const state = {
  prefs: loadUiPrefs(),
  pinLock: null,
  activeTab: 'dashboard',
  settingsSection: 'appearance',
  modal: null,
  accounts: [],
  wallets: [],
  transactions: [],
  budgetConfig: null,
  savings: [],
  debts: [],
  recurring: [],
  auditLog: [],
  journalCount: 0,
  csvText: 'date,type,amount,merchant,note\n2026-12-25,expense,18500,Korzinka,Non va sut\n2026-12-25,expense,18500,Korzinka,Non va sut\n2026-12-24,expense,7000,Yandex Go,Universitetga',
  csvPreview: null,
  txFilter: { query: '', type: 'all', walletId: 'all', sortBy: 'date_desc' },
  whatIf: { dailyCut: 5000, extraIncome: 0, months: 12 },
  oppCost: { avoided: 16000, yieldPct: 18, years: 3 },
  toast: null,
};

state.pinLock = new AppPinLock(state.prefs.pinState || {});
if (state.pinLock.enabled) state.pinLock.lockSession();

function showToast(message) {
  state.toast = message;
  render();
  clearTimeout(state._toastTimer);
  state._toastTimer = setTimeout(() => {
    state.toast = null;
    render();
  }, 3400);
}

function applyThemeAndA11y() {
  const root = document.documentElement;
  const pref = state.prefs.theme;
  const resolved =
    pref === 'system'
      ? window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : pref;
  root.setAttribute('data-theme', resolved);
  root.style.setProperty('--text-scale', String((state.prefs.textScale || 100) / 100));
  root.setAttribute('data-reduced-motion', String(Boolean(state.prefs.reducedMotion)));
}

function fmt(minor, opts = {}) {
  return formatMoney(minor, state.prefs.currency, { masked: state.prefs.privacyMask, ...opts });
}

function accentClass(type) {
  const map = {
    cash: 'accent-cash',
    humo: 'accent-humo',
    uzcard: 'accent-uzcard',
    visa: 'accent-visa',
    bank: 'accent-bank',
    ewallet: 'accent-ewallet',
    savings: 'accent-savings',
  };
  return map[type] || 'accent-custom';
}

async function initializeCleanWorkspace() {
  const accountId = state.prefs.activeAccountId || 'acc_personal';
  await engine.ensureAccount(accountId, 'Shaxsiy hisob (Asosiy)', state.prefs.currency);
  const existingWallets = await engine.getWallets(accountId);
  if (existingWallets.length === 0) {
    await engine.createWallet(accountId, { name: 'Naqd pul', type: 'cash', initialBalance: '0' });
  }
  const allBudgets = await store.adapter.getAll('budgets');
  if (!allBudgets.some((b) => b.accountId === accountId)) {
    await store.adapter.runAtomic(['budgets'], (tx) => {
      tx.put('budgets', createDefaultBudgetConfig(accountId, state.prefs.currency));
    });
  }
}

async function seedIfEmpty({ forceDemo = false } = {}) {
  const accountId = state.prefs.activeAccountId || 'acc_personal';
  const wipedMeta = await store.adapter.get('meta', 'lastWipedAt');
  const seededMeta = await store.adapter.get('meta', 'initialSeedCompleted');

  if (!forceDemo && (wipedMeta || seededMeta)) {
    await initializeCleanWorkspace();
    return;
  }

  await engine.ensureAccount(accountId, 'Shaxsiy hisob (Asosiy)', state.prefs.currency);
  await engine.ensureAccount('acc_business', 'Loyiha / Frilans hisobi', state.prefs.currency);
  const existingWallets = await engine.getWallets(accountId);
  if (!forceDemo && existingWallets.length > 0) return;

  const wCash = await engine.createWallet(accountId, { name: 'Naqd pul', type: 'cash', initialBalance: '185000' });
  const wHumo = await engine.createWallet(accountId, { name: 'Humo (Agrobank)', type: 'humo', initialBalance: '640000' });
  const wUzcard = await engine.createWallet(accountId, { name: 'Uzcard (Uzum Bank)', type: 'uzcard', initialBalance: '310000' });
  const wSav = await engine.createWallet(accountId, { name: "Jamg'arma hisobi", type: 'savings', isSavings: true, initialBalance: '520000' });
  await engine.createWallet('acc_business', { name: 'Loyiha hamyoni', type: 'bank', initialBalance: '250000' });

  const today = toCivilDate(new Date());
  const d1 = addDays(today, -1);
  const d2 = addDays(today, -2);
  const d3 = addDays(today, -4);
  const nextWeek = addDays(today, 5);

  await engine.addTransaction(accountId, { type: 'income', walletId: wHumo.id, amount: '517880', civilDate: d3, category: 'stipend', merchant: 'ADU Stipendiya', note: 'Oylik stipendiya' }, { allowDuplicate: true });
  await engine.addTransaction(accountId, { type: 'expense', walletId: wCash.id, amount: '11000', civilDate: today, category: 'food', merchant: 'Talabalar oshxonasi', note: 'Tushlik' }, { allowDuplicate: true });
  await engine.addTransaction(accountId, { type: 'expense', walletId: wHumo.id, amount: '3400', civilDate: today, category: 'transport', merchant: 'ATTO Avtobus', note: "Yo'l kira" }, { allowDuplicate: true });
  await engine.addTransaction(accountId, { type: 'expense', walletId: wHumo.id, amount: '28000', civilDate: d1, category: 'food', merchant: 'Korzinka', note: 'Oziq-ovqat' }, { allowDuplicate: true });
  await engine.addTransaction(accountId, { type: 'expense', walletId: wUzcard.id, amount: '45000', civilDate: d2, category: 'utilities', merchant: 'Beeline', note: 'Mobil internet' }, { allowDuplicate: true });
  await engine.addTransaction(accountId, { type: 'transfer', walletId: wHumo.id, toWalletId: wSav.id, amount: '100000', civilDate: d1, category: 'transfer', merchant: "Jamg'armaga o'tkazma", note: 'Oylik ajratma' }, { allowDuplicate: true });

  await store.adapter.runAtomic(['budgets', 'savings', 'debts', 'recurring'], (tx) => {
    tx.put('budgets', createDefaultBudgetConfig(accountId, state.prefs.currency));
    tx.put('savings', createSavingsGoalRecord(accountId, { name: 'Favqulodda fond (3 oy)', targetAmount: '1500000', savedAmount: '520000', isEmergencyFund: true, linkedWalletId: wSav.id }, state.prefs.currency));
    tx.put('debts', createDebtRecord(accountId, { direction: 'lent', counterparty: 'Sardor', principalAmount: '80000', dueDate: nextWeek, note: 'Darslik uchun' }, state.prefs.currency));
    tx.put('debts', createDebtRecord(accountId, { direction: 'nasiya', counterparty: 'Uzum Nasiya', principalAmount: '360000', dueDate: nextWeek, note: 'Quloqchin (3 oy)' }, state.prefs.currency));
    tx.put('recurring', createRecurringRecord(accountId, { title: 'Beeline Mobil Internet', type: 'expense', category: 'utilities', amount: '45000', frequency: 'monthly', nextDueDate: nextWeek, walletId: wUzcard.id }, state.prefs.currency));
    tx.put('recurring', createRecurringRecord(accountId, { title: 'ADU Stipendiya', type: 'income', category: 'stipend', amount: '517880', frequency: 'monthly', nextDueDate: addDays(today, 12), walletId: wHumo.id }, state.prefs.currency));
  });
  await store.adapter.runAtomic(['meta'], (tx) => {
    tx.put('meta', { key: 'initialSeedCompleted', value: new Date().toISOString() });
  });
}

async function refreshState() {
  const accountId = state.prefs.activeAccountId;
  state.accounts = await store.adapter.getAll('accounts');
  state.wallets = await engine.getWallets(accountId);
  state.transactions = await engine.getTransactions(accountId);
  const allBudgets = await store.adapter.getAll('budgets');
  state.budgetConfig = allBudgets.find((b) => b.accountId === accountId) || createDefaultBudgetConfig(accountId, state.prefs.currency);
  state.savings = (await store.adapter.getAll('savings')).filter((s) => s.accountId === accountId);
  state.debts = (await store.adapter.getAll('debts')).filter((d) => d.accountId === accountId);
  state.recurring = (await store.adapter.getAll('recurring')).filter((r) => r.accountId === accountId);
  state.journalCount = (await store.adapter.getAll('journal')).filter((j) => j.accountId === accountId).length;
  state.auditLog = (await store.adapter.getAll('audit_log')).filter((a) => a.accountId === accountId).slice(-20).reverse();
  render();
}

function renderPinScreen() {
  return `
    <div class="pin-screen">
      <div class="card pin-card stack-md">
        <div class="brand-mark">🔒</div>
        <h1 class="text-lg m-0">SMART SPEND Qulfi</h1>
        <p class="text-xs text-muted m-0">${escapeHtml(t(state.prefs.language, 'pinDisclaimer'))}</p>
        <form id="pin-unlock-form" class="stack-sm">
          <input type="password" inputmode="numeric" name="pin" maxlength="6" class="input" placeholder="4–6 xonali PIN" required />
          <button type="submit" class="btn btn-primary w-full">Kirish</button>
        </form>
      </div>
    </div>
  `;
}

function renderDashboard(today, walletSummary, budgetStatus, debtSummary, health, insights) {
  const lang = state.prefs.language;
  const visible = state.prefs.widgetOrder.filter((w) => !state.prefs.hiddenWidgets.includes(w));
  const widgets = {
    balance_hero: `
      <section class="hero-card">
        <div class="row-between">
          <span class="text-xs">${escapeHtml(t(lang, 'totalBalance'))}</span>
          <div class="row-wrap">
            <span class="hero-pill">${escapeHtml(state.prefs.mode)}</span>
            <button class="hero-pill" data-action="toggle-mask">${state.prefs.privacyMask ? '👁️ Ochish' : '🙈 Yashirish'}</button>
          </div>
        </div>
        <div class="hero-amount money-wrap">${escapeHtml(fmt(walletSummary.totalMinor))}</div>
        <div class="hero-stats">
          <div><div class="hero-stat-label">Likvid</div><div class="hero-stat-val money-wrap">${escapeHtml(fmt(walletSummary.liquidMinor))}</div></div>
          <div><div class="hero-stat-label">Real jamg'arma</div><div class="hero-stat-val money-wrap">${escapeHtml(fmt(walletSummary.realSavingsMinor))}</div></div>
          <div><div class="hero-stat-label">Salomatlik</div><div class="hero-stat-val">${escapeHtml(health.display)}</div></div>
        </div>
      </section>
    `,
    daily_limit: `
      <section class="card row-between">
        <div class="row-wrap">
          ${renderProgressRingSvg(budgetStatus.todayPercentUsed, budgetStatus.isOverDailyLimit)}
          <div>
            <div class="text-xs text-muted">${escapeHtml(t(lang, 'todaySafeSpend'))}</div>
            <div class="text-xl money-wrap ${budgetStatus.todayRemainingMinor < 0n ? 'text-err' : 'text-emerald'}">${escapeHtml(fmt(budgetStatus.todayRemainingMinor))}</div>
            <div class="text-xs text-muted">Bugun: ${escapeHtml(fmt(budgetStatus.todaySpentMinor))} / Limit: ${escapeHtml(fmt(budgetStatus.activeDailyLimitMinor))}</div>
          </div>
        </div>
        <div class="row-wrap">
          ${budgetStatus.todayRemainingMinor > 0n ? '<button class="btn btn-sm" data-action="transfer-remainder">✨ Qoldiqni jamg\'armaga</button>' : ''}
          <button class="btn btn-sm" data-nav="budget">Limitni sozlash</button>
        </div>
      </section>
    `,
    quick_actions: `
      <section class="grid-4">
        <button class="btn btn-primary" data-action="open-add" data-type="expense">➖ ${escapeHtml(t(lang, 'expense'))}</button>
        <button class="btn" data-action="open-add" data-type="income">➕ ${escapeHtml(t(lang, 'income'))}</button>
        <button class="btn" data-action="open-add" data-type="transfer">↔️ ${escapeHtml(t(lang, 'transfer'))}</button>
        <button class="btn" data-action="demo-qr">📷 ${escapeHtml(t(lang, 'receiptImport'))}</button>
      </section>
    `,
    wallets_strip: `
      <section class="card stack-sm">
        <div class="row-between">
          <strong>${escapeHtml(t(lang, 'wallets'))} (${state.wallets.length})</strong>
          <button class="btn btn-sm" data-action="open-modal" data-kind="add_wallet">+ Yangi hamyon</button>
        </div>
        <div class="grid-3">
          ${state.wallets
            .map(
              (w) => `
            <div class="subtle-box ${accentClass(w.type)} stack-sm">
              <div class="row-between text-xs text-muted"><span>${escapeHtml(w.name)}</span><span>${escapeHtml(w.type)}</span></div>
              <strong class="money-wrap">${escapeHtml(fmt(w.balanceMinor))}</strong>
              <button class="btn btn-sm btn-ghost" data-action="open-reconcile" data-id="${escapeHtml(w.id)}">⚖️ Solishtiruv</button>
            </div>`
            )
            .join('')}
        </div>
      </section>
    `,
    insights_card: `
      <section class="card stack-sm">
        <div class="row-between">
          <strong>${escapeHtml(t(lang, 'insights'))}</strong>
          <button class="btn btn-sm" data-nav="intelligence">Batafsil →</button>
        </div>
        ${
          insights.length === 0
            ? '<p class="text-sm text-muted m-0">Barcha moliyaviy ko\'rsatkichlar barqaror.</p>'
            : insights
                .slice(0, 3)
                .map(
                  (i) => `<div class="subtle-box">
                    <strong class="text-sm">${escapeHtml(i.titleUz)}</strong>
                    <div class="text-xs text-muted">${escapeHtml(i.detailUz)}</div>
                  </div>`
                )
                .join('')
        }
      </section>
    `,
    savings_goals: `
      <section class="card stack-sm">
        <div class="row-between">
          <strong>${escapeHtml(t(lang, 'savingsGoals'))}</strong>
          <button class="btn btn-sm" data-action="open-modal" data-kind="add_goal">+ Maqsad</button>
        </div>
        <div class="grid-2">
          ${state.savings
            .map((g) => {
              const ev = evaluateSavingsGoal(g, 10000n, today);
              return `<div class="subtle-box stack-sm">
                <div class="row-between text-sm"><strong>${escapeHtml(g.name)}</strong><span class="text-emerald">${ev.percent}%</span></div>
                <progress class="ss-progress" value="${Math.round(ev.percent)}" max="100"></progress>
                <div class="text-xs text-muted money-wrap">${escapeHtml(fmt(g.savedMinor))} / ${escapeHtml(fmt(g.targetMinor))}</div>
              </div>`;
            })
            .join('')}
        </div>
      </section>
    `,
    upcoming_bills: `
      <section class="card stack-sm">
        <div class="row-between">
          <strong>${escapeHtml(t(lang, 'upcomingBills'))}</strong>
          <button class="btn btn-sm" data-nav="budget">Boshqarish</button>
        </div>
        ${state.recurring
          .filter((r) => r.active)
          .slice(0, 4)
          .map(
            (r) => `<div class="list-item">
              <div><strong>${escapeHtml(r.title)}</strong><div class="text-xs text-muted">${escapeHtml(r.nextDueDate)} • ${escapeHtml(r.frequency)}</div></div>
              <div class="row-wrap">
                <strong class="money-wrap">${escapeHtml(fmt(r.amountMinor))}</strong>
                <button class="btn btn-sm" data-action="post-recurring" data-id="${escapeHtml(r.id)}">Qayd etish</button>
              </div>
            </div>`
          )
          .join('')}
      </section>
    `,
    recent_tx: `
      <section class="card stack-sm">
        <div class="row-between">
          <strong>${escapeHtml(t(lang, 'recentTx'))}</strong>
          <button class="btn btn-sm" data-nav="transactions">Barchasi →</button>
        </div>
        ${state.transactions
          .slice(0, 5)
          .map(
            (tx) => `<div class="list-item">
              <div><strong>${escapeHtml(tx.merchant || tx.category)}</strong><div class="text-xs text-muted">${escapeHtml(tx.civilDate)} • ${escapeHtml(tx.type)}</div></div>
              <strong class="money-wrap ${tx.type === 'income' ? 'text-emerald' : tx.type === 'expense' ? 'text-err' : 'text-sky'}">
                ${tx.type === 'expense' ? '-' : tx.type === 'income' ? '+' : '↔ '}${escapeHtml(fmt(tx.amountMinor))}
              </strong>
            </div>`
          )
          .join('')}
      </section>
    `,
  };
  return `<div class="stack-md">${visible.map((k) => widgets[k] || '').join('')}</div>`;
}

function renderTransactions(today) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const flow = summarizeCashflow(state.transactions, { dateFrom: monthStart, dateTo: today });
  const byCat = groupExpensesByCategory(state.transactions, { dateFrom: monthStart, dateTo: today });
  const list = filterAndSortTransactions(state.transactions, state.txFilter);

  return `
    <div class="stack-md">
      <div class="grid-3">
        <div class="card"><div class="text-xs text-muted">Oylik daromad</div><div class="text-lg text-emerald money-wrap">${escapeHtml(fmt(flow.incomeMinor))}</div></div>
        <div class="card"><div class="text-xs text-muted">Oylik xarajat</div><div class="text-lg text-err money-wrap">${escapeHtml(fmt(flow.expenseMinor))}</div></div>
        <div class="card"><div class="text-xs text-muted">O'tkazmalar (ikki hisoblanmaydi)</div><div class="text-lg text-sky money-wrap">${escapeHtml(fmt(flow.transferVolumeMinor))}</div></div>
      </div>

      <section class="card stack-sm">
        <strong>Kategoriyalar bo'yicha oylik xarajat (Lokal SVG)</strong>
        ${renderCategoryBarSvg(byCat, (v) => fmt(v))}
      </section>

      <section class="card stack-sm">
        <div class="row-between">
          <h2 class="text-lg m-0">Tranzaksiyalar (${list.length})</h2>
          <div class="row-wrap">
            <button class="btn btn-sm" data-action="export-csv">⬇️ CSV eksport</button>
            <button class="btn btn-sm btn-primary" data-action="open-add" data-type="expense">+ Qo'shish</button>
          </div>
        </div>
        <div class="grid-4">
          <input id="tx-search" class="input" placeholder="Qidirish..." value="${escapeHtml(state.txFilter.query)}" />
          <select id="tx-type" class="select">
            <option value="all" ${state.txFilter.type === 'all' ? 'selected' : ''}>Barcha turlar</option>
            <option value="expense" ${state.txFilter.type === 'expense' ? 'selected' : ''}>Xarajat</option>
            <option value="income" ${state.txFilter.type === 'income' ? 'selected' : ''}>Daromad</option>
            <option value="transfer" ${state.txFilter.type === 'transfer' ? 'selected' : ''}>O'tkazma</option>
          </select>
          <select id="tx-wallet" class="select">
            <option value="all">Barcha hamyonlar</option>
            ${state.wallets.map((w) => `<option value="${escapeHtml(w.id)}" ${state.txFilter.walletId === w.id ? 'selected' : ''}>${escapeHtml(w.name)}</option>`).join('')}
          </select>
          <select id="tx-sort" class="select">
            <option value="date_desc" ${state.txFilter.sortBy === 'date_desc' ? 'selected' : ''}>Sana (yangi)</option>
            <option value="date_asc" ${state.txFilter.sortBy === 'date_asc' ? 'selected' : ''}>Sana (eski)</option>
            <option value="amount_desc" ${state.txFilter.sortBy === 'amount_desc' ? 'selected' : ''}>Summa (katta)</option>
            <option value="amount_asc" ${state.txFilter.sortBy === 'amount_asc' ? 'selected' : ''}>Summa (kichik)</option>
          </select>
        </div>
        ${list
          .map(
            (tx) => `<div class="list-item">
              <div>
                <strong>${escapeHtml(tx.merchant || tx.category)}</strong>
                <div class="text-xs text-muted">${escapeHtml(tx.civilDate)} • ${escapeHtml(tx.note || tx.category)}</div>
              </div>
              <div class="row-wrap">
                <strong class="money-wrap">${escapeHtml(fmt(tx.amountMinor))}</strong>
                <button class="btn btn-sm" data-action="open-edit-tx" data-id="${escapeHtml(tx.id)}">✏️</button>
                <button class="btn btn-sm" data-action="void-tx" data-id="${escapeHtml(tx.id)}">Bekor</button>
              </div>
            </div>`
          )
          .join('')}
      </section>
    </div>
  `;
}

function renderBudget(budgetStatus, debtSummary) {
  return `
    <div class="stack-md">
      <section class="card stack-md">
        <div class="row-between">
          <h2 class="text-lg m-0">Budjet Boshqaruvi</h2>
          <label class="row-wrap text-xs"><input type="checkbox" id="toggle-adaptive" ${state.budgetConfig.adaptiveEnabled ? 'checked' : ''} /> Adaptiv kunlik limit</label>
        </div>
        <form id="budget-form" class="grid-4">
          <div><label class="field-label">Kunlik limit</label><input name="daily" class="input" value="${escapeHtml(state.budgetConfig.manualDailyLimitMinor)}" /></div>
          <div><label class="field-label">Haftalik budjet</label><input name="weekly" class="input" value="${escapeHtml(state.budgetConfig.weeklyLimitMinor)}" /></div>
          <div><label class="field-label">Oylik budjet</label><input name="monthly" class="input" value="${escapeHtml(state.budgetConfig.monthlyLimitMinor)}" /></div>
          <div><label class="field-label">&nbsp;</label><button type="submit" class="btn btn-primary w-full">Saqlash</button></div>
        </form>
        <div class="stack-sm">
          <strong class="text-sm">Budjet Kalendari</strong>
          <div class="cal-grid">
            ${budgetStatus.calendar
              .map((c) => {
                const cls = c.status === 'over_limit' ? 'cal-over' : c.status === 'within_limit' ? 'cal-ok' : c.status === 'zero_spend' ? 'cal-zero' : 'cal-idle';
                return `<div class="cal-cell ${cls}" title="${escapeHtml(c.civilDate)}: ${escapeHtml(fmt(c.spentMinor))}">${c.day}</div>`;
              })
              .join('')}
          </div>
        </div>
      </section>

      <section class="card stack-sm">
        <div class="row-between">
          <h2 class="text-lg m-0">Qarzlar va Nasiya</h2>
          <button class="btn btn-sm btn-primary" data-action="open-modal" data-kind="add_debt">+ Qarz / Nasiya</button>
        </div>
        <div class="grid-3 text-xs">
          <div class="subtle-box">Berilgan: <strong class="text-emerald money-wrap">${escapeHtml(fmt(debtSummary.totalLentRemaining))}</strong></div>
          <div class="subtle-box">Olingan: <strong class="text-err money-wrap">${escapeHtml(fmt(debtSummary.totalBorrowedRemaining))}</strong></div>
          <div class="subtle-box">Nasiya: <strong class="money-wrap">${escapeHtml(fmt(debtSummary.totalNasiyaRemaining))}</strong></div>
        </div>
        ${state.debts
          .map((d) => {
            const p = getDebtProgress(d);
            return `<div class="subtle-box stack-sm">
              <div class="row-between">
                <strong>${escapeHtml(d.counterparty)} (${escapeHtml(d.direction)})</strong>
                <div class="row-wrap">
                  <strong class="money-wrap">Qoldiq: ${escapeHtml(fmt(p.remaining))}</strong>
                  ${p.remaining > 0n ? `<button class="btn btn-sm btn-primary" data-action="open-debt-pay" data-id="${escapeHtml(d.id)}">To'lov</button>` : '<span class="badge badge-emerald">Yopilgan</span>'}
                </div>
              </div>
              <progress class="ss-progress" value="${Math.round(p.percentPaid)}" max="100"></progress>
              <div class="text-xs text-muted">To'lovlar soni: ${(d.payments || []).length}${d.dueDate ? ` • Muddat: ${escapeHtml(d.dueDate)}` : ''}</div>
            </div>`;
          })
          .join('')}
      </section>

      <section class="card stack-sm">
        <div class="row-between">
          <h2 class="text-lg m-0">Takroriy To'lovlar va Daromadlar</h2>
          <button class="btn btn-sm" data-action="open-modal" data-kind="add_rec">+ Qo'shish</button>
        </div>
        ${state.recurring
          .map(
            (r) => `<div class="list-item">
              <div><strong>${escapeHtml(r.title)}</strong><div class="text-xs text-muted">${escapeHtml(r.frequency)} • ${escapeHtml(r.nextDueDate)}</div></div>
              <div class="row-wrap">
                <strong class="money-wrap">${escapeHtml(fmt(r.amountMinor))}</strong>
                <button class="btn btn-sm" data-action="post-recurring" data-id="${escapeHtml(r.id)}">Hozir qayd etish</button>
              </div>
            </div>`
          )
          .join('')}
      </section>
    </div>
  `;
}

function renderIntelligence(health) {
  const sim = runWhatIfSimulation({
    currentMonthlyExpenseMinor: 500000n,
    currentMonthlyIncomeMinor: 600000n,
    dailyCutMinor: BigInt(Math.max(0, Number(state.whatIf.dailyCut) || 0)),
    extraMonthlyIncomeMinor: BigInt(Math.max(0, Number(state.whatIf.extraIncome) || 0)),
    months: Math.max(1, Math.min(60, Number(state.whatIf.months) || 12)),
  });
  const opp = calculateOpportunityCost(
    BigInt(Math.max(0, Number(state.oppCost.avoided) || 0)),
    Math.round((Number(state.oppCost.yieldPct) || 0) * 100),
    Math.max(1, Math.min(20, Number(state.oppCost.years) || 1))
  );
  const subs = detectSubscriptions(state.transactions);

  return `
    <div class="stack-md">
      <section class="card stack-sm">
        <div class="row-between">
          <div>
            <h2 class="text-lg m-0">Moliyaviy Salomatlik Indeksi</h2>
            <p class="text-xs text-muted m-0">${escapeHtml(health.disclaimer)}</p>
          </div>
          <div class="text-xl text-emerald">${escapeHtml(health.display)}</div>
        </div>
        ${
          health.score === null
            ? `<div class="subtle-box text-sm">${escapeHtml(health.reason)}</div>`
            : `<div class="grid-2">${health.components
                .map(
                  (c) => `<div class="subtle-box stack-sm">
                    <div class="row-between text-xs"><strong>${escapeHtml(c.labelUz)}</strong><span>${c.points}/${c.maxPoints}</span></div>
                    <progress class="ss-progress" value="${c.points}" max="${c.maxPoints}"></progress>
                  </div>`
                )
                .join('')}</div>`
        }
      </section>

      <div class="grid-2">
        <section class="card stack-sm">
          <div class="row-between"><strong>What-If Simulyator</strong><span class="badge badge-warn">Real balansga qo'shilmaydi</span></div>
          <div class="grid-3">
            <div><label class="field-label">Kunlik tejam</label><input id="wi-cut" type="number" class="input" value="${state.whatIf.dailyCut}" /></div>
            <div><label class="field-label">Qo'sh. daromad</label><input id="wi-inc" type="number" class="input" value="${state.whatIf.extraIncome}" /></div>
            <div><label class="field-label">Oy</label><input id="wi-mo" type="number" class="input" value="${state.whatIf.months}" /></div>
          </div>
          <div class="subtle-box text-sm">
            <div>Oylik foyda: <strong class="text-emerald money-wrap">${escapeHtml(fmt(sim.monthlyGainMinor))}</strong></div>
            <div>${sim.months} oylik taxminiy jamg'arma: <strong class="text-emerald money-wrap">${escapeHtml(fmt(sim.totalProjectedGainMinor))}</strong></div>
          </div>
        </section>

        <section class="card stack-sm">
          <div class="row-between"><strong>Opportunity Cost</strong><span class="badge badge-warn">Taxminiy</span></div>
          <div class="grid-3">
            <div><label class="field-label">Tejalgan</label><input id="oc-amt" type="number" class="input" value="${state.oppCost.avoided}" /></div>
            <div><label class="field-label">Yillik %</label><input id="oc-pct" type="number" class="input" value="${state.oppCost.yieldPct}" /></div>
            <div><label class="field-label">Yil</label><input id="oc-yr" type="number" class="input" value="${state.oppCost.years}" /></div>
          </div>
          <div class="subtle-box text-sm">
            <div>Taxminiy qiymat: <strong class="text-emerald money-wrap">${escapeHtml(fmt(opp.projectedValueMinor))}</strong></div>
            <div class="text-xs text-muted">${escapeHtml(opp.disclaimer)}</div>
          </div>
        </section>
      </div>

      <section class="card stack-sm">
        <strong>Aniqlangan Takroriy To'lovlar (${subs.length})</strong>
        ${subs.length === 0 ? '<div class="text-xs text-muted">Takroriy obunalar aniqlanmadi.</div>' : subs.map((s) => `<div class="list-item"><span>${escapeHtml(s.merchant)} (${s.occurrences}x)</span><strong>${escapeHtml(fmt(s.typicalAmountMinor))}</strong></div>`).join('')}
      </section>
    </div>
  `;
}

function renderSettings() {
  const secs = [
    ['appearance', '🎨 Tashqi ko\'rinish'],
    ['language', '🌐 Til va Valyuta'],
    ['privacy', '🛡️ Maxfiylik va PIN'],
    ['backup', '💾 Zaxira va Tiklash'],
    ['import', '📥 8-bosqichli Import'],
    ['widgets', '🧩 Dashboard Vidjetlari'],
    ['a11y', '♿ Qulaylik (A11y)'],
    ['account', '👤 Hisob va Sync'],
    ['diagnostics', '🔧 Diagnostika va Haqida'],
  ];

  let panel = '';
  const s = state.settingsSection;
  if (s === 'appearance') {
    panel = `
      <div class="stack-md">
        <h3 class="text-lg m-0">Mavzu va Interfeys Rejimi</h3>
        <div class="row-wrap">
          ${['light', 'dark', 'system'].map((th) => `<button class="btn ${state.prefs.theme === th ? 'btn-primary' : ''}" data-action="set-theme" data-val="${th}">${th}</button>`).join('')}
        </div>
        <div class="row-wrap">
          ${['student', 'standard', 'advanced'].map((md) => `<button class="btn ${state.prefs.mode === md ? 'btn-primary' : ''}" data-action="set-mode" data-val="${md}">${md}</button>`).join('')}
        </div>
      </div>
    `;
  } else if (s === 'language') {
    panel = `
      <div class="stack-md">
        <h3 class="text-lg m-0">Til va Valyuta</h3>
        <div class="row-wrap">
          ${[['uz', "O'zbekcha"], ['ru', 'Русский'], ['en', 'English']].map(([k, l]) => `<button class="btn ${state.prefs.language === k ? 'btn-primary' : ''}" data-action="set-lang" data-val="${k}">${l}</button>`).join('')}
        </div>
        <div class="row-wrap">
          ${['UZS', 'USD', 'EUR', 'RUB'].map((c) => `<button class="btn ${state.prefs.currency === c ? 'btn-primary' : ''}" data-action="set-currency" data-val="${c}">${c}</button>`).join('')}
        </div>
      </div>
    `;
  } else if (s === 'privacy') {
    panel = `
      <div class="stack-md">
        <h3 class="text-lg m-0">Maxfiylik Markazi va PIN Qulfi</h3>
        <div class="subtle-box text-xs stack-sm">
          <div>• Ma'lumotlar qurilmadagi <strong>IndexedDB</strong> da saqlanadi; tashqi AI servislarga yuborilmaydi.</div>
          <div>• ${escapeHtml(t(state.prefs.language, 'pinDisclaimer'))}</div>
        </div>
        <div class="row-wrap">
          <button class="btn" data-action="toggle-mask">${state.prefs.privacyMask ? '👁️ Summalarni ochish' : '🙈 Summalarni yashirish'}</button>
          ${state.pinLock.enabled ? '<button class="btn" data-action="lock-now">🔒 Qulflash</button><button class="btn btn-danger" data-action="disable-pin">PIN o\'chirish</button>' : ''}
        </div>
        <form id="set-pin-form" class="row-wrap">
          <input name="pin" type="password" inputmode="numeric" maxlength="6" class="input" placeholder="4–6 xonali PIN" required />
          <button type="submit" class="btn btn-primary">PIN o'rnatish</button>
        </form>
      </div>
    `;
  } else if (s === 'backup') {
    panel = `
      <div class="stack-md">
        <h3 class="text-lg m-0">10-Bosqichli Zaxira va Atomar Tiklash</h3>
        <p class="text-xs text-muted m-0">SHA-256, sxema, sana, BigInt, dublikat ID va referensial yaxlitlik tekshiriladi; buzilgan fayl live bazaga tegmaydi.</p>
        <div class="row-wrap">
          <button class="btn btn-primary" data-action="export-backup">⬇️ SHA-256 Zaxira eksporti</button>
          <label class="btn">⬆️ Zaxiradan tiklash <input id="restore-file" type="file" accept=".json" class="hidden-input" /></label>
        </div>
      </div>
    `;
  } else if (s === 'import') {
    const pv = state.csvPreview;
    panel = `
      <div class="stack-md">
        <div class="row-between">
          <h3 class="text-lg m-0">8-Bosqichli Bank CSV Importi</h3>
          <button class="btn btn-sm" data-action="demo-qr">📷 Soliq QR <span class="badge badge-demo">DEMO</span></button>
        </div>
        <textarea id="csv-input" class="textarea">${escapeHtml(state.csvText)}</textarea>
        <div class="row-wrap">
          <select id="csv-wallet" class="select">${state.wallets.map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name)}</option>`).join('')}</select>
          <button class="btn" data-action="preview-csv">1. Tekshirish (Preview)</button>
          ${pv && pv.readyCount > 0 ? `<button class="btn btn-primary" data-action="commit-csv">2. Tasdiqlash (${pv.readyCount} ta)</button>` : ''}
        </div>
        ${pv ? `<div class="subtle-box text-xs">Tayyor: <strong>${pv.readyCount}</strong> | Dublikat: <strong>${pv.duplicateCount}</strong> | Rad: <strong>${pv.rejectedCount}</strong></div>` : ''}
      </div>
    `;
  } else if (s === 'widgets') {
    panel = `
      <div class="stack-sm">
        <h3 class="text-lg m-0">Dashboard Vidjetlarini Sozlash</h3>
        ${state.prefs.widgetOrder
          .map((k, idx) => {
            const hidden = state.prefs.hiddenWidgets.includes(k);
            return `<div class="list-item">
              <span class="${hidden ? 'text-strike' : ''}">${escapeHtml(WIDGET_LABELS[k] || k)}</span>
              <div class="row-wrap">
                <button class="btn btn-sm" data-action="move-widget" data-idx="${idx}" data-dir="-1">↑</button>
                <button class="btn btn-sm" data-action="move-widget" data-idx="${idx}" data-dir="1">↓</button>
                <button class="btn btn-sm" data-action="toggle-widget" data-key="${k}">${hidden ? 'Ko\'rsatish' : 'Yashirish'}</button>
              </div>
            </div>`;
          })
          .join('')}
      </div>
    `;
  } else if (s === 'a11y') {
    panel = `
      <div class="stack-md">
        <h3 class="text-lg m-0">Qulaylik (Accessibility)</h3>
        <div class="row-wrap">
          ${[100, 125, 150, 200].map((sc) => `<button class="btn ${state.prefs.textScale === sc ? 'btn-primary' : ''}" data-action="set-scale" data-val="${sc}">${sc}%</button>`).join('')}
        </div>
        <label class="row-wrap text-sm"><input type="checkbox" id="toggle-motion" ${state.prefs.reducedMotion ? 'checked' : ''} /> Reduced Motion</label>
      </div>
    `;
  } else if (s === 'account') {
    panel = `
      <div class="stack-md">
        <h3 class="text-lg m-0">Hisob Izolyatsiyasi va Cloud Sync</h3>
        <div class="row-wrap">
          ${state.accounts.map((a) => `<button class="btn ${state.prefs.activeAccountId === a.id ? 'btn-primary' : ''}" data-action="switch-account" data-id="${escapeHtml(a.id)}">${escapeHtml(a.name)}</button>`).join('')}
        </div>
        <div class="subtle-box text-xs">Cloud Sync: <strong>${escapeHtml(syncAdapter.getStatus().status)}</strong> (Local-first rejim faol).</div>
      </div>
    `;
  } else {
    panel = `
      <div class="stack-md">
        <h3 class="text-lg m-0">Diagnostika va Ilova Haqida</h3>
        <div class="grid-3 text-xs">
          <div class="subtle-box">Storage: <strong>IndexedDB v2</strong></div>
          <div class="subtle-box">Journal: <strong>${state.journalCount} ta</strong></div>
          <div class="subtle-box">Audit: <strong>${state.auditLog.length} ta</strong></div>
        </div>
        <div class="subtle-box text-xs max-h-log stack-sm">
          ${state.auditLog.slice(0, 8).map((a) => `<div><strong>${escapeHtml(a.action)}</strong>: ${escapeHtml(a.details)}</div>`).join('')}
        </div>
        <button class="btn btn-danger" data-action="open-modal" data-kind="wipe_confirm">⚠️ Barcha ma'lumotlarni tozalash</button>
        <p class="text-xs text-muted m-0">${escapeHtml(t(state.prefs.language, 'notBankNotice'))}</p>
      </div>
    `;
  }

  return `
    <div class="settings-grid">
      <div class="card stack-sm">
        ${secs.map(([k, lbl]) => `<button class="btn ${state.settingsSection === k ? 'btn-primary' : ''}" data-action="set-settings-sec" data-val="${k}">${lbl}</button>`).join('')}
      </div>
      <div class="card">${panel}</div>
    </div>
  `;
}

function renderModal() {
  if (!state.modal) return '';
  const { kind, payload } = state.modal;
  let body = '';

  if (kind === 'quick_add') {
    const typ = payload.type || 'expense';
    body = `
      <form id="quick-add-form" class="stack-sm">
        <h3 class="text-lg m-0">Tezkor Tranzaksiya (${escapeHtml(typ)})</h3>
        <input type="hidden" name="type" value="${escapeHtml(typ)}" />
        <input class="input" name="amount" inputmode="numeric" placeholder="Summa (masalan: 16000)" required />
        <input class="input" name="merchant" placeholder="Savdo nuqtasi (Korzinka, ATTO...)" />
        <select class="select" name="walletId">${state.wallets.map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name)}</option>`).join('')}</select>
        ${typ === 'transfer' ? `<select class="select" name="toWalletId">${state.wallets.map((w, i) => `<option value="${escapeHtml(w.id)}" ${i === 1 ? 'selected' : ''}>${escapeHtml(w.name)}</option>`).join('')}</select>` : ''}
        <input class="input" name="civilDate" type="date" value="${toCivilDate(new Date())}" />
        <input class="input" name="note" placeholder="Izoh" />
        <div class="row-end"><button type="button" class="btn" data-action="close-modal">Bekor</button><button type="submit" class="btn btn-primary">Saqlash</button></div>
      </form>
    `;
  } else if (kind === 'edit_tx') {
    const tx = state.transactions.find((x) => x.id === payload.id);
    if (!tx) return '';
    body = `
      <form id="edit-tx-form" data-id="${escapeHtml(tx.id)}" class="stack-sm">
        <h3 class="text-lg m-0">Tranzaksiyani Tahrirlash</h3>
        <input class="input" name="amount" value="${escapeHtml(tx.amountMinor)}" required />
        <input class="input" name="merchant" value="${escapeHtml(tx.merchant)}" />
        <input class="input" name="civilDate" type="date" value="${escapeHtml(tx.civilDate)}" />
        <input class="input" name="note" value="${escapeHtml(tx.note)}" />
        <div class="row-end"><button type="button" class="btn" data-action="close-modal">Bekor</button><button type="submit" class="btn btn-primary">Saqlash</button></div>
      </form>
    `;
  } else if (kind === 'add_wallet') {
    body = `
      <form id="add-wallet-form" class="stack-sm">
        <h3 class="text-lg m-0">Yangi Hamyon</h3>
        <input class="input" name="name" placeholder="Hamyon nomi" required />
        <select class="select" name="type"><option value="humo">Humo</option><option value="uzcard">Uzcard</option><option value="cash">Naqd</option><option value="visa">Visa</option><option value="bank">Bank</option><option value="ewallet">Payme/Click</option><option value="savings">Jamg'arma</option></select>
        <input class="input" name="initialBalance" value="0" required />
        <div class="row-end"><button type="button" class="btn" data-action="close-modal">Bekor</button><button type="submit" class="btn btn-primary">Yaratish</button></div>
      </form>
    `;
  } else if (kind === 'reconcile') {
    const w = state.wallets.find((x) => x.id === payload.id);
    if (!w) return '';
    body = `
      <form id="reconcile-form" data-id="${escapeHtml(w.id)}" class="stack-sm">
        <h3 class="text-lg m-0">Balans Solishtiruvi: ${escapeHtml(w.name)}</h3>
        <div class="text-xs text-muted">Joriy balans: ${escapeHtml(fmt(w.balanceMinor))}</div>
        <input class="input" name="actual" value="${escapeHtml(w.balanceMinor)}" required />
        <div class="row-end"><button type="button" class="btn" data-action="close-modal">Bekor</button><button type="submit" class="btn btn-primary">Solishtirish</button></div>
      </form>
    `;
  } else if (kind === 'add_goal') {
    body = `
      <form id="add-goal-form" class="stack-sm">
        <h3 class="text-lg m-0">Yangi Jamg'arma Maqsadi</h3>
        <input class="input" name="name" placeholder="Maqsad nomi" required />
        <input class="input" name="targetAmount" placeholder="Maqsad summasi" required />
        <input class="input" name="savedAmount" value="0" />
        <label class="row-wrap text-xs"><input type="checkbox" name="isEmergencyFund" /> Favqulodda fond</label>
        <div class="row-end"><button type="button" class="btn" data-action="close-modal">Bekor</button><button type="submit" class="btn btn-primary">Yaratish</button></div>
      </form>
    `;
  } else if (kind === 'add_debt') {
    body = `
      <form id="add-debt-form" class="stack-sm">
        <h3 class="text-lg m-0">Qarz / Nasiya</h3>
        <select class="select" name="direction"><option value="lent">Berilgan</option><option value="borrowed">Olingan</option><option value="nasiya">Nasiya</option></select>
        <input class="input" name="counterparty" placeholder="Ism yoki do'kon" required />
        <input class="input" name="principalAmount" placeholder="Summa" required />
        <input class="input" name="dueDate" type="date" value="${addDays(toCivilDate(new Date()), 14)}" />
        <div class="row-end"><button type="button" class="btn" data-action="close-modal">Bekor</button><button type="submit" class="btn btn-primary">Saqlash</button></div>
      </form>
    `;
  } else if (kind === 'debt_pay') {
    const d = state.debts.find((x) => x.id === payload.id);
    if (!d) return '';
    const p = getDebtProgress(d);
    body = `
      <form id="debt-pay-form" data-id="${escapeHtml(d.id)}" class="stack-sm">
        <h3 class="text-lg m-0">Qisman To'lov: ${escapeHtml(d.counterparty)}</h3>
        <div class="text-xs text-muted">Qoldiq: ${escapeHtml(fmt(p.remaining))}</div>
        <input class="input" name="amount" value="${p.remaining.toString()}" required />
        <input class="input" name="note" placeholder="Izoh" />
        <div class="row-end"><button type="button" class="btn" data-action="close-modal">Bekor</button><button type="submit" class="btn btn-primary">Qayd etish</button></div>
      </form>
    `;
  } else if (kind === 'add_rec') {
    body = `
      <form id="add-rec-form" class="stack-sm">
        <h3 class="text-lg m-0">Takroriy To'lov / Daromad</h3>
        <input class="input" name="title" placeholder="Nomi" required />
        <select class="select" name="type"><option value="expense">Xarajat</option><option value="income">Daromad</option></select>
        <select class="select" name="frequency"><option value="monthly">Oylik</option><option value="weekly">Haftalik</option><option value="yearly">Yillik</option></select>
        <input class="input" name="amount" placeholder="Summa" required />
        <input class="input" name="nextDueDate" type="date" value="${addDays(toCivilDate(new Date()), 7)}" />
        <div class="row-end"><button type="button" class="btn" data-action="close-modal">Bekor</button><button type="submit" class="btn btn-primary">Saqlash</button></div>
      </form>
    `;
  } else if (kind === 'wipe_confirm') {
    body = `
      <div class="stack-md">
        <h3 class="text-lg m-0 text-err">Barcha ma'lumotlarni tozalash</h3>
        <p class="text-sm text-muted m-0">Barcha hamyonlar, tranzaksiyalar, qarzlar, jamg'arma va PIN o'chirilib, ilova 0 UZS toza holatga o'tadi. Davom etasizmi?</p>
        <div class="row-end">
          <button type="button" class="btn" data-action="close-modal">Bekor</button>
          <button type="button" class="btn btn-danger" data-action="confirm-wipe-now">Barcha ma'lumotlarni tozalash</button>
        </div>
      </div>
    `;
  }

  return `<div class="modal-backdrop"><div class="modal-panel">${body}</div></div>`;
}

function render() {
  applyThemeAndA11y();
  const root = document.getElementById('app-root');
  if (!root) return;

  if (!state.pinLock.unlocked) {
    root.innerHTML = renderPinScreen() + (state.toast ? `<div class="toast">${escapeHtml(state.toast)}</div>` : '');
    return;
  }

  const today = toCivilDate(new Date());
  const walletSummary = computeWalletSummary(state.wallets, state.prefs.currency);
  const budgetStatus = evaluateBudgetStatus(state.budgetConfig || createDefaultBudgetConfig(state.prefs.activeAccountId), state.transactions, today);
  const debtSummary = summarizeDebts(state.debts, today);
  const health = computeFinancialHealthScore({ transactions: state.transactions, budgetStatus, walletSummary, debtSummary });
  const insights = generateFinancialInsights({ transactions: state.transactions, budgetStatus, walletSummary, debtSummary, todayCivilDate: today });
  const lang = state.prefs.language;

  let bodyHtml = '';
  if (state.activeTab === 'dashboard') bodyHtml = renderDashboard(today, walletSummary, budgetStatus, debtSummary, health, insights);
  else if (state.activeTab === 'transactions') bodyHtml = renderTransactions(today);
  else if (state.activeTab === 'budget') bodyHtml = renderBudget(budgetStatus, debtSummary);
  else if (state.activeTab === 'intelligence') bodyHtml = renderIntelligence(health);
  else bodyHtml = renderSettings();

  root.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand-row">
          <div class="brand-mark">S</div>
          <div><div class="brand-title">SMART SPEND</div><div class="brand-sub">Build 3.3 • Offline</div></div>
        </div>
        <button class="btn ${state.activeTab === 'dashboard' ? 'btn-primary' : ''}" data-nav="dashboard">🏠 ${escapeHtml(t(lang, 'navHome'))}</button>
        <button class="btn ${state.activeTab === 'transactions' ? 'btn-primary' : ''}" data-nav="transactions">🧾 ${escapeHtml(t(lang, 'navTx'))}</button>
        <button class="btn ${state.activeTab === 'budget' ? 'btn-primary' : ''}" data-nav="budget">🎯 ${escapeHtml(t(lang, 'navBudget'))}</button>
        <button class="btn ${state.activeTab === 'intelligence' ? 'btn-primary' : ''}" data-nav="intelligence">🧠 Aqlli tahlil</button>
        <button class="btn ${state.activeTab === 'settings' ? 'btn-primary' : ''}" data-nav="settings">⚙️ ${escapeHtml(t(lang, 'navSettings'))}</button>
        <div class="sidebar-footer">
          <button class="btn btn-primary w-full" data-action="open-add" data-type="expense">+ ${escapeHtml(t(lang, 'navAdd'))}</button>
          <p class="disclaimer-tiny">${escapeHtml(t(lang, 'notBankNotice'))}</p>
        </div>
      </aside>
      <div class="main-wrap">
        <header class="mobile-header">
          <div class="row-wrap"><div class="brand-mark">S</div><strong>SMART SPEND</strong></div>
          <div class="row-wrap">
            <button class="btn btn-sm" data-nav="intelligence">🧠</button>
            <button class="btn btn-sm" data-action="toggle-mask">${state.prefs.privacyMask ? '👁️' : '🙈'}</button>
          </div>
        </header>
        <main class="main-content">${bodyHtml}</main>
      </div>
    </div>
    <nav class="mobile-nav">
      <button class="nav-item ${state.activeTab === 'dashboard' ? 'active' : ''}" data-nav="dashboard">🏠<span>${escapeHtml(t(lang, 'navHome'))}</span></button>
      <button class="nav-item ${state.activeTab === 'transactions' ? 'active' : ''}" data-nav="transactions">🧾<span>Tarix</span></button>
      <button class="fab-add" data-action="open-add" data-type="expense">+</button>
      <button class="nav-item ${state.activeTab === 'budget' ? 'active' : ''}" data-nav="budget">🎯<span>Budjet</span></button>
      <button class="nav-item ${state.activeTab === 'settings' ? 'active' : ''}" data-nav="settings">⚙️<span>Sozlama</span></button>
    </nav>
    ${renderModal()}
    ${state.toast ? `<div class="toast">${escapeHtml(state.toast)}</div>` : ''}
  `;
}

document.addEventListener('click', async (e) => {
  const navBtn = e.target.closest('[data-nav]');
  if (navBtn) { state.activeTab = navBtn.getAttribute('data-nav'); render(); return; }

  const actBtn = e.target.closest('[data-action]');
  if (!actBtn) return;
  const action = actBtn.getAttribute('data-action');

  try {
    if (action === 'open-add') {
      state.modal = { kind: 'quick_add', payload: { type: actBtn.getAttribute('data-type') || 'expense' } }; render();
    } else if (action === 'open-modal') {
      state.modal = { kind: actBtn.getAttribute('data-kind'), payload: {} }; render();
    } else if (action === 'open-edit-tx') {
      state.modal = { kind: 'edit_tx', payload: { id: actBtn.getAttribute('data-id') } }; render();
    } else if (action === 'open-reconcile') {
      state.modal = { kind: 'reconcile', payload: { id: actBtn.getAttribute('data-id') } }; render();
    } else if (action === 'open-debt-pay') {
      state.modal = { kind: 'debt_pay', payload: { id: actBtn.getAttribute('data-id') } }; render();
    } else if (action === 'close-modal') {
      state.modal = null; render();
    } else if (action === 'confirm-wipe-now') {
      await store.wipeAllData({ confirmToken: 'DELETE_ALL_DATA' });
      state.prefs = saveUiPrefs({ activeAccountId: 'acc_personal', pinState: null });
      state.pinLock = new AppPinLock();
      state.importDraft = null;
      state.modal = null;
      state.activeTab = 'dashboard';
      await initializeCleanWorkspace();
      await refreshState();
      showToast("Barcha ma'lumotlar tozalandi (0 UZS toza holat)");
    } else if (action === 'void-tx') {
      await engine.voidTransaction(state.prefs.activeAccountId, actBtn.getAttribute('data-id'), 'Foydalanuvchi bekor qildi');
      await refreshState(); showToast('Tranzaksiya xavfsiz bekor qilindi');
    } else if (action === 'set-theme') {
      state.prefs = saveUiPrefs({ theme: actBtn.getAttribute('data-val') }); render();
    } else if (action === 'set-mode') {
      state.prefs = saveUiPrefs({ mode: actBtn.getAttribute('data-val') }); render();
    } else if (action === 'set-lang') {
      state.prefs = saveUiPrefs({ language: actBtn.getAttribute('data-val') }); render();
    } else if (action === 'set-currency') {
      state.prefs = saveUiPrefs({ currency: actBtn.getAttribute('data-val') }); render();
    } else if (action === 'set-scale') {
      state.prefs = saveUiPrefs({ textScale: Number(actBtn.getAttribute('data-val')) }); render();
    } else if (action === 'set-settings-sec') {
      state.settingsSection = actBtn.getAttribute('data-val'); render();
    } else if (action === 'toggle-mask') {
      state.prefs = saveUiPrefs({ privacyMask: !state.prefs.privacyMask }); render();
    } else if (action === 'switch-account') {
      state.prefs = saveUiPrefs({ activeAccountId: actBtn.getAttribute('data-id') });
      await refreshState(); showToast('Hisob almashtirildi');
    } else if (action === 'toggle-widget') {
      const k = actBtn.getAttribute('data-key');
      const set = new Set(state.prefs.hiddenWidgets);
      if (set.has(k)) set.delete(k); else set.add(k);
      state.prefs = saveUiPrefs({ hiddenWidgets: Array.from(set) }); render();
    } else if (action === 'move-widget') {
      const idx = Number(actBtn.getAttribute('data-idx'));
      const dir = Number(actBtn.getAttribute('data-dir'));
      const arr = [...state.prefs.widgetOrder];
      if (idx + dir >= 0 && idx + dir < arr.length) {
        [arr[idx], arr[idx + dir]] = [arr[idx + dir], arr[idx]];
        state.prefs = saveUiPrefs({ widgetOrder: arr }); render();
      }
    } else if (action === 'transfer-remainder') {
      const today = toCivilDate(new Date());
      const st = evaluateBudgetStatus(state.budgetConfig, state.transactions, today);
      const src = state.wallets.find((w) => !w.isSavings);
      const dst = state.wallets.find((w) => w.isSavings);
      if (!src || !dst || st.todayRemainingMinor <= 0n) throw new Error("O'tkazish uchun qoldiq yoki jamg'arma hamyoni topilmadi");
      await engine.addTransaction(state.prefs.activeAccountId, {
        type: 'transfer', walletId: src.id, toWalletId: dst.id,
        amount: st.todayRemainingMinor, civilDate: today, merchant: "Kunlik qoldiq jamg'armasi",
      }, { allowDuplicate: true });
      await refreshState(); showToast("Kunlik qoldiq jamg'armaga o'tkazildi");
    } else if (action === 'post-recurring') {
      const rec = state.recurring.find((r) => r.id === actBtn.getAttribute('data-id'));
      if (!rec) return;
      const res = await postRecurringIdempotent(engine, state.prefs.activeAccountId, rec, rec.walletId || state.wallets[0]?.id, rec.nextDueDate);
      await refreshState();
      showToast(res.idempotentReplay ? 'Bu davr allaqachon qayd etilgan (idempotent)' : `"${rec.title}" qayd etildi`);
    } else if (action === 'demo-qr') {
      const qr = parseSoliqQrDemo('https://ofd.soliq.uz/epi?s=24500');
      const w = state.wallets[0];
      if (w) {
        await engine.addTransaction(state.prefs.activeAccountId, {
          type: 'expense', walletId: w.id, amount: qr.amount, civilDate: qr.civilDate,
          category: qr.category, merchant: qr.merchant, note: qr.note, source: qr.source,
        }, { allowDuplicate: true });
        await refreshState(); showToast('DEMO Soliq QR cheki saqlandi');
      }
    } else if (action === 'preview-csv') {
      const txt = document.getElementById('csv-input').value;
      const wid = document.getElementById('csv-wallet').value;
      state.csvText = txt;
      state.csvPreview = prepareCsvImportPreview({
        csvText: txt, accountId: state.prefs.activeAccountId, targetWalletId: wid,
        currency: state.prefs.currency, existingTransactions: state.transactions,
      });
      render(); showToast(`Preview tayyor: ${state.csvPreview.readyCount} ta yangi`);
    } else if (action === 'commit-csv') {
      if (!state.csvPreview) return;
      const res = await commitImportPreview(engine, state.prefs.activeAccountId, state.csvPreview, { userConfirmed: true });
      state.csvPreview = null; await refreshState();
      showToast(`${res.committedCount} ta tranzaksiya import qilindi`);
    } else if (action === 'export-backup') {
      const backup = await store.exportVerifiedBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `smart-spend-backup-${toCivilDate(new Date())}.json`; a.click();
      URL.revokeObjectURL(url); showToast('SHA-256 tasdiqlangan zaxira yuklab olindi');
    } else if (action === 'export-csv') {
      const csv = transactionsToCsv(state.transactions);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `smart-spend-tx-${toCivilDate(new Date())}.csv`; a.click();
      URL.revokeObjectURL(url); showToast('CSV eksport tayyor');
    } else if (action === 'lock-now') {
      state.pinLock.lockSession(); render();
    } else if (action === 'disable-pin') {
      state.prefs = saveUiPrefs({ pinState: state.pinLock.disablePin() }); render();
    }
  } catch (err) {
    showToast(`Xatolik: ${err.message}`);
  }
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    if (e.target.id === 'quick-add-form') {
      const typ = String(fd.get('type'));
      const merchant = String(fd.get('merchant') || '');
      const cat = typ === 'transfer' ? 'transfer' : smartCategorize(merchant, typ).category;
      await engine.addTransaction(state.prefs.activeAccountId, {
        type: typ, walletId: String(fd.get('walletId')), toWalletId: fd.get('toWalletId') ? String(fd.get('toWalletId')) : null,
        amount: String(fd.get('amount')), civilDate: String(fd.get('civilDate')), category: cat, merchant, note: String(fd.get('note') || ''),
      });
      state.modal = null; await refreshState(); showToast('Tranzaksiya atomar saqlandi');
    } else if (e.target.id === 'edit-tx-form') {
      await engine.editTransaction(state.prefs.activeAccountId, e.target.getAttribute('data-id'), {
        amount: String(fd.get('amount')), merchant: String(fd.get('merchant') || ''), civilDate: String(fd.get('civilDate')), note: String(fd.get('note') || ''),
      });
      state.modal = null; await refreshState(); showToast('Tranzaksiya yangilandi');
    } else if (e.target.id === 'add-wallet-form') {
      await engine.createWallet(state.prefs.activeAccountId, {
        name: String(fd.get('name')), type: String(fd.get('type')), initialBalance: String(fd.get('initialBalance')),
      });
      state.modal = null; await refreshState(); showToast('Yangi hamyon yaratildi');
    } else if (e.target.id === 'reconcile-form') {
      await engine.reconcileWallet(state.prefs.activeAccountId, e.target.getAttribute('data-id'), String(fd.get('actual')));
      state.modal = null; await refreshState(); showToast('Balans solishtirildi');
    } else if (e.target.id === 'budget-form') {
      const next = updateBudgetValues(state.budgetConfig, {
        manualDailyLimit: String(fd.get('daily')), weeklyLimit: String(fd.get('weekly')), monthlyLimit: String(fd.get('monthly')),
      });
      await store.adapter.runAtomic(['budgets'], (tx) => tx.put('budgets', next));
      await refreshState(); showToast('Budjet limitlari saqlandi');
    } else if (e.target.id === 'add-goal-form') {
      const g = createSavingsGoalRecord(state.prefs.activeAccountId, {
        name: String(fd.get('name')), targetAmount: String(fd.get('targetAmount')), savedAmount: String(fd.get('savedAmount') || '0'), isEmergencyFund: Boolean(fd.get('isEmergencyFund')),
      }, state.prefs.currency);
      await store.adapter.runAtomic(['savings'], (tx) => tx.put('savings', g));
      state.modal = null; await refreshState(); showToast("Jamg'arma maqsadi yaratildi");
    } else if (e.target.id === 'add-debt-form') {
      const d = createDebtRecord(state.prefs.activeAccountId, {
        direction: String(fd.get('direction')), counterparty: String(fd.get('counterparty')), principalAmount: String(fd.get('principalAmount')), dueDate: String(fd.get('dueDate') || ''),
      }, state.prefs.currency);
      await store.adapter.runAtomic(['debts'], (tx) => tx.put('debts', d));
      state.modal = null; await refreshState(); showToast('Qarz yozuvi saqlandi');
    } else if (e.target.id === 'debt-pay-form') {
      const d = state.debts.find((x) => x.id === e.target.getAttribute('data-id'));
      const updated = applyDebtPayment(d, String(fd.get('amount')), toCivilDate(new Date()), String(fd.get('note') || ''));
      await store.adapter.runAtomic(['debts'], (tx) => tx.put('debts', updated));
      state.modal = null; await refreshState(); showToast("Qisman to'lov qayd etildi");
    } else if (e.target.id === 'add-rec-form') {
      const r = createRecurringRecord(state.prefs.activeAccountId, {
        title: String(fd.get('title')), type: String(fd.get('type')), frequency: String(fd.get('frequency')),
        amount: String(fd.get('amount')), nextDueDate: String(fd.get('nextDueDate')), walletId: state.wallets[0]?.id,
      }, state.prefs.currency);
      await store.adapter.runAtomic(['recurring'], (tx) => tx.put('recurring', r));
      state.modal = null; await refreshState(); showToast("Takroriy to'lov qo'shildi");
    } else if (e.target.id === 'set-pin-form') {
      const st = await state.pinLock.setPin(String(fd.get('pin')));
      state.prefs = saveUiPrefs({ pinState: st }); render(); showToast('PIN qulfi faollashtirildi');
    } else if (e.target.id === 'pin-unlock-form') {
      const res = await state.pinLock.verifyPin(String(fd.get('pin')));
      state.prefs = saveUiPrefs({ pinState: state.pinLock.exportState() });
      if (!res.ok) showToast(`Noto'g'ri PIN (${res.remainingAttempts} urinish qoldi)`);
      else render();
    }
  } catch (err) {
    state.prefs = saveUiPrefs({ pinState: state.pinLock.exportState() });
    showToast(`Xatolik: ${err.message}`);
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'tx-search') { state.txFilter.query = e.target.value; render(); }
  else if (e.target.id === 'wi-cut') { state.whatIf.dailyCut = e.target.value; render(); }
  else if (e.target.id === 'wi-inc') { state.whatIf.extraIncome = e.target.value; render(); }
  else if (e.target.id === 'wi-mo') { state.whatIf.months = e.target.value; render(); }
  else if (e.target.id === 'oc-amt') { state.oppCost.avoided = e.target.value; render(); }
  else if (e.target.id === 'oc-pct') { state.oppCost.yieldPct = e.target.value; render(); }
  else if (e.target.id === 'oc-yr') { state.oppCost.years = e.target.value; render(); }
});

document.addEventListener('change', async (e) => {
  if (e.target.id === 'tx-type') { state.txFilter.type = e.target.value; render(); }
  else if (e.target.id === 'tx-wallet') { state.txFilter.walletId = e.target.value; render(); }
  else if (e.target.id === 'tx-sort') { state.txFilter.sortBy = e.target.value; render(); }
  else if (e.target.id === 'toggle-motion') { state.prefs = saveUiPrefs({ reducedMotion: e.target.checked }); render(); }
  else if (e.target.id === 'toggle-adaptive') {
    const next = updateBudgetValues(state.budgetConfig, { adaptiveEnabled: e.target.checked });
    await store.adapter.runAtomic(['budgets'], (tx) => tx.put('budgets', next));
    await refreshState();
  } else if (e.target.id === 'restore-file') {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await store.restoreFromVerifiedBackup(text);
      await refreshState(); showToast('Zaxira 10-bosqichli tekshiruvdan o\'tdi va tiklandi');
    } catch (err) {
      showToast(`Tiklash rad etildi: ${err.message}`);
    }
  }
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const isCapacitorNative = Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
    if (isCapacitorNative) {
      navigator.serviceWorker.getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
      if ('caches' in window) {
        caches.keys()
          .then((keys) => Promise.all(keys.filter((k) => k.startsWith('smart-spend-')).map((k) => caches.delete(k))))
          .catch(() => {});
      }
    } else {
      navigator.serviceWorker.register('./service-worker.js').catch(() => {});
    }
  });
}

(async () => {
  await store.init();
  await seedIfEmpty();
  await refreshState();
})();
