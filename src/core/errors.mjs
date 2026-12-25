/**
 * Smart Spend — Typed Financial & System Errors
 * Ensures every failure mode has an explicit code for deterministic handling and UI feedback.
 */

export class SmartSpendError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends SmartSpendError {
  constructor(message, details = null) {
    super('VALIDATION_ERROR', message, details);
  }
}

export class OverflowError extends SmartSpendError {
  constructor(message = 'Monetary value exceeds safe arithmetic bounds', details = null) {
    super('OVERFLOW_ERROR', message, details);
  }
}

export class DuplicateTransactionError extends SmartSpendError {
  constructor(message = 'Duplicate transaction detected', details = null) {
    super('DUPLICATE_TRANSACTION', message, details);
  }
}

export class StorageCorruptionError extends SmartSpendError {
  constructor(message = 'Stored financial data failed integrity verification', details = null) {
    super('STORAGE_CORRUPTION', message, details);
  }
}

export class StorageWriteError extends SmartSpendError {
  constructor(message = 'Atomic storage commit failed', details = null) {
    super('STORAGE_WRITE_ERROR', message, details);
  }
}

export class ConcurrencyLockError extends SmartSpendError {
  constructor(message = 'Concurrent write lock could not be acquired', details = null) {
    super('CONCURRENCY_LOCK_ERROR', message, details);
  }
}

export class AccountIsolationError extends SmartSpendError {
  constructor(message = 'Cross-account access violation blocked', details = null) {
    super('ACCOUNT_ISOLATION_ERROR', message, details);
  }
}

export class RateLimitError extends SmartSpendError {
  constructor(message = 'Too many failed attempts; temporarily locked', details = null) {
    super('RATE_LIMIT_ERROR', message, details);
  }
}
