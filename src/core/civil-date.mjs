/**
 * Smart Spend — Civil Date & Timezone Consistency Engine
 * Prevents UTC midnight drift bugs by storing and comparing canonical YYYY-MM-DD civil dates
 * anchored to the user's configured IANA timezone (default: Asia/Tashkent, UTC+5).
 */

import { ValidationError } from './errors.mjs';

export const DEFAULT_TIMEZONE = 'Asia/Tashkent';

const CIVIL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidCivilDate(dateStr) {
  if (typeof dateStr !== 'string') return false;
  const match = CIVIL_DATE_RE.exec(dateStr);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

export function assertCivilDate(dateStr, fieldName = 'date') {
  if (!isValidCivilDate(dateStr)) {
    throw new ValidationError(`Invalid civil date for ${fieldName}: "${dateStr}". Expected YYYY-MM-DD.`);
  }
  return dateStr;
}

/**
 * Convert an instant (Date or epoch ms) into YYYY-MM-DD in the specified IANA timezone.
 */
export function toCivilDate(instant = new Date(), timeZone = DEFAULT_TIMEZONE) {
  const dateObj = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(dateObj.getTime())) {
    throw new ValidationError('Invalid timestamp provided to toCivilDate');
  }
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(dateObj);

    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    return `${year}-${month}-${day}`;
  } catch {
    // Fallback to UTC+5 fixed offset if ICU timezone data is missing
    const shifted = new Date(dateObj.getTime() + 5 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }
}

export function getMonthKey(civilDate) {
  assertCivilDate(civilDate);
  return civilDate.slice(0, 7);
}

export function getDaysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function getDaysRemainingInMonth(civilDate) {
  assertCivilDate(civilDate);
  const [y, m, d] = civilDate.split('-').map(Number);
  const total = getDaysInMonth(y, m);
  return Math.max(1, total - d + 1);
}

export function addDays(civilDate, deltaDays) {
  assertCivilDate(civilDate);
  const [y, m, d] = civilDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function diffDays(startCivilDate, endCivilDate) {
  assertCivilDate(startCivilDate);
  assertCivilDate(endCivilDate);
  const [sy, sm, sd] = startCivilDate.split('-').map(Number);
  const [ey, em, ed] = endCivilDate.split('-').map(Number);
  const sMs = Date.UTC(sy, sm - 1, sd);
  const eMs = Date.UTC(ey, em - 1, ed);
  return Math.round((eMs - sMs) / 86400000);
}

/**
 * Returns [mondayDate, sundayDate] for the ISO week containing civilDate.
 */
export function getIsoWeekRange(civilDate) {
  assertCivilDate(civilDate);
  const [y, m, d] = civilDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = dt.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const start = addDays(civilDate, diffToMon);
  const end = addDays(start, 6);
  return { start, end };
}

export function formatCivilDateLocalized(civilDate, lang = 'uz') {
  assertCivilDate(civilDate);
  const [y, m, d] = civilDate.split('-').map(Number);
  const months = {
    uz: ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyun', 'Iyul', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'],
    ru: ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'],
    en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  };
  const mList = months[lang] || months.uz;
  return `${d} ${mList[m - 1]} ${y}`;
}
