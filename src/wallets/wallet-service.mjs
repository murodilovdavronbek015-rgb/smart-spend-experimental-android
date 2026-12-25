/**
 * Smart Spend — Multi-Wallet Service
 * Separates liquid operating wallets from real savings wallets, and computes per-wallet history.
 */

import { addMoney, deserializeMinor } from '../core/money.mjs';

export const UZ_WALLET_PRESETS = Object.freeze([
  { type: 'cash', labelUz: 'Naqd pul', labelRu: 'Наличные', labelEn: 'Cash', color: '#059669' },
  { type: 'humo', labelUz: 'Humo karta', labelRu: 'Карта Humo', labelEn: 'Humo Card', color: '#0F766E' },
  { type: 'uzcard', labelUz: 'Uzcard karta', labelRu: 'Карта Uzcard', labelEn: 'Uzcard Card', color: '#1D4ED8' },
  { type: 'visa', labelUz: 'Visa / Mastercard', labelRu: 'Visa / Mastercard', labelEn: 'Visa / Mastercard', color: '#0F172A' },
  { type: 'bank', labelUz: 'Bank hisobi (Uzum / TBC / Agrobank)', labelRu: 'Банковский счёт', labelEn: 'Bank Account', color: '#064E3B' },
  { type: 'ewallet', labelUz: 'Elektron hamyon (Payme / Click)', labelRu: 'Электронный кошелёк', labelEn: 'E-Wallet', color: '#0284C7' },
  { type: 'savings', labelUz: "Jamg'arma hisobi", labelRu: 'Сберегательный счёт', labelEn: 'Savings Account', color: '#D97706' },
  { type: 'custom', labelUz: 'Maxsus hamyon', labelRu: 'Свой кошелёк', labelEn: 'Custom Wallet', color: '#475569' },
]);

export function computeWalletSummary(wallets, currency = 'UZS') {
  let totalMinor = 0n;
  let liquidMinor = 0n;
  let realSavingsMinor = 0n;

  for (const w of wallets) {
    if (w.currency !== currency) continue;
    const bal = deserializeMinor(w.balanceMinor);
    totalMinor = addMoney(totalMinor, bal);
    if (w.isSavings || w.type === 'savings') {
      realSavingsMinor = addMoney(realSavingsMinor, bal);
    } else {
      liquidMinor = addMoney(liquidMinor, bal);
    }
  }

  return {
    currency,
    totalMinor,
    liquidMinor,
    realSavingsMinor,
    walletCount: wallets.filter((w) => w.currency === currency).length,
  };
}

export function getWalletTransactions(transactions, walletId) {
  return transactions.filter(
    (t) => t.status !== 'voided' && (t.walletId === walletId || t.toWalletId === walletId)
  );
}
