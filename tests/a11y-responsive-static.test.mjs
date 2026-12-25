import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname || path.dirname(new URL(import.meta.url).pathname), '..');

test('A11y & Android static CSS invariants: >=44px touch targets, 100-200% scaling, reduced-motion, dvh soft-keyboard modal, money-wrap', () => {
  const tokensCss = fs.readFileSync(path.join(ROOT, 'ui/styles/tokens.css'), 'utf8');
  const mainCss = fs.readFileSync(path.join(ROOT, 'ui/styles/main.css'), 'utf8');

  assert.match(tokensCss, /--text-scale:\s*1;/);
  assert.match(tokensCss, /\[data-theme="dark"\]/);
  assert.match(tokensCss, /\[data-reduced-motion="true"\]/);

  assert.match(mainCss, /min-height:\s*44px;/);
  assert.match(mainCss, /min-height:\s*48px;/);
  assert.match(mainCss, /max-height:\s*85dvh;/);
  assert.match(mainCss, /overflow-wrap:\s*anywhere;/);
  assert.match(mainCss, /@media\s*\(min-width:\s*900px\)/);
  assert.match(mainCss, /@media\s*\(min-width:\s*680px\)/);
});
