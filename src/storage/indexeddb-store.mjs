/**
 * Smart Spend — Authoritative IndexedDB Financial Storage Engine (BUILD 2 Hardened)
 *
 * Added in BUILD 2:
 * - Pre-restore automatic snapshot capture before transactional restore
 * - Simulated QuotaExceededError fault injection for storage quota failure tests
 * - Explicit destructive wipe confirmation gate (`DELETE_ALL_DATA`)
 */

import { StorageCorruptionError, StorageWriteError, ValidationError } from '../core/errors.mjs';
import { CURRENT_SCHEMA_VERSION } from './migrations.mjs';
import { verifyBackupEnvelope, createVerifiedBackup } from './backup-verify.mjs';

export const DB_NAME = 'smart_spend_authoritative_db';
export const STORES = Object.freeze([
  'accounts',
  'wallets',
  'transactions',
  'budgets',
  'savings',
  'debts',
  'recurring',
  'journal',
  'audit_log',
  'meta',
]);

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export class InMemoryTransactionalAdapter {
  constructor() {
    this.stores = {};
    for (const name of STORES) {
      this.stores[name] = new Map();
    }
    this.stores.meta.set('schemaVersion', { key: 'schemaVersion', value: CURRENT_SCHEMA_VERSION });
    this._failNextWrite = false;
    this._failNextWithQuota = false;
    this.corrupted = false;
  }

  injectNextWriteFailure(shouldFail = true) {
    this._failNextWrite = shouldFail;
  }

  injectNextQuotaFailure(shouldFail = true) {
    this._failNextWithQuota = shouldFail;
  }

  async open() {
    if (this.corrupted) {
      throw new StorageCorruptionError('Storage marked corrupted; refusing silent reset');
    }
    return this;
  }

  async getAll(storeName) {
    if (!this.stores[storeName]) throw new StorageWriteError(`Unknown store: ${storeName}`);
    return Array.from(this.stores[storeName].values()).map(deepClone);
  }

  async get(storeName, key) {
    if (!this.stores[storeName]) throw new StorageWriteError(`Unknown store: ${storeName}`);
    const val = this.stores[storeName].get(key);
    return val ? deepClone(val) : null;
  }

  async runAtomic(storeNames, callback) {
    const backup = {};
    for (const name of storeNames) {
      if (!this.stores[name]) throw new StorageWriteError(`Unknown store: ${name}`);
      backup[name] = new Map();
      for (const [k, v] of this.stores[name].entries()) {
        backup[name].set(k, deepClone(v));
      }
    }

    const txContext = {
      get: (storeName, key) => {
        const v = this.stores[storeName].get(key);
        return v ? deepClone(v) : null;
      },
      getAll: (storeName) => Array.from(this.stores[storeName].values()).map(deepClone),
      put: (storeName, record) => {
        const keyField = storeName === 'meta' ? 'key' : 'id';
        if (!record || !record[keyField]) {
          throw new StorageWriteError(`Record in ${storeName} missing primary key "${keyField}"`);
        }
        this.stores[storeName].set(record[keyField], deepClone(record));
      },
      delete: (storeName, key) => {
        this.stores[storeName].delete(key);
      },
      clear: (storeName) => {
        this.stores[storeName].clear();
      },
    };

    try {
      const result = await callback(txContext);
      if (this._failNextWithQuota) {
        this._failNextWithQuota = false;
        throw new StorageWriteError('QuotaExceededError: Device storage quota exceeded (atomic rollback triggered)', {
          reason: 'QUOTA_EXCEEDED',
        });
      }
      if (this._failNextWrite) {
        this._failNextWrite = false;
        throw new StorageWriteError('Simulated atomic storage write failure (rollback triggered)');
      }
      return result;
    } catch (err) {
      for (const name of storeNames) {
        this.stores[name] = backup[name];
      }
      throw err;
    }
  }
}

export class IndexedDBAdapter {
  constructor(dbName = DB_NAME) {
    this.dbName = dbName;
    this.db = null;
  }

  async open() {
    if (this.db) return this;
    if (typeof globalThis.indexedDB === 'undefined') {
      throw new StorageWriteError('IndexedDB is unavailable in this environment');
    }

    this.db = await new Promise((resolve, reject) => {
      const req = globalThis.indexedDB.open(this.dbName, CURRENT_SCHEMA_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        for (const name of STORES) {
          if (!db.objectStoreNames.contains(name)) {
            const keyPath = name === 'meta' ? 'key' : 'id';
            const store = db.createObjectStore(name, { keyPath });
            if (name !== 'meta' && name !== 'accounts') {
              store.createIndex('by_account', 'accountId', { unique: false });
            }
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(new StorageWriteError(`IndexedDB open failed: ${req.error?.message || 'unknown'}`));
      req.onblocked = () => reject(new StorageWriteError('IndexedDB upgrade blocked by another tab'));
    });

    return this;
  }

  async getAll(storeName) {
    await this.open();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(new StorageWriteError(`IndexedDB getAll failed on ${storeName}`));
    });
  }

  async get(storeName, key) {
    await this.open();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(new StorageWriteError(`IndexedDB get failed on ${storeName}`));
    });
  }

  async runAtomic(storeNames, callback) {
    await this.open();
    const staged = {};
    for (const name of storeNames) {
      const all = await this.getAll(name);
      const map = new Map();
      const keyField = name === 'meta' ? 'key' : 'id';
      for (const item of all) map.set(item[keyField], item);
      staged[name] = map;
    }

    const mutations = [];
    const txContext = {
      get: (storeName, key) => {
        const v = staged[storeName].get(key);
        return v ? deepClone(v) : null;
      },
      getAll: (storeName) => Array.from(staged[storeName].values()).map(deepClone),
      put: (storeName, record) => {
        const keyField = storeName === 'meta' ? 'key' : 'id';
        staged[storeName].set(record[keyField], deepClone(record));
        mutations.push({ op: 'put', storeName, record: deepClone(record) });
      },
      delete: (storeName, key) => {
        staged[storeName].delete(key);
        mutations.push({ op: 'delete', storeName, key });
      },
      clear: (storeName) => {
        staged[storeName].clear();
        mutations.push({ op: 'clear', storeName });
      },
    };

    const result = await callback(txContext);

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeNames, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(new StorageWriteError('IndexedDB atomic transaction aborted'));
      tx.onerror = () => reject(new StorageWriteError(`IndexedDB commit error: ${tx.error?.message || 'unknown'}`));

      for (const m of mutations) {
        const store = tx.objectStore(m.storeName);
        if (m.op === 'put') store.put(m.record);
        else if (m.op === 'delete') store.delete(m.key);
        else if (m.op === 'clear') store.clear();
      }
    });

    return result;
  }
}

export class FinancialStore {
  constructor(adapter = null) {
    if (adapter) {
      this.adapter = adapter;
    } else if (typeof globalThis.indexedDB !== 'undefined') {
      this.adapter = new IndexedDBAdapter();
    } else {
      this.adapter = new InMemoryTransactionalAdapter();
    }
    this.lastPreRestoreBackup = null;
  }

  async init() {
    await this.adapter.open();
    const journal = await this.adapter.getAll('journal');
    const pendingEntries = journal.filter((j) => j.state === 'PENDING');
    if (pendingEntries.length > 0) {
      await this.adapter.runAtomic(['journal', 'audit_log'], (tx) => {
        for (const entry of pendingEntries) {
          tx.put('journal', {
            ...entry,
            state: 'RECOVERED_ABORTED',
            recoveredAt: new Date().toISOString(),
          });
          tx.put('audit_log', {
            id: `audit_rec_${entry.id}`,
            accountId: entry.accountId || 'system',
            action: 'CRASH_RECOVERY',
            details: `Uncommitted journal entry ${entry.id} safely marked RECOVERED_ABORTED`,
            timestamp: new Date().toISOString(),
          });
        }
      });
    }
    return { recoveredPendingCount: pendingEntries.length };
  }

  async exportVerifiedBackup() {
    const payload = {};
    for (const storeName of STORES) {
      if (storeName === 'meta') continue;
      payload[storeName] = await this.adapter.getAll(storeName);
    }
    return createVerifiedBackup(payload, CURRENT_SCHEMA_VERSION);
  }

  /**
   * Hardened Transactional Restore:
   * 1. Runs all 10 validation gates via `verifyBackupEnvelope` before touching live DB.
   * 2. Captures a verified pre-restore safety snapshot (`lastPreRestoreBackup`).
   * 3. Executes atomic multi-store restore; on write failure rolls back cleanly so live DB is untouched.
   */
  async restoreFromVerifiedBackup(rawOrEnvelope, options = {}) {
    const verified = await verifyBackupEnvelope(rawOrEnvelope, options);
    const preRestoreSnapshot = await this.exportVerifiedBackup();
    this.lastPreRestoreBackup = preRestoreSnapshot;

    const dataStores = STORES.filter((s) => s !== 'meta');

    await this.adapter.runAtomic([...dataStores, 'meta'], (tx) => {
      for (const storeName of dataStores) {
        tx.clear(storeName);
        const rows = verified.payload[storeName] || [];
        for (const row of rows) {
          tx.put(storeName, row);
        }
      }
      tx.put('meta', { key: 'schemaVersion', value: CURRENT_SCHEMA_VERSION });
      tx.put('meta', { key: 'lastRestoredAt', value: new Date().toISOString() });
      tx.put('meta', { key: 'preRestoreBackupSha256', value: preRestoreSnapshot.integrity.sha256 });
    });

    return {
      restored: true,
      sha256: verified.sha256,
      preRestoreSha256: preRestoreSnapshot.integrity.sha256,
      migratedFrom: verified.migratedFrom,
      counts: {
        accounts: verified.payload.accounts.length,
        wallets: verified.payload.wallets.length,
        transactions: verified.payload.transactions.length,
        savings: verified.payload.savings.length,
        debts: verified.payload.debts.length,
      },
    };
  }

  /**
   * Destructive data wipe requires explicit confirmation token (`DELETE_ALL_DATA`).
   */
  async wipeAllData({ confirmToken } = {}) {
    if (confirmToken !== 'DELETE_ALL_DATA') {
      throw new ValidationError('Destructive wipe blocked: explicit confirmToken "DELETE_ALL_DATA" is required');
    }
    const dataStores = STORES.filter((s) => s !== 'meta');
    await this.adapter.runAtomic([...dataStores, 'meta'], (tx) => {
      for (const s of dataStores) tx.clear(s);
      tx.put('meta', { key: 'schemaVersion', value: CURRENT_SCHEMA_VERSION });
      tx.put('meta', { key: 'lastWipedAt', value: new Date().toISOString() });
    });
    return { wiped: true };
  }
}
