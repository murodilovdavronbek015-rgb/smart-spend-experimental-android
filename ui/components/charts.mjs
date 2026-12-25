/**
 * Smart Spend — Local Zero-Dependency SVG Charts (True Offline)
 * Replaces external Chart.js CDN with deterministic, accessible inline SVG visualizations.
 */

import { escapeHtml } from '../../src/core/validation.mjs';

const PALETTE = ['#059669', '#0F172A', '#0284C7', '#D97706', '#7C3AED', '#DC2626', '#0F766E'];

export function renderCategoryBarSvg(items, formatFn) {
  if (!items || items.length === 0) {
    return '<div class="empty-note">Hozircha xarajat ma\'lumotlari yo\'q.</div>';
  }
  const maxVal = items.reduce((m, x) => (x.totalMinor > m ? x.totalMinor : m), 1n);
  return `
    <div class="svg-chart-list" role="list" aria-label="Kategoriyalar bo'yicha xarajatlar">
      ${items
        .slice(0, 6)
        .map((item, idx) => {
          const pct = Math.max(4, Number((item.totalMinor * 100n) / maxVal));
          const color = PALETTE[idx % PALETTE.length];
          return `
            <div class="chart-row" role="listitem">
              <div class="chart-row-head">
                <span>${escapeHtml(item.category)}</span>
                <strong class="money-wrap">${escapeHtml(formatFn(item.totalMinor))}</strong>
              </div>
              <svg class="chart-bar-svg" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
                <rect x="0" y="0" width="100" height="6" rx="3" fill="rgba(148,163,184,0.22)" />
                <rect x="0" y="0" width="${pct}" height="6" rx="3" fill="${color}" />
              </svg>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

export function renderProgressRingSvg(percent, isOverLimit) {
  const clamped = Math.min(100, Math.max(0, Number(percent) || 0));
  const r = 34;
  const circ = 2 * Math.PI * r;
  const offset = circ - (circ * clamped) / 100;
  const stroke = isOverLimit ? '#DC2626' : clamped > 80 ? '#F59E0B' : '#059669';
  return `
    <svg width="84" height="84" viewBox="0 0 84 84" class="progress-ring" role="img" aria-label="Kunlik limit ${Math.round(clamped)}%">
      <circle cx="42" cy="42" r="${r}" stroke-width="7" class="ring-track" />
      <circle cx="42" cy="42" r="${r}" stroke-width="7" stroke="${stroke}" class="ring-fill"
        stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
        transform="rotate(-90 42 42)" />
      <text x="42" y="46" text-anchor="middle" fill="currentColor" font-size="13" font-weight="800">${Math.round(clamped)}%</text>
    </svg>
  `;
}
