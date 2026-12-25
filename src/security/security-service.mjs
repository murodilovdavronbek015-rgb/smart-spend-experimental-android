/**
 * Smart Spend — Security & Privacy Controls
 *
 * HONEST SECURITY DISCLOSURE:
 * - App PIN lock is a UI-level access barrier (hashed with SHA-256 + salt + rate limiting).
 * - It is NOT full-disk or IndexedDB cryptographic encryption and is NEVER advertised as bank-grade encryption.
 * - Biometric / WebAuthn is only offered when platform capability is verified.
 * - Never collects bank passwords, card PINs, CVV, or OTP codes.
 */

import { RateLimitError, ValidationError } from '../core/errors.mjs';
import { sha256Hex } from '../storage/backup-verify.mjs';

export const MAX_PIN_ATTEMPTS = 5;
export const LOCKOUT_SCHEDULE_MS = Object.freeze([30_000, 120_000, 300_000]);

const PROHIBITED_SECRET_PATTERNS = [
  /\bcvv\b|\bcvc\b/i,
  /\botp\b|sms[\s_-]?kod|tasdiqlash\s?kodi/i,
  /\bpin[\s_-]?kod\b|karta\s?paroli/i,
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/, // Full 16-digit PAN
];

/**
 * Checks whether imported/user text contains prohibited bank secrets (CVV, OTP, full 16-digit card numbers).
 */
export function containsProhibitedSecret(text) {
  const s = String(text || '');
  return PROHIBITED_SECRET_PATTERNS.some((re) => re.test(s));
}

export class AppPinLock {
  constructor(initialState = {}) {
    initialState = initialState || {};
    this.enabled = Boolean(initialState.enabled);
    this.salt = initialState.salt || 'ss_ui_lock_v2';
    this.pinHash = initialState.pinHash || null;
    this.failedAttempts = Number(initialState.failedAttempts || 0);
    this.lockoutLevel = Number(initialState.lockoutLevel || 0);
    this.lockedUntilMs = Number(initialState.lockedUntilMs || 0);
    this.unlocked = !this.enabled;
  }

  async setPin(pin) {
    const clean = String(pin || '').trim();
    if (!/^\d{4,6}$/.test(clean)) {
      throw new ValidationError('PIN must be 4 to 6 digits');
    }
    this.pinHash = await sha256Hex(`${this.salt}:${clean}`);
    this.enabled = true;
    this.failedAttempts = 0;
    this.lockoutLevel = 0;
    this.lockedUntilMs = 0;
    this.unlocked = true;
    return this.exportState();
  }

  disablePin() {
    this.enabled = false;
    this.pinHash = null;
    this.failedAttempts = 0;
    this.lockoutLevel = 0;
    this.lockedUntilMs = 0;
    this.unlocked = true;
    return this.exportState();
  }

  lockSession() {
    if (this.enabled) this.unlocked = false;
  }

  async verifyPin(pin, nowMs = Date.now()) {
    if (!this.enabled || !this.pinHash) {
      this.unlocked = true;
      return { ok: true };
    }

    if (nowMs < this.lockedUntilMs) {
      const waitSec = Math.ceil((this.lockedUntilMs - nowMs) / 1000);
      throw new RateLimitError(`PIN kiritish vaqtincha bloklandi (${waitSec} soniya kuting)`, {
        retryAfterSeconds: waitSec,
      });
    }

    const candidateHash = await sha256Hex(`${this.salt}:${String(pin || '').trim()}`);
    if (candidateHash === this.pinHash) {
      this.failedAttempts = 0;
      this.lockoutLevel = 0;
      this.lockedUntilMs = 0;
      this.unlocked = true;
      return { ok: true };
    }

    this.failedAttempts += 1;
    if (this.failedAttempts >= MAX_PIN_ATTEMPTS) {
      const duration = LOCKOUT_SCHEDULE_MS[Math.min(this.lockoutLevel, LOCKOUT_SCHEDULE_MS.length - 1)];
      this.lockedUntilMs = nowMs + duration;
      this.lockoutLevel += 1;
      this.failedAttempts = 0;
      throw new RateLimitError(
        `Juda ko'p noto'g'ri urinish. ${Math.round(duration / 1000)} soniyaga bloklandi.`,
        { retryAfterSeconds: Math.round(duration / 1000) }
      );
    }

    return {
      ok: false,
      remainingAttempts: MAX_PIN_ATTEMPTS - this.failedAttempts,
    };
  }

  exportState() {
    return {
      enabled: this.enabled,
      salt: this.salt,
      pinHash: this.pinHash,
      failedAttempts: this.failedAttempts,
      lockoutLevel: this.lockoutLevel,
      lockedUntilMs: this.lockedUntilMs,
      securityNote: 'UI-level screen lock only (not IndexedDB cryptographic encryption).',
    };
  }
}

export function getPrivacySummary() {
  return {
    localFirst: true,
    authoritativeStorage: 'IndexedDB (on-device)',
    cloudSyncEnabled: false,
    externalAiDataSharing: false,
    collectsBankCredentials: false,
    pinLockScope: 'UI access lock with rate limiting (not full-database encryption)',
  };
}
