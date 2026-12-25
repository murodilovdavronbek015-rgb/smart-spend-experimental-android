/**
 * Smart Spend — 8-Stage Smart Import & Export Pipeline (BUILD 2 Hardened)
 * Added CSV Formula Injection defense (`=`, `+`, `-`, `@`, `\t`, `\r` neutralized with leading `'`).
 */

import { ValidationError } from '../core/errors.mjs';
import { parseMoneyToMinor, serializeMinor } from '../core/money.mjs';
import { isValidCivilDate, toCivilDate } from '../core/civil-date.mjs';
import { buildTransactionFingerprint, generateId } from '../core/ids.mjs';
import { smartCategorize } from '../intelligence/smart-engine.mjs';
import { containsProhibitedSecret } from '../security/security-service.mjs';

const CSV_FORMULA_PREFIX_RE = /^[\t\r]*[=+\-@]/;

/**
 * Neutralizes spreadsheet formula injection (DDE/Excel/Sheets) while preserving safe data.
 */
export function sanitizeCsvCell(value) {
  const str = String(value ?? '');
  const neutralized = CSV_FORMULA_PREFIX_RE.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function parseCsvRows(csvText) {
  const lines = String(csvText || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new ValidationError('CSV must contain a header row and at least one data row');
  }

  const splitLine = (line) => {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if ((ch === ',' || ch === ';') && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitLine(lines[0]).map((h) => h.toLowerCase());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitLine(lines[i]);
    const rowObj = { _lineNumber: i + 1 };
    headers.forEach((h, idx) => {
      rowObj[h] = cols[idx] ?? '';
    });
    rows.push(rowObj);
  }
  return rows;
}

export function prepareCsvImportPreview({
  csvText,
  accountId,
  targetWalletId,
  currency = 'UZS',
  existingTransactions = [],
}) {
  if (containsProhibitedSecret(csvText)) {
    throw new ValidationError(
      'Import blocked: file appears to contain prohibited card/security secrets (CVV, OTP, PIN, or 16-digit card number).'
    );
  }

  const rawRows = parseCsvRows(csvText);
  const existingFingerprints = new Set(
    existingTransactions.filter((t) => t.status !== 'voided').map((t) => t.fingerprint)
  );
  const batchFingerprints = new Set();

  const validItems = [];
  const duplicateItems = [];
  const rejectedItems = [];

  for (const row of rawRows) {
    try {
      const rawDate = (row.date || row.sana || '').trim();
      if (!isValidCivilDate(rawDate)) {
        throw new ValidationError(`Invalid civil date: "${rawDate}"`);
      }
      const civilDate = rawDate;
      const rawType = (row.type || row.turi || 'expense').trim().toLowerCase();
      const type = rawType === 'income' || rawType === 'daromad' || rawType === 'kirim' ? 'income' : 'expense';
      const amountMinor = parseMoneyToMinor(row.amount || row.summa || '', currency, {
        allowZero: false,
        allowNegative: false,
      });
      const merchant = (row.merchant || row.savdo || row.desc || '').trim();
      const note = (row.note || row.izoh || '').trim();
      const autoCat = smartCategorize(`${merchant} ${note}`, type);
      const category = (row.category || row.kategoriya || '').trim() || autoCat.category;

      const fingerprint = buildTransactionFingerprint({
        accountId,
        type,
        walletId: targetWalletId,
        toWalletId: '',
        amountMinor: amountMinor.toString(),
        civilDate,
        merchant,
        note,
      });

      const normalized = {
        lineNumber: row._lineNumber,
        type,
        walletId: targetWalletId,
        amount: amountMinor,
        amountMinorStr: serializeMinor(amountMinor),
        currency,
        civilDate,
        category,
        merchant,
        note,
        fingerprint,
        source: 'csv_import',
      };

      if (existingFingerprints.has(fingerprint) || batchFingerprints.has(fingerprint)) {
        duplicateItems.push({ ...normalized, status: 'duplicate' });
      } else {
        batchFingerprints.add(fingerprint);
        validItems.push({ ...normalized, status: 'ready' });
      }
    } catch (err) {
      rejectedItems.push({
        lineNumber: row._lineNumber,
        raw: row,
        error: err.message,
      });
    }
  }

  return {
    previewId: generateId('imp'),
    stage: 'PREVIEW_READY',
    totalRows: rawRows.length,
    readyCount: validItems.length,
    duplicateCount: duplicateItems.length,
    rejectedCount: rejectedItems.length,
    validItems,
    duplicateItems,
    rejectedItems,
  };
}

export async function commitImportPreview(ledgerEngine, accountId, preview, { userConfirmed = false } = {}) {
  if (!userConfirmed) {
    throw new ValidationError('User confirmation is required before committing imported transactions');
  }
  if (!preview || !Array.isArray(preview.validItems)) {
    throw new ValidationError('Invalid import preview object');
  }

  const committed = [];
  for (const item of preview.validItems) {
    const res = await ledgerEngine.addTransaction(
      accountId,
      {
        type: item.type,
        walletId: item.walletId,
        amount: item.amount,
        civilDate: item.civilDate,
        category: item.category,
        merchant: item.merchant,
        note: item.note,
        source: item.source,
      },
      { allowDuplicate: false }
    );
    committed.push(res.transaction);
  }

  await ledgerEngine.store.adapter.runAtomic(['audit_log'], (tx) => {
    tx.put('audit_log', {
      id: generateId('aud'),
      accountId,
      action: 'IMPORT_COMMITTED',
      entityId: preview.previewId,
      details: `Imported ${committed.length} items (${preview.duplicateCount} duplicates skipped, ${preview.rejectedCount} rejected)`,
      timestamp: new Date().toISOString(),
    });
  });

  return {
    stage: 'COMMITTED',
    committedCount: committed.length,
    skippedDuplicates: preview.duplicateCount,
    rejectedCount: preview.rejectedCount,
    transactions: committed,
  };
}

export function parseSoliqQrDemo(qrText) {
  const s = String(qrText || '').trim();
  const sumMatch = /[?&](?:s|sum|amount)=(\d+)/i.exec(s);
  const dateMatch = /(\d{4}-\d{2}-\d{2})/.exec(s);
  const amount = sumMatch ? sumMatch[1] : '24500';
  const civilDate = dateMatch && isValidCivilDate(dateMatch[1]) ? dateMatch[1] : toCivilDate(new Date());

  return {
    isDemo: true,
    badge: 'DEMO',
    source: 'soliq_qr_demo',
    merchant: 'Korzinka (DEMO Soliq QR)',
    amount,
    civilDate,
    category: 'food',
    note: s ? `QR: ${s.slice(0, 60)}` : 'Soliq QR namuna cheki (DEMO)',
  };
}

export function transactionsToCsv(transactions) {
  const header = 'date,type,amount,currency,category,merchant,note,status';
  const rows = transactions.map((t) =>
    [t.civilDate, t.type, t.amountMinor, t.currency, t.category, t.merchant, t.note, t.status]
      .map(sanitizeCsvCell)
      .join(',')
  );
  return [header, ...rows].join('\n');
}
