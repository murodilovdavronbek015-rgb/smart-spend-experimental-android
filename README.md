# SMART SPEND — Intelligent Personal Finance Platform

Local-first, privacy-first personal finance platform tailored for Uzbekistan (UZS, Humo, Uzcard, Payme, Click, Uzum Bank, TBC Bank, Agrobank, Soliq QR demo).

> **Important Disclosure:** SMART SPEND is a personal finance tracking tool. It is **not** a bank, licensed financial institution, credit bureau, or professional financial advisor.

## Architecture Overview
```text
smart-spend/
├── src/
│   ├── core/          # BigInt monetary math, civil dates, IDs, strict validation, typed errors
│   ├── finance/       # UI-independent AtomicLedgerEngine (transfers, edit, void, reconciliation)
│   ├── storage/       # Authoritative IndexedDB store, Web Locks/BroadcastChannel, SHA-256 backup verify, migrations
│   ├── transactions/  # Search, filters, sorting, cashflow summaries (transfers excluded from income/expense)
│   ├── wallets/       # Multi-wallet presets & liquid vs real savings aggregation
│   ├── budgets/       # Manual daily (16,000 UZS default), weekly, monthly, category, adaptive, calendar
│   ├── savings/       # Multi-goal tracking, emergency fund, target date forecast
│   ├── debts/         # Lent, Borrowed, Nasiya, partial payments & history, due reminders
│   ├── analytics/     # Recurring payments & recurring income
│   ├── intelligence/  # Deterministic UZ merchant categorizer, What-if, Opportunity Cost, Financial Health Score
│   ├── security/      # PIN UI lock with progressive rate limiting, prohibited-secret detector
│   ├── import-export/ # 8-stage CSV import pipeline + DEMO Soliq QR parser + CSV export
│   ├── localization/  # UZ / RU / EN dictionary
│   └── sync/          # Isolated optional Cloud Sync adapter (OFF by default)
├── ui/                # Unified design tokens (Emerald/Navy), responsive styles, ES module UI controller, SVG icon
├── tests/             # Executable Node.js automated test suites (22/22 passing)
├── docs/              # Architecture, Security Assessment, Known Limitations, Release Readiness
├── manifest.webmanifest
├── service-worker.js
└── index.html
```

## Installation & Local Run Guide
1. Unzip `smart-spend-platform.zip` into a local folder.
2. Serve the directory with any static HTTP server (required for ES modules & Service Worker):
   ```bash
   cd smart-spend
   python3 -m http.server 8080
   ```
3. Open `http://localhost:8080` in Chrome, Edge, or Android Chrome (e.g., Samsung Galaxy Tab A9+ 5G) and choose **Install App** (PWA).

## Running Automated Tests
Requires Node.js 18+:
```bash
cd smart-spend
node --test tests/*.test.mjs
```
