import test from 'node:test';
import assert from 'node:assert/strict';

import { FinancialStore, InMemoryTransactionalAdapter } from '../src/storage/indexeddb-store.mjs';
import { AtomicLedgerEngine } from '../src/finance/atomic-engine.mjs';
import { createVerifiedBackup, verifyBackupEnvelope } from '../src/storage/backup-verify.mjs';
import { StorageCorruptionError, StorageWriteError } from '../src/core/errors.mjs';

async function createBaselineStore() {
  const adapter = new InMemoryTransactionalAdapter();
  const store = new FinancialStore(adapter);
  await store.init();
  const engine = new AtomicLedgerEngine(store);
  await engine.ensureAccount('acc_1', 'Main Account', 'UZS');
  const w1 = await engine.createWallet('acc_1', { name: 'Naqd', type: 'cash', initialBalance: '250000' });
  await engine.addTransaction('acc_1', {
    type: 'expense',
    walletId: w1.id,
    amount: '16000',
    civilDate: '2026-05-10',
    category: 'food',
    merchant: 'Oshxona',
  });
  return { adapter, store, engine, w1 };
}

test('Backup hardening rejects oversized backup files (> maxBytes)', async () => {
  const { store } = await createBaselineStore();
  const backup = await store.exportVerifiedBackup();
  const raw = JSON.stringify(backup);
  await assert.rejects(() => verifyBackupEnvelope(raw, { maxBytes: 100 }), StorageCorruptionError);
});

test('Backup hardening rejects invalid civil dates (e.g., 2026-02-29) even with valid SHA-256', async () => {
  const { store } = await createBaselineStore();
  const backup = await store.exportVerifiedBackup();
  const badPayload = JSON.parse(JSON.stringify(backup.payload));
  badPayload.transactions[0].civilDate = '2026-02-29'; // Invalid leap day
  const reSigned = await createVerifiedBackup(badPayload, 2);

  await assert.rejects(() => store.restoreFromVerifiedBackup(reSigned), StorageCorruptionError);
});

test('Backup hardening rejects duplicate primary IDs and broken referential integrity', async () => {
  const { store } = await createBaselineStore();
  const backup = await store.exportVerifiedBackup();

  // Duplicate wallet ID
  const dupPayload = JSON.parse(JSON.stringify(backup.payload));
  dupPayload.wallets.push({ ...dupPayload.wallets[0] });
  const dupSigned = await createVerifiedBackup(dupPayload, 2);
  await assert.rejects(() => store.restoreFromVerifiedBackup(dupSigned), StorageCorruptionError);

  // Broken referential integrity: transaction points to non-existent wallet
  const refPayload = JSON.parse(JSON.stringify(backup.payload));
  refPayload.transactions[0].walletId = 'wal_nonexistent';
  const refSigned = await createVerifiedBackup(refPayload, 2);
  await assert.rejects(() => store.restoreFromVerifiedBackup(refSigned), StorageCorruptionError);
});

test('Backup hardening rejects overflow/non-positive monetary amounts and unsupported schema versions', async () => {
  const { store } = await createBaselineStore();
  const backup = await store.exportVerifiedBackup();

  const badAmt = JSON.parse(JSON.stringify(backup.payload));
  badAmt.transactions[0].amountMinor = '0';
  await assert.rejects(async () => store.restoreFromVerifiedBackup(await createVerifiedBackup(badAmt, 2)), StorageCorruptionError);

  const futureSchema = await createVerifiedBackup(backup.payload, 99);
  await assert.rejects(() => store.restoreFromVerifiedBackup(futureSchema), StorageCorruptionError);
});

test('Transactional restore captures pre-restore snapshot and rolls back completely on write failure', async () => {
  const { adapter, store, engine, w1 } = await createBaselineStore();
  const validBackup = await store.exportVerifiedBackup();

  // Modify live DB so we can verify rollback keeps live DB intact
  await engine.addTransaction('acc_1', {
    type: 'income',
    walletId: w1.id,
    amount: '100000',
    civilDate: '2026-05-11',
    category: 'salary',
    merchant: 'Live Salary',
  });
  const liveBefore = (await engine.getWallets('acc_1'))[0].balanceMinor;
  assert.equal(liveBefore, '334000');

  // Inject failure during restore commit
  adapter.injectNextWriteFailure(true);
  await assert.rejects(() => store.restoreFromVerifiedBackup(validBackup), StorageWriteError);

  // Pre-restore snapshot was captured AND live DB remained 100% intact
  assert.ok(store.lastPreRestoreBackup?.integrity?.sha256);
  const liveAfter = (await engine.getWallets('acc_1'))[0].balanceMinor;
  assert.equal(liveAfter, '334000');
});
