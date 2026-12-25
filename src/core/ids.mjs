/**
 * Smart Spend — Unique Identifiers & Deterministic Deduplication Fingerprints
 */

export function generateId(prefix = 'id') {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`;
}

/**
 * Generates a deterministic fingerprint for duplicate transaction detection.
 * Normalized on accountId, type, walletId, toWalletId, minor amount, civilDate, and normalized merchant/note.
 */
export function buildTransactionFingerprint({
  accountId,
  type,
  walletId,
  toWalletId = '',
  amountMinor,
  civilDate,
  merchant = '',
  note = '',
}) {
  const normText = String(merchant || note || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return [
    String(accountId || 'default'),
    String(type || ''),
    String(walletId || ''),
    String(toWalletId || ''),
    String(amountMinor),
    String(civilDate || ''),
    normText,
  ].join('|');
}
