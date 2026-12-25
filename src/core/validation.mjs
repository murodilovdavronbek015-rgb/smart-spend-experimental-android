/**
 * Smart Spend — Strict Input Validation & XSS Sanitization
 */

import { ValidationError } from './errors.mjs';
import { parseMoneyToMinor, getCurrencyConfig } from './money.mjs';
import { assertCivilDate } from './civil-date.mjs';

export const TX_TYPES = Object.freeze(['expense', 'income', 'transfer', 'reconciliation']);
export const WALLET_TYPES = Object.freeze([
  'cash',
  'humo',
  'uzcard',
  'visa',
  'bank',
  'ewallet',
  'savings',
  'custom',
]);
export const DEBT_DIRECTIONS = Object.freeze(['lent', 'borrowed', 'nasiya']);

/**
 * Escapes HTML special characters to prevent XSS in DOM rendering.
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Cleans user text input (strips control chars, trims, enforces max length).
 */
export function sanitizeText(value, maxLength = 160, fieldName = 'text') {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new ValidationError(`${fieldName} must be a string`);
  }
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (cleaned.length > maxLength) {
    throw new ValidationError(`${fieldName} exceeds maximum length of ${maxLength}`);
  }
  return cleaned;
}

export function validateWalletInput(input) {
  if (!input || typeof input !== 'object') {
    throw new ValidationError('Wallet payload is required');
  }
  const name = sanitizeText(input.name, 60, 'wallet name');
  if (!name) throw new ValidationError('Wallet name cannot be empty');

  const type = WALLET_TYPES.includes(input.type) ? input.type : 'custom';
  const currency = input.currency || 'UZS';
  getCurrencyConfig(currency);

  const initialBalanceMinor = parseMoneyToMinor(
    input.initialBalance ?? '0',
    currency,
    { allowZero: true, allowNegative: false }
  );

  return {
    name,
    type,
    currency,
    initialBalanceMinor,
    isSavings: Boolean(input.isSavings || type === 'savings'),
    color: sanitizeText(input.color || '#059669', 20, 'color'),
  };
}

export function validateTransactionInput(input, currency = 'UZS') {
  if (!input || typeof input !== 'object') {
    throw new ValidationError('Transaction payload is required');
  }
  if (!TX_TYPES.includes(input.type)) {
    throw new ValidationError(`Invalid transaction type: ${input.type}`);
  }
  if (!input.walletId || typeof input.walletId !== 'string') {
    throw new ValidationError('Source walletId is required');
  }

  const allowNegative = input.type === 'reconciliation';
  const amountMinor = parseMoneyToMinor(input.amount, currency, {
    allowZero: false,
    allowNegative,
  });

  if (input.type === 'transfer') {
    if (!input.toWalletId || typeof input.toWalletId !== 'string') {
      throw new ValidationError('Destination wallet (toWalletId) is required for transfers');
    }
    if (input.toWalletId === input.walletId) {
      throw new ValidationError('Source and destination wallets must be different for transfers');
    }
  }

  const civilDate = assertCivilDate(input.civilDate, 'civilDate');
  const category = sanitizeText(input.category || (input.type === 'transfer' ? 'transfer' : 'other'), 50, 'category');
  const merchant = sanitizeText(input.merchant || '', 80, 'merchant');
  const note = sanitizeText(input.note || '', 240, 'note');

  return {
    type: input.type,
    walletId: input.walletId,
    toWalletId: input.type === 'transfer' ? input.toWalletId : null,
    amountMinor,
    currency,
    civilDate,
    category,
    merchant,
    note,
    idempotencyKey: input.idempotencyKey ? sanitizeText(input.idempotencyKey, 128, 'idempotencyKey') : null,
    source: sanitizeText(input.source || 'manual', 40, 'source'),
  };
}
