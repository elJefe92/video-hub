// Main App Controller
let allVideosList = [];
let allCategoriesList = [];
let activeCategory = 'all';
let currentPlayingVideo = null;
let isVipTeaserActive = false;
let lastActiveTab = 'accueil';
let selectedExplorerTags = new Set();
let currentFeedPage = 1;
const VIDEOS_PER_PAGE = 10;

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ==================== AD & CAMPAIGN ATTRIBUTION ENGINE (SEA & ADULT NETWORKS) ====================
function initCampaignAttribution() {
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const trackingKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'clickid', 'subid', 'zoneid', 'cid'];
    let hasNewParams = false;
    const attribution = JSON.parse(sessionStorage.getItem('rdq_campaign_attribution') || '{}');

    trackingKeys.forEach(key => {
      const val = urlParams.get(key);
      if (val) {
        attribution[key] = val.trim();
        hasNewParams = true;
      }
    });

    if (document.referrer && !attribution.referrer) {
      attribution.referrer = document.referrer;
      hasNewParams = true;
    }

    if (hasNewParams) {
      attribution.firstSeen = attribution.firstSeen || new Date().toISOString();
      sessionStorage.setItem('rdq_campaign_attribution', JSON.stringify(attribution));
      localStorage.setItem('rdq_last_campaign', JSON.stringify(attribution));
    }
  } catch (e) {}
}

// Global Conversion Event Dispatcher for Analytics / Postbacks
window.rdqTrackEvent = function(eventName, eventData = {}) {
  try {
    const attribution = JSON.parse(sessionStorage.getItem('rdq_campaign_attribution') || '{}');
    const payload = {
      event: eventName,
      timestamp: new Date().toISOString(),
      url: window.location.href,
      attribution,
      ...eventData
    };
    if (window.dataLayer && Array.isArray(window.dataLayer)) {
      window.dataLayer.push(payload);
    }
  } catch (e) {}
};

let _rdqAppBootstrapped = false;

function isAgeGatePassed() {
  if (document.documentElement.classList.contains('age-verified')) return true;
  try {
    const verifiedUntil = localStorage.getItem('videohub_age_verified_until');
    return Boolean(verifiedUntil && Date.now() < parseInt(verifiedUntil, 10));
  } catch (e) {
    return false;
  }
}

async function bootstrapVerifiedApp() {
  if (_rdqAppBootstrapped) return;
  _rdqAppBootstrapped = true;

  await AUTH.init();
  await loadCategories();
  await loadFaqs();

  if (AUTH.isAdmin()) {
    await loadAdminStats();
    await loadAdminVideos();
  }

  if (AUTH.isLoggedIn()) {
    checkUnreadMessagesCount();
    setInterval(checkUnreadMessagesCount, 10000);
  }

  // Handle URL hash and path routing (loads initial videos once for the active route)
  handleUrlHash();
  window.addEventListener('hashchange', handleUrlHash);
  window.addEventListener('popstate', handleUrlHash);
}

document.addEventListener('DOMContentLoaded', async () => {
  initCampaignAttribution();
  initTheme();
  if (isAgeGatePassed()) {
    await bootstrapVerifiedApp();
  }
});

// ==================== THEME CONTROLLER (MODE SOMBRE / CLAIR) ====================
function initTheme() {
  const savedTheme = localStorage.getItem('francevideo_theme') || 'dark';
  applyTheme(savedTheme);
}

function applyTheme(theme) {
  const btn = document.getElementById('themeToggleBtn');
  const sideIcon = document.getElementById('sideThemeIcon');
  const sideLabel = document.getElementById('sideThemeLabel');

  if (theme === 'light') {
    document.body.classList.add('theme-light');
    if (btn) {
      btn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
      btn.title = "Passer au mode sombre";
    }
    if (sideIcon) {
      sideIcon.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
    }
    if (sideLabel) {
      sideLabel.textContent = "Passer au mode sombre";
    }
  } else {
    document.body.classList.remove('theme-light');
    if (btn) {
      btn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
      btn.title = "Passer au mode clair";
    }
    if (sideIcon) {
      sideIcon.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
    }
    if (sideLabel) {
      sideLabel.textContent = "Passer au mode clair";
    }
  }
  localStorage.setItem('francevideo_theme', theme);
  if (typeof renderActiveStars === 'function') {
    renderActiveStars(myActiveRating);
  }
}


function toggleTheme() {
  const isLight = document.body.classList.contains('theme-light');
  applyTheme(isLight ? 'dark' : 'light');
}

function handleUrlHash() {
  const pathname = window.location.pathname;
  const hash = window.location.hash.replace('#', '');
  const urlParams = new URLSearchParams(window.location.search);
  const catQuery = urlParams.get('cat') || urlParams.get('categorie') || urlParams.get('category');
  const videoQuery = urlParams.get('video');

  const pathParts = pathname.split('/').filter(Boolean);

  const docPages = [
    'contact',
    'mentions-legales',
    'cgu',
    'confidentialite',
    'reclamations',
    'signaler',
    'protection-mineurs',
    'proposer-categorie'
  ];

  // 1. Dedicated doc pages (/contact, /cgu, /mentions-legales, etc.)
  if (pathParts[0] && docPages.includes(pathParts[0])) {
    switchTab(pathParts[0], false);
    return;
  }

  // 2. /video/:id direct URLs
  if (pathParts[0] === 'video' && pathParts[1]) {
    const videoId = decodeURIComponent(pathParts[1]);
    openVideoPlayerModal(videoId);
    return;
  }

  // 3. ?video=:id query parameter
  if (videoQuery) {
    openVideoPlayerModal(videoQuery);
    return;
  }

  // 4. /upload or /deposer
  if (pathParts[0] === 'upload' || pathParts[0] === 'deposer') {
    switchTab('upload', false);
    return;
  }

  // 5. /vip or /abonnement
  if (pathParts[0] === 'vip' || pathParts[0] === 'abonnement') {
    switchTab('vip', false);
    return;
  }

  // 6. /categories or /explorer
  if (pathParts[0] === 'categories' || pathParts[0] === 'explorer') {
    if (pathParts[1]) {
      const rawSlug = decodeURIComponent(pathParts[1]).toLowerCase().replace(/_/g, '-');
      switchTab('accueil', false);
      const applyCat = () => {
        const found = (allCategoriesList || []).find(c =>
          c.id && (c.id.toLowerCase() === rawSlug || c.id.toLowerCase().replace(/_/g, '-') === rawSlug)
        );
        filterByCategory(found ? found.id : rawSlug, false);
      };
      if (allCategoriesList && allCategoriesList.length > 0) applyCat();
      else setTimeout(applyCat, 400);
      return;
    }
    switchTab('explorer', false);
    return;
  }

  // 7. /categorie/:slug
  if (pathParts[0] === 'categorie' && pathParts[1]) {
    const rawSlug = decodeURIComponent(pathParts[1]).toLowerCase().replace(/_/g, '-');
    switchTab('accueil', false);
    const applyCat = () => {
      const found = (allCategoriesList || []).find(c =>
        c.id && (c.id.toLowerCase() === rawSlug || c.id.toLowerCase().replace(/_/g, '-') === rawSlug)
      );
      filterByCategory(found ? found.id : rawSlug, false);
      if (typeof renderSeoBanner === 'function') {
        const catName = found ? found.name : rawSlug;
        renderSeoBanner({
          badge: 'CATÉGORIE',
          title: `Vidéos Porno Amateur : ${catName}`,
          description: `Découvrez notre sélection de vidéos porno amateur et sexe réel dans la catégorie « ${catName} », en streaming 100% gratuit et sans inscription sur Rêve de Q.`
        });
      }
    };
    if (allCategoriesList && allCategoriesList.length > 0) applyCat();
    else setTimeout(applyCat, 400);
    return;
  }

  // 7b. /region/:slug or /regions/:slug (D11 - Dedicated Regional SEO Pages)
  if ((pathParts[0] === 'region' || pathParts[0] === 'regions') && pathParts[1]) {
    const regionSlug = decodeURIComponent(pathParts[1]).toLowerCase().replace(/_/g, '-');
    navigateToRegion(regionSlug, false);
    return;
  }

  // 7c. /ville/:slug or /villes/:slug (25 Major French Cities SEO Pages)
  if ((pathParts[0] === 'ville' || pathParts[0] === 'villes') && pathParts[1]) {
    const citySlug = decodeURIComponent(pathParts[1]).toLowerCase().replace(/_/g, '-');
    navigateToCity(citySlug, false);
    return;
  }

  // 8. /profil or /compte or /connexion
  if (pathParts[0] === 'profil' || pathParts[0] === 'compte' || pathParts[0] === 'connexion') {
    if (pathParts[1]) {
      const username = decodeURIComponent(pathParts[1]);
      switchTab('accueil', false);
      setTimeout(() => openPublicUserProfile(username), 350);
      return;
    }
    switchTab('profil', false);
    return;
  }

  // 9. /messages or /messages/:username
  if (pathParts[0] === 'messages') {
    const partner = pathParts[1] ? decodeURIComponent(pathParts[1]) : null;
    switchTab('messages', false);
    if (partner) {
      setTimeout(() => openDedicatedChatWith({ username: partner }), 350);
    }
    return;
  }

  // 10. /faq
  if (pathParts[0] === 'faq') {
    switchTab('faq', false);
    return;
  }

  // 11. /admin
  if (pathParts[0] === 'admin' || pathname === '/admin' || hash === 'admin') {
    if (AUTH.isAdmin()) {
      switchTab('admin', false);
    } else {
      showToast("Accès refusé. L'Espace Administrateur est strictement réservé au compte officiel.");
      window.history.replaceState(null, '', '/');
      switchTab('accueil', false);
    }
    return;
  }

  // 12. If on root path / and playing video, close watch page
  if (currentPlayingVideo && pathParts.length === 0 && !hash) {
    closeWatchPage();
    return;
  }

  // 13. Query tag
  if (catQuery) {
    quickFilterByTag(catQuery);
    return;
  }

  // 14. Hash fallback support
  if (hash.startsWith('tag=') || hash.startsWith('category=') || hash.startsWith('categorie=') || hash.startsWith('cat=')) {
    const tag = hash.split('=')[1];
    quickFilterByTag(tag);
  } else if (hash === 'explorer') {
    switchTab('explorer', false);
  } else if (hash === 'vip') {
    switchTab('vip', false);
  } else if (hash === 'upload') {
    switchTab('upload', false);
  } else if (hash === 'faq') {
    switchTab('faq', false);
  } else if (hash === 'profil') {
    switchTab('profil', false);
  } else if (hash === 'messages' || hash.startsWith('messages?')) {
    switchTab('messages', false);
  } else if (docPages.includes(hash)) {
    switchTab(hash, false);
  } else {
    // Root default
    switchTab('accueil', false);
  }
}
window.handleUrlHash = handleUrlHash;


// Sidebar drawer toggle
function toggleSidebar(forceState) {
  const sidebar = document.getElementById('appSidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (!sidebar) return;

  const isOpen = sidebar.classList.contains('open');
  const shouldOpen = typeof forceState === 'boolean' ? forceState : !isOpen;

  if (shouldOpen) {
    sidebar.classList.add('open');
    if (backdrop) backdrop.classList.add('active');
  } else {
    sidebar.classList.remove('open');
    if (backdrop) backdrop.classList.remove('active');
  }
}

// Navigate to Admin URL /admin only if logged in as ia.project.pro2k26@gmail.com
function navigateToAdmin() {
  if (!AUTH.isAdmin()) {
    showToast("Accès refusé. L'Espace Administrateur est strictement réservé au compte ia.project.pro2k26@gmail.com");
    window.history.replaceState(null, '', '/');
    switchTab('accueil');
    return;
  }
  if (window.location.pathname !== '/admin') {
    window.history.pushState(null, '', '/admin');
  }
  switchTab('admin');
  toggleSidebar(false);
}

function closeSearchSuggestions() {
  const searchDropdown = document.getElementById('categorySearchSuggestions');
  if (searchDropdown) {
    searchDropdown.classList.add('hidden');
  }
}

const TAB_URL_MAP = {
  accueil: '/',
  upload: '/upload',
  explorer: '/categories',
  vip: '/vip',
  messages: '/messages',
  profil: '/profil',
  faq: '/faq',
  admin: '/admin',
  contact: '/contact',
  'mentions-legales': '/mentions-legales',
  cgu: '/cgu',
  confidentialite: '/confidentialite',
  reclamations: '/reclamations',
  signaler: '/signaler',
  'protection-mineurs': '/protection-mineurs',
  'proposer-categorie': '/proposer-categorie'
};

// Navigate from buttons/links with clean URL pushState and auto-close sidebar on mobile
function navigateToTab(tabName) {
  closeSearchSuggestions();
  if (tabName === 'admin') {
    navigateToAdmin();
    return;
  }
  switchTab(tabName, true);
  toggleSidebar(false);
}
window.navigateToTab = navigateToTab;

// Tab navigation controller with browser history pushState
function switchTab(tabName, shouldPushHistory = true) {
  closeSearchSuggestions();
  const docPages = [
    'contact',
    'mentions-legales',
    'cgu',
    'confidentialite',
    'reclamations',
    'signaler',
    'protection-mineurs',
    'proposer-categorie'
  ];

  if (tabName === 'admin') {
    if (!AUTH.isAdmin()) {
      showToast("Accès refusé. L'Espace Administrateur est strictement réservé au compte officiel.");
      window.history.replaceState(null, '', '/');
      tabName = 'accueil';
    } else {
      if (shouldPushHistory && window.location.pathname !== '/admin') {
        window.history.pushState({ tab: 'admin' }, '', '/admin');
      }
    }
  } else if (tabName === 'vip') {
    if (shouldPushHistory && window.location.pathname !== '/vip') {
      window.history.pushState({ tab: 'vip' }, '', '/vip');
    }
  } else if (shouldPushHistory) {
    const targetUrl = TAB_URL_MAP[tabName] || (docPages.includes(tabName) ? `/${tabName}` : null);
    if (targetUrl && window.location.pathname !== targetUrl) {
      window.history.pushState({ tab: tabName }, '', targetUrl);
    }
  }

  // Handle player cleanup when switching away from watch page
  if (tabName !== 'watch') {
    if (window._currentHlsInstance) {
      try { window._currentHlsInstance.destroy(); } catch (e) {}
      window._currentHlsInstance = null;
    }
    const player = document.getElementById('modalVideoPlayer');
    if (player) {
      player.ontimeupdate = null;
      if (!player.paused) {
        player.pause();
        player.removeAttribute('src');
        player.load();
      }
    }
    const paywallOverlay = document.getElementById('vipPaywallOverlay');
    if (paywallOverlay) paywallOverlay.classList.add('hidden');
    const teaserBadge = document.getElementById('vipTeaserBadge');
    if (teaserBadge) teaserBadge.classList.add('hidden');
    isVipTeaserActive = false;
    currentPlayingVideo = null;
    lastActiveTab = tabName;
  }

  const pageTitles = {
    contact: 'Nous contacter - Rêve de Q',
    'mentions-legales': 'Mentions Légales - Rêve de Q',
    cgu: 'Conditions Générales d\'Utilisation - Rêve de Q',
    confidentialite: 'Politique de Confidentialité (RGPD) - Rêve de Q',
    reclamations: 'Politique de Plaintes & Modération - Rêve de Q',
    signaler: 'Signaler un Contenu - Rêve de Q',
    'protection-mineurs': 'Protection des Mineurs (CSAM) - Rêve de Q',
    'proposer-categorie': 'Proposer une Catégorie - Rêve de Q',
    accueil: 'Rêve de Q — Vidéos Amateurs Françaises',
    explorer: 'Toutes les Catégories de Vidéos Adultes HD & 4K | Rêve de Q',
    vip: 'Abonnement Club VIP Privé - Streaming 4K & Zéro Pub | Rêve de Q',
    faq: 'Foire Aux Questions (FAQ) | Rêve de Q',
    profil: 'Mon Espace Membre & Profil | Rêve de Q',
    admin: 'Administration Officielle - Rêve de Q',
    messages: 'Messagerie Privée & Tchat Sécurisé | Rêve de Q'
  };
  if (pageTitles[tabName]) {
    document.title = pageTitles[tabName];
  }

  const tabs = [
    'accueil', 'explorer', 'upload', 'vip', 'faq', 'profil', 'admin', 'messages', 'watch',
    'contact', 'mentions-legales', 'cgu', 'confidentialite', 'reclamations', 'signaler', 'protection-mineurs', 'proposer-categorie'
  ];
  tabs.forEach(t => {
    const el = document.getElementById(`tab-${t}`);
    if (el) el.classList.remove('active');
  });

  const targetTab = document.getElementById(`tab-${tabName}`);
  if (targetTab) targetTab.classList.add('active');

  // Update mobile bottom nav active classes
  const bottomNavMap = {
    accueil: 'bottomNavAccueil',
    explorer: 'bottomNavExplorer',
    upload: 'bottomNavUpload',
    messages: 'bottomNavMessages',
    profil: 'bottomNavProfil'
  };
  Object.keys(bottomNavMap).forEach(key => {
    const btn = document.getElementById(bottomNavMap[key]);
    if (btn) btn.classList.toggle('active', key === tabName);
  });

  const navItems = ['accueil', 'upload', 'vip', 'faq', 'profil'];
  navItems.forEach(item => {
    const navBtn = document.getElementById(`nav-${item}`);
    if (navBtn) {
      navBtn.classList.toggle('active', item === tabName);
    }
  });

  // Update sidebar active classes
  const allSideItems = ['accueil', 'explorer', 'upload', 'vip', 'faq', 'profil', 'admin', 'messages'];
  allSideItems.forEach(item => {
    const sideBtn = document.getElementById(`side-nav-${item}`);
    if (sideBtn) {
      sideBtn.classList.toggle('active', item === tabName);
    }
  });

  // If opening explorer tab, refresh explorer data
  if (tabName === 'explorer') {
    loadExplorerData();
  }

  // If opening accueil tab, refresh videos
  if (tabName === 'accueil') {
    loadVideos();
  }

  // If opening messages tab, initialize dedicated messenger
  if (tabName === 'messages') {
    loadDedicatedMessenger();
  }

  // If opening profil tab, refresh user data and stats
  if (tabName === 'profil' && AUTH.isLoggedIn()) {
    if (typeof loadMyVideos === 'function') loadMyVideos();
    if (typeof loadAndShowFavorites === 'function') loadAndShowFavorites();
    if (typeof loadProfileHistory === 'function') loadProfileHistory();
    if (typeof loadProfilePlaylists === 'function') loadProfilePlaylists();
    if (typeof loadCreatorDashboard === 'function') loadCreatorDashboard();
  }

  // If opening admin tab, refresh data
  if (tabName === 'admin' && AUTH.isAdmin()) {
    loadAdminStats();
    loadAdminVideos();
    renderAdminCategoriesManager();
  }

  // Auto-fill user credentials across forms when navigating
  if (typeof autoFillUserCredentials === 'function') {
    autoFillUserCredentials();
  }

  // Scroll immediately to top for crisp new page feel
  window.scrollTo(0, 0);
}
window.switchTab = switchTab;

// ==================== CATEGORIES & SELECTORS ====================
async function loadCategories() {
  try {
    const res = await fetch('/api/categories');
    const data = await res.json();
    allCategoriesList = data.categories || [];
    renderCategoriesBar();
    renderSidebarCategories();
    populateMultiCategorySelectors();
    renderAdminCategoriesManager();
  } catch (err) {
    console.error('Error loading categories', err);
  }
}

function renderSidebarCategories() {
  const catContainer = document.getElementById('sidebarCategoriesList');
  if (!catContainer) return;

  catContainer.innerHTML = allCategoriesList.map(cat => {
    const isAct = activeCategory === cat.id;
    return `
      <li>
        <button class="sidebar-nav-item ${isAct ? 'active' : ''}" onclick="selectCategoryFromSidebar('${cat.id}')">
          <span class="sidebar-item-label">${cat.name}</span>
        </button>
      </li>
    `;
  }).join('');
}

function renderCategoriesBar() {
  const bar = document.getElementById('categoriesBar');
  if (!bar) return;

  bar.innerHTML = allCategoriesList.map(cat => `
    <button class="category-pill ${activeCategory === cat.id ? 'active' : ''}" onclick="filterByCategory('${cat.id}')">
      <span>${cat.name}</span>
    </button>
  `).join('');
}

function populateMultiCategorySelectors() {
  const uploadContainer = document.getElementById('uploadCategoriesMultiSelect');
  const editContainer = document.getElementById('editVideoCategoriesMultiSelect');

  const availableCats = allCategoriesList.filter(c => c.id !== 'all');

  const generateCheckboxes = (containerPrefix, defaultCheckedId = '') => {
    return availableCats.map(cat => `
      <label class="multi-cat-item ${cat.id === defaultCheckedId ? 'selected' : ''}" id="${containerPrefix}_label_${cat.id}">
        <input type="checkbox" value="${cat.id}" ${cat.id === defaultCheckedId ? 'checked' : ''} onchange="toggleCatCheckboxStyle(this, '${containerPrefix}')">
        <span>${cat.name}</span>
      </label>
    `).join('');
  };

  if (uploadContainer) {
    uploadContainer.innerHTML = generateCheckboxes('uploadCat');
  }
  if (editContainer) {
    editContainer.innerHTML = generateCheckboxes('editCat', '');
  }
}

function toggleCatCheckboxStyle(checkbox, containerPrefix) {
  const container = checkbox.closest('.multi-cat-selector');
  if (container && checkbox.checked) {
    const checkedBoxes = container.querySelectorAll('input[type="checkbox"]:checked');
    if (checkedBoxes.length > 5) {
      checkbox.checked = false;
      showToast('Vous pouvez sélectionner jusqu\'à 5 tags maximum.');
      return;
    }
  }

  const label = document.getElementById(`${containerPrefix}_label_${checkbox.value}`);
  if (label) {
    if (checkbox.checked) {
      label.classList.add('selected');
    } else {
      label.classList.remove('selected');
    }
  }

  updateCategorySelectionCounter(containerPrefix);
}

function updateCategorySelectionCounter(containerPrefix) {
  if (containerPrefix === 'uploadCat') {
    const container = document.getElementById('uploadCategoriesMultiSelect');
    const badge = document.getElementById('uploadCatCountBadge');
    if (container && badge) {
      const count = container.querySelectorAll('input[type="checkbox"]:checked').length;
      badge.textContent = `${count} / 5 sélectionnés`;
      if (count >= 5) {
        badge.style.color = '#ef4444';
        badge.style.background = 'rgba(239, 68, 68, 0.12)';
      } else {
        badge.style.color = 'var(--primary)';
        badge.style.background = 'rgba(249, 115, 22, 0.12)';
      }
    }
  } else if (containerPrefix === 'adminEditTag') {
    const container = document.getElementById('adminEditTagsMultiSelect');
    const badge = document.getElementById('adminEditTagsCountBadge');
    if (container && badge) {
      const count = container.querySelectorAll('input[type="checkbox"]:checked').length;
      badge.textContent = `${count} / 5 sélectionnés`;
      if (count >= 5) {
        badge.style.color = '#ef4444';
        badge.style.background = 'rgba(239, 68, 68, 0.12)';
      } else {
        badge.style.color = 'var(--primary)';
        badge.style.background = 'rgba(249, 115, 22, 0.12)';
      }
    }
  } else if (containerPrefix === 'editCat') {
    const container = document.getElementById('editVideoCategoriesMultiSelect');
    const badge = document.getElementById('editCatCountBadge');
    if (container && badge) {
      const count = container.querySelectorAll('input[type="checkbox"]:checked').length;
      badge.textContent = `${count} sélectionné${count > 1 ? 's' : ''}`;
    }
  }
}

function filterEditCategories(query) {
  const term = (query || '').trim().toLowerCase();
  const container = document.getElementById('editVideoCategoriesMultiSelect');
  if (!container) return;
  const items = container.querySelectorAll('.multi-cat-item');
  items.forEach(item => {
    const text = (item.textContent || '').toLowerCase();
    const checkbox = item.querySelector('input[type="checkbox"]');
    if (!term || text.includes(term) || (checkbox && checkbox.checked)) {
      item.style.display = '';
    } else {
      item.style.display = 'none';
    }
  });
}
window.filterEditCategories = filterEditCategories;

function isCatSelected(cat, list) {
  if (!cat || !list || !Array.isArray(list)) return false;
  const catId = (cat.id || '').toLowerCase().trim();
  const catName = (cat.name || '').toLowerCase().trim();
  return list.some(item => {
    if (!item) return false;
    const s = item.toString().toLowerCase().trim();
    return s === catId || s === catName || s.replace(/[\s\-]/g, '_') === catId || catId.replace(/[\s\-]/g, '_') === s;
  });
}
window.isCatSelected = isCatSelected;

function filterUploadCategories(query) {
  const term = (query || '').trim().toLowerCase();
  const container = document.getElementById('uploadCategoriesMultiSelect');
  if (!container) return;
  const items = container.querySelectorAll('.multi-cat-item');
  items.forEach(item => {
    const text = (item.textContent || '').toLowerCase();
    const checkbox = item.querySelector('input[type="checkbox"]');
    if (!term || text.includes(term) || (checkbox && checkbox.checked)) {
      item.style.display = '';
    } else {
      item.style.display = 'none';
    }
  });
}

function filterByCategory(catId, shouldPushHistory = true) {
  activeCategory = catId;
  renderCategoriesBar();
  renderSidebarCategories();

  const searchVal = document.getElementById('globalSearchInput')?.value || '';
  loadVideos(catId, searchVal);

  const heading = document.getElementById('feedHeading');
  const found = (allCategoriesList || []).find(c => c.id === catId);
  const currentSort = document.getElementById('filterSort')?.value || 'recent';
  if (heading) {
    if (found) {
      heading.textContent = currentSort === 'views' ? `${found.name} - Plus vues` : found.name;
    } else {
      heading.textContent = currentSort === 'views' ? 'Vidéos les plus vues' : 'Vidéos récentes';
    }
  }

  if (shouldPushHistory) {
    if (catId && catId !== 'all') {
      const slug = encodeURIComponent(catId.toLowerCase().replace(/_/g, '-'));
      const targetUrl = `/categorie/${slug}`;
      if (window.location.pathname !== targetUrl) {
        window.history.pushState({ category: catId }, '', targetUrl);
      }
      if (found) {
        document.title = `Vidéos ${found.name} - Streaming HD/4K | Rêve de Q`;
      }
    } else {
      if (window.location.pathname.startsWith('/categorie/') || window.location.pathname.startsWith('/categories/')) {
        window.history.pushState(null, '', '/');
        document.title = 'Rêve de Q — Vidéos Porno Amateur & Sexe Gratuit (18+)';
      }
    }
  }
}
window.filterByCategory = filterByCategory;

function selectCategoryFromSidebar(catId) {
  switchTab('accueil');
  filterByCategory(catId);
  toggleSidebar(false);
}

function navigateToAdmin() {
  toggleSidebar(false);
  if (AUTH && AUTH.isAdmin()) {
    switchTab('admin');
  } else {
    showToast('Veuillez vous connecter en tant qu\'administrateur.');
    switchTab('profil');
  }
}

// Add Category Modal / Page
function openAddCategoryModal() {
  closeSearchSuggestions();
  navigateToTab('proposer-categorie');

  const title = document.getElementById('addCatModalTitle');
  const subtitle = document.getElementById('addCatModalSubtitle');
  const notice = document.getElementById('addCatValidationNotice');
  const btn = document.getElementById('addCatSubmitBtn');

  if (title) title.textContent = 'Proposer une Catégorie';
  if (subtitle) subtitle.textContent = 'Proposez une nouvelle thématique pour classer les vidéos sur la plateforme.';
  if (notice) notice.style.display = 'block';
  if (btn) btn.textContent = 'Soumettre ma proposition';
}

function closeAddCategoryModal() {
  navigateToTab('accueil');
}

async function handleAddCategory(e) {
  e.preventDefault();

  const nameInput = document.getElementById('newCatName');
  const name = (nameInput?.value || '').trim();
  const icon = '';
  const description = (document.getElementById('newCatDescription')?.value || '').trim();

  if (!name) {
    showToast('Le nom de la catégorie est obligatoire.');
    return;
  }

  const headers = { 'Content-Type': 'application/json' };
  if (AUTH && AUTH.isLoggedIn() && AUTH.token) {
    headers['Authorization'] = `Bearer ${AUTH.token}`;
  }

  try {
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name,
        icon,
        description,
        authorName: (AUTH && AUTH.isLoggedIn() && AUTH.user) ? AUTH.user.username : 'Visiteur',
        isDirectAdmin: false
      })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la proposition.');
      return;
    }

    showToast(data.message || 'Votre proposition a été soumise avec succès.');
    document.getElementById('addCategoryForm')?.reset();
    closeAddCategoryModal();

    await loadCategories();
    if (typeof loadExplorerData === 'function') loadExplorerData();
    if (AUTH && AUTH.isAdmin()) {
      await renderAdminCategoriesManager();
      await loadAdminStats();
    }
  } catch (err) {
    showToast('Erreur de communication avec le serveur.');
  }
}

function openAdminCreateCategoryModal() {
  const modal = document.getElementById('adminCreateCategoryModal');
  if (modal) {
    modal.classList.remove('hidden');
    const input = document.getElementById('adminNewCatName');
    if (input) {
      input.value = '';
      input.focus();
    }
    const desc = document.getElementById('adminNewCatDesc');
    if (desc) desc.value = '';
  }
}

function closeAdminCreateCategoryModal(e) {
  if (e && e.target && e.target !== e.currentTarget && !e.target.classList.contains('modal-close-btn') && e.target.tagName !== 'BUTTON') {
    return;
  }
  const modal = document.getElementById('adminCreateCategoryModal');
  if (modal) modal.classList.add('hidden');
}

async function handleAdminDirectCreateCategory(e) {
  e.preventDefault();
  if (!AUTH.isAdmin()) return;

  const name = (document.getElementById('adminNewCatName')?.value || '').trim();
  const description = (document.getElementById('adminNewCatDesc')?.value || '').trim();

  if (!name) {
    showToast('Le nom de la catégorie est obligatoire.');
    return;
  }

  try {
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: JSON.stringify({
        name,
        description,
        isDirectAdmin: true
      })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la création');
      return;
    }

    showToast(data.message || 'Catégorie créée et publiée avec succès !');
    closeAdminCreateCategoryModal();
    await renderAdminCategoriesManager();
    await loadAdminStats();
    await loadCategories();
    if (typeof loadExplorerData === 'function') loadExplorerData();
  } catch (err) {
    showToast('Erreur de communication avec le serveur.');
  }
}

async function deleteCategory(catId) {
  if (!confirm('Êtes-vous sûr de vouloir supprimer cette catégorie ?')) return;

  try {
    const res = await fetch(`/api/categories/${encodeURIComponent(catId)}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la suppression');
      return;
    }

    showToast(data.message || 'Catégorie supprimée.');
    await loadCategories();
    if (typeof loadExplorerData === 'function') loadExplorerData();
    if (AUTH.isAdmin()) {
      await renderAdminCategoriesManager();
      await loadAdminStats();
    }
  } catch (err) {
    showToast('Erreur de suppression.');
  }
}

// ==================== VIDEO FEED ====================
let searchDebounceTimer = null;

function handleSearchInput() {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    currentFeedPage = 1;
    loadVideos();
  }, 400);
}

function applyAdvancedFilters() {
  currentFeedPage = 1;
  const sort = document.getElementById('filterSort')?.value || 'recent';
  const heading = document.getElementById('feedHeading');
  if (heading) {
    const foundCat = (allCategoriesList || []).find(c => c.id === activeCategory);
    if (activeCategory && activeCategory !== 'all' && foundCat) {
      if (sort === 'views') {
        heading.textContent = `${foundCat.name} - Plus vues`;
      } else if (sort === 'rating') {
        heading.textContent = `${foundCat.name} - Mieux notées`;
      } else {
        heading.textContent = `${foundCat.name}`;
      }
    } else {
      if (sort === 'views') {
        heading.textContent = 'Vidéos les plus vues';
      } else if (sort === 'rating') {
        heading.textContent = 'Vidéos les mieux notées';
      } else {
        heading.textContent = 'Vidéos récentes';
      }
    }
  }
  loadVideos();
}

function resetAdvancedFilters() {
  const s = document.getElementById('searchInput');
  const r = document.getElementById('filterRegion');
  const so = document.getElementById('filterSort');
  if (s) s.value = '';
  if (r) r.value = '';
  if (so) so.value = 'recent';
  const heading = document.getElementById('feedHeading');
  if (heading) {
    const foundCat = (allCategoriesList || []).find(c => c.id === activeCategory);
    heading.textContent = (activeCategory && activeCategory !== 'all' && foundCat) ? foundCat.name : 'Vidéos récentes';
  }
  currentFeedPage = 1;
  loadVideos();
}

function getAdvancedFilterParams(cat) {
  const currentCat = cat !== undefined ? cat : activeCategory;
  const params = new URLSearchParams();
  const q = document.getElementById('searchInput')?.value?.trim();
  const region = document.getElementById('filterRegion')?.value;
  const sort = document.getElementById('filterSort')?.value || 'recent';
  if (currentCat && currentCat !== 'all') params.set('category', currentCat);
  if (q) params.set('q', q);
  if (region) params.set('region', region);
  params.set('sort', sort);
  return params.toString();
}

function renderSkeletonCards(containerId = 'videoGrid', count = 8) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const cards = [];
  for (let i = 0; i < count; i++) {
    cards.push(`
      <div class="skeleton-card" aria-hidden="true">
        <div class="skeleton-thumbnail"></div>
        <div class="skeleton-body">
          <div class="skeleton-avatar"></div>
          <div class="skeleton-lines">
            <div class="skeleton-line w-90"></div>
            <div class="skeleton-line w-75"></div>
            <div class="skeleton-line w-50" style="margin-top:4px;"></div>
          </div>
        </div>
      </div>
    `);
  }
  container.innerHTML = cards.join('');
}

let currentServerPage = 1;
let currentServerHasMore = false;
let isLoadingMoreVideos = false;
const SERVER_PAGE_LIMIT = 24;

async function loadVideos(cat = activeCategory, searchQuery = '', append = false) {
  try {
    const grid = document.getElementById('videoGrid');
    if (!append) {
      currentServerPage = 1;
      if (grid && (!allVideosList || allVideosList.length === 0)) {
        renderSkeletonCards('videoGrid', 8);
      }
    }
    let queryString = getAdvancedFilterParams(cat);
    // Legacy: support explicit searchQuery param
    if (searchQuery && !document.getElementById('searchInput')?.value) {
      queryString += `&q=${encodeURIComponent(searchQuery)}`;
    }
    const isAdminViewer = typeof AUTH !== 'undefined' && typeof AUTH.isAdmin === 'function' && AUTH.isAdmin();
    const adminCacheBust = isAdminViewer ? `&_t=${Date.now()}` : '';
    const fetchHeaders = isAdminViewer && AUTH.token
      ? { 'Authorization': `Bearer ${AUTH.token}`, 'Cache-Control': 'no-cache' }
      : {};
    const res = await fetch(`/api/videos?${queryString}&page=${currentServerPage}&limit=${SERVER_PAGE_LIMIT}${adminCacheBust}`, {
      cache: isAdminViewer ? 'no-store' : 'default',
      headers: fetchHeaders
    });
    const data = await res.json();
    const fetched = data.videos || [];
    currentServerHasMore = Boolean(data.hasMore);

    if (append) {
      const existingIds = new Set(allVideosList.map(v => v.id));
      allVideosList = [...allVideosList, ...fetched.filter(v => !existingIds.has(v.id))];
    } else {
      allVideosList = fetched;
      renderDailySpotlight(allVideosList);
    }

    renderVideoGrid(allVideosList);

    const loadMoreWrap = document.getElementById('loadMoreVideosWrap');
    const loadMoreBtn = document.getElementById('btnLoadMoreVideos');
    if (loadMoreWrap) {
      if (currentServerHasMore) {
        loadMoreWrap.classList.remove('hidden');
        if (loadMoreBtn) {
          loadMoreBtn.disabled = false;
          loadMoreBtn.textContent = `Charger plus de vidéos (${allVideosList.length} / ${data.total || allVideosList.length})`;
        }
      } else {
        loadMoreWrap.classList.add('hidden');
      }
    }
  } catch (err) {
    console.error('Error loading videos', err);
  }
}

async function loadMoreVideos() {
  if (isLoadingMoreVideos || !currentServerHasMore) return;
  isLoadingMoreVideos = true;
  const btn = document.getElementById('btnLoadMoreVideos');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Chargement...';
  }
  currentServerPage += 1;
  await loadVideos(activeCategory, '', true);
  isLoadingMoreVideos = false;
}
window.loadMoreVideos = loadMoreVideos;

function renderDailySpotlight(videos) {
  const container = document.getElementById('dailySpotlightSection');
  const grid = document.getElementById('spotlightVideoGrid');
  if (!container || !grid) return;

  const todayStr = new Date().toISOString().split('T')[0];
  const featured = (videos || []).filter(v => v.status === 'approved' && v.isDailyFeatured && (!v.featuredDate || v.featuredDate === todayStr));
  if (featured.length === 0) {
    container.classList.add('hidden');
    grid.innerHTML = '';
    return;
  }

  container.classList.remove('hidden');
  const dateText = document.getElementById('spotlightDateText');
  if (dateText) {
    dateText.textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  grid.innerHTML = featured.map(v => renderVideoCard(v)).join('');
}


function renderVideoGrid(videos, targetGridId = 'videoGrid') {
  const grid = document.getElementById(targetGridId);
  const paginationContainer = document.getElementById('feedPagination');
  if (!grid) return;

  if (videos.length === 0) {
    grid.innerHTML = `
      <div class="empty-feed-card">
        
        <h4>Aucune vidéo pour le moment</h4>
        <p style="color:var(--text-muted);font-size:0.9rem;margin-bottom:16px;">Soyez le premier à déposer une vidéo !</p>
        <button class="btn btn-primary" onclick="switchTab('upload')">Déposer une vidéo</button>
      </div>
    `;
    if (paginationContainer && targetGridId === 'videoGrid') {
      paginationContainer.innerHTML = '';
    }
    return;
  }

  // Handle Home Tab Pagination (10 videos per page)
  if (targetGridId === 'videoGrid') {
    const totalPages = Math.ceil(videos.length / VIDEOS_PER_PAGE);
    if (currentFeedPage > totalPages) currentFeedPage = 1;
    if (currentFeedPage < 1) currentFeedPage = 1;

    const startIndex = (currentFeedPage - 1) * VIDEOS_PER_PAGE;
    const endIndex = startIndex + VIDEOS_PER_PAGE;
    const pageVideos = videos.slice(startIndex, endIndex);

    grid.innerHTML = pageVideos.map(v => renderVideoCard(v)).join('');
    renderPaginationControls(totalPages, currentFeedPage);
    return;
  }

  grid.innerHTML = videos.map(v => renderVideoCard(v)).join('');
}

function renderPaginationControls(totalPages, currentPage) {
  const container = document.getElementById('feedPagination');
  if (!container) return;

  if (totalPages <= 1) {
    container.innerHTML = '';
    return;
  }

  let html = `
    <div class="pagination-box">
      <button class="btn-page-nav" ${currentPage <= 1 ? 'disabled' : ''} onclick="goToFeedPage(${currentPage - 1})">
        ← Précédent
      </button>
      <div class="pagination-numbers">
  `;

  for (let i = 1; i <= totalPages; i++) {
    html += `
      <button class="btn-page-number ${i === currentPage ? 'active' : ''}" onclick="goToFeedPage(${i})">
        ${i}
      </button>
    `;
  }

  html += `
      </div>
      <button class="btn-page-nav" ${currentPage >= totalPages ? 'disabled' : ''} onclick="goToFeedPage(${currentPage + 1})">
        Suivant →
      </button>
    </div>
  `;

  container.innerHTML = html;
}

function goToFeedPage(page) {
  currentFeedPage = page;
  renderVideoGrid(allVideosList);
  const feedHeading = document.getElementById('feedHeading');
  if (feedHeading) {
    feedHeading.scrollIntoView({ behavior: 'smooth' });
  }
}

function renderVideoCard(v) {
  const cats = (v.categories && Array.isArray(v.categories) && v.categories.length > 0) ? v.categories : [v.category || 'general'];
  const regionName = v.region || 'Île-de-France';
  const pubDate = v.publishedAt || v.createdAt;
  const formattedDate = pubDate ? new Date(pubDate).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  const avatarUrl = v.authorAvatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(v.authorName || 'Utilisateur')}`;
  const isFav = isFavorite(v.id);
  const hasRating = Boolean(v.ratingCount && v.ratingCount > 0 && typeof v.rating === 'number' && !isNaN(v.rating));
  let thumbSrc = v.thumbnail;
  if ((!thumbSrc || thumbSrc.startsWith('/uploads/')) && v.bunnyVideoId) {
    thumbSrc = `https://vz-26486efc-bfb.b-cdn.net/${v.bunnyVideoId}/thumbnail.jpg`;
  }
  if (!thumbSrc) {
    thumbSrc = 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=640';
  }
  const previewUrl = getBunnyPreviewUrl(v, thumbSrc);

  return `
    <div class="video-card" onclick="openVideoPlayerModal('${v.id}')" ${previewUrl ? `data-preview-url="${escapeHtml(previewUrl)}" onmouseenter="startCardHoverPreview(this)" onmouseleave="stopCardHoverPreview(this)"` : ''}>
      <div class="video-thumbnail-wrap">
        <img class="video-thumbnail" src="${thumbSrc}" alt="${escapeHtml(v.title)}" loading="lazy" onerror="this.onerror=null;this.src='https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=640'">
        <div class="play-overlay-btn" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
        </div>
        ${hasRating ? `
        <span class="video-rating-pill-card">
          <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          ${Number(v.rating).toFixed(1)}
        </span>
        ` : ''}
        <span class="video-duration-badge">${v.duration || '0:30'}</span>
        <span class="card-watermark-overlay" aria-hidden="true">revedeq<span class="wm-tld">.fr</span></span>
        <div class="card-badges-top-left">
          ${(v.isDailyFeatured && (!v.featuredDate || v.featuredDate === (new Date().toISOString().split('T')[0]))) ? '<span class="video-daily-badge">SÉLECTION DU JOUR</span>' : ''}
          ${v.status === 'pending' ? '<span class="video-pending-badge">En attente</span>' : ''}
          ${v.isVipExclusive ? '<span class="vip-exclusive-badge">EXCLUSIF VIP</span>' : (v.isVipAuthor ? '<span class="vip-card-badge">VIP</span>' : '')}
        </div>
        <button type="button" class="card-fav-btn ${isFav ? 'active' : ''}" data-fav-btn="${v.id}" onclick="event.stopPropagation(); toggleFavorite('${v.id}')" title="${isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}" aria-label="Favori">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="${isFav ? '#ef4444' : 'none'}" stroke="${isFav ? '#ef4444' : 'currentColor'}" stroke-width="2">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
          </svg>
        </button>
      </div>

      <div class="video-card-body">
        <div class="video-card-header">
          <div class="creator-avatar-wrap ${v.isVipAuthor ? 'vip-creator' : ''}">
            <img src="${avatarUrl}" alt="${escapeHtml(v.authorName || 'Créateur')}" class="creator-avatar" onclick="event.stopPropagation(); openPublicUserProfile('${v.authorId || v.authorName}')" title="Voir le profil de ${escapeHtml(v.authorName)}">
          </div>
          <div class="video-card-meta">
            <h4 class="video-card-title">${escapeHtml(v.title)}</h4>
            <div class="video-card-creator-row">
              <span class="video-creator-name" onclick="event.stopPropagation(); openPublicUserProfile('${v.authorId || v.authorName}')" title="Voir le profil de ${escapeHtml(v.authorName)}">
                ${escapeHtml(v.authorName || 'Anonyme')} ${v.isVipAuthor ? '(VIP)' : ''}
              </span>
              <span class="badge-region-pill" onclick="event.stopPropagation(); navigateToRegionByName('${escapeHtml(regionName)}')" title="Voir les vidéos en ${escapeHtml(regionName)}" style="cursor:pointer;">${escapeHtml(regionName)}</span>
            </div>
            ${v.creatorBadge ? `<span style="font-size:0.65rem;font-weight:700;color:${{'Bronze':'#cd7f32','Argent':'#a8a9ad','Or':'#ffd700','Platine':'#e5e4e2'}[v.creatorBadge]||'#94a3b8'};letter-spacing:0.3px;">Créateur ${v.creatorBadge}</span>` : ''}
          </div>
        </div>

        <div class="video-card-pub-row">
          <span>${formattedDate ? 'Publiée le ' + formattedDate : 'Récemment'}</span>
          <span>${(typeof AUTH !== 'undefined' && AUTH.isAdmin && AUTH.isAdmin()) ? `<strong style="color:var(--primary);font-weight:700;">${(v.views || 0).toLocaleString()} ${(v.views || 0) > 1 ? 'vues' : 'vue'}</strong>` : ''}${hasRating ? `${(typeof AUTH !== 'undefined' && AUTH.isAdmin && AUTH.isAdmin()) ? ' · ' : ''}Note ${Number(v.rating).toFixed(1)}/5` : ''}</span>
        </div>

        <div class="video-stats-footer">
          <div class="video-tags-wrap">
            ${cats.slice(0, 3).map(c => `
              <span class="video-tag-pill" onclick="event.stopPropagation(); quickFilterByTag('${c}')" title="Filtrer par #${c}">
                #${escapeHtml(c)}
              </span>
            `).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

// ==================== SMART RELEVANCE SEARCH ENGINE ====================
let categorySearchDebounce = null;

function normalizeSearchText(str) {
  if (!str) return '';
  return str
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function scoreSearchMatch(query, targetText, isTitle = false) {
  const q = normalizeSearchText(query);
  const t = normalizeSearchText(targetText);
  if (!q || !t) return 0;

  // 1. Exact match
  if (t === q) return 100;

  // 2. Starts with query (Prefix match)
  if (t.startsWith(q)) {
    return (isTitle ? 90 : 85) - Math.min(20, t.length - q.length);
  }

  // 3. Word boundary prefix match
  const words = t.split(/[\s\-_\/]+/);
  for (let i = 0; i < words.length; i++) {
    if (words[i].startsWith(q)) {
      return (isTitle ? 75 : 70) - Math.min(15, words[i].length - q.length) - (i * 3);
    }
  }

  // 4. Substring match ONLY if query length >= 4
  // Prevents short queries (like "se") from matching "baise" or "francaise"
  if (q.length >= 4 && t.includes(q)) {
    return isTitle ? 30 : 20;
  }

  return 0;
}

function highlightSearchMatch(text, query) {
  if (!text) return '';
  if (!query) return escapeHtml(text);
  const normText = normalizeSearchText(text);
  const normQuery = normalizeSearchText(query);
  const idx = normText.indexOf(normQuery);
  if (idx === -1) return escapeHtml(text);
  const before = text.substring(0, idx);
  const match = text.substring(idx, idx + normQuery.length);
  const after = text.substring(idx + normQuery.length);
  return `${escapeHtml(before)}<strong style="color:var(--primary);text-decoration:underline;">${escapeHtml(match)}</strong>${escapeHtml(after)}`;
}

function handleCategorySearch(val) {
  clearTimeout(categorySearchDebounce);
  const dropdown = document.getElementById('categorySearchSuggestions');
  const rawQuery = (val || '').trim();
  const query = rawQuery.startsWith('#') ? rawQuery.slice(1).trim() : rawQuery;

  if (!query) {
    if (dropdown) dropdown.classList.add('hidden');
    loadVideos(activeCategory, '');
    return;
  }

  categorySearchDebounce = setTimeout(() => {
    // 1. Score and rank categories
    const seenCat = new Set();
    const scoredCategories = [];
    (allCategoriesList || []).forEach(c => {
      if (c.id === 'all') return;
      const key = (c.name || '').trim();
      if (!key) return;
      const normKey = normalizeSearchText(key);
      if (seenCat.has(normKey)) return;

      const score = scoreSearchMatch(query, key, false);
      if (score > 0) {
        seenCat.add(normKey);
        scoredCategories.push({ cat: c, score });
      }
    });

    scoredCategories.sort((a, b) => b.score - a.score);
    const topCategories = scoredCategories.slice(0, 5).map(x => x.cat);

    // 2. Score and rank videos
    const seenVid = new Set();
    const scoredVideos = [];
    (allVideosList || []).forEach(v => {
      if (!v.id || seenVid.has(v.id)) return;
      const titleScore = scoreSearchMatch(query, v.title, true);
      let catScore = 0;
      const cats = (v.categories && Array.isArray(v.categories)) ? v.categories : [v.category];
      for (const c of cats) {
        const catObj = (allCategoriesList || []).find(x => x.id === c);
        const name = catObj ? catObj.name : c;
        const s = scoreSearchMatch(query, name, false);
        if (s > catScore) catScore = s;
      }
      const finalScore = Math.max(titleScore, catScore * 0.8);
      if (finalScore > 0) {
        seenVid.add(v.id);
        scoredVideos.push({ video: v, score: finalScore });
      }
    });

    scoredVideos.sort((a, b) => b.score - a.score);
    const topVideos = scoredVideos.slice(0, 3).map(x => x.video);

    // 3. Render smart dropdown suggestions
    if (dropdown) {
      if (topCategories.length === 0 && topVideos.length === 0) {
        dropdown.innerHTML = `
          <div class="cat-suggestion-empty" style="padding:12px;text-align:center;color:var(--text-muted);font-size:0.85rem;">
            Aucun résultat pertinent pour "<strong>${escapeHtml(query)}</strong>"
          </div>
        `;
        dropdown.classList.remove('hidden');
      } else {
        let html = '';
        if (topCategories.length > 0) {
          html += `<div class="cat-suggestion-header" style="font-size:0.72rem;font-weight:800;text-transform:uppercase;color:var(--text-muted);padding:6px 12px 4px;border-bottom:1px solid var(--border-color);margin-bottom:2px;">Catégories pertinentes</div>`;
          html += topCategories.map(c => `
            <div class="cat-suggestion-item" onclick="selectCategoryFromSearch('${escapeHtml(c.id)}')">
              <span style="display:flex;align-items:center;gap:6px;">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M4 9h16M4 15h16M10 3L8 21M16 3l-2 18"/></svg>
                ${highlightSearchMatch(c.name, query)}
              </span>
              <span class="cat-suggestion-count">Catégorie</span>
            </div>
          `).join('');
        }

        if (topVideos.length > 0) {
          html += `<div class="cat-suggestion-header" style="font-size:0.72rem;font-weight:800;text-transform:uppercase;color:var(--text-muted);padding:8px 12px 4px;border-bottom:1px solid var(--border-color);margin-top:4px;margin-bottom:2px;">Vidéos correspondantes</div>`;
          html += topVideos.map(v => `
            <div class="cat-suggestion-item" onclick="selectVideoFromSearch('${escapeHtml(v.id)}')">
              <span style="display:flex;align-items:center;gap:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:280px;">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="var(--primary)" stroke="var(--primary)" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                ${highlightSearchMatch(v.title, query)}
              </span>
              <span class="cat-suggestion-count">${(typeof AUTH !== 'undefined' && AUTH.isAdmin && AUTH.isAdmin()) ? `${(v.views || 0)} vues` : (v.duration || 'Vidéo')}</span>
            </div>
          `).join('');
        }

        dropdown.innerHTML = html;
        dropdown.classList.remove('hidden');
      }
    }

    // 4. Synchronize feed with top ranked matches
    filterVideosBySmartSearch(query, topCategories.map(c => c.id));
  }, 150);
}

function selectCategoryFromSearch(catId) {
  const dropdown = document.getElementById('categorySearchSuggestions');
  if (dropdown) dropdown.classList.add('hidden');
  const cat = allCategoriesList.find(c => c.id === catId);
  const input = document.getElementById('globalSearchInput');
  if (input && cat) input.value = `#${cat.name}`;
  quickFilterByTag(catId);
}

function selectVideoFromSearch(videoId) {
  const dropdown = document.getElementById('categorySearchSuggestions');
  if (dropdown) dropdown.classList.add('hidden');
  openVideoPlayerModal(videoId);
}

function executeGlobalSearch(query) {
  const dropdown = document.getElementById('categorySearchSuggestions');
  if (dropdown) dropdown.classList.add('hidden');
  const raw = (query || '').trim();
  const q = raw.startsWith('#') ? raw.slice(1).trim() : raw;
  if (!q) {
    loadVideos('all', '');
    return;
  }
  switchTab('accueil');
  loadVideos('', q);
}

function filterVideosBySmartSearch(query, matchedCatIds) {
  const q = normalizeSearchText(query);
  if (!q) {
    renderVideoGrid(allVideosList);
    return;
  }

  const scored = [];
  for (const v of (allVideosList || [])) {
    let score = 0;
    const titleScore = scoreSearchMatch(query, v.title, true);
    if (titleScore > score) score = titleScore;

    const cats = (v.categories && Array.isArray(v.categories)) ? v.categories : [v.category];
    for (const c of cats) {
      if (matchedCatIds && matchedCatIds.includes(c)) {
        const catIdx = matchedCatIds.indexOf(c);
        const catScore = Math.max(score, 65 - catIdx * 4);
        if (catScore > score) score = catScore;
      }
      const cScore = scoreSearchMatch(query, c, false);
      if (cScore > score) score = cScore;
    }

    const authorScore = scoreSearchMatch(query, v.authorName, false);
    if (authorScore > score) score = authorScore;

    if (score > 0) {
      scored.push({ video: v, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const filtered = scored.map(s => s.video);
  renderVideoGrid(filtered);
}

function filterVideosByCategoryIds(catIds) {
  const filtered = allVideosList.filter(v => {
    const vCats = (v.categories && Array.isArray(v.categories)) ? v.categories : [v.category];
    return vCats.some(c => catIds.includes(c));
  });
  renderVideoGrid(filtered);
}

// ==================== EXPLORATEUR MULTI-TAGS CONTROLLER ====================
let currentCategorySortMode = 'popular'; // 'popular' (les plus sélectionnées) ou 'alpha' (ordre alphabétique A-Z)
let cachedExplorerCategories = [];

function setCategorySortMode(mode) {
  currentCategorySortMode = mode;
  const btnPop = document.getElementById('btnSortPopular');
  const btnAlpha = document.getElementById('btnSortAlpha');
  if (btnPop && btnAlpha) {
    if (mode === 'popular') {
      btnPop.classList.add('active');
      btnAlpha.classList.remove('active');
    } else {
      btnAlpha.classList.add('active');
      btnPop.classList.remove('active');
    }
  }
  renderExplorerTagsCloud();
}

function sortCategoriesList(categories) {
  const list = [...categories];
  if (currentCategorySortMode === 'popular') {
    // Plus sélectionnées / populaires en premier, puis alphabétique
    return list.sort((a, b) => {
      const diff = (b.count || 0) - (a.count || 0);
      if (diff !== 0) return diff;
      return (a.name || '').localeCompare(b.name || '', 'fr', { sensitivity: 'base' });
    });
  } else {
    // Ordre alphabétique pur A-Z
    return list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'fr', { sensitivity: 'base' }));
  }
}

function renderExplorerTagsCloud() {
  const tagsContainer = document.getElementById('explorerTagsCloud');
  if (!tagsContainer || !cachedExplorerCategories) return;

  const sortedCategories = sortCategoriesList(cachedExplorerCategories);

  tagsContainer.innerHTML = sortedCategories.map(c => {
    const isSelected = selectedExplorerTags.has(c.id);
    return `
      <a href="?cat=${encodeURIComponent(c.id)}" class="tag-chip ${isSelected ? 'active' : ''}" onclick="event.preventDefault(); toggleExplorerTag('${c.id}')" title="Filtrer et afficher les vidéos de la catégorie ${c.name}">
        <span>${c.name}</span>
        <span class="tag-chip-count">${c.count || 0}</span>
      </a>
    `;
  }).join('');
}

let isExplorerTagsCloudExpanded = false;

function toggleExplorerTagsCloud() {
  isExplorerTagsCloudExpanded = !isExplorerTagsCloudExpanded;
  const tagsCloud = document.getElementById('explorerTagsCloud');
  const sortControls = document.querySelector('.explorer-sort-controls');
  const btnToggle = document.getElementById('btnToggleExplorerCloud');

  if (tagsCloud) {
    if (isExplorerTagsCloudExpanded) {
      tagsCloud.classList.remove('hidden');
      if (sortControls) sortControls.style.display = '';
      if (btnToggle) btnToggle.textContent = 'Masquer la liste ▲';
    } else {
      tagsCloud.classList.add('hidden');
      if (sortControls) sortControls.style.display = 'none';
      if (btnToggle) btnToggle.textContent = '+ Modifier / Ajouter des catégories ▼';
    }
  }
}

async function loadExplorerData(shouldScroll = false) {
  const tagsContainer = document.getElementById('explorerTagsCloud');
  const contentArea = document.getElementById('explorerContentArea');
  const clearBtn = document.getElementById('btnClearTags');
  const statusEl = document.getElementById('activeTagsStatus');
  const sortControls = document.querySelector('.explorer-sort-controls');

  if (!tagsContainer || !contentArea) return;

  try {
    const res = await fetch(`/api/explorer?_t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }
    });
    const data = await res.json();
    cachedExplorerCategories = data.categories || [];

    // Render tag chips with active sort mode
    renderExplorerTagsCloud();

    // If tags are selected: collapse category cloud and display matching results immediately
    if (selectedExplorerTags.size > 0) {
      if (clearBtn) clearBtn.style.display = 'none';

      // Hide category selector cloud when categories are active (unless user manually expands it)
      if (!isExplorerTagsCloudExpanded) {
        tagsContainer.classList.add('hidden');
        if (sortControls) sortControls.style.display = 'none';
      } else {
        tagsContainer.classList.remove('hidden');
        if (sortControls) sortControls.style.display = '';
      }

      const activePills = Array.from(selectedExplorerTags).map(t => {
        const found = cachedExplorerCategories.find(c => c.id === t);
        const name = found ? found.name : `#${t}`;
        return `
          <button type="button" class="explorer-active-tag-pill" onclick="toggleExplorerTag('${t}')" title="Retirer ${name}">
            <span>${escapeHtml(name)}</span>
            <span class="active-tag-remove">✕</span>
          </button>
        `;
      }).join('');

      if (statusEl) {
        statusEl.innerHTML = `
          <div class="explorer-active-selection-bar">
            <div class="explorer-selection-top">
              <span class="explorer-selection-label">Catégorie${selectedExplorerTags.size > 1 ? 's' : ''} sélectionnée${selectedExplorerTags.size > 1 ? 's' : ''} :</span>
              <div class="explorer-selection-pills">
                ${activePills}
              </div>
            </div>
            <div class="explorer-selection-actions">
              <button type="button" class="btn btn-sm btn-secondary" id="btnToggleExplorerCloud" onclick="toggleExplorerTagsCloud()">
                ${isExplorerTagsCloudExpanded ? 'Masquer la liste ▲' : '+ Modifier la sélection ▼'}
              </button>
              <button type="button" class="btn-secondary-danger" onclick="clearSelectedExplorerTags()">
                Réinitialiser tout
              </button>
            </div>
          </div>
        `;
      }

      // Fetch matching videos
      const queryCats = Array.from(selectedExplorerTags).join(',');
      const vidRes = await fetch(`/api/videos?categories=${encodeURIComponent(queryCats)}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }
      });
      const vidData = await vidRes.json();
      const matchedVideos = vidData.videos || [];

      contentArea.innerHTML = `
        <div class="section-heading mt-3" id="explorerResultsHeading">
          <h3>Résultats (${matchedVideos.length} vidéo${matchedVideos.length > 1 ? 's' : ''})</h3>
          <span class="video-counter">${selectedExplorerTags.size} catégorie(s)</span>
        </div>
        <div class="video-grid" id="explorerMatchedGrid">
          <!-- Dynamic Matched Cards -->
        </div>
      `;
      renderVideoGrid(matchedVideos, 'explorerMatchedGrid');

      // Défilement direct vers les résultats
      if (shouldScroll) {
        setTimeout(() => {
          const scrollTarget = document.getElementById('activeTagsStatus') || document.getElementById('explorerResultsHeading') || contentArea;
          if (scrollTarget) {
            scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }, 50);
      }

    } else {
      // No tag selected: Display directory of Category Showcases
      isExplorerTagsCloudExpanded = false;
      tagsContainer.classList.remove('hidden');
      if (sortControls) sortControls.style.display = '';
      if (clearBtn) clearBtn.style.display = 'none';
      if (statusEl) {
        statusEl.innerHTML = `<small style="color:var(--text-muted);font-size:0.85rem;">Touchez une catégorie pour afficher instantanément ses vidéos.</small>`;
      }

      const sortedList = sortCategoriesList(cachedExplorerCategories);

      contentArea.innerHTML = sortedList.map(c => `
        <div class="category-showcase-block" id="category_section_${c.id}">
          <div class="showcase-header">
            <div class="showcase-title-left">
              <div>
                <h3 class="showcase-name">${c.name}</h3>
                <p class="showcase-desc">${c.description || 'Découvrez toutes les créations de cette catégorie.'}</p>
              </div>
            </div>
            <a href="?cat=${encodeURIComponent(c.id)}" class="btn-showcase-explore" onclick="event.preventDefault(); quickFilterByTag('${c.id}')">
              Explorer (${c.count || 0}) →
            </a>
          </div>

          <div class="video-grid" id="showcase_grid_${c.id}">
            ${c.videos && c.videos.length > 0 ? c.videos.map(v => renderVideoCard(v)).join('') : `
              <p style="grid-column:1/-1;color:var(--text-muted);font-size:0.88rem;padding:12px;background:var(--bg-subtle);border-radius:8px;">
                Aucune vidéo pour le moment dans cette catégorie.
              </p>
            `}
          </div>
        </div>
      `).join('');
    }

  } catch (err) {
    console.error('Error loading explorer', err);
  }
}

function toggleExplorerTag(tagId) {
  if (selectedExplorerTags.has(tagId)) {
    selectedExplorerTags.delete(tagId);
  } else {
    selectedExplorerTags.add(tagId);
    // User picked a category: collapse the cloud so results appear immediately!
    isExplorerTagsCloudExpanded = false;
  }

  // Mise à jour de l'URL avec le lien hypertexte direct vers la catégorie
  if (selectedExplorerTags.size > 0) {
    const catsStr = Array.from(selectedExplorerTags).join(',');
    window.history.replaceState(null, '', `?cat=${encodeURIComponent(catsStr)}`);
  } else {
    window.history.replaceState(null, '', window.location.pathname);
  }

  loadExplorerData(true);
}

function clearSelectedExplorerTags() {
  selectedExplorerTags.clear();
  isExplorerTagsCloudExpanded = false;
  window.history.replaceState(null, '', window.location.pathname);
  loadExplorerData(false);
  showToast('Filtres réinitialisés.');
}

function quickFilterByTag(tagId) {
  selectedExplorerTags.clear();
  selectedExplorerTags.add(tagId);
  isExplorerTagsCloudExpanded = false;
  window.history.replaceState(null, '', `?cat=${encodeURIComponent(tagId)}`);
  switchTab('explorer');
  loadExplorerData(true);
  showToast(`Filtré sur la catégorie : #${tagId}`);
}

function formatTimeAgo(dateStr) {
  if (!dateStr) return 'Publiée récemment';
  const timestamp = new Date(dateStr).getTime();
  if (isNaN(timestamp)) return 'Publiée récemment';
  const diff = Date.now() - timestamp;
  if (diff < 0) return "À l'instant";
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return "À l'instant";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `Il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Il y a ${hours} ${hours === 1 ? 'heure' : 'heures'}`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `Il y a ${days} ${days === 1 ? 'jour' : 'jours'}`;
  const months = Math.floor(days / 30);
  if (months < 12) return `Il y a ${months} mois`;
  const years = Math.floor(months / 12);
  return `Il y a ${years} ${years === 1 ? 'an' : 'ans'}`;
}

// Video Player Modal with VIP Paywall check & Rich Details (Tags, Similar, Comments)
function getVoterSessionId() {
  let sid = localStorage.getItem('videohub_voter_session');
  if (!sid) {
    sid = 'ses_' + Date.now() + '_' + Math.random().toString(36).substring(2, 10);
    localStorage.setItem('videohub_voter_session', sid);
  }
  return sid;
}

window._currentHlsInstance = null;

function sanitizeSafeHref(url) {
  if (!url || typeof url !== 'string') return '#';
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/')) {
    return escapeHtml(trimmed);
  }
  return '#';
}

function formatAdminDateTime(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  const datePart = d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timePart = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
  return `${datePart} à ${timePart}`;
}
window.formatAdminDateTime = formatAdminDateTime;

function attachVideoSource(player, playUrl) {
  if (!player || !playUrl) return;
  if (window._currentHlsInstance) {
    try { window._currentHlsInstance.destroy(); } catch (e) {}
    window._currentHlsInstance = null;
  }

  const isHls = /\.m3u8($|\?)/i.test(playUrl);
  const fallbacks = [];
  if (playUrl && playUrl.includes('/playlist.m3u8')) {
    fallbacks.push(playUrl.replace('/playlist.m3u8', '/play_720p.mp4'));
    fallbacks.push(playUrl.replace('/playlist.m3u8', '/original'));
  }
  let fallbackIndex = 0;

  const tryNextFallback = () => {
    if (window._currentHlsInstance) {
      try { window._currentHlsInstance.destroy(); } catch (e) {}
      window._currentHlsInstance = null;
    }
    if (fallbackIndex >= fallbacks.length) {
      player.onerror = null;
      return;
    }
    const nextUrl = fallbacks[fallbackIndex++];
    console.log('Basculement automatique vers une source vidéo de secours:', nextUrl);
    player.onerror = () => {
      tryNextFallback();
    };
    player.src = nextUrl;
    player.load();
    player.play().catch(() => {});
  };

  if (isHls && !player.canPlayType('application/vnd.apple.mpegurl') && window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({
      enableWorker: true,
      lowLatencyMode: true
    });
    hls.loadSource(playUrl);
    hls.attachMedia(player);
    hls.on(window.Hls.Events.ERROR, (event, data) => {
      if (data.fatal) {
        console.warn('HLS Fatal Error, tentative source de secours:', data);
        tryNextFallback();
      }
    });
    window._currentHlsInstance = hls;
  } else {
    player.onerror = () => {
      console.warn('Erreur lecture native, tentative source de secours...');
      tryNextFallback();
    };
    player.src = playUrl;
    player.load();
  }
}

async function recordVideoView(videoId) {
  if (!videoId) return;
  const sid = getVoterSessionId();
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (AUTH && AUTH.token) headers['Authorization'] = `Bearer ${AUTH.token}`;
    const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}/view`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionId: sid })
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.views !== undefined) {
        if (currentPlayingVideo && currentPlayingVideo.id === videoId) {
          currentPlayingVideo.views = data.views;
          const viewsEl = document.getElementById('modalVideoViews');
          if (viewsEl && typeof AUTH !== 'undefined' && AUTH.isAdmin && AUTH.isAdmin()) {
            viewsEl.textContent = `${data.views.toLocaleString()} ${data.views > 1 ? 'vues' : 'vue'} (Admin)`;
          }
        }
        const v = (allVideosList || []).find(item => item.id === videoId);
        if (v) v.views = data.views;
      }
    }
  } catch (e) {}
}
window.recordVideoView = recordVideoView;

function buildIosFullscreenWatermarkCues(player) {
  if (!player || typeof VTTCue === 'undefined') return;
  try {
    if (!player._wmTrack) {
      player._wmTrack = player.addTextTrack('subtitles', 'revedeq.fr', 'fr');
      player._wmTrack.mode = 'hidden';
    }
    const track = player._wmTrack;
    while (track.cues && track.cues.length > 0) {
      track.removeCue(track.cues[0]);
    }
    const totalSec = Math.max(Math.ceil(player.duration && isFinite(player.duration) ? player.duration : 600), 600);
    const positions = [
      { line: 1, snap: true },
      { line: 50, snap: false },
      { line: 82, snap: false }
    ];
    for (let t = 0, step = 0; t < totalSec; t += 10, step++) {
      const cue = new VTTCue(t, t + 10, 'revedeq.fr — Tes rêves, tes délires');
      const pos = positions[step % 3];
      cue.snapToLines = pos.snap;
      cue.line = pos.line;
      cue.align = 'center';
      track.addCue(cue);
    }
  } catch (e) {}
}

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
window.buildVideoSlug = buildVideoSlug;

function buildVideoPath(video) {
  if (!video || !video.id) return '/';
  const slug = buildVideoSlug(video);
  return slug
    ? `/video/${encodeURIComponent(video.id)}/${slug}`
    : `/video/${encodeURIComponent(video.id)}`;
}
window.buildVideoPath = buildVideoPath;

function syncVideoWatermarkWithPlayer(player) {
  const overlay = document.getElementById('videoWatermarkOverlay');
  if (!overlay || !player) return;

  const updateState = () => {
    overlay.classList.toggle('is-paused', Boolean(player.paused || player.ended));
  };

  if (!player.dataset.watermarkBound) {
    player.dataset.watermarkBound = '1';
    player.addEventListener('play', updateState);
    player.addEventListener('playing', updateState);
    player.addEventListener('pause', updateState);
    player.addEventListener('ended', updateState);
    player.addEventListener('waiting', () => overlay.classList.add('is-paused'));

    const handleFsChange = () => {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl === player) {
        buildIosFullscreenWatermarkCues(player);
        if (player._wmTrack) player._wmTrack.mode = 'showing';
      } else {
        if (player._wmTrack) player._wmTrack.mode = 'hidden';
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);

    player.addEventListener('webkitbeginfullscreen', () => {
      buildIosFullscreenWatermarkCues(player);
      if (player._wmTrack) player._wmTrack.mode = 'showing';
    });
    player.addEventListener('webkitendfullscreen', () => {
      if (player._wmTrack) player._wmTrack.mode = 'hidden';
    });
  }

  updateState();
}

async function openVideoPlayerModal(videoId) {
  let video = (allVideosList || []).find(v => v.id === videoId);
  if (!video && window.adminVideosList) {
    video = window.adminVideosList.find(v => v.id === videoId);
  }
  if (!video && typeof allAdminOnlineVideos !== 'undefined') {
    video = allAdminOnlineVideos.find(v => v.id === videoId);
  }

  // Fetch or refresh video to get up-to-date rating and voter rating
  const sid = getVoterSessionId();
  try {
    const headers = {};
    if (AUTH && AUTH.isLoggedIn() && AUTH.token) {
      headers['Authorization'] = `Bearer ${AUTH.token}`;
    }
    if (sid) {
      headers['x-voter-session'] = sid;
    }
    const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}?sessionId=${encodeURIComponent(sid)}&_t=${Date.now()}`, {
      headers,
      cache: 'no-store'
    });
    if (res.status === 404) {
      allVideosList = (allVideosList || []).filter(v => v.id !== videoId);
      renderVideoGrid(allVideosList);
      showToast('Cette vidéo a été supprimée.');
      switchTab('accueil');
      return;
    }
    if (res.ok) {
      const data = await res.json();
      if (data && data.video) {
        video = video ? { ...video, ...data.video } : data.video;
        const idx = (allVideosList || []).findIndex(v => v.id === videoId);
        if (idx !== -1) {
          allVideosList[idx] = { ...allVideosList[idx], ...video };
        }
      }
    }
  } catch (e) {}

  if (!video) {
    showToast('Vidéo introuvable.');
    return;
  }

  currentPlayingVideo = video;
  if (typeof recordWatchHistory === 'function') recordWatchHistory(video);

  // Switch to dedicated watch page tab
  switchTab('watch');
  if (typeof scheduleVideoEngagementPopup === 'function') {
    scheduleVideoEngagementPopup();
  }

  // Update browser URL to /video/:id/:slug
  const targetPath = buildVideoPath(video);
  if (window.location.pathname !== targetPath) {
    window.history.pushState({ videoId: video.id }, '', targetPath);
  }
  document.title = `${video.title || 'Vidéo'} - Rêve de Q`;

  const breadcrumbEl = document.getElementById('watchBreadcrumbTitle');
  if (breadcrumbEl) breadcrumbEl.textContent = video.title || 'Vidéo';

  const modal = document.getElementById('videoModal');
  const player = document.getElementById('modalVideoPlayer');
  syncVideoWatermarkWithPlayer(player);
  const paywallOverlay = document.getElementById('vipPaywallOverlay');
  const title = document.getElementById('modalVideoTitle');
  const desc = document.getElementById('modalVideoDesc');
  const authorName = document.getElementById('modalAuthorName');
  const authorAvatar = document.getElementById('modalAuthorAvatar');
  const authorBadge = document.getElementById('modalAuthorBadge');
  const authorLevelBadge = document.getElementById('modalAuthorLevelBadge');
  const adminEditBtn = document.getElementById('modalAdminEditTagsBtn');
  const dateEl = document.getElementById('modalVideoDate');
  const viewsEl = document.getElementById('modalVideoViews');
  const regionEl = document.getElementById('modalVideoRegion');

  const hasAccount = video.authorHasAccount !== undefined
    ? Boolean(video.authorHasAccount)
    : (!video.isGuest && !(video.authorId && String(video.authorId).startsWith('guest_')));
  const isSelf = Boolean(AUTH && AUTH.user && (
    (video.authorId && AUTH.user.id === video.authorId) ||
    (video.authorName && AUTH.user.username && AUTH.user.username.toLowerCase() === video.authorName.toLowerCase())
  ));

  const msgAuthorBtn = document.getElementById('modalMessageAuthorBtn');
  if (msgAuthorBtn) {
    if (hasAccount && !isSelf) {
      msgAuthorBtn.classList.remove('hidden');
    } else {
      msgAuthorBtn.classList.add('hidden');
    }
  }

  if (title) title.textContent = video.title || 'Vidéo sans titre';
  if (desc) desc.textContent = video.description || 'Aucune description fournie.';
  if (authorName) {
    authorName.textContent = video.authorName || 'Membre Rêve de Q';
    if (hasAccount) {
      authorName.style.cursor = 'pointer';
      authorName.title = `Voir le profil de ${video.authorName}`;
      authorName.onclick = () => openPublicUserProfile(video.authorId || video.authorName);
    } else {
      authorName.style.cursor = 'default';
      authorName.title = 'Publication invitée (sans compte)';
      authorName.onclick = null;
    }
  }

  if (authorAvatar) {
    authorAvatar.src = video.authorAvatar || ('https://api.dicebear.com/7.x/initials/svg?seed=' + encodeURIComponent(video.authorName || 'Rêve de Q'));
    if (hasAccount) {
      authorAvatar.style.cursor = 'pointer';
      authorAvatar.title = `Voir le profil de ${video.authorName}`;
      authorAvatar.onclick = () => openPublicUserProfile(video.authorId || video.authorName);
    } else {
      authorAvatar.style.cursor = 'default';
      authorAvatar.title = 'Publication invitée (sans compte)';
      authorAvatar.onclick = null;
    }
  }
  
  const modalFavBtn = document.getElementById('modalFavBtn');
  if (modalFavBtn) {
    modalFavBtn.setAttribute('data-fav-btn', video.id);
    const isFav = isFavorite(video.id);
    modalFavBtn.classList.toggle('active', isFav);
    modalFavBtn.innerHTML = `
      <svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="${isFav ? '#ef4444' : 'none'}" stroke="${isFav ? '#ef4444' : 'currentColor'}" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
      <span class="action-text">${isFav ? 'Enregistré' : 'Favori'}</span>
    `;
  }

  if (dateEl) {
    const isAdminUser = typeof AUTH !== 'undefined' && AUTH.isAdmin && AUTH.isAdmin();
    if (isAdminUser) {
      if (video.status === 'pending') {
        dateEl.textContent = `En attente • Déposée le ${formatAdminDateTime(video.createdAt)}`;
      } else {
        const pubText = formatAdminDateTime(video.publishedAt || video.createdAt);
        dateEl.textContent = pubText ? `Publiée le ${pubText}` : formatTimeAgo(video.publishedAt || video.createdAt);
      }
    } else {
      const rawPubDate = video.publishedAt || video.createdAt;
      const formattedPub = rawPubDate
        ? new Date(rawPubDate).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })
        : '';
      dateEl.textContent = formattedPub ? `Publiée le ${formattedPub}` : formatTimeAgo(rawPubDate);
    }
  }
  const viewsPill = document.getElementById('modalVideoViewsPill') || (viewsEl ? viewsEl.closest('.modal-meta-pill') : null);
  if (viewsPill) {
    if (typeof AUTH !== 'undefined' && AUTH.isAdmin && AUTH.isAdmin()) {
      viewsPill.classList.remove('hidden');
      viewsPill.style.display = 'inline-flex';
    } else {
      viewsPill.classList.add('hidden');
      viewsPill.style.display = 'none';
    }
  }
  if (viewsEl && typeof AUTH !== 'undefined' && AUTH.isAdmin && AUTH.isAdmin()) {
    const vCount = video.views || 1;
    viewsEl.textContent = `${vCount.toLocaleString()} ${vCount > 1 ? 'vues' : 'vue'} (Admin)`;
  }
  if (regionEl) {
    regionEl.textContent = `${video.region || 'France'}`;
  }

  // Admin Tag / Metadata button
  if (adminEditBtn) {
    if (AUTH.isAdmin()) {
      adminEditBtn.classList.remove('hidden');
    } else {
      adminEditBtn.classList.add('hidden');
    }
  }

  const adminDeleteBtn = document.getElementById('modalAdminDeleteBtn');
  if (adminDeleteBtn) {
    if (AUTH.isAdmin()) {
      adminDeleteBtn.classList.remove('hidden');
    } else {
      adminDeleteBtn.classList.add('hidden');
    }
  }

  if (video.isVipAuthor || video.isVipExclusive) {
    authorBadge.classList.remove('hidden');
    authorBadge.textContent = video.isVipExclusive ? 'EXCLUSIF VIP' : 'VIP';
  } else {
    authorBadge.classList.add('hidden');
  }

  if (authorLevelBadge) {
    if (video.creatorBadge && video.creatorBadge.name) {
      authorLevelBadge.classList.remove('hidden');
      authorLevelBadge.textContent = video.creatorBadge.name;
      authorLevelBadge.className = `creator-level-badge badge-${(video.creatorBadge.level || 'bronze').toLowerCase()}`;
    } else {
      authorLevelBadge.classList.add('hidden');
    }
  }

  // Update Star Rating Display
  const currentRating = (typeof video.rating === 'number' && !isNaN(video.rating)) ? video.rating : null;
  const ratingCount = (typeof video.ratingCount === 'number' && !isNaN(video.ratingCount)) ? video.ratingCount : 0;
  updateRatingUI(currentRating, ratingCount, video.id, video.ratings, video.userRating);

  // Render Tags
  renderModalTags(video.categories || [video.category]);

  // Load Similar Videos
  loadSimilarVideos(video.id);

  // Load Comments
  loadVideoComments(video.id);

  // Comment section: Require account
  const commentAuthBox = document.getElementById('commentAuthRequiredBox');
  const commentForm = document.getElementById('modalCommentForm');
  const commentUserAvatar = document.getElementById('commentUserAvatar');
  const commentUserName = document.getElementById('commentUserName');

  if (AUTH.isLoggedIn()) {
    if (commentAuthBox) commentAuthBox.classList.add('hidden');
    if (commentForm) commentForm.classList.remove('hidden');
    if (commentUserAvatar) {
      commentUserAvatar.src = AUTH.user.avatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(AUTH.user.username || 'User')}`;
    }
    if (commentUserName) {
      commentUserName.textContent = AUTH.user.username || 'Membre';
    }
  } else {
    if (commentAuthBox) commentAuthBox.classList.remove('hidden');
    if (commentForm) commentForm.classList.add('hidden');
  }

  // Check VIP Exclusive paywall lock & Teaser preview (suspended while payment method is being resolved)
  const isVipPublicActive = false;
  const hasVipAccess = AUTH.isVip() || AUTH.isAdmin();
  const teaserBadge = document.getElementById('vipTeaserBadge');
  const countdownEl = document.getElementById('vipTeaserCountdown');

  if (video.isVipExclusive && isVipPublicActive && !hasVipAccess) {
    // 15-20s Teaser Preview before paywall lock
    isVipTeaserActive = true;
    const teaserStart = Math.max(0, parseInt(video.vipPreviewStart, 10) || 0);
    const teaserDuration = Math.max(5, parseInt(video.vipPreviewDuration, 10) || 15);
    const teaserEnd = teaserStart + teaserDuration;

    if (paywallOverlay) paywallOverlay.classList.add('hidden');
    if (teaserBadge) {
      teaserBadge.classList.remove('hidden');
      if (countdownEl) countdownEl.textContent = teaserDuration;
    }

    player.style.display = 'block';
    player.poster = video.thumbnail || '';

    const container = player.closest('.watch-player-container') || player.closest('.player-container');
    if (container) {
      container.classList.remove('portrait-mode', 'fit-cover');
    }

    const fitBtn = document.getElementById('modalFitBtn');
    if (fitBtn) {
      fitBtn.classList.remove('active');
      const fitText = fitBtn.querySelector('.action-text');
      if (fitText) fitText.textContent = 'Cadrage';
    }

    const checkOrientation = () => {
      const parentContainer = player.closest('.watch-player-container') || player.closest('.player-container');
      if (parentContainer && player.videoHeight && player.videoWidth) {
        if (player.videoHeight > player.videoWidth) {
          parentContainer.classList.add('portrait-mode');
        } else {
          parentContainer.classList.remove('portrait-mode');
        }
      }
    };

    let teaserSeeked = false;
    player.onloadedmetadata = () => {
      checkOrientation();
      if (!teaserSeeked && teaserStart > 0) {
        player.currentTime = teaserStart;
        teaserSeeked = true;
      }
    };
    player.onloadeddata = checkOrientation;
    player.onresize = checkOrientation;
    player.onplay = checkOrientation;

    player.ontimeupdate = () => {
      if (!isVipTeaserActive) return;
      const cur = player.currentTime;
      const remaining = Math.max(0, Math.ceil(teaserEnd - cur));
      if (countdownEl) countdownEl.textContent = remaining;

      // Lock player when teaser window expires or user scrubs outside
      if (cur >= teaserEnd || cur < teaserStart - 0.5) {
        player.pause();
        if (teaserBadge) teaserBadge.classList.add('hidden');
        if (paywallOverlay) paywallOverlay.classList.remove('hidden');
      }
    };

    let playUrl = video.videoUrl;
    if (playUrl && /\.mov$/i.test(playUrl)) {
      playUrl = playUrl.replace(/\.mov$/i, '.mp4');
    }

    player.pause();
    attachVideoSource(player, playUrl);
    const playPromise = player.play();
    if (playPromise !== undefined) {
      playPromise.catch(err => {
        console.log('Lecture automatique bloquee par le navigateur:', err);
      });
    }
  } else {
    // Normal Playback (VIP Member or Free Video)
    isVipTeaserActive = false;
    player.ontimeupdate = null;
    if (teaserBadge) teaserBadge.classList.add('hidden');
    if (paywallOverlay) paywallOverlay.classList.add('hidden');
    player.style.display = 'block';
    player.poster = video.thumbnail || '';

    const container = player.closest('.watch-player-container') || player.closest('.player-container');
    if (container) {
      container.classList.remove('portrait-mode', 'fit-cover');
    }

    const fitBtn = document.getElementById('modalFitBtn');
    if (fitBtn) {
      fitBtn.classList.remove('active');
      const fitText = fitBtn.querySelector('.action-text');
      if (fitText) fitText.textContent = 'Cadrage';
    }

    const checkOrientation = () => {
      const parentContainer = player.closest('.watch-player-container') || player.closest('.player-container');
      if (parentContainer && player.videoHeight && player.videoWidth) {
        if (player.videoHeight > player.videoWidth) {
          parentContainer.classList.add('portrait-mode');
        } else {
          parentContainer.classList.remove('portrait-mode');
        }
      }
    };
    player.onloadedmetadata = checkOrientation;
    player.onloadeddata = checkOrientation;
    player.onresize = checkOrientation;
    player.onplay = checkOrientation;

    let playUrl = video.videoUrl;
    if (playUrl && /\.mov$/i.test(playUrl)) {
      playUrl = playUrl.replace(/\.mov$/i, '.mp4');
    }

    player.pause();
    attachVideoSource(player, playUrl);
    const playPromise = player.play();
    if (playPromise !== undefined) {
      playPromise.catch(err => {
        console.log('Lecture automatique bloquee par le navigateur:', err);
      });
    }
  }

  const triggerViewCount = () => {
    recordVideoView(video.id);
  };
  player.addEventListener('play', triggerViewCount, { once: true });
  setTimeout(() => {
    if (player && !player.paused && currentPlayingVideo && currentPlayingVideo.id === video.id) {
      recordVideoView(video.id);
    }
  }, 2500);

  if (modal) modal.classList.remove('hidden');
  document.body.style.overflow = '';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function replayVipTeaser() {
  const player = document.getElementById('modalVideoPlayer');
  const paywallOverlay = document.getElementById('vipPaywallOverlay');
  const teaserBadge = document.getElementById('vipTeaserBadge');
  const countdownEl = document.getElementById('vipTeaserCountdown');
  if (!player || !currentPlayingVideo) return;

  const teaserStart = Math.max(0, parseInt(currentPlayingVideo.vipPreviewStart, 10) || 0);
  const teaserDuration = Math.max(5, parseInt(currentPlayingVideo.vipPreviewDuration, 10) || 15);

  isVipTeaserActive = true;
  if (paywallOverlay) paywallOverlay.classList.add('hidden');
  if (teaserBadge) teaserBadge.classList.remove('hidden');
  if (countdownEl) countdownEl.textContent = teaserDuration;

  player.currentTime = teaserStart;
  const playPromise = player.play();
  if (playPromise !== undefined) {
    playPromise.catch(err => {
      console.log('Lecture bloquee par le navigateur:', err);
    });
  }
}
window.replayVipTeaser = replayVipTeaser;

function renderModalTags(categories) {
  const container = document.getElementById('modalVideoTagsList');
  if (!container) return;

  const cats = Array.isArray(categories) ? categories : [categories];
  const validCats = cats.filter(c => c && c !== 'all');

  if (validCats.length === 0) {
    container.innerHTML = `<span style="color:var(--text-muted);font-size:0.82rem;">Aucun tag associé</span>`;
    return;
  }

  container.innerHTML = validCats.map(catId => {
    const found = allCategoriesList.find(c => c.id === catId);
    const catName = found ? found.name : catId;
    return `
      <span class="modal-tag-pill" onclick="closeVideoModal(); quickFilterByTag('${catId}')">
        #${catName}
      </span>
    `;
  }).join('');
}

function openAdminEditModalFromPlayingVideo() {
  if (!currentPlayingVideo) return;
  openAdminEditModal(currentPlayingVideo.id);
}
window.openAdminEditModalFromPlayingVideo = openAdminEditModalFromPlayingVideo;

function openAdminDeleteModalFromPlayingVideo() {
  if (!currentPlayingVideo) return;
  openAdminDeleteVideoModal(currentPlayingVideo.id);
}
window.openAdminDeleteModalFromPlayingVideo = openAdminDeleteModalFromPlayingVideo;

// ==================== 5-STAR RATING CONTROLLER (SVG Vectoriel) ====================
let myActiveRating = 0;
let isSubmittingRating = false;

function updateRatingUI(rating, count, videoId, ratingsMap = null, directUserRating = null) {
  const scoreEl = document.getElementById('modalRatingScore');
  const countEl = document.getElementById('modalRatingCount');
  const metaRatingEl = document.getElementById('modalVideoRatingMeta');
  const scoreBadgeEl = document.getElementById('modalRatingScoreBadge');

  const hasRating = (typeof count === 'number' && count > 0 && typeof rating === 'number' && !isNaN(rating));
  const rounded = hasRating ? rating.toFixed(1) : '-';

  if (scoreEl) scoreEl.textContent = rounded;
  if (countEl) countEl.textContent = hasRating ? `(${count} avis)` : '(0 avis)';
  if (metaRatingEl) {
    metaRatingEl.textContent = hasRating ? `${rounded} / 5` : 'Non notée';
    const pillSvg = metaRatingEl.parentElement ? metaRatingEl.parentElement.querySelector('svg') : null;
    if (pillSvg) {
      pillSvg.setAttribute('fill', hasRating ? '#f59e0b' : '#64748b');
      pillSvg.setAttribute('stroke', hasRating ? '#f59e0b' : '#64748b');
    }
  }
  if (scoreBadgeEl) {
    const starSvg = scoreBadgeEl.querySelector('.badge-star-icon');
    if (starSvg) {
      starSvg.setAttribute('fill', hasRating ? '#f59e0b' : '#64748b');
      starSvg.setAttribute('stroke', hasRating ? '#f59e0b' : '#64748b');
    }
    const maxSpan = scoreBadgeEl.querySelector('.score-max');
    if (maxSpan) maxSpan.style.display = hasRating ? 'inline' : 'none';
  }

  let userVote = null;
  const sid = getVoterSessionId();

  if (directUserRating !== undefined && directUserRating !== null) {
    userVote = parseFloat(directUserRating);
  } else if (AUTH && AUTH.isLoggedIn() && AUTH.user) {
    if (ratingsMap && ratingsMap['u_' + AUTH.user.id] !== undefined) {
      userVote = parseFloat(ratingsMap['u_' + AUTH.user.id]);
    } else if (ratingsMap && ratingsMap[AUTH.user.id] !== undefined) {
      userVote = parseFloat(ratingsMap[AUTH.user.id]);
    } else {
      const stored = localStorage.getItem(`rated_video_${videoId}_${AUTH.user.id}`) || localStorage.getItem(`rated_video_${videoId}`);
      if (stored) userVote = parseFloat(stored);
    }
  } else {
    // Visitor / guest not logged in
    if (ratingsMap && ratingsMap['s_' + sid] !== undefined) {
      userVote = parseFloat(ratingsMap['s_' + sid]);
    } else {
      const stored = localStorage.getItem(`rated_video_${videoId}`);
      if (stored) userVote = parseFloat(stored);
    }
  }

  myActiveRating = userVote !== null ? Math.round(userVote) : 0;
  renderActiveStars(myActiveRating);

  const feedbackEl = document.getElementById('modalRatingFeedback');
  if (feedbackEl) {
    if (userVote !== null) {
      feedbackEl.textContent = `Votre note enregistrée : ${userVote}/5 (1 seul vote par personne).`;
      feedbackEl.classList.add('visible');
    } else {
      feedbackEl.textContent = '';
      feedbackEl.classList.remove('visible');
    }
  }
}

function renderActiveStars(val) {
  const isLight = document.body.classList.contains('theme-light');
  const emptyFill = isLight ? '#cbd5e1' : '#334155';
  const emptyStroke = isLight ? '#94a3b8' : '#475569';

  const stars = document.querySelectorAll('#modalRatingStars .star-btn');
  stars.forEach(star => {
    const starVal = parseInt(star.getAttribute('data-val'), 10);
    const svg = star.querySelector('svg');
    if (starVal <= val) {
      star.classList.add('active-star');
      if (svg) {
        svg.setAttribute('fill', '#f59e0b');
        svg.setAttribute('stroke', '#f59e0b');
      }
    } else {
      star.classList.remove('active-star');
      if (svg) {
        svg.setAttribute('fill', emptyFill);
        svg.setAttribute('stroke', emptyStroke);
      }
    }
  });
}

function hoverStar(val) {
  const isLight = document.body.classList.contains('theme-light');
  const emptyFill = isLight ? '#cbd5e1' : '#334155';
  const emptyStroke = isLight ? '#94a3b8' : '#475569';

  const stars = document.querySelectorAll('#modalRatingStars .star-btn');
  stars.forEach(star => {
    const starVal = parseInt(star.getAttribute('data-val'), 10);
    const svg = star.querySelector('svg');
    if (starVal <= val) {
      star.classList.add('hovered');
      if (svg) {
        svg.setAttribute('fill', '#fbbf24');
        svg.setAttribute('stroke', '#fbbf24');
      }
    } else {
      star.classList.remove('hovered');
      if (svg) {
        svg.setAttribute('fill', emptyFill);
        svg.setAttribute('stroke', emptyStroke);
      }
    }
  });
}

function resetHoverStars() {
  const stars = document.querySelectorAll('#modalRatingStars .star-btn');
  stars.forEach(star => star.classList.remove('hovered'));
  renderActiveStars(myActiveRating);
}

async function rateCurrentVideo(val) {
  if (!currentPlayingVideo) return;
  if (isSubmittingRating) return;

  const videoId = currentPlayingVideo.id;
  const sid = getVoterSessionId();

  // Check if voter already gave this exact note
  let currentVote = null;
  if (AUTH && AUTH.isLoggedIn() && AUTH.user) {
    const stored = localStorage.getItem(`rated_video_${videoId}_${AUTH.user.id}`) || localStorage.getItem(`rated_video_${videoId}`);
    if (stored) currentVote = parseFloat(stored);
    else if (currentPlayingVideo.ratings && currentPlayingVideo.ratings['u_' + AUTH.user.id] !== undefined) {
      currentVote = parseFloat(currentPlayingVideo.ratings['u_' + AUTH.user.id]);
    } else if (currentPlayingVideo.ratings && currentPlayingVideo.ratings[AUTH.user.id] !== undefined) {
      currentVote = parseFloat(currentPlayingVideo.ratings[AUTH.user.id]);
    }
  } else {
    const stored = localStorage.getItem(`rated_video_${videoId}`);
    if (stored) currentVote = parseFloat(stored);
    else if (currentPlayingVideo.ratings && currentPlayingVideo.ratings['s_' + sid] !== undefined) {
      currentVote = parseFloat(currentPlayingVideo.ratings['s_' + sid]);
    }
  }

  if (currentVote === null && currentPlayingVideo.userRating !== undefined && currentPlayingVideo.userRating !== null) {
    currentVote = parseFloat(currentPlayingVideo.userRating);
  }

  if (currentVote === val) {
    showToast(`Votre note de ${val}/5 est déjà enregistrée. Chaque visiteur ne peut voter qu'une seule fois.`);
    return;
  }

  isSubmittingRating = true;

  const starsContainer = document.getElementById('modalRatingStars');
  if (starsContainer) starsContainer.style.pointerEvents = 'none';

  try {
    const headers = {
      'Content-Type': 'application/json',
      'x-voter-session': sid
    };
    if (AUTH && AUTH.isLoggedIn() && AUTH.token) {
      headers['Authorization'] = `Bearer ${AUTH.token}`;
    }

    const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}/rate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rating: val, sessionId: sid })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast('' + (data.error || 'Erreur lors de la notation'));
      return;
    }

    myActiveRating = val;
    localStorage.setItem(`rated_video_${videoId}`, val.toString());
    if (AUTH && AUTH.isLoggedIn() && AUTH.user) {
      localStorage.setItem(`rated_video_${videoId}_${AUTH.user.id}`, val.toString());
    }

    if (!currentPlayingVideo.ratings) currentPlayingVideo.ratings = {};
    const voterMapKey = (AUTH && AUTH.isLoggedIn() && AUTH.user) ? ('u_' + AUTH.user.id) : ('s_' + sid);
    currentPlayingVideo.ratings[voterMapKey] = val;
    currentPlayingVideo.rating = data.rating;
    currentPlayingVideo.ratingCount = data.ratingCount;
    currentPlayingVideo.userRating = val;

    const itemInList = (allVideosList || []).find(x => x.id === videoId);
    if (itemInList) {
      if (!itemInList.ratings) itemInList.ratings = {};
      itemInList.ratings[voterMapKey] = val;
      itemInList.rating = data.rating;
      itemInList.ratingCount = data.ratingCount;
      itemInList.userRating = val;
    }

    updateRatingUI(data.rating, data.ratingCount, videoId, currentPlayingVideo.ratings, val);

    // Update video card badge and rating row in the feed if visible
    try {
      const cardEl = document.querySelector(`.video-card[onclick*="'${videoId}'"]`);
      if (cardEl && data.ratingCount && data.ratingCount > 0 && typeof data.rating === 'number') {
        const thumbWrap = cardEl.querySelector('.video-thumbnail-wrap');
        let pill = thumbWrap ? thumbWrap.querySelector('.video-rating-pill-card') : null;
        if (!pill && thumbWrap) {
          pill = document.createElement('span');
          pill.className = 'video-rating-pill-card';
          const durBadge = thumbWrap.querySelector('.video-duration-badge');
          if (durBadge) {
            thumbWrap.insertBefore(pill, durBadge);
          } else {
            thumbWrap.appendChild(pill);
          }
        }
        if (pill) {
          pill.innerHTML = `
            <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
            ${Number(data.rating).toFixed(1)}
          `;
        }
        const pubRowSpans = cardEl.querySelectorAll('.video-card-pub-row span');
        if (pubRowSpans && pubRowSpans.length > 1) {
          const isAdmin = (typeof AUTH !== 'undefined' && AUTH.isAdmin && AUTH.isAdmin());
          const viewsPart = isAdmin ? (pubRowSpans[1].querySelector('strong') ? pubRowSpans[1].querySelector('strong').outerHTML + ' · ' : '') : '';
          pubRowSpans[1].innerHTML = `${viewsPart}Note ${Number(data.rating).toFixed(1)}/5`;
        }
      }
    } catch (e) {}

    const feedbackEl = document.getElementById('modalRatingFeedback');
    if (feedbackEl) {
      feedbackEl.textContent = data.message || `Votre note de ${val}/5 est enregistrée (1 seul vote par personne) !`;
      feedbackEl.classList.add('visible');
    }

    showToast(data.message || `Note de ${val}/5 enregistrée !`);
  } catch (err) {
    showToast('Impossible d\'enregistrer la note.');
  } finally {
    isSubmittingRating = false;
    if (starsContainer) starsContainer.style.pointerEvents = '';
  }
}

// Load and Render Similar Videos in Modal
async function loadSimilarVideos(videoId) {
  const grid = document.getElementById('modalSimilarVideosGrid');
  if (!grid) return;

  grid.innerHTML = '<div style="color:var(--text-muted);font-size:0.85rem;grid-column:1/-1;">Recherche des vidéos similaires...</div>';

  try {
    const res = await fetch(`/api/videos/${videoId}/similar`);
    const data = await res.json();
    const similar = data.similar || [];

    if (similar.length === 0) {
      grid.innerHTML = '<div style="color:var(--text-muted);font-size:0.85rem;grid-column:1/-1;">Aucune autre vidéo similaire trouvée pour le moment.</div>';
      return;
    }

    grid.innerHTML = similar.map(v => {
      let thumb = v.thumbnail;
      if ((!thumb || thumb.startsWith('/uploads/')) && v.bunnyVideoId) {
        thumb = `https://vz-26486efc-bfb.b-cdn.net/${v.bunnyVideoId}/thumbnail.jpg`;
      }
      if (!thumb || thumb.startsWith('/uploads/')) {
        thumb = 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300';
      }
      return `
        <div class="similar-video-card" onclick="openVideoPlayerModal('${v.id}')">
          <div class="similar-thumb-wrap">
            <img src="${thumb}" alt="${escapeHtml(v.title)}" class="similar-thumb-img" loading="lazy" onerror="this.onerror=null;this.src='https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300'">
            <span class="video-duration-badge">${v.duration || '0:30'}</span>
          </div>
          <div class="similar-info-body">
            <span class="similar-title" title="${escapeHtml(v.title)}">${escapeHtml(v.title)}</span>
            <span class="similar-author">${escapeHtml(v.authorName || 'Anonyme')}${(typeof AUTH !== 'undefined' && AUTH.isAdmin && AUTH.isAdmin()) ? ` • ${(v.views || 0).toLocaleString()} vues` : ''}</span>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    grid.innerHTML = '<div style="color:var(--text-muted);font-size:0.85rem;grid-column:1/-1;">Impossible de charger les vidéos similaires.</div>';
  }
}

// Load and Render Comments for a Video
async function loadVideoComments(videoId) {
  const listEl = document.getElementById('modalCommentsList');
  const countEl = document.getElementById('modalCommentsCount');
  if (!listEl) return;

  try {
    const res = await fetch(`/api/videos/${videoId}/comments`);
    const data = await res.json();
    const comments = data.comments || [];

    if (countEl) countEl.textContent = comments.length;

    if (comments.length === 0) {
      listEl.innerHTML = `
        <div style="color:var(--text-muted);font-size:0.85rem;padding:12px 0;text-align:center;">
          Soyez le premier à commenter cette vidéo !
        </div>
      `;
      return;
    }

    const currentUserId = AUTH.user ? AUTH.user.id : null;
    const isUserAdmin = AUTH.isAdmin();

    listEl.innerHTML = comments.map(c => {
      // SEUL L'ADMINISTRATEUR PEUT SUPPRIMER UN COMMENTAIRE
      const canDelete = isUserAdmin;
      const dateStr = new Date(c.createdAt).toLocaleDateString('fr-FR', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      });
      const safeAuthor = escapeHtml(c.authorName || 'Membre');
      const safeText = escapeHtml(c.text || '');
      const safeId = escapeHtml(c.id || '');
      const fallbackAvatar = 'https://api.dicebear.com/7.x/initials/svg?seed=' + encodeURIComponent(c.authorName || 'Membre');
      const rawAvatar = typeof c.authorAvatar === 'string' ? c.authorAvatar.trim() : '';
      const isSafeAvatar = rawAvatar && (/^https?:\/\//i.test(rawAvatar) || rawAvatar.startsWith('/') || /^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(rawAvatar));
      const safeAvatar = escapeHtml(isSafeAvatar ? rawAvatar : fallbackAvatar);

      return `
        <div class="comment-item" id="comment-${safeId}">
          <img src="${safeAvatar}" alt="${safeAuthor}" class="comment-avatar" style="cursor:pointer;" data-dm-user="${safeAuthor}" data-dm-avatar="${safeAvatar}" onclick="openDirectMessageModal({ username: this.dataset.dmUser, avatar: this.dataset.dmAvatar })" title="Envoyer un message à ${safeAuthor}">
          <div class="comment-content">
            <div class="comment-header-row">
              <div style="display:flex;align-items:center;gap:6px;cursor:pointer;" data-dm-user="${safeAuthor}" data-dm-avatar="${safeAvatar}" onclick="openDirectMessageModal({ username: this.dataset.dmUser, avatar: this.dataset.dmAvatar })" title="Envoyer un message à ${safeAuthor}">
                <span class="comment-author-name">${safeAuthor}</span>
                ${c.isVip ? '<span class="vip-author-badge" style="font-size:0.65rem;padding:1px 5px;">VIP</span>' : ''}
                ${c.isAdmin ? '<span class="admin-badge" style="font-size:0.65rem;padding:1px 5px;">Admin</span>' : ''}
                <span style="font-size:0.75rem;color:#60a5fa;margin-left:4px;" title="Envoyer un message">[Message]</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="comment-date">${dateStr}</span>
                ${canDelete ? `<button class="btn-delete-comment" data-comment-id="${safeId}" onclick="handleDeleteComment(this.dataset.commentId)" title="Supprimer ce commentaire (Admin)">Supprimer</button>` : ''}
              </div>
            </div>
            <div class="comment-text-body">${safeText}</div>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error('Error loading comments', err);
  }
}

// Post a new comment (account required)
async function handlePostComment(e) {
  e.preventDefault();
  if (!currentPlayingVideo) return;

  if (!AUTH.isLoggedIn()) {
    showToast('Vous devez être connecté avec un compte pour publier un commentaire.');
    if (typeof closeVideoModal === 'function') closeVideoModal();
    if (typeof switchTab === 'function') switchTab('profil');
    return;
  }

  const textInput = document.getElementById('commentTextInput');
  const btnSubmit = document.getElementById('btnSubmitComment');

  const text = textInput ? textInput.value.trim() : '';

  if (!text) {
    showToast('Veuillez saisir votre commentaire.');
    return;
  }

  if (btnSubmit) btnSubmit.disabled = true;

  try {
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${AUTH.token}`
    };

    const res = await fetch(`/api/videos/${currentPlayingVideo.id}/comments`, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({ text })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast('' + (data.error || 'Erreur lors de la publication'));
      return;
    }

    showToast('Commentaire publié avec succès !');
    if (textInput) textInput.value = '';
    await loadVideoComments(currentPlayingVideo.id);
  } catch (err) {
    showToast('Erreur de publication du commentaire.');
  } finally {
    if (btnSubmit) btnSubmit.disabled = false;
  }
}

// Delete a comment (Admin only)
async function handleDeleteComment(commentId) {
  if (!currentPlayingVideo) return;
  if (!AUTH.isAdmin()) {
    showToast('Seul l\'administrateur peut supprimer un commentaire.');
    return;
  }
  if (!confirm('Êtes-vous sûr de vouloir supprimer définitivement ce commentaire ?')) return;

  try {
    const headers = {};
    if (AUTH.token) headers['Authorization'] = `Bearer ${AUTH.token}`;

    const res = await fetch(`/api/videos/${currentPlayingVideo.id}/comments/${commentId}`, {
      method: 'DELETE',
      headers: headers
    });

    const data = await res.json();
    if (!res.ok) {
      showToast('' + (data.error || 'Erreur lors de la suppression'));
      return;
    }

    showToast('Supprimer Commentaire supprimé par l\'administrateur.');
    await loadVideoComments(currentPlayingVideo.id);
  } catch (err) {
    showToast('Erreur lors de la suppression.');
  }
}

// ==================== MESSAGERIE DIRECTE & TCHAT DÉDIÉ (PLEIN ÉCRAN) ====================
let dedicatedChatPartner = null;
let dedicatedChatPollingTimer = null;
let dedicatedConversationsCache = [];
let dedicatedLoadedChatMessagesCount = 0;
let dedicatedLastCanSendState = null;

// Legacy alias for compatibility
let currentChatPartner = null;
let chatPollingTimer = null;

function openDirectMessageFromPlayingVideo() {
  if (!currentPlayingVideo) return;
  const hasAccount = currentPlayingVideo.authorHasAccount !== undefined
    ? Boolean(currentPlayingVideo.authorHasAccount)
    : (!currentPlayingVideo.isGuest && !(currentPlayingVideo.authorId && String(currentPlayingVideo.authorId).startsWith('guest_')));
  if (!hasAccount) {
    showToast("Cet auteur a publié sans compte et ne peut pas recevoir de messages privés.");
    return;
  }
  const partnerName = currentPlayingVideo.authorName;
  const partnerAvatar = currentPlayingVideo.authorAvatar;
  closeVideoModal();
  openDedicatedChatWith({
    username: partnerName,
    avatar: partnerAvatar
  });
}

// Controller for dedicated messages tab
async function loadDedicatedMessenger() {
  const loggedOutPrompt = document.getElementById('messagesLoggedOutPrompt');
  const loggedInView = document.getElementById('messagesLoggedInView');
  const vipBanner = document.getElementById('messagesVipStatusBanner');
  const tipEl = document.getElementById('messagesEmptyVipTip');

  if (!AUTH.isLoggedIn()) {
    if (loggedOutPrompt) loggedOutPrompt.classList.remove('hidden');
    if (loggedInView) loggedInView.classList.add('hidden');
    return;
  }

  if (loggedOutPrompt) loggedOutPrompt.classList.add('hidden');
  if (loggedInView) loggedInView.classList.remove('hidden');

  // Update VIP banner
  if (vipBanner) {
    if (AUTH.isVip()) {
      vipBanner.className = 'messages-vip-status-banner banner-vip';
      vipBanner.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px;">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="#f59e0b" stroke="#f59e0b" stroke-width="1"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          <span>Membre VIP · Messagerie 100% illimitée</span>
        </div>
      `;
    } else {
      vipBanner.className = 'messages-vip-status-banner banner-free';
      vipBanner.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px;">
          <span><strong>Compte Gratuit :</strong> 2 messages offerts par contact</span>
        </div>
        <button type="button" class="chat-vip-upgrade-pill" onclick="openVipCheckoutModal()">Passer VIP (9,99€)</button>
      `;
    }
  }

  // Update empty state tip
  if (tipEl) {
    if (AUTH.isVip()) {
      tipEl.innerHTML = `<span>Membre VIP : Vous bénéficiez d'envois illimités</span>`;
    } else {
      tipEl.innerHTML = `<span>2 messages gratuits inclus avec chaque membre · Débloquez l'illimité avec le Pass VIP</span>`;
    }
  }

  await loadDedicatedConversationsList();
}

async function loadDedicatedConversationsList() {
  const container = document.getElementById('dedicatedConversationsList');
  if (!container) return;

  if (!AUTH.isLoggedIn()) {
    container.innerHTML = '';
    return;
  }

  try {
    const res = await fetch(`/api/messages/conversations?username=${encodeURIComponent(AUTH.user.username)}`, {
      headers: AUTH.token ? { 'Authorization': `Bearer ${AUTH.token}` } : {}
    });
    if (!res.ok) return;
    const data = await res.json();
    const conversations = data.conversations || [];
    dedicatedConversationsCache = conversations;

    const totalUnread = conversations.reduce((acc, c) => acc + (c.unreadCount || 0), 0);
    updateUnreadBadgesUI(totalUnread);

    renderDedicatedConversationsList(conversations);
  } catch (err) {
    container.innerHTML = '<div style="color:var(--text-muted);font-size:0.85rem;text-align:center;padding:24px 10px;">Impossible de charger les discussions.</div>';
  }
}

function renderDedicatedConversationsList(conversations) {
  const container = document.getElementById('dedicatedConversationsList');
  if (!container) return;

  if (!conversations || conversations.length === 0) {
    container.innerHTML = `
      <div style="color:var(--text-muted);font-size:0.86rem;text-align:center;padding:36px 16px;line-height:1.5;">
        Aucune discussion pour l'instant.<br>
        <span style="font-size:0.78rem;opacity:0.8;">Contactez un auteur sur une vidéo pour démarrer !</span>
      </div>
    `;
    return;
  }

  container.innerHTML = conversations.map(c => {
    const isActive = dedicatedChatPartner && dedicatedChatPartner.username.toLowerCase() === c.partnerName.toLowerCase();
    const timeStr = c.lastMessageTime ? new Date(c.lastMessageTime).toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    }) : '';

    const previewHtml = c.isLocked
      ? `<span class="dedicated-conv-preview-locked">
          <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
          Message masqué · Débloquez le Pass VIP
        </span>`
      : `<span class="dedicated-conv-preview">${escapeHtml(c.lastMessage || '')}</span>`;

    return `
      <div class="dedicated-conv-item ${isActive ? 'active' : ''}" data-username="${escapeHtml(c.partnerName)}" onclick="openDedicatedChatWith({ username: '${escapeHtml(c.partnerName)}', avatar: '${escapeHtml(c.partnerAvatar || '')}' })">
        <img src="${c.partnerAvatar || 'https://api.dicebear.com/7.x/initials/svg?seed=' + encodeURIComponent(c.partnerName)}" alt="${escapeHtml(c.partnerName)}" class="dedicated-conv-avatar">
        <div class="dedicated-conv-info">
          <div class="dedicated-conv-header">
            <span class="dedicated-conv-name">${escapeHtml(c.partnerName)}</span>
            <span class="dedicated-conv-time">${timeStr}</span>
          </div>
          ${previewHtml}
        </div>
        ${c.unreadCount > 0 ? `<span class="dedicated-conv-unread">${c.unreadCount}</span>` : ''}
      </div>
    `;
  }).join('');
}

function handleFilterConversations() {
  const input = document.getElementById('messagesFilterInput');
  const term = input ? input.value.trim().toLowerCase() : '';
  if (!term) {
    renderDedicatedConversationsList(dedicatedConversationsCache);
    return;
  }
  const filtered = dedicatedConversationsCache.filter(c =>
    (c.partnerName && c.partnerName.toLowerCase().includes(term)) ||
    (c.lastMessage && c.lastMessage.toLowerCase().includes(term))
  );
  renderDedicatedConversationsList(filtered);
}

async function openDedicatedChatWith(partner) {
  if (!partner || !partner.username) return;

  if (!AUTH.isLoggedIn()) {
    showToast('Connectez-vous pour échanger (2 messages offerts).');
    switchTab('messages');
    return;
  }

  const myUsername = AUTH.user.username;
  if (partner.username.toLowerCase() === myUsername.toLowerCase()) {
    showToast('Vous ne pouvez pas vous envoyer un message à vous-même.');
    return;
  }

  // Switch to messages tab if not active
  const tabMessages = document.getElementById('tab-messages');
  if (!tabMessages || !tabMessages.classList.contains('active')) {
    switchTab('messages');
  }

  dedicatedChatPartner = partner;
  currentChatPartner = partner;
  dedicatedLoadedChatMessagesCount = 0;

  // Mobile layout: open chat view 100%
  const container = document.getElementById('dedicatedMessagesContainer');
  if (container) container.classList.add('mobile-chat-open');

  // Push state to URL hash
  window.history.pushState(null, '', `/#messages?with=${encodeURIComponent(partner.username)}`);

  // Activate UI in right pane
  const emptyState = document.getElementById('messagesEmptyState');
  const activeChat = document.getElementById('messagesActiveConversation');
  const nameEl = document.getElementById('dedicatedChatPartnerName');
  const avatarEl = document.getElementById('dedicatedChatPartnerAvatar');
  const vipBadge = document.getElementById('dedicatedChatPartnerVipBadge');
  const textInput = document.getElementById('dedicatedChatTextInput');
  const bodyEl = document.getElementById('dedicatedChatMessagesBody');

  if (emptyState) emptyState.classList.add('hidden');
  if (activeChat) activeChat.classList.remove('hidden');

  if (nameEl) nameEl.textContent = partner.username;
  if (avatarEl) avatarEl.src = partner.avatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(partner.username)}`;
  if (vipBadge) vipBadge.classList.add('hidden');
  if (textInput) textInput.value = '';
  if (bodyEl) bodyEl.innerHTML = '';

  // Highlight active conversation in list
  document.querySelectorAll('.dedicated-conv-item').forEach(el => {
    const u = el.getAttribute('data-username');
    el.classList.toggle('active', !!u && u.toLowerCase() === partner.username.toLowerCase());
  });

  await loadDedicatedConversationMessages(partner.username, false);

  // Poll for new messages every 1.5s
  clearInterval(dedicatedChatPollingTimer);
  dedicatedChatPollingTimer = setInterval(() => {
    if (dedicatedChatPartner) {
      loadDedicatedConversationMessages(dedicatedChatPartner.username, true);
    }
  }, 1500);
}

function showConversationsListMobile() {
  const container = document.getElementById('dedicatedMessagesContainer');
  if (container) container.classList.remove('mobile-chat-open');
  clearInterval(dedicatedChatPollingTimer);
  dedicatedChatPollingTimer = null;
  dedicatedChatPartner = null;
  currentChatPartner = null;
  document.querySelectorAll('.dedicated-conv-item').forEach(el => el.classList.remove('active'));
  window.history.pushState(null, '', '/#messages');
  checkUnreadMessagesCount();
  loadDedicatedConversationsList();
}

function viewCurrentChatPartnerProfile() {
  if (!dedicatedChatPartner || !dedicatedChatPartner.username) return;
  openPublicUserProfile(dedicatedChatPartner.username);
}

async function loadDedicatedConversationMessages(partnerUsername, isBackgroundPoll = false) {
  const bodyEl = document.getElementById('dedicatedChatMessagesBody');
  const quotaBar = document.getElementById('dedicatedChatQuotaBar');
  const quotaText = document.getElementById('dedicatedChatQuotaText');
  const upgradeBtn = document.getElementById('dedicatedChatVipUpgradeBtn');
  const paywallEl = document.getElementById('dedicatedChatVipPaywall');
  const sendForm = document.getElementById('dedicatedChatSendForm');
  const paywallPartner = document.getElementById('dedicatedPaywallPartnerName');
  const textInput = document.getElementById('dedicatedChatTextInput');

  if (!bodyEl) return;

  if (!isBackgroundPoll && bodyEl.children.length === 0) {
    bodyEl.innerHTML = '<div style="color:var(--text-muted);font-size:0.85rem;text-align:center;padding:30px 0;">Chargement des messages...</div>';
  }

  try {
    const myName = AUTH.isLoggedIn() ? AUTH.user.username : 'Visiteur';
    const headers = AUTH.token ? { 'Authorization': `Bearer ${AUTH.token}` } : {};
    const res = await fetch(`/api/messages/with/${encodeURIComponent(partnerUsername)}?username=${encodeURIComponent(myName)}`, { headers });
    const data = await res.json();
    const messages = data.messages || [];

    const isVip = !!data.isVip;
    const canSend = data.canSend !== false;
    const remaining = data.remaining !== undefined ? data.remaining : 2;

    if (quotaBar && quotaText) {
      if (typeof AUTH === 'undefined' || !AUTH.isAdmin()) {
        quotaBar.className = 'chat-quota-bar';
        quotaText.textContent = 'Messagerie directe active';
        if (upgradeBtn) upgradeBtn.classList.add('hidden');
      } else if (isVip) {
        quotaBar.className = 'chat-quota-bar quota-vip';
        quotaText.textContent = 'Membre VIP · Messagerie 100% illimitée';
        if (upgradeBtn) upgradeBtn.classList.add('hidden');
      } else {
        if (upgradeBtn) upgradeBtn.classList.remove('hidden');
        if (remaining === 2) {
          quotaBar.className = 'chat-quota-bar';
          quotaText.textContent = '2 messages gratuits disponibles avec ce contact';
          if (textInput) textInput.placeholder = 'Écrivez un message (2 messages offerts)...';
        } else if (remaining === 1) {
          quotaBar.className = 'chat-quota-bar quota-warning';
          quotaText.textContent = '1 dernier message gratuit restant avec ce contact';
          if (textInput) textInput.placeholder = 'Dernier message...';
        } else {
          quotaBar.className = 'chat-quota-bar quota-warning';
          quotaText.textContent = 'Limite de messages atteinte';
        }
      }
    }

    if (paywallEl && sendForm) {
      if (typeof AUTH === 'undefined' || !AUTH.isAdmin()) {
        paywallEl.classList.add('hidden');
        sendForm.classList.remove('hidden');
      } else if (!canSend) {
        paywallEl.classList.remove('hidden');
        sendForm.classList.add('hidden');
        if (paywallPartner) paywallPartner.textContent = partnerUsername;
      } else {
        paywallEl.classList.add('hidden');
        sendForm.classList.remove('hidden');
      }
    }

    if (isBackgroundPoll && messages.length === dedicatedLoadedChatMessagesCount && dedicatedLastCanSendState === canSend) {
      return;
    }
    dedicatedLoadedChatMessagesCount = messages.length;
    dedicatedLastCanSendState = canSend;

    if (messages.length === 0) {
      bodyEl.innerHTML = `
        <div style="color:var(--text-muted);font-size:0.86rem;text-align:center;padding:40px 10px;line-height:1.5;">
          Début de votre discussion avec <strong>${escapeHtml(partnerUsername)}</strong>.<br>
          <span style="font-size:0.78rem;opacity:0.8;">Envoyez votre message pour lancer l'échange !</span>
        </div>
      `;
      return;
    }

    const myLower = myName.toLowerCase();
    const shouldBlurIncoming = !isVip && !canSend;

    bodyEl.innerHTML = messages.map(m => {
      const isMe = (m.senderName || '').toLowerCase() === myLower;
      const timeStr = m.createdAt ? new Date(m.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';
      const isBlurred = (shouldBlurIncoming && !isMe) || Boolean(m.isLocked);

      if (isBlurred) {
        return `
          <div class="chat-bubble incoming chat-bubble-blurred" onclick="openVipCheckoutModal()" title="Message masqué · Cliquez pour débloquer le Pass VIP">
            <div class="blurred-msg-lock-banner">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
              </svg>
              <span>Réponse masquée · Pass VIP requis</span>
            </div>
            <span class="chat-msg-text">${escapeHtml(m.text || '••••••••••••••••••••')}</span>
            <span class="chat-time">${timeStr}</span>
          </div>
        `;
      }

      return `
        <div class="chat-bubble ${isMe ? 'outgoing' : 'incoming'}">
          <span class="chat-msg-text">${escapeHtml(m.text)}</span>
          <span class="chat-time">${timeStr}</span>
        </div>
      `;
    }).join('');

    bodyEl.scrollTop = bodyEl.scrollHeight;
  } catch (err) {
    if (!isBackgroundPoll && bodyEl.children.length === 0) {
      bodyEl.innerHTML = '<div style="color:var(--text-muted);font-size:0.85rem;text-align:center;padding:24px 0;">Erreur de chargement.</div>';
    }
  }
}

async function handleSendDedicatedChatMessage(e) {
  e.preventDefault();
  if (!dedicatedChatPartner) return;

  if (!AUTH.isLoggedIn()) {
    showToast('Veuillez vous connecter pour envoyer un message.');
    switchTab('profil');
    return;
  }

  const textInput = document.getElementById('dedicatedChatTextInput');
  const btnSubmit = document.getElementById('dedicatedBtnSendChat');
  const bodyEl = document.getElementById('dedicatedChatMessagesBody');
  const text = textInput ? textInput.value.trim() : '';

  if (!text) return;

  textInput.value = '';
  if (btnSubmit) btnSubmit.disabled = true;

  let tempBubble = null;
  if (bodyEl) {
    const emptyPlaceholder = bodyEl.querySelector('div');
    if (emptyPlaceholder && emptyPlaceholder.textContent.includes('Début de votre discussion')) {
      bodyEl.innerHTML = '';
    }

    const timeStr = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    tempBubble = document.createElement('div');
    tempBubble.className = 'chat-bubble outgoing';
    tempBubble.innerHTML = `
      <span class="chat-msg-text">${escapeHtml(text)}</span>
      <span class="chat-time">${timeStr}</span>
    `;
    bodyEl.appendChild(tempBubble);
    bodyEl.scrollTop = bodyEl.scrollHeight;
    dedicatedLoadedChatMessagesCount++;
  }

  try {
    const res = await fetch('/api/messages/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: JSON.stringify({
        recipientUsername: dedicatedChatPartner.username,
        text
      })
    });

    const data = await res.json();
    if (!res.ok) {
      if (tempBubble) tempBubble.remove();
      dedicatedLoadedChatMessagesCount = Math.max(0, dedicatedLoadedChatMessagesCount - 1);
      showToast(data.error || 'Erreur lors de l\'envoi');
      if (data.requiresVip) {
        await loadDedicatedConversationMessages(dedicatedChatPartner.username, true);
        openVipCheckoutModal();
      }
      return;
    }

    await loadDedicatedConversationMessages(dedicatedChatPartner.username, true);
    checkUnreadMessagesCount();
    loadDedicatedConversationsList();
  } catch (err) {
    if (tempBubble) tempBubble.remove();
    dedicatedLoadedChatMessagesCount = Math.max(0, dedicatedLoadedChatMessagesCount - 1);
    showToast('Erreur de transmission du message.');
  } finally {
    if (btnSubmit) btnSubmit.disabled = false;
    if (textInput) textInput.focus();
  }
}

async function refreshDedicatedMessenger() {
  await loadDedicatedConversationsList();
  if (dedicatedChatPartner) {
    await loadDedicatedConversationMessages(dedicatedChatPartner.username, false);
  }
  showToast('Discussions actualisées.');
}

// Unread Messages Badge Counter (Desktop & Mobile)
function updateUnreadBadgesUI(totalUnread) {
  const headerBadge = document.getElementById('headerUnreadBadge');
  if (headerBadge) {
    if (totalUnread > 0) {
      headerBadge.textContent = totalUnread > 9 ? '9+' : totalUnread;
      headerBadge.classList.remove('hidden');
    } else {
      headerBadge.classList.add('hidden');
    }
  }

  const mobileBadge = document.getElementById('headerMobileUnreadBadge');
  if (mobileBadge) {
    if (totalUnread > 0) {
      mobileBadge.textContent = totalUnread > 9 ? '9+' : totalUnread;
      mobileBadge.classList.remove('hidden');
    } else {
      mobileBadge.classList.add('hidden');
    }
  }

  const sideBadge = document.getElementById('sidebarUnreadBadge');
  if (sideBadge) {
    if (totalUnread > 0) {
      sideBadge.textContent = totalUnread > 9 ? '9+' : totalUnread;
      sideBadge.classList.remove('hidden');
    } else {
      sideBadge.classList.add('hidden');
    }
  }

  const bottomBadge = document.getElementById('bottomNavUnreadBadge');
  if (bottomBadge) {
    if (totalUnread > 0) {
      bottomBadge.textContent = totalUnread > 9 ? '9+' : totalUnread;
      bottomBadge.classList.remove('hidden');
    } else {
      bottomBadge.classList.add('hidden');
    }
  }
}

async function checkUnreadMessagesCount() {
  if (!AUTH.isLoggedIn()) {
    updateUnreadBadgesUI(0);
    return;
  }
  try {
    const res = await fetch(`/api/messages/conversations?username=${encodeURIComponent(AUTH.user.username)}`, {
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    const convs = data.conversations || [];
    const totalUnread = convs.reduce((acc, c) => acc + (c.unreadCount || 0), 0);
    updateUnreadBadgesUI(totalUnread);
  } catch (e) {}
}

// Legacy wrappers pointing to the dedicated full-page messenger
function openConversationsModal() {
  navigateToTab('messages');
}

function closeConversationsModal() {
  showConversationsListMobile();
}

function openDirectMessageModal(partner) {
  openDedicatedChatWith(partner);
}

function closeDirectMessageModal() {
  showConversationsListMobile();
}

function closeWatchPage() {
  if (window._currentHlsInstance) {
    try { window._currentHlsInstance.destroy(); } catch (e) {}
    window._currentHlsInstance = null;
  }
  const player = document.getElementById('modalVideoPlayer');
  const paywallOverlay = document.getElementById('vipPaywallOverlay');
  const teaserBadge = document.getElementById('vipTeaserBadge');
  if (player) {
    player.ontimeupdate = null;
    player.pause();
    player.removeAttribute('src');
    player.load();
    player.style.display = 'block';
    const container = player.closest('.player-container');
    if (container) {
      container.classList.remove('portrait-mode', 'fit-cover', 'is-pseudo-fullscreen');
    }
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && (fsEl === container || fsEl === player)) {
      const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
      if (typeof exitFs === 'function') {
        try { exitFs.call(document); } catch (e) {}
      }
    }
  }
  if (paywallOverlay) paywallOverlay.classList.add('hidden');
  if (teaserBadge) teaserBadge.classList.add('hidden');
  const watermarkOverlay = document.getElementById('videoWatermarkOverlay');
  if (watermarkOverlay) watermarkOverlay.classList.add('is-paused');
  isVipTeaserActive = false;
  const modal = document.getElementById('videoModal');
  if (modal) modal.classList.add('hidden');
  document.body.style.overflow = '';
  currentPlayingVideo = null;
  document.title = 'Rêve de Q — Vidéos Porno Amateur & Sexe Gratuit (18+)';

  // Navigate back to previous tab
  const backTab = (lastActiveTab && lastActiveTab !== 'watch') ? lastActiveTab : 'accueil';
  switchTab(backTab);

  // Restore URL
  if (window.location.pathname.startsWith('/video/')) {
    window.history.pushState(null, '', '/');
  }
}

function closeVideoModal(e) {
  closeWatchPage();
}

const openWatchPage = openVideoPlayerModal;

function shareCurrentVideo() {
  if (!currentPlayingVideo) return;
  const video = currentPlayingVideo;
  const origin = window.location.origin;
  const shareUrl = `${origin}${buildVideoPath(video)}`;
  const title = encodeURIComponent(video.title || 'Vidéo exclusive sur Rêve de Q');
  const urlEnc = encodeURIComponent(shareUrl);
  const text = encodeURIComponent(`Regardez "${video.title || 'cette vidéo'}" sur Rêve de Q (18+)`);

  const modal = document.getElementById('videoShareModal');
  const telegramBtn = document.getElementById('shareBtnTelegram');
  const twitterBtn = document.getElementById('shareBtnTwitter');
  const whatsappBtn = document.getElementById('shareBtnWhatsapp');
  const directLinkInput = document.getElementById('shareDirectLinkInput');

  if (telegramBtn) {
    telegramBtn.href = `https://t.me/share/url?url=${urlEnc}&text=${text}`;
  }
  if (twitterBtn) {
    twitterBtn.href = `https://twitter.com/intent/tweet?text=${text}&url=${urlEnc}`;
  }
  if (whatsappBtn) {
    whatsappBtn.href = `https://api.whatsapp.com/send?text=${text}%20${urlEnc}`;
  }
  if (directLinkInput) {
    directLinkInput.value = shareUrl;
  }

  if (modal) {
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
}
window.shareCurrentVideo = shareCurrentVideo;

function closeShareModal(e) {
  if (e && e.target && e.target !== e.currentTarget && !e.target.classList.contains('modal-close-btn')) {
    return;
  }
  const modal = document.getElementById('videoShareModal');
  if (modal) {
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }
}
window.closeShareModal = closeShareModal;

async function copyShareModalLink() {
  const input = document.getElementById('shareDirectLinkInput');
  const text = input ? input.value : (currentPlayingVideo ? `${window.location.origin}/video/${currentPlayingVideo.id}` : '');
  if (!text) return;

  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Lien direct copié dans le presse-papier !');
      return;
    } catch (e) {}
  }
  if (input) {
    input.select();
    document.execCommand('copy');
    showToast('Lien direct copié !');
  }
}
window.copyShareModalLink = copyShareModalLink;

function sendVideoViaDirectMessage() {
  if (!currentPlayingVideo) return;
  const video = currentPlayingVideo;
  closeShareModal();
  if (!AUTH.isLoggedIn()) {
    showToast('Connectez-vous pour envoyer un message privé.');
    switchTab('profil');
    return;
  }
  const shareLink = `${window.location.origin}${buildVideoPath(video)}`;
  switchTab('messages');
  setTimeout(() => {
    const input = document.getElementById('chatMessageInput');
    if (input) {
      input.value = `Regarde cette vidéo sur Rêve de Q : "${video.title || 'Vidéo'}" ${shareLink}`;
      input.focus();
    }
  }, 400);
}
window.sendVideoViaDirectMessage = sendVideoViaDirectMessage;

function toggleVideoFit() {
  const container = document.querySelector('.watch-player-container') || document.querySelector('.player-container');
  if (!container) return;
  const isCover = container.classList.toggle('fit-cover');
  const btn = document.getElementById('modalFitBtn');
  if (btn) {
    btn.classList.toggle('active', isCover);
    const btnText = btn.querySelector('.action-text');
    if (btnText) {
      btnText.textContent = isCover ? 'Plein cadre' : 'Cadrage';
    }
  }
  showToast(isCover ? 'Plein cadre actif (zoomé pour remplir)' : 'Format d\'origine adapté (complet, sans zoom)');
}
window.toggleVideoFit = toggleVideoFit;

function toggleVideoFullscreen() {
  const player = document.getElementById('modalVideoPlayer');
  const container = (player && (player.closest('.watch-player-container') || player.closest('.player-container'))) || document.querySelector('.watch-player-container');
  if (!container) return;

  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (fsEl === container) {
    const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
    if (typeof exitFs === 'function') exitFs.call(document);
    return;
  }

  if (container.classList.contains('is-pseudo-fullscreen')) {
    container.classList.remove('is-pseudo-fullscreen');
    document.body.style.overflow = '';
    return;
  }

  const reqFs = container.requestFullscreen || container.webkitRequestFullscreen;
  if (typeof reqFs === 'function') {
    Promise.resolve(reqFs.call(container)).catch(() => {
      container.classList.add('is-pseudo-fullscreen');
      document.body.style.overflow = 'hidden';
    });
  } else {
    container.classList.add('is-pseudo-fullscreen');
    document.body.style.overflow = 'hidden';
  }
}
window.toggleVideoFullscreen = toggleVideoFullscreen;

function likeCurrentVideo() {
  // Les mentions J'aime ont été désactivées au profit de l'évaluation par étoiles
}


// ==================== VIP ACCORDION DÉPLIABLE ====================
function toggleVipPerks() {
  const body = document.getElementById('vipPerksBody');
  const arrow = document.getElementById('vipPerksArrow');
  if (!body) return;

  const isOpen = body.classList.contains('open');
  if (isOpen) {
    body.classList.remove('open');
    if (arrow) arrow.style.transform = 'rotate(0deg)';
  } else {
    body.classList.add('open');
    if (arrow) arrow.style.transform = 'rotate(180deg)';
  }
}

// ==================== ADMIN PANEL (Shop Ton Partiel Inspired) ====================
// ==================== ADMIN PANEL (Shop Ton Partiel Inspired) ====================
function switchAdminSection(sec) {
  window.currentAdminSection = sec;
  const tabs = ['videos', 'online', 'reports', 'messages', 'reviews', 'categories', 'users', 'logs', 'emails'];
  tabs.forEach(t => {
    const btn = document.getElementById(`adminTab${t.charAt(0).toUpperCase() + t.slice(1)}Btn`);
    const secEl = document.getElementById(`adminSection${t.charAt(0).toUpperCase() + t.slice(1)}`);
    if (btn) btn.classList.toggle('active', t === sec);
    if (secEl) secEl.classList.toggle('hidden', t !== sec);
  });

  if (sec === 'videos') { loadAdminVideos(); loadAdminStats(); }
  if (sec === 'online') { loadAdminOnlineVideos(); loadAdminStats(); }
  if (sec === 'reports') { loadAdminReports(); loadAdminStats(); }
  if (sec === 'messages') { loadAdminMessages(); loadAdminStats(); }
  if (sec === 'reviews') { loadAdminReviews(); loadAdminStats(); }
  if (sec === 'categories') { renderAdminCategoriesManager(); loadAdminStats(); }
  if (sec === 'users') { loadAdminUsers(); loadAdminStats(); }
  if (sec === 'logs') loadAdminStats();
  if (sec === 'emails') initAdminEmailTester();
}

async function refreshEntireAdminDashboard(silent = false) {
  if (!AUTH.isAdmin()) return;
  const btn = document.getElementById('btnRefreshAdminAll');
  if (btn) {
    btn.style.opacity = '0.6';
    btn.style.pointerEvents = 'none';
  }

  try {
    await loadAdminStats();

    const currentSec = window.currentAdminSection || 'videos';
    if (currentSec === 'videos') await loadAdminVideos();
    else if (currentSec === 'online') await loadAdminOnlineVideos();
    else if (currentSec === 'reports') await loadAdminReports();
    else if (currentSec === 'messages') await loadAdminMessages();
    else if (currentSec === 'reviews') await loadAdminReviews();
    else if (currentSec === 'categories') renderAdminCategoriesManager();
    else if (currentSec === 'users') await loadAdminUsers();

    if (!silent) {
      showToast('Espace administrateur actualisé.');
    }
  } catch (err) {
    console.error('Error refreshing admin dashboard', err);
    if (!silent) showToast('Erreur lors de l\'actualisation.');
  } finally {
    if (btn) {
      btn.style.opacity = '1';
      btn.style.pointerEvents = 'auto';
    }
  }
}

// ---------------- ADMIN REPORTS MANAGEMENT (SHOP TON PARTIEL STYLE) ----------------
let currentAdminReportsFilter = 'pending';
let allAdminReports = [];

function setAdminReportsFilter(filter) {
  currentAdminReportsFilter = filter;
  ['pending', 'all', 'resolved'].forEach(f => {
    const b = document.getElementById(`filterReports${f.charAt(0).toUpperCase() + f.slice(1)}Btn`);
    if (b) b.classList.toggle('active', f === filter);
  });
  renderAdminReports();
}

async function loadAdminReports() {
  if (!AUTH.isAdmin()) return;
  const container = document.getElementById('adminReportsList');
  if (!container) return;
  container.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-muted);">Chargement des signalements...</div>';

  try {
    const res = await fetch(`/api/admin/reports?_t=${Date.now()}`, {
      headers: { 'Authorization': `Bearer ${AUTH.token}` },
      cache: 'no-store'
    });
    if (!res.ok) throw new Error('Erreur');
    const data = await res.json();
    allAdminReports = data.reports || [];

    const pendingCount = allAdminReports.filter(r => r.status === 'pending').length;
    const resolvedCount = allAdminReports.filter(r => r.status === 'resolved' || r.status === 'dismissed').length;

    const countPendingEl = document.getElementById('reportCountPending');
    const countAllEl = document.getElementById('reportCountAll');
    const countResolvedEl = document.getElementById('reportCountResolved');
    const adminRepText = document.getElementById('adminReportsCountText');
    const statPendingRep = document.getElementById('statPendingReports');

    if (countPendingEl) countPendingEl.textContent = pendingCount;
    if (countAllEl) countAllEl.textContent = allAdminReports.length;
    if (countResolvedEl) countResolvedEl.textContent = resolvedCount;
    if (adminRepText) adminRepText.textContent = pendingCount;
    if (statPendingRep) statPendingRep.textContent = pendingCount;

    renderAdminReports();
  } catch (e) {
    container.innerHTML = '<div style="text-align:center;padding:30px;color:#ef4444;">Erreur lors du chargement des signalements.</div>';
  }
}

function renderAdminReports() {
  const container = document.getElementById('adminReportsList');
  if (!container) return;

  let list = allAdminReports;
  if (currentAdminReportsFilter === 'pending') {
    list = allAdminReports.filter(r => r.status === 'pending');
  } else if (currentAdminReportsFilter === 'resolved') {
    list = allAdminReports.filter(r => r.status === 'resolved' || r.status === 'dismissed');
  }

  if (list.length === 0) {
    container.innerHTML = `
      <div style="background:var(--bg-card);border:1px dashed var(--border-color);border-radius:12px;padding:60px 20px;text-align:center;">
        <p style="color:var(--text-muted);font-size:1rem;margin:0;">Aucun signalement ${currentAdminReportsFilter === 'pending' ? 'en attente' : 'dans cette sélection'}.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = list.map(r => {
    const isPending = r.status === 'pending';
    const isResolved = r.status === 'resolved';
    const statusColor = isPending ? '#ef4444' : (isResolved ? '#10b981' : '#94a3b8');
    const statusLabel = isPending ? 'En attente d action' : (isResolved ? 'Traite / Resolu' : 'Classe sans suite');
    const formattedDate = new Date(r.createdAt).toLocaleDateString('fr-FR', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });

    return `
      <div style="background:var(--bg-card);border:1px solid ${isPending ? '#ef4444' : 'var(--border-color)'};border-radius:12px;padding:18px 20px;display:flex;flex-direction:column;gap:12px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="background:${statusColor}20;color:${statusColor};border:1px solid ${statusColor}40;padding:3px 10px;border-radius:20px;font-size:0.75rem;font-weight:700;">
                ${statusLabel}
              </span>
              <span style="background:rgba(249,115,22,0.1);color:var(--primary);border:1px solid rgba(249,115,22,0.3);padding:3px 10px;border-radius:20px;font-size:0.75rem;font-weight:700;">
                ${escapeHtml(r.reason)}
              </span>
            </div>
            <div style="font-size:0.75rem;color:var(--text-muted);margin-top:6px;">
              Recu le ${formattedDate} • ID: ${escapeHtml(r.id)}
            </div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            ${isPending ? `
              <button class="btn btn-sm btn-danger" onclick="handleAdminDeleteReportVideo('${escapeHtml(r.id)}')" title="Supprimer definitivement la video signalee">
                Supprimer la video
              </button>
              <button class="btn btn-sm" style="background:#10b981;color:#fff;" onclick="handleAdminResolveReport('${escapeHtml(r.id)}')" title="Marquer le signalement comme resolu">
                Marquer comme traite
              </button>
              <button class="btn btn-sm btn-secondary" onclick="handleAdminDismissReport('${escapeHtml(r.id)}')" title="Classer sans suite">
                Classer sans suite
              </button>
            ` : `
              <span style="font-size:0.8rem;color:#10b981;font-weight:700;">Dossier cloture</span>
            `}
            <button class="btn btn-sm btn-danger-outline" onclick="handleAdminDeleteReport('${escapeHtml(r.id)}')" style="border:1px solid #ef4444;color:#ef4444;background:transparent;" title="Supprimer définitivement ce signalement">
              Supprimer le signalement
            </button>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;background:var(--bg-subtle);border:1px solid var(--border-color);border-radius:8px;padding:12px 14px;">
          <div>
            <div style="font-size:0.72rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;">Signaleur</div>
            <div style="font-size:0.88rem;font-weight:700;color:var(--text-main);margin-top:2px;">${escapeHtml(r.fullName)}</div>
            <div style="font-size:0.8rem;margin-top:2px;">
              <a href="mailto:${encodeURIComponent(r.email || '')}?subject=Concernant%20votre%20signalement%20sur%20R%C3%AAve%20de%20Q" style="color:var(--primary);text-decoration:none;">
                ${escapeHtml(r.email)}
              </a>
            </div>
            <div style="font-size:0.75rem;color:var(--text-muted);margin-top:4px;">Signature : <em>${escapeHtml(r.signature)}</em></div>
          </div>

          <div>
            <div style="font-size:0.72rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;">Video signalee</div>
            <div style="font-size:0.88rem;font-weight:700;color:var(--text-main);margin-top:2px;">
              ${escapeHtml(r.videoTitle || 'Lien fourni ci-dessous')}
            </div>
            <div style="font-size:0.8rem;margin-top:4px;word-break:break-all;">
              <a href="${sanitizeSafeHref(r.videoUrl)}" target="_blank" rel="noopener noreferrer" style="color:#38bdf8;text-decoration:none;display:inline-flex;align-items:center;gap:4px;">
                Ouvrir la video
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              </a>
            </div>
          </div>
        </div>

        <div>
          <div style="font-size:0.72rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;margin-bottom:4px;">Description des faits</div>
          <div style="font-size:0.85rem;color:var(--text-main);line-height:1.5;background:var(--bg-main);border:1px solid var(--border-color);border-radius:6px;padding:10px 12px;white-space:pre-wrap;">${escapeHtml(r.details || 'Aucune description additionnelle fournie.')}</div>
        </div>

        ${r.actionTaken ? `
          <div style="font-size:0.78rem;color:#10b981;background:rgba(16,185,129,0.1);padding:6px 12px;border-radius:6px;border:1px solid rgba(16,185,129,0.25);">
            Action effectuee : ${escapeHtml(r.actionTaken)} (le ${new Date(r.resolvedAt).toLocaleDateString('fr-FR')})
          </div>
        ` : ''}
      </div>
    `;
  }).join('');
}

async function handleAdminDeleteReportVideo(reportId) {
  if (!confirm('Confirmez-vous la suppression de la video signalee ? Cette action est irreversible.')) return;
  try {
    const res = await fetch(`/api/admin/reports/${reportId}/delete-video`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Erreur'); return; }
    showToast(data.message || 'Video supprimee et signalement resolu.');
    loadAdminReports();
    loadAdminStats();
  } catch (e) {
    showToast('Erreur de communication.');
  }
}

async function handleAdminResolveReport(reportId) {
  try {
    const res = await fetch(`/api/admin/reports/${reportId}/resolve`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Erreur'); return; }
    showToast('Signalement marque comme traite.');
    loadAdminReports();
    loadAdminStats();
  } catch (e) {
    showToast('Erreur de communication.');
  }
}

async function handleAdminDismissReport(reportId) {
  try {
    const res = await fetch(`/api/admin/reports/${reportId}/dismiss`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Erreur'); return; }
    showToast('Signalement classe sans suite.');
    loadAdminReports();
    loadAdminStats();
  } catch (e) {
    showToast('Erreur de communication.');
  }
}

async function handleAdminDeleteReport(reportId) {
  if (!confirm('Supprimer définitivement ce signalement ? Cette action est irréversible.')) return;
  const previous = [...allAdminReports];
  allAdminReports = allAdminReports.filter(r => r.id !== reportId);
  renderAdminReports();

  try {
    const res = await fetch(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      allAdminReports = previous;
      renderAdminReports();
      showToast(data.error || 'Erreur lors de la suppression.');
      return;
    }
    showToast('Signalement supprimé définitivement.');
    if (Array.isArray(data.reports)) {
      allAdminReports = data.reports;
      renderAdminReports();
    }
    const badge = document.getElementById('adminReportsCountText');
    if (badge) badge.textContent = allAdminReports.filter(r => r.status !== 'resolved' && r.status !== 'dismissed').length;
    const statEl = document.getElementById('statPendingReports');
    if (statEl) statEl.textContent = allAdminReports.filter(r => r.status !== 'resolved' && r.status !== 'dismissed').length;
  } catch (e) {
    allAdminReports = previous;
    renderAdminReports();
    showToast('Erreur de communication.');
  }
}
window.handleAdminDeleteReport = handleAdminDeleteReport;

async function handleAdminDeleteAllReports() {
  if (!allAdminReports || allAdminReports.length === 0) {
    showToast('Aucun signalement à supprimer.');
    return;
  }
  if (!confirm('Supprimer TOUS les signalements ? Cette action est irréversible.')) return;
  const previous = [...allAdminReports];
  allAdminReports = [];
  renderAdminReports();

  try {
    const res = await fetch('/api/admin/reports', {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      allAdminReports = previous;
      renderAdminReports();
      showToast(data.error || 'Erreur lors de la suppression.');
      return;
    }
    showToast('Tous les signalements ont été supprimés.');
    const badge = document.getElementById('adminReportsCountText');
    if (badge) badge.textContent = 0;
    const statEl = document.getElementById('statPendingReports');
    if (statEl) statEl.textContent = 0;
  } catch (e) {
    allAdminReports = previous;
    renderAdminReports();
    showToast('Erreur de communication.');
  }
}
window.handleAdminDeleteAllReports = handleAdminDeleteAllReports;

// ---------------- ADMIN MESSAGES MANAGEMENT ----------------
function renderAdminMessages(messages) {
  const container = document.getElementById('adminMessagesList');
  if (!container) return;
  const list = Array.isArray(messages) ? messages : [];
  window.adminMessagesList = list;

  const badgeEl = document.getElementById('adminMessagesCountText');
  const statEl = document.getElementById('statTotalMessages');
  if (badgeEl) badgeEl.textContent = list.length;
  if (statEl) statEl.textContent = list.length;

  if (list.length === 0) {
    container.innerHTML = `
      <div style="background:var(--bg-card);border:1px dashed var(--border-color);border-radius:12px;padding:60px 20px;text-align:center;">
        <p style="color:var(--text-muted);font-size:1rem;margin:0;">Aucun message reçu via le formulaire de contact.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = list.map(m => `
    <div style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:12px;padding:16px 18px;display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:0.95rem;font-weight:700;color:var(--text-main);">${escapeHtml(m.subject || 'Sans objet')}</span>
            ${m.replied ? '<span style="background:rgba(16,185,129,0.15);color:#10b981;font-size:0.72rem;padding:2px 8px;border-radius:12px;font-weight:700;">Répondu</span>' : ''}
          </div>
          <div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;">
            De : <strong>${escapeHtml(m.name)}</strong> (<a href="mailto:${encodeURIComponent(m.email || '')}" style="color:var(--primary);">${escapeHtml(m.email)}</a>) • ${new Date(m.createdAt).toLocaleDateString('fr-FR', {day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <button class="btn btn-sm btn-primary" onclick="openAdminReplyMessageModal('${escapeHtml(m.id)}')">
            ${m.replied ? 'Répondre à nouveau' : 'Répondre'}
          </button>
          <button class="btn btn-sm btn-danger-outline" onclick="handleAdminDeleteMessage('${escapeHtml(m.id)}')" style="border:1px solid #ef4444;color:#ef4444;background:transparent;">
            Supprimer
          </button>
        </div>
      </div>
      <div style="background:var(--bg-subtle);border:1px solid var(--border-color);border-radius:8px;padding:12px 14px;font-size:0.86rem;color:var(--text-main);line-height:1.5;white-space:pre-wrap;">${escapeHtml(m.message)}</div>
      ${m.replied && m.lastReplyText ? `
        <div style="background:rgba(249,115,22,0.06);border:1px solid rgba(249,115,22,0.25);border-radius:8px;padding:10px 14px;font-size:0.84rem;color:var(--text-main);">
          <div style="font-size:0.75rem;color:var(--primary);font-weight:700;margin-bottom:4px;">
            Dernière réponse envoyée (${m.repliedAt ? new Date(m.repliedAt).toLocaleDateString('fr-FR', {day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}) : ''}) :
          </div>
          <div style="white-space:pre-wrap;line-height:1.4;">${escapeHtml(m.lastReplyText)}</div>
        </div>
      ` : ''}
    </div>
  `).join('');
}

async function loadAdminMessages() {
  if (!AUTH.isAdmin()) return;
  const container = document.getElementById('adminMessagesList');
  if (!container) return;
  container.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-muted);">Chargement des messages...</div>';

  try {
    const res = await fetch(`/api/admin/messages?_t=${Date.now()}`, {
      headers: { 'Authorization': `Bearer ${AUTH.token}` },
      cache: 'no-store'
    });
    if (!res.ok) throw new Error('Erreur');
    const data = await res.json();
    renderAdminMessages(data.messages || []);
  } catch (e) {
    container.innerHTML = '<div style="text-align:center;padding:30px;color:#ef4444;">Erreur lors du chargement des messages.</div>';
  }
}

function openAdminReplyMessageModal(msgId) {
  const messages = window.adminMessagesList || [];
  const msg = messages.find(m => m.id === msgId);
  if (!msg) {
    showToast('Message introuvable.');
    return;
  }

  const modal = document.getElementById('adminReplyMessageModal');
  const targetIdInput = document.getElementById('replyTargetMsgId');
  const recipientEl = document.getElementById('replyTargetRecipientText');
  const subjectEl = document.getElementById('replyTargetSubjectText');
  const originalEl = document.getElementById('replyTargetOriginalText');
  const subjectInput = document.getElementById('replySubjectInput');
  const textInput = document.getElementById('replyTextInput');

  if (targetIdInput) targetIdInput.value = msg.id;
  if (recipientEl) recipientEl.textContent = `${msg.name} <${msg.email}>`;
  if (subjectEl) subjectEl.textContent = msg.subject || 'Sans objet';
  if (originalEl) originalEl.textContent = msg.message || '';
  if (subjectInput) subjectInput.value = `Re: ${msg.subject || 'Votre message sur Rêve de Q'}`;
  if (textInput) textInput.value = `Bonjour ${msg.name || ''},\n\n`;

  if (modal) {
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    setTimeout(() => { if (textInput) textInput.focus(); }, 100);
  }
}

function closeAdminReplyModal(e) {
  if (e && e.target && e.target !== e.currentTarget && !e.target.classList.contains('modal-close-btn')) {
    return;
  }
  const modal = document.getElementById('adminReplyMessageModal');
  if (modal) {
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }
}

async function handleSendAdminReply(e) {
  if (e) e.preventDefault();
  const msgId = document.getElementById('replyTargetMsgId')?.value;
  const replySubject = document.getElementById('replySubjectInput')?.value?.trim();
  const replyText = document.getElementById('replyTextInput')?.value?.trim();
  const btn = document.getElementById('btnSubmitAdminReply');

  if (!msgId || !replyText) {
    showToast('Veuillez saisir votre réponse.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Envoi en cours...';
  }

  try {
    const res = await fetch(`/api/admin/messages/${encodeURIComponent(msgId)}/reply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: JSON.stringify({ replySubject, replyText })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || "Erreur lors de l'envoi de la réponse.");
      return;
    }

    showToast(data.message || 'Réponse envoyée avec succès.');
    closeAdminReplyModal();
    loadAdminMessages();
  } catch (err) {
    showToast('Erreur de communication.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Envoyer la réponse par e-mail';
    }
  }
}

async function handleAdminDeleteMessage(msgId) {
  if (!confirm('Supprimer définitivement ce message ?')) return;
  const previousList = [...(window.adminMessagesList || [])];

  // Optimistic UI update: message disappears instantly
  window.adminMessagesList = previousList.filter(m => m.id !== msgId);
  renderAdminMessages(window.adminMessagesList);

  try {
    const res = await fetch(`/api/admin/messages/${encodeURIComponent(msgId)}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      window.adminMessagesList = previousList;
      renderAdminMessages(window.adminMessagesList);
      showToast(data.error || 'Erreur lors de la suppression.');
      return;
    }
    showToast('Message supprimé.');
    if (Array.isArray(data.messages)) {
      window.adminMessagesList = data.messages;
      renderAdminMessages(window.adminMessagesList);
    }
    const badgeEl = document.getElementById('adminMessagesCountText');
    if (badgeEl) badgeEl.textContent = window.adminMessagesList.length;
    const statEl = document.getElementById('statTotalMessages');
    if (statEl) statEl.textContent = window.adminMessagesList.length;
    if (typeof loadAdminStats === 'function') loadAdminStats();
  } catch (e) {
    window.adminMessagesList = previousList;
    renderAdminMessages(window.adminMessagesList);
    showToast('Erreur lors de la suppression.');
  }
}
window.handleAdminDeleteMessage = handleAdminDeleteMessage;

async function handleAdminDeleteAllMessages() {
  if (!window.adminMessagesList || window.adminMessagesList.length === 0) {
    showToast('Aucun message à supprimer.');
    return;
  }
  if (!confirm('Supprimer TOUS les messages de contact ? Cette action est irréversible.')) return;
  const previousList = [...(window.adminMessagesList || [])];
  window.adminMessagesList = [];
  renderAdminMessages([]);

  try {
    const res = await fetch('/api/admin/messages', {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      window.adminMessagesList = previousList;
      renderAdminMessages(window.adminMessagesList);
      showToast(data.error || 'Erreur lors de la suppression.');
      return;
    }
    showToast('Tous les messages ont été supprimés.');
    const badgeEl = document.getElementById('adminMessagesCountText');
    if (badgeEl) badgeEl.textContent = 0;
    const statEl = document.getElementById('statTotalMessages');
    if (statEl) statEl.textContent = 0;
    if (typeof loadAdminStats === 'function') loadAdminStats();
  } catch (e) {
    window.adminMessagesList = previousList;
    renderAdminMessages(window.adminMessagesList);
    showToast('Erreur lors de la suppression.');
  }
}
window.handleAdminDeleteAllMessages = handleAdminDeleteAllMessages;

// ---------------- ADMIN REVIEWS MANAGEMENT ----------------
async function loadAdminReviews() {
  if (!AUTH.isAdmin()) return;
  const container = document.getElementById('adminReviewsList');
  if (!container) return;
  container.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-muted);">Chargement des avis et commentaires...</div>';

  try {
    const res = await fetch('/api/admin/reviews', {
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    if (!res.ok) throw new Error('Erreur');
    const data = await res.json();
    const reviews = data.reviews || [];

    const badgeEl = document.getElementById('adminReviewsCountText');
    if (badgeEl) badgeEl.textContent = reviews.length;

    if (reviews.length === 0) {
      container.innerHTML = `
        <div style="background:var(--bg-card);border:1px dashed var(--border-color);border-radius:12px;padding:60px 20px;text-align:center;">
          <p style="color:var(--text-muted);font-size:1rem;margin:0;">Aucun commentaire ou avis poste sur les videos.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = reviews.map(c => `
      <div style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:10px;padding:14px 16px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
        <img src="${escapeHtml(c.videoThumbnail || 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300')}" style="width:70px;height:45px;object-fit:cover;border-radius:6px;flex-shrink:0;">
        <div style="flex:1;min-width:200px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:0.86rem;color:var(--text-main);">${escapeHtml(c.authorName || c.userName || 'Utilisateur')}</strong>
            <span style="font-size:0.75rem;color:var(--text-muted);">sur "${escapeHtml(c.videoTitle || 'Video')}"</span>
            <span style="font-size:0.72rem;color:var(--text-muted);">${new Date(c.createdAt).toLocaleDateString('fr-FR')}</span>
          </div>
          <p style="font-size:0.84rem;color:var(--text-main);margin:4px 0 0;line-height:1.4;">${escapeHtml(c.text || c.comment || '')}</p>
        </div>
        <button class="btn btn-sm btn-danger-outline" data-vid="${escapeHtml(c.videoId)}" data-cid="${escapeHtml(c.id)}" onclick="handleAdminDeleteReview(this.dataset.vid, this.dataset.cid)" style="border:1px solid #ef4444;color:#ef4444;background:transparent;">
          Supprimer
        </button>
      </div>
    `).join('');
  } catch (e) {
    container.innerHTML = '<div style="text-align:center;padding:30px;color:#ef4444;">Erreur lors du chargement des avis.</div>';
  }
}

async function handleAdminDeleteReview(videoId, commentId) {
  if (!confirm('Supprimer ce commentaire ?')) return;
  try {
    const res = await fetch(`/api/admin/reviews/${videoId}/${commentId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    if (!res.ok) throw new Error('Erreur');
    showToast('Commentaire supprime.');
    loadAdminReviews();
    loadAdminStats();
  } catch (e) {
    showToast('Erreur lors de la suppression.');
  }
}

// ---------------- ADMIN ONLINE VIDEOS MANAGEMENT ----------------
let allAdminOnlineVideos = [];

async function loadAdminOnlineVideos() {
  if (!AUTH.isAdmin()) return;
  const container = document.getElementById('adminOnlineVideosList');
  if (!container) return;
  container.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-muted);">Chargement des videos en ligne...</div>';

  try {
    const res = await fetch(`/api/admin/videos?status=approved&_t=${Date.now()}`, {
      headers: { 'Authorization': `Bearer ${AUTH.token}` },
      cache: 'no-store'
    });
    if (!res.ok) throw new Error('Erreur');
    const data = await res.json();
    allAdminOnlineVideos = data.videos || [];

    const badgeEl = document.getElementById('adminOnlineCountText');
    const statEl = document.getElementById('statApprovedVideos');
    if (badgeEl) badgeEl.textContent = allAdminOnlineVideos.length;
    if (statEl) statEl.textContent = allAdminOnlineVideos.length;

    renderAdminOnlineVideos(allAdminOnlineVideos);
  } catch (e) {
    container.innerHTML = '<div style="text-align:center;padding:30px;color:#ef4444;">Erreur lors du chargement des videos en ligne.</div>';
  }
}

function filterAdminOnlineVideos() {
  const query = (document.getElementById('adminOnlineSearchInput')?.value || '').toLowerCase().trim();
  if (!query) {
    renderAdminOnlineVideos(allAdminOnlineVideos);
    return;
  }
  const filtered = allAdminOnlineVideos.filter(v =>
    (v.title && v.title.toLowerCase().includes(query)) ||
    (v.authorName && v.authorName.toLowerCase().includes(query)) ||
    (v.region && v.region.toLowerCase().includes(query))
  );
  renderAdminOnlineVideos(filtered);
}

function renderAdminOnlineVideos(videos) {
  const container = document.getElementById('adminOnlineVideosList');
  if (!container) return;

  if (videos.length === 0) {
    container.innerHTML = `
      <div style="background:var(--bg-card);border:1px dashed var(--border-color);border-radius:12px;padding:60px 20px;text-align:center;">
        <p style="color:var(--text-muted);font-size:1rem;margin:0;">Aucune video en ligne trouvee.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = videos.map(v => {
    let thumb = v.thumbnail;
    if ((!thumb || thumb.startsWith('/uploads/')) && v.bunnyVideoId) {
      thumb = `https://vz-26486efc-bfb.b-cdn.net/${v.bunnyVideoId}/thumbnail.jpg`;
    }
    if (!thumb) thumb = 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300';

    return `
    <div style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:12px;padding:14px 16px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
      <img src="${escapeHtml(thumb)}" onerror="this.onerror=null;this.src='https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300'" style="width:110px;height:70px;object-fit:cover;border-radius:8px;cursor:pointer;" onclick="openVideoPlayerModal('${escapeHtml(v.id)}')">
      <div style="flex:1;min-width:220px;">
        <h4 style="margin:0 0 4px;font-size:0.95rem;color:var(--text-main);display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          ${escapeHtml(v.title)}
          ${v.isDailyFeatured ? '<span style="background:rgba(245,158,11,0.2);color:#fbbf24;border:1px solid rgba(245,158,11,0.4);padding:2px 8px;border-radius:999px;font-size:0.7rem;font-weight:800;">★ Sélection du Jour</span>' : ''}
          ${v.isVipExclusive ? '<span style="background:rgba(236,72,153,0.2);color:#f43f5e;border:1px solid rgba(236,72,153,0.4);padding:2px 8px;border-radius:999px;font-size:0.7rem;font-weight:800;">VIP Exclusif</span>' : ''}
        </h4>
        <div style="font-size:0.78rem;color:var(--text-muted);display:flex;gap:8px;flex-wrap:wrap;">
          <span>Par <strong>${escapeHtml(v.authorName)}</strong></span>
          <span>• ${escapeHtml(v.region || 'France')}</span>
          <span>• ${(v.views||0).toLocaleString()} vues</span>
          <span>• ${v.ratingCount && v.ratingCount > 0 && typeof v.rating === 'number' ? `Note ${v.rating.toFixed(1)}/5` : 'Non notée'}</span>
          ${v.createdAt ? `<span>• Déposée le ${formatAdminDateTime(v.createdAt)}</span>` : ''}
          ${v.publishedAt && v.publishedAt !== v.createdAt ? `<span>• Publiée le ${formatAdminDateTime(v.publishedAt)}</span>` : ''}
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button class="btn btn-sm ${v.isDailyFeatured ? 'btn-warning' : 'btn-secondary'}" onclick="toggleDailyFeatured('${v.id}')" title="Mettre en avant sur la page d'accueil">${v.isDailyFeatured ? 'Retirer du Jour' : 'Sélection du Jour'}</button>
        <button class="btn btn-sm btn-secondary" onclick="openVideoPlayerModal('${v.id}')">Voir</button>
        <button class="btn btn-sm btn-secondary" onclick="openAdminEditTagsModal('${v.id}')" style="border-color:#3b82f6;color:#3b82f6;font-weight:700;">Modifier les tags</button>
        <button class="btn btn-sm btn-secondary" onclick="openAdminEditModal('${v.id}')">Modifier</button>
        <button class="btn btn-sm btn-danger" onclick="openAdminDeleteVideoModal('${v.id}')">Supprimer</button>
      </div>
    </div>
  `;
  }).join('');
}


function applyQuickReplySuggestion(type) {
  const textInput = document.getElementById('replyTextInput');
  if (!textInput) return;
  const currentVal = textInput.value;
  const firstLine = currentVal.split('\n')[0] || 'Bonjour,';
  const greeting = firstLine.startsWith('Bonjour') ? firstLine : 'Bonjour,';

  let body = '';
  switch (type) {
    case 'bienvenue':
      body = `Nous avons bien reçu votre demande et vous remercions de votre intérêt pour Rêve de Q. Notre équipe est ravie de vous compter parmi nos membres et reste à votre écoute pour vous accompagner.\n\nRestant à votre entière disposition,\nL'équipe Rêve de Q Support`;
      break;
    case 'vip':
      body = `Concernant votre demande sur l'abonnement Membre VIP (9,99€ / mois) : cet abonnement vous permet de débloquer l'intégralité du catalogue exclusif, de supprimer toutes les publicités et d'arborer le badge VIP certifié sur votre profil et vos vidéos. Vous pouvez activer votre Pass VIP à tout moment depuis la rubrique VIP du site.\n\nRestant à votre entière disposition,\nL'équipe Rêve de Q Support`;
      break;
    case 'video':
      body = `Concernant la vérification de vos vidéos : chaque vidéo déposée sur la plateforme est examinée par notre équipe de modération sous 24h ouvrées afin de garantir la qualité et la conformité des contenus. Dès validation, vous recevez une confirmation par e-mail et votre vidéo est immédiatement publiée en ligne.\n\nRestant à votre entière disposition,\nL'équipe Rêve de Q Support`;
      break;
    case 'resolu':
      body = `Nous vous confirmons que la situation signalée dans votre message a été vérifiée et résolue avec succès par notre équipe technique. Tout est désormais parfaitement opérationnel sur votre compte et sur le site.\n\nN'hésitez pas à revenir vers nous si besoin,\nL'équipe Rêve de Q Support`;
      break;
  }

  textInput.value = `${greeting}\n\n${body}`;
  textInput.focus();
}

window.currentSelectedEmailTpl = 'welcome';

const EMAIL_TPL_PRESETS = {
  welcome: {
    name: 'Mail de Bienvenue',
    subject: 'Bienvenue sur Rêve de Q - Votre compte a été créé avec succès',
    badge: 'Inscription',
    customLabel: 'Message complémentaire de bienvenue',
    customPlaceholder: 'Profitez de tous nos services pour partager vos vidéos en haute définition...'
  },
  vip_activated: {
    name: 'Abonnement VIP activé (9,99€)',
    subject: 'Confirmation d\'adhésion - Votre Pass VIP Rêve de Q est actif',
    badge: 'VIP (9,99€)',
    customLabel: 'Avantages et remerciements',
    customPlaceholder: 'Votre Pass VIP est désormais pleinement actif avec accès illimité et 0 publicité.'
  },
  account_deleted: {
    name: 'Suppression définitive de compte (RGPD)',
    subject: 'Confirmation de suppression définitive de votre compte - Rêve de Q',
    badge: 'RGPD Légal',
    customLabel: 'Motif ou information de sécurité',
    customPlaceholder: 'Votre compte ainsi que l\'ensemble de vos données ont été définitivement supprimés.'
  },
  reset_pwd: {
    name: 'Mot de passe oublié (Code 6 chiffres)',
    subject: 'Réinitialisation de votre mot de passe Rêve de Q',
    badge: 'Sécurité Auth',
    customLabel: 'Instructions de sécurité',
    customPlaceholder: 'Saisissez ce code à 6 chiffres temporaire sur le site pour définir votre nouveau mot de passe.'
  },
  video_approved: {
    name: 'Vidéo validée & publiée',
    subject: 'Votre vidéo a été validée et publiée sur Rêve de Q',
    badge: 'Modération',
    customLabel: 'Titre de la vidéo validée',
    customPlaceholder: 'Ex: Vortex Électronique (Exemple)'
  },
  video_rejected: {
    name: 'Vidéo refusée (motif de modération)',
    subject: 'Notification de modération - Votre vidéo sur Rêve de Q',
    badge: 'Modération',
    customLabel: 'Motif précis du refus',
    customPlaceholder: 'Ex: Qualité audio/vidéo insuffisante ou doublon détecté dans la catégorie.'
  },
  contact_reply: {
    name: 'Réponse officielle du Support',
    subject: 'Réponse de Rêve de Q Support',
    badge: 'Support Contact',
    customLabel: 'Contenu de la réponse officielle',
    customPlaceholder: 'Bonjour, nous faisons suite à votre message transmis à notre équipe support...'
  },
  custom_announcement: {
    name: 'Annonce officielle / Message personnalisé',
    subject: 'Communication officielle - Rêve de Q',
    badge: 'Communication',
    customLabel: 'Contenu du message officiel',
    customPlaceholder: 'Chers membres, nous avons le plaisir de vous annoncer les nouvelles fonctionnalités disponibles sur la plateforme...'
  }
};

function selectEmailSuggestion(tplKey) {
  window.currentSelectedEmailTpl = tplKey;

  document.querySelectorAll('.email-suggestion-card').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-tpl-key') === tplKey);
  });

  const preset = EMAIL_TPL_PRESETS[tplKey] || EMAIL_TPL_PRESETS.welcome;

  const subjectInput = document.getElementById('emailHubSubjectInput');
  const labelCustom = document.getElementById('labelEmailHubCustomText');
  const textCustom = document.getElementById('emailHubCustomTextInput');
  const badgeName = document.getElementById('previewEmailBadgeName');

  if (subjectInput) subjectInput.value = preset.subject;
  if (labelCustom) labelCustom.textContent = preset.customLabel;
  if (textCustom) {
    textCustom.placeholder = preset.customPlaceholder;
    if (tplKey === 'video_rejected') {
      textCustom.value = 'Qualité audio/vidéo insuffisante ou doublon détecté dans la catégorie.';
    } else if (tplKey === 'video_approved') {
      textCustom.value = 'Vortex Électronique (Exemple)';
    } else if (tplKey === 'custom_announcement') {
      textCustom.value = 'Nous avons le plaisir de vous informer des dernières nouveautés disponibles sur la plateforme Rêve de Q.';
    } else {
      textCustom.value = '';
    }
  }
  if (badgeName) badgeName.textContent = preset.name;

  previewCurrentEmailTemplate();
}

let emailPreviewDebounce = null;
async function previewCurrentEmailTemplate() {
  clearTimeout(emailPreviewDebounce);
  emailPreviewDebounce = setTimeout(async () => {
    if (!AUTH.isAdmin()) return;
    const tplKey = window.currentSelectedEmailTpl || 'welcome';
    const toEmail = (document.getElementById('emailHubTargetInput')?.value || 'ia.project.pro2k26@gmail.com').trim();
    const username = (document.getElementById('emailHubNameInput')?.value || 'Alexandre').trim();
    const subject = (document.getElementById('emailHubSubjectInput')?.value || '').trim();
    const customText = (document.getElementById('emailHubCustomTextInput')?.value || '').trim();

    const subjectPreviewEl = document.getElementById('previewEmailSubjectText');
    const previewBox = document.getElementById('adminEmailPreviewBox');

    try {
      const res = await fetch('/api/admin/email-preview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${AUTH.token}`
        },
        body: JSON.stringify({
          templateKey: tplKey,
          toEmail,
          username,
          customSubject: subject || undefined,
          customMessage: customText,
          videoTitle: tplKey === 'video_approved' ? (customText || undefined) : undefined,
          reason: tplKey === 'video_rejected' ? (customText || undefined) : undefined
        })
      });

      const data = await res.json();
      if (res.ok && data.template) {
        if (subjectPreviewEl) subjectPreviewEl.textContent = data.template.subject;
        if (previewBox) previewBox.innerHTML = data.template.html;
        const nameInput = document.getElementById('emailHubNameInput');
        if (nameInput && (!nameInput.value || !nameInput.value.trim() || nameInput.value === 'Alexandre')) {
          if (data.resolvedUsername) nameInput.value = data.resolvedUsername;
        }
      }
    } catch (e) {
      if (previewBox) previewBox.innerHTML = '<p style="color:#ef4444;text-align:center;padding:20px;">Erreur lors du chargement de l\'aperçu.</p>';
    }
  }, 250);
}

function handleTargetEmailChange() {
  const emailInput = document.getElementById('emailHubTargetInput');
  const nameInput = document.getElementById('emailHubNameInput');
  if (!emailInput || !nameInput) return;
  const val = emailInput.value.trim().toLowerCase();

  if (AUTH.user && AUTH.user.email && AUTH.user.email.toLowerCase() === val) {
    nameInput.value = AUTH.user.username || '';
  } else if (window.adminUsersList && Array.isArray(window.adminUsersList)) {
    const found = window.adminUsersList.find(u => u.email && u.email.toLowerCase() === val);
    if (found && found.username) {
      nameInput.value = found.username;
    }
  }
  previewCurrentEmailTemplate();
}

function useAdminEmailForTarget() {
  const target = document.getElementById('emailHubTargetInput');
  const nameInput = document.getElementById('emailHubNameInput');
  const adminEmail = (AUTH.user && AUTH.user.email) ? AUTH.user.email : 'ia.project.pro2k26@gmail.com';
  const adminUsername = (AUTH.user && AUTH.user.username) ? AUTH.user.username : 'Administrateur';

  if (target) target.value = adminEmail;
  if (nameInput) nameInput.value = adminUsername;

  previewCurrentEmailTemplate();
  showToast('Adresse et pseudo administrateur appliqués.');
}

async function sendCurrentEmailTemplate() {
  if (!AUTH.isAdmin()) {
    showToast('Action réservée aux administrateurs.');
    return;
  }

  const tplKey = window.currentSelectedEmailTpl || 'welcome';
  const toEmail = (document.getElementById('emailHubTargetInput')?.value || '').trim();
  const username = (document.getElementById('emailHubNameInput')?.value || 'Membre').trim();
  const subject = (document.getElementById('emailHubSubjectInput')?.value || '').trim();
  const customText = (document.getElementById('emailHubCustomTextInput')?.value || '').trim();

  if (!toEmail || !toEmail.includes('@')) {
    showToast('Veuillez renseigner une adresse e-mail valide.');
    return;
  }

  const btnTop = document.getElementById('btnSendSingleEmailAction');
  const btnBtm = document.getElementById('btnSendSingleEmailActionBottom');

  const setButtonsLoading = (isLoading) => {
    [btnTop, btnBtm].forEach(b => {
      if (b) {
        b.disabled = isLoading;
        b.textContent = isLoading ? 'Expédition en cours...' : 'Envoyer cet e-mail';
      }
    });
  };

  setButtonsLoading(true);

  try {
    const res = await fetch('/api/admin/send-single-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: JSON.stringify({
        templateKey: tplKey,
        toEmail,
        username,
        customSubject: subject || undefined,
        customMessage: customText,
        videoTitle: tplKey === 'video_approved' ? (customText || undefined) : undefined,
        reason: tplKey === 'video_rejected' ? (customText || undefined) : undefined
      })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de l\'envoi de l\'e-mail.');
      return;
    }

    showToast(data.message || `E-mail envoyé avec succès à ${toEmail} !`);
  } catch (err) {
    showToast('Erreur de communication avec le serveur.');
  } finally {
    setButtonsLoading(false);
  }
}

function initAdminEmailTester() {
  const input = document.getElementById('adminTestEmailTargetInput');
  const hubTarget = document.getElementById('emailHubTargetInput');
  const hubName = document.getElementById('emailHubNameInput');
  const adminEmail = (AUTH.user && AUTH.user.email) ? AUTH.user.email : 'ia.project.pro2k26@gmail.com';
  const adminUsername = (AUTH.user && AUTH.user.username) ? AUTH.user.username : 'Administrateur';

  if (input && (!input.value || !input.value.trim())) {
    input.value = adminEmail;
  }
  if (hubTarget && (!hubTarget.value || !hubTarget.value.trim())) {
    hubTarget.value = adminEmail;
  }
  if (hubName && (!hubName.value || !hubName.value.trim() || hubName.value === 'Alexandre')) {
    hubName.value = adminUsername;
  }

  selectEmailSuggestion(window.currentSelectedEmailTpl || 'welcome');
}

function checkAllTestEmails() {
  document.querySelectorAll('input[name="testEmailTpl"]').forEach(cb => {
    cb.checked = true;
  });
}

function uncheckAllTestEmails() {
  document.querySelectorAll('input[name="testEmailTpl"]').forEach(cb => {
    cb.checked = false;
  });
}

async function sendSelectedTestEmails() {
  if (!AUTH.isAdmin()) {
    showToast('Action réservée aux administrateurs.');
    return;
  }

  const selectedCbs = Array.from(document.querySelectorAll('input[name="testEmailTpl"]:checked'));
  const templateKeys = selectedCbs.map(cb => cb.value);
  const targetEmail = (document.getElementById('adminTestEmailTargetInput')?.value || '').trim();
  const btn = document.getElementById('btnSendSelectedTestEmails');

  if (templateKeys.length === 0) {
    showToast("Veuillez cocher au moins un modèle d'e-mail.");
    return;
  }

  if (!targetEmail || !targetEmail.includes('@')) {
    showToast('Veuillez renseigner une adresse e-mail valide.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = `Envoi de ${templateKeys.length} e-mail(s)...`;
  }

  try {
    const res = await fetch('/api/admin/test-emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: JSON.stringify({
        toEmail: targetEmail,
        templateKeys: templateKeys
      })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || "Erreur lors de l'envoi des e-mails.");
      return;
    }

    showToast(data.message || `${templateKeys.length} e-mail(s) de test envoyé(s) avec succès !`);
  } catch (err) {
    showToast("Erreur de connexion lors de l'envoi.");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Envoyer les e-mails sélectionnés';
    }
  }
}

function filterAdminVideosFromKpi(status) {
  switchAdminSection('videos');
  const sel = document.getElementById('adminVideoStatusFilter');
  if (sel) {
    sel.value = status;
  }
  loadAdminVideos();
}

async function loadAdminStats() {
  if (!AUTH.isAdmin()) return;
  try {
    const res = await fetch(`/api/admin/stats?_t=${Date.now()}`, {
      headers: { 'Authorization': `Bearer ${AUTH.token}` },
      cache: 'no-store'
    });
    if (!res.ok) return;
    const stats = await res.json();

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setVal('statPendingVideos', stats.pendingVideos || 0);
    setVal('statApprovedVideos', stats.approvedVideos || 0);
    setVal('statPendingReports', stats.pendingReports || 0);
    setVal('statTotalMessages', stats.totalMessages || 0);
    setVal('statTotalUsers', stats.totalUsers || 0);
    setVal('statTotalVips', stats.totalVips || 0);
    setVal('statTotalCategories', stats.totalCategories || 0);
    setVal('statTotalViews', (stats.totalViews || 0).toLocaleString());

    setVal('sidebarPendingBadge', stats.pendingVideos || 0);
    setVal('adminPendingCountText', stats.pendingVideos || 0);
    setVal('adminOnlineCountText', stats.approvedVideos || 0);
    setVal('adminReportsCountText', stats.pendingReports || 0);
    setVal('adminMessagesCountText', stats.totalMessages || 0);
    setVal('adminReviewsCountText', stats.totalComments || 0);
    setVal('adminUsersCountText', stats.totalUsers || 0);
    setVal('reportCountPending', stats.pendingReports || 0);

    const approvedCatsCount = stats.approvedCategories !== undefined 
      ? stats.approvedCategories 
      : Math.max(0, (stats.totalCategories || 0) - (stats.pendingCategories || 0));
    const pendingCatsCount = stats.pendingCategories || 0;

    setVal('statAdminCategories', approvedCatsCount);
    setVal('adminTotalCatsCount', approvedCatsCount);
    setVal('statTotalCategories', stats.totalCategories || 0);
    setVal('adminPendingCatsCount', pendingCatsCount);
    setVal('adminPendingCatsBadge', pendingCatsCount);
    setVal('adminApprovedCatsBadge', approvedCatsCount);

    const pendingBadgeTop = document.getElementById('adminPendingCatsBadgeTop');
    if (pendingBadgeTop) {
      if (pendingCatsCount > 0) {
        pendingBadgeTop.textContent = `${pendingCatsCount} en attente`;
        pendingBadgeTop.classList.remove('hidden');
        pendingBadgeTop.style.display = 'inline-block';
      } else {
        pendingBadgeTop.classList.add('hidden');
        pendingBadgeTop.style.display = 'none';
      }
    }

    window.allAdminLogs = stats.logs || [];
    renderFilteredAdminLogs();
  } catch (err) {
    console.error('Error loading admin stats', err);
  }
}

// Auto-refresh admin statistics in real-time every 8 seconds when admin view is active
setInterval(() => {
  if (AUTH && typeof AUTH.isAdmin === 'function' && AUTH.isAdmin()) {
    const adminView = document.getElementById('adminView');
    if (adminView && !adminView.classList.contains('hidden')) {
      loadAdminStats();
    }
  }
}, 8000);

// ---------------- ADMIN LOGS / AUDIT TRAIL ----------------
let currentAdminLogFilter = 'all';

function setAdminLogFilter(filterType, pillBtn) {
  currentAdminLogFilter = filterType;
  const container = document.getElementById('adminLogsFilterPills');
  if (container) {
    container.querySelectorAll('.log-filter-pill').forEach(btn => btn.classList.remove('active'));
  }
  if (pillBtn) pillBtn.classList.add('active');
  renderFilteredAdminLogs();
}

function handleAdminLogsSearch() {
  renderFilteredAdminLogs();
}

function getLogBadgeClass(action) {
  const act = (action || '').toLowerCase();
  if (act.includes('inscription') || act.includes('bienvenue') || act.includes('vérification') || act.includes('compte créé')) {
    return 'log-badge-register';
  }
  if (act.includes('suppression') || act.includes('refus') || act.includes('supprim')) {
    return 'log-badge-delete';
  }
  if (act.includes('signalement') || act.includes('abus') || act.includes('modération')) {
    return 'log-badge-report';
  }
  if (act.includes('vidéo') || act.includes('video') || act.includes('validation') || act.includes('sélection') || act.includes('dépôt')) {
    return 'log-badge-video';
  }
  if (act.includes('message') || act.includes('contact') || act.includes('réponse')) {
    return 'log-badge-message';
  }
  if (act.includes('vip') || act.includes('abonnement') || act.includes('stripe')) {
    return 'log-badge-vip';
  }
  return 'log-badge-default';
}

function renderFilteredAdminLogs() {
  const logsContainer = document.getElementById('adminLogsContainer');
  if (!logsContainer) return;
  const logs = window.allAdminLogs || [];
  const searchTerm = (document.getElementById('adminLogsSearchInput')?.value || '').toLowerCase().trim();
  const filter = currentAdminLogFilter || 'all';

  const filtered = logs.filter(log => {
    const act = (log.action || '').toLowerCase();
    const det = (log.details || '').toLowerCase();

    // Category filter
    if (filter === 'inscription' && !act.includes('inscription') && !act.includes('bienvenue') && !act.includes('vérification')) return false;
    if (filter === 'suppression' && !act.includes('suppression') && !act.includes('refus') && !act.includes('supprim')) return false;
    if (filter === 'video' && !act.includes('vidéo') && !act.includes('video') && !act.includes('validation') && !act.includes('dépôt') && !act.includes('sélection')) return false;
    if (filter === 'signalement' && !act.includes('signalement') && !act.includes('abus') && !act.includes('modération')) return false;
    if (filter === 'message' && !act.includes('message') && !act.includes('contact') && !act.includes('réponse')) return false;
    if (filter === 'vip' && !act.includes('vip') && !act.includes('abonnement') && !act.includes('stripe')) return false;

    // Search term filter
    if (searchTerm) {
      return act.includes(searchTerm) || det.includes(searchTerm);
    }
    return true;
  });

  if (filtered.length === 0) {
    logsContainer.innerHTML = `
      <div style="background:var(--bg-card);border:1px dashed var(--border-color);border-radius:10px;padding:36px 20px;text-align:center;">
        <p style="color:var(--text-muted);font-size:0.9rem;margin:0;">Aucun événement correspondant aux critères.</p>
      </div>
    `;
    return;
  }

  logsContainer.innerHTML = filtered.map(log => {
    const badgeClass = getLogBadgeClass(log.action);
    const dateObj = new Date(log.date);
    const formattedDate = isNaN(dateObj.getTime())
      ? ''
      : dateObj.toLocaleDateString('fr-FR', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        });

    return `
      <div class="admin-log-item">
        <div class="log-item-header">
          <span class="log-action-badge ${badgeClass}">${escapeHtml(log.action)}</span>
          <span class="log-date">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:3px;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            ${formattedDate}
          </span>
        </div>
        <div class="log-item-details">${escapeHtml(log.details)}</div>
      </div>
    `;
  }).join('');
}

async function handleClearAdminLogs() {
  if (!confirm("Voulez-vous vraiment purger l'historique des actions administratives ?")) return;
  try {
    const res = await fetch('/api/admin/logs', {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erreur');
    showToast('Historique purgé avec succès.');
    await loadAdminStats();
  } catch (err) {
    showToast("Erreur lors de la purge de l'historique.");
  }
}

let adminSearchTimer = null;
function debounceAdminVideoSearch() {
  clearTimeout(adminSearchTimer);
  adminSearchTimer = setTimeout(() => {
    loadAdminVideos();
  }, 250);
}

async function loadAdminVideos() {
  if (!AUTH.isAdmin()) return;
  const listContainer = document.getElementById('adminVideosList');
  if (!listContainer) return;

  const status = document.getElementById('adminVideoStatusFilter')?.value || 'pending';
  const category = document.getElementById('adminVideoCategoryFilter')?.value || 'all';
  const search = document.getElementById('adminVideoSearchInput')?.value || '';

  try {
    let url = `/api/admin/videos?status=${status}&category=${category}&_t=${Date.now()}`;
    if (search.trim()) url += `&search=${encodeURIComponent(search.trim())}`;

    const res = await fetch(url, {
      headers: { 'Authorization': `Bearer ${AUTH.token}` },
      cache: 'no-store'
    });
    const data = await res.json();
    const list = data.videos || [];
    window.adminVideosList = list;

    if (list.length === 0) {
      listContainer.innerHTML = `
        <div style="text-align:center;padding:34px;background:var(--bg-card);border-radius:12px;border:1px dashed var(--border-color);">
          <p style="font-weight:700;color:var(--text-main);margin:0 0 6px;">Aucune vidéo en attente de modération.</p>
          <p style="color:var(--text-muted);font-size:0.85rem;margin:0 0 16px;">Toutes les vidéos ont été traitées ou publiées.</p>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
            <button class="btn btn-sm btn-secondary" onclick="switchAdminSection('online')">Voir les vidéos en ligne</button>
            <button class="btn btn-sm btn-primary" onclick="switchTab('accueil')">Voir le flux d'Accueil</button>
          </div>
        </div>
      `;
      return;
    }

    listContainer.innerHTML = list.map(v => {
      let thumb = v.thumbnail;
      if ((!thumb || thumb.startsWith('/uploads/')) && v.bunnyVideoId) {
        thumb = `https://vz-26486efc-bfb.b-cdn.net/${v.bunnyVideoId}/thumbnail.jpg`;
      }
      if (!thumb) thumb = 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300';
      const cats = (v.categories && Array.isArray(v.categories) && v.categories.length > 0) ? v.categories : (v.category ? [v.category] : []);
      const getCatBadgeName = (c) => {
        const found = (allCategoriesList || []).find(cat => cat.id === c || cat.name === c);
        return found ? found.name : c;
      };
      return `
        <div class="pending-card">
          <div class="pending-thumb-wrap" onclick="openAdminEditModal('${escapeHtml(v.id)}')" style="cursor:pointer;" title="Cliquer pour changer la miniature de cette vidéo">
            <img src="${escapeHtml(thumb)}" alt="${escapeHtml(v.title)}" onerror="this.onerror=null;this.src='https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300'">
            <div class="thumb-play-mini" title="Changer la miniature">
              
            </div>
          </div>

          <div class="pending-info">
            <div class="pending-title-row">
              <h4 style="cursor:pointer;" onclick="openVideoPlayerModal('${escapeHtml(v.id)}')">${escapeHtml(v.title)}</h4>
              <span class="badge-views-pill" title="Nombre total de vues">${(v.views || 0).toLocaleString()} vues</span>
              <span class="badge-status-pill ${v.status === 'approved' ? 'approved' : 'pending'}">${v.status === 'approved' ? 'Validé' : 'En attente'}</span>
              ${v.isVipExclusive ? '<span class="vip-author-badge" style="background:#f59e0b;color:#000;font-weight:800;">VIP EXCLUSIF</span>' : ''}
              ${v.isVipAuthor ? '<span class="vip-author-badge">Auteur VIP</span>' : ''}
            </div>
            <div class="pending-meta">
              <span><strong>${escapeHtml(v.authorEmail || v.authorName)}</strong></span> • 
              <span>${escapeHtml(v.region || 'France')}</span> • 
              <span style="color:var(--primary);font-weight:700;">${(v.views || 0).toLocaleString()} vues</span> • 
              <span>${v.ratingCount && v.ratingCount > 0 && typeof v.rating === 'number' ? `Note ${v.rating.toFixed(1)}/5` : 'Non notée'}</span> • 
              <span>${cats.map(c => `<span style="background:rgba(249,115,22,0.12);color:var(--primary);padding:2px 8px;border-radius:6px;font-size:0.75rem;font-weight:700;display:inline-block;margin:2px 4px 2px 0;">#${escapeHtml(getCatBadgeName(c))}</span>`).join('')}</span> • 
              <span>${v.status === 'approved' ? ('Publiée le ' + formatAdminDateTime(v.publishedAt || v.createdAt) + (v.publishedAt && v.createdAt && v.publishedAt !== v.createdAt ? ' • Déposée le ' + formatAdminDateTime(v.createdAt) : '')) : ('Déposée le ' + formatAdminDateTime(v.createdAt))}</span>
            </div>
            <p class="pending-desc">${escapeHtml(v.description || 'Aucune description rédigée.')}</p>
          </div>

          <div class="pending-actions">
            <button class="btn btn-sm btn-secondary" onclick="openVideoPlayerModal('${v.id}')" title="Visionner cette vidéo">Voir</button>
            ${v.status === 'pending' ? `
              <button class="btn btn-sm btn-success" onclick="approveVideo('${v.id}', event)">Valider</button>
            ` : ''}
            <button class="btn btn-sm ${v.isDailyFeatured ? 'btn-warning' : 'btn-secondary'}" onclick="toggleDailyFeatured('${v.id}')" title="Mettre en avant sur la page d'accueil">
              ${v.isDailyFeatured ? 'Retirer du Jour' : 'Sélection du Jour'}
            </button>
            <button class="btn btn-sm ${v.isVipExclusive ? 'btn-vip-pill' : 'btn-secondary'}" onclick="toggleAdminVipExclusive('${v.id}')" title="Bascule VIP Exclusif">
              ${v.isVipExclusive ? 'Exclusif VIP' : 'Passer en VIP'}
            </button>
            <button class="btn btn-sm btn-secondary" onclick="openAdminEditTagsModal('${v.id}')" style="border-color:#3b82f6;color:#3b82f6;font-weight:700;">
              Modifier les tags
            </button>
            <button class="btn btn-sm btn-secondary" onclick="openAdminEditModal('${v.id}')" style="border-color:var(--primary);color:var(--primary);font-weight:700;">
              Miniature & Éditer
            </button>
            <button class="btn btn-sm btn-danger" onclick="openAdminDeleteVideoModal('${v.id}')">Supprimer</button>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error(err);
  }
}

async function toggleAdminVipExclusive(id) {
  try {
    const res = await fetch(`/api/admin/videos/${id}/toggle-vip-exclusive`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    showToast(data.message || 'Statut VIP mis à jour.');
    await loadAdminVideos();
    await loadVideos();
  } catch (err) {
    console.error(err);
    showToast('Erreur lors de la modification du statut VIP.');
  }
}

async function toggleDailyFeatured(id) {
  try {
    const res = await fetch(`/api/admin/videos/${id}/toggle-daily`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    showToast(data.message || 'Sélection mise à jour.');
    await loadAdminVideos();
    if (typeof loadAdminOnlineVideos === 'function') await loadAdminOnlineVideos();
    await loadVideos();
  } catch (err) {
    showToast('Erreur de mise à jour.');
  }
}

async function triggerBunnyWatermarkReencode() {
  if (!AUTH || !AUTH.isAdmin()) {
    showToast('Action réservée à l\'administrateur.');
    return;
  }
  const btn = document.getElementById('btnReencodeAllWatermark');
  const origText = btn ? btn.textContent : 'Graver le filigrane Bunny (Toutes les vidéos)';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Lancement du ré-encodage Bunny...';
  }
  try {
    const res = await fetch('/api/admin/videos/reencode-all', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors du ré-encodage Bunny.');
      return;
    }
    showToast(data.message || 'Ré-encodage avec filigrane lancé sur toutes les vidéos Bunny Stream !');
  } catch (err) {
    showToast('Erreur de communication avec le serveur.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }
}
window.triggerBunnyWatermarkReencode = triggerBunnyWatermarkReencode;

async function approveVideo(id, evt) {
  const btn = evt?.target || (typeof event !== 'undefined' ? event?.target : null) || document.querySelector(`button[onclick*="approveVideo('${id}')"]`);
  let originalHtml = '';
  if (btn) {
    originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = 'Validation...';
  }

  try {
    const res = await fetch(`/api/admin/videos/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${AUTH.token}`,
        'Cache-Control': 'no-cache'
      }
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la validation.');
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
      }
      return;
    }

    showToast(data.message || 'Video validee et publiee sur le site !');

    // Optimistically update card & counter in UI
    const card = btn?.closest('.pending-card');
    if (card) {
      card.remove();
    }
    const countEl = document.getElementById('adminPendingCountText');
    if (countEl) {
      const cur = parseInt(countEl.textContent, 10) || 0;
      countEl.textContent = Math.max(0, cur - 1);
    }
    const listContainer = document.getElementById('adminPendingVideosList');
    if (listContainer && !listContainer.querySelector('.pending-card')) {
      listContainer.innerHTML = `
        <div style="text-align:center;padding:34px;background:var(--bg-card);border-radius:12px;border:1px dashed var(--border-color);">
          <p style="font-weight:700;color:var(--text-main);margin:0 0 6px;">Aucune vidéo en attente de modération.</p>
          <p style="color:var(--text-muted);font-size:0.85rem;margin:0 0 16px;">Toutes les vidéos ont été traitées ou publiées.</p>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
            <button class="btn btn-sm btn-secondary" onclick="switchAdminSection('online')">Voir les vidéos en ligne</button>
            <button class="btn btn-sm btn-primary" onclick="switchTab('accueil')">Voir le flux d'Accueil</button>
          </div>
        </div>
      `;
    }

    await loadAdminStats();
    await loadAdminVideos();
    if (typeof loadAdminOnlineVideos === 'function') await loadAdminOnlineVideos();
    await loadVideos();
    if (typeof loadExplorerData === 'function') loadExplorerData();
  } catch (err) {
    console.error('Error in approveVideo:', err);
    showToast('Erreur de communication lors de la validation.');
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }
}
window.approveVideo = approveVideo;
window.toggleAdminVipExclusive = toggleAdminVipExclusive;
window.toggleDailyFeatured = toggleDailyFeatured;

let pendingAdminDeleteVideoId = null;

function openAdminDeleteVideoModal(videoId) {
  if (!AUTH.isAdmin()) {
    showToast('Action réservée aux administrateurs.');
    return;
  }
  pendingAdminDeleteVideoId = videoId;
  const video = (typeof allAdminOnlineVideos !== 'undefined' && Array.isArray(allAdminOnlineVideos) && allAdminOnlineVideos.find(v => v.id === videoId)) ||
                (window.adminVideosList || []).find(v => v.id === videoId) ||
                (allVideosList || []).find(v => v.id === videoId);

  const modal = document.getElementById('adminDeleteVideoModal');
  const input = document.getElementById('adminDeleteVideoConfirmInput');
  const titleEl = document.getElementById('adminDeleteVideoTitle');
  const authorEl = document.getElementById('adminDeleteVideoAuthor');
  const thumbEl = document.getElementById('adminDeleteVideoThumb');

  if (input) input.value = '';
  if (titleEl) titleEl.textContent = video ? (video.title || 'Vidéo sans titre') : ('Vidéo ID: ' + videoId);
  if (authorEl) authorEl.textContent = video ? ('Auteur : ' + (video.authorEmail || video.authorName || 'Anonyme') + ' • ' + (video.views || 0) + ' vues') : '';
  if (thumbEl) thumbEl.src = video?.thumbnail || 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300';

  if (modal) {
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    if (input) setTimeout(() => input.focus(), 150);
  }
}

function closeAdminDeleteVideoModal(e) {
  if (e && e.target !== e.currentTarget && !e.target.classList.contains('modal-close-btn')) return;
  const modal = document.getElementById('adminDeleteVideoModal');
  if (modal) {
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }
  pendingAdminDeleteVideoId = null;
}

async function handleConfirmAdminDeleteVideo() {
  if (!pendingAdminDeleteVideoId) {
    showToast('Aucune vidéo sélectionnée.');
    return;
  }
  const input = document.getElementById('adminDeleteVideoConfirmInput');
  const val = input ? input.value.trim().toUpperCase() : '';
  
  // Accept both DELETE and DELATE case-insensitively
  if (val !== 'DELETE' && val !== 'DELATE') {
    showToast('Veuillez taper DELETE pour confirmer la suppression.');
    if (input) input.focus();
    return;
  }

  const videoId = pendingAdminDeleteVideoId;
  const btn = document.getElementById('adminConfirmDeleteVideoBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Suppression en cours...';
  }

  try {
    const res = await fetch(`/api/admin/videos/${videoId}/reject`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la suppression.');
      return;
    }
    showToast(data.message || 'Vidéo supprimée définitivement.');
    closeAdminDeleteVideoModal();

    // Immediately purge from memory arrays and re-render grids
    allVideosList = (allVideosList || []).filter(v => v.id !== videoId);
    if (window.adminVideosList) {
      window.adminVideosList = window.adminVideosList.filter(v => v.id !== videoId);
    }
    if (typeof allAdminOnlineVideos !== 'undefined' && Array.isArray(allAdminOnlineVideos)) {
      allAdminOnlineVideos = allAdminOnlineVideos.filter(v => v.id !== videoId);
    }
    renderVideoGrid(allVideosList);
    if (typeof renderAdminOnlineVideosList === 'function') {
      renderAdminOnlineVideosList();
    }
    if (currentPlayingVideo && currentPlayingVideo.id === videoId) {
      currentPlayingVideo = null;
      switchTab('accueil');
    }

    await loadAdminStats();
    await loadAdminVideos();
    if (typeof loadAdminOnlineVideos === 'function') await loadAdminOnlineVideos();
    await loadVideos();
    if (typeof loadExplorerData === 'function') loadExplorerData();
  } catch (err) {
    showToast('Erreur de communication avec le serveur.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Supprimer définitivement';
    }
  }
}

function rejectVideo(id) {
  openAdminDeleteVideoModal(id);
}
window.handleAdminDeleteVideo = openAdminDeleteVideoModal;
window.openAdminDeleteVideoModal = openAdminDeleteVideoModal;
window.closeAdminDeleteVideoModal = closeAdminDeleteVideoModal;
window.handleConfirmAdminDeleteVideo = handleConfirmAdminDeleteVideo;

// Edit video modal with live video frame capture & thumbnail studio
window._adminExtractedSnapshots = [];

async function openAdminEditModal(videoId) {
  let v = (allVideosList || []).find(item => item.id === videoId);
  if (!v && window.adminVideosList) {
    v = window.adminVideosList.find(item => item.id === videoId);
  }
  if (!v && typeof allAdminOnlineVideos !== 'undefined') {
    v = allAdminOnlineVideos.find(item => item.id === videoId);
  }
  if (!v && currentPlayingVideo && currentPlayingVideo.id === videoId) {
    v = currentPlayingVideo;
  }
  if (!v) {
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}`);
      if (res.ok) {
        const data = await res.json();
        v = data.video;
      }
    } catch (e) {}
  }
  if (!v) {
    showToast('Vidéo introuvable pour la modification.');
    return;
  }

  document.getElementById('editVideoId').value = v.id;
  document.getElementById('editVideoTitle').value = v.title;
  document.getElementById('editVideoDesc').value = v.description || '';
  const viewsDisplay = document.getElementById('editVideoViewsDisplay');
  if (viewsDisplay) {
    const count = v.views !== undefined ? v.views : 1;
    viewsDisplay.textContent = `${count.toLocaleString()} ${count > 1 ? 'vues' : 'vue'}`;
  }

  const isVipExEl = document.getElementById('editVideoIsVipExclusive');
  const vipStartEl = document.getElementById('editVideoVipPreviewStart');
  const vipDurEl = document.getElementById('editVideoVipPreviewDuration');
  if (isVipExEl) isVipExEl.checked = Boolean(v.isVipExclusive);
  if (vipStartEl) vipStartEl.value = v.vipPreviewStart !== undefined ? v.vipPreviewStart : 0;
  if (vipDurEl) vipDurEl.value = v.vipPreviewDuration !== undefined ? v.vipPreviewDuration : 15;

  // Setup current thumbnail preview
  let curThumb = v.thumbnail;
  if ((!curThumb || curThumb.startsWith('/uploads/')) && v.bunnyVideoId) {
    curThumb = `https://vz-26486efc-bfb.b-cdn.net/${v.bunnyVideoId}/thumbnail.jpg`;
  }
  if (!curThumb) curThumb = 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300';

  window._currentEditingVideo = v;

  const thumbHiddenInput = document.getElementById('editVideoSelectedThumbnail');
  const thumbPreviewImg = document.getElementById('adminCurrentThumbPreview');
  const thumbStatusBadge = document.getElementById('adminThumbStatusBadge');
  if (thumbHiddenInput) thumbHiddenInput.value = curThumb;
  if (thumbPreviewImg) {
    thumbPreviewImg.src = curThumb;
    thumbPreviewImg.onerror = () => { thumbPreviewImg.src = 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300'; };
  }
  if (thumbStatusBadge) thumbStatusBadge.textContent = 'Miniature actuelle';

  // Load video player for frame grabbing (with HLS + MP4/original fallback support)
  const scrubberVideo = document.getElementById('adminScrubVideoPlayer');
  if (scrubberVideo) {
    scrubberVideo.crossOrigin = 'anonymous';
    if (window._adminHlsInstance) {
      window._adminHlsInstance.destroy();
      window._adminHlsInstance = null;
    }
    const adminFallbacks = [];
    if (v.videoUrl && v.videoUrl.includes('/playlist.m3u8')) {
      adminFallbacks.push(v.videoUrl.replace('/playlist.m3u8', '/play_720p.mp4'));
      adminFallbacks.push(v.videoUrl.replace('/playlist.m3u8', '/original'));
    }
    let adminFbIdx = 0;
    const tryAdminFallback = () => {
      if (window._adminHlsInstance) {
        try { window._adminHlsInstance.destroy(); } catch (e) {}
        window._adminHlsInstance = null;
      }
      if (adminFbIdx >= adminFallbacks.length) {
        scrubberVideo.onerror = null;
        return;
      }
      const nextUrl = adminFallbacks[adminFbIdx++];
      scrubberVideo.onerror = tryAdminFallback;
      scrubberVideo.src = nextUrl;
      scrubberVideo.load();
    };
    const isHls = /\.m3u8($|\?)/i.test(v.videoUrl);
    if (isHls && !scrubberVideo.canPlayType('application/vnd.apple.mpegurl') && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({ enableWorker: true });
      hls.loadSource(v.videoUrl);
      hls.attachMedia(scrubberVideo);
      hls.on(window.Hls.Events.ERROR, (event, data) => {
        if (data.fatal) tryAdminFallback();
      });
      window._adminHlsInstance = hls;
    } else {
      scrubberVideo.onerror = tryAdminFallback;
      scrubberVideo.src = v.videoUrl;
      scrubberVideo.load();
    }
  }

  // Generate automated frame captures from the video
  generateAdminVideoThumbnails(v.videoUrl);

  const editCatsContainer = document.getElementById('editVideoCategoriesMultiSelect');
  const availableCats = (allCategoriesList || []).filter(c => c.id !== 'all');
  const videoCats = (v.categories && Array.isArray(v.categories) && v.categories.length > 0) ? v.categories : (v.category ? [v.category] : []);

  const searchEl = document.getElementById('editCatSearchInput');
  if (searchEl) searchEl.value = '';

  if (editCatsContainer) {
    editCatsContainer.innerHTML = availableCats.map(cat => {
      const isChecked = isCatSelected(cat, videoCats);
      return `
        <label class="multi-cat-item ${isChecked ? 'selected' : ''}" id="editCat_label_${cat.id}">
          <input type="checkbox" value="${cat.id}" ${isChecked ? 'checked' : ''} onchange="toggleCatCheckboxStyle(this, 'editCat')">
          <span>${escapeHtml(cat.name)}</span>
        </label>
      `;
    }).join('');
    updateCategorySelectionCounter('editCat');
  }

  const modal = document.getElementById('adminEditVideoModal');
  if (modal) modal.classList.remove('hidden');
}
window.openAdminEditModal = openAdminEditModal;
window.openEditVideoModal = openAdminEditModal;

function closeAdminEditModal(e) {
  if (e && e.target && e.target !== e.currentTarget && !e.target.classList.contains('modal-close-btn')) {
    return;
  }
  const modal = document.getElementById('adminEditVideoModal');
  const scrubberVideo = document.getElementById('adminScrubVideoPlayer');
  if (window._adminHlsInstance) {
    window._adminHlsInstance.destroy();
    window._adminHlsInstance = null;
  }
  if (scrubberVideo) {
    scrubberVideo.pause();
    scrubberVideo.src = '';
  }
  const customThumbInput = document.getElementById('adminCustomThumbInput');
  if (customThumbInput) customThumbInput.value = '';
  if (modal) modal.classList.add('hidden');
}
window.closeAdminEditModal = closeAdminEditModal;

function compressImageToDataUrl(file, maxWidth = 1280, maxHeight = 720, quality = 0.82) {
  return new Promise((resolve) => {
    if (!file) return resolve(null);
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxWidth || height > maxHeight) {
          const ratio = Math.min(maxWidth / width, maxHeight / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(e.target.result);
      img.src = e.target.result;
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

async function handleAdminCustomThumbPick(input) {
  if (!input.files || !input.files[0]) return;
  const file = input.files[0];
  const thumbStatusBadge = document.getElementById('adminThumbStatusBadge');
  if (thumbStatusBadge) thumbStatusBadge.textContent = 'Optimisation de la miniature...';

  const dataUrl = await compressImageToDataUrl(file, 960, 540, 0.80);
  if (!dataUrl) {
    showToast('Erreur lors de la lecture de l\'image.');
    return;
  }
  const thumbHiddenInput = document.getElementById('editVideoSelectedThumbnail');
  const thumbPreviewImg = document.getElementById('adminCurrentThumbPreview');
  if (thumbHiddenInput) thumbHiddenInput.value = dataUrl;
  if (thumbPreviewImg) thumbPreviewImg.src = dataUrl;
  if (thumbStatusBadge) thumbStatusBadge.textContent = 'Image personnalisee prete';
  showToast('Miniature optimisee et selectionnee.');
}
window.handleAdminCustomThumbPick = handleAdminCustomThumbPick;

// Extract 4 high quality candidate frames from video for admin
async function generateAdminVideoThumbnails(videoUrl) {
  const gallery = document.getElementById('adminThumbGalleryGrid');
  if (!gallery) return;

  gallery.innerHTML = '<div style="color:var(--text-muted);font-size:0.82rem;grid-column:1/-1;">Extraction des captures de la vidéo en cours...</div>';

  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  const thumbFallbacks = [];
  if (videoUrl && videoUrl.includes('/playlist.m3u8')) {
    thumbFallbacks.push(videoUrl.replace('/playlist.m3u8', '/play_720p.mp4'));
    thumbFallbacks.push(videoUrl.replace('/playlist.m3u8', '/original'));
  }
  let thumbFbIdx = 0;
  video.onerror = () => {
    if (thumbFbIdx >= thumbFallbacks.length) {
      video.onerror = null;
      gallery.innerHTML = '<div style="color:var(--text-muted);font-size:0.82rem;grid-column:1/-1;">Utilisez le lecteur ci-dessus pour capturer une miniature à la seconde voulue.</div>';
      return;
    }
    video.src = thumbFallbacks[thumbFbIdx++];
    video.load();
  };
  video.src = videoUrl;

  video.onloadeddata = async () => {
    const duration = video.duration || 10;
    const seekPoints = [0.15, 0.35, 0.60, 0.85];
    const snapshots = [];

    for (let i = 0; i < seekPoints.length; i++) {
      const time = Math.min(Math.max(duration * seekPoints[i], 0.2), Math.max(duration - 0.2, 0.5));
      try {
        const frameData = await captureFrameAtTime(video, time);
        if (frameData && frameData.dataUrl) {
          snapshots.push(frameData);
        }
      } catch (err) {
        console.warn('Frame capture error', err);
      }
    }

    if (snapshots.length === 0) {
      gallery.innerHTML = '<div style="color:var(--text-muted);font-size:0.82rem;grid-column:1/-1;">Utilisez le lecteur ci-dessus pour capturer une miniature à la seconde voulue.</div>';
      return;
    }

    window._adminExtractedSnapshots = snapshots;

    gallery.innerHTML = snapshots.map((s, idx) => `
      <div class="admin-thumb-item" onclick="window.selectAdminSuggestedThumbnail(${idx})" id="adminSnapItem-${idx}" role="button" tabindex="0" style="cursor:pointer;">
        <img src="${s.dataUrl}" alt="Capture ${idx + 1}" class="admin-thumb-img" style="pointer-events:none;">
        <span class="admin-thumb-badge" style="pointer-events:none;">Capture ${idx + 1}</span>
      </div>
    `).join('');
  };
}
window.generateAdminVideoThumbnails = generateAdminVideoThumbnails;

// Capture currently displayed frame on admin video scrubber
async function captureAdminVideoCurrentFrame() {
  const video = document.getElementById('adminScrubVideoPlayer');
  if (!video) {
    showToast('Lecteur vidéo non disponible.');
    return;
  }
  const thumbStatusBadge = document.getElementById('adminThumbStatusBadge');
  if (thumbStatusBadge) thumbStatusBadge.textContent = 'Capture en cours...';

  let dataUrl = null;
  const curTime = Math.max(0, video.currentTime || 0);

  // 1. Try direct canvas capture from scrubber video element (capped at 960x540 for fast upload & Bunny/fallback compatibility)
  if (video.videoWidth && video.videoHeight) {
    try {
      let width = video.videoWidth;
      let height = video.videoHeight;
      if (width > 960 || height > 540) {
        const ratio = Math.min(960 / width, 540 / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    } catch (e) {
      console.warn('[Admin Thumbnail] Direct canvas capture failed, attempting offscreen capture:', e);
    }
  }

  // 2. If direct canvas extraction failed (e.g. CORS/tainted in Safari/HLS), capture via offscreen video (prefer MP4/original over HLS)
  if (!dataUrl) {
    const rawUrl = (window._currentEditingVideo && window._currentEditingVideo.videoUrl) || video.currentSrc || video.src;
    const candidateUrls = [];
    if (rawUrl && rawUrl.includes('/playlist.m3u8')) {
      candidateUrls.push(rawUrl.replace('/playlist.m3u8', '/play_720p.mp4'));
      candidateUrls.push(rawUrl.replace('/playlist.m3u8', '/original'));
    }
    if (rawUrl) candidateUrls.push(rawUrl);

    for (const candidateUrl of candidateUrls) {
      try {
        const offVideo = document.createElement('video');
        offVideo.crossOrigin = 'anonymous';
        offVideo.muted = true;
        offVideo.playsInline = true;
        offVideo.preload = 'auto';
        offVideo.src = candidateUrl;
        const frameData = await captureFrameAtTime(offVideo, curTime);
        if (frameData && frameData.dataUrl) {
          dataUrl = frameData.dataUrl;
          break;
        }
      } catch (e2) {
        console.warn('[Admin Thumbnail] Offscreen capture failed for', candidateUrl, e2);
      }
    }
  }

  if (!dataUrl) {
    if (thumbStatusBadge) thumbStatusBadge.textContent = 'Miniature actuelle';
    showToast('Impossible de capturer cette image. Choisissez une capture suggérée ou importez une image.');
    return;
  }

  const thumbHiddenInput = document.getElementById('editVideoSelectedThumbnail');
  const thumbPreviewImg = document.getElementById('adminCurrentThumbPreview');

  if (thumbHiddenInput) thumbHiddenInput.value = dataUrl;
  if (thumbPreviewImg) {
    thumbPreviewImg.src = dataUrl;
    thumbPreviewImg.style.display = 'block';
  }
  if (thumbStatusBadge) thumbStatusBadge.textContent = 'Nouvelle capture prête !';

  document.querySelectorAll('.admin-thumb-item').forEach(el => el.classList.remove('active'));

  const min = Math.floor(curTime / 60);
  const sec = Math.floor(curTime % 60);
  const timeStr = `${min}:${sec < 10 ? '0' : ''}${sec}`;
  showToast(`Capture d'écran effectuée avec succès à ${timeStr} !`);
}
window.captureAdminVideoCurrentFrame = captureAdminVideoCurrentFrame;

// Select a suggested frame
function selectAdminSuggestedThumbnail(idx) {
  if (!window._adminExtractedSnapshots || !window._adminExtractedSnapshots[idx]) return;
  const snap = window._adminExtractedSnapshots[idx];

  const thumbHiddenInput = document.getElementById('editVideoSelectedThumbnail');
  const thumbPreviewImg = document.getElementById('adminCurrentThumbPreview');
  const thumbStatusBadge = document.getElementById('adminThumbStatusBadge');

  if (thumbHiddenInput) thumbHiddenInput.value = snap.dataUrl;
  if (thumbPreviewImg) {
    thumbPreviewImg.src = snap.dataUrl;
    thumbPreviewImg.style.display = 'block';
  }
  if (thumbStatusBadge) thumbStatusBadge.textContent = `Capture ${idx + 1} sélectionnée`;

  document.querySelectorAll('.admin-thumb-item').forEach((el, i) => {
    if (i === idx) el.classList.add('active');
    else el.classList.remove('active');
  });

  showToast(`Miniature n°${idx + 1} sélectionnée !`);
}
window.selectAdminSuggestedThumbnail = selectAdminSuggestedThumbnail;

function captureScrubberTimeForTeaser() {
  const scrubberVideo = document.getElementById('adminScrubVideoPlayer');
  const vipStartEl = document.getElementById('editVideoVipPreviewStart');
  if (scrubberVideo && vipStartEl) {
    const sec = Math.floor(scrubberVideo.currentTime || 0);
    vipStartEl.value = sec;
    showToast(`Début du teaser calé à ${sec}s`);
  }
}
window.captureScrubberTimeForTeaser = captureScrubberTimeForTeaser;

async function saveAdminVideoEdit(e) {
  e.preventDefault();
  const id = document.getElementById('editVideoId').value;
  const title = document.getElementById('editVideoTitle').value.trim();
  const description = document.getElementById('editVideoDesc').value.trim();
  const thumbnail = (document.getElementById('editVideoSelectedThumbnail')?.value || '').trim();
  const isVipExclusive = Boolean(document.getElementById('editVideoIsVipExclusive')?.checked);
  const vipPreviewStart = Math.max(0, parseInt(document.getElementById('editVideoVipPreviewStart')?.value, 10) || 0);
  const vipPreviewDuration = Math.max(5, parseInt(document.getElementById('editVideoVipPreviewDuration')?.value, 10) || 15);

  const selectedCheckboxes = document.querySelectorAll('#editVideoCategoriesMultiSelect input[type="checkbox"]:checked');
  const categories = Array.from(selectedCheckboxes).map(cb => cb.value);

  if (categories.length === 0) {
    showToast('Veuillez sélectionner au moins une catégorie.');
    return;
  }

  const saveBtn = e.target.querySelector('button[type="submit"]');
  const oldBtnText = saveBtn ? saveBtn.textContent : '';
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Enregistrement en cours...';
  }

  try {
    const res = await fetch(`/api/admin/videos/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: JSON.stringify({
        title,
        categories,
        category: categories[0],
        description,
        thumbnail,
        isVipExclusive,
        vipPreviewStart,
        vipPreviewDuration
      })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la modification');
      return;
    }

    showToast('Modifications et miniature enregistrées avec succès !');
    closeAdminEditModal();

    const updatedVideo = data.video;

    // Update in memory cache immediately
    if (updatedVideo) {
      if (Array.isArray(allVideosList)) {
        const idx = allVideosList.findIndex(x => x.id === id);
        if (idx !== -1) allVideosList[idx] = { ...allVideosList[idx], ...updatedVideo };
      }
      if (Array.isArray(window.adminVideosList)) {
        const idx = window.adminVideosList.findIndex(x => x.id === id);
        if (idx !== -1) window.adminVideosList[idx] = { ...window.adminVideosList[idx], ...updatedVideo };
      }
      if (typeof allAdminOnlineVideos !== 'undefined' && Array.isArray(allAdminOnlineVideos)) {
        const idx = allAdminOnlineVideos.findIndex(x => x.id === id);
        if (idx !== -1) allAdminOnlineVideos[idx] = { ...allAdminOnlineVideos[idx], ...updatedVideo };
      }
    }

    // If currently playing in modal, update live view
    if (currentPlayingVideo && currentPlayingVideo.id === id) {
      currentPlayingVideo.title = title;
      currentPlayingVideo.description = description;
      currentPlayingVideo.categories = categories;
      currentPlayingVideo.category = categories[0];
      currentPlayingVideo.isVipExclusive = isVipExclusive;
      currentPlayingVideo.vipPreviewStart = vipPreviewStart;
      currentPlayingVideo.vipPreviewDuration = vipPreviewDuration;
      if (data.video && data.video.thumbnail) {
        currentPlayingVideo.thumbnail = data.video.thumbnail;
        const modalPlayer = document.getElementById('modalVideoPlayer');
        if (modalPlayer) modalPlayer.poster = data.video.thumbnail;
      }

      const modalTitle = document.getElementById('modalVideoTitle');
      const modalDesc = document.getElementById('modalVideoDesc');
      if (modalTitle) modalTitle.textContent = title;
      if (modalDesc) modalDesc.textContent = description;
      renderModalTags(categories);
      loadSimilarVideos(currentPlayingVideo.id);
    }

    await loadAdminVideos();
    if (typeof loadAdminOnlineVideos === 'function') await loadAdminOnlineVideos();
    await loadVideos();
    if (typeof loadExplorerData === 'function') loadExplorerData();
  } catch (err) {
    showToast('Erreur de sauvegarde.');
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = oldBtnText;
    }
  }
}
window.saveAdminVideoEdit = saveAdminVideoEdit;

// Admin Users Management
// ==================== ADMIN USERS & VIP CONTROLLER ====================
let adminUsersCache = [];
let currentAdminUsersFilter = 'all';

function setAdminUsersFilter(filter) {
  currentAdminUsersFilter = filter;
  ['all', 'vip', 'free'].forEach(f => {
    const btn = document.getElementById(`filterUsers${f.charAt(0).toUpperCase() + f.slice(1)}Btn`);
    if (btn) btn.classList.toggle('active', f === filter);
  });
  filterAndRenderAdminUsers();
}

function filterAndRenderAdminUsers() {
  const container = document.getElementById('adminUsersList');
  if (!container) return;

  const searchInput = document.getElementById('adminUserSearchInput');
  const search = searchInput ? searchInput.value.trim().toLowerCase() : '';

  let filtered = adminUsersCache;

  // 1. Filter by category (VIP / Free / All)
  if (currentAdminUsersFilter === 'vip') {
    filtered = filtered.filter(u => u.isVip);
  } else if (currentAdminUsersFilter === 'free') {
    filtered = filtered.filter(u => !u.isVip);
  }

  // 2. Filter by search query
  if (search) {
    filtered = filtered.filter(u => 
      (u.username && u.username.toLowerCase().includes(search)) ||
      (u.email && u.email.toLowerCase().includes(search)) ||
      (u.bio && u.bio.toLowerCase().includes(search))
    );
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state-box" style="grid-column: 1 / -1; text-align: center; padding: 40px 20px; background: var(--bg-card); border-radius: 12px; border: 1px dashed var(--border-color); color: var(--text-muted);">
        <p style="margin:0; font-size:0.95rem; font-weight:600;">Aucun membre ne correspond à ce filtre.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(u => {
    const isUserVip = !!u.isVip;
    const isUserAdmin = u.role === 'admin' || (u.email && u.email.toLowerCase() === 'ia.project.pro2k26@gmail.com');

    return `
      <div class="admin-user-card ${isUserVip ? 'is-vip-user' : ''}">
        <div class="user-card-left" style="cursor:pointer;" data-uid="${escapeHtml(u.id)}" onclick="openPublicUserProfile(this.dataset.uid)" title="Cliquer pour afficher la fiche profil de ${escapeHtml(u.username)}">
          <img src="${escapeHtml(u.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150')}" class="user-card-avatar" alt="${escapeHtml(u.username)}">
          <div class="user-card-details">
            <div class="user-card-header-row">
              <h4 class="user-card-username" style="display:flex; align-items:center; gap:6px;">
                ${escapeHtml(u.username)}
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" style="opacity:0.6;"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              </h4>
              ${isUserAdmin ? '<span class="admin-badge-pill">Admin</span>' : ''}
              ${isUserVip ? 
                '<span class="badge-vip-pill">MEMBRE VIP</span>' : 
                '<span class="badge-free-pill">MEMBRE GRATUIT (FREE)</span>'
              }
            </div>
            <p class="user-card-email">${escapeHtml(u.email)}</p>
            ${u.bio ? `<p class="user-card-bio">"${escapeHtml(u.bio.length > 80 ? u.bio.slice(0, 80) + '...' : u.bio)}"</p>` : ''}
            <p class="user-card-status-info ${isUserVip ? 'text-vip-active' : 'text-free-active'}">
              ${isUserVip ? `Privilèges VIP actifs (${escapeHtml(u.vipExpiry || 'Permanent')})` : 'Option standard gratuite (Free)'}
            </p>
          </div>
        </div>

        <div class="user-card-actions">
          <button class="btn btn-sm ${isUserVip ? 'btn-secondary' : 'btn-vip-pill'}" data-uid="${escapeHtml(u.id)}" onclick="toggleUserVip(this.dataset.uid)" title="${isUserVip ? 'Rétrograder au compte standard Free' : 'Accorder les privilèges VIP à 9,99€'}">
            ${isUserVip ? 'Retirer VIP' : 'Passer VIP'}
          </button>
          ${!isUserAdmin ? `
            <button class="btn btn-sm" data-uid="${escapeHtml(u.id)}" data-uname="${escapeHtml(u.username)}" onclick="deleteUserByAdmin(this.dataset.uid, this.dataset.uname)" style="background:#ef4444;color:#fff;border:none;padding:6px 10px;border-radius:6px;font-size:0.75rem;cursor:pointer;" title="Supprimer définitivement cet utilisateur">
              Supprimer
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

let previousProfileUrl = null;

async function openPublicUserProfile(userIdOrUsername) {
  if (!userIdOrUsername) return;
  const modal = document.getElementById('userProfileModal');
  if (!modal) return;

  try {
    const res = await fetch(`/api/users/${encodeURIComponent(userIdOrUsername)}/profile`, {
      headers: AUTH.token ? { 'Authorization': `Bearer ${AUTH.token}` } : {}
    });
    if (!res.ok) {
      showToast('Profil introuvable.');
      return;
    }
    const profile = await res.json();

    const avatarEl = document.getElementById('publicProfileAvatar');
    const usernameEl = document.getElementById('publicProfileUsername');
    const emailEl = document.getElementById('publicProfileEmail');
    const bioEl = document.getElementById('publicProfileBio');
    const badgesContainer = document.getElementById('publicProfileBadges');
    const videosCountEl = document.getElementById('publicProfileVideosCount');
    const viewsCountEl = document.getElementById('publicProfileViewsCount');
    const memberSinceEl = document.getElementById('publicProfileMemberSince');
    const videosListEl = document.getElementById('publicProfileVideosList');
    const actionsEl = document.getElementById('publicProfileActions');

    if (avatarEl) avatarEl.src = profile.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150';
    if (usernameEl) usernameEl.textContent = profile.username;
    
    // N'afficher l'email que pour l'admin ou le propriétaire du compte
    const canSeeEmail = AUTH.isAdmin() || (AUTH.user && AUTH.user.id === profile.id);
    if (emailEl) {
      if (canSeeEmail) {
        emailEl.textContent = profile.email;
        emailEl.style.display = 'block';
      } else {
        emailEl.style.display = 'none';
      }
    }

    if (bioEl) {
      bioEl.textContent = profile.bio ? `"${profile.bio}"` : 'Aucune description rédigée.';
    }

    if (badgesContainer) {
      let badgesHtml = '';
      if (profile.role === 'admin' || profile.email === 'ia.project.pro2k26@gmail.com') {
        badgesHtml += '<span class="admin-badge-pill">Admin</span>';
      }
      if (profile.isVip) {
        badgesHtml += '<span class="badge-vip-pill">MEMBRE VIP</span>';
      } else {
        badgesHtml += '<span class="badge-free-pill">MEMBRE GRATUIT</span>';
      }
      // Creator badge
      if (profile.creatorBadge) {
        const badgeColors = { 'Bronze': '#cd7f32', 'Argent': '#a8a9ad', 'Or': '#ffd700', 'Platine': '#e5e4e2' };
        const color = badgeColors[profile.creatorBadge] || '#94a3b8';
        badgesHtml += `<span style="display:inline-flex;align-items:center;gap:4px;background:rgba(0,0,0,0.3);border:1px solid ${color};color:${color};font-size:0.72rem;font-weight:700;padding:3px 10px;border-radius:20px;letter-spacing:0.5px;">Createur ${profile.creatorBadge}</span>`;
      }
      badgesContainer.innerHTML = badgesHtml;
    }


    const canSeeViews = typeof AUTH !== 'undefined' && ((AUTH.isAdmin && AUTH.isAdmin()) || (AUTH.user && AUTH.user.id === profile.id));
    const viewsBox = document.getElementById('publicProfileViewsBox');
    if (viewsBox) {
      viewsBox.style.display = canSeeViews ? 'block' : 'none';
    }
    if (videosCountEl) videosCountEl.textContent = profile.videosCount || 0;
    if (viewsCountEl) viewsCountEl.textContent = (profile.totalViews || 0).toLocaleString();
    if (memberSinceEl) {
      const d = new Date(profile.createdAt || Date.now());
      memberSinceEl.textContent = d.toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
    }

    if (videosListEl) {
      if (!profile.videos || profile.videos.length === 0) {
        videosListEl.innerHTML = '<p style="color:var(--text-muted);font-size:0.82rem;margin:0;grid-column:1/-1;">Aucune vidéo publiée pour le moment.</p>';
      } else {
        videosListEl.innerHTML = profile.videos.map(v => `
          <div style="cursor:pointer; border-radius:8px; overflow:hidden; background:var(--bg-subtle); border:1px solid var(--border-color);" data-vid="${escapeHtml(v.id)}" onclick="closeUserProfileModal(); openVideoPlayerModal(this.dataset.vid)">
            <img src="${escapeHtml(v.thumbnail || 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300')}" style="width:100%; height:75px; object-fit:cover; display:block;">
            <div style="padding:6px 8px;">
              <div style="font-size:0.76rem; font-weight:700; color:var(--text-main); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(v.title)}</div>
              <div style="font-size:0.68rem; color:var(--text-muted);">${canSeeViews ? `${(v.views || 0).toLocaleString()} vues` : escapeHtml(v.duration || '0:30')}</div>
            </div>
          </div>
        `).join('');
      }
    }

    if (actionsEl) {
      let actionsHtml = '';
      if (AUTH.isAdmin() && profile.email !== 'ia.project.pro2k26@gmail.com') {
        actionsHtml += `
          <button type="button" class="btn btn-sm ${profile.isVip ? 'btn-secondary' : 'btn-vip-pill'}" data-uid="${escapeHtml(profile.id)}" onclick="toggleUserVip(this.dataset.uid); closeUserProfileModal();">
            ${profile.isVip ? 'Retirer VIP' : 'Passer VIP'}
          </button>
        `;
      }
      if (AUTH.isLoggedIn() && (!AUTH.user || AUTH.user.id !== profile.id)) {
        actionsHtml += `
          <button type="button" class="btn btn-sm btn-primary" data-uname="${escapeHtml(profile.username || '')}" data-uavatar="${escapeHtml(profile.avatar || '')}" onclick="closeUserProfileModal(); openDirectMessageModal({ username: this.dataset.uname, avatar: this.dataset.uavatar })">
            Envoyer un message
          </button>
        `;
      }
      actionsHtml += `<button type="button" class="btn btn-secondary btn-sm" onclick="closeUserProfileModal()">Fermer</button>`;
      actionsEl.innerHTML = actionsHtml;
    }

    // Save previous URL before showing profile
    if (!previousProfileUrl) {
      previousProfileUrl = window.location.pathname + window.location.search + window.location.hash;
    }

    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';

    // Update URL with replaceState so it never pollutes the history stack or causes bouncing
    window.history.replaceState({ modal: 'profile' }, '', `/profil/${encodeURIComponent(profile.username)}`);
  } catch (err) {
    showToast('Erreur lors du chargement du profil.');
  }
}

function closeUserProfileModal(e) {
  if (e && e.target && e.target !== e.currentTarget && !e.target.classList.contains('modal-close-btn')) return;
  const modal = document.getElementById('userProfileModal');
  if (modal) {
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }
  // Restore exact previous URL (whether /video/:id or /) without pushing new history entries
  const restoreUrl = previousProfileUrl || '/';
  previousProfileUrl = null;
  if (window.location.pathname.startsWith('/profil/')) {
    window.history.replaceState(null, '', restoreUrl);
  }
}


async function loadAdminUsers() {
  if (!AUTH.isAdmin()) return;
  const container = document.getElementById('adminUsersList');
  if (!container) return;

  try {
    const res = await fetch('/api/admin/users', {
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    adminUsersCache = data.users || [];

    // Update Counts
    const totalCount = adminUsersCache.length;
    const vipCount = adminUsersCache.filter(u => u.isVip).length;
    const freeCount = totalCount - vipCount;

    const countAllEl = document.getElementById('statCountUsersAll');
    const countVipEl = document.getElementById('statCountUsersVip');
    const countFreeEl = document.getElementById('statCountUsersFree');

    if (countAllEl) countAllEl.textContent = totalCount;
    if (countVipEl) countVipEl.textContent = vipCount;
    if (countFreeEl) countFreeEl.textContent = freeCount;
    const statTotalUsersEl = document.getElementById('statTotalUsers');
    if (statTotalUsersEl) statTotalUsersEl.textContent = totalCount;

    filterAndRenderAdminUsers();
    loadAdminNewsletterSubscribers();
  } catch (err) {
    console.error(err);
  }
}

async function toggleUserVip(userId) {
  try {
    const res = await fetch(`/api/admin/users/${userId}/toggle-vip`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    showToast(data.message || 'Statut VIP modifié !');
    await loadAdminStats();
    await loadAdminUsers();
  } catch (err) {
    showToast('Erreur lors du changement de statut.');
  }
}

async function deleteUserByAdmin(userId, username) {
  if (!confirm(`Confirmer la suppression définitive du compte "${username}" ? Toutes ses données seront effacées.`)) {
    return;
  }
  try {
    const res = await fetch(`/api/admin/users/${userId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la suppression.');
      return;
    }
    showToast(`Compte "${username}" supprimé.`);
    await loadAdminStats();
    await loadAdminUsers();
  } catch (err) {
    showToast('Erreur de communication.');
  }
}

let adminCachedApprovedCats = [];

async function renderAdminCategoriesManager() {
  if (!AUTH.isAdmin()) return;

  const pendingContainer = document.getElementById('adminPendingCategoriesList');
  const approvedContainer = document.getElementById('adminCategoriesTable');
  const pendingCountBadge = document.getElementById('adminPendingCatsCount');
  const pendingBadgeEl = document.getElementById('adminPendingCatsBadge');
  const approvedBadgeEl = document.getElementById('adminApprovedCatsBadge');

  try {
    const res = await fetch('/api/admin/categories', {
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    const pending = data.pending || [];
    const approved = data.approved || [];
    adminCachedApprovedCats = approved;

    const pendingCount = pending.length;
    const approvedCount = approved.length;

    if (pendingCountBadge) pendingCountBadge.textContent = pendingCount;
    if (pendingBadgeEl) pendingBadgeEl.textContent = pendingCount;
    if (approvedBadgeEl) approvedBadgeEl.textContent = approvedCount;

    const totalCatsEl = document.getElementById('adminTotalCatsCount');
    if (totalCatsEl) totalCatsEl.textContent = approvedCount;

    const statAdminCatsEl = document.getElementById('statAdminCategories');
    if (statAdminCatsEl) statAdminCatsEl.textContent = approvedCount;

    const pendingBadgeTop = document.getElementById('adminPendingCatsBadgeTop');
    if (pendingBadgeTop) {
      if (pendingCount > 0) {
        pendingBadgeTop.textContent = `${pendingCount} en attente`;
        pendingBadgeTop.classList.remove('hidden');
        pendingBadgeTop.style.display = 'inline-block';
      } else {
        pendingBadgeTop.classList.add('hidden');
        pendingBadgeTop.style.display = 'none';
      }
    }

    // 1. Pending categories list
    if (pendingContainer) {
      if (pending.length === 0) {
        pendingContainer.innerHTML = `
          <div style="text-align:center; padding:18px; color:var(--text-muted); font-size:0.85rem; background:var(--bg-subtle); border-radius:8px;">
            Aucune proposition de catégorie en attente de validation.
          </div>
        `;
      } else {
        pendingContainer.innerHTML = pending.map(cat => `
          <div style="background:var(--bg-subtle); border:1px solid rgba(249,115,22,0.35); border-radius:10px; padding:12px 16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
            <div>
              <div style="display:flex; align-items:center; gap:8px;">
                <strong style="font-size:0.95rem; color:var(--text-main);">${escapeHtml(cat.name)}</strong>
                <span style="background:rgba(249,115,22,0.15); color:#f97316; font-size:0.72rem; font-weight:700; padding:2px 8px; border-radius:999px;">En attente</span>
              </div>
              <div style="font-size:0.75rem; color:var(--text-muted); margin-top:4px;">
                Proposée par : <strong>${escapeHtml(cat.createdBy || 'Membre')}</strong> · ${cat.createdAt ? new Date(cat.createdAt).toLocaleDateString('fr-FR', {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit'}) : 'Récemment'}
              </div>
            </div>
            <div style="display:flex; gap:8px; align-items:center;">
              <button class="btn btn-sm btn-primary" onclick="approveAdminCategory('${cat.id}')" style="background:#10b981; border-color:#10b981; font-weight:600;">
                Valider et publier
              </button>
              <button class="btn btn-sm btn-danger" onclick="rejectAdminCategory('${cat.id}')">
                Refuser
              </button>
            </div>
          </div>
        `).join('');
      }
    }

    // 2. Approved categories list
    renderApprovedCategoriesList(approved);

    // Update filter in admin videos
    const adminFilterSel = document.getElementById('adminVideoCategoryFilter');
    if (adminFilterSel) {
      adminFilterSel.innerHTML = `<option value="all">Toutes les catégories</option>` + 
        approved.filter(c => c.id !== 'all').map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    }
  } catch (err) {
    console.error('Erreur chargement categories admin', err);
  }
}

function renderApprovedCategoriesList(cats) {
  const container = document.getElementById('adminCategoriesTable');
  if (!container) return;

  if (!cats || cats.length === 0) {
    container.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem; padding:12px;">Aucune catégorie trouvée.</p>';
    return;
  }

  container.innerHTML = cats.map(cat => {
    const videoCount = (allVideosList || []).filter(v => {
      const vCats = (v.categories && Array.isArray(v.categories)) ? v.categories : [v.category];
      return vCats.includes(cat.id);
    }).length;

    return `
      <div class="category-manager-item">
        <div class="cat-item-left">
          <div>
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong style="font-size:0.9rem; color:var(--text-main);">${escapeHtml(cat.name)}</strong>
              ${cat.isSystem ? '<span style="font-size:0.68rem; padding:1px 5px; border-radius:4px; background:var(--bg-subtle); color:var(--text-muted); border:1px solid var(--border-color);">Système</span>' : ''}
              <span style="font-size:0.72rem; color:var(--text-muted); background:var(--bg-subtle); padding:1px 6px; border-radius:999px;">${videoCount} vidéo${videoCount > 1 ? 's' : ''}</span>
            </div>
            ${cat.description ? `<small style="color:var(--text-muted);display:block;font-size:0.72rem;margin-top:2px;">${escapeHtml(cat.description)}</small>` : ''}
          </div>
        </div>
        <div class="cat-item-actions" style="display:flex;gap:6px;align-items:center;">
          ${!cat.isSystem ? `
            <button class="btn btn-sm btn-secondary" onclick="openAdminEditCategoryModal('${cat.id}')" style="padding:4px 8px;font-size:0.75rem;">Modifier</button>
            <button class="btn btn-sm btn-danger" onclick="deleteCategory('${cat.id}')" style="padding:4px 8px;font-size:0.75rem;" title="Supprimer la catégorie">Supprimer</button>
          ` : '<span style="font-size:0.72rem;color:var(--text-light);padding:4px 8px;">Protégée</span>'}
        </div>
      </div>
    `;
  }).join('');
}

function filterAdminApprovedCategories() {
  const q = (document.getElementById('adminCatSearchInput')?.value || '').trim().toLowerCase();
  if (!q) {
    renderApprovedCategoriesList(adminCachedApprovedCats);
  } else {
    const filtered = adminCachedApprovedCats.filter(c => (c.name || '').toLowerCase().includes(q));
    renderApprovedCategoriesList(filtered);
  }
}

async function approveAdminCategory(catId) {
  try {
    const res = await fetch(`/api/admin/categories/${encodeURIComponent(catId)}/approve`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la validation.');
      return;
    }
    showToast(data.message || 'Catégorie validée et publiée avec succès !');
    await renderAdminCategoriesManager();
    await loadCategories();
    if (typeof loadExplorerData === 'function') loadExplorerData();
    await loadAdminStats();
  } catch (err) {
    showToast('Erreur de communication.');
  }
}

async function rejectAdminCategory(catId) {
  if (!confirm('Voulez-vous vraiment refuser cette proposition de catégorie ?')) return;
  try {
    const res = await fetch(`/api/admin/categories/${encodeURIComponent(catId)}/reject`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors du refus.');
      return;
    }
    showToast(data.message || 'Proposition refusée.');
    await renderAdminCategoriesManager();
    await loadCategories();
    await loadAdminStats();
  } catch (err) {
    showToast('Erreur de communication.');
  }
}

// Category Edit Modal Handlers
function openAdminEditCategoryModal(catId) {
  const cat = (adminCachedApprovedCats || []).find(c => c.id === catId) || allCategoriesList.find(c => c.id === catId);
  if (!cat) return;

  document.getElementById('editCatId').value = cat.id;
  document.getElementById('editCatName').value = cat.name || '';
  const descEl = document.getElementById('editCatDesc');
  if (descEl) descEl.value = cat.description || '';

  const modal = document.getElementById('adminEditCategoryModal');
  if (modal) modal.classList.remove('hidden');
}

function closeAdminEditCategoryModal(e) {
  if (e && e.target && e.target !== e.currentTarget && !e.target.classList.contains('modal-close-btn') && e.target.tagName !== 'BUTTON') {
    return;
  }
  const modal = document.getElementById('adminEditCategoryModal');
  if (modal) modal.classList.add('hidden');
}

async function saveAdminCategoryEdit(e) {
  e.preventDefault();
  const id = document.getElementById('editCatId').value;
  const name = document.getElementById('editCatName').value.trim();
  const description = (document.getElementById('editCatDesc')?.value || '').trim();
  const btnSubmit = document.getElementById('btnSaveCatEditSubmit');

  if (!name) {
    showToast('Le nom de la catégorie est obligatoire.');
    return;
  }

  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.textContent = 'Enregistrement...';
  }

  try {
    const res = await fetch(`/api/categories/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: JSON.stringify({ name, description })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la mise à jour');
      return;
    }

    showToast(data.message || 'Catégorie modifiée avec succès !');
    closeAdminEditCategoryModal();

    await loadCategories();
    if (typeof loadExplorerData === 'function') loadExplorerData();
    await loadAdminStats();
  } catch (err) {
    showToast('Erreur de modification.');
  } finally {
    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.textContent = 'Enregistrer la catégorie';
    }
  }
}

// ==================== PROFILE EDIT CONTROLLER ====================
function updateBioCounter(el) {
  const counter = document.getElementById('bioCharCounter');
  if (counter && el) {
    const len = el.value.length;
    counter.textContent = `${len} / 300`;
    if (len > 300) {
      counter.style.color = '#f59e0b';
    } else {
      counter.style.color = 'var(--text-muted)';
    }
  }
}
function openDeleteAccountModal() {
  if (AUTH && (AUTH.isAdmin() || (AUTH.user && (AUTH.user.role === 'admin' || AUTH.user.email?.toLowerCase() === 'ia.project.pro2k26@gmail.com')))) {
    showToast('Le compte administrateur est protégé et ne peut pas être supprimé.');
    return;
  }
  const modal = document.getElementById('deleteAccountModal');
  if (modal) {
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    const input = document.getElementById('deleteAccountConfirmInput');
    if (input) input.value = '';
  }
}

function closeDeleteAccountModal(e) {
  if (e && e.target !== e.currentTarget) return;
  const modal = document.getElementById('deleteAccountModal');
  if (modal) {
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }
}

async function handleDeleteAccount() {
  if (AUTH && (AUTH.isAdmin() || (AUTH.user && (AUTH.user.role === 'admin' || AUTH.user.email?.toLowerCase() === 'ia.project.pro2k26@gmail.com')))) {
    showToast('Le compte administrateur est protégé et ne peut pas être supprimé.');
    closeDeleteAccountModal();
    return;
  }
  const input = document.getElementById('deleteAccountConfirmInput');
  if (!input || input.value.trim() !== 'DELETE') {
    showToast('Tapez DELETE pour confirmer.');
    return;
  }
  if (!AUTH.isLoggedIn()) return;

  try {
    const res = await fetch('/api/user/account', {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la suppression.');
      return;
    }
    showToast(data.message || 'Votre compte a été supprimé. Vos vidéos restent en ligne conformément aux CGU.');
    closeDeleteAccountModal();
    AUTH.logout();
  } catch (err) {
    showToast('Erreur de communication.');
  }
}

function openEditProfileModal() {
  if (!AUTH || !AUTH.user) {
    showToast('Vous devez être connecté pour modifier votre profil.');
    switchTab('profil');
    return;
  }

  const user = AUTH.user;
  const usernameInput = document.getElementById('editProfileUsername');
  const bioInput = document.getElementById('editProfileBio');
  const avatarPreview = document.getElementById('editProfileAvatarPreview');
  const avatarFile = document.getElementById('editProfileAvatarFile');

  if (usernameInput) usernameInput.value = user.username || '';
  if (bioInput) {
    bioInput.value = user.bio || '';
    updateBioCounter(bioInput);
  }
  if (avatarPreview) avatarPreview.src = user.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150';
  if (avatarFile) avatarFile.value = '';

  const modal = document.getElementById('editProfileModal');
  if (modal) modal.classList.remove('hidden');
}

function closeEditProfileModal(e) {
  if (e && e.target && e.target !== e.currentTarget && !e.target.classList.contains('modal-close-btn')) {
    return;
  }
  const modal = document.getElementById('editProfileModal');
  if (modal) modal.classList.add('hidden');
}

function previewEditAvatar(input) {
  const file = input.files[0];
  if (!file) return;

  const preview = document.getElementById('editProfileAvatarPreview');
  if (preview) {
    preview.src = URL.createObjectURL(file);
  }
}

async function handleSaveProfile(e) {
  e.preventDefault();
  if (!AUTH.isLoggedIn()) return;

  const username = document.getElementById('editProfileUsername').value.trim();
  const bio = document.getElementById('editProfileBio').value.trim();
  const avatarFile = document.getElementById('editProfileAvatarFile').files[0];

  if (!username) {
    showToast('Le surnom/pseudo est obligatoire.');
    return;
  }

  const btnSubmit = document.getElementById('btnSaveProfileSubmit');
  const origText = btnSubmit ? btnSubmit.innerHTML : 'Enregistrer';
  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.innerHTML = 'Enregistrement...';
  }

  const formData = new FormData();
  formData.append('username', username);
  formData.append('bio', bio);
  if (avatarFile) {
    formData.append('avatarFile', avatarFile);
    try {
      const base64 = await compressImageToDataUrl(avatarFile, 400, 400, 0.85);
      if (base64) formData.append('avatarBase64', base64);
    } catch (e) {}
  }

  try {
    const res = await fetch('/api/user/profile', {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: formData
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la modification');
      return;
    }

    AUTH.setAuth(data.token, data.user);
    showToast(data.message || 'Profil mis à jour avec succès !');
    closeEditProfileModal();

    // Refresh videos
    await loadVideos();
    if (typeof loadMyVideos === 'function') loadMyVideos();
  } catch (err) {
    console.error(err);
    showToast('Erreur de communication avec le serveur.');
  } finally {
    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.innerHTML = origText;
    }
  }
}

async function resendMyWelcomeEmail() {
  if (!AUTH || !AUTH.isLoggedIn()) {
    showToast('Vous devez être connecté.');
    return;
  }
  const btn = document.getElementById('btnResendWelcomeEmail');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Envoi en cours...';
  }
  try {
    const res = await fetch('/api/auth/send-welcome-email', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${AUTH.token}`
      }
    });
    const data = await res.json();
    if (res.ok) {
      showToast(data.message || 'E-mail de bienvenue envoyé ! Vérifiez votre boîte de réception.');
    } else {
      showToast(data.error || "Erreur lors de l'envoi de l'e-mail.");
    }
  } catch (err) {
    showToast("Erreur lors de l'envoi de l'e-mail.");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Renvoyer l'e-mail de bienvenue";
    }
  }
}

// ==================== FORGOT & RESET PASSWORD CONTROLLER ====================
function openForgotPasswordModal() {
  const modal = document.getElementById('forgotPasswordModal');
  const step1 = document.getElementById('forgotStep1');
  const step2 = document.getElementById('forgotStep2');
  const emailInput = document.getElementById('forgotEmailInput');

  if (step1) step1.classList.remove('hidden');
  if (step2) step2.classList.add('hidden');
  if (emailInput) {
    const loginIdent = document.getElementById('loginIdentifier')?.value || '';
    if (loginIdent && loginIdent.includes('@')) {
      emailInput.value = loginIdent;
    } else {
      emailInput.value = '';
    }
  }

  if (modal) modal.classList.remove('hidden');
}

function closeForgotPasswordModal(e) {
  if (e && e.target && e.target !== e.currentTarget && !e.target.classList.contains('modal-close-btn') && e.target.tagName !== 'BUTTON') {
    return;
  }
  const modal = document.getElementById('forgotPasswordModal');
  if (modal) modal.classList.add('hidden');
}

function backToForgotStep1() {
  document.getElementById('forgotStep1')?.classList.remove('hidden');
  document.getElementById('forgotStep2')?.classList.add('hidden');
}

async function handleRequestResetCode(e) {
  e.preventDefault();
  const email = (document.getElementById('forgotEmailInput')?.value || '').trim();
  const btn = document.getElementById('btnRequestResetCode');

  if (!email) {
    showToast('Veuillez saisir votre adresse e-mail.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Envoi du code...';
  }

  try {
    const res = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la demande.');
      return;
    }

    showToast(data.message || 'Code envoyé ! Vérifiez votre boîte mail.');
    document.getElementById('resetEmailHidden').value = email;
    const subTitle = document.getElementById('forgotStep2Subtitle');
    if (subTitle) {
      subTitle.textContent = `Un code de sécurité à 6 chiffres a été envoyé à ${email}.`;
    }

    document.getElementById('forgotStep1')?.classList.add('hidden');
    document.getElementById('forgotStep2')?.classList.remove('hidden');
    document.getElementById('resetCodeInput')?.focus();
  } catch (err) {
    showToast('Erreur de communication avec le serveur.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Envoyer le code de sécurité';
    }
  }
}

async function handleConfirmResetPassword(e) {
  e.preventDefault();
  const email = document.getElementById('resetEmailHidden')?.value || document.getElementById('forgotEmailInput')?.value;
  const code = (document.getElementById('resetCodeInput')?.value || '').trim();
  const newPassword = document.getElementById('resetNewPasswordInput')?.value;
  const confirmPassword = document.getElementById('resetNewPasswordConfirm')?.value;
  const btn = document.getElementById('btnConfirmReset');

  if (!email || !code || !newPassword) {
    showToast('Veuillez renseigner tous les champs.');
    return;
  }

  if (newPassword !== confirmPassword) {
    showToast('Les deux mots de passe ne correspondent pas.');
    return;
  }

  if (newPassword.length < 6) {
    showToast('Le mot de passe doit comporter au moins 6 caractères.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Modification...';
  }

  try {
    const res = await fetch('/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, newPassword })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Code invalide ou expiré.');
      return;
    }

    showToast(data.message || 'Mot de passe modifié avec succès !');
    closeForgotPasswordModal();

    if (data.token && data.user) {
      AUTH.setAuth(data.token, data.user);
      renderProfileView();
      switchTab('profil');
    }
  } catch (err) {
    showToast('Erreur de communication avec le serveur.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Changer mon mot de passe';
    }
  }
}

// ==================== CGU CONTROLLER ====================
function openCguModal() {
  navigateToTab('cgu');
}

function closeCguModal() {
  navigateToTab('accueil');
}

// ==================== MENTIONS LÉGALES & INFORMATIONS ÉDITEUR ====================
function openMentionsLegalesModal() {
  navigateToTab('mentions-legales');
}

function closeMentionsLegalesModal() {
  navigateToTab('accueil');
}

// ==================== POLITIQUE DE CONFIDENTIALITÉ & RGPD ====================
function openPrivacyModal() {
  navigateToTab('confidentialite');
}

function closePrivacyModal() {
  navigateToTab('accueil');
}

// ==================== POLITIQUE DE PLAINTES & DMCA ====================
function openComplaintsModal() {
  navigateToTab('reclamations');
}

function closeComplaintsModal() {
  navigateToTab('accueil');
}

// ==================== FORMULAIRE DE SIGNALEMENT DE CONTENU (DMCA / TAKEDOWN) ====================
function openReportModal(videoInfo = null) {
  navigateToTab('signaler');
  const urlInput = document.getElementById('reportVideoUrl');
  const nameInput = document.getElementById('reportFullName');
  const emailInput = document.getElementById('reportEmail');

  if (videoInfo) {
    if (urlInput) urlInput.value = `${window.location.origin}/video/${videoInfo.id}`;
  }

  if (AUTH.isLoggedIn()) {
    if (nameInput && !nameInput.value) nameInput.value = AUTH.user.username;
    if (emailInput && !emailInput.value) emailInput.value = AUTH.user.email;
  }
}

function openReportModalFromCurrentVideo() {
  if (!currentPlayingVideo) return;
  openReportModal(currentPlayingVideo);
}

function closeReportModal() {
  navigateToTab('accueil');
}

async function handleSendReport(e) {
  e.preventDefault();
  const btnSubmit = document.getElementById('btnSubmitReport');
  const fullName = document.getElementById('reportFullName').value.trim();
  const email = document.getElementById('reportEmail').value.trim();
  const videoUrl = document.getElementById('reportVideoUrl').value.trim();
  const reason = document.getElementById('reportReason').value;
  const details = document.getElementById('reportDetails').value.trim();
  const signature = document.getElementById('reportSignature').value.trim();

  if (!fullName || !email || !videoUrl || !reason || !signature) {
    showToast('Veuillez remplir tous les champs obligatoires (*).');
    return;
  }

  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.textContent = 'Transmission en cours...';
  }

  try {
    const res = await fetch('/api/reports/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName,
        email,
        videoUrl,
        videoTitle: currentPlayingVideo ? currentPlayingVideo.title : '',
        reason,
        details,
        signature
      })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast('' + (data.error || 'Erreur lors de la transmission du signalement'));
      return;
    }

    showToast('Signalement enregistré. Traitement d\'urgence sous 24h à 48h.');
    document.getElementById('reportAbuseForm').reset();
    if (typeof autoFillUserCredentials === 'function') autoFillUserCredentials();
    closeReportModal();
  } catch (err) {
    showToast('Erreur de communication.');
  } finally {
    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.textContent = 'Transmettre le Signalement d\'Urgence';
    }
  }
}

// ==================== POLITIQUE CSAM & PROTECTION DES MINEURS ====================
function openCsamModal() {
  navigateToTab('protection-mineurs');
}

function closeCsamModal() {
  navigateToTab('accueil');
}

// ==================== FAQ ACCORDION ====================
async function loadFaqs() {
  try {
    const res = await fetch('/api/faq');
    const data = await res.json();
    const accordion = document.getElementById('faqAccordion');
    if (!accordion) return;

    accordion.innerHTML = (data.faqs || []).map((f, idx) => `
      <div class="faq-item ${idx === 0 ? 'active' : ''}" id="faqItem-${f.id}">
        <div class="faq-question" onclick="toggleFaq('${f.id}')">
          <span>${f.question}</span>
          <span class="faq-arrow">▼</span>
        </div>
        <div class="faq-answer" style="${idx === 0 ? 'max-height: 200px;' : ''}">
          <div class="faq-answer-inner">${f.answer}</div>
        </div>
      </div>
    `).join('');
  } catch (err) {
    console.error('Error loading FAQ', err);
  }
}

function toggleFaq(id) {
  const item = document.getElementById(`faqItem-${id}`);
  if (!item) return;

  const isActive = item.classList.contains('active');
  const answer = item.querySelector('.faq-answer');

  if (isActive) {
    item.classList.remove('active');
    answer.style.maxHeight = '0px';
  } else {
    item.classList.add('active');
    answer.style.maxHeight = answer.scrollHeight + 30 + 'px';
  }
}

// Toast System
let toastTimer = null;
function showToast(msg) {
  const toast = document.getElementById('toastNotification');
  if (!toast) return;

  toast.textContent = msg;
  toast.classList.remove('hidden');

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 3200);
}

// Adult Warning / Age Gate Handler (Valable 1 heure)
function acceptAdultWarning() {
  const ONE_HOUR_MS = 60 * 60 * 1000; // 1 heure
  try {
    localStorage.setItem('videohub_age_verified_until', (Date.now() + ONE_HOUR_MS).toString());
  } catch (e) {}

  document.documentElement.classList.add('age-verified');

  const overlay = document.getElementById('adultWarningOverlay');
  if (overlay) {
    overlay.classList.add('dismissed');
    setTimeout(() => {
      overlay.style.display = 'none';
    }, 350);
  }
  bootstrapVerifiedApp();
  scheduleNewsletterPopup();
}

let newsletterPopupTimer = null;
function scheduleNewsletterPopup() {
  try {
    if (window.location.pathname.startsWith('/admin')) return;
    if (typeof AUTH !== 'undefined' && AUTH.isLoggedIn && AUTH.isLoggedIn()) return;
    if (localStorage.getItem('rdq_newsletter_subscribed') === '1') return;
    const dismissedUntil = parseInt(localStorage.getItem('rdq_newsletter_dismissed_until') || '0', 10);
    if (dismissedUntil && Date.now() < dismissedUntil) return;
  } catch (e) {}

  clearTimeout(newsletterPopupTimer);
  newsletterPopupTimer = setTimeout(() => {
    openNewsletterPopup();
  }, 6000);
}
window.scheduleNewsletterPopup = scheduleNewsletterPopup;

function openNewsletterPopup() {
  const modal = document.getElementById('newsletterPopupModal');
  if (!modal) return;
  modal.classList.remove('hidden');
}
window.openNewsletterPopup = openNewsletterPopup;

function dismissNewsletterPopup(e) {
  if (e && e.target && e.target !== e.currentTarget) return;
  const modal = document.getElementById('newsletterPopupModal');
  if (modal) modal.classList.add('hidden');
  try {
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    localStorage.setItem('rdq_newsletter_dismissed_until', (Date.now() + SEVEN_DAYS_MS).toString());
  } catch (err) {}
}
window.dismissNewsletterPopup = dismissNewsletterPopup;

async function handleNewsletterSubscribe(e) {
  e.preventDefault();
  const input = document.getElementById('newsletterEmailInput');
  const btn = document.getElementById('btnNewsletterSubmit');
  const email = input ? input.value.trim() : '';
  if (!email) return;

  const origText = btn ? btn.textContent : 'M\'inscrire gratuitement';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Inscription...';
  }
  try {
    const res = await fetch('/api/newsletter/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de l\'inscription.');
      return;
    }
    try {
      localStorage.setItem('rdq_newsletter_subscribed', '1');
    } catch (err) {}
    const modal = document.getElementById('newsletterPopupModal');
    if (modal) modal.classList.add('hidden');
    showToast(data.message || 'Inscription confirmée !');
  } catch (err) {
    showToast('Erreur de connexion au serveur.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }
}
window.handleNewsletterSubscribe = handleNewsletterSubscribe;

// ==================== ADMIN NEWSLETTER SUBSCRIBERS ====================
let adminNewsletterSubscribersCache = [];

async function loadAdminNewsletterSubscribers() {
  if (!AUTH || !AUTH.isAdmin()) return;
  const listEl = document.getElementById('adminNewsletterList');
  const countEl = document.getElementById('adminNewsletterCount');
  if (!listEl) return;

  try {
    const res = await fetch('/api/admin/newsletter', {
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    const subs = Array.isArray(data.subscribers) ? data.subscribers : [];
    adminNewsletterSubscribersCache = subs;
    if (countEl) countEl.textContent = `(${subs.length})`;

    if (subs.length === 0) {
      listEl.innerHTML = '<p style="color:var(--text-muted);font-size:0.84rem;margin:0;">Aucun abonné newsletter pour le moment.</p>';
      return;
    }

    listEl.innerHTML = subs.map(s => {
      const dateStr = s.createdAt ? new Date(s.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 12px;border-radius:8px;background:rgba(255,255,255,0.03);border:1px solid var(--border-color);">
          <span style="font-size:0.88rem;font-weight:600;color:var(--text-main);">${escapeHtml(s.email || '')}</span>
          <span style="font-size:0.76rem;color:var(--text-muted);">Inscrit le ${escapeHtml(dateStr)}</span>
        </div>
      `;
    }).join('');
  } catch (err) {
    listEl.innerHTML = '<p style="color:#ef4444;font-size:0.84rem;margin:0;">Impossible de charger la liste des abonnés.</p>';
  }
}
window.loadAdminNewsletterSubscribers = loadAdminNewsletterSubscribers;

function copyAdminNewsletterEmails() {
  if (!adminNewsletterSubscribersCache.length) {
    showToast('Aucun e-mail à copier.');
    return;
  }
  const text = adminNewsletterSubscribersCache.map(s => s.email).filter(Boolean).join('\n');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast(`${adminNewsletterSubscribersCache.length} e-mail(s) copié(s) !`)).catch(() => showToast('Copie impossible.'));
  }
}
window.copyAdminNewsletterEmails = copyAdminNewsletterEmails;

// ==================== VIDEO ENGAGEMENT POPUP (NOTE /5, COMMENTAIRE, PARTAGE) ====================
let videoEngagementPopupTimer = null;

function scheduleVideoEngagementPopup() {
  if (videoEngagementPopupTimer) {
    clearTimeout(videoEngagementPopupTimer);
    videoEngagementPopupTimer = null;
  }
  try {
    if (sessionStorage.getItem('rdq_video_engage_shown') === '1') return;
    if (!localStorage.getItem('rdq_age_verified')) return;
  } catch (e) {}

  videoEngagementPopupTimer = setTimeout(() => {
    const watchTab = document.getElementById('tab-watch');
    const newsletterModal = document.getElementById('newsletterPopupModal');
    const ageGate = document.getElementById('ageGateOverlay');
    if (!watchTab || !watchTab.classList.contains('active')) return;
    if (newsletterModal && !newsletterModal.classList.contains('hidden')) return;
    if (ageGate && !ageGate.classList.contains('hidden')) return;
    openVideoEngagementPopup();
  }, 2500);
}
window.scheduleVideoEngagementPopup = scheduleVideoEngagementPopup;

function openVideoEngagementPopup() {
  const modal = document.getElementById('videoEngagementPopupModal');
  if (!modal) return;
  modal.classList.remove('hidden');
  try {
    sessionStorage.setItem('rdq_video_engage_shown', '1');
  } catch (e) {}
}
window.openVideoEngagementPopup = openVideoEngagementPopup;

function dismissVideoEngagementPopup(e) {
  if (e && e.target && e.target !== e.currentTarget) return;
  const modal = document.getElementById('videoEngagementPopupModal');
  if (modal) modal.classList.add('hidden');
}
window.dismissVideoEngagementPopup = dismissVideoEngagementPopup;

function rateFromEngagementPopup(stars) {
  dismissVideoEngagementPopup();
  if (typeof rateCurrentVideo === 'function') {
    rateCurrentVideo(stars);
  }
}
window.rateFromEngagementPopup = rateFromEngagementPopup;

function focusCommentFromEngagementPopup() {
  dismissVideoEngagementPopup();
  const commentInput = document.getElementById('commentInput') || document.getElementById('videoCommentsSection');
  if (commentInput) {
    commentInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof commentInput.focus === 'function') {
      setTimeout(() => commentInput.focus(), 350);
    }
  }
}
window.focusCommentFromEngagementPopup = focusCommentFromEngagementPopup;

function shareFromEngagementPopup() {
  dismissVideoEngagementPopup();
  if (typeof shareCurrentVideo === 'function') {
    shareCurrentVideo();
  }
}
window.shareFromEngagementPopup = shareFromEngagementPopup;

// ==================== CONTACT FORM HANDLERS ====================
function openContactModal() {
  navigateToTab('contact');

  // Pre-fill user info if logged in
  if (AUTH && AUTH.user) {
    const nameInput = document.getElementById('contactName');
    const emailInput = document.getElementById('contactEmail');
    if (nameInput && !nameInput.value) nameInput.value = AUTH.user.username || '';
    if (emailInput && !emailInput.value) emailInput.value = AUTH.user.email || '';
  }
}

function closeContactModal() {
  navigateToTab('accueil');
}

function handleContactSubjectChange(selectEl) {
  const customInput = document.getElementById('contactSubjectCustom');
  const hiddenSubject = document.getElementById('contactSubject');
  if (!selectEl) return;
  if (selectEl.value === 'Autre demande') {
    if (customInput) {
      customInput.classList.remove('hidden');
      customInput.focus();
    }
    if (hiddenSubject) hiddenSubject.value = customInput?.value || '';
  } else {
    if (customInput) {
      customInput.classList.add('hidden');
    }
    if (hiddenSubject) hiddenSubject.value = selectEl.value;
  }
}

async function handleSendContact(e) {
  if (e) e.preventDefault();
  const name = (document.getElementById('contactName')?.value || '').trim();
  const email = (document.getElementById('contactEmail')?.value || '').trim();
  const selectSubject = document.getElementById('contactSubjectSelect');
  const customInput = document.getElementById('contactSubjectCustom');
  let subject = '';
  if (selectSubject) {
    if (selectSubject.value === 'Autre demande') {
      subject = (customInput?.value || '').trim() || 'Autre demande';
    } else {
      subject = (selectSubject.value || '').trim();
    }
  } else {
    subject = (document.getElementById('contactSubject')?.value || '').trim();
  }
  const message = (document.getElementById('contactMessage')?.value || '').trim();
  const btnSubmit = document.getElementById('btnSubmitContact');

  if (!name || !email || !subject || !message) {
    showToast('Veuillez renseigner tous les champs obligatoires (*).');
    return;
  }

  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.textContent = 'Envoi en cours...';
  }

  try {
    const res = await fetch('/api/contact/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, subject, message })
    });

    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de l\'envoi du message');
      if (btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.textContent = 'Envoyer le message';
      }
      return;
    }

    showToast(data.message || 'Votre message a été envoyé avec succès !');
    const form = document.getElementById('contactForm');
    if (form) form.reset();
    if (typeof autoFillUserCredentials === 'function') autoFillUserCredentials();
    closeContactModal();
  } catch (err) {
    showToast('Erreur de communication avec le serveur.');
  } finally {
    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.textContent = 'Envoyer le message';
    }
  }
}

// ==================== PASSWORD VISIBILITY TOGGLE ====================
function togglePasswordVisibility(inputId, btnEl) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const isPass = input.type === 'password';
  input.type = isPass ? 'text' : 'password';

  if (btnEl) {
    if (isPass) {
      // Eye-off (currently visible, click to hide)
      btnEl.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;
      btnEl.title = "Masquer le mot de passe";
    } else {
      // Eye (currently hidden, click to show)
      btnEl.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
      btnEl.title = "Afficher le mot de passe";
    }
  }
}




// --- WAVE 2 FEATURES ---

// FAVORITES LOGIC
async function toggleFavorite(videoId) {
  if (!AUTH.isLoggedIn()) {
    showToast('Connectez-vous pour ajouter cette vidéo à vos favoris.');
    if (typeof closeVideoModal === 'function') closeVideoModal();
    if (typeof switchTab === 'function') switchTab('profil');
    return;
  }
  try {
    const res = await fetch(`/api/user/favorites/${videoId}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Erreur.'); return; }
    
    if (!AUTH.user.favorites) AUTH.user.favorites = [];
    if (data.added) {
      if (!AUTH.user.favorites.includes(videoId)) AUTH.user.favorites.push(videoId);
      showToast('Ajout aux favoris.');
    } else {
      AUTH.user.favorites = AUTH.user.favorites.filter(id => id !== videoId);
      showToast('Retiré des favoris.');
    }
    
    updateFavoriteButtonsUI(videoId, data.added);
  } catch(e) {
    showToast('Erreur de communication.');
  }
}

function isFavorite(videoId) {
  return AUTH.isLoggedIn() && AUTH.user.favorites && AUTH.user.favorites.includes(videoId);
}

function updateFavoriteButtonsUI(videoId, isFav) {
  document.querySelectorAll(`[data-fav-btn="${videoId}"]`).forEach(btn => {
    btn.classList.toggle('active', isFav);
    if (btn.id === 'modalFavBtn') {
      btn.innerHTML = `
        <svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="${isFav ? '#ef4444' : 'none'}" stroke="${isFav ? '#ef4444' : 'currentColor'}" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
        <span class="action-text">${isFav ? 'Enregistré' : 'Favori'}</span>
      `;
    } else {
      btn.innerHTML = `
        <svg viewBox="0 0 24 24" width="15" height="15" fill="${isFav ? '#ef4444' : 'none'}" stroke="${isFav ? '#ef4444' : 'currentColor'}" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
      `;
    }
    btn.title = isFav ? 'Retirer des favoris' : 'Ajouter aux favoris';
  });
}

async function loadAndShowFavorites() {
  if (!AUTH.isLoggedIn()) return;
  try {
    const res = await fetch('/api/user/favorites', {
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) return;
    if (AUTH.user) AUTH.user.favorites = data.favorites || [];
    renderProfileFavorites(data.videos || []);
  } catch(e) {}
}

function renderProfileFavorites(videos) {
  const container = document.getElementById('profileFavoritesGrid');
  if (!container) return;
  if (!videos || videos.length === 0) {
    container.innerHTML = '<p style="color:var(--text-muted);text-align:center;padding:20px;">Aucune vidéo dans vos favoris.</p>';
    return;
  }
  container.innerHTML = videos.map(v => renderVideoCard(v)).join('');
}

// CREATOR DASHBOARD LOGIC
async function loadCreatorDashboard() {
  if (!AUTH.isLoggedIn()) return;
  const container = document.getElementById('creatorDashboardContent');
  if (!container) return;

  try {
    const res = await fetch(`/api/users/${encodeURIComponent(AUTH.user.id)}/profile`, {
      headers: AUTH.token ? { 'Authorization': `Bearer ${AUTH.token}` } : {}
    });
    if (!res.ok) return;
    const profile = await res.json();

    const videos = profile.videos || [];
    const totalViews = profile.totalViews || 0;
    const avgRating = typeof profile.avgRating === 'number' ? profile.avgRating : 5.0;

    container.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;margin-bottom:20px;">
        <div style="background:var(--bg-subtle);border:1px solid var(--border-color);border-radius:10px;padding:14px;text-align:center;">
          <div style="font-size:1.4rem;font-weight:800;color:var(--primary);">${videos.length}</div>
          <div style="font-size:0.72rem;color:var(--text-muted);font-weight:600;text-transform:uppercase;margin-top:4px;">Vidéos publiées</div>
        </div>
        <div style="background:var(--bg-subtle);border:1px solid var(--border-color);border-radius:10px;padding:14px;text-align:center;">
          <div style="font-size:1.4rem;font-weight:800;color:var(--text-main);">${totalViews.toLocaleString()}</div>
          <div style="font-size:0.72rem;color:var(--text-muted);font-weight:600;text-transform:uppercase;margin-top:4px;">Vues totales</div>
        </div>
        <div style="background:var(--bg-subtle);border:1px solid var(--border-color);border-radius:10px;padding:14px;text-align:center;">
          <div style="font-size:1.4rem;font-weight:800;color:#f59e0b;">${avgRating.toFixed(1)} / 5</div>
          <div style="font-size:0.72rem;color:var(--text-muted);font-weight:600;text-transform:uppercase;margin-top:4px;">Note moyenne</div>
        </div>
      </div>
      <h4 style="font-size:0.9rem;font-weight:700;margin:0 0 10px;">Mes vidéos</h4>
      ${videos.length === 0 
        ? '<p style="color:var(--text-muted);font-size:0.85rem;">Aucune vidéo publiée.</p>'
        : `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;max-height:260px;overflow-y:auto;">${videos.map(v => `
          <div style="cursor:pointer;border-radius:8px;overflow:hidden;background:var(--bg-subtle);border:1px solid var(--border-color);" onclick="openVideoPlayerModal('${escapeHtml(v.id)}')">
            <img src="${escapeHtml(v.thumbnail || 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=300')}" style="width:100%;height:75px;object-fit:cover;display:block;">
            <div style="padding:6px 8px;">
              <div style="font-size:0.75rem;font-weight:700;color:var(--text-main);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(v.title)}</div>
              <div style="font-size:0.68rem;color:var(--text-muted);">${(v.views||0).toLocaleString()} vues${v.ratingCount && v.ratingCount > 0 && typeof v.rating === 'number' ? ` · Note ${v.rating.toFixed(1)}/5` : ''}</div>
            </div>
          </div>
        `).join('')}</div>`
      }
    `;
  } catch(e) {
    container.innerHTML = '<p style="color:var(--text-muted);">Erreur de chargement.</p>';
  }
}

// NOTIFICATIONS LOGIC
let notificationPanelOpen = false;

async function loadNotifications() {
  if (!AUTH.isLoggedIn()) return;
  const wrapper = document.getElementById('notifBellWrapper');
  if (wrapper) wrapper.classList.remove('hidden');
  
  try {
    const res = await fetch('/api/user/notifications', {
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    
    const badge = document.getElementById('notifBadge');
    if (badge) {
      if (data.unreadCount > 0) {
        badge.textContent = data.unreadCount > 9 ? '9+' : data.unreadCount;
        badge.classList.remove('hidden');
        badge.style.display = 'flex';
      } else {
        badge.classList.add('hidden');
        badge.style.display = 'none';
      }
    }
    
    renderNotifications(data.notifications || []);
  } catch(e) {}
}

function renderNotifications(notifications) {
  const list = document.getElementById('notificationList');
  if (!list) return;
  if (!notifications || notifications.length === 0) {
    list.innerHTML = '<p style="color:var(--text-muted);text-align:center;padding:20px;font-size:0.85rem;">Aucune notification.</p>';
    return;
  }
  list.innerHTML = notifications.map(n => `
    <div data-nid="${escapeHtml(n.id)}" data-link="${escapeHtml(n.link || '')}" onclick="handleNotifClick(this.dataset.nid, this.dataset.link)" style="padding:10px 16px;cursor:pointer;border-bottom:1px solid var(--border-color);background:${n.read ? 'transparent' : 'rgba(249,115,22,0.06)'};transition:background 0.2s;">
      <div style="font-size:0.82rem;color:var(--text-main);font-weight:${n.read ? '400' : '600'};">${escapeHtml(n.message)}</div>
      <div style="font-size:0.72rem;color:var(--text-muted);margin-top:3px;">${new Date(n.createdAt).toLocaleDateString('fr-FR', {day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</div>
    </div>
  `).join('');
}

async function handleNotifClick(notifId, link) {
  try {
    await fetch(`/api/user/notifications/${notifId}/read`, {
      method: 'PUT',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
  } catch(e) {}
  closeNotificationPanel();
  if (link) {
    const urlParams = new URLSearchParams(link.split('?')[1] || '');
    const videoId = urlParams.get('video');
    if (videoId) openVideoPlayerModal(videoId);
  }
  loadNotifications();
}

function toggleNotificationPanel() {
  const panel = document.getElementById('notificationPanel');
  if (!panel) return;
  notificationPanelOpen = !notificationPanelOpen;
  if (notificationPanelOpen) {
    panel.classList.remove('hidden');
    loadNotifications();
  } else {
    panel.classList.add('hidden');
  }
}

function closeNotificationPanel() {
  const panel = document.getElementById('notificationPanel');
  if (panel) panel.classList.add('hidden');
  notificationPanelOpen = false;
}

async function markAllNotificationsRead() {
  if (!AUTH.isLoggedIn()) return;
  try {
    await fetch('/api/user/notifications/read-all', {
      method: 'PUT',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    loadNotifications();
    showToast('Toutes les notifications marquées comme lues.');
  } catch(e) {}
}

// Close search suggestions on pointerdown or click anywhere outside the search container
document.addEventListener('pointerdown', (e) => {
  const searchBox = document.querySelector('.search-box-wrap');
  if (searchBox && !searchBox.contains(e.target)) {
    closeSearchSuggestions();
  }
});

document.addEventListener('click', (e) => {
  const panel = document.getElementById('notificationPanel');
  const bell = document.getElementById('notifBellBtn');
  if (panel && bell && !panel.contains(e.target) && !bell.contains(e.target)) {
    closeNotificationPanel();
  }

  const searchBox = document.querySelector('.search-box-wrap');
  if (searchBox && !searchBox.contains(e.target)) {
    closeSearchSuggestions();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeSearchSuggestions();
  }
});

window.addEventListener('scroll', () => {
  closeSearchSuggestions();
}, { passive: true });

// Periodic notification check & initial load
setInterval(() => {
  if (AUTH && AUTH.isLoggedIn()) {
    loadNotifications();
  }
}, 120000);

setTimeout(() => {
  if (AUTH && AUTH.isLoggedIn()) {
    loadNotifications();
  }
}, 2000);

// ============================================================
// CONSENTEMENT DES COOKIES
// ============================================================
const COOKIE_CONSENT_ENABLED = false; // Réactiver lorsque des cookies pub/analytics tiers seront ajoutés
function initCookieConsent() {
  const banner = document.getElementById('cookieConsentBanner');
  if (!banner) return;
  if (!COOKIE_CONSENT_ENABLED) {
    banner.classList.add('hidden');
    return;
  }
  const choice = localStorage.getItem('vh_cookie_consent');
  if (!choice) {
    // Afficher avec un léger délai pour ne pas être intrusif
    setTimeout(() => banner.classList.remove('hidden'), 1200);
  }
}

function acceptCookies() {
  localStorage.setItem('vh_cookie_consent', 'accepted');
  const banner = document.getElementById('cookieConsentBanner');
  if (banner) banner.classList.add('hidden');
}

function refuseCookies() {
  localStorage.setItem('vh_cookie_consent', 'refused');
  const banner = document.getElementById('cookieConsentBanner');
  if (banner) banner.classList.add('hidden');
}

// Initialiser le bandeau au chargement
document.addEventListener('DOMContentLoaded', () => {
  initCookieConsent();
  if (document.documentElement.classList.contains('age-verified')) {
    scheduleNewsletterPopup();
  }
});

// ============================================================
// SIDEBAR : SYNC BOUTONS LOGOUT / LOGIN
// ============================================================
function updateSidebarAuthButtons() {
  const logoutBtn = document.getElementById('sideNavLogout');
  const loginBtn  = document.getElementById('sideNavLogin');
  if (!logoutBtn || !loginBtn) return;

  if (AUTH && AUTH.isLoggedIn()) {
    logoutBtn.classList.remove('hidden');
    loginBtn.classList.add('hidden');
  } else {
    logoutBtn.classList.add('hidden');
    loginBtn.classList.remove('hidden');
  }
}

// ============================================================
// ADMIN : MODIFICATION DES TAGS DES VIDÉOS (MAX 5 TAGS)
// ============================================================
let currentAdminEditingVideo = null;

async function openAdminEditTagsModal(videoId) {
  if (!AUTH.isAdmin()) {
    showToast('Accès administrateur requis.');
    return;
  }

  // Find video in current lists or fetch
  let video = (window.allVideosList || []).find(v => v.id === videoId);
  if (!video) {
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}`);
      if (res.ok) {
        const data = await res.json();
        video = data.video || data;
      }
    } catch (e) {}
  }

  if (!video) {
    showToast('Vidéo introuvable.');
    return;
  }

  currentAdminEditingVideo = video;
  const modal = document.getElementById('adminEditTagsModal');
  const idInput = document.getElementById('adminEditTagsVideoId');
  const titleEl = document.getElementById('adminEditTagsVideoTitle');
  const searchInput = document.getElementById('adminEditTagsSearchInput');
  const container = document.getElementById('adminEditTagsMultiSelect');

  if (idInput) idInput.value = video.id;
  if (titleEl) titleEl.textContent = `Vidéo : "${video.title}"`;
  if (searchInput) searchInput.value = '';

  const currentCats = Array.isArray(video.categories) ? video.categories : (video.category ? [video.category] : []);
  const availableCats = (window.allCategoriesList || []).filter(c => c.id !== 'all');

  if (container) {
    container.innerHTML = availableCats.map(cat => {
      const isChecked = isCatSelected(cat, currentCats);
      return `
        <label class="multi-cat-item ${isChecked ? 'selected' : ''}" id="adminEditTag_label_${cat.id}">
          <input type="checkbox" value="${cat.id}" ${isChecked ? 'checked' : ''} onchange="toggleCatCheckboxStyle(this, 'adminEditTag')">
          <span>${escapeHtml(cat.name)}</span>
        </label>
      `;
    }).join('');
  }

  updateCategorySelectionCounter('adminEditTag');

  if (modal) {
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
}

function closeAdminEditTagsModal(e) {
  if (e && e.target && e.target !== e.currentTarget && !e.target.classList.contains('modal-close-btn')) {
    return;
  }
  const modal = document.getElementById('adminEditTagsModal');
  if (modal) {
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }
}

function filterAdminEditTags(query) {
  const term = (query || '').trim().toLowerCase();
  const container = document.getElementById('adminEditTagsMultiSelect');
  if (!container) return;
  const items = container.querySelectorAll('.multi-cat-item');
  items.forEach(item => {
    const text = (item.textContent || '').toLowerCase();
    const checkbox = item.querySelector('input[type="checkbox"]');
    if (!term || text.includes(term) || (checkbox && checkbox.checked)) {
      item.style.display = '';
    } else {
      item.style.display = 'none';
    }
  });
}

async function handleSaveAdminVideoTags(e) {
  if (e) e.preventDefault();
  const videoId = document.getElementById('adminEditTagsVideoId')?.value;
  const container = document.getElementById('adminEditTagsMultiSelect');
  const btn = document.getElementById('btnSaveAdminTags');

  if (!videoId || !container) return;

  const checkedBoxes = container.querySelectorAll('input[type="checkbox"]:checked');
  if (checkedBoxes.length > 5) {
    showToast('Vous pouvez sélectionner jusqu\'à 5 tags maximum.');
    return;
  }

  const tags = Array.from(checkedBoxes).map(cb => cb.value);

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Enregistrement...';
  }

  try {
    const res = await fetch(`/api/admin/videos/${encodeURIComponent(videoId)}/tags`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: JSON.stringify({ tags })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur lors de la modification des tags.');
      return;
    }

    showToast('Tags mis à jour avec succès.');
    closeAdminEditTagsModal();

    // Refresh video lists
    if (typeof loadAdminVideos === 'function') await loadAdminVideos();
    if (typeof loadAdminOnlineVideos === 'function') await loadAdminOnlineVideos();
    if (typeof loadVideos === 'function') await loadVideos();
  } catch (err) {
    console.error('Error updating video tags', err);
    showToast('Erreur de communication.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Enregistrer les tags';
    }
  }
}


// ==================== D11: DEDICATED REGIONAL SEO PAGES & BANNER ====================
const SEO_REGIONS_CLIENT = [
  { slug: 'ile-de-france', name: 'Île-de-France', cities: 'Paris, Boulogne-Billancourt, Saint-Denis, Nanterre, Versailles, Créteil' },
  { slug: 'auvergne-rhone-alpes', name: 'Auvergne-Rhône-Alpes', cities: 'Lyon, Grenoble, Saint-Étienne, Clermont-Ferrand, Annecy, Chambéry' },
  { slug: 'provence-alpes-cote-dazur', name: "Provence-Alpes-Côte d'Azur", cities: 'Marseille, Nice, Toulon, Aix-en-Provence, Avignon, Cannes' },
  { slug: 'occitanie', name: 'Occitanie', cities: 'Toulouse, Montpellier, Nîmes, Perpignan, Béziers, Montauban' },
  { slug: 'nouvelle-aquitaine', name: 'Nouvelle-Aquitaine', cities: 'Bordeaux, Limoges, Poitiers, Pau, La Rochelle, Bayonne' },
  { slug: 'hauts-de-france', name: 'Hauts-de-France', cities: 'Lille, Amiens, Roubaix, Tourcoing, Dunkerque, Calais' },
  { slug: 'grand-est', name: 'Grand Est', cities: 'Strasbourg, Reims, Metz, Mulhouse, Nancy, Colmar' },
  { slug: 'bretagne', name: 'Bretagne', cities: 'Rennes, Brest, Quimper, Lorient, Vannes, Saint-Malo' },
  { slug: 'normandie', name: 'Normandie', cities: 'Rouen, Le Havre, Caen, Cherbourg, Évreux, Dieppe' },
  { slug: 'pays-de-la-loire', name: 'Pays de la Loire', cities: 'Nantes, Angers, Le Mans, Saint-Nazaire, La Roche-sur-Yon' },
  { slug: 'bourgogne-franche-comte', name: 'Bourgogne-Franche-Comté', cities: 'Dijon, Besançon, Belfort, Chalon-sur-Saône, Auxerre' },
  { slug: 'centre-val-de-loire', name: 'Centre-Val de Loire', cities: 'Tours, Orléans, Bourges, Blois, Chartres' },
  { slug: 'corse', name: 'Corse', cities: 'Ajaccio, Bastia, Porto-Vecchio, Corte, Calvi' },
  { slug: 'guadeloupe', name: 'Guadeloupe', cities: 'Pointe-à-Pitre, Les Abymes, Baie-Mahault, Le Gosier' },
  { slug: 'martinique', name: 'Martinique', cities: 'Fort-de-France, Le Lamentin, Schoelcher, Le Robert' },
  { slug: 'guyane', name: 'Guyane', cities: 'Cayenne, Saint-Laurent-du-Maroni, Kourou, Matoury' },
  { slug: 'la-reunion', name: 'La Réunion', cities: 'Saint-Denis, Saint-Paul, Saint-Pierre, Le Tampon' }
];

function renderSeoBanner({ badge, title, description, cities }) {
  const banner = document.getElementById('seoRegionCatBanner');
  if (!banner) return;
  banner.innerHTML = `
    <div class="seo-editorial-top">
      <div>
        <span class="seo-editorial-badge">${escapeHtml(badge || 'SÉLECTION')}</span>
        <h2 class="seo-editorial-title">${escapeHtml(title || '')}</h2>
        <p class="seo-editorial-desc">${escapeHtml(description || '')}</p>
        ${cities ? `<p class="seo-editorial-cities">Villes couvertes : ${escapeHtml(cities)}</p>` : ''}
      </div>
      <button type="button" class="btn btn-sm btn-secondary" onclick="clearSeoRegionView()">Voir toute la France</button>
    </div>
  `;
  banner.classList.remove('hidden');
}
window.renderSeoBanner = renderSeoBanner;

function hideSeoBanner() {
  const banner = document.getElementById('seoRegionCatBanner');
  if (banner) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
  }
}
window.hideSeoBanner = hideSeoBanner;

function clearSeoRegionView() {
  hideSeoBanner();
  const regSelect = document.getElementById('filterRegion');
  if (regSelect) regSelect.value = '';
  activeCategory = 'all';
  if (window.location.pathname !== '/') {
    window.history.pushState({ tab: 'accueil' }, '', '/');
  }
  document.title = 'Rêve de Q — Vidéos Porno Amateur & Sexe Gratuit (18+)';
  loadVideos('all');
}
window.clearSeoRegionView = clearSeoRegionView;

function navigateToRegion(slug, pushUrl = true) {
  const cleanSlug = (slug || '').toLowerCase().replace(/_/g, '-');
  const region = SEO_REGIONS_CLIENT.find(r => r.slug === cleanSlug);
  if (!region) {
    switchTab('accueil', pushUrl);
    return;
  }

  switchTab('accueil', false);
  activeCategory = 'all';

  const regSelect = document.getElementById('filterRegion');
  if (regSelect) {
    regSelect.value = region.name;
  }

  if (pushUrl) {
    const targetUrl = `/region/${region.slug}`;
    if (window.location.pathname !== targetUrl) {
      window.history.pushState({ region: region.slug }, '', targetUrl);
    }
  }
  document.title = `Vidéos Porno Amateur ${region.name} (18+) | Rêve de Q`;

  renderSeoBanner({
    badge: 'RÉGION DE FRANCE',
    title: `Vidéos Porno Amateur en ${region.name}`,
    description: `Découvrez les vidéos de sexe amateur, sextapes et baise réelle tournées en ${region.name}, en streaming 100% gratuit et sans inscription sur Rêve de Q.`,
    cities: region.cities
  });

  loadVideos('all');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
window.navigateToRegion = navigateToRegion;

function navigateToRegionByName(regionName) {
  if (!regionName) return;
  const norm = normalizeSearchText(regionName);
  const found = SEO_REGIONS_CLIENT.find(r => normalizeSearchText(r.name) === norm || norm.includes(normalizeSearchText(r.name)));
  if (found) {
    navigateToRegion(found.slug, true);
  }
}
window.navigateToRegionByName = navigateToRegionByName;

const SEO_CITIES_CLIENT = [
  { slug: 'paris', name: 'Paris', dept: '75', regionSlug: 'ile-de-france', regionName: 'Île-de-France' },
  { slug: 'lyon', name: 'Lyon', dept: '69', regionSlug: 'auvergne-rhone-alpes', regionName: 'Auvergne-Rhône-Alpes' },
  { slug: 'marseille', name: 'Marseille', dept: '13', regionSlug: 'provence-alpes-cote-dazur', regionName: "Provence-Alpes-Côte d'Azur" },
  { slug: 'toulouse', name: 'Toulouse', dept: '31', regionSlug: 'occitanie', regionName: 'Occitanie' },
  { slug: 'nice', name: 'Nice', dept: '06', regionSlug: 'provence-alpes-cote-dazur', regionName: "Provence-Alpes-Côte d'Azur" },
  { slug: 'nantes', name: 'Nantes', dept: '44', regionSlug: 'pays-de-la-loire', regionName: 'Pays de la Loire' },
  { slug: 'montpellier', name: 'Montpellier', dept: '34', regionSlug: 'occitanie', regionName: 'Occitanie' },
  { slug: 'strasbourg', name: 'Strasbourg', dept: '67', regionSlug: 'grand-est', regionName: 'Grand Est' },
  { slug: 'bordeaux', name: 'Bordeaux', dept: '33', regionSlug: 'nouvelle-aquitaine', regionName: 'Nouvelle-Aquitaine' },
  { slug: 'lille', name: 'Lille', dept: '59', regionSlug: 'hauts-de-france', regionName: 'Hauts-de-France' },
  { slug: 'rennes', name: 'Rennes', dept: '35', regionSlug: 'bretagne', regionName: 'Bretagne' },
  { slug: 'reims', name: 'Reims', dept: '51', regionSlug: 'grand-est', regionName: 'Grand Est' },
  { slug: 'toulon', name: 'Toulon', dept: '83', regionSlug: 'provence-alpes-cote-dazur', regionName: "Provence-Alpes-Côte d'Azur" },
  { slug: 'saint-etienne', name: 'Saint-Étienne', dept: '42', regionSlug: 'auvergne-rhone-alpes', regionName: 'Auvergne-Rhône-Alpes' },
  { slug: 'le-havre', name: 'Le Havre', dept: '76', regionSlug: 'normandie', regionName: 'Normandie' },
  { slug: 'grenoble', name: 'Grenoble', dept: '38', regionSlug: 'auvergne-rhone-alpes', regionName: 'Auvergne-Rhône-Alpes' },
  { slug: 'dijon', name: 'Dijon', dept: '21', regionSlug: 'bourgogne-franche-comte', regionName: 'Bourgogne-Franche-Comté' },
  { slug: 'angers', name: 'Angers', dept: '49', regionSlug: 'pays-de-la-loire', regionName: 'Pays de la Loire' },
  { slug: 'nimes', name: 'Nîmes', dept: '30', regionSlug: 'occitanie', regionName: 'Occitanie' },
  { slug: 'villeurbanne', name: 'Villeurbanne', dept: '69', regionSlug: 'auvergne-rhone-alpes', regionName: 'Auvergne-Rhône-Alpes' },
  { slug: 'clermont-ferrand', name: 'Clermont-Ferrand', dept: '63', regionSlug: 'auvergne-rhone-alpes', regionName: 'Auvergne-Rhône-Alpes' },
  { slug: 'aix-en-provence', name: 'Aix-en-Provence', dept: '13', regionSlug: 'provence-alpes-cote-dazur', regionName: "Provence-Alpes-Côte d'Azur" },
  { slug: 'brest', name: 'Brest', dept: '29', regionSlug: 'bretagne', regionName: 'Bretagne' },
  { slug: 'tours', name: 'Tours', dept: '37', regionSlug: 'centre-val-de-loire', regionName: 'Centre-Val de Loire' },
  { slug: 'amiens', name: 'Amiens', dept: '80', regionSlug: 'hauts-de-france', regionName: 'Hauts-de-France' }
];

function navigateToCity(slug, pushUrl = true) {
  const cleanSlug = (slug || '').toLowerCase().replace(/_/g, '-');
  const city = SEO_CITIES_CLIENT.find(c => c.slug === cleanSlug);
  if (!city) {
    switchTab('accueil', pushUrl);
    return;
  }

  switchTab('accueil', false);
  activeCategory = 'all';

  const regSelect = document.getElementById('filterRegion');
  if (regSelect) {
    const matchOpt = Array.from(regSelect.options).find(opt =>
      normalizeSearchText(opt.value) === normalizeSearchText(city.regionName)
    );
    regSelect.value = matchOpt ? matchOpt.value : '';
  }

  if (pushUrl) {
    window.history.pushState({ city: city.slug }, '', `/ville/${encodeURIComponent(city.slug)}`);
  }
  document.title = `Vidéos Porno Amateur ${city.name} (${city.dept}) - Sexe Réel (18+) | Rêve de Q`;

  renderSeoBanner({
    badge: `VILLE DE FRANCE (${city.dept})`,
    title: `Vidéos Porno Amateur à ${city.name} (${city.dept})`,
    description: `Découvrez les vidéos de sexe amateur, sextapes et plans cul réels à ${city.name} en région ${city.regionName}, en streaming 100% gratuit sur Rêve de Q.`,
    cities: `${city.name} • ${city.regionName}`
  });

  loadVideos('all');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
window.navigateToCity = navigateToCity;

// ==================== A3: ANIMATED HOVER PREVIEW (BUNNY WEBP) ====================
function getBunnyPreviewUrl(v, thumbSrc) {
  if (!v) return '';
  if (v.bunnyVideoId) {
    return `https://vz-26486efc-bfb.b-cdn.net/${v.bunnyVideoId}/preview.webp`;
  }
  if (thumbSrc && typeof thumbSrc === 'string' && thumbSrc.includes('b-cdn.net') && thumbSrc.includes('/thumbnail.jpg')) {
    return thumbSrc.replace(/\/thumbnail\.jpg.*$/, '/preview.webp');
  }
  return '';
}

function startCardHoverPreview(cardEl) {
  if (!cardEl || window.matchMedia('(hover: none)').matches) return;
  const previewUrl = cardEl.getAttribute('data-preview-url');
  if (!previewUrl) return;
  const wrap = cardEl.querySelector('.video-thumbnail-wrap');
  if (!wrap) return;

  let img = wrap.querySelector('.video-hover-preview');
  if (!img) {
    img = document.createElement('img');
    img.className = 'video-hover-preview';
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    img.onerror = () => {
      img.remove();
      cardEl.removeAttribute('data-preview-url');
    };
    img.onload = () => {
      if (cardEl.matches(':hover')) {
        img.classList.add('is-visible');
      }
    };
    img.src = previewUrl;
    wrap.insertBefore(img, wrap.querySelector('.play-overlay-btn') || null);
  } else {
    img.classList.add('is-visible');
  }
}
window.startCardHoverPreview = startCardHoverPreview;

function stopCardHoverPreview(cardEl) {
  if (!cardEl) return;
  const img = cardEl.querySelector('.video-hover-preview');
  if (img) {
    img.classList.remove('is-visible');
  }
}
window.stopCardHoverPreview = stopCardHoverPreview;

// ==================== B5: WATCH HISTORY & PRIVATE PLAYLISTS ====================
const LOCAL_HISTORY_KEY = 'rdq_watch_history_v1';

async function recordWatchHistory(video) {
  if (!video || !video.id) return;
  try {
    let localIds = JSON.parse(localStorage.getItem(LOCAL_HISTORY_KEY) || '[]');
    if (!Array.isArray(localIds)) localIds = [];
    localIds = [video.id, ...localIds.filter(id => id !== video.id)].slice(0, 24);
    localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(localIds));
  } catch (e) {}

  if (typeof AUTH !== 'undefined' && AUTH.isLoggedIn() && AUTH.token) {
    try {
      await fetch(`/api/user/history/${encodeURIComponent(video.id)}`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${AUTH.token}` }
      });
    } catch (e) {}
  }
}
window.recordWatchHistory = recordWatchHistory;

async function loadProfileHistory() {
  const grid = document.getElementById('profileHistoryGrid');
  if (!grid) return;

  let videos = [];
  if (typeof AUTH !== 'undefined' && AUTH.isLoggedIn() && AUTH.token) {
    try {
      const res = await fetch('/api/user/history', {
        headers: { 'Authorization': `Bearer ${AUTH.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        videos = data.videos || [];
      }
    } catch (e) {}
  }

  if (videos.length === 0) {
    try {
      const localIds = JSON.parse(localStorage.getItem(LOCAL_HISTORY_KEY) || '[]');
      if (Array.isArray(localIds) && localIds.length > 0 && Array.isArray(allVideosList)) {
        const map = new Map(allVideosList.map(v => [v.id, v]));
        videos = localIds.map(id => map.get(id)).filter(Boolean);
      }
    } catch (e) {}
  }

  if (videos.length === 0) {
    grid.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;padding:8px 0;">Aucune vidéo regardée récemment.</p>';
    return;
  }
  grid.innerHTML = videos.slice(0, 12).map(v => renderVideoCard(v)).join('');
}
window.loadProfileHistory = loadProfileHistory;

async function clearWatchHistory() {
  try { localStorage.removeItem(LOCAL_HISTORY_KEY); } catch (e) {}
  if (typeof AUTH !== 'undefined' && AUTH.isLoggedIn() && AUTH.token) {
    try {
      await fetch('/api/user/history', {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${AUTH.token}` }
      });
    } catch (e) {}
  }
  showToast('Historique de visionnage effacé.');
  loadProfileHistory();
}
window.clearWatchHistory = clearWatchHistory;

let cachedUserPlaylists = [];
let currentPlaylistPickerVideoId = null;

async function loadProfilePlaylists() {
  const container = document.getElementById('profilePlaylistsContainer');
  if (!container) return;
  if (typeof AUTH === 'undefined' || !AUTH.isLoggedIn() || !AUTH.token) {
    container.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;">Connectez-vous pour gérer vos playlists privées.</p>';
    return;
  }

  try {
    const res = await fetch('/api/user/playlists', {
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    cachedUserPlaylists = data.playlists || [];

    if (cachedUserPlaylists.length === 0) {
      container.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;padding:8px 0;">Aucune playlist créée pour le moment. Cliquez sur « + Nouvelle playlist » ou sur le bouton Playlist d\'une vidéo.</p>';
      return;
    }

    container.innerHTML = cachedUserPlaylists.map(pl => `
      <div class="profile-playlist-block" style="background:var(--bg-subtle);border:1px solid var(--border-color);border-radius:12px;padding:14px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;">
          <strong style="font-size:0.92rem;color:var(--text-main);">${escapeHtml(pl.name)} <span style="color:var(--text-muted);font-weight:500;">(${(pl.videos || []).length})</span></strong>
          <button type="button" class="btn btn-sm btn-secondary" onclick="deletePlaylist('${pl.id}')" style="color:#ef4444;">Supprimer</button>
        </div>
        ${(pl.videos && pl.videos.length > 0)
          ? `<div class="video-grid">${pl.videos.map(v => renderVideoCard(v)).join('')}</div>`
          : '<p style="color:var(--text-muted);font-size:0.82rem;margin:0;">Playlist vide — ajoutez des vidéos depuis le lecteur.</p>'
        }
      </div>
    `).join('');
  } catch (e) {}
}
window.loadProfilePlaylists = loadProfilePlaylists;

async function promptCreatePlaylist() {
  if (typeof AUTH === 'undefined' || !AUTH.isLoggedIn()) {
    showToast('Connectez-vous pour créer une playlist privée.');
    switchTab('profil');
    return;
  }
  const name = window.prompt('Nom de votre nouvelle playlist privée :');
  if (!name || !name.trim()) return;
  try {
    const res = await fetch('/api/user/playlists', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: JSON.stringify({ name: name.trim() })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Impossible de créer la playlist.');
      return;
    }
    showToast(`Playlist « ${name.trim()} » créée.`);
    loadProfilePlaylists();
  } catch (e) {
    showToast('Erreur réseau.');
  }
}
window.promptCreatePlaylist = promptCreatePlaylist;

async function deletePlaylist(playlistId) {
  if (!playlistId || typeof AUTH === 'undefined' || !AUTH.token) return;
  try {
    await fetch(`/api/user/playlists/${encodeURIComponent(playlistId)}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    showToast('Playlist supprimée.');
    loadProfilePlaylists();
  } catch (e) {}
}
window.deletePlaylist = deletePlaylist;

async function openPlaylistPicker(videoId) {
  if (!videoId) return;
  if (typeof AUTH === 'undefined' || !AUTH.isLoggedIn() || !AUTH.token) {
    showToast('Connectez-vous pour enregistrer des vidéos dans vos playlists privées.');
    switchTab('profil');
    return;
  }
  currentPlaylistPickerVideoId = videoId;
  const modal = document.getElementById('playlistPickerModal');
  const listEl = document.getElementById('playlistPickerList');
  if (!modal || !listEl) return;

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
  listEl.innerHTML = '<p style="font-size:0.85rem;color:var(--text-muted);">Chargement de vos playlists...</p>';

  try {
    const res = await fetch('/api/user/playlists', {
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    cachedUserPlaylists = data.playlists || [];
    renderPlaylistPickerList();
  } catch (e) {
    listEl.innerHTML = '<p style="font-size:0.85rem;color:#ef4444;">Erreur de chargement.</p>';
  }
}
window.openPlaylistPicker = openPlaylistPicker;

function renderPlaylistPickerList() {
  const listEl = document.getElementById('playlistPickerList');
  if (!listEl) return;
  if (cachedUserPlaylists.length === 0) {
    listEl.innerHTML = '<p style="font-size:0.84rem;color:var(--text-muted);">Aucune playlist pour le moment. Créez-en une ci-dessous.</p>';
    return;
  }
  listEl.innerHTML = cachedUserPlaylists.map(pl => {
    const inPl = Array.isArray(pl.videoIds) && pl.videoIds.includes(currentPlaylistPickerVideoId);
    return `
      <button type="button" class="btn ${inPl ? 'btn-primary' : 'btn-secondary'}" onclick="toggleVideoInPlaylist('${pl.id}', '${currentPlaylistPickerVideoId}')" style="display:flex;justify-content:space-between;align-items:center;width:100%;text-align:left;padding:10px 14px;">
        <span>${escapeHtml(pl.name)}</span>
        <span style="font-size:0.78rem;font-weight:700;">${inPl ? 'Ajoutée' : '+ Ajouter'}</span>
      </button>
    `;
  }).join('');
}

function closePlaylistPicker() {
  const modal = document.getElementById('playlistPickerModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }
  currentPlaylistPickerVideoId = null;
}
window.closePlaylistPicker = closePlaylistPicker;

async function createPlaylistFromPicker() {
  const input = document.getElementById('newPlaylistNameInput');
  const name = (input?.value || '').trim();
  if (!name) {
    showToast('Saisissez un nom de playlist.');
    return;
  }
  try {
    const res = await fetch('/api/user/playlists', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AUTH.token}`
      },
      body: JSON.stringify({ name })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erreur de création.');
      return;
    }
    if (input) input.value = '';
    if (data.playlist && currentPlaylistPickerVideoId) {
      await toggleVideoInPlaylist(data.playlist.id, currentPlaylistPickerVideoId);
    } else {
      openPlaylistPicker(currentPlaylistPickerVideoId);
    }
  } catch (e) {}
}
window.createPlaylistFromPicker = createPlaylistFromPicker;

async function toggleVideoInPlaylist(playlistId, videoId) {
  if (!playlistId || !videoId || !AUTH.token) return;
  try {
    const res = await fetch(`/api/user/playlists/${encodeURIComponent(playlistId)}/videos/${encodeURIComponent(videoId)}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AUTH.token}` }
    });
    const data = await res.json();
    if (!res.ok) return;
    const pl = cachedUserPlaylists.find(p => p.id === playlistId);
    if (pl && data.playlist) {
      pl.videoIds = data.playlist.videoIds;
    } else {
      await openPlaylistPicker(videoId);
      return;
    }
    renderPlaylistPickerList();
    showToast(data.added ? 'Vidéo ajoutée à la playlist.' : 'Vidéo retirée de la playlist.');
  } catch (e) {}
}
window.toggleVideoInPlaylist = toggleVideoInPlaylist;
