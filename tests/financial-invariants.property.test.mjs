import test from 'node:test';
import assert from 'node:assert/strict';

import { FinancialStore, InMemoryTransactionalAdapter } from '../src/storage/indexeddb-store.mjs';
import { AtomicLedgerEngine } from '../src/finance/atomic-engine.mjs';
import { summarizeCashflow } from '../src/transactions/transaction-service.mjs';
import { createRecurringRecord, postRecurringIdempotent } from '../src/analytics/recurring-service.mjs';
import { deserializeMinor } from '../src/core/money.mjs';
import { StorageWriteError } from '../src/core/errors.mjs';

// Deterministic PRNG (Mulberry32) so property tests are 100% reproducible
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('Property-based invariant: conservation of money across 120 randomized multi-wallet operations', async () => {
  const rand = mulberry32(20261223);
  const store = new FinancialStore(new InMemoryTransactionalAdapter());
  await store.init();
  const engine = new AtomicLedgerEngine(store);
  await engine.ensureAccount('acc_prop', 'Property Test', 'UZS');

  const initBalances = [500000n, 300000n, 200000n];
  const wallets = [
    await engine.createWallet('acc_prop', { name: 'Cash', type: 'cash', initialBalance: initBalances[0].toString() }),
    await engine.createWallet('acc_prop', { name: 'Humo', type: 'humo', initialBalance: initBalances[1].toString() }),
    await engine.createWallet('acc_prop', { name: 'Savings', type: 'savings', isSavings: true, initialBalance: initBalances[2].toString() }),
  ];

  const initialSum = initBalances.reduce((a, b) => a + b, 0n);
  const postedIds = [];

  for (let i = 0; i < 120; i++) {
    const roll = rand();
    const wIdx = Math.floor(rand() * wallets.length);
    const amt = BigInt(1000 + Math.floor(rand() * 25000));
    const day = String(1 + (i % 28)).padStart(2, '0');
    const civilDate = `2026-05-${day}`;

    if (roll < 0.35) {
      const { transaction } = await engine.addTransaction(
        'acc_prop',
        { type: 'expense', walletId: wallets[wIdx].id, amount: amt, civilDate, category: 'food', merchant: `M${i}` },
        { allowDuplicate: true }
      );
      postedIds.push(transaction.id);
    } else if (roll < 0.55) {
      const { transaction } = await engine.addTransaction(
        'acc_prop',
        { type: 'income', walletId: wallets[wIdx].id, amount: amt, civilDate, category: 'salary', merchant: `Inc${i}` },
        { allowDuplicate: true }
      );
      postedIds.push(transaction.id);
    } else if (roll < 0.8) {
      const dstIdx = (wIdx + 1) % wallets.length;
      const { transaction } = await engine.addTransaction(
        'acc_prop',
        { type: 'transfer', walletId: wallets[wIdx].id, toWalletId: wallets[dstIdx].id, amount: amt, civilDate, note: `T${i}` },
        { allowDuplicate: true }
      );
      postedIds.push(transaction.id);
    } else if (roll < 0.9 && postedIds.length > 0) {
      const idToEdit = postedIds[Math.floor(rand() * postedIds.length)];
      try {
        await engine.editTransaction('acc_prop', idToEdit, { amount: amt });
      } catch {
        // Ignore if already voided
      }
    } else if (postedIds.length > 0) {
      const idToVoid = postedIds[Math.floor(rand() * postedIds.length)];
      await engine.voidTransaction('acc_prop', idToVoid, 'Property void');
    }
  }

  const finalWallets = await engine.getWallets('acc_prop');
  const finalWalletSum = finalWallets.reduce((acc, w) => acc + deserializeMinor(w.balanceMinor), 0n);

  const activeTxs = await engine.getTransactions('acc_prop');
  const cashflow = summarizeCashflow(activeTxs);
  const reconciliationSum = activeTxs
    .filter((t) => t.type === 'reconciliation')
    .reduce((acc, t) => acc + deserializeMinor(t.amountMinor), 0n);

  // Fundamental accounting invariant: Initial + Income - Expense + Reconciliation === Final Wallet Sum
  // Transfers MUST cancel out to 0 net change and NEVER leak into income or expense!
  assert.equal(finalWalletSum, initialSum + cashflow.incomeMinor - cashflow.expenseMinor + reconciliationSum);
});

test('Recurring transaction idempotency prevents double-posting for the same billing cycle', async () => {
  const store = new FinancialStore(new InMemoryTransactionalAdapter());
  await store.init();
  const engine = new AtomicLedgerEngine(store);
  await engine.ensureAccount('acc_1');
  const w = await engine.createWallet('acc_1', { name: 'Humo', type: 'humo', initialBalance: '200000' });
  const rec = createRecurringRecord('acc_1', {
    title: 'Beeline Internet',
    type: 'expense',
    amount: '45000',
    frequency: 'monthly',
    nextDueDate: '2026-05-15',
    walletId: w.id,
  });

  const first = await postRecurringIdempotent(engine, 'acc_1', rec, w.id, '2026-05-15');
  assert.equal(first.idempotentReplay, false);

  const second = await postRecurringIdempotent(engine, 'acc_1', rec, w.id, '2026-05-15');
  assert.equal(second.idempotentReplay, true);
  assert.equal(second.transaction.id, first.transaction.id);

  // Balance deducted only ONCE (200,000 - 45,000 = 155,000)
  assert.equal((await engine.getWallets('acc_1'))[0].balanceMinor, '155000');
});

test('Storage QuotaExceededError triggers full atomic rollback with zero balance drift', async () => {
  const adapter = new InMemoryTransactionalAdapter();
  const store = new FinancialStore(adapter);
  await store.init();
  const engine = new AtomicLedgerEngine(store);
  await engine.ensureAccount('acc_1');
  const w = await engine.createWallet('acc_1', { name: 'Naqd', type: 'cash', initialBalance: '100000' });

  adapter.injectNextQuotaFailure(true);
  await assert.rejects(
    () =>
      engine.addTransaction('acc_1', {
        type: 'expense',
        walletId: w.id,
        amount: '30000',
        civilDate: '2026-05-10',
        category: 'food',
      }),
    (err) => err instanceof StorageWriteError && err.details?.reason === 'QUOTA_EXCEEDED'
  );

  assert.equal((await engine.getWallets('acc_1'))[0].balanceMinor, '100000');
  assert.equal((await engine.getTransactions('acc_1')).length, 0);
});
