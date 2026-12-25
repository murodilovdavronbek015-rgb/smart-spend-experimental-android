import test from 'node:test';
import assert from 'node:assert/strict';

import { AppPinLock, containsProhibitedSecret } from '../src/security/security-service.mjs';
import { escapeHtml } from '../src/core/validation.mjs';
import { t } from '../src/localization/i18n.mjs';
import { CloudSyncAdapter } from '../src/sync/cloud-sync-adapter.mjs';
import { RateLimitError } from '../src/core/errors.mjs';

test('PIN lock enforces rate limiting and progressive lockout after 5 wrong attempts', async () => {
  const lock = new AppPinLock();
  await lock.setPin('2468');
  lock.lockSession();
  assert.equal(lock.unlocked, false);

  const baseNow = 1_700_000_000_000;
  for (let i = 0; i < 4; i++) {
    const res = await lock.verifyPin('0000', baseNow + i * 100);
    assert.equal(res.ok, false);
  }
  await assert.rejects(() => lock.verifyPin('0000', baseNow + 500), RateLimitError);
  // Still locked 10 seconds later
  await assert.rejects(() => lock.verifyPin('2468', baseNow + 10_000), RateLimitError);
  // Unlocks after 30s lockout expires
  const okRes = await lock.verifyPin('2468', baseNow + 31_000);
  assert.equal(okRes.ok, true);
  assert.equal(lock.unlocked, true);
});

test('Prohibited bank secrets detector and XSS sanitizer work strictly', () => {
  assert.equal(containsProhibitedSecret('Karta CVV 123'), true);
  assert.equal(containsProhibitedSecret('8600 1234 5678 9012'), true);
  assert.equal(containsProhibitedSecret('Korzinka 24500 UZS'), false);

  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
});

test('Localization covers UZ/RU/EN and Cloud Sync is disabled by default (Guest/Local-first)', async () => {
  assert.equal(t('uz', 'navHome'), 'Asosiy');
  assert.equal(t('ru', 'navHome'), 'Главная');
  assert.equal(t('en', 'navHome'), 'Dashboard');

  const sync = new CloudSyncAdapter();
  const status = sync.getStatus();
  assert.equal(status.enabled, false);
  assert.equal(status.guestModeSupported, true);
  const res = await sync.syncNow();
  assert.equal(res.synced, false);
});
