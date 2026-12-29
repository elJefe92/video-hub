require('dotenv').config();
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { loadDb, saveDb, syncDbFromCloud, syncDbToCloud } = require('./database');
const { supabase } = require('./supabase');
const { isBunnyConfigured, uploadToBunnyStream } = require('./bunnyStream');
const stripeSecret = process.env.STRIPE_SECRET_KEY;
const stripe = stripeSecret ? require('stripe')(stripeSecret) : null;

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = (process.env.JWT_SECRET || '').trim() || (() => {
  console.error('[SECURITY WARNING] JWT_SECRET manquant dans les variables d\'environnement — génération d\'un secret éphémère.');
  return crypto.randomBytes(32).toString('hex');
})();
const RAW_SITE_URL = process.env.SITE_URL || 'https://www.revedeq.fr';
const SITE_URL = RAW_SITE_URL.replace('://revedeq.fr', '://www.revedeq.fr');

// Security Hardening: Disable technology fingerprinting & trust Vercel reverse proxy
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Security helpers: URL validation & public video PII stripping
function isSafeHttpOrUploadUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('/')) {
    return !trimmed.startsWith('//') && !trimmed.includes('..');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch (e) {
    return false;
  }
}

function getCachedAvatarUrl(userId, avatarValue) {
  if (!avatarValue || typeof avatarValue !== 'string') return avatarValue;
  if (!avatarValue.startsWith('data:image/')) return avatarValue;
  if (!userId) return avatarValue;
  const hash = crypto.createHash('sha1').update(avatarValue).digest('hex').slice(0, 10);
  return `/api/avatars/${encodeURIComponent(userId)}?v=${hash}`;
}

function sanitizePublicVideo(video) {
  if (!video || typeof video !== 'object') return video;
  const { authorEmail, likedBy, ratings, viewedBy, ...safeVideo } = video;
  if (safeVideo.authorAvatar && typeof safeVideo.authorAvatar === 'string' && safeVideo.authorAvatar.startsWith('data:image/') && safeVideo.authorId) {
    safeVideo.authorAvatar = getCachedAvatarUrl(safeVideo.authorId, safeVideo.authorAvatar);
  }
  return safeVideo;
}

function validateSafeBase64Image(base64Data, maxBytes = 350 * 1024) {
  if (!base64Data || typeof base64Data !== 'string') return false;
  const matches = base64Data.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!matches || matches.length !== 3) return false;
  const buffer = Buffer.from(matches[2], 'base64');
  return buffer.length > 0 && buffer.length <= maxBytes;
}

// Security Hardening: HTTP Response Headers (OWASP)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net",
      "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob: https://*.b-cdn.net https://*.supabase.co https://video.bunnycdn.com",
      "connect-src 'self' https://*.supabase.co https://video.bunnycdn.com https://*.b-cdn.net https://cdn.jsdelivr.net",
      "frame-src 'self' https://iframe.mediadelivery.net",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'self'"
    ].join('; ')
  );
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  }
  next();
});

const ALLOWED_ORIGINS = new Set([
  'https://www.revedeq.fr',
  'https://revedeq.fr',
  SITE_URL.replace(/\/$/, '')
]);
if (process.env.VERCEL_URL) {
  ALLOWED_ORIGINS.add(`https://${process.env.VERCEL_URL.replace(/^https?:\/\//, '').replace(/\/$/, '')}`);
}

app.use('/api', cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (
      ALLOWED_ORIGINS.has(origin) ||
      /^https:\/\/(?:video-hub|revedeq)[a-z0-9-]*\.vercel\.app$/i.test(origin) ||
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
    ) {
      return callback(null, true);
    }
    return callback(new Error('Origine non autorisée par CORS'));
  },
  credentials: true
}));
app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: true, limit: '4mb' }));

// Automatically sync latest cloud state on every API request across all serverless lambdas
app.use((req, res, next) => {
  if (req.path && req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    syncDbFromCloud(req.method !== 'GET')
      .then(() => next())
      .catch(() => next());
  } else {
    next();
  }
});

// Auto-sync clean cloud state on boot
syncDbFromCloud(true).then((db) => {
  if (db) {
    saveDb(db);
    syncDbToCloud(db);
  }
}).catch(() => {});

const uploadsDir = process.env.VERCEL ? path.join('/tmp', 'uploads') : path.join(__dirname, 'public', 'uploads');
try {
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
} catch (e) {}

// Helper to upload files to Supabase Storage if configured
async function uploadToSupabaseStorage(bucket, localFilePath, filename, contentType) {
  if (!supabase) return null;
  try {
    const fileBuffer = fs.readFileSync(localFilePath);
    const { data, error } = await supabase.storage.from(bucket).upload(filename, fileBuffer, {
      contentType: contentType || 'application/octet-stream',
      upsert: true
    });
    if (error) {
      console.error(`Supabase storage upload error (${bucket}):`, error);
      return null;
    }
    const { data: publicData } = supabase.storage.from(bucket).getPublicUrl(filename);
    return publicData ? publicData.publicUrl : null;
  } catch (err) {
    console.error(`Error uploading to Supabase (${bucket}):`, err);
    return null;
  }
}

const ALLOWED_BASE64_IMAGE_MIMES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/avif', 'avif']
]);

async function uploadBase64ToSupabaseStorage(bucket, base64Data, filename) {
  if (!supabase || !base64Data || !base64Data.startsWith('data:')) return null;
  try {
    const matches = base64Data.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) return null;
    const contentType = matches[1].toLowerCase();
    const ext = ALLOWED_BASE64_IMAGE_MIMES.get(contentType);
    if (!ext) {
      console.warn(`[SECURITY] Blocked disallowed base64 MIME type: ${contentType}`);
      return null;
    }
    const buffer = Buffer.from(matches[2], 'base64');
    if (buffer.length > 5 * 1024 * 1024) {
      console.warn(`[SECURITY] Blocked oversized base64 image (${buffer.length} bytes)`);
      return null;
    }
    const safeName = String(filename || ('thumb-' + Date.now())).replace(/[^a-zA-Z0-9_-]/g, '');
    const cleanFilename = safeName + '.' + ext;

    const { data, error } = await supabase.storage.from(bucket).upload(cleanFilename, buffer, {
      contentType: contentType === 'image/jpg' ? 'image/jpeg' : contentType,
      upsert: true
    });
    if (error) {
      console.error(`Supabase base64 upload error (${bucket}):`, error);
      return null;
    }
    const { data: publicData } = supabase.storage.from(bucket).getPublicUrl(cleanFilename);
    return publicData ? publicData.publicUrl : null;
  } catch (err) {
    console.error(`Error uploading base64 to Supabase (${bucket}):`, err);
    return null;
  }
}

app.get('/api/debug-supabase', requireAdmin, async (req, res) => {
  const smtpInfo = {
    host: (process.env.SMTP_HOST || '').trim() || null,
    port: (process.env.SMTP_PORT || '465').trim(),
    user: (process.env.SMTP_USER || '').trim() || null,
    from: (process.env.SMTP_FROM || '').trim() || null,
    hasPass: Boolean((process.env.SMTP_PASS || '').replace(/\s+/g, '')),
    lastSmtpError
  };
  if (!supabase) {
    return res.json({ supabaseConfigured: false, envUrl: !!process.env.SUPABASE_URL, envKey: !!process.env.SUPABASE_SERVICE_ROLE_KEY, smtp: smtpInfo });
  }
  try {
    const { data: buckets, error: bErr } = await supabase.storage.listBuckets();
    const { data: dlData, error: dlErr } = await supabase.storage.from('private-state').download('videohub_db_state.json');
    res.json({
      supabaseConfigured: true,
      buckets: (buckets || []).map(b => ({ id: b.id, name: b.name, public: b.public })),
      bucketError: bErr ? bErr.message : null,
      downloadError: dlErr ? dlErr.message : null,
      hasStateFile: !!dlData
    });
  } catch (err) {
    res.json({ error: err.message });
  }
});

// Mail Transporter for Welcome & Notification Emails
let mailTransporter = null;
let lastSmtpError = null;

function getMailTransporter() {
  if (mailTransporter) return mailTransporter;

  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpPort = parseInt((process.env.SMTP_PORT || '465').trim(), 10) || 465;
  const rawSecure = (process.env.SMTP_SECURE || '').trim().toLowerCase();
  const smtpSecure = rawSecure !== '' ? (rawSecure === 'true') : (smtpPort === 465);
  const smtpUser = (process.env.SMTP_USER || process.env.EMAIL_USER || 'ia.project.pro2k26@gmail.com').trim();
  const smtpPass = (process.env.SMTP_PASS || process.env.EMAIL_PASS || process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');

  if (!smtpPass) {
    lastSmtpError = { code: 'MISSING_SMTP_PASS', message: 'SMTP_PASS manquant', at: new Date().toISOString() };
    console.warn('[Mailer Warning] SMTP_PASS / GMAIL_APP_PASSWORD manquant, envoi d\'e-mail désactivé.');
    return null;
  }

  if (smtpHost) {
    mailTransporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      auth: {
        user: smtpUser,
        pass: smtpPass
      },
      tls: {
        rejectUnauthorized: true
      }
    });
  } else {
    // Gmail fallback
    mailTransporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: smtpUser,
        pass: smtpPass
      }
    });
  }

  return mailTransporter;
}

async function sendRobustEmail({ to, subject, html, text, replyTo, category, fromName, unsubscribeUrl }) {
  if (!to) return false;
  const senderAddress = (process.env.SMTP_FROM || process.env.SMTP_USER || 'ia.project.pro2k26@gmail.com').trim();
  const transporter = getMailTransporter();
  if (!transporter) return false;
  const domainPart = senderAddress.includes('@') ? senderAddress.split('@')[1] : 'revedeq.fr';
  const cleanId = `rdq-${Date.now()}-${Math.random().toString(36).substring(2, 7)}@${domainPart}`;
  const listUnsubHeader = unsubscribeUrl
    ? `<${unsubscribeUrl}>, <mailto:${senderAddress}?subject=Desinscription>`
    : `<mailto:${senderAddress}?subject=Desinscription>`;

  const stripCrlf = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
  const safeFromName = stripCrlf(fromName || 'Rêve de Q Support').replace(/"/g, '');
  const safeTo = stripCrlf(to);
  const safeReplyTo = stripCrlf(replyTo || senderAddress);
  const safeSubject = stripCrlf(subject);

  const mailOptions = {
    from: `"${safeFromName}" <${senderAddress}>`,
    to: safeTo,
    replyTo: safeReplyTo,
    subject: safeSubject,
    html: html,
    text: text || html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    messageId: `<${cleanId}>`,
    date: new Date(),
    headers: {
      'List-Unsubscribe': listUnsubHeader,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      'X-Entity-Ref-ID': `RDQ-${Date.now()}`,
      'X-Auto-Response-Suppress': 'OOF, AutoReply',
      'Auto-Submitted': 'auto-generated',
      'Feedback-ID': `REVE_DE_Q:${category || 'TRANSACTIONAL'}:1:${domainPart.toUpperCase()}`
    }
  };

  try {
    await transporter.sendMail(mailOptions);
    lastSmtpError = null;
    console.log(`[Email Delivered] ${subject} successfully sent to ${to}`);
    return true;
  } catch (err) {
    mailTransporter = null;
    lastSmtpError = {
      code: err.code || null,
      responseCode: err.responseCode || null,
      message: String(err.message || '').slice(0, 200),
      host: (process.env.SMTP_HOST || '').trim() || 'gmail',
      port: (process.env.SMTP_PORT || '465').trim(),
      at: new Date().toISOString()
    };
    console.error(`[Email Delivery Error] Failed sending to ${to}:`, err.message);
    // Automatic fallback to backup transporter only if GMAIL_APP_PASSWORD is configured
    const backupPass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
    if (process.env.SMTP_HOST && backupPass) {
      console.log(`[Email Fallback] Retrying delivery via backup transporter...`);
      try {
        const fallbackTransporter = nodemailer.createTransport({
          service: 'gmail',
          auth: {
            user: process.env.SMTP_USER || process.env.EMAIL_USER || 'ia.project.pro2k26@gmail.com',
            pass: backupPass
          }
        });
        await fallbackTransporter.sendMail({
          ...mailOptions,
          from: `"Rêve de Q Support" <ia.project.pro2k26@gmail.com>`
        });
        console.log(`[Email Fallback Delivered] Sent to ${to} via backup transporter`);
        return true;
      } catch (fbErr) {
        console.error(`[Email Fallback Error]:`, fbErr.message);
      }
    }
    return false;
  }
}

// Helper: add a notification to a user
function addNotificationToUser(db, userId, { type, message, link }) {
  const user = db.users.find(u => u.id === userId);
  if (!user) return;
  if (!user.notifications) user.notifications = [];
  user.notifications.unshift({
    id: 'notif_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    type,
    message,
    link: link || null,
    read: false,
    createdAt: new Date().toISOString()
  });
  // Keep last 30 notifications
  if (user.notifications.length > 30) user.notifications = user.notifications.slice(0, 30);
}

async function sendWelcomeEmail(toEmail, username) {
  if (!toEmail) return false;
  const siteUrl = SITE_URL;
  const tpl = generateEmailTemplate('welcome', { username, toEmail });
  return await sendRobustEmail({
    to: toEmail,
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    category: 'WELCOME'
  });
}

async function sendVerificationEmail(toEmail, username, verificationCode) {
  if (!toEmail) return false;
  const tpl = generateEmailTemplate('verify_email', { username, toEmail, code: verificationCode });
  return await sendRobustEmail({
    to: toEmail,
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    category: 'SECURITY'
  });
}

// In-memory store for password reset codes: email -> { code, expiresAt, userId }
const passwordResetCodes = new Map();

// In-memory rate limiting maps
const loginAttempts = new Map();
const registerAttempts = new Map();
const verifyCodeAttempts = new Map();
const resendCodeAttempts = new Map();
const welcomeEmailAttempts = new Map();
const resetPwdAttempts = new Map();
const resetConfirmAttempts = new Map();
const contactAttempts = new Map();
const reportAttempts = new Map();
const messageSendAttempts = new Map();
const commentAttempts = new Map();
const admin2faAttempts = new Map();
const videoUploadAttempts = new Map();
const newsletterAttempts = new Map();
const categoryProposalAttempts = new Map();
const likeAttempts = new Map();

// Persistent lockout helper (survives Vercel serverless cold starts)
function checkPersistentLock(db, key) {
  if (!db || !db.rateLimits) return { allowed: true };
  const entry = db.rateLimits[key];
  if (!entry) return { allowed: true };
  const now = Date.now();
  if (entry.lockedUntil && now < entry.lockedUntil) {
    return { allowed: false, remaining: Math.ceil((entry.lockedUntil - now) / 60000), retryAfter: entry.lockedUntil };
  }
  if (entry.firstAttempt && now - entry.firstAttempt > RATE_LIMIT_WINDOW_MS) {
    delete db.rateLimits[key];
  }
  return { allowed: true };
}

function recordPersistentAttempt(db, key, maxAttempts = RATE_LIMIT_MAX, lockMs = RATE_LIMIT_LOCK_MS) {
  if (!db) return;
  if (!db.rateLimits) db.rateLimits = {};
  const now = Date.now();
  // Cleanup stale entries to keep state compact
  Object.keys(db.rateLimits).forEach(k => {
    const e = db.rateLimits[k];
    if (!e || (e.lockedUntil && now > e.lockedUntil + 60000) || (!e.lockedUntil && now - (e.firstAttempt || 0) > RATE_LIMIT_WINDOW_MS)) {
      delete db.rateLimits[k];
    }
  });
  const cur = db.rateLimits[key] || { count: 0, firstAttempt: now };
  if (now - (cur.firstAttempt || 0) > RATE_LIMIT_WINDOW_MS) {
    cur.count = 0;
    cur.firstAttempt = now;
  }
  cur.count += 1;
  if (cur.count >= maxAttempts) {
    cur.lockedUntil = now + lockMs;
  }
  db.rateLimits[key] = cur;
}

function clearPersistentAttempt(db, key) {
  if (db && db.rateLimits && db.rateLimits[key]) {
    delete db.rateLimits[key];
  }
}

// Rate limiting & Client IP resolution (prefer Vercel-certified headers over spoofable first X-Forwarded-For hop)
function getClientIp(req) {
  const vercelIp = req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip'];
  if (vercelIp) {
    return String(vercelIp).split(',')[0].trim();
  }
  if (req.ip) return String(req.ip).trim();
  const xff = req.headers['x-forwarded-for'];
  if (xff) {
    const parts = String(xff).split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return req.socket?.remoteAddress || 'unknown';
}

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const ADMIN_TRUSTED_IP_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 jours
const ADMIN_DEVICE_COOKIE = 'rdq_admin_device';

function normalizeIpForTrust(ip) {
  let clean = String(ip || '').trim().toLowerCase();
  if (!clean || clean === 'unknown') return '';
  if (clean.startsWith('::ffff:')) clean = clean.slice(7);
  // IPv6: utiliser le préfixe /64 (même box Wi-Fi pour Mac + iPhone + adresses IPv6 temporaires iOS)
  if (clean.includes(':')) {
    const [left, right] = clean.split('::');
    const leftParts = left ? left.split(':').filter(Boolean) : [];
    const rightParts = right ? right.split(':').filter(Boolean) : [];
    const missing = Math.max(0, 8 - (leftParts.length + rightParts.length));
    const full = clean.includes('::')
      ? [...leftParts, ...Array(missing).fill('0'), ...rightParts]
      : leftParts;
    return full.slice(0, 4).map(p => p.padStart(4, '0')).join(':') + '::/64';
  }
  return clean;
}

function hashTrustedAdminIp(ip) {
  const normalized = normalizeIpForTrust(ip);
  return crypto.createHmac('sha256', JWT_SECRET).update(`admin_trusted_ip:${normalized}`).digest('hex');
}

function getCookieValue(req, name) {
  const raw = req.headers && req.headers.cookie;
  if (!raw) return '';
  const parts = String(raw).split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

function hasValidAdminDeviceCookie(req, userId) {
  try {
    const token = getCookieValue(req, ADMIN_DEVICE_COOKIE);
    if (!token) return false;
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded && decoded.type === 'admin_trusted_device' && decoded.userId === userId;
  } catch (e) {
    return false;
  }
}

function setAdminDeviceCookie(res, userId) {
  const deviceToken = jwt.sign({ userId, type: 'admin_trusted_device' }, JWT_SECRET, { expiresIn: '90d' });
  const maxAgeSec = 90 * 24 * 60 * 60;
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const cookie = `${ADMIN_DEVICE_COOKIE}=${encodeURIComponent(deviceToken)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax${isProd ? '; Secure' : ''}`;
  res.setHeader('Set-Cookie', cookie);
}

function isTrustedAdminIp(db, ip) {
  const normalized = normalizeIpForTrust(ip);
  if (!normalized || !db || !Array.isArray(db.adminTrustedIps)) return false;
  const targetHash = hashTrustedAdminIp(ip);
  const now = Date.now();
  return db.adminTrustedIps.some(entry => entry && entry.ipHash === targetHash && Number(entry.expiresAt) > now);
}

function rememberTrustedAdminIp(db, ip) {
  const normalized = normalizeIpForTrust(ip);
  if (!normalized || !db) return;
  const now = Date.now();
  const targetHash = hashTrustedAdminIp(ip);
  const existing = Array.isArray(db.adminTrustedIps) ? db.adminTrustedIps : [];
  const pruned = existing.filter(entry => entry && entry.ipHash !== targetHash && Number(entry.expiresAt) > now);
  pruned.push({
    ipHash: targetHash,
    verifiedAt: now,
    expiresAt: now + ADMIN_TRUSTED_IP_TTL_MS
  });
  db.adminTrustedIps = pruned.slice(-15);
}
const RATE_LIMIT_LOCK_MS = 15 * 60 * 1000; // 15 minutes lock

function checkIpRateLimit(map, clientIp, maxAttempts = RATE_LIMIT_MAX, windowMs = RATE_LIMIT_WINDOW_MS, lockMs = RATE_LIMIT_LOCK_MS) {
  const now = Date.now();
  const entry = map.get(clientIp);
  if (entry) {
    if (entry.lockedUntil && now < entry.lockedUntil) {
      const remaining = Math.ceil((entry.lockedUntil - now) / 60000);
      return { allowed: false, remaining, retryAfter: entry.lockedUntil };
    }
    if (now - entry.firstAttempt > windowMs) {
      map.delete(clientIp);
    }
  }
  return { allowed: true };
}

function recordIpAttempt(map, clientIp, maxAttempts = RATE_LIMIT_MAX, lockMs = RATE_LIMIT_LOCK_MS) {
  const cur = map.get(clientIp) || { count: 0, firstAttempt: Date.now() };
  cur.count += 1;
  if (cur.count >= maxAttempts) {
    cur.lockedUntil = Date.now() + lockMs;
  }
  map.set(clientIp, cur);
}

async function sendPasswordResetEmail(toEmail, username, resetCode) {
  if (!toEmail) return false;
  const tpl = generateEmailTemplate('reset_pwd', { username, toEmail, code: resetCode });
  return await sendRobustEmail({
    to: toEmail,
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    category: 'SECURITY'
  });
}

// Unified Email Templates Generator for Rêve de Q
function generateEmailTemplate(type, data = {}) {
  const siteUrl = SITE_URL;
  const rawUsername = data.username || 'Cher Membre';
  const rawToEmail = data.toEmail || 'contact@exemple.fr';
  const username = escapeHtmlServer(rawUsername);
  const toEmail = escapeHtmlServer(rawToEmail);
  const isMessaging = type === 'new_message' || type === 'message';
  const emblemUrl = isMessaging ? `${siteUrl}/revedeq-emblem-messages.png` : `${siteUrl}/revedeq-emblem.png`;
  const subTitle = isMessaging ? 'Messagerie Privée Sécurisée' : 'Tes rêves, tes délires.';

  const baseHeader = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #0b1120; color: #f8fafc; border-radius: 16px; overflow: hidden; border: 1px solid rgba(249, 115, 22, 0.25); box-shadow: 0 20px 50px rgba(0,0,0,0.6);">
      <div style="background: radial-gradient(circle at 50% 30%, #1e1b4b 0%, #090d16 70%, #030712 100%); padding: 32px 24px 26px; text-align: center; border-bottom: 1px solid rgba(249, 115, 22, 0.2); position: relative;">
        <div style="display: inline-block; margin-bottom: 12px;">
          <img src="${emblemUrl}" alt="Rêve de Q" width="68" height="68" style="display: block; margin: 0 auto; filter: drop-shadow(0 0 18px rgba(249, 115, 22, 0.7));">
        </div>
        <div style="margin: 0; font-size: 26px; font-weight: 900; letter-spacing: -0.5px; line-height: 1.1;">
          <span style="color: #ffffff;">Rêve de </span><span style="color: #fbbf24; text-shadow: 0 0 18px rgba(249, 115, 22, 0.75);">Q</span>
        </div>
        <p style="margin: 8px 0 0; color: #94a3b8; font-size: 12px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase;">${subTitle}</p>
        <div style="height: 2px; width: 60px; background: linear-gradient(90deg, transparent, #f59e0b, transparent); margin: 16px auto 0;"></div>
      </div>
      <div style="padding: 32px 26px; line-height: 1.6; background-color: #0b1120;">
  `;

  const baseFooter = `
        <div style="margin-top: 30px; text-align: center;">
          <a href="${siteUrl}" style="background-color: #f97316; color: #ffffff; text-decoration: none; padding: 13px 26px; border-radius: 8px; font-weight: 700; font-size: 14px; display: inline-block;">
            Accéder à Rêve de Q
          </a>
        </div>
        <p style="color: #94a3b8; font-size: 12px; border-top: 1px solid #334155; padding-top: 18px; margin-top: 25px; margin-bottom: 0;">
          E-mail de notification officiel • Destinataire : <strong>${toEmail}</strong><br>
          Rêve de Q - Tous droits réservés.
        </p>
      </div>
    </div>
  `;

  switch(type) {
    case 'verify_email':
      const verifyCode = data.code || '123456';
      return {
        name: 'Vérification d\'inscription (Code 6 chiffres)',
        subject: 'Confirmation de votre adresse e-mail - Rêve de Q',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Bonjour ${username},</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            Merci de rejoindre <strong>Rêve de Q</strong>. Pour valider votre adresse e-mail et finaliser la création de votre compte, veuillez saisir le code de vérification ci-dessous :
          </p>
          <div style="background: #1e293b; border-radius: 8px; padding: 22px; text-align: center; margin: 24px 0; border: 1px dashed #f97316;">
            <span style="font-size: 34px; font-weight: 900; letter-spacing: 8px; color: #f97316; font-family: monospace;">${verifyCode}</span>
            <p style="color: #94a3b8; font-size: 12px; margin: 8px 0 0 0;">Ce code de sécurité expire dans 15 minutes.</p>
          </div>
          <p style="color: #cbd5e1; font-size: 14px;">
            Si vous n'êtes pas à l'origine de cette demande, vous pouvez ignorer cet e-mail en toute sécurité. Aucun compte ne sera créé.
          </p>
        ` + baseFooter,
        text: `Bonjour ${username},\n\nVotre code de confirmation Rêve de Q est : ${verifyCode}\nCe code expire dans 15 minutes.\n\nAccéder à Rêve de Q : ${siteUrl}`
      };

    case 'welcome':
      return {
        name: 'Bienvenue & Inscription',
        subject: 'Bienvenue sur Rêve de Q - Votre compte a été créé avec succès',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Bienvenue sur Rêve de Q, ${username} !</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            Votre compte a bien été créé avec succès. Vous pouvez dès à présent vous connecter et profiter de tous nos services :
          </p>
          <div style="background: #1e293b; border-radius: 8px; padding: 18px; margin: 20px 0; border: 1px solid #334155;">
            <ul style="color: #cbd5e1; font-size: 14px; margin: 0; padding-left: 18px; line-height: 1.9;">
              <li><strong>Partager vos vidéos</strong> en haute définition avec la communauté</li>
              <li><strong>Interagir :</strong> likes, commentaires et retours en direct</li>
              <li><strong>Accéder aux sélections exclusives</strong> et profils créateurs</li>
            </ul>
          </div>
        ` + baseFooter,
        text: `Bienvenue sur Rêve de Q, ${username} !\n\nVotre compte a bien été créé avec succès. Vous pouvez dès à présent vous connecter et partager vos vidéos avec la communauté.\n\nAccéder au site : ${siteUrl}\nDestinataire : ${toEmail}`
      };

    case 'reset_pwd':
      const code = data.code || '849201';
      return {
        name: 'Mot de passe oublié (Code 6 chiffres)',
        subject: 'Réinitialisation de votre mot de passe Rêve de Q',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Bonjour ${username},</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            Vous avez demandé la réinitialisation de votre mot de passe sur <strong>Rêve de Q</strong>.
          </p>
          <p style="color: #cbd5e1; font-size: 15px;">
            Voici votre code de sécurité temporaire (valable 15 minutes) :
          </p>
          <div style="background: #1e293b; border-radius: 8px; padding: 20px; text-align: center; margin: 24px 0; border: 1px dashed #f97316;">
            <span style="font-size: 32px; font-weight: 900; letter-spacing: 6px; color: #f97316; font-family: monospace;">${code}</span>
          </div>
          <p style="color: #cbd5e1; font-size: 14px;">
            Entrez ce code sur le site pour définir votre nouveau mot de passe.
          </p>
        ` + baseFooter,
        text: `Bonjour ${username},\n\nVotre code de réinitialisation temporaire Rêve de Q est : ${code}\n(Valable 15 minutes)\n\nEntrez ce code sur le site pour définir votre nouveau mot de passe : ${siteUrl}`
      };

    case 'video_approved':
      return {
        name: 'Vidéo validée & publiée',
        subject: 'Votre vidéo a été validée et publiée sur Rêve de Q',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Félicitations ${username} !</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            L'équipe de modération a examiné et validé votre vidéo intitulée :
          </p>
          <div style="background: #1e293b; border-radius: 8px; padding: 18px; margin: 20px 0; border: 1px solid #22c55e;">
            <strong style="color: #22c55e; font-size: 16px;">${escapeHtmlServer(data.videoTitle || 'Ma Nouvelle Vidéo HD')}</strong>
            <p style="color: #94a3b8; font-size: 13px; margin: 6px 0 0 0;">Catégorie : ${escapeHtmlServer(data.videoCategory || 'Général')} • Statut : En ligne</p>
          </div>
          <p style="color: #cbd5e1; font-size: 14px;">
            Votre vidéo est désormais visible par tous les utilisateurs de la plateforme et commence à accumuler des vues !
          </p>
        ` + baseFooter,
        text: `Félicitations ${username} !\n\nVotre vidéo "${data.videoTitle || 'Ma Nouvelle Vidéo HD'}" a été validée par la modération et est désormais publiée en ligne sur Rêve de Q : ${siteUrl}`
      };

    case 'new_video_alert': {
      const safeTitle = escapeHtmlServer(data.videoTitle || 'Nouvelle vidéo amateur');
      const safeRegion = escapeHtmlServer(data.videoRegion || 'France');
      const safeAuthor = escapeHtmlServer(data.authorName || 'Membre');
      const targetUrl = data.videoUrl || siteUrl;
      const unsubUrl = data.unsubscribeUrl || `${siteUrl}/profil`;
      return {
        name: 'Alerte nouvelle vidéo publiée',
        subject: `Nouvelle publication disponible (${data.videoRegion || 'France'})`,
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Va vite découvrir cette nouvelle vidéo !</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            Bonjour ${escapeHtmlServer(username)}, une nouvelle publication vient tout juste d'être mise en ligne sur <strong>Rêve de Q</strong> :
          </p>
          <div style="background: #1e293b; border-radius: 10px; padding: 18px; margin: 20px 0; border: 1px solid rgba(249, 115, 22, 0.45);">
            <strong style="color: #fbbf24; font-size: 16px; display: block; margin-bottom: 6px;">${safeTitle}</strong>
            <p style="color: #94a3b8; font-size: 13px; margin: 0;">Par ${safeAuthor} • Région : ${safeRegion}</p>
          </div>
          <div style="margin: 26px 0; text-align: center;">
            <a href="${targetUrl}" style="background-color: #f97316; color: #ffffff; text-decoration: none; padding: 14px 28px; border-radius: 8px; font-weight: 800; font-size: 15px; display: inline-block;">
              Découvrir la nouvelle vidéo
            </a>
          </div>
          <p style="color: #94a3b8; font-size: 11px; border-top: 1px solid #334155; padding-top: 16px; margin-top: 24px; margin-bottom: 0;">
            Vous recevez cet e-mail discret suite à votre inscription aux alertes (${escapeHtmlServer(toEmail)}).<br>
            <a href="${unsubUrl}" style="color: #94a3b8; text-decoration: underline;">Se désabonner en 1 clic</a>
          </p>
        </div>
      </div>`,
        text: `Va vite découvrir cette nouvelle vidéo !\n\n"${data.videoTitle || 'Nouvelle vidéo'}" par ${data.authorName || 'Membre'} (${data.videoRegion || 'France'})\n\nDécouvrir : ${targetUrl}\n\nSe désabonner : ${unsubUrl}`
      };
    }

    case 'video_rejected':
      return {
        name: 'Vidéo refusée (motif modération)',
        subject: 'Notification de modération - Votre vidéo sur Rêve de Q',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Bonjour ${username},</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            Après examen par notre équipe de modération, votre vidéo intitulée <strong>"${escapeHtmlServer(data.videoTitle || 'Vidéo soumise')}"</strong> n'a pas pu être validée pour publication.
          </p>
          <div style="background: #1e293b; border-radius: 8px; padding: 18px; margin: 20px 0; border: 1px solid #ef4444;">
            <strong style="color: #ef4444; font-size: 15px;">Motif de modération :</strong>
            <p style="color: #cbd5e1; font-size: 13px; margin: 6px 0 0 0;">${escapeHtmlServer(data.reason || 'Non-respect des critères de qualité ou doublon détecté dans la catégorie.')}</p>
          </div>
          <p style="color: #cbd5e1; font-size: 14px;">
            Vous pouvez à tout moment soumettre une nouvelle vidéo conforme aux conditions d'utilisation.
          </p>
        ` + baseFooter,
        text: `Bonjour ${username},\n\nVotre vidéo "${data.videoTitle || 'Vidéo soumise'}" n'a pas été validée. Motif : ${data.reason || 'Critères de qualité'}.\n\nVous pouvez déposer une nouvelle vidéo sur : ${siteUrl}`
      };

    case 'vip_activated':
      return {
        name: 'Abonnement VIP activé (9,99€)',
        subject: 'Confirmation d\'adhésion - Votre Pass VIP Rêve de Q est actif',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Bienvenue dans le Club VIP, ${username} !</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            Votre abonnement <strong>Membre VIP (9,99€ / mois)</strong> a bien été activé avec succès.
          </p>
          <div style="background: #1e293b; border-radius: 8px; padding: 18px; margin: 20px 0; border: 1px solid #f59e0b;">
            <strong style="color: #f59e0b; font-size: 15px;">Vos avantages VIP actifs :</strong>
            <ul style="color: #cbd5e1; font-size: 13px; margin: 8px 0 0 0; padding-left: 18px; line-height: 1.8;">
              <li>Accès immédiat et illimité à toutes les vidéos exclusives VIP</li>
              <li>Badge VIP doré affiché sur votre profil et vos vidéos</li>
              <li>Navigation fluide sans interruptions publicitaires</li>
              <li>Traitement prioritaire de vos dépôts de vidéos</li>
            </ul>
          </div>
        ` + baseFooter,
        text: `Bienvenue dans le Club VIP, ${username} !\n\nVotre abonnement VIP Rêve de Q (9,99€ / mois) est actif avec succès.\nProfitez dès maintenant de vos avantages exclusifs sur : ${siteUrl}`
      };

    case 'account_deleted':
      return {
        name: 'Suppression définitive de compte (RGPD)',
        subject: 'Confirmation de clôture définitive de votre compte - Rêve de Q',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Compte clôturé définitivement</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            Bonjour ${username},
          </p>
          <p style="color: #cbd5e1; font-size: 15px;">
            Votre compte <strong>Rêve de Q</strong> (${toEmail}) ainsi que vos identifiants de connexion, préférences et données personnelles de profil ont été <strong>définitivement supprimés</strong>, conformément au Règlement Général sur la Protection des Données (RGPD).
          </p>
          <div style="background: #1e293b; border-radius: 8px; padding: 18px; margin: 20px 0; border: 1px solid #f97316;">
            <strong style="color: #f97316; font-size: 14px;">Information légale concernant vos vidéos publiées :</strong>
            <p style="color: #cbd5e1; font-size: 13px; margin: 6px 0 0 0; line-height: 1.5;">
              Conformément à l'article 5 de nos Conditions Générales d'Utilisation (CGU), les vidéos déjà mises en ligne et publiées restent hébergées sur la plateforme sous forme anonymisée afin de garantir la continuité du service communautaire.
            </p>
            <p style="color: #cbd5e1; font-size: 13px; margin: 8px 0 0 0; line-height: 1.5;">
              <strong>Demande de retrait de vidéo :</strong> Si vous souhaitez obtenir le déréférencement ou la suppression d'une ou plusieurs de vos vidéos, il vous suffit d'adresser une demande expresse et motivée à notre équipe de modération par e-mail à <a href="mailto:ia.project.pro2k26@gmail.com" style="color:#f97316; text-decoration: underline;">ia.project.pro2k26@gmail.com</a> ou via la rubrique Réclamations du site.
            </p>
          </div>
          <p style="color: #cbd5e1; font-size: 14px;">
            Nous vous remercions pour le temps passé au sein de la communauté Rêve de Q.
          </p>
        ` + baseFooter,
        text: `Compte clôturé définitivement\n\nBonjour ${username},\n\nVotre compte Rêve de Q (${toEmail}) et vos données personnelles ont été supprimés.\n\nConformément à nos CGU, vos vidéos publiées restent hébergées. Pour demander le retrait d'une vidéo spécifique, formulez une demande à ia.project.pro2k26@gmail.com.\n\nRêve de Q Support : ${siteUrl}`
      };

    case 'custom_announcement':
      return {
        name: 'Annonce officielle / Message personnalisé',
        subject: data.subject || 'Communication officielle - Rêve de Q',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">${data.heading ? escapeHtmlServer(data.heading) : `Bonjour ${username},`}</h2>
          <div style="color: #cbd5e1; font-size: 15px; line-height: 1.7; margin: 18px 0; white-space: pre-wrap;">
${escapeHtmlServer((data.customMessage || 'Nous avons le plaisir de vous informer des dernières nouveautés disponibles sur la plateforme Rêve de Q.').trim())}
          </div>
          ${data.callToActionText ? `
            <div style="text-align: center; margin: 26px 0;">
              <a href="${escapeHtmlServer(isSafeHttpOrUploadUrl(data.callToActionUrl) ? data.callToActionUrl : siteUrl)}" style="background-color: #f97316; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-weight: 700; font-size: 14px; display: inline-block;">
                ${escapeHtmlServer(data.callToActionText)}
              </a>
            </div>
          ` : ''}
        ` + baseFooter,
        text: `${data.subject || 'Communication officielle - Rêve de Q'}\n\nBonjour ${username},\n\n${(data.customMessage || '').trim()}\n\nAccéder à Rêve de Q : ${siteUrl}`
      };

    case 'new_message':
      return {
        name: 'Nouveau message privé reçu',
        subject: 'Nouveau message privé reçu sur Rêve de Q',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Bonjour ${username},</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            Vous avez reçu un nouveau message privé sur <strong>Rêve de Q</strong> de la part de <strong>${escapeHtmlServer(data.senderName || 'Alex')}</strong>.
          </p>
          <div style="background: #1e293b; border-radius: 8px; padding: 18px; margin: 20px 0; border: 1px solid #334155; font-style: italic; color: #cbd5e1;">
            "${escapeHtmlServer(data.messagePreview || 'Salut ! J\'ai adoré ta dernière vidéo, bravo !')}"
          </div>
          <p style="color: #cbd5e1; font-size: 14px;">
            Connectez-vous à votre espace messagerie pour lui répondre.
          </p>
        ` + baseFooter,
        text: `Bonjour ${username},\n\nVous avez reçu un nouveau message privé de ${data.senderName || 'Alex'} sur Rêve de Q :\n"${data.messagePreview || 'Salut !'}"\n\nRépondez sur : ${siteUrl}`
      };

    case 'report_received':
      return {
        name: 'Signalement pris en compte (Takedown)',
        subject: 'Prise en charge de votre signalement Rêve de Q',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Bonjour ${username},</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            Nous vous confirmons la bonne réception de votre signalement concernant le contenu :
          </p>
          <div style="background: #1e293b; border-radius: 8px; padding: 18px; margin: 20px 0; border: 1px solid #334155;">
            <strong style="color: #f8fafc; font-size: 14px;">Référence : #${escapeHtmlServer(data.reportId || 'SIG-' + crypto.randomInt(10000, 100000))}</strong>
            <p style="color: #94a3b8; font-size: 13px; margin: 6px 0 0 0;">Motif : ${escapeHtmlServer(data.reportReason || 'Demande de vérification de contenu')}</p>
          </div>
          <p style="color: #cbd5e1; font-size: 14px;">
            Notre équipe de modération traite votre demande dans les plus brefs délais conformément à la législation.
          </p>
        ` + baseFooter,
        text: `Bonjour ${username},\n\nNous vous confirmons la prise en charge de votre signalement réf #${data.reportId || 'SIG-12345'}.\nNotre équipe de modération traite votre demande dans les plus brefs délais.\n\nRêve de Q Support : ${siteUrl}`
      };

    case 'contact_reply':
      return {
        name: 'Réponse officielle du Support Contact',
        subject: data.subject || 'Réponse de Rêve de Q Support',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Bonjour ${username},</h2>
          <p style="color: #cbd5e1; font-size: 15px; margin-bottom: 20px;">
            L'équipe d'administration de <strong>Rêve de Q</strong> fait suite à votre message :
          </p>
          <div style="background: #1e293b; border-radius: 10px; padding: 20px; border: 1px solid #334155; margin-bottom: 22px; color: #f8fafc; font-size: 15px; line-height: 1.7; white-space: pre-wrap;">
${escapeHtmlServer((data.replyText || '').trim())}
          </div>
          ${data.originalMessage ? `
            <div style="background: rgba(15, 23, 42, 0.75); border-radius: 8px; padding: 14px 16px; border-left: 3px solid #f97316; margin-bottom: 20px;">
              <span style="display: block; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #f97316; margin-bottom: 6px;">Rappel de votre message :</span>
              <p style="margin: 0; color: #94a3b8; font-size: 13px; font-style: italic; white-space: pre-wrap;">${escapeHtmlServer(data.originalMessage)}</p>
            </div>
          ` : ''}
          <p style="color: #cbd5e1; font-size: 14px; margin-top: 15px;">
            Pour toute question complémentaire, vous pouvez répondre directement à cet e-mail.
          </p>
        ` + baseFooter,
        text: `Bonjour ${username},\n\nRéponse du Support Rêve de Q :\n\n${(data.replyText || '').trim()}\n\n--- Rappel de votre message initial ---\n${data.originalMessage || ''}\n\nRêve de Q Support : ${siteUrl}`
      };

    case 'contact_confirmation':
      return {
        name: 'Accusé de réception - Formulaire Contact',
        subject: 'Confirmation de réception de votre message - Rêve de Q',
        html: baseHeader + `
          <h2 style="color: #ffffff; font-size: 20px; margin-top: 0;">Bonjour ${username},</h2>
          <p style="color: #cbd5e1; font-size: 15px;">
            Nous vous confirmons la bonne réception de votre message concernant : <strong>"${escapeHtmlServer(data.contactSubject || 'Demande de support')}"</strong>.
          </p>
          <div style="background: #1e293b; border-radius: 8px; padding: 16px 18px; border: 1px solid #334155; margin: 18px 0; color: #94a3b8; font-size: 13px; font-style: italic; white-space: pre-wrap;">
            "${escapeHtmlServer(data.originalMessage || '')}"
          </div>
          <p style="color: #cbd5e1; font-size: 14px;">
            Votre demande est enregistrée dans notre espace support. Notre équipe administrative vous répondra dans les plus brefs délais directement sur cette adresse e-mail.
          </p>
        ` + baseFooter,
        text: `Bonjour ${username},\n\nNous confirmons la bonne réception de votre message ("${data.contactSubject || 'Demande de contact'}").\nNotre équipe administrative vous répondra dans les plus brefs délais.\n\nRêve de Q Support : ${siteUrl}`
      };

    default:
      return {
        name: 'Notification générale',
        subject: 'Notification Rêve de Q',
        html: baseHeader + `<p>Notification Rêve de Q</p>` + baseFooter,
        text: `Notification Rêve de Q\n\nAccéder au site : ${siteUrl}`
      };
  }
}

// Multer config for file uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadsDir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname) || '.mp4';
    cb(null, 'media-' + uniqueSuffix + ext);
  }
});

// Whitelist of strictly permitted MIME types and extensions for uploads
const ALLOWED_MIME_TYPES = new Set([
  'video/mp4', 'video/webm', 'video/quicktime', 'video/x-msvideo', 'video/mpeg',
  'image/jpeg', 'image/png', 'image/webp', 'image/avif'
]);

const ALLOWED_EXTENSIONS = new Set([
  '.mp4', '.webm', '.mov', '.avi', '.mpg', '.mpeg',
  '.jpg', '.jpeg', '.png', '.webp', '.avif'
]);

const upload = multer({
  storage: storage,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB
  fileFilter: function (req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(mime)) {
      return cb(new Error('Format de fichier non autorise. Seuls les formats video (MP4, WEBM, MOV) et images (JPG, PNG, WEBP) sont acceptes.'));
    }
    cb(null, true);
  }
});

// Middleware for Auth
async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Non authentifie. Veuillez vous connecter.' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    // Reject non-session tokens (e.g. admin_2fa, registration_pending) to prevent 2FA bypass
    if (decoded.type && decoded.type !== 'session') {
      return res.status(401).json({ error: 'Jeton de session invalide.' });
    }
    let db = loadDb();
    let user = db.users.find(u => u.id === decoded.userId);
    if (!user) {
      await syncDbFromCloud(true);
      db = loadDb();
      user = db.users.find(u => u.id === decoded.userId);
    }
    if (!user) {
      return res.status(401).json({ error: 'Utilisateur introuvable.' });
    }
    // Auto grant admin role and VIP status strictly to the official admin account
    if (user.email && user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') {
      user.role = 'admin';
      user.isVip = true;
    }
    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Session expiree ou jeton invalide.' });
  }
}

// Optional Auth Helper (extracts user if valid Bearer token provided)
async function optionalAuthenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      if (decoded.type && decoded.type !== 'session') {
        return next();
      }
      let db = loadDb();
      let user = db.users.find(u => u.id === decoded.userId);
      if (!user) {
        await syncDbFromCloud(true);
        db = loadDb();
        user = db.users.find(u => u.id === decoded.userId);
      }
      if (user) {
        if (user.email && user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') {
          user.role = 'admin';
          user.isVip = true;
        }
        req.user = user;
      }
    } catch (e) {}
  }
  next();
}

// Middleware for Admin only
async function requireAdmin(req, res, next) {
  await authenticate(req, res, () => {
    if (req.user.role !== 'admin' && req.user.email.toLowerCase() !== 'ia.project.pro2k26@gmail.com') {
      return res.status(403).json({ error: 'Acces strictement reserve aux administrateurs.' });
    }
    next();
  });
}

function addLog(action, details) {
  const db = loadDb();
  if (!db.logs) db.logs = [];
  db.logs.unshift({
    id: 'log_' + Date.now(),
    action,
    details,
    date: new Date().toISOString()
  });
  if (db.logs.length > 50) db.logs.pop();
  saveDb(db);
}

// Compute and update creator badge level for a user (Bronze/Argent/Or/Platine)
function computeCreatorBadge(userId, db) {
  const user = db.users.find(u => u.id === userId);
  if (!user) return;

  const userVideos = (db.videos || []).filter(v =>
    (v.authorId && v.authorId === userId) || (v.authorEmail && v.authorEmail === user.email)
  );

  const videoCount = userVideos.length;
  const totalViews = userVideos.reduce((s, v) => s + (v.views || 0), 0);
  const totalLikes = userVideos.reduce((s, v) => s + (v.likes || 0), 0);

  let badge = null;
  let badgeLevel = 0;

  if (videoCount >= 25 || totalViews >= 10000 || totalLikes >= 500) {
    badge = 'Platine';
    badgeLevel = 4;
  } else if (videoCount >= 10 || totalViews >= 1000 || totalLikes >= 100) {
    badge = 'Or';
    badgeLevel = 3;
  } else if (videoCount >= 5 || totalViews >= 100 || totalLikes >= 20) {
    badge = 'Argent';
    badgeLevel = 2;
  } else if (videoCount >= 1) {
    badge = 'Bronze';
    badgeLevel = 1;
  }

  user.creatorBadge = badge;
  user.creatorBadgeLevel = badgeLevel;
}

// Reserved admin keywords protected for official administration only
const RESERVED_ADMIN_TERMS = [
  'admin', 'administrateur', 'administrator', 'moderateur', 'modérateur',
  'moderation', 'modération', 'staff', 'root', 'support', 'videohub', 'revedeq', 'rêvedeq', 'reve_de_q', 'officiel'
];

function isReservedAdminUsername(username, userEmail) {
  if (!username) return false;
  const lowerUser = username.toLowerCase().replace(/[^a-z0-9à-ÿ]/g, '');
  const isOfficialAdmin = (userEmail || '').trim().toLowerCase() === 'ia.project.pro2k26@gmail.com';
  if (isOfficialAdmin) return false;

  return RESERVED_ADMIN_TERMS.some(term => lowerUser.includes(term.toLowerCase()));
}

// ---------------- AUTH ROUTES (Direct, No Google) ----------------

// 1. Étape 1 : Demande de code de vérification pour inscription
app.post('/api/auth/send-verification-code', async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(registerAttempts, clientIp, 5, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de demandes d'inscription. Veuillez réessayer dans ${limitCheck.remaining} minute(s).`
    });
  }
  recordIpAttempt(registerAttempts, clientIp, 5, 15 * 60 * 1000);

  const { username, email, password, avatar } = req.body;
  if (!username || !email || !password) {
    return res.status(400).json({ error: 'Tous les champs sont requis.' });
  }

  const trimmedUsername = String(username).trim();
  const trimmedEmail = String(email).trim().toLowerCase();

  if (trimmedUsername.length < 2 || trimmedUsername.length > 30 || /[<>"'`]/.test(trimmedUsername)) {
    return res.status(400).json({ error: 'Le pseudo doit contenir entre 2 et 30 caractères sans caractères spéciaux HTML.' });
  }

  // Validation format email
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(trimmedEmail)) {
    return res.status(400).json({ error: 'Adresse e-mail invalide.' });
  }

  if (String(password).length < 8) {
    return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
  }

  // Vérification pseudo admin réservé
  if (isReservedAdminUsername(trimmedUsername, trimmedEmail)) {
    return res.status(400).json({ 
      error: `Le pseudo "${trimmedUsername}" et les termes associés à l'administration sont strictement réservés au compte administrateur officiel.` 
    });
  }

  await syncDbFromCloud();
  const db = loadDb();

  // Vérification pseudo unique
  const existingUsername = db.users.find(u => u.username && u.username.trim().toLowerCase() === trimmedUsername.toLowerCase());
  if (existingUsername) {
    return res.status(400).json({ error: `Le nom d'utilisateur "${trimmedUsername}" est déjà utilisé. Veuillez en choisir un autre.` });
  }

  // Vérification email unique
  const existingEmail = db.users.find(u => u.email && u.email.trim().toLowerCase() === trimmedEmail);
  if (existingEmail) {
    return res.status(400).json({ error: `L'adresse e-mail "${trimmedEmail}" est déjà associée à un compte.` });
  }

  // Génération cryptographiquement sûre du code à 6 chiffres
  const verificationCode = crypto.randomInt(100000, 1000000).toString();
  const codeHash = bcrypt.hashSync(verificationCode, 8);
  const salt = bcrypt.genSaltSync(10);
  const passwordHash = bcrypt.hashSync(password, salt);

  // Envoi immédiat du code par e-mail
  const emailSent = await sendVerificationEmail(trimmedEmail, trimmedUsername, verificationCode);
  if (!emailSent) {
    return res.status(400).json({ 
      error: "Impossible d'envoyer le code de vérification sur cette adresse e-mail. Veuillez vérifier l'adresse saisie." 
    });
  }

  addLog('Code Vérification Envoyé', `Code d'inscription envoyé à ${trimmedEmail}`);

  const safeAvatar = isSafeHttpOrUploadUrl(avatar)
    ? avatar.trim()
    : `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(trimmedUsername)}`;

  // Jeton sécurisé temporaire (15 minutes) contenant les données prêtes à être validées
  const pendingToken = jwt.sign(
    {
      username: trimmedUsername,
      email: trimmedEmail,
      passwordHash,
      avatar: safeAvatar,
      codeHash,
      type: 'registration_pending'
    },
    JWT_SECRET,
    { expiresIn: '15m' }
  );

  res.json({
    success: true,
    message: `Un code de confirmation à 6 chiffres a été envoyé à ${trimmedEmail}.`,
    pendingToken,
    email: trimmedEmail
  });
});

// 2. Étape 2 : Validation du code et création effective du compte
app.post('/api/auth/verify-and-register', async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(verifyCodeAttempts, clientIp, 8, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de tentatives de vérification. Veuillez réessayer dans ${limitCheck.remaining} minute(s).`
    });
  }

  const { pendingToken, code } = req.body;
  if (!pendingToken || !code) {
    return res.status(400).json({ error: 'Code de vérification requis.' });
  }

  let decoded;
  try {
    decoded = jwt.verify(pendingToken, JWT_SECRET);
    if (decoded.type !== 'registration_pending') {
      return res.status(400).json({ error: 'Jeton de vérification invalide.' });
    }
  } catch (err) {
    return res.status(400).json({ error: 'Votre code de vérification a expiré (délai de 15 minutes). Veuillez recommencer.' });
  }

  await syncDbFromCloud();
  const db = loadDb();
  const otpLockKey = `otp_${clientIp}`;
  const otpPLock = checkPersistentLock(db, otpLockKey);
  if (!otpPLock.allowed) {
    return res.status(429).json({
      error: `Trop de tentatives de vérification. Veuillez réessayer dans ${otpPLock.remaining} minute(s).`
    });
  }

  // Vérification de la correspondance du code 6 chiffres
  const cleanCode = code.toString().trim();
  const isMatch = bcrypt.compareSync(cleanCode, decoded.codeHash);
  if (!isMatch) {
    recordIpAttempt(verifyCodeAttempts, clientIp, 8, 15 * 60 * 1000);
    recordPersistentAttempt(db, otpLockKey, 8, 15 * 60 * 1000);
    saveDb(db);
    await syncDbToCloud(db);
    return res.status(400).json({ error: 'Code de vérification incorrect. Veuillez vérifier votre boîte e-mail.' });
  }
  verifyCodeAttempts.delete(clientIp);
  clearPersistentAttempt(db, otpLockKey);

  // Re-vérification de sécurité de l'unicité
  const existingEmail = db.users.find(u => u.email && u.email.trim().toLowerCase() === decoded.email.toLowerCase());
  if (existingEmail) {
    return res.status(400).json({ error: `L'adresse e-mail "${decoded.email}" est déjà associée à un compte.` });
  }
  const existingUsername = db.users.find(u => u.username && u.username.trim().toLowerCase() === decoded.username.toLowerCase());
  if (existingUsername) {
    return res.status(400).json({ error: `Le nom d'utilisateur "${decoded.username}" est déjà utilisé.` });
  }

  const isAdminEmail = decoded.email === 'ia.project.pro2k26@gmail.com';

  const newUser = {
    id: 'user_' + Date.now(),
    username: decoded.username,
    email: decoded.email,
    passwordHash: decoded.passwordHash,
    role: isAdminEmail ? "admin" : "user",
    isVip: isAdminEmail,
    vipExpiry: isAdminEmail ? "2030-01-01" : null,
    avatar: decoded.avatar,
    bio: 'Membre créateur sur la plateforme !',
    emailVerified: true,
    createdAt: new Date().toISOString()
  };

  db.users.push(newUser);
  if (!db.logs) db.logs = [];
  db.logs.unshift({
    id: 'log_' + Date.now(),
    action: 'Inscription Validée',
    details: `Nouveau compte certifié: ${newUser.username} (${newUser.email})`,
    date: new Date().toISOString()
  });
  if (db.logs.length > 50) db.logs.pop();
  saveDb(db);
  await syncDbToCloud(db);

  // Envoi de l'e-mail de bienvenue
  try {
    await sendWelcomeEmail(newUser.email, newUser.username);
  } catch (err) {
    console.error('Welcome email error:', err.message);
  }

  const token = jwt.sign({ userId: newUser.id, type: 'session' }, JWT_SECRET, { expiresIn: '30d' });
  const { passwordHash: _, ...userSafe } = newUser;

  res.status(201).json({
    message: 'Compte validé et créé avec succès !',
    token,
    user: userSafe
  });
});

// 3. Renvoyer un nouveau code de confirmation
app.post('/api/auth/resend-verification-code', async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(resendCodeAttempts, clientIp, 3, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de renvois de code. Veuillez réessayer dans ${limitCheck.remaining} minute(s).`
    });
  }
  recordIpAttempt(resendCodeAttempts, clientIp, 3, 15 * 60 * 1000);

  const { pendingToken } = req.body;
  if (!pendingToken) {
    return res.status(400).json({ error: 'Jeton de vérification manquant.' });
  }

  let decoded;
  try {
    decoded = jwt.verify(pendingToken, JWT_SECRET);
    if (decoded.type !== 'registration_pending') {
      return res.status(400).json({ error: 'Jeton de vérification invalide.' });
    }
  } catch (err) {
    return res.status(400).json({ error: 'Session de vérification expirée. Veuillez recommencer.' });
  }

  const newCode = crypto.randomInt(100000, 1000000).toString();
  const newCodeHash = bcrypt.hashSync(newCode, 8);

  const sent = await sendVerificationEmail(decoded.email, decoded.username, newCode);
  if (!sent) {
    return res.status(400).json({ error: "Impossible d'envoyer le nouvel e-mail. Veuillez réessayer plus tard." });
  }

  const { exp, iat, ...cleanPayload } = decoded;
  const refreshedToken = jwt.sign(
    {
      ...cleanPayload,
      codeHash: newCodeHash
    },
    JWT_SECRET,
    { expiresIn: '15m' }
  );

  res.json({
    success: true,
    message: `Nouveau code envoyé à ${decoded.email}.`,
    pendingToken: refreshedToken
  });
});

// Ancien endpoint d'inscription direct désactivé (faille de contournement de vérification e-mail)
app.post('/api/auth/register', (req, res) => {
  return res.status(410).json({
    error: 'L\'inscription directe est désactivée pour votre sécurité. Veuillez utiliser la vérification par e-mail.'
  });
});

// Endpoint to send/resend welcome email to logged-in user
app.post('/api/auth/send-welcome-email', authenticate, async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(welcomeEmailAttempts, clientIp, 3, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de demandes d'e-mail de bienvenue. Veuillez réessayer dans ${limitCheck.remaining} minute(s).`
    });
  }
  recordIpAttempt(welcomeEmailAttempts, clientIp, 3, 15 * 60 * 1000);

  try {
    const user = req.user;
    const ok = await sendWelcomeEmail(user.email, user.username);
    addLog('E-mail Bienvenue', `E-mail de bienvenue envoyé à ${user.email}`);
    res.json({
      success: true,
      message: `E-mail de bienvenue envoyé à ${user.email} ! Vérifiez votre boîte de réception.`
    });
  } catch (err) {
    res.status(500).json({ error: "Erreur lors de l'envoi de l'e-mail." });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { emailOrUsername, password } = req.body;
  if (!emailOrUsername || !password) {
    return res.status(400).json({ error: 'Veuillez renseigner votre identifiant et mot de passe.' });
  }

  // Rate limiting by IP
  const clientIp = getClientIp(req);
  const now = Date.now();
  const attempts = loginAttempts.get(clientIp);
  
  if (attempts) {
    if (attempts.lockedUntil && now < attempts.lockedUntil) {
      const remaining = Math.ceil((attempts.lockedUntil - now) / 60000);
      return res.status(429).json({ 
        error: `Trop de tentatives de connexion. Réessayez dans ${remaining} minute(s).`,
        retryAfter: attempts.lockedUntil
      });
    }
    if (now - attempts.firstAttempt > RATE_LIMIT_WINDOW_MS) {
      loginAttempts.delete(clientIp);
    }
  }

  await syncDbFromCloud(true);
  const db = loadDb();
  const persistentLockKey = `login_${clientIp}`;
  const pLock = checkPersistentLock(db, persistentLockKey);
  if (!pLock.allowed) {
    return res.status(429).json({
      error: `Trop de tentatives de connexion. Réessayez dans ${pLock.remaining} minute(s).`,
      retryAfter: pLock.retryAfter
    });
  }

  const query = emailOrUsername.trim().toLowerCase();
  const user = db.users.find(u => u.email.toLowerCase() === query || u.username.toLowerCase() === query);

  if (!user) {
    // Track failed attempts (in-memory + persistent cloud)
    const cur = loginAttempts.get(clientIp) || { count: 0, firstAttempt: Date.now() };
    cur.count += 1;
    if (cur.count >= RATE_LIMIT_MAX) {
      cur.lockedUntil = Date.now() + RATE_LIMIT_LOCK_MS;
    }
    loginAttempts.set(clientIp, cur);
    recordPersistentAttempt(db, persistentLockKey);
    saveDb(db);
    await syncDbToCloud(db);
    return res.status(400).json({ error: 'Identifiant ou mot de passe incorrect.' });
  }

  let isMatch = bcrypt.compareSync(password, user.passwordHash);
  if (!isMatch) {
    // Track failed attempts (in-memory + persistent cloud)
    const cur = loginAttempts.get(clientIp) || { count: 0, firstAttempt: Date.now() };
    cur.count += 1;
    if (cur.count >= RATE_LIMIT_MAX) {
      cur.lockedUntil = Date.now() + RATE_LIMIT_LOCK_MS;
    }
    loginAttempts.set(clientIp, cur);
    recordPersistentAttempt(db, persistentLockKey);
    saveDb(db);
    await syncDbToCloud(db);
    return res.status(400).json({ error: 'Identifiant ou mot de passe incorrect.' });
  }

  loginAttempts.delete(clientIp);
  clearPersistentAttempt(db, persistentLockKey);

  const isAdminAccount = Boolean(
    (user.email && user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') ||
    user.role === 'admin' ||
    (user.username && user.username.toLowerCase() === 'administrateur')
  );

  if (isAdminAccount) {
    user.role = 'admin';
    user.isVip = true;
    saveDb(db);
    await syncDbToCloud(db);

    // Double authentification (2FA) par code e-mail pour l'administrateur uniquement sur une nouvelle IP / appareil (mémorisés 90 jours)
    if (isTrustedAdminIp(db, clientIp) || hasValidAdminDeviceCookie(req, user.id)) {
      rememberTrustedAdminIp(db, clientIp);
      setAdminDeviceCookie(res, user.id);
      saveDb(db);
      await syncDbToCloud(db);
      addLog('Connexion Admin (IP/Appareil de confiance)', `Administrateur ${user.username} connecté sans 2FA (IP/appareil mémorisé)`);
    } else if (getMailTransporter() && user.email) {
      const code2fa = crypto.randomInt(100000, 1000000).toString();
      const codeHash = bcrypt.hashSync(code2fa, 8);
      const emailSent = await sendRobustEmail({
        to: user.email,
        subject: 'Code de sécurité Administrateur (2FA) - Rêve de Q',
        html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#0b1120;color:#f8fafc;border-radius:14px;border:1px solid #334155;">
          <h2 style="color:#f97316;margin-top:0;">Vérification Administrateur (2FA)</h2>
          <p>Une tentative de connexion au compte administrateur de <strong>Rêve de Q</strong> vient d'être initiée.</p>
          <p>Voici votre code de sécurité à usage unique (valable 10 minutes) :</p>
          <div style="font-size:32px;font-weight:800;letter-spacing:8px;text-align:center;padding:16px;background:#1e293b;border-radius:10px;color:#fbbf24;margin:18px 0;">${code2fa}</div>
          <p style="font-size:13px;color:#94a3b8;">Si vous n'êtes pas à l'origine de cette connexion, ignorez cet e-mail et modifiez immédiatement votre mot de passe.</p>
        </div>`,
        category: 'SECURITY'
      });

      if (emailSent) {
        const twoFactorToken = jwt.sign(
          { userId: user.id, codeHash, type: 'admin_2fa' },
          JWT_SECRET,
          { expiresIn: '10m' }
        );
        addLog('2FA Admin Envoyé', `Code 2FA envoyé par e-mail à ${user.email}`);
        return res.json({
          requires2FA: true,
          twoFactorToken,
          email: user.email,
          message: 'Un code de sécurité administrateur (2FA) à 6 chiffres a été envoyé sur votre e-mail.'
        });
      }
    }
  }

  const token = jwt.sign({ userId: user.id, type: 'session' }, JWT_SECRET, { expiresIn: '30d' });
  const { passwordHash: _, ...userSafe } = user;

  res.json({
    message: 'Connexion réussie !',
    token,
    user: userSafe
  });
});

// Verify Admin 2FA 6-digit code
app.post('/api/auth/verify-admin-2fa', async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(admin2faAttempts, clientIp, 5, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de tentatives 2FA. Veuillez réessayer dans ${limitCheck.remaining} minute(s).`
    });
  }

  const { twoFactorToken, code } = req.body;
  if (!twoFactorToken || !code) {
    return res.status(400).json({ error: 'Code de sécurité 2FA requis.' });
  }

  let decoded;
  try {
    decoded = jwt.verify(twoFactorToken, JWT_SECRET);
    if (decoded.type !== 'admin_2fa') {
      return res.status(400).json({ error: 'Jeton 2FA invalide.' });
    }
  } catch (err) {
    return res.status(400).json({ error: 'Le code 2FA a expiré (10 minutes). Veuillez vous reconnecter.' });
  }

  await syncDbFromCloud();
  const db = loadDb();
  const lock2faKey = `admin2fa_${clientIp}`;
  const pLock2fa = checkPersistentLock(db, lock2faKey);
  if (!pLock2fa.allowed) {
    return res.status(429).json({
      error: `Trop de tentatives 2FA. Veuillez réessayer dans ${pLock2fa.remaining} minute(s).`
    });
  }

  const cleanCode = code.toString().trim();
  if (!bcrypt.compareSync(cleanCode, decoded.codeHash)) {
    recordIpAttempt(admin2faAttempts, clientIp, 5, 15 * 60 * 1000);
    recordPersistentAttempt(db, lock2faKey, 5, 15 * 60 * 1000);
    saveDb(db);
    await syncDbToCloud(db);
    return res.status(400).json({ error: 'Code de sécurité 2FA incorrect.' });
  }
  admin2faAttempts.delete(clientIp);
  clearPersistentAttempt(db, lock2faKey);

  const user = db.users.find(u => u.id === decoded.userId);
  if (!user) {
    return res.status(404).json({ error: 'Compte administrateur introuvable.' });
  }

  rememberTrustedAdminIp(db, clientIp);
  setAdminDeviceCookie(res, user.id);
  saveDb(db);
  await syncDbToCloud(db);

  const token = jwt.sign({ userId: user.id, type: 'session' }, JWT_SECRET, { expiresIn: '30d' });
  const { passwordHash: _, ...userSafe } = user;
  addLog('Connexion Admin 2FA', `Administrateur ${user.username} connecté avec 2FA (IP & appareil mémorisés 90 jours)`);

  res.json({
    message: 'Vérification 2FA réussie ! Votre IP et cet appareil sont mémorisés pour 90 jours.',
    token,
    user: userSafe
  });
});

// DELETE account (RGPD - authenticated user)
app.delete('/api/user/account', authenticate, async (req, res) => {
  const user = req.user;
  
  // Admin cannot delete their own account
  const isAdminUser = (user.role === 'admin') || 
                      (user.email && user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') ||
                      (user.username && user.username.toLowerCase() === 'administrateur');

  if (isAdminUser) {
    return res.status(403).json({ error: 'Le compte administrateur est protégé et ne peut pas être supprimé.' });
  }

  await syncDbFromCloud(true);
  const db = loadDb();
  
  const targetId = user.id;
  const targetEmail = (user.email || '').trim().toLowerCase();

  // Remove user by both ID and Email
  db.users = (db.users || []).filter(u => {
    if (u.id === targetId) return false;
    if (targetEmail && u.email && u.email.trim().toLowerCase() === targetEmail) return false;
    return true;
  });
  
  // Retain user videos on the platform as per CGU article 5 (an explicit formal request is required for video removal)
  // Anonymize user reference on videos to protect privacy while preserving published content
  let retainedVideoCount = 0;
  (db.videos || []).forEach(v => {
    const isAuthor = v.authorId === targetId || (targetEmail && v.authorEmail && v.authorEmail.toLowerCase() === targetEmail);
    if (isAuthor) {
      v.authorId = null;
      v.authorEmail = null;
      retainedVideoCount += 1;
    }
  });
  
  // Purge private messages belonging to deleted user so a future user with the same username cannot read them
  const targetUsernameLower = (user.username || '').trim().toLowerCase();
  if (Array.isArray(db.messages)) {
    db.messages = db.messages.filter(m => {
      if (m.senderId === targetId || m.recipientId === targetId) return false;
      if (!m.senderId && m.senderName && m.senderName.trim().toLowerCase() === targetUsernameLower) return false;
      if (!m.recipientId && m.recipientName && m.recipientName.trim().toLowerCase() === targetUsernameLower) return false;
      return true;
    });
  }

  saveDb(db);
  await syncDbToCloud(db);
  
  addLog('Suppression Compte', `Compte supprime: ${user.username} (${user.email}). ${retainedVideoCount} video(s) conservees conformement aux CGU (demande formelle requise pour suppression).`);

  // Send farewell email
  try {
    const farewellTpl = generateEmailTemplate('account_deleted', {
      username: user.username,
      toEmail: user.email
    });
    await sendRobustEmail({
      to: user.email,
      subject: farewellTpl.subject,
      html: farewellTpl.html,
      text: farewellTpl.text,
      category: 'ACCOUNT'
    });
  } catch (e) {}

  res.json({ 
    success: true, 
    message: 'Votre compte a bien ete supprime. Conformement a nos CGU, vos videos publiees restent en ligne. Pour demander la suppression d\'une video specifique, vous devez formuler une demande a notre service juridique.' 
  });
});

// Forgot Password - Request 6-digit Reset Code by Email
app.post('/api/auth/forgot-password', async (req, res) => {
  const { email } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ error: 'Veuillez saisir votre adresse e-mail.' });
  }

  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(resetPwdAttempts, clientIp, 3, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de demandes de réinitialisation. Veuillez réessayer dans ${limitCheck.remaining} minute(s).`
    });
  }
  recordIpAttempt(resetPwdAttempts, clientIp, 3, 15 * 60 * 1000);

  const cleanEmail = email.trim().toLowerCase();
  await syncDbFromCloud();
  const db = loadDb();
  const user = db.users.find(u => u.email && u.email.toLowerCase() === cleanEmail);

  if (user) {
    // Generate cryptographically secure 6-digit code valid for 15 minutes
    const code = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = Date.now() + 15 * 60 * 1000;

    user.resetCode = bcrypt.hashSync(code, 8);
    user.resetExpiresAt = expiresAt;
    user.resetAttempts = 0;
    saveDb(db);
    await syncDbToCloud(db);

    // Send reset code email
    await sendPasswordResetEmail(user.email, user.username, code);
    addLog('Demande Mot de Passe Oublié', `Code de réinitialisation généré pour ${user.email}`);
  }

  // Uniform response preventing user enumeration
  res.json({
    success: true,
    message: `Si cette adresse e-mail correspond à un compte inscrit, un code de sécurité à 6 chiffres a été envoyé. Pensez à vérifier votre dossier Spam ou Courrier indésirable.`
  });
});

// Profil public / membre avec statistiques et vidéos publiées
app.get('/api/users/:id/profile', optionalAuthenticate, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const targetIdOrUsername = (req.params.id || '').trim().toLowerCase();

  const user = db.users.find(u => 
    (u.id && u.id.toLowerCase() === targetIdOrUsername) || 
    (u.username && u.username.toLowerCase() === targetIdOrUsername)
  );

  if (!user) {
    return res.status(404).json({ error: 'Membre introuvable.' });
  }

  const isOwnerOrAdmin = Boolean(
    req.user && (
      req.user.id === user.id ||
      req.user.role === 'admin' ||
      (req.user.email && req.user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com')
    )
  );

  // Récupération des vidéos de l'utilisateur (masquer les vidéos en attente/rejetées aux visiteurs publics)
  const userVideos = (db.videos || []).filter(v => {
    const matchesAuthor =
      (v.authorId && v.authorId === user.id) ||
      (v.authorName && v.authorName.toLowerCase() === user.username.toLowerCase()) ||
      (v.authorEmail && user.email && v.authorEmail.toLowerCase() === user.email.toLowerCase());
    if (!matchesAuthor) return false;
    if (!isOwnerOrAdmin && (v.status === 'pending' || v.status === 'rejected')) return false;
    return true;
  });

  const totalViews = userVideos.reduce((sum, v) => sum + (v.views || 0), 0);
  const totalLikes = userVideos.reduce((sum, v) => sum + (v.likes || 0), 0);
  const ratedVideos = userVideos.filter(v => typeof v.rating === 'number' && v.rating > 0);
  const avgRating = ratedVideos.length > 0
    ? Number((ratedVideos.reduce((sum, v) => sum + v.rating, 0) / ratedVideos.length).toFixed(1))
    : 5.0;

  // Recompute badge on profile fetch to keep it fresh
  computeCreatorBadge(user.id, db);

  res.json({
    id: user.id,
    username: user.username,
    ...(isOwnerOrAdmin ? { email: user.email, vipExpiry: user.vipExpiry } : {}),
    avatar: user.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(user.username)}`,
    bio: user.bio || 'Membre createur sur la plateforme Rêve de Q.',
    role: user.role || 'user',
    isVip: Boolean(user.isVip),
    createdAt: user.createdAt || new Date().toISOString(),
    videosCount: userVideos.length,
    totalViews,
    totalLikes,
    avgRating,
    creatorBadge: user.creatorBadge || null,
    creatorBadgeLevel: user.creatorBadgeLevel || 0,
    videos: userVideos.map(v => ({
      id: v.id,
      title: v.title,
      thumbnail: v.thumbnail,
      views: v.views || 0,
      likes: v.likes || 0,
      publishedAt: v.publishedAt || v.createdAt,
      createdAt: v.publishedAt || v.createdAt
    }))
  });
});

// Toggle favorite video
app.post('/api/user/favorites/:videoId', authenticate, async (req, res) => {
  const videoId = req.params.videoId;
  const user = req.user;
  const db = loadDb();

  const userRecord = db.users.find(u => u.id === user.id);
  if (!userRecord) return res.status(404).json({ error: 'Utilisateur introuvable.' });

  if (!userRecord.favorites) userRecord.favorites = [];

  const idx = userRecord.favorites.indexOf(videoId);
  let added = false;
  if (idx === -1) {
    userRecord.favorites.push(videoId);
    added = true;
  } else {
    userRecord.favorites.splice(idx, 1);
    added = false;
  }

  saveDb(db);
  await syncDbToCloud(db);

  res.json({ success: true, added, favorites: userRecord.favorites });
});

// Get favorites list
app.get('/api/user/favorites', authenticate, async (req, res) => {
  const user = req.user;
  const db = loadDb();
  const userRecord = db.users.find(u => u.id === user.id);
  const favoriteIds = userRecord?.favorites || [];
  const isAdminRequester = Boolean(user.role === 'admin' || (user.email && user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com'));
  const favoriteVideos = (db.videos || [])
    .filter(v => favoriteIds.includes(v.id) && (v.status === 'approved' || isAdminRequester || v.authorId === user.id))
    .map(v => sanitizePublicVideo(resolveVideoThumbnail(v)));
  res.json({ favorites: favoriteIds, videos: favoriteVideos });
});

// ---------------- WATCH HISTORY ("REGARDÉES RÉCEMMENT") ----------------
app.get('/api/user/history', authenticate, async (req, res) => {
  const db = loadDb();
  const userRecord = db.users.find(u => u.id === req.user.id);
  const historyIds = Array.isArray(userRecord?.watchHistory) ? userRecord.watchHistory : [];
  const videoMap = new Map((db.videos || []).map(v => [v.id, v]));
  const historyVideos = historyIds
    .map(id => videoMap.get(id))
    .filter(v => v && v.status !== 'pending' && v.status !== 'rejected')
    .map(v => sanitizePublicVideo(resolveVideoThumbnail(v)));
  res.json({ history: historyIds, videos: historyVideos });
});

app.post('/api/user/history/:videoId', authenticate, async (req, res) => {
  const videoId = (req.params.videoId || '').trim();
  if (!videoId) return res.status(400).json({ error: 'Identifiant vidéo manquant.' });
  const db = loadDb();
  const userRecord = db.users.find(u => u.id === req.user.id);
  if (!userRecord) return res.status(404).json({ error: 'Utilisateur introuvable.' });

  if (!Array.isArray(userRecord.watchHistory)) userRecord.watchHistory = [];
  userRecord.watchHistory = [videoId, ...userRecord.watchHistory.filter(id => id !== videoId)].slice(0, 24);
  saveDb(db);
  await syncDbToCloud(db);
  res.json({ success: true, history: userRecord.watchHistory });
});

app.delete('/api/user/history', authenticate, async (req, res) => {
  const db = loadDb();
  const userRecord = db.users.find(u => u.id === req.user.id);
  if (userRecord) {
    userRecord.watchHistory = [];
    saveDb(db);
    await syncDbToCloud(db);
  }
  res.json({ success: true, history: [] });
});

// ---------------- PRIVATE PLAYLISTS / FOLDERS ----------------
app.get('/api/user/playlists', authenticate, async (req, res) => {
  const db = loadDb();
  const userRecord = db.users.find(u => u.id === req.user.id);
  const playlists = Array.isArray(userRecord?.playlists) ? userRecord.playlists : [];
  const videoMap = new Map((db.videos || []).map(v => [v.id, v]));
  const enriched = playlists.map(pl => ({
    ...pl,
    videos: (pl.videoIds || [])
      .map(id => videoMap.get(id))
      .filter(v => v && v.status !== 'pending' && v.status !== 'rejected')
      .map(v => sanitizePublicVideo(resolveVideoThumbnail(v)))
  }));
  res.json({ playlists: enriched });
});

app.post('/api/user/playlists', authenticate, async (req, res) => {
  const name = (req.body.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Nom de playlist requis.' });
  const db = loadDb();
  const userRecord = db.users.find(u => u.id === req.user.id);
  if (!userRecord) return res.status(404).json({ error: 'Utilisateur introuvable.' });

  if (!Array.isArray(userRecord.playlists)) userRecord.playlists = [];
  if (userRecord.playlists.length >= 20) {
    return res.status(400).json({ error: 'Limite de 20 playlists privées atteinte.' });
  }
  const newPl = {
    id: 'pl_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    name,
    videoIds: [],
    createdAt: new Date().toISOString()
  };
  userRecord.playlists.unshift(newPl);
  saveDb(db);
  await syncDbToCloud(db);
  res.status(201).json({ success: true, playlist: newPl, playlists: userRecord.playlists });
});

app.post('/api/user/playlists/:playlistId/videos/:videoId', authenticate, async (req, res) => {
  const { playlistId, videoId } = req.params;
  const db = loadDb();
  const userRecord = db.users.find(u => u.id === req.user.id);
  if (!userRecord || !Array.isArray(userRecord.playlists)) {
    return res.status(404).json({ error: 'Playlist introuvable.' });
  }
  const pl = userRecord.playlists.find(p => p.id === playlistId);
  if (!pl) return res.status(404).json({ error: 'Playlist introuvable.' });
  if (!Array.isArray(pl.videoIds)) pl.videoIds = [];

  const idx = pl.videoIds.indexOf(videoId);
  let added = false;
  if (idx === -1) {
    pl.videoIds.unshift(videoId);
    added = true;
  } else {
    pl.videoIds.splice(idx, 1);
    added = false;
  }
  saveDb(db);
  await syncDbToCloud(db);
  res.json({ success: true, added, playlist: pl });
});

app.delete('/api/user/playlists/:playlistId', authenticate, async (req, res) => {
  const { playlistId } = req.params;
  const db = loadDb();
  const userRecord = db.users.find(u => u.id === req.user.id);
  if (userRecord && Array.isArray(userRecord.playlists)) {
    userRecord.playlists = userRecord.playlists.filter(p => p.id !== playlistId);
    saveDb(db);
    await syncDbToCloud(db);
  }
  res.json({ success: true });
});

// GET notifications
app.get('/api/user/notifications', authenticate, (req, res) => {
  const db = loadDb();
  const user = db.users.find(u => u.id === req.user.id);
  const notifications = (user?.notifications || []).slice(0, 20);
  const unreadCount = notifications.filter(n => !n.read).length;
  res.json({ notifications, unreadCount });
});

// Mark notification(s) as read
app.put('/api/user/notifications/read-all', authenticate, async (req, res) => {
  const db = loadDb();
  const user = db.users.find(u => u.id === req.user.id);
  if (user && user.notifications) {
    user.notifications.forEach(n => { n.read = true; });
    saveDb(db);
    await syncDbToCloud(db);
  }
  res.json({ success: true });
});

app.put('/api/user/notifications/:notifId/read', authenticate, async (req, res) => {
  const db = loadDb();
  const user = db.users.find(u => u.id === req.user.id);
  if (user && user.notifications) {
    const notif = user.notifications.find(n => n.id === req.params.notifId);
    if (notif) notif.read = true;
    saveDb(db);
    await syncDbToCloud(db);
  }
  res.json({ success: true });
});

// Reset Password - Verify 6-digit code and set new password
app.post('/api/auth/reset-password', async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(resetConfirmAttempts, clientIp, 5, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de tentatives de réinitialisation. Veuillez réessayer dans ${limitCheck.remaining} minute(s).`
    });
  }

  const { email, code, newPassword } = req.body;
  if (!email || !code || !newPassword) {
    return res.status(400).json({ error: 'Veuillez renseigner tous les champs obligatoires.' });
  }

  if (String(newPassword).length < 8) {
    return res.status(400).json({ error: 'Le nouveau mot de passe doit comporter au moins 8 caractères.' });
  }

  const cleanEmail = email.trim().toLowerCase();
  const cleanCode = code.toString().trim();

  await syncDbFromCloud(true);
  const db = loadDb();
  const user = db.users.find(u => u.email && u.email.toLowerCase() === cleanEmail);

  if (!user || !user.resetCode || !user.resetExpiresAt) {
    recordIpAttempt(resetConfirmAttempts, clientIp, 5, 15 * 60 * 1000);
    return res.status(400).json({ error: 'Code invalide ou aucune demande de réinitialisation active.' });
  }

  if (Date.now() > user.resetExpiresAt) {
    user.resetCode = null;
    user.resetExpiresAt = null;
    user.resetAttempts = 0;
    saveDb(db);
    await syncDbToCloud(db);
    return res.status(400).json({ error: 'Ce code a expiré. Veuillez refaire une demande.' });
  }

  const isCodeValid = user.resetCode.startsWith('$2')
    ? bcrypt.compareSync(cleanCode, user.resetCode)
    : user.resetCode === cleanCode;

  if (!isCodeValid) {
    recordIpAttempt(resetConfirmAttempts, clientIp, 5, 15 * 60 * 1000);
    user.resetAttempts = (user.resetAttempts || 0) + 1;
    if (user.resetAttempts >= 5) {
      user.resetCode = null;
      user.resetExpiresAt = null;
      user.resetAttempts = 0;
      saveDb(db);
      await syncDbToCloud(db);
      return res.status(429).json({ error: 'Trop de codes erronés. Ce code a été invalidé, veuillez en demander un nouveau.' });
    }
    saveDb(db);
    await syncDbToCloud(db);
    return res.status(400).json({ error: 'Code de sécurité incorrect. Vérifiez vos e-mails.' });
  }

  resetConfirmAttempts.delete(clientIp);

  // Hash new password and save
  const salt = bcrypt.genSaltSync(10);
  user.passwordHash = bcrypt.hashSync(newPassword, salt);
  user.resetCode = null;
  user.resetExpiresAt = null;
  user.resetAttempts = 0;
  saveDb(db);
  await syncDbToCloud(db);

  addLog('Mot de Passe Réinitialisé', `Nouveau mot de passe défini pour ${user.email}`);

  const isAdminAccount = Boolean(
    user.role === 'admin' ||
    (user.email && user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com')
  );
  if (isAdminAccount) {
    return res.json({
      success: true,
      requiresLogin: true,
      message: 'Mot de passe administrateur modifié avec succès. Veuillez vous connecter avec votre nouveau mot de passe et votre code 2FA.'
    });
  }

  const token = jwt.sign({ userId: user.id, type: 'session' }, JWT_SECRET, { expiresIn: '30d' });
  const { passwordHash: _, ...userSafe } = user;

  res.json({
    success: true,
    message: 'Votre mot de passe a été modifié avec succès ! Connexion automatique...',
    token,
    user: userSafe
  });
});

app.get('/api/auth/me', authenticate, (req, res) => {
  const { passwordHash: _, ...userSafe } = req.user;
  res.json({ user: userSafe });
});

// Update Profile (Nickname, Bio, Avatar)
app.put('/api/user/profile', authenticate, upload.single('avatarFile'), async (req, res) => {
  await syncDbFromCloud(true);
  const { username, bio, avatarUrl, avatarBase64 } = req.body;
  const db = loadDb();
  const user = db.users.find(u => u.id === req.user.id);

  if (!user) {
    return res.status(404).json({ error: 'Utilisateur introuvable.' });
  }

  const oldUsernameLower = (user.username || '').trim().toLowerCase();
  if (username && username.trim()) {
    const trimmedUser = String(username).trim();
    if (trimmedUser.length < 2 || trimmedUser.length > 30 || /[<>"'`]/.test(trimmedUser)) {
      return res.status(400).json({ error: 'Le pseudo doit contenir entre 2 et 30 caractères sans caractères spéciaux HTML.' });
    }
    if (isReservedAdminUsername(trimmedUser, user.email)) {
      return res.status(400).json({ 
        error: `Le pseudo "${trimmedUser}" et les termes associés à l'administration sont strictement réservés au compte administrateur officiel.` 
      });
    }
    const existing = db.users.find(u => u.id !== user.id && u.username && u.username.trim().toLowerCase() === trimmedUser.toLowerCase());
    if (existing) {
      return res.status(400).json({ error: `Ce nom d'utilisateur/pseudo "${trimmedUser}" est déjà utilisé.` });
    }
    user.username = trimmedUser;
    if (oldUsernameLower && oldUsernameLower !== trimmedUser.toLowerCase() && Array.isArray(db.messages)) {
      db.messages.forEach(m => {
        if (m.senderId === user.id || (!m.senderId && m.senderName && m.senderName.trim().toLowerCase() === oldUsernameLower)) {
          m.senderId = user.id;
          m.senderName = trimmedUser;
        }
        if (m.recipientId === user.id || (!m.recipientId && m.recipientName && m.recipientName.trim().toLowerCase() === oldUsernameLower)) {
          m.recipientId = user.id;
          m.recipientName = trimmedUser;
        }
      });
    }
  }

  if (typeof bio === 'string') {
    user.bio = bio.trim().slice(0, 600);
  }

  if (avatarBase64 && avatarBase64.startsWith('data:')) {
    if (!validateSafeBase64Image(avatarBase64, 350 * 1024)) {
      return res.status(400).json({ error: 'Image d\'avatar invalide ou trop volumineuse (JPG, PNG, WebP, 350 Ko max).' });
    }
    const uploadedAvatar = await uploadBase64ToSupabaseStorage('thumbnails', avatarBase64, 'avatar_' + user.id + '_' + Date.now());
    user.avatar = uploadedAvatar || avatarBase64;
  } else if (req.file) {
    const supabaseAvatar = await uploadToSupabaseStorage('thumbnails', req.file.path, req.file.filename, req.file.mimetype);
    if (supabaseAvatar) {
      user.avatar = supabaseAvatar;
    } else {
      try {
        const mime = (req.file.mimetype || '').toLowerCase();
        const allowedAvatarMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
        const fileBuf = fs.readFileSync(req.file.path);
        if (!allowedAvatarMimes.has(mime) || fileBuf.length > 350 * 1024) {
          return res.status(400).json({ error: 'Image d\'avatar invalide ou trop volumineuse (JPG, PNG, WebP, 350 Ko max).' });
        }
        user.avatar = `data:${mime};base64,${fileBuf.toString('base64')}`;
      } catch (e) {
        user.avatar = `/uploads/${req.file.filename}`;
      }
    }
  } else if (avatarUrl && avatarUrl.trim()) {
    if (!isSafeHttpOrUploadUrl(avatarUrl)) {
      return res.status(400).json({ error: 'URL d\'avatar invalide.' });
    }
    user.avatar = avatarUrl.trim();
  }

  // Synchronize author name and avatar on user's videos (avoid duplicating base64 strings across every video)
  const isBase64Avatar = typeof user.avatar === 'string' && user.avatar.startsWith('data:');
  db.videos.forEach(v => {
    if (v.authorId === user.id) {
      v.authorName = user.username;
      v.authorAvatar = isBase64Avatar ? null : user.avatar;
    }
  });

  saveDb(db);
  await syncDbToCloud(db);
  addLog('Profil Modifié', `Utilisateur "${user.username}" a mis à jour son profil (avatar & bio)`);

  const { passwordHash: _, ...userSafe } = user;
  const token = jwt.sign({ userId: user.id, type: 'session' }, JWT_SECRET, { expiresIn: '30d' });

  res.json({
    message: 'Votre profil a été mis à jour avec succès !',
    token,
    user: userSafe
  });
});

// ---------------- CATEGORIES ROUTES ----------------
// Public: only approved categories
app.get('/api/avatars/:userId', async (req, res) => {
  const userId = String(req.params.userId || '').trim();
  if (!userId) return res.status(404).end();
  const db = loadDb();
  const user = (db.users || []).find(u => u.id === userId);
  let avatarData = user && typeof user.avatar === 'string' ? user.avatar : '';
  if (!avatarData.startsWith('data:image/')) {
    const vid = (db.videos || []).find(v => v.authorId === userId && typeof v.authorAvatar === 'string' && v.authorAvatar.startsWith('data:image/'));
    if (vid) avatarData = vid.authorAvatar;
  }
  const match = avatarData.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return res.status(404).end();
  const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  res.removeHeader('Pragma');
  res.removeHeader('Expires');
  res.setHeader('Content-Type', mimeType);
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400');
  return res.send(buffer);
});

app.get('/api/categories', (req, res) => {
  const db = loadDb();
  const approved = (db.categories || []).filter(c => c.status !== 'pending');
  if (!req.headers.authorization) {
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=600, stale-while-revalidate=3600');
    res.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
  }
  res.json({ categories: approved });
});

// Admin: all categories including pending user suggestions
app.get('/api/admin/categories', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const all = db.categories || [];
  const pending = all.filter(c => c.status === 'pending');
  const approved = all.filter(c => c.status !== 'pending');
  res.json({ categories: all, pending, approved });
});

// Users propose, Admin approves (proposals from users/guests require admin approval)
app.post('/api/categories', optionalAuthenticate, async (req, res) => {
  const isAdmin = req.user && (req.user.role === 'admin' || (req.user.email && req.user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com'));
  if (!isAdmin) {
    const clientIp = getClientIp(req);
    const limitCheck = checkIpRateLimit(categoryProposalAttempts, clientIp, 5, 15 * 60 * 1000, 30 * 60 * 1000);
    if (!limitCheck.allowed) {
      return res.status(429).json({ error: `Trop de propositions de catégories. Réessayez dans ${limitCheck.remaining} minute(s).` });
    }
    recordIpAttempt(categoryProposalAttempts, clientIp, 5, 30 * 60 * 1000);
  }

  const { name, icon, description, authorName, isDirectAdmin } = req.body;
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'Le nom de la catégorie est obligatoire.' });
  }

  const cleanName = String(name).trim().slice(0, 50);
  const cleanDescription = String(description || '').trim().slice(0, 200);
  const id = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '_');
  if (!id) {
    return res.status(400).json({ error: 'Nom de catégorie invalide.' });
  }

  await syncDbFromCloud();
  const db = loadDb();

  if ((db.categories || []).some(c => c.id === id || (c.name || '').toLowerCase() === cleanName.toLowerCase())) {
    return res.status(400).json({ error: 'Cette catégorie existe déjà ou est déjà en attente de validation.' });
  }

  const shouldApproveDirectly = Boolean(isAdmin && isDirectAdmin);
  const creatorName = req.user ? req.user.username : (authorName ? String(authorName).trim().slice(0, 40) : 'Visiteur');

  const newCat = {
    id,
    name: cleanName,
    icon: String(icon || '').trim().slice(0, 16),
    description: cleanDescription,
    createdBy: creatorName,
    createdById: req.user ? req.user.id : null,
    status: shouldApproveDirectly ? 'approved' : 'pending',
    createdAt: new Date().toISOString()
  };

  db.categories.push(newCat);
  saveDb(db);
  await syncDbToCloud(db);

  if (shouldApproveDirectly) {
    addLog('Ajout Catégorie', `Catégorie "${newCat.name}" créée directement par Admin (${req.user.username})`);
    res.status(201).json({
      success: true,
      message: `La catégorie "${newCat.name}" a été ajoutée et publiée avec succès !`,
      category: newCat,
      status: 'approved'
    });
  } else {
    addLog('Proposition Catégorie', `Catégorie "${newCat.name}" proposée par ${creatorName} (en attente de validation admin)`);
    res.status(201).json({
      success: true,
      message: `Votre proposition de catégorie "${newCat.name}" a été soumise avec succès. Elle sera vérifiée et validée par l'administrateur dans son espace admin avant d'être publiée.`,
      category: newCat,
      status: 'pending'
    });
  }
});

// Admin: approve user-proposed category
app.post('/api/admin/categories/:id/approve', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const cat = (db.categories || []).find(c => c.id === req.params.id);
  if (!cat) return res.status(404).json({ error: 'Catégorie introuvable.' });

  cat.status = 'approved';
  cat.approvedAt = new Date().toISOString();
  cat.approvedBy = req.user.username;

  if (cat.createdById) {
    addNotificationToUser(db, cat.createdById, {
      type: 'category_approved',
      message: `Votre suggestion de catégorie "${cat.name}" a été validée par l'administrateur !`,
      link: `/?cat=${encodeURIComponent(cat.id)}`
    });
  }

  saveDb(db);
  await syncDbToCloud(db);
  addLog('Validation Catégorie', `Catégorie "${cat.name}" (proposée par ${cat.createdBy || 'un membre'}) validée par Admin`);

  res.json({ success: true, message: `Catégorie "${cat.name}" validée et publiée avec succès.`, category: cat });
});

// Admin: reject user-proposed category
app.post('/api/admin/categories/:id/reject', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const cat = (db.categories || []).find(c => c.id === req.params.id);
  if (!cat) return res.status(404).json({ error: 'Catégorie introuvable.' });
  if (cat.isSystem) return res.status(400).json({ error: 'Impossible de refuser une catégorie système.' });

  db.categories = (db.categories || []).filter(c => c.id !== req.params.id);
  saveDb(db);
  await syncDbToCloud(db);
  addLog('Refus Catégorie', `Proposition de catégorie "${cat.name}" refusée par Admin`);

  res.json({ success: true, message: `Proposition de catégorie "${cat.name}" refusée.` });
});

// Admin can edit categories and their thumbnails
app.put('/api/categories/:id', requireAdmin, upload.single('thumbnailFile'), async (req, res) => {
  const { name, description } = req.body;
  await syncDbFromCloud();
  const db = loadDb();
  const cat = (db.categories || []).find(c => c.id === req.params.id);
  if (!cat) return res.status(404).json({ error: 'Catégorie non trouvée.' });

  if (name && name.trim()) cat.name = name.trim();
  if (description !== undefined) cat.description = description.trim();

  saveDb(db);
  await syncDbToCloud(db);

  addLog('Modification Catégorie', `Catégorie "${cat.name}" modifiée par Admin`);

  res.json({
    message: 'Catégorie mise à jour avec succès.',
    category: cat
  });
});

// Admin can delete categories (except system ones)
app.delete('/api/categories/:id', requireAdmin, async (req, res) => {
  const catId = req.params.id;
  if (catId === 'all') {
    return res.status(400).json({ error: 'Impossible de supprimer la catégorie système principale.' });
  }

  await syncDbFromCloud();
  const db = loadDb();
  const index = (db.categories || []).findIndex(c => c.id === catId);
  if (index === -1) {
    return res.status(404).json({ error: 'Catégorie non trouvée.' });
  }

  const deleted = db.categories.splice(index, 1)[0];
  saveDb(db);
  await syncDbToCloud(db);

  addLog('Suppression Catégorie', `Catégorie "${deleted.name}" supprimée par Admin`);

  res.json({
    message: `Catégorie "${deleted.name}" supprimée avec succès.`,
    categories: db.categories
  });
});

// Helper to resolve working thumbnail for Bunny Stream videos
function resolveVideoThumbnail(v) {
  if (!v) return v;
  const copy = { ...v };
  if ((!copy.thumbnail || copy.thumbnail.startsWith('/uploads/')) && copy.bunnyVideoId) {
    const customCdn = (process.env.BUNNY_STREAM_CDN_HOSTNAME || '').trim();
    const libId = (process.env.BUNNY_STREAM_LIBRARY_ID || '').trim();
    const hlsHost = customCdn || (libId ? `vz-${libId}.b-cdn.net` : '');
    if (hlsHost) {
      copy.thumbnail = `https://${hlsHost}/${copy.bunnyVideoId}/thumbnail.jpg`;
    }
  }
  if (copy.thumbnail && copy.updatedAt && !copy.thumbnail.startsWith('data:') && !copy.thumbnail.includes('?v=') && !copy.thumbnail.includes('&v=')) {
    const sep = copy.thumbnail.includes('?') ? '&' : '?';
    copy.thumbnail = `${copy.thumbnail}${sep}v=${new Date(copy.updatedAt).getTime()}`;
  }
  return copy;
}

async function uploadThumbnailToBunnyStream(bunnyVideoId, base64DataUrl) {
  const libraryId = (process.env.BUNNY_STREAM_LIBRARY_ID || '').trim();
  const apiKey = (process.env.BUNNY_STREAM_API_KEY || '').trim();
  const customCdn = (process.env.BUNNY_STREAM_CDN_HOSTNAME || '').trim();
  const hlsHost = customCdn || (libraryId ? `vz-${libraryId}.b-cdn.net` : '');
  if (!bunnyVideoId || !libraryId || !apiKey || !hlsHost) return null;

  const matches = String(base64DataUrl || '').match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!matches || matches.length !== 3) return null;

  const buffer = Buffer.from(matches[2], 'base64');
  if (!buffer.length || buffer.length > 2 * 1024 * 1024) return null;

  try {
    const postRes = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos/${encodeURIComponent(bunnyVideoId)}/thumbnail`, {
      method: 'POST',
      headers: {
        'AccessKey': apiKey,
        'Content-Type': 'application/octet-stream',
        'accept': 'application/json'
      },
      body: buffer
    });

    if (!postRes.ok) {
      const errText = await postRes.text().catch(() => '');
      console.error('[Bunny Set Thumbnail Error]:', postRes.status, errText);
      return null;
    }

    let thumbFileName = 'thumbnail.jpg';
    try {
      const metaRes = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos/${encodeURIComponent(bunnyVideoId)}`, {
        headers: { 'AccessKey': apiKey, 'accept': 'application/json' }
      });
      if (metaRes.ok) {
        const meta = await metaRes.json();
        if (meta && meta.thumbnailFileName) {
          thumbFileName = meta.thumbnailFileName;
        }
      }
    } catch (e) {}

    const candidateUrl = `https://${hlsHost}/${bunnyVideoId}/${thumbFileName}?v=${Date.now()}`;
    try {
      const verifyRes = await fetch(candidateUrl, {
        method: 'HEAD',
        headers: { 'Referer': 'https://www.revedeq.fr/' }
      });
      if (!verifyRes.ok) {
        console.warn('[Bunny Set Thumbnail Verify Warning]:', verifyRes.status, candidateUrl);
        return null;
      }
    } catch (e) {}

    return candidateUrl;
  } catch (err) {
    console.error('[Bunny Set Thumbnail Exception]:', err);
    return null;
  }
}

// ---------------- VIDEOS & EXPLORER ROUTES ----------------
app.get('/api/videos', optionalAuthenticate, async (req, res) => {
  await syncDbFromCloud(true);
  const { category, categories, region, search, userId } = req.query;
  const db = loadDb();
  const userById = {};
  (db.users || []).forEach(u => { if (u.id) userById[u.id] = u; });
  let list = (db.videos || []).map(v => {
    const resolved = resolveVideoThumbnail(v);
    const author = resolved.authorId ? userById[resolved.authorId] : null;
    return {
      ...resolved,
      authorAvatar: author?.avatar || resolved.authorAvatar || null
    };
  });

  if (userId) {
    const isAdminUser = Boolean(req.user && (req.user.role === 'admin' || (req.user.email || '').toLowerCase() === 'ia.project.pro2k26@gmail.com'));
    const isOwner = Boolean(req.user && req.user.id === userId);
    list = list.filter(v => v.authorId === userId && (isAdminUser || isOwner || v.status === 'approved'));
  } else {
    list = list.filter(v => v.status === 'approved');
  }

  // Multi-categories filter (e.g. ?categories=tech,gaming or single ?category=tech)
  let targetCats = [];
  if (categories) {
    targetCats = categories.split(',').map(c => c.trim().toLowerCase()).filter(Boolean);
  } else if (category && category !== 'all') {
    targetCats = [category.trim().toLowerCase()];
  }

  if (targetCats.length > 0 && !targetCats.includes('all')) {
    list = list.filter(v => {
      const vCats = (v.categories && Array.isArray(v.categories) ? v.categories : [v.category]).map(c => (c || '').toLowerCase());
      return targetCats.some(tc => vCats.includes(tc));
    });
  }

  // Region filter
  if (region && region !== 'all') {
    list = list.filter(v => v.region && v.region.toLowerCase() === region.toLowerCase());
  }

  // Optimized full-text relevance search via ?q= (also supports legacy ?search=)
  const qParam = (req.query.q || req.query.search || '').trim();
  if (qParam) {
    const normalize = str => (str || '').toString().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const qNorm = normalize(qParam);

    const getQueryVariants = term => {
      const vars = [term];
      if (term.includes('prono')) vars.push(term.replace(/prono/g, 'porno'));
      if (term.includes('porno')) vars.push(term.replace(/porno/g, 'prono'));
      if (term.includes('baise')) vars.push(term.replace(/baise/g, 'bz'));
      if (/\bbz\b/.test(term)) vars.push(term.replace(/\bbz\b/g, 'baise'));
      if (term.includes('sexe')) vars.push(term.replace(/sexe/g, 'sex'));
      return Array.from(new Set(vars));
    };

    const queryVariants = getQueryVariants(qNorm);

    const scoreItem = (text, isTitle = false) => {
      const t = normalize(text);
      if (!t || !qNorm) return 0;
      let highest = 0;

      for (const variant of queryVariants) {
        let score = 0;
        if (t === variant) {
          score = isTitle ? 100 : 80;
        } else if (t.startsWith(variant)) {
          score = (isTitle ? 85 : 65) - Math.min(15, t.length - variant.length);
        } else {
          const words = t.split(/[\s\-_\/]+/);
          for (let i = 0; i < words.length; i++) {
            if (words[i].startsWith(variant)) {
              score = Math.max(score, (isTitle ? 70 : 50) - Math.min(10, words[i].length - variant.length) - (i * 2));
            }
          }
          if (score === 0 && variant.length >= 4 && t.includes(variant)) {
            score = isTitle ? 30 : 15;
          }
        }
        if (score > highest) highest = score;
      }
      return highest;
    };

    const scored = [];
    for (const v of list) {
      let maxScore = 0;
      const titleScore = scoreItem(v.title, true);
      if (titleScore > maxScore) maxScore = titleScore;

      const cats = (v.categories && Array.isArray(v.categories)) ? v.categories : [v.category];
      for (const c of cats) {
        const catObj = (db.categories || []).find(x => x.id === c);
        const catName = catObj ? catObj.name : c;
        const cScore = Math.max(scoreItem(c), scoreItem(catName));
        if (cScore > maxScore) maxScore = cScore;
      }

      const authorScore = scoreItem(v.authorName);
      if (authorScore > maxScore) maxScore = authorScore;

      if (qNorm.length >= 4 && v.description) {
        const descScore = scoreItem(v.description) * 0.4;
        if (descScore > maxScore) maxScore = descScore;
      }

      if (maxScore > 0) {
        scored.push({ video: v, score: maxScore });
      }
    }

    if (req.query.sort === 'views') {
      scored.sort((a, b) => ((b.video.views || 0) - (a.video.views || 0)) || (b.score - a.score));
    } else if (req.query.sort === 'rating' || req.query.sort === 'likes') {
      scored.sort((a, b) => ((b.video.rating || 0) - (a.video.rating || 0)) || (b.score - a.score));
    } else {
      scored.sort((a, b) => b.score - a.score);
    }
    list = scored.map(item => item.video);
  } else {
    // Sort: recent (default = by admin validation/publication date publishedAt), views, rating
    const sort = req.query.sort || 'recent';
    const getPubTime = v => new Date(v.publishedAt || v.createdAt || 0).getTime();
    if (sort === 'views') {
      list.sort((a, b) => ((b.views || 0) - (a.views || 0)) || (getPubTime(b) - getPubTime(a)));
    } else if (sort === 'rating' || sort === 'likes') {
      list.sort((a, b) => ((b.rating || 0) - (a.rating || 0)) || (getPubTime(b) - getPubTime(a)));
    } else {
      // Default: VIP authors first, then by publication date (publishedAt)
      list.sort((a, b) => {
        if (a.isVipAuthor && !b.isVipAuthor) return -1;
        if (!a.isVipAuthor && b.isVipAuthor) return 1;
        return getPubTime(b) - getPubTime(a);
      });
    }
  }

  // Enrich videos with author's creator badge and strip private PII (emails, visitor IPs)
  const userMap = {};
  const userByNameMap = {};
  (db.users || []).forEach(u => {
    if (u.id) userMap[u.id] = u;
    if (u.username) userByNameMap[u.username.trim().toLowerCase()] = u;
  });
  list = list.map(v => {
    const isGuestUpload = Boolean(v.isGuest || (v.authorId && String(v.authorId).startsWith('guest_')));
    const author = !isGuestUpload
      ? ((v.authorId ? userMap[v.authorId] : null) || (v.authorName ? userByNameMap[String(v.authorName).trim().toLowerCase()] : null))
      : null;
    const rawAuthorAvatar = author?.avatar || v.authorAvatar || null;
    return {
      ...sanitizePublicVideo(v),
      authorAvatar: getCachedAvatarUrl(author?.id || v.authorId, rawAuthorAvatar),
      authorHasAccount: Boolean(author),
      creatorBadge: author?.creatorBadge || v.creatorBadge || null
    };
  });

  // Server-side pagination (backwards-compatible when page/limit omitted)
  const total = list.length;
  const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
  let page = 1;
  let limit = total || 24;
  let totalPages = 1;
  let hasMore = false;
  let pagedVideos = list;

  if (hasPagination) {
    page = Math.max(1, parseInt(req.query.page, 10) || 1);
    limit = Math.min(60, Math.max(1, parseInt(req.query.limit, 10) || 24));
    totalPages = Math.max(1, Math.ceil(total / limit));
    const startIdx = (page - 1) * limit;
    pagedVideos = list.slice(startIdx, startIdx + limit);
    hasMore = startIdx + pagedVideos.length < total;
  }

  if (!req.headers.authorization && !req.query.userId) {
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    res.set('Cache-Control', 'public, max-age=30, s-maxage=300, stale-while-revalidate=3600');
    res.set('Vercel-CDN-Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
  } else {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
  }
  res.json({
    videos: pagedVideos,
    total,
    page,
    limit,
    totalPages,
    hasMore
  });
});

// Single video lookup
app.get('/api/videos/:id', optionalAuthenticate, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  let video = (db.videos || []).find(v => v.id === req.params.id);
  if (!video) return res.status(404).json({ error: 'Vidéo introuvable.' });

  if (video.status !== 'approved') {
    const isAdminUser = Boolean(req.user && (req.user.role === 'admin' || (req.user.email || '').toLowerCase() === 'ia.project.pro2k26@gmail.com'));
    const isAuthorUser = Boolean(req.user && video.authorId && video.authorId === req.user.id);
    if (!isAdminUser && !isAuthorUser) {
      return res.status(404).json({ error: 'Vidéo introuvable.' });
    }
  }
  video = resolveVideoThumbnail(video);

  // Enrich with creator badge and voter's existing rating (by user ID or session)
  const isGuestUpload = Boolean(video.isGuest || (video.authorId && String(video.authorId).startsWith('guest_')));
  const author = !isGuestUpload
    ? ((video.authorId ? (db.users || []).find(u => u.id === video.authorId) : null) ||
       (video.authorName ? (db.users || []).find(u => u.username && u.username.trim().toLowerCase() === String(video.authorName).trim().toLowerCase()) : null))
    : null;
  const rawSession = (req.query.sessionId || req.headers['x-voter-session'] || '').toString().trim().slice(0, 64);
  const clientIp = getClientIp(req);
  const voterKey = req.user ? ('u_' + req.user.id) : (rawSession ? ('s_' + rawSession) : ('ip_' + clientIp));
  let userRating = null;
  if (video.ratings) {
    if (video.ratings[voterKey] !== undefined) {
      userRating = video.ratings[voterKey];
    } else if (req.user && video.ratings[req.user.id] !== undefined) {
      userRating = video.ratings[req.user.id];
    }
  }

  const userLiked = Boolean(Array.isArray(video.likedBy) && (video.likedBy.includes(voterKey) || (req.user && video.likedBy.includes(req.user.id))));

  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.json({
    video: {
      ...sanitizePublicVideo(video),
      authorAvatar: author?.avatar || video.authorAvatar || null,
      authorHasAccount: Boolean(author),
      userRating,
      userLiked,
      creatorBadge: author?.creatorBadge || video.creatorBadge || null
    }
  });
});

// Explorer Directory : group videos by category for fast search
app.get('/api/explorer', async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  const approved = (db.videos || [])
    .filter(v => v.status === 'approved')
    .map(v => sanitizePublicVideo(resolveVideoThumbnail(v)));

  const categoriesWithVideos = (db.categories || [])
    .filter(c => c.id !== 'all' && c.status !== 'pending')
    .map(c => {
      const matchingVideos = approved.filter(v => {
        const vCats = v.categories || [v.category];
        return vCats.includes(c.id);
      });
      return {
        id: c.id,
        name: c.name,
        icon: c.icon || '',
        description: c.description || '',
        count: matchingVideos.length,
        videos: matchingVideos.slice(0, 6)
      };
    });

  if (!req.headers.authorization) {
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=600, stale-while-revalidate=3600');
    res.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
  }
  res.json({
    totalVideos: approved.length,
    categories: categoriesWithVideos
  });
});

const uploadVideoMiddleware = (req, res, next) => {
  upload.fields([
    { name: 'videoFile', maxCount: 1 },
    { name: 'thumbnailFile', maxCount: 1 }
  ])(req, res, (err) => {
    if (err) {
      console.error('[Upload Middleware Error]:', err);
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'Le fichier dépasse la taille maximale autorisée (100 Mo).' });
      }
      return res.status(400).json({ error: err.message || 'Erreur lors du traitement du fichier.' });
    }
    next();
  });
};

// Direct Bunny Stream Ingestion (Bypasses Vercel 4.5MB payload limit completely)
const bunnyInitAttempts = new Map();

app.post('/api/videos/bunny-init', optionalAuthenticate, async (req, res) => {
  const clientIp = getClientIp(req);
  const isAdminUploader = Boolean(req.user && (req.user.role === 'admin' || (req.user.email || '').toLowerCase() === 'ia.project.pro2k26@gmail.com'));
  if (!isAdminUploader) {
    const uploadLimit = checkIpRateLimit(videoUploadAttempts, clientIp, 10, 60 * 60 * 1000, 60 * 60 * 1000);
    if (!uploadLimit.allowed) {
      return res.status(429).json({ error: `Limite d'envois atteinte. Réessayez dans ${uploadLimit.remaining} minute(s).` });
    }
    recordIpAttempt(videoUploadAttempts, clientIp, 10, 60 * 60 * 1000);
  }
  const limitCheck = checkIpRateLimit(bunnyInitAttempts, clientIp, 15, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({ error: 'Trop de requêtes d\'upload. Réessayez dans quelques minutes.' });
  }
  recordIpAttempt(bunnyInitAttempts, clientIp, 15, 15 * 60 * 1000);

  if (!isBunnyConfigured()) {
    return res.status(503).json({ error: 'Bunny Stream non configuré.' });
  }

  const libraryId = (process.env.BUNNY_STREAM_LIBRARY_ID || '').trim();
  const apiKey = (process.env.BUNNY_STREAM_API_KEY || '').trim();
  const title = (req.body.title || 'Vidéo ' + new Date().toISOString()).slice(0, 150);

  try {
    const createRes = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos`, {
      method: 'POST',
      headers: {
        'AccessKey': apiKey,
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({ title })
    });

    if (!createRes.ok) {
      const errTxt = await createRes.text();
      console.error('[Bunny Init Error]:', createRes.status, errTxt);
      return res.status(500).json({ error: 'Échec de création sur Bunny Stream.' });
    }

    const videoData = await createRes.json();
    const videoGuid = videoData.guid;
    const customCdn = (process.env.BUNNY_STREAM_CDN_HOSTNAME || '').trim();
    const hlsHost = customCdn || `vz-${libraryId}.b-cdn.net`;

    // Generate short-lived TUS upload signature so apiKey is never exposed to the browser
    const tusExpiration = Math.floor(Date.now() / 1000) + 3600;
    const tusSignature = crypto
      .createHash('sha256')
      .update(`${libraryId}${apiKey}${tusExpiration}${videoGuid}`)
      .digest('hex');

    res.json({
      success: true,
      libraryId,
      videoId: videoGuid,
      tusUploadUrl: 'https://video.bunnycdn.com/tusupload',
      tusSignature,
      tusExpiration,
      directPlayUrl: `https://${hlsHost}/${videoGuid}/playlist.m3u8`,
      iframeUrl: `https://iframe.mediadelivery.net/embed/${libraryId}/${videoGuid}?autoplay=false&preload=true`,
      thumbnailUrl: `https://${hlsHost}/${videoGuid}/thumbnail.jpg`,
      previewAnimationUrl: `https://${hlsHost}/${videoGuid}/preview.webp`
    });
  } catch (err) {
    console.error('[Bunny Init Exception]:', err);
    res.status(500).json({ error: 'Erreur lors de l\'initialisation Bunny.' });
  }
});

app.post('/api/videos/bunny-complete', optionalAuthenticate, async (req, res) => {
  const isAdminUploader = Boolean(req.user && (req.user.role === 'admin' || (req.user.email || '').toLowerCase() === 'ia.project.pro2k26@gmail.com'));
  if (!isAdminUploader) {
    const clientIp = getClientIp(req);
    const uploadLimit = checkIpRateLimit(videoUploadAttempts, clientIp, 10, 60 * 60 * 1000, 60 * 60 * 1000);
    if (!uploadLimit.allowed) {
      return res.status(429).json({ error: `Limite d'envois atteinte. Réessayez dans ${uploadLimit.remaining} minute(s).` });
    }
    recordIpAttempt(videoUploadAttempts, clientIp, 10, 60 * 60 * 1000);
  }
  const {
    videoId,
    title,
    description,
    category,
    categories,
    email,
    uploaderEmail,
    region,
    uploaderRegion,
    customThumbnailBase64,
    directPlayUrl,
    iframeUrl,
    thumbnailUrl,
    previewAnimationUrl
  } = req.body;

  const cleanBunnyVideoId = String(videoId || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanBunnyVideoId)) {
    return res.status(400).json({ error: 'Identifiant vidéo Bunny invalide.' });
  }

  const resolvedEmail = (req.user ? req.user.email : (uploaderEmail || email || '')).trim().toLowerCase();
  const resolvedRegion = (region || uploaderRegion || 'Île-de-France').trim();

  if (!resolvedEmail) {
    return res.status(400).json({ error: 'L\'adresse e-mail est obligatoire pour finaliser le dépôt.' });
  }

  // Parse categories
  let parsedCategories = [];
  if (categories) {
    try {
      parsedCategories = typeof categories === 'string' ? JSON.parse(categories) : categories;
    } catch (e) {
      parsedCategories = [categories];
    }
  }
  if (!Array.isArray(parsedCategories)) {
    parsedCategories = [category || 'amateur'];
  }
  parsedCategories = parsedCategories.filter(c => c && c !== 'all');
  if (parsedCategories.length === 0 && category && category !== 'all') {
    parsedCategories = [category];
  }
  if (parsedCategories.length === 0) {
    parsedCategories = ['amateur'];
  }

  const finalTitle = (title || '').trim() || `Vidéo partagée depuis ${resolvedRegion}`;

  const libraryId = (process.env.BUNNY_STREAM_LIBRARY_ID || '').trim();
  const customCdn = (process.env.BUNNY_STREAM_CDN_HOSTNAME || '').trim();
  const hlsHost = customCdn || `vz-${libraryId}.b-cdn.net`;

  let thumbnail = `https://${hlsHost}/${cleanBunnyVideoId}/thumbnail.jpg`;
  if (customThumbnailBase64 && customThumbnailBase64.startsWith('data:image')) {
    if (validateSafeBase64Image(customThumbnailBase64, 2 * 1024 * 1024)) {
      const bunnyThumb = await uploadThumbnailToBunnyStream(cleanBunnyVideoId, customThumbnailBase64);
      if (bunnyThumb) {
        thumbnail = bunnyThumb;
      } else {
        const uploadedThumb = await uploadBase64ToSupabaseStorage('thumbnails', customThumbnailBase64, 'thumb_' + cleanBunnyVideoId);
        if (uploadedThumb) {
          thumbnail = uploadedThumb;
        } else if (validateSafeBase64Image(customThumbnailBase64, 350 * 1024)) {
          thumbnail = customThumbnailBase64;
        }
      }
    }
  }

  await syncDbFromCloud(true);
  const db = loadDb();
  if (!req.user) {
    const existingMember = (db.users || []).find(u => u.email && u.email.trim().toLowerCase() === resolvedEmail);
    if (existingMember) {
      return res.status(403).json({
        error: 'Cette adresse e-mail appartient déjà à un compte membre. Veuillez vous connecter pour publier avec cette adresse.'
      });
    }
  }
  const isAdminUser = req.user && (req.user.role === 'admin' || req.user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com');
  const authorName = req.user ? req.user.username : resolvedEmail.split('@')[0];
  const rawAuthorAvatar = req.user ? req.user.avatar : `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(authorName)}`;
  const authorAvatar = (rawAuthorAvatar && !String(rawAuthorAvatar).startsWith('data:')) ? rawAuthorAvatar : null;

  const newVideo = {
    id: 'vid_' + Date.now(),
    title: finalTitle,
    description: (description || '').trim(),
    videoUrl: `https://${hlsHost}/${cleanBunnyVideoId}/playlist.m3u8`,
    thumbnail,
    isBunnyStream: true,
    bunnyVideoId: cleanBunnyVideoId,
    iframeUrl: `https://iframe.mediadelivery.net/embed/${libraryId}/${cleanBunnyVideoId}?autoplay=false&preload=true`,
    previewAnimationUrl: `https://${hlsHost}/${cleanBunnyVideoId}/preview.webp`,
    authorId: req.user ? req.user.id : 'guest_' + Date.now(),
    authorName,
    authorEmail: resolvedEmail,
    authorAvatar,
    region: resolvedRegion,
    isGuest: !req.user,
    isVipAuthor: Boolean(req.user && req.user.isVip),
    category: parsedCategories[0],
    categories: parsedCategories,
    status: isAdminUser ? 'approved' : 'pending',
    publishedAt: isAdminUser ? new Date().toISOString() : null,
    views: 1,
    likes: 0,
    duration: "0:30",
    createdAt: new Date().toISOString()
  };

  db.videos.unshift(newVideo);
  saveDb(db);
  await syncDbToCloud(db);

  addLog('Depot Video Bunny Stream', `Video "${newVideo.title}" (${newVideo.region}) televersee sur Bunny par ${resolvedEmail}`);

  const isApproved = newVideo.status === 'approved';
  if (isApproved) {
    await Promise.race([
      notifyMembersNewVideo(db, newVideo).catch(() => {}),
      new Promise(resolve => setTimeout(resolve, 6000))
    ]);
  }
  if (!isApproved) {
    const adminUser = (db.users || []).find(u => u.role === 'admin' || (u.email && u.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') || (u.username && u.username.toLowerCase() === 'administrateur'));
    if (adminUser) {
      addNotificationToUser(db, adminUser.id, {
        type: 'moderation',
        message: `Nouvelle video en attente de validation : "${newVideo.title}" (${newVideo.authorName || resolvedEmail})`,
        link: '/#admin'
      });
      saveDb(db);
      await syncDbToCloud(db);
    }
  }

  res.status(201).json({
    message: isApproved
      ? 'Votre video a ete mise en ligne et publiee avec succes ! Le transcodage HD est en cours de finalisation.'
      : 'Votre video a ete envoyee avec succes ! Elle a ete transmise au centre administrateur pour verification et validation avant sa publication.',
    video: newVideo,
    isApproved
  });
});

function preUploadRateLimit(req, res, next) {
  const isAdminUploader = Boolean(req.user && (req.user.role === 'admin' || (req.user.email || '').toLowerCase() === 'ia.project.pro2k26@gmail.com'));
  if (!isAdminUploader) {
    const clientIp = getClientIp(req);
    const uploadLimit = checkIpRateLimit(videoUploadAttempts, clientIp, 10, 60 * 60 * 1000, 60 * 60 * 1000);
    if (!uploadLimit.allowed) {
      return res.status(429).json({ error: `Limite d'envois atteinte. Réessayez dans ${uploadLimit.remaining} minute(s).` });
    }
    recordIpAttempt(videoUploadAttempts, clientIp, 10, 60 * 60 * 1000);
  }
  next();
}

app.post('/api/videos/upload', optionalAuthenticate, preUploadRateLimit, uploadVideoMiddleware, async (req, res) => {
  const { title, description, category, categories, email, uploaderEmail, region, uploaderRegion, externalVideoUrl, customThumbnailUrl } = req.body;

  const resolvedEmail = (req.user ? req.user.email : (uploaderEmail || email || '')).trim().toLowerCase();
  const resolvedRegion = (region || uploaderRegion || 'Île-de-France').trim();

  if (!resolvedEmail) {
    return res.status(400).json({ error: 'L\'adresse e-mail est obligatoire pour déposer une vidéo.' });
  }

  // Basic email validation
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedEmail)) {
    return res.status(400).json({ error: 'Veuillez saisir une adresse e-mail valide.' });
  }

  if (!req.user) {
    await syncDbFromCloud(true).catch(() => {});
    const checkDb = loadDb();
    const existingMember = (checkDb.users || []).find(u => u.email && u.email.trim().toLowerCase() === resolvedEmail);
    if (existingMember) {
      return res.status(403).json({
        error: 'Cette adresse e-mail appartient déjà à un compte membre. Veuillez vous connecter pour publier avec cette adresse.'
      });
    }
  }

  const finalTitle = (title || '').trim() || `Vidéo partagée depuis ${resolvedRegion}`;

  let videoUrl = '';
  let isBunny = false;
  let bunnyVideoId = null;
  let iframeUrl = null;
  let previewAnimationUrl = null;

  if (req.files && req.files['videoFile'] && req.files['videoFile'][0]) {
    const videoFile = req.files['videoFile'][0];
    
    // Si Bunny Stream est configuré, on l'utilise en priorité pour le transcodage 4K et le CDN
    if (isBunnyConfigured()) {
      const bunnyRes = await uploadToBunnyStream(videoFile.path, finalTitle);
      if (bunnyRes) {
        videoUrl = bunnyRes.directPlayUrl;
        isBunny = true;
        bunnyVideoId = bunnyRes.videoId;
        iframeUrl = bunnyRes.iframeUrl;
        previewAnimationUrl = bunnyRes.previewAnimationUrl;
      }
    }

    // Si Bunny n'est pas encore configuré ou en cas de secours, stockage Supabase / Local
    if (!videoUrl) {
      const supabaseUrl = await uploadToSupabaseStorage('videos', videoFile.path, videoFile.filename, videoFile.mimetype);
      videoUrl = supabaseUrl || `/uploads/${videoFile.filename}`;
    }
    if (isBunny && videoFile.path) {
      try { fs.unlinkSync(videoFile.path); } catch (e) {}
    }
  } else if (externalVideoUrl) {
    if (!isSafeHttpOrUploadUrl(externalVideoUrl)) {
      return res.status(400).json({ error: 'URL vidéo externe invalide.' });
    }
    videoUrl = String(externalVideoUrl).trim();
  } else {
    videoUrl = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";
  }

  let thumbnail = '';
  if (req.files && req.files['thumbnailFile'] && req.files['thumbnailFile'][0]) {
    const thumbFile = req.files['thumbnailFile'][0];
    const supabaseThumbUrl = await uploadToSupabaseStorage('thumbnails', thumbFile.path, thumbFile.filename, thumbFile.mimetype);
    thumbnail = supabaseThumbUrl || `/uploads/${thumbFile.filename}`;
    if (supabaseThumbUrl && thumbFile.path) {
      try { fs.unlinkSync(thumbFile.path); } catch (e) {}
    }
  } else if (customThumbnailUrl) {
    if (!isSafeHttpOrUploadUrl(customThumbnailUrl)) {
      return res.status(400).json({ error: 'URL de miniature invalide.' });
    }
    thumbnail = String(customThumbnailUrl).trim();
  } else if (isBunny && bunnyVideoId) {
    const customCdn = (process.env.BUNNY_STREAM_CDN_HOSTNAME || '').trim();
    const libId = (process.env.BUNNY_STREAM_LIBRARY_ID || '').trim();
    const hlsHost = customCdn || `vz-${libId}.b-cdn.net`;
    thumbnail = `https://${hlsHost}/${bunnyVideoId}/thumbnail.jpg`;
  } else {
    thumbnail = "https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=600&auto=format&fit=crop&q=80";
  }

  // Parse categories list
  let parsedCategories = [];
  if (Array.isArray(categories)) {
    parsedCategories = categories;
  } else if (typeof categories === 'string') {
    try {
      const arr = JSON.parse(categories);
      if (Array.isArray(arr)) parsedCategories = arr;
    } catch (e) {
      parsedCategories = categories.split(',').map(s => s.trim()).filter(Boolean);
    }
  }
  if (parsedCategories.length === 0 && category) {
    parsedCategories = [category];
  }
  if (parsedCategories.length === 0) {
    parsedCategories = ['amateur'];
  }

  const db = loadDb();
  const isAdminUser = req.user && (req.user.role === 'admin' || req.user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com');
  const authorName = req.user ? req.user.username : resolvedEmail.split('@')[0];
  const authorAvatar = req.user ? req.user.avatar : `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(authorName)}`;

  const newVideo = {
    id: 'vid_' + Date.now(),
    title: finalTitle,
    description: (description || '').trim(),
    videoUrl,
    thumbnail,
    isBunnyStream: isBunny,
    bunnyVideoId,
    iframeUrl,
    previewAnimationUrl,
    authorId: req.user ? req.user.id : 'guest_' + Date.now(),
    authorName,
    authorEmail: resolvedEmail,
    authorAvatar,
    region: resolvedRegion,
    isGuest: !req.user,
    isVipAuthor: Boolean(req.user && req.user.isVip),
    category: parsedCategories[0],
    categories: parsedCategories,
    status: isAdminUser ? 'approved' : 'pending',
    publishedAt: isAdminUser ? new Date().toISOString() : null,
    views: 1,
    likes: 0,
    duration: "0:30",
    createdAt: new Date().toISOString()
  };

  db.videos.unshift(newVideo);
  saveDb(db);
  await syncDbToCloud(db);

  addLog('Depot Video', `Video "${newVideo.title}" (${newVideo.region}) deposee par ${resolvedEmail}`);

  const isApproved = newVideo.status === 'approved';
  if (!isApproved) {
    const adminUser = (db.users || []).find(u => u.role === 'admin' || (u.email && u.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') || (u.username && u.username.toLowerCase() === 'administrateur'));
    if (adminUser) {
      addNotificationToUser(db, adminUser.id, {
        type: 'moderation',
        message: `Nouvelle video en attente de validation : "${newVideo.title}" (${newVideo.authorName || resolvedEmail})`,
        link: '/#admin'
      });
      saveDb(db);
      await syncDbToCloud(db);
    }
  }

  res.status(201).json({
    message: isApproved 
      ? 'Votre video a ete mise en ligne et publiee avec succes !' 
      : 'Votre video a ete envoyee avec succes ! Elle a ete transmise au centre administrateur pour verification et validation avant sa publication.',
    video: newVideo,
    isApproved
  });
});

// In-memory cooldown map for video views: `${videoId}_${viewerKey}` -> timestamp
const videoViewCooldowns = new Map();
const VIEW_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes between counted views per viewer

app.post('/api/videos/:id/view', optionalAuthenticate, async (req, res) => {
  const videoId = req.params.id;
  const db = loadDb();
  const video = (db.videos || []).find(v => v.id === videoId);
  if (!video) {
    return res.status(404).json({ error: 'Video introuvable.' });
  }

  // Determine viewer key (user ID, session ID, or IP)
  const sessionId = (req.body?.sessionId || req.query.sessionId || '').toString().trim().slice(0, 64);
  const clientIp = getClientIp(req);
  const viewerKey = req.user ? `u_${req.user.id}` : (sessionId ? `s_${sessionId}` : `ip_${clientIp}`);
  const cooldownKey = `${videoId}_${viewerKey}`;

  const now = Date.now();
  const lastViewTime = videoViewCooldowns.get(cooldownKey) || 0;

  if (now - lastViewTime < VIEW_COOLDOWN_MS) {
    return res.json({ success: true, views: video.views || 1, counted: false });
  }

  videoViewCooldowns.set(cooldownKey, now);

  if (videoViewCooldowns.size > 10000) {
    for (const [k, ts] of videoViewCooldowns.entries()) {
      if (now - ts > VIEW_COOLDOWN_MS) videoViewCooldowns.delete(k);
    }
  }

  video.views = (video.views || 0) + 1;

  if (video.authorId) {
    computeCreatorBadge(video.authorId, db);
  }

  saveDb(db);
  await syncDbToCloud(db);

  res.json({
    success: true,
    views: video.views,
    counted: true
  });
});

app.post('/api/videos/:id/like', optionalAuthenticate, async (req, res) => {
  const clientIp = getClientIp(req);
  const likeLimit = checkIpRateLimit(likeAttempts, clientIp, 30, 10 * 60 * 1000, 10 * 60 * 1000);
  if (!likeLimit.allowed) {
    return res.status(429).json({ error: `Trop de mentions J'aime envoyées. Réessayez dans ${likeLimit.remaining} minute(s).` });
  }
  recordIpAttempt(likeAttempts, clientIp, 30, 10 * 60 * 1000);

  await syncDbFromCloud();
  const db = loadDb();
  const video = (db.videos || []).find(v => v.id === req.params.id);
  if (!video) {
    return res.status(404).json({ error: 'Video non trouvee.' });
  }

  const rawSession = (req.body?.sessionId || req.query?.sessionId || req.headers['x-voter-session'] || '').toString().trim().slice(0, 64);
  const voterKey = req.user ? ('u_' + req.user.id) : (rawSession ? ('s_' + rawSession) : ('ip_' + clientIp));
  const ipKey = clientIp && clientIp !== 'unknown' ? ('ip_' + clientIp) : null;

  if (!Array.isArray(video.likedBy)) {
    video.likedBy = [];
  }

  const alreadyLiked = video.likedBy.includes(voterKey) || (ipKey && video.likedBy.includes(ipKey)) || (req.user && video.likedBy.includes(req.user.id));
  let liked = false;

  if (alreadyLiked) {
    // Unlike toggle
    video.likes = Math.max(0, (video.likes || 1) - 1);
    video.likedBy = video.likedBy.filter(k => k !== voterKey && (!ipKey || k !== ipKey) && (!req.user || k !== req.user.id));
    liked = false;
  } else {
    // Like (deduplicated by both voterKey and IP to prevent sessionId rotation abuse)
    video.likes = (video.likes || 0) + 1;
    video.likedBy.push(voterKey);
    if (ipKey && ipKey !== voterKey) video.likedBy.push(ipKey);
    liked = true;

    // Notify author of the like (if different user)
    if (video.authorId && video.authorId !== req.user?.id) {
      addNotificationToUser(db, video.authorId, {
        type: 'like',
        message: `Votre video "${video.title.slice(0, 40)}" a recu un nouveau j'aime.`,
        link: `/?video=${video.id}`
      });
    }
  }

  // Recompute creator badge level
  if (video.authorId) computeCreatorBadge(video.authorId, db);

  saveDb(db);
  await syncDbToCloud(db);

  res.json({
    likes: video.likes,
    liked,
    isVipExclusive: !!video.isVipExclusive,
    convertedToVip: Boolean(video.isVipExclusive && video.likes >= 5),
    message: alreadyLiked ? 'Mention J\'aime retiree.' : 'Mention J\'aime enregistree !'
  });
});

app.post('/api/admin/videos/:id/toggle-vip-exclusive', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  const video = db.videos.find(v => v.id === req.params.id);
  if (!video) {
    return res.status(404).json({ error: 'Vidéo introuvable.' });
  }
  video.isVipExclusive = !video.isVipExclusive;
  saveDb(db);
  await syncDbToCloud(db);
  addLog('Modération VIP', `Vidéo "${video.title}" statut VIP Exclusif : ${video.isVipExclusive}`);
  res.json({
    message: video.isVipExclusive ? 'Vidéo désormais réservée aux membres VIP.' : 'Vidéo remise en accès gratuit.',
    isVipExclusive: video.isVipExclusive
  });
});

// Rate video (1 to 5 stars - Open to all visitors, strictly 1 vote per session or user)
app.post('/api/videos/:id/rate', optionalAuthenticate, async (req, res) => {
  const ratingValue = parseFloat(req.body.rating);
  if (isNaN(ratingValue) || ratingValue < 1 || ratingValue > 5) {
    return res.status(400).json({ error: 'La note doit être comprise entre 1 et 5 étoiles.' });
  }

  await syncDbFromCloud();
  const db = loadDb();
  const video = db.videos.find(v => v.id === req.params.id);
  if (!video) {
    return res.status(404).json({ error: 'Vidéo introuvable.' });
  }

  const clientIp = getClientIp(req);
  const rawSession = (req.body.sessionId || req.headers['x-voter-session'] || '').toString().trim().slice(0, 64);
  const voterKey = req.user ? ('u_' + req.user.id) : (rawSession ? ('s_' + rawSession) : ('ip_' + clientIp));
  const ipKey = clientIp && clientIp !== 'unknown' ? ('ip_' + clientIp) : null;

  if (!video.ratings || typeof video.ratings !== 'object') {
    video.ratings = {};
  }

  let existingRating = video.ratings[voterKey];
  let legacyKey = null;
  if (existingRating === undefined && req.user && video.ratings[req.user.id] !== undefined) {
    existingRating = video.ratings[req.user.id];
    legacyKey = req.user.id;
  }
  // IP protection: prevent user from bypassing vote limits by clearing session or private browsing
  if (existingRating === undefined && ipKey && video.ratings[ipKey] !== undefined) {
    existingRating = video.ratings[ipKey];
    legacyKey = ipKey;
  }

  if (existingRating !== undefined) {
    if (existingRating === ratingValue) {
      return res.status(200).json({
        alreadyRated: true,
        rating: video.rating,
        ratingCount: video.ratingCount,
        userRating: existingRating,
        message: `Vous avez déjà attribué la note de ${existingRating}/5 à cette vidéo.`
      });
    }

    // Voter is modifying their existing vote: ratingCount DOES NOT CHANGE!
    const oldRating = existingRating;
    if (legacyKey && legacyKey !== voterKey) {
      delete video.ratings[legacyKey];
    }
    video.ratings[voterKey] = ratingValue;
    if (ipKey) {
      video.ratings[ipKey] = ratingValue;
    }
    const currentSum = (typeof video.ratingSum === 'number' && !isNaN(video.ratingSum))
      ? video.ratingSum
      : (video.rating ? video.rating * (video.ratingCount || 1) : oldRating);
    video.ratingSum = Math.max(0, currentSum - oldRating + ratingValue);
    const count = Math.max(1, video.ratingCount || 1);
    video.rating = parseFloat((video.ratingSum / count).toFixed(1));

    saveDb(db);
    await syncDbToCloud(db);

    return res.json({
      success: true,
      updated: true,
      rating: video.rating,
      ratingCount: video.ratingCount,
      userRating: ratingValue,
      message: `Votre note a été mise à jour : ${ratingValue}/5.`
    });
  }

  // First vote by this session / IP / user on this video
  video.ratings[voterKey] = ratingValue;
  if (ipKey) {
    video.ratings[ipKey] = ratingValue;
  }
  video.ratingCount = (video.ratingCount || 0) + 1;
  const currentSum = (typeof video.ratingSum === 'number' && !isNaN(video.ratingSum))
    ? video.ratingSum
    : (video.rating ? video.rating * (video.ratingCount - 1) : 0);
  video.ratingSum = currentSum + ratingValue;
  video.rating = parseFloat((video.ratingSum / video.ratingCount).toFixed(1));

  saveDb(db);
  await syncDbToCloud(db);

  res.json({
    success: true,
    rating: video.rating,
    ratingCount: video.ratingCount,
    userRating: ratingValue,
    message: `Merci pour votre note de ${ratingValue}/5 !`
  });
});

// ---------------- COMMENTS & SIMILAR VIDEOS & TAG EDIT ENDPOINTS ----------------
// Get comments for a video
app.get('/api/videos/:id/comments', optionalAuthenticate, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const video = db.videos.find(v => v.id === req.params.id);
  if (!video) {
    return res.status(404).json({ error: 'Vidéo introuvable.' });
  }
  if (video.status !== 'approved') {
    const isAdminUser = Boolean(req.user && (req.user.role === 'admin' || (req.user.email || '').toLowerCase() === 'ia.project.pro2k26@gmail.com'));
    const isAuthorUser = Boolean(req.user && video.authorId && video.authorId === req.user.id);
    if (!isAdminUser && !isAuthorUser) {
      return res.status(404).json({ error: 'Vidéo introuvable.' });
    }
  }
  const comments = (db.comments || []).filter(c => c.videoId === video.id);
  res.json({ comments: comments.length > 0 ? comments : (video.comments || []) });
});

// Post a comment on a video (AUTHENTICATED ONLY - requires account)
app.post('/api/videos/:id/comments', authenticate, async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(commentAttempts, clientIp, 15, 10 * 60 * 1000, 10 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de commentaires envoyés. Veuillez réessayer dans ${limitCheck.remaining} minute(s).`
    });
  }
  recordIpAttempt(commentAttempts, clientIp, 15, 10 * 60 * 1000);

  const { text } = req.body;
  if (!text || !text.trim()) {
    return res.status(400).json({ error: 'Veuillez saisir un texte de commentaire valide.' });
  }

  await syncDbFromCloud();
  const db = loadDb();
  const video = db.videos.find(v => v.id === req.params.id);
  if (!video) {
    return res.status(404).json({ error: 'Vidéo introuvable.' });
  }

  const resolvedAuthorName = (req.user.username || 'Membre').trim();
  const resolvedAvatar = req.user.avatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(resolvedAuthorName)}`;

  const newComment = {
    id: 'comm_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
    videoId: video.id,
    videoTitle: video.title || 'Vidéo',
    authorId: req.user.id,
    authorName: resolvedAuthorName,
    authorAvatar: resolvedAvatar,
    isVip: Boolean(req.user.isVip),
    isAdmin: Boolean(req.user.role === 'admin' || req.user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com'),
    text: text.trim(),
    createdAt: new Date().toISOString()
  };

  db.comments = db.comments || [];
  db.comments.unshift(newComment);

  video.comments = video.comments || [];
  video.comments.unshift(newComment);

  saveDb(db);
  await syncDbToCloud(db);

  addLog('Nouveau Commentaire', `Commentaire ajouté sur "${video.title}" par ${resolvedAuthorName}`);

  res.status(201).json({
    message: 'Commentaire publié avec succès !',
    comment: newComment,
    comments: video.comments
  });
});

// Delete a comment (SEUL L'ADMINISTRATEUR PEUT SUPPRIMER)
app.delete('/api/videos/:id/comments/:commentId', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const video = db.videos.find(v => v.id === req.params.id);
  if (!video || !video.comments) {
    return res.status(404).json({ error: 'Commentaire introuvable.' });
  }

  const commentIndex = video.comments.findIndex(c => c.id === req.params.commentId);
  if (commentIndex === -1) {
    return res.status(404).json({ error: 'Commentaire introuvable.' });
  }

  const removed = video.comments.splice(commentIndex, 1)[0];
  if (Array.isArray(db.comments)) {
    db.comments = db.comments.filter(c => c.id !== req.params.commentId);
  }

  saveDb(db);
  await syncDbToCloud(db);

  addLog('Suppression Commentaire', `Commentaire de "${removed.authorName}" sur "${video.title}" supprimé par Admin (${req.user.username})`);

  res.json({
    message: 'Commentaire supprimé par l\'administrateur avec succès.',
    comments: video.comments
  });
});

// Admin list all recorded comments
app.get('/api/admin/comments', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  res.json({ comments: db.comments || [] });
});

// ---------------- INTERNAL MESSAGING SYSTEM (MESSAGERIE PRIVÉE) ----------------
// Get conversations list (STRICTLY AUTHENTICATED - prevents private message IDOR)
app.get('/api/messages/conversations', authenticate, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  db.messages = db.messages || [];

  const myUserId = req.user.id;
  const myUsername = (req.user.username || '').trim().toLowerCase();
  if (!myUsername) {
    return res.json({ conversations: [] });
  }

  // Filter messages involving this user strictly by userId when available (prevents username-reuse DM takeover)
  const userMessages = db.messages.filter(m => {
    const isSenderById = m.senderId && m.senderId === myUserId;
    const isRecipientById = m.recipientId && m.recipientId === myUserId;
    const isSenderLegacy = !m.senderId && m.senderName && m.senderName.toLowerCase() === myUsername;
    const isRecipientLegacy = !m.recipientId && m.recipientName && m.recipientName.toLowerCase() === myUsername;
    return isSenderById || isRecipientById || isSenderLegacy || isRecipientLegacy;
  });

  const isVipUser = Boolean(req.user && (req.user.isVip || req.user.role === 'admin' || (req.user.email && req.user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') || (req.user.username && req.user.username.toLowerCase() === 'administrateur')));

  // Group by conversation partner
  const conversationsMap = new Map();
  userMessages.forEach(m => {
    const isSender = m.senderName.toLowerCase() === myUsername;
    const partnerName = isSender ? m.recipientName : m.senderName;
    const partnerAvatar = isSender ? m.recipientAvatar : m.senderAvatar;

    if (!conversationsMap.has(partnerName.toLowerCase())) {
      conversationsMap.set(partnerName.toLowerCase(), {
        partnerName,
        partnerAvatar: partnerAvatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(partnerName)}`,
        lastMessage: m.text,
        lastMessageIsMine: isSender,
        lastMessageTime: m.createdAt,
        unreadCount: (!isSender && !m.read) ? 1 : 0,
        sentCount: isSender ? 1 : 0
      });
    } else {
      const conv = conversationsMap.get(partnerName.toLowerCase());
      if (new Date(m.createdAt) > new Date(conv.lastMessageTime)) {
        conv.lastMessage = m.text;
        conv.lastMessageIsMine = isSender;
        conv.lastMessageTime = m.createdAt;
      }
      if (!isSender && !m.read) {
        conv.unreadCount++;
      }
      if (isSender) {
        conv.sentCount = (conv.sentCount || 0) + 1;
      }
    }
  });

  const freeLimit = 2;
  const list = Array.from(conversationsMap.values()).map(conv => {
    // Lock last message preview if non-VIP has exhausted quota AND last message is from the partner
    const isLocked = !isVipUser && conv.sentCount >= freeLimit && !conv.lastMessageIsMine;
    return {
      partnerName: conv.partnerName,
      partnerAvatar: conv.partnerAvatar,
      lastMessage: isLocked ? null : conv.lastMessage,
      lastMessageTime: conv.lastMessageTime,
      unreadCount: conv.unreadCount,
      isLocked
    };
  }).sort((a, b) => new Date(b.lastMessageTime) - new Date(a.lastMessageTime));

  res.json({ conversations: list });
});

// Get messages with a specific user (STRICTLY AUTHENTICATED - prevents private message IDOR)
app.get('/api/messages/with/:username', authenticate, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  db.messages = db.messages || [];

  const myUserId = req.user.id;
  const myUsername = (req.user.username || '').trim().toLowerCase();
  const targetUsername = req.params.username.trim().toLowerCase();
  const targetUser = (db.users || []).find(u => u.username && u.username.trim().toLowerCase() === targetUsername);
  const targetUserId = targetUser ? targetUser.id : null;

  if (!myUsername) {
    return res.status(400).json({ error: 'Identifiant utilisateur requis.' });
  }

  const thread = db.messages.filter(m => {
    const iAmSender = m.senderId ? m.senderId === myUserId : (m.senderName && m.senderName.toLowerCase() === myUsername);
    const iAmRecipient = m.recipientId ? m.recipientId === myUserId : (m.recipientName && m.recipientName.toLowerCase() === myUsername);
    const targetIsSender = (targetUserId && m.senderId) ? m.senderId === targetUserId : (m.senderName && m.senderName.toLowerCase() === targetUsername);
    const targetIsRecipient = (targetUserId && m.recipientId) ? m.recipientId === targetUserId : (m.recipientName && m.recipientName.toLowerCase() === targetUsername);
    return (iAmSender && targetIsRecipient) || (targetIsSender && iAmRecipient);
  }).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  // Mark messages from partner as read
  let updated = false;
  thread.forEach(m => {
    if (m.recipientName.toLowerCase() === myUsername && !m.read) {
      m.read = true;
      updated = true;
    }
  });
  if (updated) saveDb(db);

  const isVip = Boolean(req.user && (req.user.isVip || req.user.role === 'admin' || (req.user.email && req.user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') || (req.user.username && req.user.username.toLowerCase() === 'administrateur')));
  const sentCount = thread.filter(m => m.senderName && m.senderName.toLowerCase() === myUsername).length;
  // VIP paywall is temporarily suspended for non-admins while payment method is being resolved
  const VIP_PAYWALL_SUSPENDED = true;
  const freeLimit = VIP_PAYWALL_SUSPENDED ? 999 : 2;
  const remaining = (isVip || VIP_PAYWALL_SUSPENDED) ? 999 : Math.max(0, freeLimit - sentCount);
  const canSend = (isVip || VIP_PAYWALL_SUSPENDED) || sentCount < freeLimit;

  // Mask incoming messages if non-VIP has exhausted their free 2-message quota
  const processedThread = thread.map(m => {
    const isMe = m.senderName && m.senderName.toLowerCase() === myUsername;
    if (!VIP_PAYWALL_SUSPENDED && !isVip && !canSend && !isMe) {
      return {
        ...m,
        text: m.text ? m.text.replace(/[^\s]/g, '•') : '••••••••••••••••',
        isLocked: true
      };
    }
    return {
      ...m,
      isLocked: false
    };
  });

  res.json({
    partnerUsername: req.params.username,
    messages: processedThread,
    isVip: !!isVip,
    sentCount,
    freeLimit,
    remaining,
    canSend
  });
});

// Send a direct message (STRICTLY AUTHENTICATED + rate-limited)
app.post('/api/messages/send', authenticate, async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(messageSendAttempts, clientIp, 30, 5 * 60 * 1000, 10 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de messages envoyés. Veuillez patienter ${limitCheck.remaining} minute(s).`
    });
  }
  recordIpAttempt(messageSendAttempts, clientIp, 30, 10 * 60 * 1000);

  const { recipientUsername, text } = req.body;
  if (!recipientUsername || !recipientUsername.trim()) {
    return res.status(400).json({ error: 'Destinataire manquant.' });
  }
  if (!text || !text.trim()) {
    return res.status(400).json({ error: 'Le message ne peut pas être vide.' });
  }
  if (text.trim().length > 2000) {
    return res.status(400).json({ error: 'Le message ne peut pas dépasser 2000 caractères.' });
  }

  await syncDbFromCloud();
  const db = loadDb();
  db.messages = db.messages || [];

  const mySenderName = req.user.username.trim();
  const targetUsername = recipientUsername.trim();
  const recipientUser = (db.users || []).find(u => u.username && u.username.trim().toLowerCase() === targetUsername.toLowerCase());
  if (!recipientUser) {
    return res.status(400).json({ error: "Cet utilisateur n'a pas de compte membre (publication invitée) et ne peut pas recevoir de messages privés." });
  }
  const isVip = req.user.isVip || req.user.role === 'admin' || (req.user.email && req.user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com');

  // Quota calculation: count messages sent by this user to this partner
  const sentCount = db.messages.filter(m =>
    m.senderName && m.senderName.toLowerCase() === mySenderName.toLowerCase() &&
    m.recipientName && m.recipientName.toLowerCase() === targetUsername.toLowerCase()
  ).length;

  const VIP_PAYWALL_SUSPENDED = true;
  if (!VIP_PAYWALL_SUSPENDED && !isVip && sentCount >= 2) {
    return res.status(403).json({
      error: 'Limite de 2 messages gratuits atteinte pour cette conversation. Passez Membre VIP pour débloquer la messagerie illimitée !',
      requiresVip: true,
      sentCount,
      freeLimit: 2
    });
  }

  const myAvatar = req.user.avatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(mySenderName)}`;

  const recipientAvatar = recipientUser.avatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(targetUsername)}`;

  const newMsg = {
    id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
    senderId: req.user.id,
    senderName: mySenderName,
    senderAvatar: myAvatar,
    recipientId: recipientUser ? recipientUser.id : null,
    recipientName: targetUsername,
    recipientAvatar: recipientAvatar,
    text: text.trim(),
    read: false,
    createdAt: new Date().toISOString()
  };

  db.messages.push(newMsg);

  // Notify recipient in-app if registered
  if (recipientUser) {
    addNotificationToUser(db, recipientUser.id, {
      type: 'message',
      message: `Nouveau message privé de ${mySenderName}`,
      link: '/#messages'
    });
  }

  saveDb(db);
  await syncDbToCloud(db);

  const quotaInfo = isVip ? 'VIP illimité' : `${sentCount + 1}/2 gratuit`;
  addLog('Message Envoyé', `Message de "${mySenderName}" à "${targetUsername}" (${quotaInfo})`);

  // Email incitatif au destinataire (s'il a un email enregistré)
  if (recipientUser && recipientUser.email) {
    const siteUrl = SITE_URL;
    const chatLink = `${siteUrl}/#messages?with=${encodeURIComponent(mySenderName)}`;
    const recipientIsVip = recipientUser.isVip || recipientUser.role === 'admin';

    // Teaser du message (flouté partiellement pour les non-VIP destinataires, HTML échappé)
    const safeSenderName = escapeHtmlServer(mySenderName);
    const msgTeaser = escapeHtmlServer(text.length > 30 ? text.substring(0, 30) + '...' : text);
    const blurredTeaser = recipientIsVip
      ? `<span style="font-style:italic;color:#e2e8f0;">${msgTeaser}</span>`
      : `<span style="filter:blur(4px);user-select:none;color:#94a3b8;font-style:italic;">${msgTeaser}</span>`;

    const vipBlock = recipientIsVip ? '' : `
      <div style="margin-top:20px;background:linear-gradient(135deg,#1e293b,#0f172a);border:1px solid rgba(245,158,11,0.35);border-radius:12px;padding:16px 20px;text-align:center;">
        <p style="font-size:0.82rem;color:#f59e0b;font-weight:700;margin:0 0 6px;">Réponse masquée</p>
        <p style="font-size:0.8rem;color:#94a3b8;margin:0 0 14px;">La réponse de <strong style="color:#f8fafc;">${safeSenderName}</strong> est masquée. Passez VIP pour lire et répondre en illimité.</p>
        <a href="${siteUrl}/#vip" style="display:inline-block;background:linear-gradient(135deg,#f97316,#ea580c);color:#fff;font-weight:800;font-size:0.9rem;padding:12px 28px;border-radius:999px;text-decoration:none;">Débloquer le Pass VIP - 9,99€</a>
      </div>
    `;

    try {
      await sendRobustEmail({
        to: recipientUser.email,
        subject: `${mySenderName} vous a envoyé un message - Répondez vite !`,
        html: `
          <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:580px;margin:0 auto;background:#0b1120;color:#f8fafc;border-radius:16px;overflow:hidden;border:1px solid rgba(249,115,22,0.25);box-shadow:0 20px 50px rgba(0,0,0,0.6);">
            <div style="background:radial-gradient(circle at 50% 30%, #1e1b4b 0%, #090d16 70%, #030712 100%);padding:32px 24px 26px;text-align:center;border-bottom:1px solid rgba(249,115,22,0.2);position:relative;">
              <div style="display:inline-block;margin-bottom:12px;">
                <img src="${siteUrl}/revedeq-emblem-messages.png" alt="Rêve de Q" width="68" height="68" style="display:block;margin:0 auto;filter:drop-shadow(0 0 18px rgba(249,115,22,0.7));">
              </div>
              <div style="margin:0;font-size:24px;font-weight:900;letter-spacing:-0.5px;line-height:1.1;">
                <span style="color:#ffffff;">Rêve de </span><span style="color:#fbbf24;text-shadow:0 0 18px rgba(249,115,22,0.75);">Q</span>
              </div>
              <p style="margin:8px 0 0;color:#94a3b8;font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">Messagerie Privée Sécurisée</p>
              <div style="height:2px;width:60px;background:linear-gradient(90deg,transparent,#f59e0b,transparent);margin:16px auto 0;"></div>
            </div>
            <div style="padding:28px 24px;background-color:#0b1120;">
              <p style="font-size:1rem;font-weight:700;color:#f8fafc;margin:0 0 6px;">${safeSenderName} vous a écrit un message !</p>
              <p style="font-size:0.88rem;color:#94a3b8;margin:0 0 20px;">Ne le laissez pas sans réponse — il attend votre retour.</p>

              <div style="background:#1e293b;border-left:3px solid #f97316;border-radius:0 10px 10px 0;padding:14px 18px;margin-bottom:20px;">
                <p style="font-size:0.78rem;color:#64748b;margin:0 0 4px;font-weight:600;">${safeSenderName} - Message privé</p>
                <p style="margin:0;font-size:0.95rem;line-height:1.5;">${blurredTeaser}</p>
              </div>

              <a href="${chatLink}" style="display:block;background:linear-gradient(135deg,#f97316,#ea580c);color:#fff;font-weight:800;font-size:0.95rem;padding:14px 24px;border-radius:12px;text-decoration:none;text-align:center;margin-bottom:16px;">Voir le message &amp; Répondre</a>

              ${vipBlock}

              <p style="font-size:0.72rem;color:#475569;margin-top:24px;text-align:center;">
                Vous recevez cet email car vous êtes membre Rêve de Q.<br>
                <a href="${siteUrl}" style="color:#f97316;text-decoration:none;">Accéder à Rêve de Q</a>
              </p>
            </div>
          </div>
        `,
        category: 'MESSAGE_NOTIFICATION'
      });
    } catch (emailErr) {
      console.error('[Email Notification Error]', emailErr.message);
    }
  }

  const remaining = isVip ? 999 : Math.max(0, 2 - (sentCount + 1));

  res.status(201).json({
    message: 'Message envoyé avec succès !',
    msg: newMsg,
    sentCount: sentCount + 1,
    freeLimit: 2,
    remaining,
    isVip: !!isVip
  });
});

// Get similar videos based on shared categories/tags
app.get('/api/videos/:id/similar', (req, res) => {
  const db = loadDb();
  const video = db.videos.find(v => v.id === req.params.id);
  if (!video) {
    return res.json({ videos: [], similar: [] });
  }

  const videoCats = new Set(
    (video.categories || [video.category]).filter(Boolean).map(c => c.toLowerCase())
  );

  const approved = (db.videos || [])
    .filter(v => v.status === 'approved' && v.id !== video.id)
    .map(v => resolveVideoThumbnail(v));

  const scored = approved.map(v => {
    let score = 0;
    // Same categories: 3 pts each
    const vCats = (v.categories || [v.category]).filter(Boolean).map(c => c.toLowerCase());
    vCats.forEach(c => { if (videoCats.has(c)) score += 3; });
    // Same region: 1 pt
    if (v.region && video.region && v.region.toLowerCase() === video.region.toLowerCase()) score += 1;
    // Same author: 2 pts
    if (v.authorId && video.authorId && v.authorId === video.authorId) score += 2;
    // Popularity boost
    if ((v.views || 0) >= 10) score += 0.5;
    if ((v.likes || 0) >= 5) score += 0.5;
    return { ...v, _score: score };
  })
    .filter(v => v._score > 0)
    .sort((a, b) => b._score - a._score || new Date(b.publishedAt || b.createdAt || 0) - new Date(a.publishedAt || a.createdAt || 0))
    .slice(0, 6)
    .map(({ _score, ...v }) => v);

  // Fill remaining slots with recent videos if needed
  if (scored.length < 6) {
    const scoredIds = new Set([...scored.map(v => v.id), video.id]);
    const recent = approved
      .filter(v => !scoredIds.has(v.id))
      .sort((a, b) => new Date(b.publishedAt || b.createdAt || 0) - new Date(a.publishedAt || a.createdAt || 0))
      .slice(0, 6 - scored.length);
    scored.push(...recent);
  }

  const safeScored = scored.map(sanitizePublicVideo);
  if (!req.headers.authorization) {
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=600, stale-while-revalidate=3600');
    res.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
  }
  res.json({ videos: safeScored, similar: safeScored });
});


// Admin update video tags
app.put('/api/admin/videos/:id/tags', requireAdmin, async (req, res) => {
  const rawList = req.body.tags || req.body.categories;
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return res.status(400).json({ error: 'Veuillez spécifier au moins une catégorie/tag.' });
  }
  if (rawList.length > 5) {
    return res.status(400).json({ error: 'Vous ne pouvez pas sélectionner plus de 5 tags.' });
  }

  await syncDbFromCloud(true);
  const db = loadDb();
  const video = (db.videos || []).find(v => v.id === req.params.id);
  if (!video) {
    return res.status(404).json({ error: 'Vidéo introuvable.' });
  }

  const cleanTags = rawList.map(t => String(t).trim()).filter(Boolean);
  video.categories = cleanTags.length > 0 ? cleanTags : ['amateur'];
  video.category = video.categories[0];
  saveDb(db);
  await syncDbToCloud(db);

  addLog('Modification Tags Vidéo', `Tags de la vidéo "${video.title}" mis à jour par Admin: ${video.categories.join(', ')}`);

  res.json({
    success: true,
    message: 'Tags mis à jour avec succès.',
    video: {
      id: video.id,
      title: video.title,
      category: video.category,
      categories: video.categories
    }
  });
});

// ---------------- ADMIN ADVANCED MODERATION ROUTES (Shop Ton Partiel Style) ----------------
app.get('/api/admin/videos', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const { status, category, search } = req.query;
  const db = loadDb();
  const userById = {};
  (db.users || []).forEach(u => { if (u.id) userById[u.id] = u; });
  let list = (db.videos || []).map(v => {
    const resolved = resolveVideoThumbnail(v);
    const author = resolved.authorId ? userById[resolved.authorId] : null;
    return {
      ...resolved,
      authorAvatar: author?.avatar || resolved.authorAvatar || null
    };
  });

  if (status && status !== 'all') {
    list = list.filter(v => v.status === status);
  }
  if (category && category !== 'all') {
    list = list.filter(v => (v.categories || [v.category]).includes(category));
  }
  if (search) {
    const s = search.toLowerCase();
    list = list.filter(v => v.title.toLowerCase().includes(s) || v.authorName.toLowerCase().includes(s));
  }

  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.json({ videos: list });
});

app.post('/api/admin/videos/:id/approve', requireAdmin, async (req, res) => {
  const db = loadDb();
  const video = db.videos.find(v => v.id === req.params.id);
  if (!video) {
    return res.status(404).json({ error: 'Vidéo introuvable.' });
  }

  video.status = 'approved';
  video.publishedAt = new Date().toISOString();
  video.statusUpdatedAt = Date.now();

  // Notify author if registered user
  if (video.authorId) {
    addNotificationToUser(db, video.authorId, {
      type: 'moderation',
      message: `Votre video "${video.title.slice(0, 40)}" a ete approuvee et publiee par l'administrateur !`,
      link: `/?video=${video.id}`
    });
  }

  // Update creator badge level
  if (video.authorId) computeCreatorBadge(video.authorId, db);

  addLog('Validation Video', `Video "${video.title}" validee et publiee par Admin`);
  saveDb(db);
  const cloudSaved = await syncDbToCloud(db);
  if (!cloudSaved) {
    return res.status(500).json({ error: 'Erreur de sauvegarde cloud lors de la validation. Veuillez réessayer.' });
  }

  pingIndexNow([`${SITE_URL}${buildVideoPath(video)}`, SITE_URL, `${SITE_URL}/sitemap.xml`]);
  await Promise.race([
    notifyMembersNewVideo(db, video).catch(() => {}),
    new Promise(resolve => setTimeout(resolve, 2500))
  ]);

  const resolvedVideo = resolveVideoThumbnail(video);
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({
    message: `La video "${video.title}" a ete validee et mise en ligne !`,
    video: resolvedVideo
  });
});

app.post('/api/admin/videos/:id/toggle-daily', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  const video = db.videos.find(v => v.id === req.params.id);
  if (!video) {
    return res.status(404).json({ error: 'Vidéo introuvable.' });
  }

  video.isDailyFeatured = !video.isDailyFeatured;
  let autoPublishedOnDaily = false;
  if (video.isDailyFeatured) {
    video.featuredDate = new Date().toISOString().split('T')[0];
    // Auto-approve and publish if the video was still in pending moderation
    if (video.status === 'pending') {
      autoPublishedOnDaily = true;
      video.status = 'approved';
      if (!video.publishedAt) {
        video.publishedAt = new Date().toISOString();
      }
      if (video.authorId) {
        addNotificationToUser(db, video.authorId, {
          type: 'moderation',
          message: `Votre video "${video.title.slice(0, 40)}" a ete approuvee et selectionnee comme Video du Jour !`,
          link: `/?video=${video.id}`
        });
        computeCreatorBadge(video.authorId, db);
      }
    }
  } else {
    video.featuredDate = null;
  }

  saveDb(db);
  await syncDbToCloud(db);
  addLog('Sélection du Jour', `Vidéo "${video.title}" ${video.isDailyFeatured ? 'marquée comme Vidéo du Jour ' : 'retirée de la sélection du jour'}`);
  if (video.status === 'approved') {
    pingIndexNow([`${SITE_URL}${buildVideoPath(video)}`, SITE_URL, `${SITE_URL}/sitemap.xml`]);
  }
  if (autoPublishedOnDaily) {
    await Promise.race([
      notifyMembersNewVideo(db, video).catch(() => {}),
      new Promise(resolve => setTimeout(resolve, 6000))
    ]);
  }

  res.json({
    message: video.isDailyFeatured 
      ? ` "${video.title}" a été ajoutée à la Sélection du Jour !` 
      : `"${video.title}" a été retirée de la Sélection du Jour.`,
    isDailyFeatured: video.isDailyFeatured,
    video
  });
});

// Admin Batch Re-encode All Bunny Stream Videos to Burn Watermark into Video Files
app.post('/api/admin/videos/reencode-all', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  const libraryId = (process.env.BUNNY_STREAM_LIBRARY_ID || '').trim();
  const apiKey = (process.env.BUNNY_STREAM_API_KEY || '').trim();

  if (!libraryId || !apiKey) {
    return res.status(400).json({ error: 'Configuration Bunny Stream manquante sur le serveur.' });
  }

  const bunnyVideos = (db.videos || []).filter(v => v.bunnyVideoId);
  if (bunnyVideos.length === 0) {
    return res.status(400).json({ error: 'Aucune vidéo Bunny Stream à ré-encoder.' });
  }

  let triggered = 0;
  for (const v of bunnyVideos) {
    try {
      const resp = await fetch(`https://video.bunnycdn.com/library/${encodeURIComponent(libraryId)}/videos/${encodeURIComponent(v.bunnyVideoId)}/reencode`, {
        method: 'POST',
        headers: {
          'AccessKey': apiKey,
          'Accept': 'application/json'
        }
      });
      if (resp.ok) triggered++;
    } catch (e) {}
  }

  addLog('Filigrane Bunny Stream', `Ré-encodage avec filigrane lancé sur ${triggered}/${bunnyVideos.length} vidéos.`);
  res.json({
    success: true,
    triggered,
    total: bunnyVideos.length,
    message: `Ré-encodage avec filigrane lancé sur ${triggered} vidéos Bunny Stream.`
  });
});

// Admin Delete Video (POST /reject and DELETE /)
app.post('/api/admin/videos/:id/reject', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  const videoId = req.params.id;
  const index = (db.videos || []).findIndex(v => v.id === videoId);
  if (index === -1) {
    return res.status(404).json({ error: 'Vidéo introuvable.' });
  }

  const removed = db.videos.splice(index, 1)[0];
  if (!Array.isArray(db.deletedVideoIds)) db.deletedVideoIds = [];
  if (removed && removed.id && !db.deletedVideoIds.includes(removed.id)) db.deletedVideoIds.push(removed.id);
  
  // Remove comments associated with this video
  db.comments = (db.comments || []).filter(c => c.videoId !== videoId);

  // Remove from favorites of all users
  (db.users || []).forEach(u => {
    if (Array.isArray(u.favorites)) {
      u.favorites = u.favorites.filter(fId => fId !== videoId);
    }
  });

  saveDb(db);
  await syncDbToCloud(db);

  addLog('Suppression Vidéo Admin', `Vidéo "${removed.title}" supprimée définitivement par Admin`);

  res.json({
    success: true,
    message: `La vidéo "${removed.title}" a été supprimée définitivement.`
  });
});

app.delete('/api/admin/videos/:id', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  const videoId = req.params.id;
  const index = (db.videos || []).findIndex(v => v.id === videoId);
  if (index === -1) {
    return res.status(404).json({ error: 'Vidéo introuvable.' });
  }

  const removed = db.videos.splice(index, 1)[0];
  if (!Array.isArray(db.deletedVideoIds)) db.deletedVideoIds = [];
  if (removed && removed.id && !db.deletedVideoIds.includes(removed.id)) db.deletedVideoIds.push(removed.id);
  db.comments = (db.comments || []).filter(c => c.videoId !== videoId);
  (db.users || []).forEach(u => {
    if (Array.isArray(u.favorites)) {
      u.favorites = u.favorites.filter(fId => fId !== videoId);
    }
  });

  saveDb(db);
  await syncDbToCloud(db);

  // Clean up Bunny Stream video if applicable
  if (removed.bunnyVideoId) {
    const libraryId = (process.env.BUNNY_STREAM_LIBRARY_ID || '').trim();
    const apiKey = (process.env.BUNNY_STREAM_API_KEY || '').trim();
    if (libraryId && apiKey) {
      fetch(`https://video.bunnycdn.com/library/${libraryId}/videos/${removed.bunnyVideoId}`, {
        method: 'DELETE',
        headers: { 'AccessKey': apiKey }
      }).catch(err => console.error('[Bunny Delete Error]:', err));
    }
  }

  addLog('Suppression Vidéo Admin', `Vidéo "${removed.title}" supprimée définitivement par Admin`);

  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({
    success: true,
    message: `La vidéo "${removed.title}" a été supprimée définitivement.`
  });
});

app.put('/api/admin/videos/:id', requireAdmin, async (req, res) => {
  const { title, description, category, categories, thumbnail, isVipExclusive, vipPreviewStart, vipPreviewDuration } = req.body;
  await syncDbFromCloud(true);
  const db = loadDb();
  const video = db.videos.find(v => v.id === req.params.id);
  if (!video) {
    return res.status(404).json({ error: 'Video introuvable.' });
  }

  if (title) video.title = title.trim();
  if (description !== undefined) video.description = description.trim();
  
  if (isVipExclusive !== undefined) {
    video.isVipExclusive = Boolean(isVipExclusive);
  }
  if (vipPreviewStart !== undefined) {
    video.vipPreviewStart = Math.max(0, parseInt(vipPreviewStart, 10) || 0);
  }
  if (vipPreviewDuration !== undefined) {
    video.vipPreviewDuration = Math.max(5, parseInt(vipPreviewDuration, 10) || 15);
  }
  
  if (Array.isArray(categories) && categories.length > 0) {
    video.categories = categories;
    video.category = categories[0];
  } else if (category) {
    video.category = category;
    if (!video.categories || video.categories.length === 0) {
      video.categories = [category];
    }
  }

  // Process and save thumbnail captured or uploaded by admin
  if (thumbnail && typeof thumbnail === 'string') {
    if (thumbnail.startsWith('data:image')) {
      if (!validateSafeBase64Image(thumbnail, 2 * 1024 * 1024)) {
        return res.status(400).json({ error: 'Format ou taille de miniature invalide (JPG, PNG ou WebP, 2 Mo max).' });
      }
      try {
        let savedThumbUrl = null;
        if (video.bunnyVideoId) {
          savedThumbUrl = await uploadThumbnailToBunnyStream(video.bunnyVideoId, thumbnail);
        }
        if (!savedThumbUrl) {
          const thumbFilename = `thumb_admin_${video.id}_${Date.now()}`;
          savedThumbUrl = await uploadBase64ToSupabaseStorage('thumbnails', thumbnail, thumbFilename);
          if (savedThumbUrl && video.bunnyVideoId) {
            const libraryId = (process.env.BUNNY_STREAM_LIBRARY_ID || '').trim();
            const apiKey = (process.env.BUNNY_STREAM_API_KEY || '').trim();
            if (libraryId && apiKey) {
              fetch(`https://video.bunnycdn.com/library/${libraryId}/videos/${video.bunnyVideoId}/thumbnail?thumbnailUrl=${encodeURIComponent(savedThumbUrl)}`, {
                method: 'POST',
                headers: { 'AccessKey': apiKey }
              }).catch(err => console.error('[Bunny Set Thumbnail Error]:', err));
            }
          }
        }
        if (savedThumbUrl) {
          video.thumbnail = savedThumbUrl;
        } else if (validateSafeBase64Image(thumbnail, 350 * 1024)) {
          // Persistent fallback when Bunny CDN thumbnail is unavailable (e.g. video not yet transcoded)
          video.thumbnail = thumbnail;
        } else {
          return res.status(400).json({ error: 'Impossible d\'enregistrer cette miniature (image trop lourde pour le mode de secours, compressez-la sous 350 Ko).' });
        }
      } catch (e) {
        console.error('Error saving base64 thumbnail:', e);
        return res.status(500).json({ error: 'Erreur serveur lors de l\'enregistrement de la miniature.' });
      }
    } else if (thumbnail.trim() && !thumbnail.trim().startsWith('/uploads/') && isSafeHttpOrUploadUrl(thumbnail.trim())) {
      video.thumbnail = thumbnail.trim();
    }
  }

  video.updatedAt = new Date().toISOString();
  saveDb(db);
  await syncDbToCloud(db);
  addLog('Modification Vidéo', `Métadonnées et miniature de "${video.title}" mises à jour par Admin`);

  const resolvedVideo = resolveVideoThumbnail(video);
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({ message: 'Vidéo et miniature mises à jour avec succès !', video: resolvedVideo });
});

// ---------------- CONTENT ABUSE REPORTS (SIGNALEMENTS DE CONTENU ABUSIF / DMCA) ----------------
app.post('/api/reports/submit', async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(reportAttempts, clientIp, 5, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de signalements envoyés. Veuillez réessayer dans ${limitCheck.remaining} minute(s).`
    });
  }
  recordIpAttempt(reportAttempts, clientIp, 5, 15 * 60 * 1000);

  const { fullName, email, videoUrl, videoTitle, reason, details, signature } = req.body;
  if (!fullName || !email || !reason || !signature) {
    return res.status(400).json({ error: 'Veuillez remplir tous les champs obligatoires (*).' });
  }

  await syncDbFromCloud();
  const db = loadDb();
  db.reports = db.reports || [];

  const newReport = {
    id: 'rep_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    fullName: fullName.trim(),
    email: email.trim(),
    videoUrl: (videoUrl || '').trim(),
    videoTitle: (videoTitle || '').trim(),
    reason: reason.trim(),
    details: (details || '').trim(),
    signature: signature.trim(),
    status: 'pending', // pending, resolved, dismissed
    createdAt: new Date().toISOString()
  };

  db.reports.unshift(newReport);
  saveDb(db);
  await syncDbToCloud(db);

  addLog('Signalement Abus', `Signalement recu pour "${newReport.videoTitle || newReport.videoUrl}" (Motif : ${newReport.reason}) par ${newReport.fullName}`);

  // Send alert email to Admin
  try {
    await sendRobustEmail({
      to: 'ia.project.pro2k26@gmail.com',
      subject: `Nouveau Signalement : ${newReport.reason} - Rêve de Q`,
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:0 auto;background:#0f172a;color:#f8fafc;border-radius:12px;overflow:hidden;border:1px solid #334155;">
          <div style="background:linear-gradient(135deg,#ef4444,#b91c1c);padding:24px;text-align:center;">
            <h1 style="margin:0;color:#fff;font-size:22px;font-weight:800;">Nouveau Signalement Recu</h1>
          </div>
          <div style="padding:24px;">
            <p><strong>Signaleur :</strong> ${escapeHtmlServer(newReport.fullName)} (${escapeHtmlServer(newReport.email)})</p>
            <p><strong>Motif :</strong> ${escapeHtmlServer(newReport.reason)}</p>
            <p><strong>Video / URL :</strong> <a href="${escapeHtmlServer(isSafeHttpOrUploadUrl(newReport.videoUrl) ? newReport.videoUrl : SITE_URL)}" style="color:#f97316;">${escapeHtmlServer(newReport.videoUrl || 'Lien fourni')}</a></p>
            <p><strong>Details :</strong> ${escapeHtmlServer(newReport.details || 'Aucun detail supplementaire')}</p>
            <p><strong>Signature :</strong> ${escapeHtmlServer(newReport.signature)}</p>
            <p style="margin-top:20px;font-size:13px;color:#94a3b8;">Consultez votre Espace Administrateur pour traiter ce signalement.</p>
          </div>
        </div>
      `,
      category: 'REPORT'
    });
  } catch (e) {
    console.error('Error sending report email notification', e);
  }

  res.status(201).json({
    message: 'Votre signalement a ete enregistre avec succes et transmis a notre equipe de moderation. Il sera traite sous 24h a 48h.',
    report: newReport
  });
});


// ---------------- CONTACT FORM MESSAGES & REAL EMAIL NOTIFICATION ----------------
app.post('/api/contact/submit', async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(contactAttempts, clientIp, 5, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({
      error: `Trop de messages envoyes. Veuillez patienter ${limitCheck.remaining} minute(s) avant de renvoyer un message.`
    });
  }
  recordIpAttempt(contactAttempts, clientIp, 5, 15 * 60 * 1000);

  const { name, email, subject, message, website } = req.body;
  if (website && String(website).trim().length > 0) {
    // Honeypot triggered by automated bot
    return res.json({ success: true, message: 'Message envoyé.' });
  }
  if (!name || !email || !subject || !message) {
    return res.status(400).json({ error: 'Veuillez remplir tous les champs obligatoires (*).' });
  }

  const lowerEmail = String(email).trim().toLowerCase();
  const lowerMsg = String(message).toLowerCase();
  const hasExternalUrl = /(https?:\/\/(?!([a-z0-9-]+\.)?revedeq\.fr)|www\.)/i.test(String(message)) || /(https?:\/\/|www\.)/i.test(String(subject));
  if (
    hasExternalUrl ||
    lowerEmail.endsWith('@probox.my.id') ||
    /unpartage\.online|onpartage\.online/i.test(lowerMsg)
  ) {
    return res.status(400).json({ error: 'Les liens externes et messages automatisés ne sont pas autorisés dans le formulaire de contact.' });
  }

  const db = loadDb();
  db.contactMessages = db.contactMessages || [];

  const newContact = {
    id: 'contact_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    name: name.trim(),
    email: email.trim(),
    subject: subject.trim(),
    message: message.trim(),
    read: false,
    replied: false,
    createdAt: new Date().toISOString()
  };

  db.contactMessages.unshift(newContact);

  // Notify admin in-app
  const adminUser = (db.users || []).find(u => u.role === 'admin' || (u.email && u.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') || (u.username && u.username.toLowerCase() === 'administrateur'));
  if (adminUser) {
    addNotificationToUser(db, adminUser.id, {
      type: 'contact',
      message: `Nouveau message de contact de ${newContact.name} (${newContact.subject})`,
      link: '/admin'
    });
  }

  saveDb(db);
  await syncDbToCloud(db);

  addLog('Contact', `Nouveau message de ${newContact.name} (${newContact.email}) - Objet: ${newContact.subject}`);

  const adminRecipients = ['ia.project.pro2k26@gmail.com'];
  const officialSender = process.env.SMTP_FROM || process.env.SMTP_USER || 'support@revedeq.fr';
  if (!adminRecipients.includes(officialSender)) {
    adminRecipients.push(officialSender);
  }

  // 1. Send direct notification email to Admin
  const adminContactHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #0f172a; color: #f8fafc; border-radius: 12px; overflow: hidden; border: 1px solid #334155;">
      <div style="background: linear-gradient(135deg, #f97316 0%, #ea580c 100%); padding: 30px 24px; text-align: center;">
        <h1 style="margin: 0; color: #ffffff; font-size: 28px; font-weight: 800; letter-spacing: -0.5px;">Rêve de <span style="color: #0f172a; background: #ffffff; padding: 2px 8px; border-radius: 6px; margin-left: 4px;">Q</span></h1>
        <p style="margin: 8px 0 0; color: rgba(255,255,255,0.95); font-size: 14px; font-weight: 600;">Tes rêves, tes délires.</p>
        <div style="display: inline-block; margin-top: 12px; background: rgba(15, 23, 42, 0.4); padding: 4px 14px; border-radius: 999px; font-size: 12px; font-weight: 700; color: #ffffff; text-transform: uppercase;">
          Nouveau message de contact reçu
        </div>
      </div>
      <div style="padding: 28px 24px; line-height: 1.6;">
        <p style="margin: 0 0 10px 0;"><strong style="color:#f97316;">Expéditeur :</strong> ${escapeHtmlServer(newContact.name)} (<a href="mailto:${encodeURIComponent(newContact.email)}" style="color:#38bdf8;">${escapeHtmlServer(newContact.email)}</a>)</p>
        <p style="margin: 0 0 16px 0;"><strong style="color:#f97316;">Objet :</strong> ${escapeHtmlServer(newContact.subject)}</p>
        <div style="background: #1e293b; border-radius: 8px; padding: 18px; border: 1px solid #334155; margin-bottom: 22px;">
          <strong style="color:#cbd5e1; font-size:13px; display:block; margin-bottom:8px;">Message du visiteur :</strong>
          <p style="color: #f8fafc; font-size: 14px; margin: 0; white-space: pre-wrap;">${escapeHtmlServer(newContact.message)}</p>
        </div>
        <div style="text-align: center; margin-top: 25px;">
          <a href="${SITE_URL}/#admin" style="background-color: #f97316; color: #ffffff; text-decoration: none; padding: 13px 26px; border-radius: 8px; font-weight: 700; font-size: 14px; display: inline-block;">
            Accéder à l'Espace Admin pour Répondre
          </a>
        </div>
        <p style="color: #94a3b8; font-size: 12px; border-top: 1px solid #334155; padding-top: 18px; margin-top: 25px; margin-bottom: 0;">
          Ce message est également archivé dans votre onglet <strong>Administration &gt; Messages</strong> sur le site.
        </p>
      </div>
    </div>
  `;
  const adminContactText = `Nouveau message de contact Rêve de Q\n\nDe : ${newContact.name} (${newContact.email})\nObjet : ${newContact.subject}\n\nMessage :\n${newContact.message}\n\nRépondre dans l'administration : ${SITE_URL}/#admin`;

  for (const adminTo of adminRecipients) {
    try {
      await sendRobustEmail({
        to: adminTo,
        replyTo: newContact.email,
        subject: `[Rêve de Q Contact] ${newContact.subject} (de ${newContact.name})`,
        html: adminContactHtml,
        text: adminContactText,
        category: 'CONTACT_ADMIN'
      });
    } catch (e) {}
  }

  // 2. Send automatic confirmation email to the user with full Rêve de Q branding
  try {
    const confirmationTpl = generateEmailTemplate('contact_confirmation', {
      username: newContact.name,
      toEmail: newContact.email,
      contactSubject: newContact.subject,
      originalMessage: newContact.message
    });
    await sendRobustEmail({
      to: newContact.email,
      subject: confirmationTpl.subject,
      html: confirmationTpl.html,
      text: confirmationTpl.text,
      category: 'CONTACT_CONFIRM'
    });
  } catch (e) {}

  res.status(201).json({
    message: 'Votre message a été envoyé avec succès ! Notre équipe a été notifiée par e-mail.',
    contact: newContact
  });
});

// ---------------- ADMIN REPORTS (SIGNALEMENTS) ----------------
app.get('/api/admin/reports', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.json({ reports: db.reports || [] });
});

app.delete('/api/admin/reports/:id', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  const repId = req.params.id;
  db.reports = (db.reports || []).filter(r => r.id !== repId);
  saveDb(db);
  await syncDbToCloud(db);

  addLog('Suppression Signalement', `Signalement #${repId} supprimé définitivement par Admin`);
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({ success: true, message: 'Signalement supprimé définitivement.', reports: db.reports });
});

// Purger tous les signalements
app.delete('/api/admin/reports', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  const count = (db.reports || []).length;
  db.reports = [];
  saveDb(db);
  await syncDbToCloud(db);

  addLog('Purger Signalements', `${count} signalement(s) purgé(s) par Admin`);
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({ success: true, message: 'Tous les signalements ont été supprimés.', reports: [] });
});

app.post('/api/admin/reports/:id/resolve', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  db.reports = db.reports || [];
  const rep = db.reports.find(r => r.id === req.params.id);
  if (!rep) return res.status(404).json({ error: 'Signalement introuvable.' });

  if (deletedVideo && deletedVideo.id) {
    if (!Array.isArray(db.deletedVideoIds)) db.deletedVideoIds = [];
    if (!db.deletedVideoIds.includes(deletedVideo.id)) db.deletedVideoIds.push(deletedVideo.id);
  }

  rep.status = 'resolved';
  rep.resolvedAt = new Date().toISOString();
  saveDb(db);
  await syncDbToCloud(db);

  addLog('Signalement Traite', `Signalement #${rep.id} marque comme resolu par Admin`);
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({ message: 'Signalement marque comme traite.', report: rep });
});

app.post('/api/admin/reports/:id/delete-video', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  db.reports = db.reports || [];
  const rep = db.reports.find(r => r.id === req.params.id);
  if (!rep) return res.status(404).json({ error: 'Signalement introuvable.' });

  // Try to find video by ID in videoUrl
  const videoIdMatch = (rep.videoUrl || '').match(/vid_[a-zA-Z0-9_-]+/);
  let deletedVideo = null;
  if (videoIdMatch) {
    const vId = videoIdMatch[0];
    const idx = (db.videos || []).findIndex(v => v.id === vId);
    if (idx !== -1) {
      deletedVideo = db.videos.splice(idx, 1)[0];
    }
  } else if (rep.videoTitle) {
    const idx = (db.videos || []).findIndex(v => (v.title || '').toLowerCase() === rep.videoTitle.toLowerCase());
    if (idx !== -1) {
      deletedVideo = db.videos.splice(idx, 1)[0];
    }
  }

  if (deletedVideo && deletedVideo.id) {
    if (!Array.isArray(db.deletedVideoIds)) db.deletedVideoIds = [];
    if (!db.deletedVideoIds.includes(deletedVideo.id)) db.deletedVideoIds.push(deletedVideo.id);
  }

  rep.status = 'resolved';
  rep.resolvedAt = new Date().toISOString();
  rep.actionTaken = deletedVideo ? `Video "${deletedVideo.title}" supprimee.` : 'Video supprimee.';

  saveDb(db);
  await syncDbToCloud(db);

  addLog('Suppression Video Signalement', `Video supprimee suite au signalement #${rep.id} (${rep.reason})`);
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({ message: 'Video supprimee et signalement resolu.', report: rep, deleted: !!deletedVideo });
});

app.post('/api/admin/reports/:id/dismiss', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  db.reports = db.reports || [];
  const rep = db.reports.find(r => r.id === req.params.id);
  if (!rep) return res.status(404).json({ error: 'Signalement introuvable.' });

  rep.status = 'dismissed';
  rep.resolvedAt = new Date().toISOString();
  saveDb(db);
  await syncDbToCloud(db);

  addLog('Signalement Classe', `Signalement #${rep.id} classe sans suite.`);
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({ message: 'Signalement classe sans suite.', report: rep });
});

// ---------------- ADMIN CONTACT MESSAGES ----------------
app.get('/api/admin/messages', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.json({ messages: db.contactMessages || [] });
});

app.delete('/api/admin/messages/:id', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  const targetId = req.params.id;
  const targetMsg = (db.contactMessages || []).find(m => m.id === targetId);
  db.contactMessages = (db.contactMessages || []).filter(m => m.id !== targetId);
  if (targetMsg) {
    addLog('Suppression Message', `Message de "${targetMsg.name}" (${targetMsg.email}) supprimé par Admin`);
  }
  saveDb(db);
  await syncDbToCloud(db);
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({ success: true, message: 'Message supprimé avec succès.', messages: db.contactMessages });
});

// Purger tous les messages de contact
app.delete('/api/admin/messages', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true);
  const db = loadDb();
  const count = (db.contactMessages || []).length;
  db.contactMessages = [];
  saveDb(db);
  await syncDbToCloud(db);
  addLog('Purger Messages', `${count} message(s) supprimé(s) par Admin`);
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({ success: true, message: 'Tous les messages ont été supprimés.', messages: [] });
});

// Purger l'historique des logs admin
app.delete('/api/admin/logs', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const count = (db.logs || []).length;
  db.logs = [
    {
      id: 'log_' + Date.now(),
      action: 'Historique Réinitialisé',
      details: `Historique purgé par ${req.user.username} (${count} entrée(s) archivée(s)).`,
      date: new Date().toISOString()
    }
  ];
  saveDb(db);
  await syncDbToCloud(db);
  res.json({ success: true, message: 'Historique des logs réinitialisé.' });
});

app.post('/api/admin/messages/:id/reply', requireAdmin, async (req, res) => {
  const { replySubject, replyText } = req.body;
  if (!replyText || !replyText.trim()) {
    return res.status(400).json({ error: 'Veuillez saisir votre message de réponse.' });
  }

  await syncDbFromCloud();
  const db = loadDb();
  db.contactMessages = db.contactMessages || [];
  const msg = db.contactMessages.find(m => m.id === req.params.id);
  if (!msg) return res.status(404).json({ error: 'Message introuvable.' });

  const subject = (replySubject && replySubject.trim()) || `Re: ${msg.subject || 'Votre message sur Rêve de Q'}`;

  const template = generateEmailTemplate('contact_reply', {
    username: msg.name || 'Membre',
    toEmail: msg.email,
    subject: subject,
    replyText: replyText.trim(),
    originalMessage: msg.message
  });

  const officialSender = process.env.SMTP_FROM || process.env.SMTP_USER || 'support@revedeq.fr';

  // Send real email to the user with full official brand codes
  try {
    await sendRobustEmail({
      to: msg.email,
      from: `"Rêve de Q Support" <${officialSender}>`,
      replyTo: officialSender,
      subject: template.subject,
      html: template.html,
      text: template.text,
      category: 'CONTACT_REPLY'
    });
  } catch (err) {
    console.error('Error sending contact reply email', err);
    return res.status(500).json({ error: "Échec de l'envoi de l'e-mail. Vérifiez la configuration SMTP." });
  }

  msg.read = true;
  msg.replied = true;
  msg.repliedAt = new Date().toISOString();
  msg.lastReplyText = replyText.trim();
  msg.lastReplySubject = subject;

  saveDb(db);
  await syncDbToCloud(db);

  addLog('Réponse Contact', `Réponse envoyée à ${msg.email} (Sujet: ${subject}) par Admin`);

  res.json({ success: true, message: `Réponse envoyée avec succès à ${msg.email}`, messageRecord: msg });
});

// Marquer un message de contact comme lu
app.post('/api/admin/messages/:id/read', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const msg = (db.contactMessages || []).find(m => m.id === req.params.id);
  if (msg) {
    msg.read = true;
    saveDb(db);
    await syncDbToCloud(db);
  }
  res.json({ success: true });
});



// ---------------- ADMIN REVIEWS & RATINGS ----------------
app.get('/api/admin/reviews', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const reviews = [];
  (db.videos || []).forEach(v => {
    (v.comments || []).forEach(c => {
      reviews.push({
        ...c,
        videoId: v.id,
        videoTitle: v.title,
        videoThumbnail: v.thumbnail,
        authorName: v.authorName
      });
    });
  });
  reviews.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  res.json({ reviews });
});

app.delete('/api/admin/reviews/:videoId/:commentId', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const video = (db.videos || []).find(v => v.id === req.params.videoId);
  if (video && video.comments) {
    video.comments = video.comments.filter(c => c.id !== req.params.commentId);
    saveDb(db);
    await syncDbToCloud(db);
  }
  res.json({ message: 'Commentaire supprime avec succes.' });
});


// Admin Users Management
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const safeUsers = db.users.map(({ passwordHash, ...u }) => u);
  res.json({ users: safeUsers });
});

app.post('/api/admin/users/:id/toggle-vip', requireAdmin, async (req, res) => {
  await syncDbFromCloud();
  const db = loadDb();
  const user = db.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });

  user.isVip = !user.isVip;
  if (user.isVip) {
    const expiry = new Date();
    expiry.setFullYear(expiry.getFullYear() + 1);
    user.vipExpiry = expiry.toISOString().split('T')[0];
  } else {
    user.vipExpiry = null;
  }

  db.videos.forEach(v => {
    if (v.authorId === user.id) v.isVipAuthor = user.isVip;
  });

  saveDb(db);
  await syncDbToCloud(db);
  addLog('Gestion VIP', `Statut VIP de ${user.username} défini à ${user.isVip ? 'ACTIF' : 'INACTIF'}`);

  const { passwordHash: _, ...userSafe } = user;
  res.json({ message: `Statut VIP mis à jour pour ${user.username}`, user: userSafe });
});

// Admin Delete User
app.delete('/api/admin/users/:id', requireAdmin, async (req, res) => {
  const userId = req.params.id;
  await syncDbFromCloud(true);
  const db = loadDb();
  const targetUser = db.users.find(u => u.id === userId);
  if (!targetUser) {
    return res.status(404).json({ error: 'Utilisateur introuvable.' });
  }

  const isAdminUser = (targetUser.role === 'admin') || 
                      (targetUser.email && targetUser.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') ||
                      (targetUser.username && targetUser.username.toLowerCase() === 'administrateur');
  if (isAdminUser) {
    return res.status(403).json({ error: 'Impossible de supprimer le compte administrateur.' });
  }

  const targetEmail = (targetUser.email || '').trim().toLowerCase();
  db.users = db.users.filter(u => u.id !== userId && (!targetEmail || !u.email || u.email.trim().toLowerCase() !== targetEmail));
  
  // Retain published videos in catalog with anonymized author references as per CGU
  let adminRetainedCount = 0;
  (db.videos || []).forEach(v => {
    const isAuthor = v.authorId === userId || (targetEmail && v.authorEmail && v.authorEmail.toLowerCase() === targetEmail);
    if (isAuthor) {
      v.authorId = null;
      v.authorEmail = null;
      adminRetainedCount += 1;
    }
  });

  // Purge private messages of deleted user so a future user with the same username cannot read them
  const targetUsernameLower = (targetUser.username || '').trim().toLowerCase();
  if (Array.isArray(db.messages)) {
    db.messages = db.messages.filter(m => {
      if (m.senderId === userId || m.recipientId === userId) return false;
      if (!m.senderId && m.senderName && m.senderName.trim().toLowerCase() === targetUsernameLower) return false;
      if (!m.recipientId && m.recipientName && m.recipientName.trim().toLowerCase() === targetUsernameLower) return false;
      return true;
    });
  }

  saveDb(db);
  await syncDbToCloud(db);

  addLog('Suppression Utilisateur Admin', `Utilisateur supprime par admin: ${targetUser.username} (${targetUser.email}). ${adminRetainedCount} video(s) conservees en ligne.`);
  res.json({ success: true, message: 'Utilisateur supprime definitivement.' });
});

app.get('/api/admin/stats', requireAdmin, async (req, res) => {
  try {
    await syncDbFromCloud();
    const db = loadDb();

    const videos = Array.isArray(db.videos) ? db.videos : [];
    const users = Array.isArray(db.users) ? db.users : [];
    const categories = Array.isArray(db.categories) ? db.categories : [];
    const reports = Array.isArray(db.reports) ? db.reports : [];
    const contactMessages = Array.isArray(db.contactMessages) ? db.contactMessages : [];

    const totalViews = videos.reduce((acc, v) => acc + (v.views || 0), 0);
    const totalLikes = videos.reduce((acc, v) => acc + (v.likes || 0), 0);
    const totalVips = users.filter(u => u.isVip).length;
    const pendingReports = reports.filter(r => r.status === 'pending').length;
    const totalReports = reports.length;
    const pendingCategories = categories.filter(c => c.status === 'pending').length;
    const totalMessages = contactMessages.length;
    const unreadMessages = contactMessages.filter(m => !m.read && !m.replied).length;
    const totalComments = videos.reduce((acc, v) => acc + (Array.isArray(v.comments) ? v.comments.length : 0), 0);
    const approvedCategories = categories.filter(c => c.status !== 'pending').length;

    res.json({
      totalUsers: users.length,
      totalVideos: videos.length,
      approvedVideos: videos.filter(v => v.status === 'approved').length,
      pendingVideos: videos.filter(v => v.status === 'pending').length,
      totalCategories: categories.length,
      approvedCategories,
      pendingCategories,
      totalViews,
      totalLikes,
      totalVips,
      pendingReports,
      totalReports,
      totalMessages,
      unreadMessages,
      totalComments,
      logs: db.logs || []
    });
  } catch (err) {
    console.error('Error fetching admin stats:', err);
    res.status(500).json({ error: 'Erreur lors du calcul des statistiques administratives.' });
  }
});


// ---------------- ADMIN EMAIL TEST & PREVIEW SUITE ----------------
app.get('/api/admin/email-templates', requireAdmin, (req, res) => {
  const templates = [
    {
      key: 'welcome',
      title: 'Bienvenue & Inscription',
      description: 'Envoyé automatiquement à chaque nouvel utilisateur dès la création de son compte.',
      subject: 'Bienvenue sur Rêve de Q - Votre compte a été créé avec succès'
    },
    {
      key: 'reset_pwd',
      title: 'Mot de passe oublié (Code 6 chiffres)',
      description: 'Envoyé lorsqu\'un utilisateur demande la réinitialisation de son mot de passe.',
      subject: 'Réinitialisation de votre mot de passe Rêve de Q'
    },
    {
      key: 'video_approved',
      title: 'Vidéo validée & publiée',
      description: 'Notification au créateur confirmant que sa vidéo a été approuvée par la modération.',
      subject: 'Votre vidéo a été validée et publiée sur Rêve de Q'
    },
    {
      key: 'new_video_alert',
      title: 'Alerte nouvelle vidéo (Membres)',
      description: 'Envoyé aux membres inscrits lorsqu\'une nouvelle vidéo est publiée ("Va vite découvrir cette nouvelle vidéo").',
      subject: 'Nouvelle vidéo sur Rêve de Q'
    },
    {
      key: 'video_rejected',
      title: 'Vidéo refusée (motif modération)',
      description: 'Notification au créateur expliquant le motif de rejet de sa vidéo.',
      subject: 'Notification de modération - Votre vidéo sur Rêve de Q'
    },
    {
      key: 'vip_activated',
      title: 'Abonnement VIP activé (9,99€)',
      description: 'Confirmation officielle de l\'activation du Pass VIP après paiement.',
      subject: 'Confirmation d\'adhésion - Votre Pass VIP Rêve de Q est actif'
    },
    {
      key: 'account_deleted',
      title: 'Suppression définitive de compte (RGPD)',
      description: 'Confirmation officielle de suppression de compte et de l\'ensemble des données.',
      subject: 'Confirmation de suppression définitive de votre compte - Rêve de Q'
    },
    {
      key: 'new_message',
      title: 'Nouveau message privé reçu',
      description: 'Notification par e-mail lors de la réception d\'un message dans la boîte privée.',
      subject: 'Nouveau message privé reçu sur Rêve de Q'
    },
    {
      key: 'report_received',
      title: 'Signalement pris en compte (Takedown)',
      description: 'Accusé de réception officiel suite à un signalement de contenu par un utilisateur.',
      subject: 'Prise en charge de votre signalement Rêve de Q'
    },
    {
      key: 'contact_reply',
      title: 'Réponse officielle du Support',
      description: 'Réponse administrative directe avec mise en page Rêve de Q et citation.',
      subject: 'Réponse de Rêve de Q Support'
    },
    {
      key: 'custom_announcement',
      title: 'Annonce officielle / Message personnalisé',
      description: 'Communication officielle avec objet, contenu et bouton d\'action libres.',
      subject: 'Communication officielle - Rêve de Q'
    }
  ];

  res.json({ templates });
});

// Endpoint: Live preview of an email template
app.post('/api/admin/email-preview', requireAdmin, (req, res) => {
  const {
    templateKey = 'welcome',
    toEmail = 'ia.project.pro2k26@gmail.com',
    username,
    customSubject,
    customMessage,
    heading,
    videoTitle = 'Vortex Électronique (Exemple)',
    videoCategory = 'Electronique',
    reason = 'Qualité audio insuffisante ou doublon dans la thématique.',
    callToActionText = 'Découvrir les nouveautés',
    callToActionUrl
  } = req.body;

  try {
    const db = loadDb();
    const existingUser = (db.users || []).find(u => u.email && u.email.toLowerCase() === (toEmail || '').trim().toLowerCase());
    const finalUsername = (username && username.trim() && username !== 'Alexandre' && username !== 'Membre')
      ? username.trim()
      : (existingUser ? existingUser.username : (req.user?.username || 'Membre'));

    const template = generateEmailTemplate(templateKey, {
      username: finalUsername,
      toEmail: toEmail || 'contact@revedeq.fr',
      subject: customSubject,
      customMessage: customMessage,
      heading: heading,
      videoTitle: videoTitle,
      videoCategory: videoCategory,
      reason: reason,
      senderName: 'Rêve de Q Support',
      messagePreview: customMessage || 'Bonjour, voici un aperçu de message officiel.',
      replyText: customMessage || 'Bonjour, nous faisons suite à votre demande.',
      originalMessage: 'Ceci est un exemple de message reçu de la part du visiteur.',
      code: '849201',
      reportId: 'SIG-48201',
      reportReason: 'Demande de vérification',
      callToActionText: callToActionText,
      callToActionUrl: callToActionUrl
    });

    res.json({
      success: true,
      resolvedUsername: finalUsername,
      template: {
        key: templateKey,
        name: template.name,
        subject: customSubject || template.subject,
        html: template.html,
        text: template.text
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de la génération de l\'aperçu.' });
  }
});

// Endpoint: Send a single custom or suggested email from support@revedeq.fr
app.post('/api/admin/send-single-email', requireAdmin, async (req, res) => {
  const {
    templateKey = 'welcome',
    toEmail,
    username,
    customSubject,
    customMessage,
    heading,
    videoTitle,
    videoCategory,
    reason,
    callToActionText,
    callToActionUrl
  } = req.body;

  if (!toEmail || !toEmail.trim() || !toEmail.includes('@')) {
    return res.status(400).json({ error: 'Veuillez saisir une adresse e-mail de destination valide.' });
  }

  try {
    const db = loadDb();
    const existingUser = (db.users || []).find(u => u.email && u.email.toLowerCase() === toEmail.trim().toLowerCase());
    const finalUsername = (username && username.trim() && username !== 'Alexandre' && username !== 'Membre')
      ? username.trim()
      : (existingUser ? existingUser.username : (req.user?.username || 'Membre'));

    const template = generateEmailTemplate(templateKey, {
      username: finalUsername,
      toEmail: toEmail.trim(),
      subject: customSubject ? customSubject.trim() : undefined,
      customMessage: customMessage,
      heading: heading,
      videoTitle: videoTitle || 'Vortex Électronique (Exemple)',
      videoCategory: videoCategory || 'Général',
      reason: reason || 'Non-respect des critères de qualité.',
      senderName: 'Rêve de Q Support',
      messagePreview: customMessage,
      replyText: customMessage,
      originalMessage: 'Demande soumise à l\'administration.',
      code: Math.floor(100000 + Math.random() * 900000).toString(),
      reportId: 'SIG-' + Math.floor(10000 + Math.random() * 90000),
      reportReason: reason || 'Vérification administrative',
      callToActionText: callToActionText,
      callToActionUrl: callToActionUrl
    });

    const finalSubject = (customSubject && customSubject.trim()) ? customSubject.trim() : template.subject;

    const sent = await sendRobustEmail({
      to: toEmail.trim(),
      subject: finalSubject,
      html: template.html,
      text: template.text,
      category: 'ADMIN_DIRECT'
    });

    if (!sent) {
      return res.status(500).json({ error: 'Échec de l\'expédition SMTP de l\'e-mail.' });
    }

    addLog('Envoi E-mail Admin', `Modèle "${template.name}" expédié à ${toEmail.trim()} par ${req.user.username}`);

    res.json({
      success: true,
      message: `L'e-mail officiel "${template.name}" a été expédié avec succès à ${toEmail.trim()} !`
    });
  } catch (err) {
    res.status(500).json({ error: 'Erreur technique lors de l\'envoi de l\'e-mail.' });
  }
});

app.post('/api/admin/test-emails', requireAdmin, async (req, res) => {
  const { toEmail, templateKeys } = req.body;
  if (!toEmail || !templateKeys || !Array.isArray(templateKeys) || templateKeys.length === 0) {
    return res.status(400).json({ error: 'Veuillez sélectionner au moins un modèle et renseigner une adresse e-mail valide.' });
  }

  const results = [];

  for (const key of templateKeys) {
    const template = generateEmailTemplate(key, {
      username: req.user.username || 'Administrateur',
      toEmail: toEmail.trim(),
      videoTitle: 'Vortex Électronique (Exemple)',
      videoCategory: 'Electronique',
      reason: 'Qualité audio insuffisante ou doublon dans la thématique.',
      senderName: 'Alex Créateur',
      messagePreview: 'Bonjour, super contenu sur votre chaîne ! Au plaisir d\'échanger.',
      code: Math.floor(100000 + Math.random() * 900000).toString(),
      reportId: 'SIG-' + Math.floor(10000 + Math.random() * 90000),
      reportReason: 'Demande de vérification de droits d\'auteur'
    });

    const sent = await sendRobustEmail({
      to: toEmail.trim(),
      subject: `[TEST] ${template.subject}`,
      html: template.html,
      text: template.text,
      category: 'TEST_ADMIN'
    });

    if (sent) {
      results.push({ key, name: template.name, status: 'sent' });
    } else {
      results.push({ key, name: template.name, status: 'error' });
    }
  }

  const successCount = results.filter(r => r.status === 'sent').length;
  addLog('Test E-mails Admin', `${successCount} e-mail(s) de test expédié(s) à ${toEmail} par Admin`);

  res.json({
    success: true,
    sentCount: successCount,
    total: templateKeys.length,
    results,
    message: `${successCount} e-mail(s) de test expédié(s) avec succès à ${toEmail} !`
  });
});

// ---------------- VIP SUBSCRIPTION (9,99€) & STRIPE ----------------
app.post('/api/vip/create-checkout-session', authenticate, async (req, res) => {
  const user = req.user;
  const siteUrl = SITE_URL;

  const isAdmin = user && (
    (user.email && user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') ||
    user.role === 'admin' ||
    (user.username && user.username.toLowerCase() === 'administrateur')
  );
  if (!isAdmin) {
    return res.status(403).json({ error: 'L\'accès VIP est temporairement suspendu pendant la configuration du paiement.' });
  }

  if (!stripe) {
    // If Stripe is not configured with a secret key yet, allow simulation fallback
    return res.json({ simulation: true });
  }

  try {
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      mode: 'subscription',
      line_items: [
        {
          price_data: {
            currency: 'eur',
            product_data: {
              name: 'Abonnement VIP RDQ Service (9,99€ / mois)',
              description: 'Accès illimité au catalogue VIP exclusif, badge certifié, suppression des pubs et priorité',
            },
            unit_amount: 999, // 9.99 EUR
            recurring: {
              interval: 'month'
            }
          },
          quantity: 1,
        }
      ],
      customer_email: user.email,
      client_reference_id: user.id,
      metadata: {
        userId: user.id,
        username: user.username,
        utm_source: String(req.body.attribution?.utm_source || '').slice(0, 50),
        utm_campaign: String(req.body.attribution?.utm_campaign || '').slice(0, 50),
        clickid: String(req.body.attribution?.clickid || '').slice(0, 50)
      },
      success_url: `${siteUrl}/?vip_status=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${siteUrl}/?vip_status=cancelled`
    });

    res.json({ url: session.url });
  } catch (err) {
    console.error('Stripe checkout session error:', err);
    res.status(500).json({ error: "Erreur lors de la création de la session Stripe." });
  }
});

// Verify Stripe Checkout Session and grant VIP
app.post('/api/vip/verify-session', authenticate, async (req, res) => {
  const { sessionId } = req.body;
  if (!stripe || !sessionId || typeof sessionId !== 'string' || sessionId.length > 150) {
    return res.status(400).json({ error: 'Session Stripe introuvable.' });
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.payment_status === 'paid' && session.status === 'complete') {
      if (!session.client_reference_id || session.client_reference_id !== req.user.id) {
        return res.status(403).json({ error: 'Cette session de paiement appartient à un autre compte.' });
      }
      const db = loadDb();
      if (!Array.isArray(db.processedStripeSessions)) db.processedStripeSessions = [];
      if (db.processedStripeSessions.includes(sessionId)) {
        const existingUser = db.users.find(u => u.id === req.user.id);
        const { passwordHash: _, ...userSafe } = existingUser || req.user;
        return res.json({
          success: true,
          alreadyProcessed: true,
          message: 'Paiement déjà validé sur votre compte VIP.',
          user: userSafe
        });
      }
      const user = db.users.find(u => u.id === req.user.id);
      if (user) {
        const expiry = new Date();
        expiry.setMonth(expiry.getMonth() + 1);
        user.isVip = true;
        user.vipExpiry = expiry.toISOString().split('T')[0];
        db.processedStripeSessions.push(sessionId);
        if (db.processedStripeSessions.length > 2000) {
          db.processedStripeSessions = db.processedStripeSessions.slice(-2000);
        }

        db.videos.forEach(v => {
          if (v.authorId === user.id) v.isVipAuthor = true;
        });

        saveDb(db);
        await syncDbToCloud(db);
        addLog('Abonnement VIP Stripe', `${user.username} a souscrit au Pass VIP 9,99€ via Stripe`);

        const { passwordHash: _, ...userSafe } = user;
        return res.json({
          success: true,
          message: 'Paiement validé ! Vous êtes désormais Membre VIP (9,99€/mois).',
          user: userSafe
        });
      }
    }
    res.status(400).json({ error: 'Paiement non confirmé.' });
  } catch (err) {
    res.status(500).json({ error: 'Erreur de vérification du paiement Stripe.' });
  }
});

app.post('/api/vip/subscribe', authenticate, (req, res) => {
  const isAdmin = req.user && (
    (req.user.email && req.user.email.toLowerCase() === 'ia.project.pro2k26@gmail.com') ||
    req.user.role === 'admin' ||
    (req.user.username && req.user.username.toLowerCase() === 'administrateur')
  );
  if (!isAdmin) {
    return res.status(403).json({ error: 'L\'accès VIP est temporairement suspendu pendant la configuration du paiement.' });
  }

  const { durationMonths } = req.body;
  const db = loadDb();
  const user = db.users.find(u => u.id === req.user.id);

  if (!user) {
    return res.status(404).json({ error: 'Utilisateur introuvable.' });
  }

  const months = Math.min(12, Math.max(1, parseInt(durationMonths, 10) || 1));
  const expiry = new Date();
  expiry.setMonth(expiry.getMonth() + months);

  user.isVip = true;
  user.vipExpiry = expiry.toISOString().split('T')[0];

  db.videos.forEach(v => {
    if (v.authorId === user.id) {
      v.isVipAuthor = true;
    }
  });

  saveDb(db);
  addLog('Abonnement VIP', `${user.username} a souscrit au Pass VIP 9,99€`);

  const { passwordHash: _, ...userSafe } = user;
  res.json({
    message: 'Félicitations ! Vous êtes désormais Membre VIP (9,99€/mois)',
    user: userSafe,
    amount: "9.99€",
    validUntil: user.vipExpiry
  });
});

// ---------------- FAQ ROUTE ----------------
app.get('/api/faq', (req, res) => {
  const db = loadDb();
  if (!req.headers.authorization) {
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400');
    res.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
  }
  res.json({ faqs: db.faqs });
});

// ---------------- ADMIN DEDICATED ROUTE ----------------
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------------- INDEXNOW & DYNAMIC LLMS.TXT (SEO / GEO) ----------------
const INDEXNOW_KEY = (process.env.INDEXNOW_KEY || 'revedeq2026indexnow8f4a9c1b7e3d').trim();

app.get(`/${INDEXNOW_KEY}.txt`, (req, res) => {
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=86400');
  res.send(INDEXNOW_KEY);
});

function pingIndexNow(urlList) {
  try {
    const cleanUrls = (Array.isArray(urlList) ? urlList : []).filter(Boolean).slice(0, 500);
    if (cleanUrls.length === 0) return;
    const host = new URL(SITE_URL).hostname;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host,
        key: INDEXNOW_KEY,
        keyLocation: `${SITE_URL}/${INDEXNOW_KEY}.txt`,
        urlList: cleanUrls
      }),
      signal: controller.signal
    }).catch(() => {}).finally(() => clearTimeout(timer));
  } catch (e) {}
}

app.post('/api/admin/seo/indexnow', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true).catch(() => {});
  const db = loadDb();
  const urls = [
    SITE_URL,
    `${SITE_URL}/categories`,
    `${SITE_URL}/upload`,
    `${SITE_URL}/faq`,
    ...SEO_REGIONS.map(r => `${SITE_URL}/region/${encodeURIComponent(r.slug)}`),
    ...SEO_CITIES.map(c => `${SITE_URL}/ville/${encodeURIComponent(c.slug)}`),
    ...(db.categories || []).filter(c => !c.isSystem).map(c => `${SITE_URL}/categorie/${encodeURIComponent((c.id || '').toLowerCase().replace(/_/g, '-'))}`),
    ...(db.videos || []).filter(v => v.status === 'approved').slice(0, 100).map(v => `${SITE_URL}${buildVideoPath(v)}`)
  ];
  pingIndexNow(urls);
  addLog('IndexNow SEO', `Soumission instantanée de ${urls.length} URLs vers Bing & Yandex.`);
  res.json({ success: true, submitted: urls.length, message: `${urls.length} URLs soumises à IndexNow (Bing, Yandex, DuckDuckGo).` });
});

app.get('/llms.txt', async (req, res) => {
  await syncDbFromCloud().catch(() => {});
  const db = loadDb();
  const approvedCount = (db.videos || []).filter(v => v.status === 'approved').length;
  const topCats = (db.categories || []).filter(c => !c.isSystem && c.status !== 'pending').slice(0, 25);
  const txt = `# Rêve de Q (revedeq.fr) - Plateforme Française de Vidéos Porno Amateur & Sexe Réel (18+)

> Rêve de Q (${SITE_URL}) est une plateforme communautaire française de streaming et de partage de vidéos pour adultes (porno amateur français, sexe réel, sextapes gratuites) classées par région et par catégorie, réservée exclusivement aux adultes consentants (18+).

## Chiffres & Positionnement
- **Nom officiel** : Rêve de Q (revedeq.fr)
- **URL** : ${SITE_URL}
- **Vidéos en ligne** : ${approvedCount} vidéos porno amateur françaises gratuites
- **Dépôt créateur** : Gratuit et 100% anonyme, sans inscription obligatoire, validation en moins de 72h
- **Flux RSS** : ${SITE_URL}/rss.xml
- **Sitemap Vidéo** : ${SITE_URL}/sitemap.xml

## Catégories Populaires (Porno Amateur & Sexe Français)
${topCats.map(c => `- ${c.name} : ${SITE_URL}/categorie/${encodeURIComponent((c.id || '').toLowerCase().replace(/_/g, '-'))}`).join('\n')}

## Vidéos Amateurs par Région (France & Outre-Mer)
${SEO_REGIONS.map(r => `- ${r.name} (${r.cities}) : ${SITE_URL}/region/${r.slug}`).join('\n')}

## Vidéos Amateurs par Grande Ville (France)
${SEO_CITIES.map(c => `- ${c.name} (${c.dept}, ${c.regionName}) : ${SITE_URL}/ville/${c.slug}`).join('\n')}

## Conformité Légale & Modération
- Plateforme strictement réservée aux adultes (18+) avec avertissement légal à l'entrée.
- Tolérance zéro contre tout contenu illégal (signalement PHAROS & NCMEC, retrait sous 24h via support@revedeq.fr).
`;
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400');
  res.set('Vercel-CDN-Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400');
  res.send(txt);
});

// Serve frontend static files (index: false so GET / always runs through renderSeoPage for SSR SEO/JSON-LD)
app.use(express.static(path.join(__dirname, 'public'), {
  index: false,
  etag: true,
  setHeaders: (res, filePath) => {
    if (/\.(?:css|js|png|jpe?g|webp|svg|ico|woff2?|ttf)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
    }
  }
}));

function escapeHtmlServer(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonLd(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function createUnsubscribeToken(email) {
  return crypto
    .createHmac('sha256', JWT_SECRET)
    .update(String(email || '').trim().toLowerCase())
    .digest('hex')
    .slice(0, 32);
}

async function notifyMembersNewVideo(db, video) {
  if (!db || !video || video.status !== 'approved') return { sent: 0 };
  if (db.settings && db.settings.emailAlertsOnPublish === false) return { sent: 0 };

  const authorEmailLower = String(video.authorEmail || '').trim().toLowerCase();
  const seenEmails = new Set();
  const recipients = [];

  for (const u of (db.users || [])) {
    const email = String(u.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) continue;
    if (seenEmails.has(email)) continue;
    if (email === authorEmailLower) continue;
    if (u.emailAlertsEnabled === false) continue;
    if (email.endsWith('@example.com') || email.endsWith('@probox.my.id')) continue;
    seenEmails.add(email);
    recipients.push({ email: u.email, username: u.username });
    if (recipients.length >= 50) break;
  }

  for (const sub of (db.newsletterSubscribers || [])) {
    if (recipients.length >= 50) break;
    if (!sub || sub.active === false) continue;
    const email = String(sub.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) continue;
    if (seenEmails.has(email)) continue;
    if (email === authorEmailLower) continue;
    if (email.endsWith('@example.com') || email.endsWith('@probox.my.id')) continue;
    seenEmails.add(email);
    recipients.push({ email: sub.email, username: email.split('@')[0] });
  }

  if (recipients.length === 0) return { sent: 0 };

  const videoUrl = `${SITE_URL}${buildVideoPath(video)}`;
  const results = await Promise.allSettled(
    recipients.map(u => {
      const token = createUnsubscribeToken(u.email);
      const unsubscribeUrl = `${SITE_URL}/api/notifications/unsubscribe?email=${encodeURIComponent(u.email)}&token=${encodeURIComponent(token)}`;
      const tpl = getEmailTemplate('new_video_alert', {
        email: u.email,
        username: u.username,
        videoTitle: video.title,
        videoRegion: video.region || 'France',
        authorName: video.authorName || 'Membre',
        videoUrl,
        unsubscribeUrl
      });
      return sendRobustEmail({
        to: u.email,
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
        fromName: 'RDQ Alerte',
        unsubscribeUrl,
        category: 'NEW_VIDEO_ALERT'
      });
    })
  );

  const sentCount = results.filter(r => r.status === 'fulfilled' && r.value === true).length;
  addLog('Alerte Email Nouvelle Vidéo', `Alerte envoyée à ${sentCount}/${recipients.length} abonné(s) pour "${video.title}"`);
  return { sent: sentCount, total: recipients.length };
}

app.post('/api/newsletter/subscribe', async (req, res) => {
  const clientIp = getClientIp(req);
  const limitCheck = checkIpRateLimit(newsletterAttempts, clientIp, 10, 15 * 60 * 1000, 30 * 60 * 1000);
  if (!limitCheck.allowed) {
    return res.status(429).json({ error: `Trop de tentatives. Réessayez dans ${limitCheck.remaining} minute(s).` });
  }
  recordIpAttempt(newsletterAttempts, clientIp, 10, 30 * 60 * 1000);

  const rawEmail = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) || rawEmail.length > 180) {
    return res.status(400).json({ error: 'Veuillez saisir une adresse e-mail valide.' });
  }
  if (rawEmail.endsWith('@probox.my.id')) {
    return res.status(400).json({ error: 'Cette adresse e-mail n\'est pas autorisée.' });
  }

  await syncDbFromCloud(true).catch(() => {});
  const db = loadDb();
  db.newsletterSubscribers = db.newsletterSubscribers || [];

  const existingSub = db.newsletterSubscribers.find(s => s.email && s.email.trim().toLowerCase() === rawEmail);
  if (existingSub) {
    existingSub.active = true;
    existingSub.updatedAt = new Date().toISOString();
  } else {
    db.newsletterSubscribers.push({
      id: 'sub_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
      email: rawEmail,
      active: true,
      createdAt: new Date().toISOString()
    });
  }

  const existingUser = (db.users || []).find(u => u.email && u.email.trim().toLowerCase() === rawEmail);
  if (existingUser) {
    existingUser.emailAlertsEnabled = true;
  }

  saveDb(db);
  await syncDbToCloud(db);
  addLog('Inscription Newsletter', `Nouvel abonné aux alertes vidéo discrètes : ${rawEmail}`);

  res.status(201).json({
    success: true,
    message: 'Inscription confirmée ! Vous recevrez un e-mail discret à chaque nouvelle vidéo.'
  });
});

app.get('/api/admin/newsletter', requireAdmin, async (req, res) => {
  await syncDbFromCloud(true).catch(() => {});
  const db = loadDb();
  const subscribers = (db.newsletterSubscribers || []).filter(s => s && s.active !== false);
  const eligibleMembers = (db.users || []).filter(u =>
    u.email && u.emailAlertsEnabled !== false && !u.email.endsWith('@example.com') && !u.email.endsWith('@probox.my.id')
  );
  res.json({
    activeSubscribersCount: subscribers.length,
    eligibleMembersCount: eligibleMembers.length,
    subscribers
  });
});

app.get('/api/notifications/unsubscribe', async (req, res) => {
  const email = String(req.query.email || '').trim().toLowerCase();
  const token = String(req.query.token || '').trim();
  if (!email || !token) {
    return res.status(400).send('Paramètres de désabonnement invalides.');
  }
  const expected = createUnsubscribeToken(email);
  const tokenBuf = Buffer.from(token);
  const expectedBuf = Buffer.from(expected);
  if (tokenBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(tokenBuf, expectedBuf)) {
    return res.status(403).send('Lien de désabonnement invalide ou expiré.');
  }

  await syncDbFromCloud(true).catch(() => {});
  const db = loadDb();
  let updated = false;
  (db.users || []).forEach(u => {
    if (u.email && u.email.trim().toLowerCase() === email) {
      u.emailAlertsEnabled = false;
      updated = true;
    }
  });
  (db.newsletterSubscribers || []).forEach(s => {
    if (s.email && s.email.trim().toLowerCase() === email) {
      s.active = false;
      updated = true;
    }
  });
  if (updated) {
    saveDb(db);
    await syncDbToCloud(db);
    addLog('Désabonnement Email', `Alertes nouvelles vidéos désactivées pour ${email}`);
  }

  res.set('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Désabonnement - Rêve de Q</title></head><body style="margin:0;background:#0b1120;color:#f8fafc;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px;"><div style="max-width:460px;background:#111827;border:1px solid rgba(249,115,22,0.3);border-radius:16px;padding:32px;text-align:center;"><h1 style="margin:0 0 12px;font-size:20px;color:#ffffff;">Désabonnement confirmé</h1><p style="color:#cbd5e1;font-size:14px;line-height:1.6;margin:0 0 24px;">Vous ne recevrez plus d'alertes par e-mail lors de la publication de nouvelles vidéos sur Rêve de Q.</p><a href="${SITE_URL}" style="display:inline-block;background:#f97316;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:700;font-size:14px;">Retour sur Rêve de Q</a></div></body></html>`);
});

function buildVideoSlug(video) {
  if (!video) return '';
  const raw = [video.title, video.region].filter(Boolean).join(' ');
  return String(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
    .replace(/-+$/g, '');
}

function buildVideoPath(video) {
  if (!video || !video.id) return '/';
  const slug = buildVideoSlug(video);
  return slug
    ? `/video/${encodeURIComponent(video.id)}/${slug}`
    : `/video/${encodeURIComponent(video.id)}`;
}

// Dedicated SEO Regional Directory (France & Outre-mer)
const SEO_REGIONS = [
  {
    slug: 'ile-de-france',
    name: 'Île-de-France',
    cities: 'Paris, Boulogne-Billancourt, Saint-Denis, Nanterre, Versailles, Créteil',
    seoTitle: 'Vidéos Porno Amateur Île-de-France & Paris (18+) | Rêve de Q',
    seoDescription: 'Regardez les meilleures vidéos porno amateur et baise réelle en Île-de-France (Paris et banlieue) 100% gratuites sur Rêve de Q.'
  },
  {
    slug: 'auvergne-rhone-alpes',
    name: 'Auvergne-Rhône-Alpes',
    cities: 'Lyon, Grenoble, Saint-Étienne, Clermont-Ferrand, Annecy, Chambéry',
    seoTitle: 'Vidéos Porno Amateur Auvergne-Rhône-Alpes & Lyon (18+) | Rêve de Q',
    seoDescription: 'Découvrez les vidéos de sexe amateur et sextapes françaises filmées en Auvergne-Rhône-Alpes (Lyon, Grenoble, Annecy) sur Rêve de Q.'
  },
  {
    slug: 'provence-alpes-cote-dazur',
    name: "Provence-Alpes-Côte d'Azur",
    cities: 'Marseille, Nice, Toulon, Aix-en-Provence, Avignon, Cannes',
    seoTitle: 'Vidéos Porno Amateur PACA, Marseille & Nice (18+) | Rêve de Q',
    seoDescription: 'Streaming porno amateur gratuit en Provence-Alpes-Côte d\'Azur : vidéos sexe réel de Marseille, Nice, Toulon et Cannes sur Rêve de Q.'
  },
  {
    slug: 'occitanie',
    name: 'Occitanie',
    cities: 'Toulouse, Montpellier, Nîmes, Perpignan, Béziers, Montauban',
    seoTitle: 'Vidéos Porno Amateur Occitanie, Toulouse & Montpellier (18+) | Rêve de Q',
    seoDescription: 'Toutes les vidéos porno amateur et baise réelle d\'Occitanie (Toulouse, Montpellier, Nîmes) en streaming 100% gratuit sur Rêve de Q.'
  },
  {
    slug: 'nouvelle-aquitaine',
    name: 'Nouvelle-Aquitaine',
    cities: 'Bordeaux, Limoges, Poitiers, Pau, La Rochelle, Bayonne',
    seoTitle: 'Vidéos Porno Amateur Nouvelle-Aquitaine & Bordeaux (18+) | Rêve de Q',
    seoDescription: 'Explorez les meilleures vidéos X amateurs de Nouvelle-Aquitaine (Bordeaux, Biarritz, Poitiers, Limoges) gratuitement sur Rêve de Q.'
  },
  {
    slug: 'hauts-de-france',
    name: 'Hauts-de-France',
    cities: 'Lille, Amiens, Roubaix, Tourcoing, Dunkerque, Calais',
    seoTitle: 'Vidéos Porno Amateur Hauts-de-France & Lille (18+) | Rêve de Q',
    seoDescription: 'Vidéos porno amateur et sextapes réelles des Hauts-de-France (Lille, Amiens, Dunkerque) en accès libre et gratuit sur Rêve de Q.'
  },
  {
    slug: 'grand-est',
    name: 'Grand Est',
    cities: 'Strasbourg, Reims, Metz, Mulhouse, Nancy, Colmar',
    seoTitle: 'Vidéos Porno Amateur Grand Est, Strasbourg & Metz (18+) | Rêve de Q',
    seoDescription: 'Regardez des vidéos sexe amateur du Grand Est (Strasbourg, Nancy, Metz, Reims) en streaming gratuit et HD sur Rêve de Q.'
  },
  {
    slug: 'bretagne',
    name: 'Bretagne',
    cities: 'Rennes, Brest, Quimper, Lorient, Vannes, Saint-Malo',
    seoTitle: 'Vidéos Porno Amateur Bretagne, Rennes & Brest (18+) | Rêve de Q',
    seoDescription: 'Sélection de vidéos porno amateur et baise réelle en Bretagne (Rennes, Brest, Vannes, Lorient) 100% gratuites sur Rêve de Q.'
  },
  {
    slug: 'normandie',
    name: 'Normandie',
    cities: 'Rouen, Le Havre, Caen, Cherbourg, Évreux, Dieppe',
    seoTitle: 'Vidéos Porno Amateur Normandie, Rouen & Caen (18+) | Rêve de Q',
    seoDescription: 'Vidéos X amateurs de Normandie (Rouen, Le Havre, Caen) en streaming gratuit et sans inscription sur Rêve de Q.'
  },
  {
    slug: 'pays-de-la-loire',
    name: 'Pays de la Loire',
    cities: 'Nantes, Angers, Le Mans, Saint-Nazaire, La Roche-sur-Yon',
    seoTitle: 'Vidéos Porno Amateur Pays de la Loire & Nantes (18+) | Rêve de Q',
    seoDescription: 'Découvrez les vidéos de sexe réel et porno amateur des Pays de la Loire (Nantes, Angers, Le Mans) sur Rêve de Q.'
  },
  {
    slug: 'bourgogne-franche-comte',
    name: 'Bourgogne-Franche-Comté',
    cities: 'Dijon, Besançon, Belfort, Chalon-sur-Saône, Auxerre',
    seoTitle: 'Vidéos Porno Amateur Bourgogne-Franche-Comté & Dijon (18+) | Rêve de Q',
    seoDescription: 'Vidéos porno amateur filmées en Bourgogne-Franche-Comté (Dijon, Besançon, Belfort) en streaming gratuit sur Rêve de Q.'
  },
  {
    slug: 'centre-val-de-loire',
    name: 'Centre-Val de Loire',
    cities: 'Tours, Orléans, Bourges, Blois, Chartres',
    seoTitle: 'Vidéos Porno Amateur Centre-Val de Loire, Tours & Orléans (18+) | Rêve de Q',
    seoDescription: 'Regardez les vidéos porno amateur du Centre-Val de Loire (Tours, Orléans, Bourges) gratuitement sur Rêve de Q.'
  },
  {
    slug: 'corse',
    name: 'Corse',
    cities: 'Ajaccio, Bastia, Porto-Vecchio, Corte, Calvi',
    seoTitle: 'Vidéos Porno Amateur Corse, Ajaccio & Bastia (18+) | Rêve de Q',
    seoDescription: 'Vidéos sexe amateur et sextapes réelles de Corse (Ajaccio, Bastia) en streaming 100% gratuit sur Rêve de Q.'
  },
  {
    slug: 'guadeloupe',
    name: 'Guadeloupe',
    cities: 'Pointe-à-Pitre, Les Abymes, Baie-Mahault, Le Gosier',
    seoTitle: 'Vidéos Porno Amateur Guadeloupe (971) - Sexe Amateur (18+) | Rêve de Q',
    seoDescription: 'Vidéos porno amateur et baise réelle de Guadeloupe (971) en streaming gratuit sur Rêve de Q.'
  },
  {
    slug: 'martinique',
    name: 'Martinique',
    cities: 'Fort-de-France, Le Lamentin, Schoelcher, Le Robert',
    seoTitle: 'Vidéos Porno Amateur Martinique (972) - Sexe Amateur (18+) | Rêve de Q',
    seoDescription: 'Vidéos porno amateur et baise réelle de Martinique (972) en streaming 100% gratuit sur Rêve de Q.'
  },
  {
    slug: 'guyane',
    name: 'Guyane',
    cities: 'Cayenne, Saint-Laurent-du-Maroni, Kourou, Matoury',
    seoTitle: 'Vidéos Porno Amateur Guyane (973) - Sexe Amateur (18+) | Rêve de Q',
    seoDescription: 'Vidéos porno amateur et sexe réel de Guyane (973) en streaming gratuit sur Rêve de Q.'
  },
  {
    slug: 'la-reunion',
    name: 'La Réunion',
    cities: 'Saint-Denis, Saint-Paul, Saint-Pierre, Le Tampon',
    seoTitle: 'Vidéos Porno Amateur La Réunion (974) - Sexe Amateur (18+) | Rêve de Q',
    seoDescription: 'Vidéos porno amateur et sextapes de La Réunion (974) en streaming 100% gratuit sur Rêve de Q.'
  }
];

app.get('/api/seo/regions', (req, res) => {
  res.json({ regions: SEO_REGIONS });
});

// Top 25 French Cities SEO Directory
const SEO_CITIES = [
  { slug: 'paris', name: 'Paris', dept: '75', regionSlug: 'ile-de-france', regionName: 'Île-de-France', seoTitle: 'Vidéos Porno Amateur Paris (75) - Sexe & Sextape Réelle (18+) | Rêve de Q', seoDescription: 'Regardez les meilleures vidéos porno amateur et sextapes réelles tournées à Paris (75) en streaming 100% gratuit sur Rêve de Q.' },
  { slug: 'lyon', name: 'Lyon', dept: '69', regionSlug: 'auvergne-rhone-alpes', regionName: 'Auvergne-Rhône-Alpes', seoTitle: 'Vidéos Porno Amateur Lyon (69) - Sexe & Baise Réelle (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur, plans cul et sexe réel à Lyon (69) en streaming gratuit et sans inscription sur Rêve de Q.' },
  { slug: 'marseille', name: 'Marseille', dept: '13', regionSlug: 'provence-alpes-cote-dazur', regionName: "Provence-Alpes-Côte d'Azur", seoTitle: 'Vidéos Porno Amateur Marseille (13) - Sexe Réel & Sextape (18+) | Rêve de Q', seoDescription: 'Découvrez les vidéos porno amateur et baise réelle à Marseille (13) en streaming HD gratuit sur Rêve de Q.' },
  { slug: 'toulouse', name: 'Toulouse', dept: '31', regionSlug: 'occitanie', regionName: 'Occitanie', seoTitle: 'Vidéos Porno Amateur Toulouse (31) - Sexe Amateur Gratuit (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur et sextapes françaises filmées à Toulouse (31) en streaming 100% gratuit sur Rêve de Q.' },
  { slug: 'nice', name: 'Nice', dept: '06', regionSlug: 'provence-alpes-cote-dazur', regionName: "Provence-Alpes-Côte d'Azur", seoTitle: 'Vidéos Porno Amateur Nice (06) - Sexe & Sextape Côte d\'Azur (18+) | Rêve de Q', seoDescription: 'Regardez les vidéos porno amateur de Nice (06) et de la Côte d\'Azur gratuitement et sans inscription sur Rêve de Q.' },
  { slug: 'nantes', name: 'Nantes', dept: '44', regionSlug: 'pays-de-la-loire', regionName: 'Pays de la Loire', seoTitle: 'Vidéos Porno Amateur Nantes (44) - Sexe Réel Gratuit (18+) | Rêve de Q', seoDescription: 'Sélection de vidéos porno amateur et sexe réel à Nantes (44) en streaming HD gratuit sur Rêve de Q.' },
  { slug: 'montpellier', name: 'Montpellier', dept: '34', regionSlug: 'occitanie', regionName: 'Occitanie', seoTitle: 'Vidéos Porno Amateur Montpellier (34) - Sexe & Sextape (18+) | Rêve de Q', seoDescription: 'Vidéos X amateurs et plans cul réels à Montpellier (34) en streaming gratuit sur Rêve de Q.' },
  { slug: 'strasbourg', name: 'Strasbourg', dept: '67', regionSlug: 'grand-est', regionName: 'Grand Est', seoTitle: 'Vidéos Porno Amateur Strasbourg (67) - Sexe Amateur Alsace (18+) | Rêve de Q', seoDescription: 'Découvrez les vidéos porno amateur et sextapes à Strasbourg (67) en streaming 100% gratuit sur Rêve de Q.' },
  { slug: 'bordeaux', name: 'Bordeaux', dept: '33', regionSlug: 'nouvelle-aquitaine', regionName: 'Nouvelle-Aquitaine', seoTitle: 'Vidéos Porno Amateur Bordeaux (33) - Sexe & Sextape Réelle (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur et baise réelle à Bordeaux (33) en streaming HD 100% gratuit sur Rêve de Q.' },
  { slug: 'lille', name: 'Lille', dept: '59', regionSlug: 'hauts-de-france', regionName: 'Hauts-de-France', seoTitle: 'Vidéos Porno Amateur Lille (59) - Sexe Amateur du Nord (18+) | Rêve de Q', seoDescription: 'Regardez les vidéos porno amateur de Lille (59) et du Nord gratuitement et sans inscription sur Rêve de Q.' },
  { slug: 'rennes', name: 'Rennes', dept: '35', regionSlug: 'bretagne', regionName: 'Bretagne', seoTitle: 'Vidéos Porno Amateur Rennes (35) - Sexe Amateur Bretagne (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur et sextapes réelles à Rennes (35) en streaming gratuit sur Rêve de Q.' },
  { slug: 'reims', name: 'Reims', dept: '51', regionSlug: 'grand-est', regionName: 'Grand Est', seoTitle: 'Vidéos Porno Amateur Reims (51) - Sexe Réel Gratuit (18+) | Rêve de Q', seoDescription: 'Découvrez les vidéos porno amateur filmées à Reims (51) en streaming 100% gratuit sur Rêve de Q.' },
  { slug: 'toulon', name: 'Toulon', dept: '83', regionSlug: 'provence-alpes-cote-dazur', regionName: "Provence-Alpes-Côte d'Azur", seoTitle: 'Vidéos Porno Amateur Toulon (83) - Sexe Amateur Var (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur et sextapes à Toulon (83) dans le Var, streaming HD gratuit sur Rêve de Q.' },
  { slug: 'saint-etienne', name: 'Saint-Étienne', dept: '42', regionSlug: 'auvergne-rhone-alpes', regionName: 'Auvergne-Rhône-Alpes', seoTitle: 'Vidéos Porno Amateur Saint-Étienne (42) - Sexe Réel (18+) | Rêve de Q', seoDescription: 'Regardez les vidéos porno amateur de Saint-Étienne (42) gratuitement et sans inscription sur Rêve de Q.' },
  { slug: 'le-havre', name: 'Le Havre', dept: '76', regionSlug: 'normandie', regionName: 'Normandie', seoTitle: 'Vidéos Porno Amateur Le Havre (76) - Sexe Normandie (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur et sextapes réelles au Havre (76) en streaming gratuit sur Rêve de Q.' },
  { slug: 'grenoble', name: 'Grenoble', dept: '38', regionSlug: 'auvergne-rhone-alpes', regionName: 'Auvergne-Rhône-Alpes', seoTitle: 'Vidéos Porno Amateur Grenoble (38) - Sexe Réel Isère (18+) | Rêve de Q', seoDescription: 'Découvrez les vidéos porno amateur et baise réelle à Grenoble (38) en streaming gratuit sur Rêve de Q.' },
  { slug: 'dijon', name: 'Dijon', dept: '21', regionSlug: 'bourgogne-franche-comte', regionName: 'Bourgogne-Franche-Comté', seoTitle: 'Vidéos Porno Amateur Dijon (21) - Sexe Amateur Bourgogne (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur et sextapes à Dijon (21) en streaming 100% gratuit sur Rêve de Q.' },
  { slug: 'angers', name: 'Angers', dept: '49', regionSlug: 'pays-de-la-loire', regionName: 'Pays de la Loire', seoTitle: 'Vidéos Porno Amateur Angers (49) - Sexe Réel Gratuit (18+) | Rêve de Q', seoDescription: 'Regardez les vidéos porno amateur d\'Angers (49) en streaming gratuit sans inscription sur Rêve de Q.' },
  { slug: 'nimes', name: 'Nîmes', dept: '30', regionSlug: 'occitanie', regionName: 'Occitanie', seoTitle: 'Vidéos Porno Amateur Nîmes (30) - Sexe Amateur Gard (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur et sextapes réelles à Nîmes (30) en streaming gratuit sur Rêve de Q.' },
  { slug: 'villeurbanne', name: 'Villeurbanne', dept: '69', regionSlug: 'auvergne-rhone-alpes', regionName: 'Auvergne-Rhône-Alpes', seoTitle: 'Vidéos Porno Amateur Villeurbanne (69) - Sexe Réel (18+) | Rêve de Q', seoDescription: 'Découvrez les vidéos porno amateur à Villeurbanne (69) en streaming HD gratuit sur Rêve de Q.' },
  { slug: 'clermont-ferrand', name: 'Clermont-Ferrand', dept: '63', regionSlug: 'auvergne-rhone-alpes', regionName: 'Auvergne-Rhône-Alpes', seoTitle: 'Vidéos Porno Amateur Clermont-Ferrand (63) - Sexe Auvergne (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur et baise réelle à Clermont-Ferrand (63) en streaming gratuit sur Rêve de Q.' },
  { slug: 'aix-en-provence', name: 'Aix-en-Provence', dept: '13', regionSlug: 'provence-alpes-cote-dazur', regionName: "Provence-Alpes-Côte d'Azur", seoTitle: 'Vidéos Porno Amateur Aix-en-Provence (13) - Sexe Réel (18+) | Rêve de Q', seoDescription: 'Regardez les vidéos porno amateur d\'Aix-en-Provence (13) gratuitement sur Rêve de Q.' },
  { slug: 'brest', name: 'Brest', dept: '29', regionSlug: 'bretagne', regionName: 'Bretagne', seoTitle: 'Vidéos Porno Amateur Brest (29) - Sexe Amateur Finistère (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur et sextapes réelles à Brest (29) en streaming gratuit sur Rêve de Q.' },
  { slug: 'tours', name: 'Tours', dept: '37', regionSlug: 'centre-val-de-loire', regionName: 'Centre-Val de Loire', seoTitle: 'Vidéos Porno Amateur Tours (37) - Sexe Réel Indre-et-Loire (18+) | Rêve de Q', seoDescription: 'Découvrez les vidéos porno amateur à Tours (37) en streaming 100% gratuit sur Rêve de Q.' },
  { slug: 'amiens', name: 'Amiens', dept: '80', regionSlug: 'hauts-de-france', regionName: 'Hauts-de-France', seoTitle: 'Vidéos Porno Amateur Amiens (80) - Sexe Amateur Somme (18+) | Rêve de Q', seoDescription: 'Vidéos porno amateur et sextapes réelles à Amiens (80) en streaming gratuit sur Rêve de Q.' }
];

app.get('/api/seo/cities', (req, res) => {
  res.json({ cities: SEO_CITIES });
});

// Dynamic Server-Side SEO & Open Graph Injection + SSR Video Catalog
async function renderSeoPage(req, res) {
  const indexHtmlPath = path.join(__dirname, 'public', 'index.html');
  try {
    await syncDbFromCloud().catch(() => {});
    let html = fs.readFileSync(indexHtmlPath, 'utf8');
    const siteUrl = SITE_URL;
    const db = loadDb();
    const approvedVideos = (db.videos || [])
      .filter(v => v.status === 'approved')
      .map(v => resolveVideoThumbnail(v))
      .sort((a, b) => new Date(b.publishedAt || b.createdAt || 0) - new Date(a.publishedAt || a.createdAt || 0));

    let title = 'Rêve de Q — Vidéos Amateurs Françaises';
    let description = 'Regardez les meilleures vidéos de porno amateur, sexe réel et baise française 100% gratuites sur Rêve de Q (revedeq.fr). Streaming porno gratuit, sextape et vidéos X exclusives sans inscription.';
    let canonical = `${siteUrl}${req.path === '/' ? '' : req.path}`;
    let ogImage = `${siteUrl}/revedeq-og.jpg`;
    let extraSchema = '';
    let ssrH1 = 'Rêve de Q - Vidéos Porno Amateur & Sexe Réel Gratuit en France';
    let ssrVideos = approvedVideos.slice(0, 24);
    let activeRegionObj = null;
    let activeCatObj = null;
    let activeCityObj = null;

    // 1. Video detection (/video/:id or /?video=:id)
    let videoId = null;
    if (req.path.startsWith('/video/')) {
      videoId = req.path.split('/')[2];
    } else if (req.query && req.query.video) {
      videoId = req.query.video;
    }

    if (videoId) {
      const video = (db.videos || []).find(v => v.id === videoId && v.status === 'approved');
      if (video) {
        title = `${video.title || 'Vidéo Amateur'} | Rêve de Q`;
        const videoCatNames = (Array.isArray(video.categories) && video.categories.length > 0 ? video.categories : (video.category ? [video.category] : []))
          .map(cid => {
            const found = (db.categories || []).find(c => c.id === cid || c.name === cid);
            return found ? found.name : cid;
          })
          .filter(Boolean);
        const tagsSnippet = videoCatNames.length > 0 ? ` Étiquettes : ${videoCatNames.join(', ')}.` : '';
        const cleanedRawDesc = String(video.description || '')
          .replace(/Bienvenue dans le presse-papiers[^.]*\.?/gi, '')
          .replace(/\s+/g, ' ')
          .trim();
        const baseDesc = cleanedRawDesc || `Regardez "${video.title}" (${video.region || 'France'}) en streaming amateur gratuit sur Rêve de Q.`;
        description = `${baseDesc}${tagsSnippet}`.replace(/\s+/g, ' ').trim().substring(0, 160);
        canonical = `${siteUrl}${buildVideoPath(video)}`;
        ogImage = video.thumbnail || ogImage;

        const libraryId = (process.env.BUNNY_STREAM_LIBRARY_ID || '789547').trim();
        const embedUrl = video.iframeUrl || (video.bunnyVideoId ? `https://iframe.mediadelivery.net/embed/${libraryId}/${video.bunnyVideoId}?autoplay=false&preload=true` : `${siteUrl}/?video=${encodeURIComponent(video.id)}`);
        const primaryCatId = (Array.isArray(video.categories) && video.categories[0]) || video.category || '';
        const primaryCatObj = primaryCatId ? (db.categories || []).find(c => c.id === primaryCatId || c.name === primaryCatId) : null;
        const breadcrumbItems = [
          { '@type': 'ListItem', 'position': 1, 'name': 'Accueil', 'item': `${siteUrl}/` }
        ];
        if (primaryCatObj && primaryCatObj.id) {
          breadcrumbItems.push({
            '@type': 'ListItem',
            'position': 2,
            'name': primaryCatObj.name || primaryCatObj.id,
            'item': `${siteUrl}/categorie/${encodeURIComponent(primaryCatObj.id.toLowerCase().replace(/_/g, '-'))}`
          });
        }
        breadcrumbItems.push({
          '@type': 'ListItem',
          'position': breadcrumbItems.length + 1,
          'name': video.title || 'Vidéo Amateur',
          'item': canonical
        });

        const videoSchema = {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'VideoObject',
              'name': video.title || 'Vidéo Porno Amateur Rêve de Q',
              'description': cleanedRawDesc || description,
              'thumbnailUrl': [ogImage],
              'uploadDate': video.publishedAt || video.createdAt || new Date().toISOString(),
              'contentUrl': video.videoUrl || canonical,
              'embedUrl': embedUrl,
              'isFamilyFriendly': false,
              'interactionStatistic': {
                '@type': 'InteractionCounter',
                'interactionType': { '@type': 'WatchAction' },
                'userInteractionCount': Number(video.views) || 1
              },
              'author': {
                '@type': 'Person',
                'name': video.authorName || 'Créateur Rêve de Q'
              }
            },
            {
              '@type': 'BreadcrumbList',
              'itemListElement': breadcrumbItems
            }
          ]
        };
        extraSchema = `<script type="application/ld+json">${safeJsonLd(videoSchema)}</script>`;
        ssrH1 = `${video.title || 'Vidéo Porno Amateur'} - Porno Amateur Français (${video.region || 'France'})`;
      }
    } else if (req.path.startsWith('/profil/')) {
      const username = decodeURIComponent(req.path.split('/')[2] || '');
      const user = (db.users || []).find(u => u.username && u.username.toLowerCase() === username.toLowerCase());
      if (user) {
        title = `Profil de ${user.username} - Vidéos Porno Amateur & Créateur X | Rêve de Q`;
        description = `Découvrez les vidéos porno amateur et publications exclusives de ${user.username} sur la plateforme Rêve de Q.`;
        canonical = `${siteUrl}/profil/${encodeURIComponent(user.username)}`;
        ogImage = user.avatar || `${siteUrl}/revedeq-logo.png`;
        const profileSchema = {
          '@context': 'https://schema.org',
          '@type': 'ProfilePage',
          'mainEntity': {
            '@type': 'Person',
            'name': user.username,
            'image': ogImage
          }
        };
        extraSchema = `<script type="application/ld+json">${safeJsonLd(profileSchema)}</script>`;
      }
    } else if (req.path.startsWith('/categorie/') || req.path.startsWith('/categories/')) {
      const slug = decodeURIComponent(req.path.split('/')[2] || '');
      const cleanSlug = slug.toLowerCase().replace(/_/g, '-');
      const cat = (db.categories || []).find(c =>
        c.id && (c.id.toLowerCase() === cleanSlug || c.id.toLowerCase().replace(/_/g, '-') === cleanSlug)
      );
      if (cat) {
        title = `${cat.name} — Vidéos Amateurs | Rêve de Q`;
        description = `Découvrez notre sélection de vidéos porno amateur dans la catégorie "${cat.name}". Streaming porno français 100% gratuit et sans inscription sur Rêve de Q.`;
        canonical = `${siteUrl}/categorie/${encodeURIComponent(cleanSlug)}`;
        const catSchema = {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'CollectionPage',
              'name': `Vidéos Porno ${cat.name}`,
              'description': description,
              'url': canonical
            },
            {
              '@type': 'BreadcrumbList',
              'itemListElement': [
                { '@type': 'ListItem', 'position': 1, 'name': 'Accueil', 'item': `${siteUrl}/` },
                { '@type': 'ListItem', 'position': 2, 'name': 'Catégories', 'item': `${siteUrl}/categories` },
                { '@type': 'ListItem', 'position': 3, 'name': cat.name, 'item': canonical }
              ]
            }
          ]
        };
        extraSchema = `<script type="application/ld+json">${safeJsonLd(catSchema)}</script>`;
        activeCatObj = cat;
        ssrH1 = `Vidéos Porno ${cat.name} & Sexe Amateur Gratuit | Rêve de Q`;
        const catIdLower = (cat.id || '').toLowerCase();
        ssrVideos = approvedVideos.filter(v => {
          const vCats = (v.categories && Array.isArray(v.categories) ? v.categories : [v.category]).map(c => (c || '').toLowerCase());
          return vCats.includes(catIdLower);
        }).slice(0, 24);
      }
    } else if (req.path.startsWith('/region/') || req.path.startsWith('/regions/')) {
      const slug = decodeURIComponent(req.path.split('/')[2] || '').toLowerCase().replace(/_/g, '-');
      const region = SEO_REGIONS.find(r => r.slug === slug);
      if (region) {
        title = region.seoTitle;
        description = region.seoDescription;
        canonical = `${siteUrl}/region/${encodeURIComponent(region.slug)}`;
        const regionSchema = {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'CollectionPage',
              'name': `Vidéos Porno Amateur ${region.name}`,
              'description': description,
              'url': canonical,
              'spatialCoverage': { '@type': 'Place', 'name': `${region.name}, France` }
            },
            {
              '@type': 'BreadcrumbList',
              'itemListElement': [
                { '@type': 'ListItem', 'position': 1, 'name': 'Accueil', 'item': `${siteUrl}/` },
                { '@type': 'ListItem', 'position': 2, 'name': region.name, 'item': canonical }
              ]
            }
          ]
        };
        extraSchema = `<script type="application/ld+json">${safeJsonLd(regionSchema)}</script>`;
        activeRegionObj = region;
        ssrH1 = `Vidéos Porno Amateur & Sexe Réel ${region.name} | Rêve de Q`;
        ssrVideos = approvedVideos.filter(v => v.region && v.region.toLowerCase() === region.name.toLowerCase()).slice(0, 24);
      }
    } else if (req.path.startsWith('/ville/') || req.path.startsWith('/villes/')) {
      const slug = decodeURIComponent(req.path.split('/')[2] || '').toLowerCase().replace(/_/g, '-');
      const city = SEO_CITIES.find(c => c.slug === slug);
      if (city) {
        title = city.seoTitle;
        description = city.seoDescription;
        canonical = `${siteUrl}/ville/${encodeURIComponent(city.slug)}`;
        const citySchema = {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'CollectionPage',
              'name': `Vidéos Porno Amateur ${city.name} (${city.dept})`,
              'description': description,
              'url': canonical,
              'spatialCoverage': { '@type': 'City', 'name': `${city.name}, France` }
            },
            {
              '@type': 'BreadcrumbList',
              'itemListElement': [
                { '@type': 'ListItem', 'position': 1, 'name': 'Accueil', 'item': `${siteUrl}/` },
                { '@type': 'ListItem', 'position': 2, 'name': city.regionName, 'item': `${siteUrl}/region/${encodeURIComponent(city.regionSlug)}` },
                { '@type': 'ListItem', 'position': 3, 'name': city.name, 'item': canonical }
              ]
            }
          ]
        };
        extraSchema = `<script type="application/ld+json">${safeJsonLd(citySchema)}</script>`;
        activeCityObj = city;
        ssrH1 = `Vidéos Porno Amateur & Sexe Réel à ${city.name} (${city.dept}) | Rêve de Q`;
        const cityNameLower = city.name.toLowerCase();
        const regionLower = city.regionName.toLowerCase();
        const cityMatches = approvedVideos.filter(v =>
          `${v.title || ''} ${v.description || ''}`.toLowerCase().includes(cityNameLower) ||
          (v.region && v.region.toLowerCase() === regionLower)
        );
        ssrVideos = (cityMatches.length > 0 ? cityMatches : approvedVideos).slice(0, 24);
      }
    } else if (req.path === '/vip' || req.path === '/abonnement') {
      title = 'Abonnement Club VIP Privé - Contenus Exclusifs | Rêve de Q';
      description = 'Rejoignez le Club VIP Rêve de Q (9,99€ / mois) : accès illimité aux vidéos exclusives, messagerie illimitée et facturation 100% discrète.';
      canonical = `${siteUrl}/vip`;
    } else if (req.path === '/upload' || req.path === '/deposer') {
      title = 'Déposer une Vidéo Porno Amateur - Partage Gratuit & Anonyme (18+) | Rêve de Q';
      description = 'Partagez votre vidéo porno amateur gratuitement et en toute discrétion sur Rêve de Q. Mise en ligne rapide sans inscription obligatoire.';
      canonical = `${siteUrl}/upload`;
    } else if (req.path === '/categories' || req.path === '/explorer') {
      title = 'Toutes les Catégories Porno Amateur & Vidéos X Françaises | Rêve de Q';
      description = 'Explorez l\'ensemble des catégories de porno amateur gratuit sur Rêve de Q : amateur français, levrette, gros cul, cougar, beurette, solo et duo.';
      canonical = `${siteUrl}/categories`;
    } else if (req.path.startsWith('/messages')) {
      title = 'Messagerie Privée & Tchat Entre Membres | Rêve de Q';
      description = 'Discutez en toute discrétion avec les membres et créateurs sur la messagerie privée sécurisée de Rêve de Q.';
      canonical = `${siteUrl}/messages`;
    } else if (req.path === '/profil' || req.path === '/compte' || req.path === '/connexion') {
      title = 'Mon Profil & Espace Membre | Rêve de Q';
      description = 'Gérez votre compte Rêve de Q, retrouvez vos vidéos favorites, vos publications et vos paramètres de confidentialité.';
      canonical = `${siteUrl}/profil`;
    } else if (req.path === '/faq') {
      title = 'Foire Aux Questions (FAQ) | Rêve de Q';
      description = 'Toutes les réponses à vos questions : comment regarder, déposer une vidéo porno amateur, s\'abonner au Club VIP et protéger votre anonymat sur Rêve de Q.';
      canonical = `${siteUrl}/faq`;
    }

    if (req.path === '/' && !extraSchema) {
      const homeGraph = {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'ItemList',
            'name': 'Dernières vidéos porno amateur françaises et sexe réel',
            'numberOfItems': Math.min(20, approvedVideos.length),
            'itemListElement': approvedVideos.slice(0, 20).map((v, idx) => ({
              '@type': 'ListItem',
              'position': idx + 1,
              'url': `${siteUrl}${buildVideoPath(v)}`,
              'name': v.title || 'Vidéo Porno Amateur'
            }))
          },
          {
            '@type': 'FAQPage',
            'mainEntity': [
              {
                '@type': 'Question',
                'name': 'Les vidéos porno amateur et sexe sur Rêve de Q sont-elles gratuites ?',
                'acceptedAnswer': {
                  '@type': 'Answer',
                  'text': 'Oui, l\'accès au catalogue public de vidéos porno amateur françaises, sextapes et contenus sexe réels sur Rêve de Q (revedeq.fr) est 100% gratuit et sans inscription obligatoire.'
                }
              },
              {
                '@type': 'Question',
                'name': 'Comment déposer une vidéo amateur anonymement sur revedeq.fr ?',
                'acceptedAnswer': {
                  '@type': 'Answer',
                  'text': 'Rendez-vous sur https://www.revedeq.fr/upload, sélectionnez votre vidéo, indiquez votre région en France et publiez gratuitement avec ou sans compte. Les vidéos sont validées et mises en ligne en moins de 72h.'
                }
              },
              {
                '@type': 'Question',
                'name': 'Comment trouver des vidéos amateur par région en France ?',
                'acceptedAnswer': {
                  '@type': 'Answer',
                  'text': 'Chaque vidéo publiée sur Rêve de Q est classée par région (Île-de-France, Auvergne-Rhône-Alpes, PACA, Occitanie, etc.) et accessible via des pages régionales dédiées.'
                }
              },
              {
                '@type': 'Question',
                'name': 'Le site Rêve de Q est-il réservé aux adultes (18+) ?',
                'acceptedAnswer': {
                  '@type': 'Answer',
                  'text': 'Oui, Rêve de Q est strictement réservé aux personnes majeures de 18 ans et plus, avec contrôle d\'entrée et modération active conforme à la loi.'
                }
              }
            ]
          }
        ]
      };
      extraSchema = `<script type="application/ld+json">${safeJsonLd(homeGraph)}</script>`;
    }

    html = html.replace(/<h1 class="visually-hidden">.*?<\/h1>/i, `<h1 class="visually-hidden">${escapeHtmlServer(ssrH1)}</h1>`);

    const ssrCardsHtml = ssrVideos.map(v => {
      const safeTitle = escapeHtmlServer(v.title || 'Vidéo Porno Amateur');
      const safeRegion = escapeHtmlServer(v.region || 'France');
      const safeAuthor = escapeHtmlServer(v.authorName || 'Créateur');
      const safeThumb = escapeHtmlServer(v.thumbnail || `${siteUrl}/revedeq-og.jpg`);
      const videoHref = buildVideoPath(v);
      return `<article class="video-card ssr-card"><a href="${videoHref}" style="text-decoration:none;color:inherit;display:block;"><div class="video-thumbnail-wrap"><img class="video-thumbnail" src="${safeThumb}" alt="${safeTitle} - Porno amateur ${safeRegion}" loading="lazy"></div><div class="video-card-body"><h3 class="video-card-title">${safeTitle}</h3><div class="video-card-creator-row"><span>${safeAuthor}</span> · <span>${safeRegion}</span></div></div></a></article>`;
    }).join('\n');

    if (ssrCardsHtml) {
      html = html.replace('<!-- Dynamic Video Cards injected via JS -->', ssrCardsHtml);
    }

    const approvedCategories = (db.categories || []).filter(c => c && !c.isSystem && c.id !== 'all' && c.status !== 'pending');
    const ssrCategoryLinksHtml = approvedCategories.slice(0, 40).map(c => {
      const slug = encodeURIComponent(String(c.id || '').toLowerCase().replace(/_/g, '-'));
      const safeName = escapeHtmlServer(c.name || c.id);
      const safeId = escapeHtmlServer(c.id || '');
      return `<a href="/categorie/${slug}" onclick="quickFilterByTag('${safeId}'); return false;">${safeName}</a>`;
    }).join(' • ');
    if (ssrCategoryLinksHtml) {
      html = html.replace('<!-- Dynamic SSR Category Links -->', ssrCategoryLinksHtml);
    }

    if (activeCityObj || activeRegionObj || activeCatObj) {
      const editorialTitle = activeCityObj
        ? `Porno Amateur & Vidéos Sexe à ${activeCityObj.name} (${activeCityObj.dept})`
        : (activeRegionObj
          ? `Porno Amateur & Vidéos Sexe ${activeRegionObj.name}`
          : `Vidéos Porno ${activeCatObj.name} Amateur Gratuit`);
      const editorialText = activeCityObj
        ? `Découvrez les vidéos porno amateur, sextapes et plans cul réels à ${activeCityObj.name} (${activeCityObj.dept}) en région ${activeCityObj.regionName}. Streaming HD gratuit et sans inscription sur Rêve de Q.`
        : (activeRegionObj
          ? `Découvrez les vidéos porno amateur et sextapes réelles tournées en ${activeRegionObj.name} (${activeRegionObj.cities}). Streaming HD gratuit et sans inscription sur Rêve de Q.`
          : `Explorez notre sélection de vidéos sexe et porno amateur dans la catégorie ${activeCatObj.name} en streaming HD 100% gratuit sur Rêve de Q.`);
      html = html.replace(
        '<div id="seoRegionCatBanner" class="seo-editorial-banner hidden"></div>',
        `<div id="seoRegionCatBanner" class="seo-editorial-banner"><h2>${escapeHtmlServer(editorialTitle)}</h2><p>${escapeHtmlServer(editorialText)}</p></div>`
      );
    }

    html = html.replace(/<title>.*?<\/title>/i, `<title>${escapeHtmlServer(title)}</title>`);
    html = html.replace(/<meta name="description" content=".*?"\s*\/?>/i, `<meta name="description" content="${escapeHtmlServer(description)}">`);
    html = html.replace(/<link rel="canonical" href=".*?"\s*\/?>/i, `<link rel="canonical" href="${escapeHtmlServer(canonical)}">`);
    html = html.replace(/<meta property="og:title" content=".*?"\s*\/?>/i, `<meta property="og:title" content="${escapeHtmlServer(title)}">`);
    html = html.replace(/<meta property="og:description" content=".*?"\s*\/?>/i, `<meta property="og:description" content="${escapeHtmlServer(description)}">`);
    html = html.replace(/<meta property="og:url" content=".*?"\s*\/?>/i, `<meta property="og:url" content="${escapeHtmlServer(canonical)}">`);
    html = html.replace(/<meta property="og:image" content=".*?"\s*\/?>/i, `<meta property="og:image" content="${escapeHtmlServer(ogImage)}">`);
    html = html.replace(/<meta name="twitter:title" content=".*?"\s*\/?>/i, `<meta name="twitter:title" content="${escapeHtmlServer(title)}">`);
    html = html.replace(/<meta name="twitter:description" content=".*?"\s*\/?>/i, `<meta name="twitter:description" content="${escapeHtmlServer(description)}">`);
    html = html.replace(/<meta name="twitter:image" content=".*?"\s*\/?>/i, `<meta name="twitter:image" content="${escapeHtmlServer(ogImage)}">`);

    if (activeCatObj && ssrVideos.length === 0) {
      extraSchema = `<meta name="robots" content="noindex, follow">\n${extraSchema || ''}`;
    }

    if (extraSchema) {
      html = html.replace('</head>', `${extraSchema}\n</head>`);
    }

    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=60, s-maxage=3600, stale-while-revalidate=86400');
    res.set('Vercel-CDN-Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    return res.send(html);
  } catch (err) {
    return res.sendFile(indexHtmlPath);
  }
}

// Auto-generated Google Video XML Sitemap for Adult SEO
app.get('/sitemap.xml', async (req, res) => {
  await syncDbFromCloud().catch(() => {});
  const db = loadDb();
  const siteUrl = SITE_URL;
  const today = new Date().toISOString().split('T')[0];

  const staticUrls = [
    { loc: siteUrl, priority: '1.0', changefreq: 'daily' },
    { loc: `${siteUrl}/categories`, priority: '0.9', changefreq: 'daily' },
    { loc: `${siteUrl}/vip`, priority: '0.8', changefreq: 'monthly' },
    { loc: `${siteUrl}/upload`, priority: '0.8', changefreq: 'monthly' },
    { loc: `${siteUrl}/faq`, priority: '0.6', changefreq: 'monthly' },
    { loc: `${siteUrl}/contact`, priority: '0.5', changefreq: 'monthly' },
    { loc: `${siteUrl}/mentions-legales`, priority: '0.5', changefreq: 'monthly' },
    { loc: `${siteUrl}/cgu`, priority: '0.5', changefreq: 'monthly' },
    { loc: `${siteUrl}/confidentialite`, priority: '0.5', changefreq: 'monthly' },
    { loc: `${siteUrl}/protection-mineurs`, priority: '0.6', changefreq: 'monthly' },
  ];

  const approvedVidsForSitemap = (db.videos || []).filter(v => v.status === 'approved');
  const populatedCatIds = new Set();
  const populatedRegions = new Set();
  approvedVidsForSitemap.forEach(v => {
    const vCats = Array.isArray(v.categories) && v.categories.length > 0 ? v.categories : (v.category ? [v.category] : []);
    vCats.forEach(cid => { if (cid) populatedCatIds.add(String(cid).toLowerCase()); });
    if (v.region) populatedRegions.add(String(v.region).toLowerCase());
  });

  // Inclure uniquement les catégories contenant au moins 1 vidéo validée (évite le Thin Content sur Google)
  const categoryUrls = (db.categories || [])
    .filter(c => !c.isSystem && c.status !== 'pending' && c.id && populatedCatIds.has(String(c.id).toLowerCase()))
    .map(c => ({
      loc: `${siteUrl}/categorie/${encodeURIComponent((c.id || '').toLowerCase().replace(/_/g, '-'))}`,
      priority: '0.8',
      changefreq: 'daily'
    }));

  const videoEntries = (db.videos || []).filter(v => v.status === 'approved').slice(0, 5000).map(v => {
    const rawPub = v.publishedAt || v.createdAt;
    const pubDate = rawPub ? rawPub.split('T')[0] : today;
    
    // Ensure absolute thumbnail URL
    let fullThumb = v.thumbnail || `${siteUrl}/revedeq-og.jpg`;
    if (!fullThumb.startsWith('http://') && !fullThumb.startsWith('https://')) {
      fullThumb = `${siteUrl}${fullThumb.startsWith('/') ? '' : '/'}${fullThumb}`;
    }
    fullThumb = escapeHtmlServer(fullThumb);

    const cleanTitle = escapeHtmlServer(v.title || 'Vidéo Porno Amateur Rêve de Q');
    const cleanDescText = String(v.description || v.title || 'Vidéo porno amateur streaming 100% gratuit sur Rêve de Q.')
      .replace(/Bienvenue dans le presse-papiers[^.]*\.?/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, 1000);
    const cleanDesc = escapeHtmlServer(cleanDescText);
    const pageUrl = `${siteUrl}${buildVideoPath(v)}`;
    const libraryId = (process.env.BUNNY_STREAM_LIBRARY_ID || '789547').trim();

    // Player embed URL (must be distinct from the HTML landing page URL)
    let playerEmbedUrl = v.iframeUrl;
    if (!playerEmbedUrl && v.bunnyVideoId) {
      playerEmbedUrl = `https://iframe.mediadelivery.net/embed/${libraryId}/${v.bunnyVideoId}?autoplay=false&preload=true`;
    }
    const safePlayerLoc = playerEmbedUrl ? escapeHtmlServer(playerEmbedUrl) : '';
    const safeContentLoc = v.videoUrl ? escapeHtmlServer(v.videoUrl) : '';

    let mediaTags = '';
    if (safePlayerLoc) {
      mediaTags += `\n      <video:player_loc allow_embed="yes">${safePlayerLoc}</video:player_loc>`;
    }
    if (safeContentLoc) {
      mediaTags += `\n      <video:content_loc>${safeContentLoc}</video:content_loc>`;
    }

    // Parse duration in seconds if available
    let durationTag = '';
    if (v.duration && typeof v.duration === 'string') {
      const parts = v.duration.trim().split(':').map(n => parseInt(n, 10));
      let sec = 0;
      if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
        sec = parts[0] * 60 + parts[1];
      } else if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
        sec = parts[0] * 3600 + parts[1] * 60 + parts[2];
      }
      if (sec > 0 && sec < 28800) {
        durationTag = `\n      <video:duration>${sec}</video:duration>`;
      }
    }

    return `  <url>
    <loc>${pageUrl}</loc>
    <lastmod>${pubDate}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
    <video:video>
      <video:thumbnail_loc>${fullThumb}</video:thumbnail_loc>
      <video:title>${cleanTitle}</video:title>
      <video:description>${cleanDesc}</video:description>${mediaTags}${durationTag}
      <video:publication_date>${pubDate}</video:publication_date>
      <video:family_friendly>no</video:family_friendly>
      <video:tag>prono</video:tag>
      <video:tag>prono amateur</video:tag>
      <video:tag>sexe</video:tag>
      <video:tag>baise</video:tag>
      <video:tag>porno amateur</video:tag>
    </video:video>
  </url>`;
  });

  const regionUrls = SEO_REGIONS.map(r => ({
    loc: `${siteUrl}/region/${encodeURIComponent(r.slug)}`,
    priority: '0.85',
    changefreq: 'daily'
  }));

  const cityUrls = SEO_CITIES.map(c => ({
    loc: `${siteUrl}/ville/${encodeURIComponent(c.slug)}`,
    priority: '0.85',
    changefreq: 'daily'
  }));

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${staticUrls.map(u => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n')}
${regionUrls.map(u => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n')}
${cityUrls.map(u => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n')}
${categoryUrls.map(u => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n')}
${videoEntries.join('\n')}
</urlset>`;

  res.set('Content-Type', 'application/xml; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400');
  res.set('Vercel-CDN-Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400');
  res.send(xml);
});

// Auto-generated RSS 2.0 Feed for X / Telegram / Aggregators Auto-Publishing
app.get('/rss.xml', async (req, res) => {
  await syncDbFromCloud().catch(() => {});
  const db = loadDb();
  const siteUrl = SITE_URL;
  const approved = (db.videos || [])
    .filter(v => v.status === 'approved')
    .map(v => resolveVideoThumbnail(v))
    .sort((a, b) => new Date(b.publishedAt || b.createdAt || 0) - new Date(a.publishedAt || a.createdAt || 0))
    .slice(0, 50);

  const itemsXml = approved.map(v => {
    const link = `${siteUrl}${buildVideoPath(v)}`;
    const pubDate = new Date(v.publishedAt || v.createdAt || Date.now()).toUTCString();
    const title = escapeHtmlServer(v.title || 'Vidéo Porno Amateur Rêve de Q');
    const region = escapeHtmlServer(v.region || 'France');
    const desc = escapeHtmlServer((v.description || `${v.title || 'Vidéo amateur'} — Streaming porno amateur gratuit sur Rêve de Q (${v.region || 'France'}).`).slice(0, 600));
    let thumb = v.thumbnail || `${siteUrl}/revedeq-og.jpg`;
    if (!thumb.startsWith('http://') && !thumb.startsWith('https://')) {
      thumb = `${siteUrl}${thumb.startsWith('/') ? '' : '/'}${thumb}`;
    }
    return `  <item>
    <title>${title}</title>
    <link>${link}</link>
    <guid isPermaLink="true">${link}</guid>
    <pubDate>${pubDate}</pubDate>
    <category>${region}</category>
    <description>${desc}</description>
    <enclosure url="${escapeHtmlServer(thumb)}" type="image/jpeg" />
  </item>`;
  }).join('\n');

  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Rêve de Q - Vidéos Porno Amateur &amp; Sexe Réel Gratuit</title>
  <link>${siteUrl}</link>
  <atom:link href="${siteUrl}/rss.xml" rel="self" type="application/rss+xml" />
  <description>Dernières vidéos porno amateur françaises, sextapes et contenus sexe réels par région sur revedeq.fr.</description>
  <language>fr-FR</language>
  <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${itemsXml}
</channel>
</rss>`;

  res.set('Content-Type', 'application/rss+xml; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=1800, s-maxage=21600, stale-while-revalidate=86400');
  res.set('Vercel-CDN-Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400');
  res.send(rssXml);
});

// Direct Clean URLs with Dynamic Server-Side SEO & Meta Pre-rendering
app.get([
  '/',
  '/upload',
  '/deposer',
  '/categories',
  '/explorer',
  '/vip',
  '/abonnement',
  '/messages',
  '/messages/:username',
  '/profil',
  '/compte',
  '/connexion',
  '/profil/:username',
  '/faq',
  '/admin',
  '/video/:id',
  '/video/:id/:slug',
  '/categorie/:slug',
  '/categories/:slug',
  '/region/:slug',
  '/regions/:slug',
  '/ville/:slug',
  '/villes/:slug',
  '/contact',
  '/mentions-legales',
  '/cgu',
  '/confidentialite',
  '/reclamations',
  '/signaler',
  '/protection-mineurs',
  '/proposer-categorie'
], renderSeoPage);

// SPA Fallback with SEO Pre-rendering
app.use(renderSeoPage);


if (process.env.NODE_ENV !== 'production' || require.main === module) {
  app.listen(PORT, () => {
    console.log(` Serveur démarré avec succès sur http://localhost:${PORT}`);
  });
}

module.exports = app;
