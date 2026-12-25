# SMART SPEND — Security & Privacy Assessment

## 1. Implemented Controls
- **Local-First Privacy**: Financial records stay inside on-device IndexedDB. No financial data is sent to external AI services or third-party servers.
- **No Bank Credential Harvesting**: `containsProhibitedSecret()` actively blocks importing or saving text containing CVV/CVC, OTP codes, card PINs, or 16-digit card numbers.
- **App PIN Lock with Rate Limiting**: `AppPinLock` hashes PINs with salted SHA-256 and enforces progressive lockout (30s → 120s → 300s) after 5 failed attempts.
- **XSS Protection & CSP**: All user-supplied strings rendered into HTML pass through `escapeHtml()`. Modular `index.html` ships with a strict `Content-Security-Policy` header (`default-src 'self'`).
- **Account Isolation**: Every ledger read/write verifies `accountId` ownership and throws `AccountIsolationError` on cross-account access attempts.
- **Backup Tamper Detection**: JSON backups include a canonical SHA-256 integrity hash verified prior to transactional restore.

## 2. Honest Security Disclosures & Boundaries
- **PIN Lock Scope**: The PIN screen is a **UI-level access barrier**, NOT full-database cryptographic encryption. Anyone with direct local OS/browser DevTools access to IndexedDB can inspect stored records.
- **Biometrics**: WebAuthn / OS biometrics are intentionally not faked; true biometric key wrapping should be added only when paired with a verified platform credential store or Android TWA/native wrapper.
- **Cloud Sync**: `src/sync/cloud-sync-adapter.mjs` is disabled by default (`DISABLED_LOCAL_ONLY`). No live cloud credentials are embedded.
