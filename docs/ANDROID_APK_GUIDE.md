# SMART SPEND — Android APK Yig'ish Qo'llanmasi (GitHub Actions + Capacitor)

Kompyuterga Android Studio o'rnatmasdan, **2–3 daqiqada** haqiqiy o'rnatiladigan `.apk` olish:

## 1-usul: GitHub Actions orqali avtomatik APK (Tavsiya etiladi)
1. GitHub'da **yangi alohida eksperimental repozitoriy** yarating (masalan, `smart-spend-android-exp`).
   > **Muhim:** Mavjud F1-G.8 `main`, Netlify yoki Firebase repozitoriylariga tegmang.
2. `SMART_SPEND_ANDROID_APK_BUILDER_BUILD_3.zip` arxivini oching va ichidagi `smart-spend/` papkasi tarkibini yangi repoga yuklang (`git push origin main`).
3. GitHub'da **Actions** bo'limiga o'ting → **Build Smart Spend Android APK** ishga tushadi:
   - Avval barcha avtomatlashtirilgan moliyaviy va xavfsizlik testlarini (`node --test tests/*.test.mjs`) bajaradi.
   - Toza oflayn `www/` paketini yig'adi (`node scripts/sync-www.mjs`).
   - Capacitor 6 orqali Android loyihasini yaratadi va `./gradlew assembleDebug` bilan haqiqiy `.apk` yig'adi.
4. Jarayon yashil (`Success`) bo'lgach, pastdagi **Artifacts → `smart-spend-android-apk`** ni yuklab oling.
5. Ichidagi `smart-spend-experimental-debug.apk` faylini **Samsung Galaxy Tab A9+ 5G (SM-X216B)** qurilmasiga ko'chiring va o'rnating.

## 2-usul: Lokal kompyuterda (Android Studio / SDK bor bo'lsa)
```bash
cd smart-spend
npm install
npm run sync:www
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
```
Tayyor APK manzili: `android/app/build/outputs/apk/debug/app-debug.apk`.
