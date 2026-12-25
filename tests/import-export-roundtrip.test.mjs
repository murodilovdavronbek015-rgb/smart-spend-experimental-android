import test from 'node:test';
import assert from 'node:assert/strict';

import { FinancialStore, InMemoryTransactionalAdapter } from '../src/storage/indexeddb-store.mjs';
import { AtomicLedgerEngine } from '../src/finance/atomic-engine.mjs';
import { transactionsToCsv, prepareCsvImportPreview, commitImportPreview } from '../src/import-export/import-pipeline.mjs';
import { formatMoney, MAX_SAFE_MINOR } from '../src/core/money.mjs';

test('Export -> Import CSV round-trip preserves exact BigInt minor amounts and civil dates', async () => {
  const storeA = new FinancialStore(new InMemoryTransactionalAdapter());
  await storeA.init();
  const engineA = new AtomicLedgerEngine(storeA);
  await engineA.ensureAccount('acc_1');
  const wA = await engineA.createWallet('acc_1', { name: 'Humo', type: 'humo', initialBalance: '1000000' });

  await engineA.addTransaction('acc_1', {
    type: 'expense',
    walletId: wA.id,
    amount: '16000',
    civilDate: '2026-05-10',
    category: 'food',
    merchant: 'Korzinka',
    note: 'Tushlik',
  });
  await engineA.addTransaction('acc_1', {
    type: 'income',
    walletId: wA.id,
    amount: '517880',
    civilDate: '2026-05-01',
    category: 'stipend',
    merchant: 'ADU Stipendiya',
    note: 'May oyi',
  });

  const exportedCsv = transactionsToCsv(await engineA.getTransactions('acc_1'));

  // Import into a fresh storeB
  const storeB = new FinancialStore(new InMemoryTransactionalAdapter());
  await storeB.init();
  const engineB = new AtomicLedgerEngine(storeB);
  await engineB.ensureAccount('acc_1');
  const wB = await engineB.createWallet('acc_1', { name: 'Humo', type: 'humo', initialBalance: '1000000' });

  const preview = prepareCsvImportPreview({
    csvText: exportedCsv,
    accountId: 'acc_1',
    targetWalletId: wB.id,
    currency: 'UZS',
    existingTransactions: [],
  });
  assert.equal(preview.readyCount, 2);
  assert.equal(preview.rejectedCount, 0);

  await commitImportPreview(engineB, 'acc_1', preview, { userConfirmed: true });

  // Final wallet balance in storeB must match storeA exactly
  const balA = (await engineA.getWallets('acc_1'))[0].balanceMinor;
  const balB = (await engineB.getWallets('acc_1'))[0].balanceMinor;
  assert.equal(balB, balA);
  assert.equal(balB, '1501880');
});

test('Maximum safe monetary value formats cleanly without precision loss or scientific notation', () => {
  const formattedUzs = formatMoney(MAX_SAFE_MINOR, 'UZS');
  assert.equal(formattedUzs, "9 000 000 000 000 000 so'm");
  assert.equal(formattedUzs.includes('e+'), false);

  const formattedUsd = formatMoney(MAX_SAFE_MINOR, 'USD');
  assert.equal(formattedUsd, '$90 000 000 000 000.00');
});
