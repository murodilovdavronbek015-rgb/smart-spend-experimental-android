# SMART SPEND EXPERIMENTAL — BUILD 2: Physical Device Testing Guide

**Target Hardware:** Samsung Galaxy Tab A9+ 5G (`SM-X216B`), Android 16, Snapdragon 695, Adreno 619.
*Note: No physical device was available inside the build VM. Execute this checklist on the real tablet and record PASS/FAIL evidence.*

## 1. Local Serving & PWA Installation
1. Unzip `SMART_SPEND_EXPERIMENTAL_BUILD_2.zip` on a laptop/desktop on the same Wi-Fi (or Termux on the tablet).
2. Run: `cd smart-spend && python3 -m http.server 8080`
3. Open `http://<host-ip>:8080` in Chrome on Galaxy Tab A9+ 5G.
4. Confirm Service Worker registers in `chrome://inspect` DevTools → Application → Service Workers (`smart-spend-offline-v2.1.0`).
5. Tap **Install app** (Add to Home Screen) and launch standalone.

## 2. True Offline Verification (Warm & Cold)
- **Warm Offline**: While app is open, enable Airplane Mode. Add an expense (`16 000 so'm`), edit it, void it, and create an inter-wallet transfer. Verify zero network errors in console and exact balances.
- **Cold Offline**: Keep Airplane Mode ON, force-close the PWA from Recent Apps, relaunch from Home Screen. Verify app shell loads instantaneously from Service Worker cache and IndexedDB balances match pre-close state.

## 3. Galaxy Tab A9+ 5G Responsive, Input & A11y Matrix
Test each scenario and confirm zero horizontal scroll, zero clipped buttons, and smooth input:
1. **Portrait (`800×1280` CSS ~`800px`)**: Mobile bottom navigation visible; all buttons `>= 44–48px`.
2. **Landscape (`1280×800`)**: Left adaptive sidebar visible (`>= 900px` breakpoint); bottom nav hidden.
3. **Android Split-Screen (50/50 & 70/30)**: Narrow pane (`~360–540px`) switches cleanly to bottom nav with zero horizontal overflow.
4. **Soft Keyboard**: Open Quick Add modal and tap amount field; verify `max-height: 85dvh` keeps "Saqlash" button reachable by scrolling inside modal.
5. **Text Scaling**: Test `100%`, `125%`, `150%`, and `200%` (both in-app and Android OS Font Size). Verify `.money-wrap` prevents overflow.
6. **Maximum Monetary Value**: Enter `9000000000000000` (`9 000 000 000 000 000 so'm`) in a test wallet and verify clean wrapping without layout breakage.
7. **Localization & Theme**: Switch `UZ` / `RU` / `EN` and `Light` / `Dark` / `System` (matching Android 16 Dark Mode).
