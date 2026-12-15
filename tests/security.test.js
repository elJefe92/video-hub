const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const databaseSrc = fs.readFileSync(path.join(ROOT, 'database.js'), 'utf8');
const uploadJsSrc = fs.readFileSync(path.join(ROOT, 'public/js/upload.js'), 'utf8');

test('database.js does not hardcode admin123 or store DB state in public thumbnails bucket', () => {
  assert.equal(databaseSrc.includes('"admin123"'), false);
  assert.equal(databaseSrc.includes("'admin123'"), false);
  assert.match(databaseSrc, /PRIVATE_STATE_BUCKET\s*=\s*'private-state'/);
  assert.match(databaseSrc, /from\(PRIVATE_STATE_BUCKET\)\.upload\(STATE_FILE_NAME/);
});

test('server.js does not contain hardcoded SMTP password fallback', () => {
  assert.equal(serverSrc.includes('rxcqdfrtywmzzaym'), false);
  assert.match(serverSrc, /if\s*\(!smtpPass\)/);
});

test('server.js protects /api/debug-supabase with requireAdmin and avoids GET ping writes', () => {
  assert.match(serverSrc, /app\.get\('\/api\/debug-supabase',\s*requireAdmin,/);
  assert.equal(serverSrc.includes("upload('test_ping.json'"), false);
});

test('server.js sets Content-Security-Policy and restricts CORS origins', () => {
  assert.match(serverSrc, /Content-Security-Policy/);
  assert.equal(/\bapp\.use\(cors\(\)\)/.test(serverSrc), false);
  assert.match(serverSrc, /ALLOWED_ORIGINS/);
});

test('Bunny Stream upload uses signed TUS without exposing apiKey to browser', () => {
  assert.match(serverSrc, /function getClientIp\(req\)/);
  const initBlockMatch = serverSrc.match(/app\.post\('\/api\/videos\/bunny-init'[\s\S]*?^\}\);/m);
  assert.ok(initBlockMatch, 'bunny-init route should exist');
  const initBlock = initBlockMatch[0];
  const jsonMatch = initBlock.match(/res\.json\(\{[\s\S]*?\}\);/);
  assert.ok(jsonMatch, 'bunny-init should call res.json');
  assert.equal(/\bapiKey\b/.test(jsonMatch[0]), false, 'bunny-init res.json must not expose apiKey');
  assert.match(jsonMatch[0], /tusSignature/);
  assert.match(jsonMatch[0], /tusUploadUrl/);
  assert.equal(uploadJsSrc.includes('bunnyData.apiKey'), false);
  assert.match(uploadJsSrc, /bunnyData\.tusSignature/);
});

test('daily spotlight automatically resets when date changes', () => {
  assert.match(databaseSrc, /v\.isDailyFeatured && v\.featuredDate && v\.featuredDate !== todayStr/);
  assert.match(serverSrc, /video\.featuredDate = new Date\(\)\.toISOString\(\)\.split\('T'\)\[0\]/);
});

test('profile update persists changes to cloud database', () => {
  const profileRouteMatch = serverSrc.match(/app\.put\('\/api\/user\/profile'[\s\S]*?^\}\);/m);
  assert.ok(profileRouteMatch, 'profile route should exist');
  assert.match(profileRouteMatch[0], /await syncDbToCloud\(db\)/);
  assert.match(profileRouteMatch[0], /await syncDbFromCloud/);
  assert.match(profileRouteMatch[0], /isSafeHttpOrUploadUrl\(avatarUrl\)/);
  assert.match(profileRouteMatch[0], /user\.avatar = uploadedAvatar \|\| avatarBase64;/);
});

test('private messaging routes require strict authentication without query username IDOR', () => {
  assert.match(serverSrc, /app\.get\('\/api\/messages\/conversations',\s*authenticate,/);
  assert.match(serverSrc, /app\.get\('\/api\/messages\/with\/:username',\s*authenticate,/);
  assert.match(serverSrc, /app\.post\('\/api\/messages\/send',\s*authenticate,/);
  const convBlock = serverSrc.match(/app\.get\('\/api\/messages\/conversations'[\s\S]*?^\}\);/m);
  assert.ok(convBlock);
  assert.equal(convBlock[0].includes('req.query.username'), false);
  const withBlock = serverSrc.match(/app\.get\('\/api\/messages\/with\/:username'[\s\S]*?^\}\);/m);
  assert.ok(withBlock);
  assert.equal(withBlock[0].includes('req.query.username'), false);
});

test('legacy /api/auth/register bypass is disabled and auth codes use crypto.randomInt with rate limits', () => {
  const regBlock = serverSrc.match(/app\.post\('\/api\/auth\/register'[\s\S]*?^\}\);/m);
  assert.ok(regBlock);
  assert.match(regBlock[0], /status\(410\)/);
  assert.match(serverSrc, /crypto\.randomInt\(100000,\s*1000000\)/);
  assert.match(serverSrc, /checkIpRateLimit\(verifyCodeAttempts/);
  assert.match(serverSrc, /checkIpRateLimit\(resendCodeAttempts/);
  assert.match(serverSrc, /checkIpRateLimit\(resetConfirmAttempts/);
  assert.match(serverSrc, /user\.resetCode\s*=\s*bcrypt\.hashSync\(code/);
});

test('public video and profile endpoints strip private PII (emails and visitor IPs)', () => {
  assert.match(serverSrc, /function sanitizePublicVideo\(video\)/);
  assert.match(serverSrc, /const \{ authorEmail, likedBy, ratings, viewedBy, \.\.\.safeVideo \} = video/);
  const pubProfileBlock = serverSrc.match(/app\.get\('\/api\/users\/:id\/profile'[\s\S]*?^\}\);/m);
  assert.ok(pubProfileBlock);
  assert.match(pubProfileBlock[0], /isOwnerOrAdmin \? \{ email: user\.email/);
});

test('base64 uploads block SVG/HTML XSS and CORS restricts Vercel subdomains', () => {
  assert.match(serverSrc, /ALLOWED_BASE64_IMAGE_MIMES/);
  assert.equal(serverSrc.includes("'image/svg+xml'"), false);
  assert.equal(serverSrc.includes('/^https:\\/\\/[a-z0-9-]+\\.vercel\\.app$/i'), false);
  assert.match(serverSrc, /video-hub\|revedeq/);
});

test('Stripe verify-session validates session ownership and syncs cloud DB', () => {
  const stripeBlock = serverSrc.match(/app\.post\('\/api\/vip\/verify-session'[\s\S]*?^\}\);/m);
  assert.ok(stripeBlock);
  assert.match(stripeBlock[0], /session\.client_reference_id !== req\.user\.id/);
  assert.match(stripeBlock[0], /await syncDbToCloud\(db\)/);
});

test('Security hardening: comment XSS escaped, avatarBase64 validated, upload rate-limited, no needsPasswordRebind', () => {
  const appJsSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  assert.match(appJsSrc, /const safeText = escapeHtml\(c\.text \|\| ''\);/);
  assert.match(appJsSrc, /const safeAuthor = escapeHtml\(c\.authorName \|\| 'Membre'\);/);
  assert.match(serverSrc, /function validateSafeBase64Image\(/);
  assert.match(serverSrc, /if \(!validateSafeBase64Image\(avatarBase64,/);
  assert.match(serverSrc, /checkIpRateLimit\(videoUploadAttempts/);
  assert.match(serverSrc, /Cette adresse e-mail appartient déjà à un compte membre/);
  assert.equal(serverSrc.includes('needsPasswordRebind'), false);
});

test('Security audit fixes S1-S6: admin XSS escaped, pending video access gated, Bunny UUID & URLs server-built, category rate-limit, 4mb JSON limit, data.json gitignored', () => {
  const appJsSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  const gitignoreSrc = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');

  // S1: Admin XSS escaping & safe href validation
  assert.match(appJsSrc, /function sanitizeSafeHref\(/);
  assert.match(appJsSrc, /\$\{escapeHtml\(r\.reason\)\}/);
  assert.match(appJsSrc, /\$\{escapeHtml\(m\.message\)\}/);
  assert.match(appJsSrc, /\$\{escapeHtml\(c\.text \|\| c\.comment \|\| ''\)\}/);
  assert.match(appJsSrc, /deleteUserByAdmin\(this\.dataset\.uid,\s*this\.dataset\.uname\)/);

  // S2: Pending video blocked on public GET /api/videos/:id
  const getVideoBlock = serverSrc.match(/app\.get\('\/api\/videos\/:id'[\s\S]*?res\.json\(\{/);
  assert.ok(getVideoBlock);
  assert.match(getVideoBlock[0], /if \(video\.status !== 'approved'\)/);

  // S3: Bunny complete validates UUID and builds URLs strictly server-side
  const bunnyCompleteBlock = serverSrc.match(/app\.post\('\/api\/videos\/bunny-complete'[\s\S]*?const newVideo = \{[\s\S]*?\};/);
  assert.ok(bunnyCompleteBlock);
  assert.match(bunnyCompleteBlock[0], /\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}/i);
  assert.doesNotMatch(bunnyCompleteBlock[0], /videoUrl:\s*directPlayUrl/);

  // S4: Category proposal rate limit & length caps
  assert.match(serverSrc, /checkIpRateLimit\(categoryProposalAttempts/);

  // S5: data.json ignored in .gitignore
  assert.match(gitignoreSrc, /^data\.json$/m);

  // S6: JSON body limit tightened to 4mb
  assert.match(serverSrc, /express\.json\(\{\s*limit:\s*'4mb'\s*\}\)/);
});

test('Deep security fixes V1-V12: 2FA token isolation, /api/explorer PII strip, XSS logs/notifs/auth, trusted IP, DM userId binding, AES-256-GCM state, safe JSON-LD, anti-like sabotage', () => {
  const appJsSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  const authJsSrc = fs.readFileSync(path.join(ROOT, 'public/js/auth.js'), 'utf8');
  const dbSrc = fs.readFileSync(path.join(ROOT, 'database.js'), 'utf8');

  // V1: authenticate & optionalAuthenticate reject non-session JWT types (blocks admin_2fa bypass)
  assert.match(serverSrc, /if \(decoded\.type && decoded\.type !== 'session'\)/);

  // V2: /api/explorer sanitizes public videos and hides pending categories
  const explorerBlock = serverSrc.match(/app\.get\('\/api\/explorer'[\s\S]*?res\.json\(\{/);
  assert.ok(explorerBlock);
  assert.match(explorerBlock[0], /sanitizePublicVideo\(resolveVideoThumbnail\(v\)\)/);
  assert.match(explorerBlock[0], /c\.status !== 'pending'/);

  // V3: Admin logs, notifications, profile modal, and auth header escaped
  assert.match(appJsSrc, /\$\{escapeHtml\(log\.details\)\}/);
  assert.match(appJsSrc, /\$\{escapeHtml\(n\.message\)\}/);
  assert.match(authJsSrc, /function escapeAuthHtml\(/);
  assert.match(authJsSrc, /\$\{escapeAuthHtml\(displayLabel\)\}/);

  // V4: Trusted IP header resolution & persistent 2FA/OTP lockouts & no admin auto-login on reset-password
  assert.match(serverSrc, /req\.headers\['x-vercel-forwarded-for'\]/);
  assert.match(serverSrc, /const lock2faKey = `admin2fa_\$\{clientIp\}`/);
  assert.match(serverSrc, /const otpLockKey = `otp_\$\{clientIp\}`/);
  assert.match(serverSrc, /Mot de passe administrateur modifié avec succès/);

  // V5: Private messages bound to userId and purged on user deletion
  assert.match(serverSrc, /const isSenderById = m\.senderId && m\.senderId === myUserId;/);

  // V6: Pending video filtering on /api/videos?userId, /comments, /sitemap.xml
  assert.match(serverSrc, /app\.get\('\/api\/videos',\s*optionalAuthenticate/);
  assert.match(serverSrc, /app\.get\('\/api\/videos\/:id\/comments',\s*optionalAuthenticate/);
  assert.match(serverSrc, /const videoEntries = \(db\.videos \|\| \[\]\)\.filter\(v => v\.status === 'approved'\)/);

  // V7: AES-256-GCM cloud state encryption + no hardcoded JWT fallback
  assert.match(dbSrc, /aes-256-gcm/);
  assert.match(dbSrc, /bunnyWriteQueue/);
  assert.equal(serverSrc.includes('ia_project_video_hub_secret_2026'), false);

  // V8: No unauthenticated auto-VIP lock on /like + rate limit
  assert.equal(serverSrc.includes('VIP_LIKE_THRESHOLD'), false);
  assert.match(serverSrc, /checkIpRateLimit\(likeAttempts/);

  // V9: Email CRLF stripping & HTML escaping
  assert.match(serverSrc, /const stripCrlf = /);
  assert.match(serverSrc, /const username = escapeHtmlServer\(rawUsername\);/);

  // V10: Pre-multer upload rate limit & external URL validation
  assert.match(serverSrc, /app\.post\('\/api\/videos\/upload',\s*optionalAuthenticate,\s*preUploadRateLimit,\s*uploadVideoMiddleware/);

  // V11: safeJsonLd escapes < > & to prevent </script> breakout
  assert.match(serverSrc, /function safeJsonLd\(/);
  assert.match(serverSrc, /\\u003c/);
});
