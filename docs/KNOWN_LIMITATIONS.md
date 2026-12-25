# SMART SPEND — Known Limitations & Scope Boundaries

1. **Simulated / DEMO Integrations**:
   - **Soliq QR & Receipt OCR**: Marked explicitly as `DEMO`. Live fiscal receipt lookup against `ofd.soliq.uz` requires an official server-side proxy or partner API and cannot be called directly from a static offline PWA due to CORS/auth restrictions.
   - **Live Bank APIs (Humo / Uzcard / Uzum / TBC / Agrobank)**: No live open-banking credentials are bundled. Real bank statements are imported safely via the 8-stage CSV import pipeline.
   - **Android Notification / SMS Auto-Import**: Standard browser PWAs cannot read Android system notifications or SMS. This is planned as a future native Android / TWA companion module with explicit OS permission.
2. **Environment Verification Boundaries**:
   - All 22 Node.js unit & integration tests were executed and verified in Node.js v18.20.4.
   - Real-browser Playwright E2E, Lighthouse PWA audit, and physical-device profiling on Samsung Galaxy Tab A9+ 5G (SM-X216B, Snapdragon 695, Android 16) were **not executed** inside this headless sandbox and must be run on a real device/browser before store release.
3. **Database Encryption**:
   - IndexedDB data is stored unencrypted on device; PIN lock protects the UI layer only.
