/**
 * Smart Spend — Isolated Optional Cloud Sync Module
 *
 * Local-first & Guest-mode safe:
 * - Disabled by default (`enabled: false`).
 * - Financial core operates 100% offline in IndexedDB with zero cloud dependency.
 * - Requires explicit user opt-in and provider configuration before any network call.
 */

export class CloudSyncAdapter {
  constructor({ enabled = false, provider = null } = {}) {
    this.enabled = Boolean(enabled);
    this.provider = provider; // e.g., 'firebase' (future opt-in adapter)
    this.lastSyncAt = null;
    this.status = this.enabled ? 'READY' : 'DISABLED_LOCAL_ONLY';
  }

  getStatus() {
    return {
      enabled: this.enabled,
      provider: this.provider,
      status: this.status,
      lastSyncAt: this.lastSyncAt,
      guestModeSupported: true,
      note: 'Cloud sync is optional and isolated. Financial data stays local in IndexedDB by default.',
    };
  }

  async syncNow() {
    if (!this.enabled || !this.provider) {
      return {
        synced: false,
        reason: 'Cloud sync is disabled (local-first mode active).',
      };
    }
    return {
      synced: false,
      reason: 'No live backend credentials configured in this standalone build.',
    };
  }
}
