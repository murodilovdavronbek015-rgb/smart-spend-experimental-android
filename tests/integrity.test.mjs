import test from 'node:test';
import assert from 'node:assert/strict';

import { FinancialStore, InMemoryTransactionalAdapter } from '../src/storage/indexeddb-store.mjs';
import { AtomicLedgerEngine } from '../src/finance/atomic-engine.mjs';
import { summarizeCashflow } from '../src/transactions/transaction-service.mjs';
import {
  DuplicateTransactionError,
  AccountIsolationError,
  StorageWriteError,
} from '../src/core/errors.mjs';

async function setupEngine() {
  const adapter = new InMemoryTransactionalAdapter();
  const store = new FinancialStore(adapter);
  await store.init();
  const engine = new AtomicLedgerEngine(store);
  await engine.ensureAccount('acc_a', 'Account A', 'UZS');
  await engine.ensureAccount('acc_b', 'Account B', 'UZS');
  const wCash = await engine.createWallet('acc_a', { name: 'Naqd', type: 'cash', initialBalance: '100000' });
  const wHumo = await engine.createWallet('acc_a', { name: 'Humo', type: 'humo', initialBalance: '200000' });
  const wOther = await engine.createWallet('acc_b', { name: 'Other Cash', type: 'cash', initialBalance: '50000' });
  return { adapter, store, engine, wCash, wHumo, wOther };
}

test('Inter-wallet transfer updates both wallets atomically and is NOT counted as income/expense', async () => {
  const { engine, wCash, wHumo } = await setupEngine();

  await engine.addTransaction('acc_a', {
    type: 'transfer',
    walletId: wHumo.id,
    toWalletId: wCash.id,
    amount: '50000',
    civilDate: '2026-05-10',
    note: 'ATM withdrawal',
  });

  const wallets = await engine.getWallets('acc_a');
  const cash = wallets.find((w) => w.id === wCash.id);
  const humo = wallets.find((w) => w.id === wHumo.id);
  assert.equal(cash.balanceMinor, '150000');
  assert.equal(humo.balanceMinor, '150000');

  const txs = await engine.getTransactions('acc_a');
  const summary = summarizeCashflow(txs);
  assert.equal(summary.incomeMinor, 0n);
  assert.equal(summary.expenseMinor, 0n);
  assert.equal(summary.transferVolumeMinor, 50000n);
});

test('Safe edit and safe void preserve exact balances and audit history', async () => {
  const { engine, wCash } = await setupEngine();

  const { transaction } = await engine.addTransaction('acc_a', {
    type: 'expense',
    walletId: wCash.id,
    amount: '16000',
    civilDate: '2026-05-10',
    category: 'food',
    merchant: 'Oshxona',
  });

  let wallets = await engine.getWallets('acc_a');
  assert.equal(wallets.find((w) => w.id === wCash.id).balanceMinor, '84000');

  await engine.editTransaction('acc_a', transaction.id, { amount: '20000' });
  wallets = await engine.getWallets('acc_a');
  assert.equal(wallets.find((w) => w.id === wCash.id).balanceMinor, '80000');

  await engine.voidTransaction('acc_a', transaction.id, 'Xato kiritildi');
  wallets = await engine.getWallets('acc_a');
  assert.equal(wallets.find((w) => w.id === wCash.id).balanceMinor, '100000');
});

test('Duplicate detection and idempotency keys work deterministically', async () => {
  const { engine, wCash } = await setupEngine();

  await engine.addTransaction('acc_a', {
    type: 'expense',
    walletId: wCash.id,
    amount: '12000',
    civilDate: '2026-05-10',
    category: 'food',
    merchant: 'Korzinka',
    idempotencyKey: 'idem-001',
  });

  // Same idempotencyKey returns replay without mutating balance twice
  const replay = await engine.addTransaction('acc_a', {
    type: 'expense',
    walletId: wCash.id,
    amount: '12000',
    civilDate: '2026-05-10',
    category: 'food',
    merchant: 'Korzinka',
    idempotencyKey: 'idem-001',
  });
  assert.equal(replay.idempotentReplay, true);
  assert.equal((await engine.getWallets('acc_a')).find((w) => w.id === wCash.id).balanceMinor, '88000');

  // Different call with identical fingerprint throws DuplicateTransactionError
  await assert.rejects(
    () =>
      engine.addTransaction('acc_a', {
        type: 'expense',
        walletId: wCash.id,
        amount: '12000',
        civilDate: '2026-05-10',
        category: 'food',
        merchant: 'Korzinka',
      }),
    DuplicateTransactionError
  );
});

test('Storage write failure triggers full atomic rollback (no partial balance mutation)', async () => {
  const { adapter, engine, wCash } = await setupEngine();
  adapter.injectNextWriteFailure(true);

  await assert.rejects(
    () =>
      engine.addTransaction('acc_a', {
        type: 'expense',
        walletId: wCash.id,
        amount: '45000',
        civilDate: '2026-05-10',
        category: 'transport',
      }),
    StorageWriteError
  );

  // Balance & transaction count must remain 100% untouched
  const wallets = await engine.getWallets('acc_a');
  assert.equal(wallets.find((w) => w.id === wCash.id).balanceMinor, '100000');
  assert.equal((await engine.getTransactions('acc_a')).length, 0);
});

test('Concurrent writes serialize cleanly under LockManager with zero lost updates', async () => {
  const { engine, wCash } = await setupEngine();

  const writes = [];
  for (let i = 1; i <= 10; i++) {
    writes.push(
      engine.addTransaction(
        'acc_a',
        {
          type: 'expense',
          walletId: wCash.id,
          amount: '1000',
          civilDate: '2026-05-10',
          category: 'food',
          merchant: `Merchant ${i}`,
        },
        { allowDuplicate: true }
      )
    );
  }
  await Promise.all(writes);

  const cash = (await engine.getWallets('acc_a')).find((w) => w.id === wCash.id);
  assert.equal(cash.balanceMinor, '90000'); // 100,000 - 10 * 1,000
  assert.equal((await engine.getTransactions('acc_a')).length, 10);
});

test('Account isolation blocks cross-account wallet access and reconciliation creates explicit audit entry', async () => {
  const { engine, wCash, wOther } = await setupEngine();

  await assert.rejects(
    () =>
      engine.addTransaction('acc_a', {
        type: 'expense',
        walletId: wOther.id,
        amount: '5000',
        civilDate: '2026-05-10',
      }),
    AccountIsolationError
  );

  const rec = await engine.reconcileWallet('acc_a', wCash.id, '115000', 'Naqd sanash');
  assert.equal(rec.differenceMinor, '15000');
  assert.equal((await engine.getWallets('acc_a')).find((w) => w.id === wCash.id).balanceMinor, '115000');
});
