# SMART SPEND — Architecture Documentation

## 1. Strict Core/UI Separation
All monetary calculations, validation, journal commits, budget math, debt partial payments, and deterministic analytics live under `src/` with zero DOM or browser UI dependencies. The UI layer (`ui/`) calls the core API and renders state snapshots.

## 2. Authoritative Storage & Integrity
- **IndexedDB (`smart_spend_authoritative_db`, schema v2)** is the authoritative financial store across 10 object stores: `accounts`, `wallets`, `transactions`, `budgets`, `savings`, `debts`, `recurring`, `journal`, `audit_log`, `meta`.
- **localStorage (`ui-prefs.mjs`)** stores only non-financial UI preferences (theme, language, text scale, reduced motion, widget layout, privacy mask).
- **Exact Monetary Arithmetic (`src/core/money.mjs`)**: All balances and transaction amounts are stored as stringified `BigInt` minor units (`UZS`: 0 decimals; `USD/EUR/RUB`: 2 decimals) with overflow guards (`±9,000,000,000,000,000n`).
- **Atomic Commits & Rollback**: `AtomicLedgerEngine` executes under an exclusive `LockManager` (`navigator.locks` + `BroadcastChannel` in browsers; deterministic FIFO mutex in Node.js) and commits all wallet + transaction + journal + audit writes in one atomic transaction. On storage failure, all changes roll back cleanly.
- **Corruption Isolation**: `verifyBackupEnvelope` validates canonical JSON and SHA-256 checksums before touching live IndexedDB stores. Corrupted backups throw `StorageCorruptionError` and never reset the database.
- **Inter-Wallet Transfer Integrity**: Transfers update source and destination wallets atomically and are strictly excluded from income and expense totals.
- **Civil Date Consistency**: Dates are stored as `YYYY-MM-DD` anchored to `Asia/Tashkent` (UTC+5) to prevent UTC midnight shift errors.

## 3. Adaptive UX & Target Devices
- One financial core powers `Student`, `Standard`, and `Advanced` UI modes with zero data loss when switching.
- Responsive layout adapts between mobile bottom navigation (`< 900px`) and tablet/desktop sidebar (`>= 900px`), designed for Samsung Galaxy Tab A9+ 5G (SM-X216B) portrait, landscape, and split-screen viewports.
