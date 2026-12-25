# SMART SPEND EXPERIMENTAL — BUILD 3: Open Defects & Unverified Items

## Closed in BUILD 3
- **DEF-B2-01 (CLOSED):** Modular `ui/app.js` now implements full UI parity (Custom Widgets, Budget Calendar, Savings Goals + Safe Daily Remainder Transfer, Debts & Nasiya with Partial Payment modal, Recurring idempotent posting, Intelligence Health Score + What-If + Opportunity Cost, 8-stage CSV Import + DEMO Soliq QR, PIN Lock, 10-gate Backup/Restore, Account Switcher, Diagnostics & Destructive Wipe confirmation).
- **DEF-B2-02 (CLOSED):** Removed all inline `style="..."` attributes from `ui/app.js` and `index.html`, verified programmatically by `tests/architecture-offline.test.mjs`, achieving strict `style-src 'self'` CSP compliance in Android WebView & Chrome.

## Remaining Unverified Runtime / Physical-Device Items
- **UNVERIFIED-01:** Real browser / Android WebView IndexedDB multi-tab concurrent writes.
- **UNVERIFIED-02:** Live Warm/Cold Offline Service Worker reload cycle in Chrome / Android APK.
- **UNVERIFIED-03:** Physical **Samsung Galaxy Tab A9+ 5G (SM-X216B, Android 16)** APK installation, portrait/landscape/split-screen, soft keyboard, and 200% scaling verification.
