import test from 'node:test';
import assert from 'node:assert/strict';

import { FinancialStore, InMemoryTransactionalAdapter } from '../src/storage/indexeddb-store.mjs';
import { AtomicLedgerEngine } from '../src/finance/atomic-engine.mjs';
import { createDefaultBudgetConfig, evaluateBudgetStatus } from '../src/budgets/budget-service.mjs';
import { createDebtRecord, applyDebtPayment, getDebtProgress } from '../src/debts/debt-service.mjs';
import {
  smartCategorize,
  calculateOpportunityCost,
  computeFinancialHealthScore,
  runWhatIfSimulation,
} from '../src/intelligence/smart-engine.mjs';
import {
  prepareCsvImportPreview,
  commitImportPreview,
  parseSoliqQrDemo,
} from '../src/import-export/import-pipeline.mjs';
import { ValidationError } from '../src/core/errors.mjs';

test('Uzbekistan merchant categorization recognizes local brands deterministically', () => {
  assert.equal(smartCategorize('Korzinka Andijon').category, 'food');
  assert.equal(smartCategorize('Yandex Go safar').category, 'transport');
  assert.equal(smartCategorize('Beeline internet').category, 'utilities');
  assert.equal(smartCategorize('ADU stipendiya', 'income').category, 'stipend');
});

test('Over-limit expense triggers warning but NEVER blocks saving the real expense', async () => {
  const store = new FinancialStore(new InMemoryTransactionalAdapter());
  await store.init();
  const engine = new AtomicLedgerEngine(store);
  await engine.ensureAccount('acc_1');
  const w = await engine.createWallet('acc_1', { name: 'Naqd', type: 'cash', initialBalance: '100000' });

  // Default daily limit is 16,000 UZS; spend 25,000 UZS
  const { transaction } = await engine.addTransaction('acc_1', {
    type: 'expense',
    walletId: w.id,
    amount: '25000',
    civilDate: '2026-05-10',
    category: 'food',
  });
  assert.equal(transaction.status, 'posted');

  const cfg = createDefaultBudgetConfig('acc_1', 'UZS');
  const status = evaluateBudgetStatus(cfg, await engine.getTransactions('acc_1'), '2026-05-10');
  assert.equal(status.isOverDailyLimit, true);
  assert.equal(status.todaySpentMinor, 25000n);
});

test('Debt partial payments track history and block overpayment', () => {
  let debt = createDebtRecord('acc_1', {
    direction: 'nasiya',
    counterparty: 'Texnomart',
    principalAmount: '600000',
    dueDate: '2026-06-01',
  });
  debt = applyDebtPayment(debt, '200000', '2026-05-10', '1-to\'lov');
  debt = applyDebtPayment(debt, '150000', '2026-05-20', '2-to\'lov');
  assert.equal(debt.payments.length, 2);
  assert.equal(getDebtProgress(debt).remaining, 250000n);
  assert.equal(debt.status, 'active');

  assert.throws(() => applyDebtPayment(debt, '300000', '2026-05-25'), ValidationError);
  debt = applyDebtPayment(debt, '250000', '2026-05-30', 'Yakuniy');
  assert.equal(debt.status, 'settled');
});

test('Financial Health Score returns N/A on insufficient data and never mixes Opportunity Cost with real balance', () => {
  const opp = calculateOpportunityCost(16000n, 1800, 1);
  assert.equal(opp.isRealBalance, false);
  assert.equal(opp.projectedValueMinor, 18880n);

  const sim = runWhatIfSimulation({
    currentMonthlyExpenseMinor: 500000n,
    currentMonthlyIncomeMinor: 600000n,
    dailyCutMinor: 5000n,
    months: 6,
  });
  assert.equal(sim.isRealBalance, false);
  assert.equal(sim.monthlyGainMinor, 150000n);

  const healthNA = computeFinancialHealthScore({
    transactions: [{ type: 'expense', amountMinor: '10000', status: 'posted' }],
    budgetStatus: { monthlyPercentUsed: 10 },
    walletSummary: { totalMinor: 100000n, realSavingsMinor: 20000n },
    debtSummary: { totalBorrowedRemaining: 0n, totalNasiyaRemaining: 0n },
  });
  assert.equal(healthNA.score, null);
  assert.equal(healthNA.display, 'N/A');
});

test('8-stage CSV import pipeline detects duplicates, requires confirmation, and commits atomically', async () => {
  const store = new FinancialStore(new InMemoryTransactionalAdapter());
  await store.init();
  const engine = new AtomicLedgerEngine(store);
  await engine.ensureAccount('acc_1');
  const w = await engine.createWallet('acc_1', { name: 'Humo', type: 'humo', initialBalance: '500000' });

  const csv = [
    'date,type,amount,merchant,note',
    '2026-05-10,expense,18000,Korzinka,Non va sut',
    '2026-05-10,expense,18000,Korzinka,Non va sut', // duplicate in same file
    '2026-05-11,expense,-500,BadRow,Invalid negative', // rejected
  ].join('\n');

  const preview = prepareCsvImportPreview({
    csvText: csv,
    accountId: 'acc_1',
    targetWalletId: w.id,
    currency: 'UZS',
    existingTransactions: [],
  });

  assert.equal(preview.readyCount, 1);
  assert.equal(preview.duplicateCount, 1);
  assert.equal(preview.rejectedCount, 1);

  // Must fail without explicit confirmation
  await assert.rejects(() => commitImportPreview(engine, 'acc_1', preview, { userConfirmed: false }), ValidationError);

  const committed = await commitImportPreview(engine, 'acc_1', preview, { userConfirmed: true });
  assert.equal(committed.committedCount, 1);
  assert.equal((await engine.getWallets('acc_1'))[0].balanceMinor, '482000');

  const qr = parseSoliqQrDemo('https://ofd.soliq.uz/epi?s=32000&d=2026-05-10');
  assert.equal(qr.isDemo, true);
  assert.equal(qr.badge, 'DEMO');
  assert.equal(qr.amount, '32000');
});
