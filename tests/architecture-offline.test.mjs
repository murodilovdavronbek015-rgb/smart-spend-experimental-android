import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname || path.dirname(new URL(import.meta.url).pathname), '..');

function walkFiles(dir, exts) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

test('Architecture boundary: src/ financial core has ZERO DOM or ui/ dependencies', () => {
  const srcFiles = walkFiles(path.join(ROOT, 'src'), ['.mjs', '.js']);
  assert.ok(srcFiles.length >= 15, 'Expected at least 15 core source modules');

  for (const file of srcFiles) {
    const code = fs.readFileSync(file, 'utf8');
    assert.equal(/\bdocument\./.test(code), false, `Core file ${file} must not access document`);
    assert.equal(/from\s+['"][^'"]*ui\//.test(code), false, `Core file ${file} must not import from ui/`);
    assert.equal(/\binnerHTML\b/.test(code), false, `Core file ${file} must not manipulate innerHTML`);
  }
});

test('True Offline: zero runtime CDN URLs in index.html, ui/, and src/', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.equal(/https?:\/\//i.test(html), false, 'index.html must not reference external http/https CDNs');

  const uiFiles = walkFiles(path.join(ROOT, 'ui'), ['.js', '.mjs', '.css']);
  for (const file of uiFiles) {
    const text = fs.readFileSync(file, 'utf8');
    // Allow only non-network demo string literal in app.js (Soliq QR demo string)
    const stripped = text.replace(/['"]https:\/\/ofd\.soliq\.uz[^'"]*['"]/g, '');
    assert.equal(/https?:\/\//i.test(stripped), false, `UI file ${file} must not load external CDN resources`);
  }
});

test('Security CSP: index.html enforces strict CSP without unsafe-inline and with connect-src none', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.equal(html.includes('unsafe-inline'), false, 'CSP must not allow unsafe-inline');
  assert.match(html, /default-src 'self'/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /object-src 'none'/);
});

test('Service Worker: every pre-cached APP_SHELL_ASSETS file exists on disk and anti-cache-poisoning guard is present', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
  assert.match(sw, /response\.type !== 'basic'/, 'SW must reject opaque/CORS responses');
  assert.match(sw, /url\.origin !== self\.location\.origin/, 'SW must reject cross-origin requests');

  const arrayMatch = /APP_SHELL_ASSETS\s*=\s*\[([\s\S]*?)\]/.exec(sw);
  assert.ok(arrayMatch, 'APP_SHELL_ASSETS array must exist');
  const entries = [...arrayMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(entries.length >= 20, 'Expected full app shell pre-cache list');

  for (const rel of entries) {
    if (rel === './') continue;
    const diskPath = path.join(ROOT, rel);
    assert.equal(fs.existsSync(diskPath), true, `Pre-cached asset missing on disk: ${rel}`);
  }
});

test('Strict CSP zero-inline-style compliance: index.html and ui/app.js contain ZERO style="..." attributes', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'ui/app.js'), 'utf8');
  assert.equal(/\bstyle\s*=\s*["']/.test(html), false, 'index.html must not contain inline style attributes');
  assert.equal(/\bstyle\s*=\s*["']/.test(appJs), false, 'ui/app.js must not contain inline style attributes');
});

test('Capacitor Android APK builder configuration is valid and offline-ready', () => {
  const cap = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
  assert.equal(cap.appId, 'uz.smartspend.experimental');
  assert.equal(cap.webDir, 'www');
  assert.equal(cap.server.androidScheme, 'https');
  assert.equal(fs.existsSync(path.join(ROOT, '.github/workflows/build-apk.yml')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'scripts/sync-www.mjs')), true);
});
