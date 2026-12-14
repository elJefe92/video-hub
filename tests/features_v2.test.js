const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const indexHtmlSrc = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const appJsSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
const authJsSrc = fs.readFileSync(path.join(ROOT, 'public/js/auth.js'), 'utf8');

test('D11: Dedicated regional SEO pages are configured in server, sitemap, footer, and SPA router', () => {
  assert.match(serverSrc, /const SEO_REGIONS\s*=\s*\[/);
  assert.match(serverSrc, /'\/region\/:slug'/);
  assert.match(serverSrc, /req\.path\.startsWith\('\/region\/'\)/);
  assert.match(serverSrc, /const regionUrls = SEO_REGIONS\.map/);
  assert.match(indexHtmlSrc, /footer-regions-seo/);
  assert.match(indexHtmlSrc, /href="\/region\/ile-de-france"/);
  assert.match(appJsSrc, /function navigateToRegion\(slug/);
});

test('A2: Server-side pagination is supported on GET /api/videos and loadMoreVideos exists', () => {
  assert.match(serverSrc, /const hasPagination = req\.query\.page !== undefined \|\| req\.query\.limit !== undefined/);
  assert.match(serverSrc, /totalPages,\s*hasMore/);
  assert.match(appJsSrc, /async function loadMoreVideos\(\)/);
  assert.match(indexHtmlSrc, /id="loadMoreVideosWrap"/);
});

test('A3: Animated Bunny Stream hover preview is wired on video cards', () => {
  assert.match(appJsSrc, /function getBunnyPreviewUrl\(/);
  assert.match(appJsSrc, /function startCardHoverPreview\(/);
  assert.match(appJsSrc, /preview\.webp/);
});

test('B5: Watch history and private playlists API & UI are implemented', () => {
  assert.match(serverSrc, /app\.get\('\/api\/user\/history',\s*authenticate,/);
  assert.match(serverSrc, /app\.post\('\/api\/user\/history\/:videoId',\s*authenticate,/);
  assert.match(serverSrc, /app\.get\('\/api\/user\/playlists',\s*authenticate,/);
  assert.match(serverSrc, /app\.post\('\/api\/user\/playlists',\s*authenticate,/);
  assert.match(indexHtmlSrc, /id="profileHistorySection"/);
  assert.match(indexHtmlSrc, /id="profilePlaylistsSection"/);
  assert.match(indexHtmlSrc, /id="playlistPickerModal"/);
  assert.match(appJsSrc, /async function openPlaylistPicker\(/);
});

test('C8 & C9: Admin 2FA by email and persistent cloud rate-limiting are active', () => {
  assert.match(serverSrc, /function checkPersistentLock\(db, key\)/);
  assert.match(serverSrc, /app\.post\('\/api\/auth\/verify-admin-2fa'/);
  assert.match(serverSrc, /requires2FA:\s*true/);
  assert.match(indexHtmlSrc, /id="admin2faForm"/);
  assert.match(authJsSrc, /async function handleVerifyAdmin2FA\(/);
  assert.equal(authJsSrc.includes("'admin123'"), false);
});

test('Google Video XML Sitemap: player_loc and content_loc point to media/player distinct from HTML loc', () => {
  assert.match(serverSrc, /<video:player_loc allow_embed="yes">/);
  assert.match(serverSrc, /<video:content_loc>/);
  assert.match(serverSrc, /const safePlayerLoc = playerEmbedUrl \? escapeHtmlServer\(playerEmbedUrl\) : '';/);
  assert.match(serverSrc, /const safeContentLoc = v\.videoUrl \? escapeHtmlServer\(v\.videoUrl\) : '';/);
});

test('Video watermark revedeq.fr is embedded on player, video cards, and Bunny batch re-encode route exists', () => {
  const styleCssSrc = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
  assert.match(indexHtmlSrc, /class="video-watermark-overlay[^"]*"/);
  assert.match(indexHtmlSrc, /class="video-watermark-runner"/);
  assert.match(indexHtmlSrc, />revedeq\.fr — Tes rêves, tes délires<\/span>/);
  assert.match(indexHtmlSrc, /id="modalFullscreenBtn"/);
  assert.match(indexHtmlSrc, /controlslist="nodownload"/);
  assert.match(styleCssSrc, /revedeqWatermarkRoll 30s linear infinite/);
  assert.match(styleCssSrc, /\.watch-player-container\.is-pseudo-fullscreen/);
  assert.match(appJsSrc, /function syncVideoWatermarkWithPlayer\(/);
  assert.match(appJsSrc, /function toggleVideoFullscreen\(/);
  assert.match(appJsSrc, /webkitbeginfullscreen/);
  assert.match(appJsSrc, /class="card-watermark-overlay"/);
  assert.match(serverSrc, /app\.post\('\/api\/admin\/videos\/reencode-all',\s*requireAdmin/);
  assert.equal(fs.existsSync(path.join(ROOT, 'public/revedeq-watermark.png')), true);
});

test('Guest uploaders without account hide Message button and block DMs server-side', () => {
  assert.match(serverSrc, /authorHasAccount:\s*Boolean\(author\)/);
  assert.match(serverSrc, /const recipientUser = \(db\.users \|\| \[\]\)\.find\(/);
  assert.match(serverSrc, /n'a pas de compte membre \(publication invitée\)/);
  assert.match(appJsSrc, /const msgAuthorBtn = document\.getElementById\('modalMessageAuthorBtn'\)/);
  assert.match(appJsSrc, /if \(hasAccount && !isSelf\)/);
});

test('SEO & GEO optimization: SSR video catalog, FAQPage/ItemList schema, IndexNow, RSS feed, and dynamic llms.txt', () => {
  assert.match(serverSrc, /ssr-card/);
  assert.match(serverSrc, /'@type': 'FAQPage'/);
  assert.match(serverSrc, /'@type': 'ItemList'/);
  assert.match(serverSrc, /function pingIndexNow\(/);
  assert.match(serverSrc, /app\.post\('\/api\/admin\/seo\/indexnow',\s*requireAdmin/);
  assert.match(serverSrc, /app\.get\('\/rss\.xml'/);
  assert.match(serverSrc, /app\.get\('\/llms\.txt'/);
});

test('SEO Slugs & 25 French City Pages: keyword video URLs and /ville/:slug directory are wired end-to-end', () => {
  assert.match(serverSrc, /function buildVideoSlug\(/);
  assert.match(serverSrc, /function buildVideoPath\(/);
  assert.match(serverSrc, /'\/video\/:id\/:slug'/);
  assert.match(serverSrc, /const SEO_CITIES\s*=\s*\[/);
  assert.match(serverSrc, /'\/ville\/:slug'/);
  assert.match(serverSrc, /const cityUrls = SEO_CITIES\.map/);
  assert.match(indexHtmlSrc, /footer-cities-seo/);
  assert.match(indexHtmlSrc, /href="\/ville\/paris"/);
  assert.match(appJsSrc, /function buildVideoPath\(/);
  assert.match(appJsSrc, /function navigateToCity\(/);
});

test('Cloud state resilience: deduplicate base64 authorAvatar on videos and force cloud sync on bunny-complete', () => {
  const databaseSrc = fs.readFileSync(path.join(ROOT, 'database.js'), 'utf8');
  assert.match(databaseSrc, /v\.authorAvatar\.startsWith\('data:'\)/);
  assert.match(databaseSrc, /syncDbToBunnyStateOnce/);
  const bunnyCompleteBlock = serverSrc.match(/app\.post\('\/api\/videos\/bunny-complete'[\s\S]*?res\.status\(201\)\.json/);
  assert.ok(bunnyCompleteBlock);
  assert.match(bunnyCompleteBlock[0], /await syncDbFromCloud\(true\)/);
});

test('Email alerts: new_video_alert template, non-blocking notifyMembersNewVideo, and HMAC 1-click unsubscribe', () => {
  assert.match(serverSrc, /case 'new_video_alert':/);
  assert.match(serverSrc, /function createUnsubscribeToken\(/);
  assert.match(serverSrc, /async function notifyMembersNewVideo\(/);
  assert.match(serverSrc, /app\.get\('\/api\/notifications\/unsubscribe'/);
  const approveBlock = serverSrc.match(/app\.post\('\/api\/admin\/videos\/:id\/approve'[\s\S]*?res\.json\(/);
  assert.ok(approveBlock);
  assert.match(approveBlock[0], /notifyMembersNewVideo\(db,\s*video\)/);
});

test('Discreet Newsletter Popup: API subscription, cloud sync, neutral subject, and popup UI are wired', () => {
  const databaseSrc = fs.readFileSync(path.join(ROOT, 'database.js'), 'utf8');
  assert.match(databaseSrc, /newsletterSubscribers/);
  assert.match(serverSrc, /app\.post\('\/api\/newsletter\/subscribe'/);
  assert.match(serverSrc, /Nouvelle publication disponible/);
  assert.match(indexHtmlSrc, /id="newsletterPopupModal"/);
  assert.match(appJsSrc, /async function handleNewsletterSubscribe\(/);
});

test('Admin thumbnail edit persists via Bunny Stream binary upload with data URI fallback (never ephemeral /uploads/)', () => {
  assert.match(serverSrc, /async function uploadThumbnailToBunnyStream\(/);
  assert.match(serverSrc, /'Content-Type': 'application\/octet-stream'/);
  assert.match(serverSrc, /!copy\.thumbnail\.startsWith\('data:'\)/);
  const putAdminVideoBlock = serverSrc.match(/app\.put\('\/api\/admin\/videos\/:id'[\s\S]*?res\.json\(\{ message: 'Vidéo et miniature/);
  assert.ok(putAdminVideoBlock);
  assert.match(putAdminVideoBlock[0], /uploadThumbnailToBunnyStream\(video\.bunnyVideoId,\s*thumbnail\)/);
  assert.doesNotMatch(putAdminVideoBlock[0], /video\.thumbnail\s*=\s*`\/uploads\//);
});
