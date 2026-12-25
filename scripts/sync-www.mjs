/**
 * Smart Spend — Clean Offline Web Bundle Synchronizer for Capacitor Android (`www/`)
 * Copies ONLY runtime web assets (index.html, manifest, service-worker, src/, ui/)
 * so tests/, docs/, node_modules/, and git metadata are never packaged into the APK.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname || path.dirname(new URL(import.meta.url).pathname), '..');
const WWW_DIR = path.join(ROOT, 'www');

const FILES_TO_COPY = ['index.html', 'manifest.webmanifest', 'service-worker.js'];
const DIRS_TO_COPY = ['src', 'ui'];

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const sPath = path.join(src, entry.name);
    const dPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(sPath, dPath);
    } else {
      fs.copyFileSync(sPath, dPath);
    }
  }
}

fs.rmSync(WWW_DIR, { recursive: true, force: true });
fs.mkdirSync(WWW_DIR, { recursive: true });

for (const file of FILES_TO_COPY) {
  fs.copyFileSync(path.join(ROOT, file), path.join(WWW_DIR, file));
}
for (const dir of DIRS_TO_COPY) {
  copyDir(path.join(ROOT, dir), path.join(WWW_DIR, dir));
}

console.log(`Synced offline web bundle to ${WWW_DIR}`);
