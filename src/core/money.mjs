/**
 * Smart Spend — Exact Integer / Fixed-Point Monetary Arithmetic (BigInt)
 * Zero uncontrolled IEEE-754 float math in financial calculations.
 *
 * Currency minor units:
 * - UZS: 0 decimals (1 minor unit = 1 so'm)
 * - USD, EUR, RUB: 2 decimals (1 minor unit = 0.01)
 */

import { ValidationError, OverflowError } from './errors.mjs';

export const CURRENCY_CONFIG = Object.freeze({
  UZS: { code: 'UZS', symbol: "so'm", decimals: 0, locale: 'uz-UZ' },
  USD: { code: 'USD', symbol: '$', decimals: 2, locale: 'en-US' },
  EUR: { code: 'EUR', symbol: '€', decimals: 2, locale: 'de-DE' },
  RUB: { code: 'RUB', symbol: '₽', decimals: 2, locale: 'ru-RU' },
});

// Safe upper bound: 9 quadrillion minor units (e.g. 9,000,000,000,000,000 UZS)
export const MAX_SAFE_MINOR = 9_000_000_000_000_000n;
export const MIN_SAFE_MINOR = -9_000_000_000_000_000n;

export function getCurrencyConfig(currency = 'UZS') {
  const cfg = CURRENCY_CONFIG[currency];
  if (!cfg) {
    throw new ValidationError(`Unsupported currency: ${currency}`);
  }
  return cfg;
}

export function assertWithinBounds(amountBigInt) {
  if (typeof amountBigInt !== 'bigint') {
    throw new ValidationError('Monetary amount must be a BigInt');
  }
  if (amountBigInt > MAX_SAFE_MINOR || amountBigInt < MIN_SAFE_MINOR) {
    throw new OverflowError('Monetary amount exceeds safe bounds', {
      value: amountBigInt.toString(),
      max: MAX_SAFE_MINOR.toString(),
    });
  }
  return amountBigInt;
}

/**
 * Strictly parses a user or import amount into BigInt minor units.
 * Rejects NaN, Infinity, malformed strings, excessive decimal places, and overflow.
 */
export function parseMoneyToMinor(input, currency = 'UZS', { allowZero = false, allowNegative = false } = {}) {
  const cfg = getCurrencyConfig(currency);

  if (typeof input === 'bigint') {
    assertWithinBounds(input);
    if (!allowNegative && input < 0n) throw new ValidationError('Negative amount is not allowed');
    if (!allowZero && input === 0n) throw new ValidationError('Amount must be greater than zero');
    return input;
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new ValidationError('Non-finite number is not allowed');
    }
    if (!Number.isSafeInteger(input) && cfg.decimals === 0) {
      throw new ValidationError('Amount must be a safe integer for zero-decimal currency');
    }
    input = String(input);
  }

  if (typeof input !== 'string') {
    throw new ValidationError('Amount must be a string, safe integer, or BigInt');
  }

  // Strip spaces and narrow no-break spaces used as thousand separators
  const cleaned = input.trim().replace(/[\s\u00A0\u202F_]/g, '').replace(/,/g, '.');
  if (!cleaned) {
    throw new ValidationError('Amount is required');
  }

  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) {
    throw new ValidationError(`Invalid monetary format: "${input}"`);
  }

  const sign = match[1] === '-' ? -1n : 1n;
  const wholePart = match[2];
  const fracPart = match[3] || '';

  if (cfg.decimals === 0 && fracPart.length > 0 && /[1-9]/.test(fracPart)) {
    throw new ValidationError(`Fractional amounts are not permitted for ${currency}`);
  }
  if (fracPart.length > cfg.decimals && cfg.decimals > 0) {
    throw new ValidationError(`Too many decimal places for ${currency} (max ${cfg.decimals})`);
  }

  const paddedFrac = cfg.decimals > 0 ? fracPart.padEnd(cfg.decimals, '0') : '';
  const combined = BigInt(wholePart + paddedFrac) * sign;

  assertWithinBounds(combined);

  if (!allowNegative && combined < 0n) {
    throw new ValidationError('Negative amount is not allowed');
  }
  if (!allowZero && combined === 0n) {
    throw new ValidationError('Amount must be greater than zero');
  }

  return combined;
}

export function addMoney(a, b) {
  return assertWithinBounds(BigInt(a) + BigInt(b));
}

export function subMoney(a, b) {
  return assertWithinBounds(BigInt(a) - BigInt(b));
}

export function sumMoney(values) {
  let total = 0n;
  for (const v of values) {
    total = addMoney(total, v);
  }
  return total;
}

/**
 * Exact integer ratio percentage (basis points or rounded integer percent).
 * Returns 0 when denominator is 0.
 */
export function percentOf(part, total) {
  const p = BigInt(part);
  const t = BigInt(total);
  if (t === 0n) return 0;
  // Half-up integer rounding in basis points -> 1 decimal place
  const bps = (p * 1000n) / t;
  return Number(bps) / 10;
}

/**
 * Exact integer division rounding down (floor for positive numbers), e.g., daily safe spend.
 */
export function divideMoneyFloor(amount, divisor) {
  const d = BigInt(divisor);
  if (d <= 0n) throw new ValidationError('Divisor must be positive');
  return assertWithinBounds(BigInt(amount) / d);
}

/**
 * Exact percentage share of an amount using basis points (e.g. 15% = 1500 bps).
 */
export function multiplyBps(amount, bps) {
  const a = BigInt(amount);
  const b = BigInt(Math.round(bps));
  return assertWithinBounds((a * b) / 10000n);
}

/**
 * Serialize BigInt minor units safely to string for JSON / IndexedDB storage.
 */
export function serializeMinor(value) {
  return assertWithinBounds(BigInt(value)).toString();
}

/**
 * Deserialize stored minor unit string back to BigInt.
 */
export function deserializeMinor(raw) {
  if (typeof raw === 'bigint') return assertWithinBounds(raw);
  if (typeof raw === 'string' && /^-?\d+$/.test(raw)) {
    return assertWithinBounds(BigInt(raw));
  }
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) {
    return assertWithinBounds(BigInt(raw));
  }
  throw new ValidationError(`Corrupted minor unit value: ${String(raw)}`);
}

/**
 * Format BigInt minor units for Uzbekistan / international display.
 */
export function formatMoney(minorAmount, currency = 'UZS', { masked = false, showSign = false } = {}) {
  const cfg = getCurrencyConfig(currency);
  if (masked) {
    return currency === 'UZS' ? `•••••• ${cfg.symbol}` : `${cfg.symbol}••••••`;
  }
  const value = deserializeMinor(minorAmount);
  const isNeg = value < 0n;
  const abs = isNeg ? -value : value;
  const signPrefix = isNeg ? '-' : (showSign && value > 0n ? '+' : '');

  let formattedNumber;
  if (cfg.decimals === 0) {
    formattedNumber = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  } else {
    const str = abs.toString().padStart(cfg.decimals + 1, '0');
    const whole = str.slice(0, -cfg.decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    const frac = str.slice(-cfg.decimals);
    formattedNumber = `${whole}.${frac}`;
  }

  if (currency === 'UZS') {
    return `${signPrefix}${formattedNumber} ${cfg.symbol}`;
  }
  return `${signPrefix}${cfg.symbol}${formattedNumber}`;
}
