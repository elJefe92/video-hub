const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const indexHtmlSrc = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const styleCssSrc = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
const authJsSrc = fs.readFileSync(path.join(ROOT, 'public/js/auth.js'), 'utf8');

test('Schema.org WebSite site name is cleanly defined as Rêve de Q', () => {
  const schemaMatch = indexHtmlSrc.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(schemaMatch, 'Schema.org JSON-LD must be present');
  const schemaData = JSON.parse(schemaMatch[1]);
  const website = schemaData['@graph'].find(item => item['@type'] === 'WebSite');
  assert.ok(website, 'WebSite entry should exist in JSON-LD');
  assert.equal(website.name, 'Rêve de Q', 'WebSite name should be strictly "Rêve de Q"');
  assert.ok(Array.isArray(website.alternateName));
  assert.ok(website.alternateName.includes('Reve de Q'));
});

test('Homepage contains accessible H1 and brand logo with single camera emblem Q (no duplicate glowing Q)', () => {
  assert.match(indexHtmlSrc, /<h1 class="visually-hidden"[^>]*>Rêve de Q/);
  const titleMatch = indexHtmlSrc.match(/<title>(.*?)<\/title>/i);
  assert.ok(titleMatch && titleMatch[1].startsWith('Rêve de Q'), 'Homepage <title> must start with Rêve de Q');
  assert.ok(titleMatch[1].length <= 65, 'Homepage <title> must stay concise (<= 65 chars) to prevent Google rewrite');
  assert.match(indexHtmlSrc, /class="brand-logo"[\s\S]*?<span class="brand-text-prefix">Rêve&nbsp;de<\/span>[\s\S]*?class="visually-hidden">&nbsp;Q<\/span>[\s\S]*?<img src="\/revedeq-emblem\.png" alt="Q"/);
  // Ensure glowing text-orange Q is NOT present in brand-logo or adult warning to avoid duplicate Q
  assert.equal(/class="brand-logo"[\s\S]*?class="text-orange">Q<\/span>/.test(indexHtmlSrc), false);
  assert.equal(/class="adult-warning-brand"[\s\S]*?>Q<\/span>[\s\S]*?<img src="\/revedeq-emblem\.png"/.test(indexHtmlSrc), false);
});

test('Mobile header hides VIP button and caps auth label to avoid overflow', () => {
  // Check style.css hides .btn-header-vip-top on <= 768px even when body.is-admin is active
  assert.match(styleCssSrc, /@media\s*\(max-width:\s*768px\)[\s\S]*?body\.is-admin\s+\.btn-header-vip-top[\s\S]*?display:\s*none\s*!important/);
  // Check auth button is capped on mobile
  assert.match(styleCssSrc, /#headerAuthBtn\s*\{[\s\S]*?max-width:\s*(?:95px|100px)\s*!important;/);
  // Check auth.js shortens admin label to Admin
  assert.match(authJsSrc, /isAdmin\s*\?\s*['"]Admin['"]/);
  assert.equal(authJsSrc.includes('Administrateur (Admin)'), false);
});
