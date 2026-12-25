# SMART SPEND EXPERIMENTAL — BUILD 2: Architecture Report

## 1. Core / UI Decoupling Evidence
Verified programmatically by `tests/architecture-offline.test.mjs` (PASS):
- All 18 financial core modules under `src/` (`core/`, `finance/`, `storage/`, `transactions/`, `wallets/`, `budgets/`, `savings/`, `debts/`, `analytics/`, `intelligence/`, `security/`, `import-export/`, `localization/`, `sync/`) contain **zero** references to `document.*`, `innerHTML`, or `ui/`.
- Every financial state transition executes through `AtomicLedgerEngine` + `FinancialStore` with `BigInt` integer minor-unit arithmetic (`±9,000,000,000,000,000n`) and `Asia/Tashkent` civil dates (`YYYY-MM-DD`).

## 2. Canvas HTML Preview vs. True Modular Build
| Dimension | Canvas HTML Preview (`smart_spend_platform.html`) | Modular PWA Build (`smart-spend/`) |
|---|---|---|
| Structure | Single self-contained HTML file (required by sandboxed Canvas iframe) | 18+ ES modules under `src/`, separated `ui/`, `tests/`, `docs/` |
| Runtime Dependencies | Uses Tailwind CSS, Chart.js, Lucide, Google Fonts CDNs for preview | **Zero external runtime CDNs** (100% local CSS tokens, local SVG charts, local SVG icon) |
| Content Security Policy | Omitted (Canvas iframe rule) | Strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'none'; object-src 'none'`) |
| Offline Capability | Requires internet for CDN styling/charts | **True Offline-First** (`service-worker.js` v2.1.0 pre-caches all 27 local shell/module files) |
| Storage | Browser IndexedDB + in-memory fallback | Authoritative IndexedDB (`v2`) + `InMemoryTransactionalAdapter` for Node.js test runner |

## 3. Feature Parity Status
- Core ledger (income, expense, inter-wallet transfer, edit, safe void, reconciliation), budget limits, savings goals, debts & nasiya partial payments, recurring idempotency, deterministic intelligence, 8-stage CSV import, SHA-256 verified backup/restore, and UZ/RU/EN localization are implemented in `src/`.
- Note: `ui/app.js` in the modular build currently renders a leaner UI shell than the Canvas preview for secondary modals (e.g., interactive What-If / Budget Calendar / 15-section settings tabs). Tracked honestly in `docs/OPEN_DEFECTS.md` (`DEF-B2-01`).

## 4. Verdict
**Architecture: PASS** (Core/UI decoupling, zero-CDN modular structure, and authoritative storage boundaries verified by automated tests).
