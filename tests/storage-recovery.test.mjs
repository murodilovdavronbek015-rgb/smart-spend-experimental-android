import test from 'node:test';
import assert from 'node:assert/strict';

import { FinancialStore, InMemoryTransactionalAdapter } from '../src/storage/indexeddb-store.mjs';
import { AtomicLedgerEngine } from '../src/finance/atomic-engine.mjs';
import { migrateSnapshot } from '../src/storage/migrations.mjs';
import { StorageCorruptionError } from '../src/core/errors.mjs';

test('Crash recovery safely marks PENDING journal entries RECOVERED_ABORTED without wiping ledger', async () => {
  const adapter = new InMemoryTransactionalAdapter();
  await adapter.runAtomic(['journal', 'wallets'], (tx) => {
    tx.put('wallets', { id: 'w1', accountId: 'acc_1', name: 'Naqd', type: 'cash', currency: 'UZS', balanceMinor: '50000' });
    tx.put('journal', { id: 'j_unfinished', accountId: 'acc_1', txId: 'tx_lost', state: 'PENDING' });
  });

  const store = new FinancialStore(adapter);
  const recovery = await store.init();
  assert.equal(recovery.recoveredPendingCount, 1);

  const wallets = await adapter.getAll('wallets');
  assert.equal(wallets.length, 1);
  assert.equal(wallets[0].balanceMinor, '50000');

  const journal = await adapter.getAll('journal');
  assert.equal(journal[0].state, 'RECOVERED_ABORTED');
});

test('SHA-256 verified backup export & transactional restore rejects tampered backups without touching live DB', async () => {
  const adapter = new InMemoryTransactionalAdapter();
  const store = new FinancialStore(adapter);
  await store.init();
  const engine = new AtomicLedgerEngine(store);
  await engine.ensureAccount('acc_1', 'Main', 'UZS');
  const w = await engine.createWallet('acc_1', { name: 'Humo', type: 'humo', initialBalance: '300000' });

  const backup = await store.exportVerifiedBackup();
  assert.equal(backup.integrity.algorithm, 'SHA-256');
  assert.equal(backup.integrity.sha256.length, 64);

  // Tamper with backup payload
  const tampered = JSON.parse(JSON.stringify(backup));
  tampered.payload.wallets[0].balanceMinor = '999999999';

  await assert.rejects(() => store.restoreFromVerifiedBackup(tampered), StorageCorruptionError);

  // Live DB must remain untouched
  const liveWallets = await engine.getWallets('acc_1');
  assert.equal(liveWallets.find((x) => x.id === w.id).balanceMinor, '300000');

  // Valid restore into a clean store succeeds
  const store2 = new FinancialStore(new InMemoryTransactionalAdapter());
  await store2.init();
  const restored = await store2.restoreFromVerifiedBackup(JSON.stringify(backup));
  assert.equal(restored.restored, true);
  assert.equal(restored.counts.wallets, 1);
});

test('Schema migration v1 -> v2 converts legacy float balances into BigInt minor strings safely', () => {
  const legacyV1 = {
    wallets: [{ id: 'w1', name: 'Naqd', type: 'cash', balance: 45000 }],
    transactions: [{ id: 't1', type: 'expense', walletId: 'w1', amount: 16000, date: '2026-05-01T10:00:00Z' }],
  };
  const migrated = migrateSnapshot(legacyV1, 1);
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.data.wallets[0].balanceMinor, '45000');
  assert.equal(migrated.data.transactions[0].amountMinor, '16000');
  assert.equal(migrated.data.transactions[0].civilDate, '2026-05-01');
});
