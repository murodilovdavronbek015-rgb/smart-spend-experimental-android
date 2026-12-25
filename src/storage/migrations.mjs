/**
 * Smart Spend — Schema Versioning & Safe Database Migration
 * Explicitly migrates v1 -> v2 records without data loss.
 */

import { StorageCorruptionError } from '../core/errors.mjs';
import { parseMoneyToMinor, serializeMinor } from '../core/money.mjs';
import { toCivilDate } from '../core/civil-date.mjs';

export const CURRENT_SCHEMA_VERSION = 2;

/**
 * Migrates a v1 snapshot (e.g., legacy localStorage float-based schema) into v2 BigInt minor-unit schema.
 */
export function migrateSnapshot(snapshot, fromVersion) {
  if (fromVersion === CURRENT_SCHEMA_VERSION) {
    return { schemaVersion: CURRENT_SCHEMA_VERSION, migrated: false, data: snapshot };
  }
  if (fromVersion > CURRENT_SCHEMA_VERSION) {
    throw new StorageCorruptionError(
      `Database schema version ${fromVersion} is newer than supported version ${CURRENT_SCHEMA_VERSION}`
    );
  }
  if (fromVersion !== 1) {
    throw new StorageCorruptionError(`Unsupported legacy schema version: ${fromVersion}`);
  }

  // Migrate v1 -> v2
  const accountId = snapshot.accountId || 'acc_primary';
  const accounts = Array.isArray(snapshot.accounts) && snapshot.accounts.length > 0
    ? snapshot.accounts
    : [{ id: accountId, name: 'Shaxsiy hisob', currency: 'UZS', createdAt: new Date().toISOString() }];

  const wallets = (snapshot.wallets || []).map((w) => ({
    id: w.id,
    accountId: w.accountId || accountId,
    name: String(w.name || 'Hamyon'),
    type: w.type || 'cash',
    currency: w.currency || 'UZS',
    balanceMinor: serializeMinor(
      w.balanceMinor !== undefined
        ? BigInt(w.balanceMinor)
        : parseMoneyToMinor(Math.round(Number(w.balance || 0)), w.currency || 'UZS', { allowZero: true, allowNegative: true })
    ),
    isSavings: Boolean(w.isSavings || w.type === 'savings'),
    color: w.color || '#059669',
    createdAt: w.createdAt || new Date().toISOString(),
  }));

  const transactions = (snapshot.transactions || []).map((t) => ({
    id: t.id,
    accountId: t.accountId || accountId,
    type: t.type || 'expense',
    walletId: t.walletId,
    toWalletId: t.toWalletId || null,
    amountMinor: serializeMinor(
      t.amountMinor !== undefined
        ? BigInt(t.amountMinor)
        : parseMoneyToMinor(Math.round(Number(t.amount || 0)), t.currency || 'UZS', { allowZero: false, allowNegative: t.type === 'reconciliation' })
    ),
    currency: t.currency || 'UZS',
    civilDate: t.civilDate || (t.date ? toCivilDate(new Date(t.date)) : toCivilDate(new Date())),
    category: t.category || 'other',
    merchant: t.merchant || '',
    note: t.note || '',
    status: t.status || 'posted',
    idempotencyKey: t.idempotencyKey || null,
    fingerprint: t.fingerprint || null,
    source: t.source || 'migrated_v1',
    createdAt: t.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }));

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    migrated: true,
    fromVersion: 1,
    data: {
      accounts,
      wallets,
      transactions,
      budgets: snapshot.budgets || [],
      savings: snapshot.savings || [],
      debts: snapshot.debts || [],
      recurring: snapshot.recurring || [],
      journal: snapshot.journal || [],
      audit_log: snapshot.audit_log || [],
    },
  };
}
