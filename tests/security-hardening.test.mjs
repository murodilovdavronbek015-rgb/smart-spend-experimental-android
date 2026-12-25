import test from 'node:test';
import assert from 'node:assert/strict';

import { sanitizeCsvCell, transactionsToCsv, prepareCsvImportPreview } from '../src/import-export/import-pipeline.mjs';
import { AppPinLock } from '../src/security/security-service.mjs';
import { escapeHtml } from '../src/core/validation.mjs';
import { FinancialStore, InMemoryTransactionalAdapter } from '../src/storage/indexeddb-store.mjs';
import { RateLimitError, ValidationError } from '../src/core/errors.mjs';

test('CSV Formula Injection defense neutralizes =, +, -, @, and leading tab payloads', () => {
  assert.equal(sanitizeCsvCell('=CMD|\' /C calc\'!A0'), '"\'=CMD|\' /C calc\'!A0"');
  assert.equal(sanitizeCsvCell('+1+1'), '"\'+1+1"');
  assert.equal(sanitizeCsvCell('-2+3'), '"\'-2+3"');
  assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), '"\'@SUM(A1:A2)"');
  assert.equal(sanitizeCsvCell('\t=1+1'), '"\'\t=1+1"');
  assert.equal(sanitizeCsvCell('Korzinka'), '"Korzinka"');

  const csv = transactionsToCsv([
    {
      civilDate: '2026-05-10',
      type: 'expense',
      amountMinor: '15000',
      currency: 'UZS',
      category: 'food',
      merchant: '=HYPERLINK("http://evil.example","Click")',
      note: 'Normal note',
      status: 'posted',
    },
  ]);
  assert.ok(csv.includes('"\'=HYPERLINK(""http://evil.example"",""Click"")"'));
});

test('XSS escaping neutralizes script tags, img onerror, and quote breakouts', () => {
  const payload = `<img src=x onerror="alert('xss')"><script>fetch('http://evil')</script>`;
  const escaped = escapeHtml(payload);
  assert.equal(escaped.includes('<'), false);
  assert.equal(escaped.includes('>'), false);
  assert.equal(escaped.includes('"'), false);
});

test('PIN lock resists bypass attempts and preserves lockout state across re-instantiation', async () => {
  const lock = new AppPinLock();
  await assert.rejects(() => lock.setPin(''), ValidationError);
  await assert.rejects(() => lock.setPin('abcd'), ValidationError);
  await assert.rejects(() => lock.setPin('123'), ValidationError);

  await lock.setPin('1357');
  lock.lockSession();

  const t0 = 1_700_000_000_000;
  for (let i = 0; i < 4; i++) {
    const r = await lock.verifyPin('9999', t0 + i * 10);
    assert.equal(r.ok, false);
  }
  await assert.rejects(() => lock.verifyPin('9999', t0 + 50), RateLimitError);

  // Re-hydrate from persisted state: lockout must STILL be active (cannot bypass by reload)
  const reloaded = new AppPinLock(lock.exportState());
  await assert.rejects(() => reloaded.verifyPin('1357', t0 + 5000), RateLimitError);
  assert.match(reloaded.exportState().securityNote, /not IndexedDB cryptographic encryption/i);
});

test('Destructive wipe blocks execution without explicit DELETE_ALL_DATA token', async () => {
  const store = new FinancialStore(new InMemoryTransactionalAdapter());
  await store.init();
  await assert.rejects(() => store.wipeAllData({ confirmToken: '' }), ValidationError);
  await assert.rejects(() => store.wipeAllData({ confirmToken: 'yes' }), ValidationError);
  const ok = await store.wipeAllData({ confirmToken: 'DELETE_ALL_DATA' });
  assert.equal(ok.wiped, true);
});

test('CSV import rejects files containing prohibited CVV/OTP/16-digit PAN secrets', () => {
  const secretCsv = 'date,type,amount,merchant,note\n2026-05-10,expense,10000,Bank,OTP kod 445566';
  assert.throws(
    () =>
      prepareCsvImportPreview({
        csvText: secretCsv,
        accountId: 'acc_1',
        targetWalletId: 'w1',
        currency: 'UZS',
      }),
    ValidationError
  );
});

test('Destructive wipe persists lastWipedAt and ui/app.js never re-seeds demo data after reset', async () => {
  const { readFileSync } = await import('node:fs');
  const { AtomicLedgerEngine } = await import('../src/finance/atomic-engine.mjs');
  const store = new FinancialStore(new InMemoryTransactionalAdapter());
  await store.init();
  const engine = new AtomicLedgerEngine(store);
  await engine.ensureAccount('acc_1', 'Personal', 'UZS');
  await engine.createWallet('acc_1', { name: 'Cash', type: 'cash', initialBalance: '50000' });

  await store.wipeAllData({ confirmToken: 'DELETE_ALL_DATA' });

  assert.equal((await store.adapter.getAll('wallets')).length, 0);
  assert.equal((await store.adapter.getAll('transactions')).length, 0);
  const wipedMeta = await store.adapter.get('meta', 'lastWipedAt');
  assert.ok(wipedMeta && typeof wipedMeta.value === 'string', 'lastWipedAt meta marker must persist after wipe');

  const appJs = readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
  const wipeIdx = appJs.indexOf("action === 'confirm-wipe-now'");
  assert.ok(wipeIdx > 0, 'confirm-wipe-now button action must exist in ui/app.js');
  const wipeHandler = appJs.slice(wipeIdx, appJs.indexOf("} else if (action === 'void-tx')", wipeIdx));
  assert.ok(!wipeHandler.includes('seedIfEmpty'), 'confirm-wipe-now must NOT call seedIfEmpty() after wipe');
  assert.ok(wipeHandler.includes('initializeCleanWorkspace'), 'confirm-wipe-now must initialize a 0 UZS clean workspace');
  assert.ok(wipeHandler.includes("confirmToken: 'DELETE_ALL_DATA'"), 'confirm-wipe-now must pass explicit DELETE_ALL_DATA token to store.wipeAllData');
  assert.ok(!appJs.includes('PinLockManager'), 'ui/app.js must never reference undefined PinLockManager (must use AppPinLock)');
  assert.ok(wipeHandler.includes('new AppPinLock()'), 'confirm-wipe-now must reset PIN lock via imported AppPinLock');
  assert.ok(appJs.includes("get('meta', 'lastWipedAt')"), 'seedIfEmpty must respect lastWipedAt so demo data does not return on restart');
});
