const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { supabase } = require('./supabase');

const PRIVATE_STATE_BUCKET = 'private-state';
const LEGACY_PUBLIC_BUCKET = 'thumbnails';
const STATE_FILE_NAME = 'videohub_db_state.json';

const LOCAL_DB_PATH = path.join(__dirname, 'data.json');
const TMP_DB_PATH = path.join('/tmp', 'data.json');

function getDbPath() {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return TMP_DB_PATH;
  }
  return LOCAL_DB_PATH;
}

const defaultData = {
  users: [
    {
      id: "user_admin_main",
      username: "Administrateur",
      email: "ia.project.pro2k26@gmail.com",
      passwordHash: bcrypt.hashSync(process.env.DEFAULT_ADMIN_PASSWORD || crypto.randomBytes(24).toString('hex'), 10),
      role: "admin",
      isVip: true,
      vipExpiry: "2030-01-01",
      avatar: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80",
      bio: "Administrateur principal de la plateforme",
      createdAt: new Date().toISOString()
    }
  ],
  categories: [
    { id: "all", name: "Tous les flux", icon: "", isSystem: true, description: "Flux général de toutes les vidéos" }
  ],
  videos: [],
  comments: [],
  reports: [],
  contactMessages: [],
  logs: [
    {
      id: "log_reset",
      action: "Initialisation",
      details: "Plateforme initialisée.",
      date: new Date().toISOString()
    }
  ],
  faqs: [
    {
      id: "faq_1",
      question: "Comment ajouter une nouvelle catégorie ?",
      answer: "L'administrateur peut créer de nouvelles catégories thématiques en direct depuis l'Espace Administrateur (onglet Catégories) ou via le bouton '+ Catégorie'."
    },
    {
      "id": "faq_2",
      question: "Comment poster une vidéo ?",
      answer: "Rendez-vous dans l'onglet 'Ta vidéo'. Vous pouvez sélectionner un fichier vidéo, renseigner votre email, votre région de France et une description."
    },
    {
      "id": "faq_3",
      question: "Que contient l'abonnement VIP à 9,99€ ?",
      answer: "L'accès VIP à 9,99€ vous octroie : la publication en ultra haute définition (4K/HD), le badge VIP officiel, la mise en avant de vos vidéos en tête de flux et une navigation sans publicité."
    }
  ],
  settings: {
    requireVideoModeration: true
  },
  newsletterSubscribers: []
};

function normalizeData(db) {
  if (!db || typeof db !== 'object') {
    db = JSON.parse(JSON.stringify(defaultData));
  }
  if (!db.settings || typeof db.settings !== 'object') {
    db.settings = { requireVideoModeration: true };
  } else {
    db.settings.requireVideoModeration = true;
  }
  if (!Array.isArray(db.users)) db.users = [];
  if (!Array.isArray(db.categories)) db.categories = [];
  if (!Array.isArray(db.videos)) db.videos = [];
  if (!Array.isArray(db.comments)) db.comments = [];
  if (!Array.isArray(db.reports)) db.reports = [];
  if (!Array.isArray(db.contactMessages)) db.contactMessages = [];
  if (!Array.isArray(db.messages)) db.messages = [];
  if (!Array.isArray(db.logs)) db.logs = [];
  if (!Array.isArray(db.faqs)) db.faqs = [];
  if (!Array.isArray(db.newsletterSubscribers)) db.newsletterSubscribers = [];
  if (!Array.isArray(db.adminTrustedIps)) db.adminTrustedIps = [];
  if (!Array.isArray(db.deletedVideoIds)) db.deletedVideoIds = [];

  // Ensure admin user is always present
  const adminExists = db.users.some(u => (u.email || '').toLowerCase() === 'ia.project.pro2k26@gmail.com');
  if (!adminExists && defaultData.users && defaultData.users[0]) {
    db.users.unshift(JSON.parse(JSON.stringify(defaultData.users[0])));
  }

  // Purge lingering deleted account
  db.users = db.users.filter(u => {
    const email = (u.email || '').trim().toLowerCase();
    const uname = (u.username || '').trim().toLowerCase();
    if (u.id === 'user_1792747972398' || (email === 'pourgroupesnap@gmail.com' && uname === 'zizi')) {
      return false;
    }
    return true;
  });

  // Purge obsolete/resolved/spam contact messages
  if (Array.isArray(db.contactMessages)) {
    db.contactMessages = db.contactMessages.filter(m => {
      if (!m || m.id === 'contact_1793169279670_bnhy') return false;
      const email = String(m.email || '').toLowerCase();
      const msg = String(m.message || '').toLowerCase();
      if (email.endsWith('@probox.my.id')) return false;
      if (msg.includes('unpartage.online') || msg.includes('onpartage.online')) return false;
      return true;
    });
  }

  const seen = new Set();
  db.categories = db.categories.filter(c => {
    const key = (c.name || '').trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    if (!c.status) c.status = 'approved';
    return true;
  });

  const userIdSet = new Set((db.users || []).map(u => u.id).filter(Boolean));
  const todayStr = new Date().toISOString().split('T')[0];
  db.videos.forEach(v => {
    // Deduplicate base64 authorAvatar from videos when user record exists (prevents 30x cloud state bloat)
    if (v.authorId && userIdSet.has(v.authorId) && typeof v.authorAvatar === 'string' && v.authorAvatar.startsWith('data:')) {
      v.authorAvatar = null;
    }
    // Automatically reset daily spotlight when the calendar date changes
    if (v.isDailyFeatured && v.featuredDate && v.featuredDate !== todayStr) {
      v.isDailyFeatured = false;
      v.featuredDate = null;
    }
    if (!v.categories || !Array.isArray(v.categories)) {
      v.categories = v.category ? [v.category] : [];
    }
    // Fix legacy placeholder 'tech' category
    if (v.category === 'tech' || v.categories.includes('tech')) {
      const lowerTitle = (v.title || '').toLowerCase();
      if (lowerTitle.includes('renoi') || lowerTitle.includes('cul')) {
        v.categories = ['gros_cul', 'snap', 'black', 'amateur_francais'];
        v.category = 'gros_cul';
      } else {
        v.categories = ['amateur'];
        v.category = 'amateur';
      }
    }
  });

  // Centralize all comments into db.comments and sync with videos
  const commentMap = new Map();
  (db.comments || []).forEach(c => { if (c.id) commentMap.set(c.id, c); });
  (db.videos || []).forEach(v => {
    (v.comments || []).forEach(c => {
      if (c.id && !commentMap.has(c.id)) {
        if (!c.videoId) c.videoId = v.id;
        commentMap.set(c.id, c);
      }
    });
  });
  db.comments = Array.from(commentMap.values());
  db.videos.forEach(v => {
    v.comments = db.comments.filter(c => c.videoId === v.id);
  });

  return db;
}

function mergeDbStates(local, remote) {
  if (!remote || !Array.isArray(remote.users)) return local;
  if (!local || !Array.isArray(local.users)) return remote;

  // Merge users uniquely by ID and email
  const userMap = new Map();
  (remote.users || []).forEach(u => {
    const key = (u.email || u.id || '').trim().toLowerCase();
    if (key) userMap.set(key, u);
  });
  (local.users || []).forEach(u => {
    const key = (u.email || u.id || '').trim().toLowerCase();
    if (key) {
      if (userMap.has(key)) {
        userMap.set(key, { ...userMap.get(key), ...u });
      } else {
        userMap.set(key, u);
      }
    }
  });

  // Track explicitly deleted video IDs so stale lambdas never resurrect deleted videos
  const deletedVideoIds = Array.from(new Set([
    ...(Array.isArray(remote.deletedVideoIds) ? remote.deletedVideoIds : []),
    ...(Array.isArray(local.deletedVideoIds) ? local.deletedVideoIds : [])
  ])).slice(-150);
  const deletedSet = new Set(deletedVideoIds);

  // Merge videos uniquely by ID without letting a stale 'pending' lambda clobber an 'approved' video
  const videoMap = new Map();
  (remote.videos || []).forEach(v => {
    if (v && v.id && !deletedSet.has(v.id)) videoMap.set(v.id, v);
  });
  (local.videos || []).forEach(v => {
    if (!v || !v.id || deletedSet.has(v.id)) return;
    const prev = videoMap.get(v.id);
    if (!prev) {
      videoMap.set(v.id, v);
      return;
    }
    const merged = { ...prev, ...v };
    // Never regress an approved video back to pending due to a stale serverless instance
    if (prev.status === 'approved' && v.status === 'pending' && !(v.statusUpdatedAt && v.statusUpdatedAt > (prev.statusUpdatedAt || 0))) {
      merged.status = 'approved';
      merged.publishedAt = prev.publishedAt || v.publishedAt;
      if (prev.statusUpdatedAt) merged.statusUpdatedAt = prev.statusUpdatedAt;
    }
    merged.views = Math.max(Number(prev.views) || 0, Number(v.views) || 0);
    videoMap.set(v.id, merged);
  });

  // Merge categories uniquely by name / id
  const catMap = new Map();
  (remote.categories || []).forEach(c => { const k = (c.id || c.name || '').toLowerCase(); if (k) catMap.set(k, c); });
  (local.categories || []).forEach(c => { const k = (c.id || c.name || '').toLowerCase(); if (k) catMap.set(k, c); });

  // Merge reports uniquely by ID
  const reportMap = new Map();
  (remote.reports || []).forEach(r => { if (r.id) reportMap.set(r.id, r); });
  (local.reports || []).forEach(r => { if (r.id) reportMap.set(r.id, r); });

  // Merge contactMessages uniquely by ID
  const contactMap = new Map();
  (remote.contactMessages || []).forEach(m => { if (m.id) contactMap.set(m.id, m); });
  (local.contactMessages || []).forEach(m => { if (m.id) contactMap.set(m.id, m); });

  // Merge direct messages uniquely by ID
  const directMessagesMap = new Map();
  (remote.messages || []).forEach(m => { if (m.id) directMessagesMap.set(m.id, m); });
  (local.messages || []).forEach(m => { if (m.id) directMessagesMap.set(m.id, m); });

  // Merge comments uniquely by ID
  const commentMap = new Map();
  (remote.comments || []).forEach(c => { if (c.id) commentMap.set(c.id, c); });
  (local.comments || []).forEach(c => { if (c.id) commentMap.set(c.id, c); });
  (remote.videos || []).forEach(v => { (v.comments || []).forEach(c => { if (c.id) commentMap.set(c.id, c); }); });
  (local.videos || []).forEach(v => { (v.comments || []).forEach(c => { if (c.id) commentMap.set(c.id, c); }); });
  const allComments = Array.from(commentMap.values());

  const mergedVideos = Array.from(videoMap.values()).map(v => ({
    ...v,
    comments: allComments.filter(c => c.videoId === v.id)
  }));

  // Merge newsletterSubscribers uniquely by email
  const newsletterMap = new Map();
  (remote.newsletterSubscribers || []).forEach(s => {
    const k = (s && s.email ? String(s.email).trim().toLowerCase() : '');
    if (k) newsletterMap.set(k, s);
  });
  (local.newsletterSubscribers || []).forEach(s => {
    const k = (s && s.email ? String(s.email).trim().toLowerCase() : '');
    if (k) newsletterMap.set(k, s);
  });

  // Merge adminTrustedIps uniquely by ipHash (keep latest expiresAt)
  const trustedIpMap = new Map();
  const nowTs = Date.now();
  [...(remote.adminTrustedIps || []), ...(local.adminTrustedIps || [])].forEach(entry => {
    if (!entry || !entry.ipHash || !entry.expiresAt || entry.expiresAt <= nowTs) return;
    const prev = trustedIpMap.get(entry.ipHash);
    if (!prev || entry.expiresAt > prev.expiresAt) {
      trustedIpMap.set(entry.ipHash, entry);
    }
  });

  return {
    ...remote,
    ...local,
    users: Array.from(userMap.values()),
    videos: mergedVideos,
    categories: Array.from(catMap.values()),
    reports: Array.from(reportMap.values()),
    contactMessages: Array.from(contactMap.values()),
    messages: Array.from(directMessagesMap.values()),
    comments: allComments,
    newsletterSubscribers: Array.from(newsletterMap.values()),
    adminTrustedIps: Array.from(trustedIpMap.values()).slice(-10),
    deletedVideoIds
  };
}


let memoryDb = null;
let lastCloudDownload = 0;
let privateBucketReady = false;
let cleanedLegacyPublicState = false;
let supabaseStorageDisabled = false;

function isDisabledSupabaseError(err) {
  const msg = String(err && (err.message || err.error || err) || '');
  return /legacy api keys are disabled|invalid api key|jwt/i.test(msg);
}

async function ensurePrivateBucket() {
  if (!supabase || supabaseStorageDisabled || privateBucketReady) return !supabaseStorageDisabled;
  try {
    const { data, error } = await supabase.storage.getBucket(PRIVATE_STATE_BUCKET);
    if (error && isDisabledSupabaseError(error)) {
      supabaseStorageDisabled = true;
      return false;
    }
    if (data && !error) {
      if (data.public) {
        await supabase.storage.updateBucket(PRIVATE_STATE_BUCKET, { public: false });
      }
      privateBucketReady = true;
      return true;
    }
    const { error: createErr } = await supabase.storage.createBucket(PRIVATE_STATE_BUCKET, { public: false });
    if (!createErr || /already exists/i.test(createErr.message || '')) {
      privateBucketReady = true;
      return true;
    }
  } catch (e) {}
  return false;
}

async function cleanupLegacyPublicState() {
  if (!supabase || cleanedLegacyPublicState) return;
  cleanedLegacyPublicState = true;
  try {
    await supabase.storage.from(LEGACY_PUBLIC_BUCKET).remove([STATE_FILE_NAME, 'test_ping.json']);
  } catch (e) {}
}

const https = require('https');
const zlib = require('zlib');

const BUNNY_STATE_VIDEO_GUID = '1efadacb-3927-4066-ab6f-955d28def06f';
let bunnyWriteQueue = Promise.resolve();

function getStateEncryptionKey() {
  const secret = (process.env.DB_STATE_ENCRYPTION_KEY || process.env.JWT_SECRET || process.env.BUNNY_STREAM_API_KEY || '').trim();
  if (!secret) return null;
  return crypto.createHash('sha256').update(secret).digest();
}

function encryptStateBuffer(gzBuffer) {
  const key = getStateEncryptionKey();
  if (!key) return gzBuffer.toString('base64');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(gzBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('base64')}`;
}

function decryptStateToJson(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') return null;
  if (rawValue.startsWith('enc1:')) {
    const parts = rawValue.split(':');
    if (parts.length !== 4) return null;
    const key = getStateEncryptionKey();
    if (!key) return null;
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const ciphertext = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const gzBuffer = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(zlib.gunzipSync(gzBuffer).toString('utf-8'));
  }
  // Backwards-compatible legacy gzip+base64 state
  const jsonText = zlib.gunzipSync(Buffer.from(rawValue, 'base64')).toString('utf-8');
  return JSON.parse(jsonText);
}

function syncDbFromBunnyState() {
  return new Promise((resolve) => {
    const libId = (process.env.BUNNY_STREAM_LIBRARY_ID || '').trim();
    const apiKey = (process.env.BUNNY_STREAM_API_KEY || '').trim();
    if (!libId || !apiKey) return resolve(null);
    const req = https.get({
      hostname: 'video.bunnycdn.com',
      path: `/library/${libId}/videos/${BUNNY_STATE_VIDEO_GUID}`,
      headers: { 'AccessKey': apiKey, 'Accept': 'application/json' },
      timeout: 8000
    }, (res) => {
      if (res.statusCode !== 200) return resolve(null);
      let body = '';
      res.on('data', d => body += d);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          const tag = (parsed.metaTags || []).find(t => t && t.property === 'db_state_gz');
          if (!tag || !tag.value) return resolve(null);
          resolve(decryptStateToJson(tag.value));
        } catch (e) {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

function syncDbToBunnyStateOnce(libId, apiKey, payload) {
  return new Promise((resolve) => {
    try {
      const req = https.request({
        hostname: 'video.bunnycdn.com',
        path: `/library/${libId}/videos/${BUNNY_STATE_VIDEO_GUID}`,
        method: 'POST',
        headers: {
          'AccessKey': apiKey,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: 10000
      }, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.write(payload);
      req.end();
    } catch (e) {
      resolve(false);
    }
  });
}

async function syncDbToBunnyState(dbObj) {
  const libId = (process.env.BUNNY_STREAM_LIBRARY_ID || '').trim();
  const apiKey = (process.env.BUNNY_STREAM_API_KEY || '').trim();
  if (!libId || !apiKey || !dbObj) return false;
  const runWrite = async () => {
    try {
      const gzBuffer = zlib.gzipSync(JSON.stringify(dbObj));
      const encoded = encryptStateBuffer(gzBuffer);
      const payload = JSON.stringify({ metaTags: [{ property: 'db_state_gz', value: encoded }] });
      const ok = await syncDbToBunnyStateOnce(libId, apiKey, payload);
      if (ok) return true;
      return await syncDbToBunnyStateOnce(libId, apiKey, payload);
    } catch (e) {
      return false;
    }
  };
  const next = bunnyWriteQueue.then(runWrite, runWrite);
  bunnyWriteQueue = next.catch(() => {});
  return next;
}

function getBundledSeedDb() {
  if (fs.existsSync(LOCAL_DB_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(LOCAL_DB_PATH, 'utf-8'));
    } catch (e) {}
  }
  return null;
}

async function syncDbFromCloud(force = false) {
  const now = Date.now();
  if (!force && now - lastCloudDownload < 1000 && memoryDb) {
    return memoryDb;
  }
  try {
    let remoteDb = null;
    let migratedFromLegacy = false;

    if (supabase && !supabaseStorageDisabled) {
      const bucketOk = await ensurePrivateBucket();
      if (bucketOk && !supabaseStorageDisabled) {
        let { data, error } = await supabase.storage.from(PRIVATE_STATE_BUCKET).download(STATE_FILE_NAME);
        if (error && isDisabledSupabaseError(error)) {
          supabaseStorageDisabled = true;
          data = null;
        }

        if (!supabaseStorageDisabled && (error || !data)) {
          const legacyRes = await supabase.storage.from(LEGACY_PUBLIC_BUCKET).download(STATE_FILE_NAME);
          if (legacyRes.error && isDisabledSupabaseError(legacyRes.error)) {
            supabaseStorageDisabled = true;
          } else if (!legacyRes.error && legacyRes.data) {
            data = legacyRes.data;
            migratedFromLegacy = true;
          }
        }

        if (data) {
          const buf = Buffer.from(await data.arrayBuffer());
          const text = buf.toString('utf-8');
          if (text && text.trim().length > 0) {
            remoteDb = JSON.parse(text);
          }
        }
      }
    }

    // Fallback to Bunny Stream encrypted/gzipped state when Supabase legacy keys are disabled
    if (!remoteDb) {
      remoteDb = await syncDbFromBunnyState();
    }

    if (remoteDb && Array.isArray(remoteDb.users) && remoteDb.users.length > 0) {
      // Guard against stale CDN cache overwriting newer in-memory local modifications
      if (memoryDb && memoryDb._updatedAt && remoteDb._updatedAt && remoteDb._updatedAt < memoryDb._updatedAt && (memoryDb.videos || []).length >= (remoteDb.videos || []).length) {
        return memoryDb;
      }
      const bundled = getBundledSeedDb();
      let mergedWithSeed = false;
      if (bundled && Array.isArray(bundled.videos) && bundled.videos.length > 0 && (!Array.isArray(remoteDb.videos) || remoteDb.videos.length === 0)) {
        remoteDb = mergeDbStates(bundled, remoteDb);
        mergedWithSeed = true;
      }
      const remoteHadObsolete = Array.isArray(remoteDb.contactMessages) && remoteDb.contactMessages.some(m =>
        !m ||
        m.id === 'contact_1793169279670_bnhy' ||
        String(m.email || '').toLowerCase().endsWith('@probox.my.id') ||
        /unpartage\.online|onpartage\.online/i.test(String(m.message || ''))
      );
      memoryDb = normalizeData(remoteDb);
      lastCloudDownload = Date.now();
      const targetPath = getDbPath();
      try {
        fs.writeFileSync(targetPath, JSON.stringify(memoryDb, null, 2), 'utf-8');
      } catch (e) {}
      if (migratedFromLegacy || remoteHadObsolete || mergedWithSeed) {
        await syncDbToCloud(memoryDb);
      }
      cleanupLegacyPublicState().catch(() => {});
      return memoryDb;
    }
  } catch (err) {
    // Ignore if not present yet
  }
  return null;
}

async function syncDbToCloud(data) {
  if (!data) return;
  try {
    const bundled = getBundledSeedDb();
    if (bundled && Array.isArray(bundled.videos) && bundled.videos.length > 0 && (!Array.isArray(data.videos) || data.videos.length === 0)) {
      data = mergeDbStates(bundled, data);
    }
    // Read-Merge-Write against latest Bunny cloud state to prevent concurrent serverless lambdas from clobbering approvals/uploads
    try {
      const latestRemote = await syncDbFromBunnyState();
      if (latestRemote && Array.isArray(latestRemote.users) && latestRemote.users.length > 0) {
        data = mergeDbStates(data, latestRemote);
      }
    } catch (e) {}
    data._updatedAt = Date.now();
    memoryDb = normalizeData(data);
    lastCloudDownload = Date.now();
    const targetPath = getDbPath();
    try {
      fs.writeFileSync(targetPath, JSON.stringify(memoryDb, null, 2), 'utf-8');
    } catch (e) {}

    // Always persist to Bunny Stream state backup so serverless lambdas stay in sync even if Supabase keys are disabled
    const bunnySaved = await syncDbToBunnyState(memoryDb);
    let supabaseSaved = false;

    if (supabase && !supabaseStorageDisabled) {
      const bucketOk = await ensurePrivateBucket();
      if (bucketOk && !supabaseStorageDisabled) {
        const jsonStr = JSON.stringify(memoryDb, null, 2);
        const { error } = await supabase.storage.from(PRIVATE_STATE_BUCKET).upload(STATE_FILE_NAME, jsonStr, {
          contentType: 'application/json',
          cacheControl: '0',
          upsert: true
        });
        if (error) {
          if (isDisabledSupabaseError(error)) {
            supabaseStorageDisabled = true;
          }
          console.error('[Database Cloud Upload Error]:', error.message);
        } else {
          supabaseSaved = true;
          cleanupLegacyPublicState().catch(() => {});
        }
      }
    }
    return Boolean(bunnySaved || supabaseSaved);
  } catch (err) {
    console.error('[Database Cloud Save Error]:', err.message);
    return false;
  }
}

function loadDb() {
  if (memoryDb && Array.isArray(memoryDb.videos) && memoryDb.videos.length > 0) {
    return memoryDb;
  }

  const targetPath = getDbPath();
  const bundled = getBundledSeedDb();

  // Try /tmp/data.json first on serverless, merged with bundled seed if /tmp has 0 videos
  if (fs.existsSync(targetPath)) {
    try {
      const raw = fs.readFileSync(targetPath, 'utf-8');
      let data = JSON.parse(raw);
      if (bundled && Array.isArray(bundled.videos) && bundled.videos.length > 0 && (!Array.isArray(data.videos) || data.videos.length === 0)) {
        data = mergeDbStates(bundled, data);
      }
      memoryDb = normalizeData(data);
      return memoryDb;
    } catch (e) {}
  }

  // Check bundled data.json
  if (bundled) {
    try {
      memoryDb = normalizeData(bundled);
      try {
        fs.writeFileSync(targetPath, JSON.stringify(memoryDb, null, 2), 'utf-8');
      } catch (err) {}
      return memoryDb;
    } catch (e) {}
  }

  memoryDb = normalizeData(JSON.parse(JSON.stringify(defaultData)));
  try {
    fs.writeFileSync(targetPath, JSON.stringify(memoryDb, null, 2), 'utf-8');
  } catch (err) {}
  return memoryDb;
}

function saveDb(data) {
  memoryDb = data;
  const targetPath = getDbPath();
  try {
    fs.writeFileSync(targetPath, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    try {
      fs.writeFileSync(TMP_DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
    } catch (err) {}
  }
}

module.exports = {
  loadDb,
  saveDb,
  syncDbFromCloud,
  syncDbToCloud
};
