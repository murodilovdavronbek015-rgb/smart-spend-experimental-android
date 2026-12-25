/**
 * Smart Spend — Non-Financial UI Preferences Storage
 * Strictly limited to visual/UX preferences. Authoritative financial data NEVER goes here.
 */

const PREFS_KEY = 'smart_spend_ui_prefs_v2';

export const DEFAULT_UI_PREFS = Object.freeze({
  theme: 'system', // 'light' | 'dark' | 'system'
  language: 'uz', // 'uz' | 'ru' | 'en'
  mode: 'student', // 'student' | 'standard' | 'advanced'
  currency: 'UZS',
  textScale: 100, // 100 | 125 | 150 | 200
  reducedMotion: false,
  privacyMask: false,
  activeAccountId: 'acc_primary',
  widgetOrder: [
    'balance_hero',
    'daily_limit',
    'quick_actions',
    'wallets_strip',
    'insights_card',
    'savings_goals',
    'upcoming_bills',
    'recent_tx',
  ],
  hiddenWidgets: [],
});

export function loadUiPrefs() {
  try {
    if (typeof globalThis.localStorage === 'undefined') {
      return { ...DEFAULT_UI_PREFS };
    }
    const raw = globalThis.localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_UI_PREFS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_UI_PREFS,
      ...parsed,
      widgetOrder: Array.isArray(parsed.widgetOrder) ? parsed.widgetOrder : [...DEFAULT_UI_PREFS.widgetOrder],
      hiddenWidgets: Array.isArray(parsed.hiddenWidgets) ? parsed.hiddenWidgets : [],
    };
  } catch {
    return { ...DEFAULT_UI_PREFS };
  }
}

export function saveUiPrefs(partial) {
  const merged = { ...loadUiPrefs(), ...partial };
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
    }
  } catch {
    // Gracefully ignore storage quota / sandbox restrictions for UI prefs
  }
  return merged;
}
