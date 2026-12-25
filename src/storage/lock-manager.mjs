/**
 * Smart Spend — Multi-Tab & Concurrent Write Lock Manager
 * Uses Web Locks API (`navigator.locks`) when available + BroadcastChannel for multi-tab sync in browsers,
 * with a deterministic in-process FIFO mutex queue fallback for Node.js & legacy browsers.
 */

export class LockManager {
  constructor(lockName = 'smart-spend-ledger-lock', channelName = 'smart-spend-sync-v2') {
    this.lockName = lockName;
    this.channelName = channelName;
    this._queue = Promise.resolve();
    this._listeners = new Set();
    this._channel = null;

    if (typeof globalThis.window !== 'undefined' && typeof globalThis.BroadcastChannel === 'function') {
      try {
        this._channel = new globalThis.BroadcastChannel(channelName);
        this._channel.onmessage = (event) => {
          for (const listener of this._listeners) {
            try {
              listener(event.data);
            } catch {
              // Isolate listener errors
            }
          }
        };
      } catch {
        this._channel = null;
      }
    }
  }

  /**
   * Executes `fn` under an exclusive lock so concurrent writes serialize cleanly.
   */
  async withExclusiveLock(fn) {
    if (typeof globalThis.navigator !== 'undefined' && globalThis.navigator.locks?.request) {
      return globalThis.navigator.locks.request(this.lockName, { mode: 'exclusive' }, async () => {
        return await fn();
      });
    }

    // Deterministic FIFO mutex queue for Node.js / environments without Web Locks
    let release;
    const next = new Promise((resolve) => {
      release = resolve;
    });
    const previous = this._queue;
    this._queue = previous.then(() => next);
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  notifyTabs(payload) {
    if (this._channel) {
      try {
        this._channel.postMessage({ ...payload, timestamp: Date.now() });
      } catch {
        // Ignore closed channel
      }
    }
  }

  onTabMessage(callback) {
    this._listeners.add(callback);
    return () => this._listeners.delete(callback);
  }

  close() {
    if (this._channel) {
      try {
        this._channel.close();
      } catch {
        // Ignore
      }
    }
    this._listeners.clear();
  }
}
