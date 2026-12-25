/**
 * Smart Spend — Atomic Financial Ledger Engine (UI-Independent Core)
 *
 * Guarantees:
 * - Every ledger mutation runs inside an exclusive LockManager lock + atomic storage transaction.
 * - BigInt integer arithmetic only (no floating-point balance drift).
 * - Inter-wallet transfers update both wallets atomically and are NEVER counted as income or expense.
 * - Safe transaction edit and safe void/cancel preserve full journal & audit history.
 * - Duplicate detection & idempotency key support.
 * - Strict account isolation (operations cannot cross accountId boundaries).
 */

import {
  ValidationError,
  DuplicateTransactionError,
  AccountIsolationError,
} from '../core/errors.mjs';
import {
  addMoney,
  subMoney,
  deserializeMinor,
  serializeMinor,
  parseMoneyToMinor,
} from '../core/money.mjs';
import { generateId, buildTransactionFingerprint } from '../core/ids.mjs';
import { validateTransactionInput, validateWalletInput, sanitizeText } from '../core/validation.mjs';
import { toCivilDate } from '../core/civil-date.mjs';
import { LockManager } from '../storage/lock-manager.mjs';

export class AtomicLedgerEngine {
  constructor(financialStore, lockManager = new LockManager()) {
    this.store = financialStore;
    this.lock = lockManager;
  }

  async ensureAccount(accountId, name = 'Shaxsiy hisob', currency = 'UZS') {
    return this.lock.withExclusiveLock(async () => {
      return this.store.adapter.runAtomic(['accounts'], (tx) => {
        const existing = tx.get('accounts', accountId);
        if (existing) return existing;
        const account = {
          id: accountId,
          name: sanitizeText(name, 80, 'account name') || 'Shaxsiy hisob',
          currency,
          createdAt: new Date().toISOString(),
        };
        tx.put('accounts', account);
        return account;
      });
    });
  }

  async createWallet(accountId, walletInput) {
    const validated = validateWalletInput(walletInput);
    return this.lock.withExclusiveLock(async () => {
      const result = await this.store.adapter.runAtomic(['wallets', 'audit_log'], (tx) => {
        const wallet = {
          id: generateId('wal'),
          accountId,
          name: validated.name,
          type: validated.type,
          currency: validated.currency,
          balanceMinor: serializeMinor(validated.initialBalanceMinor),
          isSavings: validated.isSavings,
          color: validated.color,
          createdAt: new Date().toISOString(),
        };
        tx.put('wallets', wallet);
        tx.put('audit_log', {
          id: generateId('aud'),
          accountId,
          action: 'WALLET_CREATED',
          entityId: wallet.id,
          details: `Wallet "${wallet.name}" (${wallet.type}) created`,
          timestamp: new Date().toISOString(),
        });
        return wallet;
      });
      this.lock.notifyTabs({ type: 'LEDGER_UPDATED', accountId });
      return result;
    });
  }

  async getWallets(accountId) {
    const all = await this.store.adapter.getAll('wallets');
    return all.filter((w) => w.accountId === accountId);
  }

  async getTransactions(accountId, { includeVoided = false } = {}) {
    const all = await this.store.adapter.getAll('transactions');
    return all
      .filter((t) => t.accountId === accountId && (includeVoided || t.status !== 'voided'))
      .sort((a, b) => (b.civilDate > a.civilDate ? 1 : b.civilDate < a.civilDate ? -1 : b.createdAt.localeCompare(a.createdAt)));
  }

  /**
   * Computes wallet balance deltas for a transaction.
   * Transfers move funds from walletId -> toWalletId with zero net change to total balance.
   */
  _computeBalanceDeltas(txRecord, reverse = false) {
    const mult = reverse ? -1n : 1n;
    const amt = deserializeMinor(txRecord.amountMinor);

    if (txRecord.type === 'expense') {
      return [{ walletId: txRecord.walletId, delta: -amt * mult }];
    }
    if (txRecord.type === 'income') {
      return [{ walletId: txRecord.walletId, delta: amt * mult }];
    }
    if (txRecord.type === 'transfer') {
      return [
        { walletId: txRecord.walletId, delta: -amt * mult },
        { walletId: txRecord.toWalletId, delta: amt * mult },
      ];
    }
    if (txRecord.type === 'reconciliation') {
      return [{ walletId: txRecord.walletId, delta: amt * mult }];
    }
    throw new ValidationError(`Unsupported transaction type: ${txRecord.type}`);
  }

  /**
   * Atomically posts a transaction (income, expense, transfer, or reconciliation).
   * Enforces idempotency, optional duplicate blocking, account isolation, and journal logging.
   */
  async addTransaction(accountId, rawInput, { allowDuplicate = false } = {}) {
    return this.lock.withExclusiveLock(async () => {
      const result = await this.store.adapter.runAtomic(
        ['wallets', 'transactions', 'journal', 'audit_log'],
        (tx) => {
          const srcWallet = tx.get('wallets', rawInput.walletId);
          if (!srcWallet) throw new ValidationError('Source wallet not found');
          if (srcWallet.accountId !== accountId) {
            throw new AccountIsolationError('Cannot access wallet belonging to another account');
          }

          const validated = validateTransactionInput(rawInput, srcWallet.currency);

          if (validated.type === 'transfer') {
            const dstWallet = tx.get('wallets', validated.toWalletId);
            if (!dstWallet) throw new ValidationError('Destination wallet not found');
            if (dstWallet.accountId !== accountId) {
              throw new AccountIsolationError('Cannot transfer to wallet belonging to another account');
            }
            if (dstWallet.currency !== srcWallet.currency) {
              throw new ValidationError('Cross-currency transfer requires explicit conversion rate');
            }
          }

          const existingTxs = tx.getAll('transactions').filter((t) => t.accountId === accountId && t.status !== 'voided');

          // Idempotency key check: return existing posted record without double-applying
          if (validated.idempotencyKey) {
            const byKey = existingTxs.find((t) => t.idempotencyKey === validated.idempotencyKey);
            if (byKey) {
              return { transaction: byKey, idempotentReplay: true };
            }
          }

          const fingerprint = buildTransactionFingerprint({
            accountId,
            type: validated.type,
            walletId: validated.walletId,
            toWalletId: validated.toWalletId || '',
            amountMinor: validated.amountMinor.toString(),
            civilDate: validated.civilDate,
            merchant: validated.merchant,
            note: validated.note,
          });

          if (!allowDuplicate) {
            const dup = existingTxs.find((t) => t.fingerprint === fingerprint);
            if (dup) {
              throw new DuplicateTransactionError('Duplicate transaction detected', {
                existingId: dup.id,
                fingerprint,
              });
            }
          }

          const now = new Date().toISOString();
          const txRecord = {
            id: generateId('tx'),
            accountId,
            type: validated.type,
            walletId: validated.walletId,
            toWalletId: validated.toWalletId,
            amountMinor: serializeMinor(validated.amountMinor),
            currency: validated.currency,
            civilDate: validated.civilDate,
            category: validated.category,
            merchant: validated.merchant,
            note: validated.note,
            status: 'posted',
            idempotencyKey: validated.idempotencyKey,
            fingerprint,
            source: validated.source,
            createdAt: now,
            updatedAt: now,
          };

          const deltas = this._computeBalanceDeltas(txRecord, false);
          for (const d of deltas) {
            const w = tx.get('wallets', d.walletId);
            const nextBal = addMoney(deserializeMinor(w.balanceMinor), d.delta);
            tx.put('wallets', { ...w, balanceMinor: serializeMinor(nextBal) });
          }

          tx.put('transactions', txRecord);
          tx.put('journal', {
            id: generateId('jrn'),
            accountId,
            txId: txRecord.id,
            operation: 'POST',
            state: 'COMMITTED',
            deltas: deltas.map((d) => ({ walletId: d.walletId, deltaMinor: d.delta.toString() })),
            timestamp: now,
          });
          tx.put('audit_log', {
            id: generateId('aud'),
            accountId,
            action: 'TX_POSTED',
            entityId: txRecord.id,
            details: `${txRecord.type} ${txRecord.amountMinor} ${txRecord.currency}`,
            timestamp: now,
          });

          return { transaction: txRecord, idempotentReplay: false };
        }
      );

      this.lock.notifyTabs({ type: 'LEDGER_UPDATED', accountId });
      return result;
    });
  }

  /**
   * Atomically edits an existing posted transaction by reversing old deltas and applying new deltas.
   */
  async editTransaction(accountId, txId, updates) {
    return this.lock.withExclusiveLock(async () => {
      const result = await this.store.adapter.runAtomic(
        ['wallets', 'transactions', 'journal', 'audit_log'],
        (tx) => {
          const existing = tx.get('transactions', txId);
          if (!existing) throw new ValidationError('Transaction not found');
          if (existing.accountId !== accountId) {
            throw new AccountIsolationError('Cannot edit transaction belonging to another account');
          }
          if (existing.status === 'voided') {
            throw new ValidationError('Cannot edit a voided transaction');
          }

          // Reverse existing deltas
          const reverseDeltas = this._computeBalanceDeltas(existing, true);
          for (const d of reverseDeltas) {
            const w = tx.get('wallets', d.walletId);
            if (!w) throw new ValidationError('Original wallet missing');
            const revertedBal = addMoney(deserializeMinor(w.balanceMinor), d.delta);
            tx.put('wallets', { ...w, balanceMinor: serializeMinor(revertedBal) });
          }

          const mergedRaw = {
            type: updates.type ?? existing.type,
            walletId: updates.walletId ?? existing.walletId,
            toWalletId: updates.toWalletId !== undefined ? updates.toWalletId : existing.toWalletId,
            amount: updates.amount !== undefined ? updates.amount : deserializeMinor(existing.amountMinor),
            civilDate: updates.civilDate ?? existing.civilDate,
            category: updates.category ?? existing.category,
            merchant: updates.merchant ?? existing.merchant,
            note: updates.note ?? existing.note,
            source: existing.source,
            idempotencyKey: existing.idempotencyKey,
          };

          const newSrcWallet = tx.get('wallets', mergedRaw.walletId);
          if (!newSrcWallet || newSrcWallet.accountId !== accountId) {
            throw new AccountIsolationError('Target wallet not accessible');
          }
          const validated = validateTransactionInput(mergedRaw, newSrcWallet.currency);

          const now = new Date().toISOString();
          const updatedRecord = {
            ...existing,
            type: validated.type,
            walletId: validated.walletId,
            toWalletId: validated.toWalletId,
            amountMinor: serializeMinor(validated.amountMinor),
            civilDate: validated.civilDate,
            category: validated.category,
            merchant: validated.merchant,
            note: validated.note,
            fingerprint: buildTransactionFingerprint({
              accountId,
              type: validated.type,
              walletId: validated.walletId,
              toWalletId: validated.toWalletId || '',
              amountMinor: validated.amountMinor.toString(),
              civilDate: validated.civilDate,
              merchant: validated.merchant,
              note: validated.note,
            }),
            updatedAt: now,
          };

          const newDeltas = this._computeBalanceDeltas(updatedRecord, false);
          for (const d of newDeltas) {
            const w = tx.get('wallets', d.walletId);
            if (!w || w.accountId !== accountId) throw new AccountIsolationError('Destination wallet not accessible');
            const nextBal = addMoney(deserializeMinor(w.balanceMinor), d.delta);
            tx.put('wallets', { ...w, balanceMinor: serializeMinor(nextBal) });
          }

          tx.put('transactions', updatedRecord);
          tx.put('journal', {
            id: generateId('jrn'),
            accountId,
            txId,
            operation: 'EDIT',
            state: 'COMMITTED',
            timestamp: now,
          });
          tx.put('audit_log', {
            id: generateId('aud'),
            accountId,
            action: 'TX_EDITED',
            entityId: txId,
            details: `Edited transaction ${txId}`,
            timestamp: now,
          });

          return updatedRecord;
        }
      );

      this.lock.notifyTabs({ type: 'LEDGER_UPDATED', accountId });
      return result;
    });
  }

  /**
   * Safely voids (cancels) a posted transaction, reversing wallet balances and preserving audit trail.
   */
  async voidTransaction(accountId, txId, reason = 'User cancelled') {
    return this.lock.withExclusiveLock(async () => {
      const result = await this.store.adapter.runAtomic(
        ['wallets', 'transactions', 'journal', 'audit_log'],
        (tx) => {
          const existing = tx.get('transactions', txId);
          if (!existing) throw new ValidationError('Transaction not found');
          if (existing.accountId !== accountId) {
            throw new AccountIsolationError('Cannot void transaction belonging to another account');
          }
          if (existing.status === 'voided') {
            return existing; // Idempotent void
          }

          const reverseDeltas = this._computeBalanceDeltas(existing, true);
          for (const d of reverseDeltas) {
            const w = tx.get('wallets', d.walletId);
            if (!w) throw new ValidationError('Associated wallet missing');
            const nextBal = addMoney(deserializeMinor(w.balanceMinor), d.delta);
            tx.put('wallets', { ...w, balanceMinor: serializeMinor(nextBal) });
          }

          const now = new Date().toISOString();
          const voidedRecord = {
            ...existing,
            status: 'voided',
            voidReason: sanitizeText(reason, 120, 'reason'),
            voidedAt: now,
            updatedAt: now,
          };

          tx.put('transactions', voidedRecord);
          tx.put('journal', {
            id: generateId('jrn'),
            accountId,
            txId,
            operation: 'VOID',
            state: 'COMMITTED',
            deltas: reverseDeltas.map((d) => ({ walletId: d.walletId, deltaMinor: d.delta.toString() })),
            timestamp: now,
          });
          tx.put('audit_log', {
            id: generateId('aud'),
            accountId,
            action: 'TX_VOIDED',
            entityId: txId,
            details: `Voided ${txId}: ${voidedRecord.voidReason}`,
            timestamp: now,
          });

          return voidedRecord;
        }
      );

      this.lock.notifyTabs({ type: 'LEDGER_UPDATED', accountId });
      return result;
    });
  }

  /**
   * Reconciles a wallet's ledger balance to a user-verified actual balance by posting
   * an explicit `reconciliation` adjustment entry (never silently overwriting balance).
   */
  async reconcileWallet(accountId, walletId, actualBalanceInput, note = 'Balans solishtiruvi') {
    const wallets = await this.getWallets(accountId);
    const wallet = wallets.find((w) => w.id === walletId);
    if (!wallet) throw new ValidationError('Wallet not found in account');

    const actualMinor = parseMoneyToMinor(actualBalanceInput, wallet.currency, {
      allowZero: true,
      allowNegative: true,
    });
    const currentMinor = deserializeMinor(wallet.balanceMinor);
    const diffMinor = subMoney(actualMinor, currentMinor);

    if (diffMinor === 0n) {
      return { reconciled: true, differenceMinor: '0', transaction: null };
    }

    const { transaction } = await this.addTransaction(
      accountId,
      {
        type: 'reconciliation',
        walletId,
        amount: diffMinor,
        civilDate: toCivilDate(new Date()),
        category: 'reconciliation',
        merchant: 'Balans solishtiruvi',
        note,
        source: 'reconciliation',
      },
      { allowDuplicate: true }
    );

    return { reconciled: true, differenceMinor: diffMinor.toString(), transaction };
  }
}
