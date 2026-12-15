// NYC Photo Shows — app.js
//
// Loads data/galleries.json + data/shows.json at runtime, joins them, renders
// the page. Saved / seen / hidden sync across devices via /gallery/api/state
// (Build 2). Seen (2026-12-15): seen shows leave Plan for a "Seen" view in the
// Where menu, which is also the history (records kept in seenLog).
// Layout v2 (2026-11-07, prototyped as gallery/proto-v2/ in PR #12):
//   - Toolbar under the header. Plan: a "Where" menu (dropdown on desktop,
//     bottom sheet on the phone; also holds Not photography / Hidden), a
//     Closing soon toggle, counts. Walk: List | Map, plus the same toggle.
//   - Desktop (≥900px): card grid, detail as a right-hand drawer.
//   - A color for every neighborhood, grouped by borough; listed south → north.
//   - Galleries may have several locations: gallery.locations[] + show.locationId
//     (see PROJECT_BRIEF.md). No gallery has them yet; the page works without.

const TODAY = new Date(new Date().toDateString());

// ─── NEIGHBORHOODS ───
// Order = geographic, roughly south → north within each borough.
// Manhattan: cool blues/violets/teals. Brooklyn: warm rust/brown.
// Queens: golds. Bronx: green-teal. Staten Island: plum.
// Every color passes 4.5:1 against the paper color, for active chips.
const BOROUGHS = ['Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'Staten Island'];
const NEIGHBORHOODS = {
  "Tribeca":                    { b: "Manhattan", color: "#3a4f7a" },
  "SoHo":                       { b: "Manhattan", color: "#4a4a8a" },
  "Lower East Side":            { b: "Manhattan", color: "#2d6e48" },
  "East Village":               { b: "Manhattan", color: "#1f6b5e" },
  "Greenwich Village":          { b: "Manhattan", color: "#3d5c8c" },
  "West Village":               { b: "Manhattan", color: "#4a5a1a" },
  "Meatpacking District":       { b: "Manhattan", color: "#5b4b86" },
  "Chelsea":                    { b: "Manhattan", color: "#344e8a" },
  "NoMad":                      { b: "Manhattan", color: "#2f6a7c" },
  "Hell's Kitchen":             { b: "Manhattan", color: "#46607a" },
  "Midtown":                    { b: "Manhattan", color: "#1a6a6a" },
  "Upper West Side":            { b: "Manhattan", color: "#1a5c8a" },
  "Upper East Side":            { b: "Manhattan", color: "#5a3a7a" },
  "Harlem":                     { b: "Manhattan", color: "#3f4a96" },
  "East Harlem":                { b: "Manhattan", color: "#7a3f6e" },
  "DUMBO, Brooklyn":            { b: "Brooklyn",  color: "#8a4a1a" },
  "Brooklyn Heights, Brooklyn": { b: "Brooklyn",  color: "#7a5a1a" },
  "Red Hook, Brooklyn":         { b: "Brooklyn",  color: "#7d4d36" },
  "Fort Greene, Brooklyn":      { b: "Brooklyn",  color: "#9a3a2a" },
  "Prospect Heights, Brooklyn": { b: "Brooklyn",  color: "#6a3a1a" },
  "Sunset Park, Brooklyn":      { b: "Brooklyn",  color: "#7a2a4a" },
  "Long Island City, Queens":   { b: "Queens",    color: "#6e621a" },
  "Astoria, Queens":            { b: "Queens",    color: "#85651c" },
  "Flushing Meadows, Queens":   { b: "Queens",    color: "#6a5414" },
  "South Bronx":                { b: "Bronx",     color: "#2a5a4a" },
  "Rosebank, Staten Island":    { b: "Staten Island", color: "#6a2a6a" },
};
const HOOD_ORDER = Object.keys(NEIGHBORHOODS);

function boroughFromName(n) {
  if (/Brooklyn/.test(n)) return 'Brooklyn';
  if (/Queens/.test(n)) return 'Queens';
  if (/Bronx/.test(n)) return 'Bronx';
  if (/Staten Island/.test(n)) return 'Staten Island';
  return 'Manhattan';
}
// Unknown neighborhoods get a neutral warm grey and sort last in their borough.
function hoodInfo(n) { return NEIGHBORHOODS[n] || { b: boroughFromName(n), color: '#5c5650' }; }
function hoodRank(n) {
  const i = HOOD_ORDER.indexOf(n);
  return BOROUGHS.indexOf(hoodInfo(n).b) * 100 + (i < 0 ? 99 : i);
}
function shortHood(n) { return n.replace(/, (Brooklyn|Queens|Staten Island)$/, ''); }

// ─── LOCATIONS ───
// A gallery may carry `locations` (first = main space), each
// { id, label, address, neighborhood, lat, lng, hours? }; a show may carry
// `locationId`. A show's neighborhood, address and map pin then come from its
// location, and its card names the space ("Gagosian · 980 Madison").

// ─── STATE ───
let SHOWS = [];
let currentMode  = 'plan';
let activeView   = 'all';   // all | notphoto | hidden | seen
let closingOnly  = false;   // toolbar toggle, shared by Plan and Walk
let walkView     = 'list';  // list | map
let whereBorough = null;    // null = all of NYC
let whereHood    = null;    // a neighborhood, or null
let layout       = 'mobile';

let savedKeys = new Set();
let seenKeys  = new Set();
let hiddenMap = new Map();
let seenLog   = new Map();   // showKey → record (seen history, 2026-12-15)

let walkMap = null;
let walkMarkers = {};

function slugify(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
function showKeyFor(galleryId, title) { return `${galleryId}::${slugify(title)}`; }
function findShow(id) { return SHOWS.find(s => s.id === id); }

function persistLocalState() {
  localStorage.setItem('gallery-state', JSON.stringify({
    saved: [...savedKeys],
    seen: [...seenKeys],
    hidden: [...hiddenMap.values()],
    seenLog: [...seenLog.values()],
  }));
}

function loadLocalState() {
  try {
    const raw = JSON.parse(localStorage.getItem('gallery-state') || 'null');
    if (!raw) return { saved: new Set(), seen: new Set(), hidden: new Map(), seenLog: new Map() };
    return {
      saved: new Set(raw.saved || []),
      seen: new Set(raw.seen || []),
      hidden: new Map((raw.hidden || []).map(h => [h.key, h])),
      seenLog: new Map((raw.seenLog || []).map(r => [r.key, r])),
    };
  } catch {
    return { saved: new Set(), seen: new Set(), hidden: new Map(), seenLog: new Map() };
  }
}

// One-time migration from Build 1's gallery-savedIds / gallery-seenIds
// (gallery ids, pre-dating show keys). Old keys are left in place —
// harmless, and a later build can remove them.
function runMigration() {
  if (localStorage.getItem('gallery-migrated-v2')) return;

  const oldSaved = JSON.parse(localStorage.getItem('gallery-savedIds') || '[]');
  const oldSeen  = JSON.parse(localStorage.getItem('gallery-seenIds')  || '[]');

  if (oldSaved.length === 0 && oldSeen.length === 0) {
    localStorage.setItem('gallery-migrated-v2', '1');
    return;
  }

  const byGalleryId = {};
  SHOWS.forEach(s => { byGalleryId[s.galleryId] = s; });

  oldSaved.forEach(galleryId => {
    const s = byGalleryId[galleryId];
    if (!s || savedKeys.has(s.showKey)) return;
    savedKeys.add(s.showKey);
    queueOp({ op: 'save', key: s.showKey });
  });
  oldSeen.forEach(galleryId => {
    const s = byGalleryId[galleryId];
    if (!s || seenKeys.has(s.showKey)) return;
    seenKeys.add(s.showKey);
    queueOp({ op: 'seen', key: s.showKey });
  });

  persistLocalState();
  localStorage.setItem('gallery-migrated-v2', '1');
}

// ─── SYNC ───
let pendingOps   = JSON.parse(localStorage.getItem('gallery-pending') || '[]');
let keyRejected  = false;
let syncInFlight = false;
let flushTimer   = null;

function getSyncKey() { return localStorage.getItem('gallery-key'); }

function persistPending() {
  localStorage.setItem('gallery-pending', JSON.stringify(pendingOps));
}

function queueOp(op) {
  pendingOps.push(op);
  persistPending();
  updateSyncStatusUI();
  if (getSyncKey() && !keyRejected) scheduleFlush();
}

function scheduleFlush() {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flushPending, 500);
}

function applyLocalOp(op) {
  switch (op.op) {
    case 'save':   savedKeys.add(op.key); break;
    case 'unsave': savedKeys.delete(op.key); break;
    case 'seen':   seenKeys.add(op.key); if (op.record) logSeen(op.key, op.record); break;
    case 'unseen': seenKeys.delete(op.key); seenLog.delete(op.key); break;
    case 'hide':   hiddenMap.set(op.key, { key: op.key, gallery: op.gallery, title: op.title, at: new Date().toISOString() }); break;
    case 'unhide': hiddenMap.delete(op.key); break;
  }
}

function adoptServerState(state) {
  savedKeys = new Set(state.saved);
  seenKeys  = new Set(state.seen);
  hiddenMap = new Map(state.hidden.map(h => [h.key, h]));
  seenLog   = new Map((state.seenLog || []).map(r => [r.key, r]));
}

async function flushPending() {
  if (!getSyncKey() || keyRejected || pendingOps.length === 0) { updateSyncStatusUI(); return; }
  const batch = pendingOps.slice(0, 100);
  syncInFlight = true;
  updateSyncStatusUI();
  try {
    const res = await fetch('/gallery/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Gallery-Key': getSyncKey() },
      body: JSON.stringify({ ops: batch }),
    });
    if (res.status === 401) {
      keyRejected = true;
      syncInFlight = false;
      updateSyncStatusUI();
      return;
    }
    if (!res.ok) throw new Error('POST failed: ' + res.status);
    const serverState = await res.json();
    pendingOps = pendingOps.slice(batch.length);
    persistPending();
    adoptServerState(serverState);
    persistLocalState();
    syncInFlight = false;
    updateSyncStatusUI();
    rerenderCurrent();
    if (pendingOps.length > 0) scheduleFlush();
  } catch (err) {
    syncInFlight = false;
    updateSyncStatusUI();
  }
}

async function syncNow() {
  if (!getSyncKey() || keyRejected) { updateSyncStatusUI(); return; }
  syncInFlight = true;
  updateSyncStatusUI();
  try {
    const res = await fetch('/gallery/api/state', {
      headers: { 'X-Gallery-Key': getSyncKey() },
    });
    if (res.status === 401) {
      keyRejected = true;
      syncInFlight = false;
      updateSyncStatusUI();
      return;
    }
    if (!res.ok) throw new Error('GET failed: ' + res.status);
    const serverState = await res.json();
    adoptServerState(serverState);
    pendingOps.forEach(applyLocalOp); // reapply not-yet-flushed local ops on top
    persistLocalState();
    backfillSeen();
    syncInFlight = false;
    updateSyncStatusUI();
    rerenderCurrent();
    if (pendingOps.length > 0) flushPending();
  } catch (err) {
    syncInFlight = false;
    updateSyncStatusUI();
  }
}

function syncStatusText() {
  if (!getSyncKey()) return 'Not syncing';
  if (keyRejected) return 'Key not accepted';
  if (syncInFlight) return 'Syncing…';
  if (pendingOps.length > 0) return `Offline — ${pendingOps.length} change${pendingOps.length === 1 ? '' : 's'} waiting`;
  return 'Synced';
}

function syncStatusClass() {
  if (!getSyncKey()) return '';
  if (keyRejected) return 'is-rejected';
  if (pendingOps.length > 0 && !syncInFlight) return 'is-offline';
  if (!syncInFlight) return 'is-synced';
  return '';
}

function updateSyncStatusUI() {
  const el = document.getElementById('syncStatusText');
  if (el) { el.textContent = syncStatusText(); el.className = `sync-status ${syncStatusClass()}`; }
  const btn = document.getElementById('syncToggleBtn');
  if (btn) btn.classList.toggle('active', !!getSyncKey() && !keyRejected);
}

function toggleSyncPanel() {
  const panel = document.getElementById('syncPanel');
  const opening = !panel.classList.contains('open');
  panel.classList.toggle('open', opening);
  if (opening) {
    const input = document.getElementById('syncKeyInput');
    input.value = getSyncKey() || '';
    input.focus();
  }
}

function saveSyncKey() {
  const val = document.getElementById('syncKeyInput').value.trim();
  if (!val) return;
  localStorage.setItem('gallery-key', val);
  keyRejected = false;
  document.getElementById('syncPanel').classList.remove('open');
  updateSyncStatusUI();
  syncNow();
}

function stopSyncing() {
  localStorage.removeItem('gallery-key');
  keyRejected = false;
  document.getElementById('syncPanel').classList.remove('open');
  updateSyncStatusUI();
}

// ─── SEEN HISTORY (2026-12-15) ───
// Marking a show Seen stores a record of it (seenLog), so it stays in the
// Seen view after it closes and leaves shows.json. `at` is the exact time it
// was marked (kept to the second so a future diary can match phone photos by
// time and the gallery's coordinates); null for marks back-filled later.
function seenRecordFor(s, at) {
  return {
    galleryId: s.galleryId, gallery: s.gallery,
    location: s.location ? s.location.label : null,
    neighborhood: s.neighborhood,
    title: s.title, artist: s.artistRaw,
    opens: null,
    closes: s.isOngoing ? 'ongoing' : s.closing,
    image: s.thumb || null, url: s.url,
    lat: s.lat == null ? null : s.lat, lng: s.lng == null ? null : s.lng,
    at,
  };
}
function logSeen(key, record) {
  const prev = seenLog.get(key);
  const rec = { key, ...record };
  if (prev && prev.at && !rec.at) rec.at = prev.at;
  seenLog.set(key, rec);
}

// Seen marks made before records existed get one, once: from the current
// data if the show is still listed, else from show-archive.json (built from
// the git history of shows.json). The op is idempotent and never overwrites
// a known mark time, so any device may run this.
let archiveByKey = null;
const backfillQueued = new Set();
async function backfillSeen() {
  const missing = [...seenKeys].filter(k => !seenLog.has(k) && !backfillQueued.has(k));
  if (missing.length === 0) return;
  const byKey = new Map(SHOWS.map(s => [s.showKey, s]));
  const needArchive = missing.some(k => !byKey.has(k));
  if (needArchive && !archiveByKey) {
    try {
      const res = await fetch('data/show-archive.json');
      archiveByKey = new Map(res.ok ? (await res.json()).shows.map(r => [r.key, r]) : []);
    } catch { archiveByKey = new Map(); }
  }
  let changed = false;
  missing.forEach(k => {
    if (!seenKeys.has(k) || seenLog.has(k)) return;
    const live = byKey.get(k);
    let record = null;
    if (live) record = seenRecordFor(live, null);
    else if (archiveByKey && archiveByKey.has(k)) {
      const a = archiveByKey.get(k);
      record = { galleryId: a.galleryId, gallery: a.gallery, location: null, neighborhood: a.neighborhood,
        title: a.title, artist: a.artist || null, opens: null, closes: a.closes || null,
        image: a.image || null, url: a.url || null, lat: a.lat ?? null, lng: a.lng ?? null, at: null };
    }
    if (!record) return;
    backfillQueued.add(k);
    logSeen(k, record);
    queueOp({ op: 'seen', key: k, record });
    changed = true;
  });
  if (changed) { persistLocalState(); rerenderCurrent(); }
}

// Everything marked Seen, live or closed, as list items.
function seenItems() {
  const byKey = new Map(SHOWS.map(s => [s.showKey, s]));
  return [...seenKeys].map(k => {
    const live = byKey.get(k) || null;
    const r = seenLog.get(k) || (live ? seenRecordFor(live, null) : null);
    const [gid, slug] = k.split('::');
    const neighborhood = (live && live.neighborhood) || (r && r.neighborhood) || '';
    return {
      key: k, live,
      title: (r && r.title) || (slug || k).replace(/-/g, ' '),
      artist: (r && r.artist) || 'Group Exhibition',
      gallery: (r && (r.location ? `${r.gallery} · ${r.location}` : r.gallery)) || gid,
      neighborhood, borough: neighborhood ? hoodInfo(neighborhood).b : null,
      closes: r ? r.closes : null,
      image: (live && live.thumb) || (r && r.image) || null,
      url: (r && r.url) || (live && live.url) || null,
      at: r ? r.at : null,
    };
  });
}
function seenMatching(b, h) { return seenItems().filter(i => inWhere(i, b, h)); }

function unseeByKey(key) {
  seenKeys.delete(key);
  seenLog.delete(key);
  queueOp({ op: 'unseen', key });
  persistLocalState();
}

// ─── HIDE / UNHIDE ───
function hideShowByKey(key, gallery, title) {
  hiddenMap.set(key, { key, gallery, title, at: new Date().toISOString() });
  queueOp({ op: 'hide', key, gallery, title });
  persistLocalState();
}

function unhideByKey(key) {
  hiddenMap.delete(key);
  queueOp({ op: 'unhide', key });
  persistLocalState();
}

function daysUntil(d) { if (!d) return null; return Math.round((new Date(d) - TODAY) / 86400000); }
function fmtDate(s) { return new Date(s + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); }
function mapsUrl(address) { return 'https://maps.apple.com/?address=' + encodeURIComponent(address); }

// ─── LAYOUT ───
function computeLayout() {
  const next = window.innerWidth >= 900 ? 'desktop' : 'mobile';
  const changed = next !== layout;
  layout = next;
  document.body.classList.toggle('layout-desktop', layout === 'desktop');
  return changed;
}
window.addEventListener('resize', () => {
  if (computeLayout()) { closeFilterMenu(); rerenderCurrent(); }
  if (walkMap) walkMap.invalidateSize();
});

// ─── VIEW × WHERE × CLOSING ───
function isNotPhoto(s) { return s.isPhotography === false; }
function isLive(s) {
  if (s.isOngoing) return true;
  const d = daysUntil(s.closing);
  return d !== null && d >= 0;
}
function isClosingSoon(s) { return !s.isOngoing && s.closing && daysUntil(s.closing) <= 7; }
function poolFor(view) {
  if (view === 'seen') return seenItems();
  return view === 'hidden' ? SHOWS : SHOWS.filter(isLive);
}
// Seen shows leave Plan's lists (2026-12-15); they live in the Seen view.
function inView(s, view) {
  if (view === 'seen') return true;
  const hidden = hiddenMap.has(s.showKey);
  if (view === 'hidden') return hidden;
  if (hidden) return false;
  if (seenKeys.has(s.showKey)) return false;
  if (view === 'notphoto') return isNotPhoto(s);
  return !isNotPhoto(s);
}
function inWhere(s, b, h) {
  if (h) return s.neighborhood === h;
  if (b) return s.borough === b;
  return true;
}
function passesClosing(s) { return !closingOnly || isClosingSoon(s); }
function matching(view, b, h) {
  if (view === 'seen') return seenMatching(b, h);   // history: no Closing soon filter
  return poolFor(view).filter(s => inView(s, view) && inWhere(s, b, h) && passesClosing(s));
}
function getFilteredShows() { return matching(activeView, whereBorough, whereHood); }

const VIEW_LABELS = { all: 'Photography', notphoto: 'Not photography', hidden: 'Hidden', seen: 'Seen' };

// ─── TOOLBAR (one row under the header, both modes) ───
function whereLabel() {
  if (whereHood) return `<span class="tb-dot" style="background:${hoodInfo(whereHood).color}"></span>${shortHood(whereHood)}`;
  if (whereBorough) return whereBorough;
  return 'All NYC';
}

function renderToolbar() {
  const tb = document.getElementById('toolbar');
  const closingToggle =
    `<button class="tb-toggle ${closingOnly ? 'on' : ''}" onclick="toggleClosing()" aria-pressed="${closingOnly}">` +
      `<span class="pulse-dot"></span>Closing soon</button>`;

  if (currentMode === 'plan') {
    const filtered = activeView !== 'all' || whereBorough || whereHood;
    const saved = savedVisible().filter(s => !seenKeys.has(s.showKey)).length;   // unseen only
    tb.innerHTML =
      `<button class="tb-menu ${filtered ? 'filtered' : ''}" id="filterBtn" onclick="openFilterMenu()" aria-haspopup="dialog">` +
        (activeView !== 'all' ? `<span class="tb-view">${VIEW_LABELS[activeView]} ·</span>` : '') +
        whereLabel() + `<span class="tb-caret" aria-hidden="true">▾</span></button>` +
      (filtered ? `<button class="tb-clear" onclick="clearFilters()" aria-label="Clear filters">×</button>` : '') +
      (activeView === 'seen' ? '' : closingToggle) +
      `<span class="tb-count">${plural(getFilteredShows().length, 'show')}${activeView === 'seen' ? ' seen' : ''}` +
        (saved ? ` · <button class="tb-link" onclick="setMode('walk')">${saved} in your visit</button>` : '') +
      `</span>`;
  } else {
    const remaining = savedVisible().filter(s => !seenKeys.has(s.showKey) && passesClosing(s)).length;
    tb.innerHTML =
      `<div class="tb-seg" role="group" aria-label="Walk view">` +
        `<button class="${walkView === 'list' ? 'active' : ''}" onclick="setWalkView('list')">List</button>` +
        `<button class="${walkView === 'map' ? 'active' : ''}" onclick="setWalkView('map')">Map</button>` +
      `</div>` +
      closingToggle +
      `<span class="tb-count">${remaining} to see</span>`;
  }
}

function plural(n, w) { return `${n} ${w}${n === 1 ? '' : 's'}`; }

function toggleClosing() {
  closingOnly = !closingOnly;
  rerenderCurrent();
}
function clearFilters() {
  activeView = 'all'; whereBorough = null; whereHood = null;
  rerenderCurrent();
}

// ─── FILTER MENU (dropdown on desktop, bottom sheet on the phone) ───
function openFilterMenu() {
  renderFilterMenu();
  const menu = document.getElementById('filterMenu');
  const box = document.getElementById('filterMenuBox');
  if (layout === 'desktop') {
    const r = document.getElementById('filterBtn').getBoundingClientRect();
    box.style.top = (r.bottom + 6) + 'px';
    box.style.left = r.left + 'px';
  } else {
    box.style.top = box.style.left = '';
  }
  menu.classList.add('open');
}
function closeFilterMenu() { document.getElementById('filterMenu').classList.remove('open'); }

function renderFilterMenu() {
  const box = document.getElementById('filterMenuBox');
  // Counts follow the current view and the Closing soon toggle.
  const pool = activeView === 'seen' ? seenItems().filter(i => i.neighborhood)
    : poolFor(activeView).filter(s => inView(s, activeView) && passesClosing(s));
  const hoodCounts = {};
  pool.forEach(s => { hoodCounts[s.neighborhood] = (hoodCounts[s.neighborhood] || 0) + 1; });
  if (whereHood && !hoodCounts[whereHood]) hoodCounts[whereHood] = 0;
  const bCount = b => pool.filter(s => s.borough === b).length;
  const hoodsIn = b => Object.keys(hoodCounts).filter(h => hoodInfo(h).b === b).sort((a, c) => hoodRank(a) - hoodRank(c));
  const n = x => `<span class="f-n">${x}</span>`;

  const allNyc = `<button class="m-opt m-all ${!whereBorough && !whereHood ? 'active' : ''}" data-kind="all-nyc">All NYC${n(pool.length)}</button>`;
  const boroughs = BOROUGHS.filter(b => bCount(b) > 0 || whereBorough === b).map(b =>
    `<div class="m-borough">` +
      `<button class="m-opt m-borough-btn ${whereBorough === b && !whereHood ? 'active' : ''}" data-kind="borough" data-val="${b}">All ${b}${n(bCount(b))}</button>` +
      `<div class="m-hoods">` +
        hoodsIn(b).map(h =>
          `<button class="m-hood ${whereHood === h ? 'active' : ''}" data-kind="hood" data-val="${h}" style="--hood:${hoodInfo(h).color}">` +
            `<span class="dot" aria-hidden="true"></span>${shortHood(h)}${n(hoodCounts[h])}</button>`).join('') +
      `</div>` +
    `</div>`).join('');

  // Secondary views: non-photography shows and things you've hidden.
  const notN = countFor('notphoto'), hidN = countFor('hidden'), seenN = countFor('seen');
  const viewOpt = (v, count) =>
    `<button class="m-opt m-view ${activeView === v ? 'active' : ''}" data-kind="view" data-val="${v}">${VIEW_LABELS[v]}${n(count)}</button>`;

  box.innerHTML =
    `<div class="m-head"><span>Where</span><button class="m-done" onclick="closeFilterMenu()">Done</button></div>` +
    `<div class="m-body">` + allNyc + boroughs +
      `<div class="m-section">Show</div>` +
      viewOpt('all', countFor('all')) +
      (notN || activeView === 'notphoto' ? viewOpt('notphoto', notN) : '') +
      (hidN || activeView === 'hidden' ? viewOpt('hidden', hidN) : '') +
      (seenN || activeView === 'seen' ? viewOpt('seen', seenN) : '') +
    `</div>`;

  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', e => {
      const c = e.target.closest('[data-kind]');
      if (!c) return;
      const { kind, val } = c.dataset;
      if (kind === 'view') { activeView = val; rerenderCurrent(); renderFilterMenu(); return; }
      if (kind === 'all-nyc') { whereBorough = null; whereHood = null; }
      else if (kind === 'borough') { whereBorough = val; whereHood = null; }
      else if (kind === 'hood') { whereHood = val; whereBorough = hoodInfo(val).b; }
      closeFilterMenu();
      rerenderCurrent();
      document.getElementById('listingPage').scrollTop = 0;
    });
  }
}
// Count for a view, ignoring Where (so the menu's "Show" numbers stay put).
function countFor(view) { return matching(view, null, null).length; }

// ─── MODE ───
function rerenderCurrent() {
  renderToolbar();
  if (currentMode === 'plan') renderList();
  else renderWalk();
}

function setMode(mode) {
  currentMode = mode;
  closeFilterMenu();
  document.querySelectorAll('.mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  document.getElementById('planMode').style.display = mode === 'plan' ? '' : 'none';
  document.getElementById('walkMode').classList.toggle('active', mode === 'walk');
  rerenderCurrent();
}
function updateSavedCount() { renderToolbar(); }

// ─── LIST ───
function renderList() {
  if (activeView === 'seen') return renderSeenList();
  const page  = document.getElementById('listingPage');
  const shows = getFilteredShows();
  const hiddenView = activeView === 'hidden';

  if (shows.length === 0) {
    page.innerHTML = (hiddenView
      ? '<div class="empty-state">Nothing hidden.</div>'
      : (closingOnly ? '<div class="empty-state">Nothing here closes within 7 days.</div>' : '<div class="empty-state">No shows match these filters.</div>'));
    return;
  }

  const groups = {};
  shows.forEach(s => { (groups[s.neighborhood] = groups[s.neighborhood] || []).push(s); });
  const hoods = Object.keys(groups).sort((a, b) => hoodRank(a) - hoodRank(b));
  const firstRender = !renderList.done; renderList.done = true;

  page.innerHTML = hoods.map((hood, i) => {
    const nb = hoodInfo(hood);
    const list = groups[hood];
    return (
      (firstRender ? `<section style="opacity:0;transform:translateY(12px);animation:fadeIn 0.38s ease ${Math.min(i, 8) * 0.05}s forwards">` : `<section>`) +
        `<div class="neighborhood-header">` +
          `<div class="neighborhood-swatch" style="background:${nb.color}"></div>` +
          `<div class="neighborhood-inner">` +
            `<span class="neighborhood-name">${shortHood(hood)}</span>` +
            `<span class="neighborhood-borough">${nb.b}</span>` +
            `<span class="neighborhood-count">${list.length} show${list.length !== 1 ? 's' : ''}</span>` +
          `</div>` +
        `</div>` +
        `<div class="card-grid">${list.map(s => renderCard(s, hiddenView)).join('')}</div>` +
      `</section>`
    );
  }).join('');
}

function renderCard(s, hiddenView) {
  const days   = s.isOngoing ? null : daysUntil(s.closing);
  const urgent = !s.isOngoing && days !== null && days <= 7;
  const saved  = savedKeys.has(s.showKey);
  const seen   = seenKeys.has(s.showKey);

  const topBadge = urgent
    ? `<div class="urgent-badge">${days === 0 ? 'Closes today' : 'Closing Soon'}</div>`
    : s.isOngoing ? '<div class="ongoing-badge">Ongoing</div>' : '';

  const imgHtml = s.thumb
    ? `<img src="${s.thumb}" alt="" loading="lazy" onerror="this.style.display='none'">`
    : '';

  const closeHtml = (!s.isOngoing && s.closing)
    ? `<div class="card-close-wrap"><span class="card-close-label">closes</span><span class="card-close-date">${fmtDate(s.closing)}</span></div>`
    : '';

  return (
    `<div class="show-card ${urgent ? 'closing-soon' : ''} ${saved ? 'is-saved' : ''} ${seen ? 'is-seen' : ''} ${s.thumb ? '' : 'no-image'}"` +
        ` onclick="openDetail('${s.id}')">` +
      imgHtml +
      `<div class="card-overlay"></div>` +
      `<div class="seen-overlay">✓</div>` +
      `<div class="card-text">` +
        topBadge +
        `<div class="card-artist">${s.artist}</div>` +
        `<div class="card-show-title">${s.title}</div>` +
        `<div class="card-meta">` +
          `<div class="card-gallery">${s.galleryLabel}</div>` +
          closeHtml +
        `</div>` +
      `</div>` +
      (hiddenView
        ? `<button class="unhide-btn" onclick="unhideShow(event,'${s.showKey}')">Unhide</button>`
        : `<button class="save-btn ${saved ? 'saved' : ''}" onclick="toggleSave(event,'${s.id}')"` +
            ` aria-label="${saved ? 'Remove from visit' : 'Add to visit'}">${saved ? '♦' : '◇'}</button>`) +
    `</div>`
  );
}

// Seen view = history: newest first, grouped by the month you saw it.
// Back-filled marks (time unknown) go last, under "Date not recorded".
function monthLabel(iso) { return new Date(iso).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); }
function renderSeenList() {
  const page = document.getElementById('listingPage');
  const items = seenMatching(whereBorough, whereHood);
  if (items.length === 0) {
    page.innerHTML = `<div class="empty-state">${seenKeys.size ? 'Nothing seen here.' : 'Nothing marked Seen yet.'}</div>`;
    return;
  }
  items.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  const groups = new Map();
  items.forEach(i => {
    const g = i.at ? monthLabel(i.at) : 'Date not recorded';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(i);
  });
  page.innerHTML = [...groups].map(([label, list]) =>
    `<section>` +
      `<div class="neighborhood-header seen-month-header">` +
        `<div class="neighborhood-inner">` +
          `<span class="neighborhood-name">${label}</span>` +
          `<span class="neighborhood-count">${plural(list.length, 'show')}</span>` +
        `</div>` +
      `</div>` +
      `<div class="card-grid">${list.map(renderSeenCard).join('')}</div>` +
    `</section>`).join('');
}
function renderSeenCard(i) {
  const hood = i.neighborhood ? hoodInfo(i.neighborhood) : null;
  const status = i.live ? (i.live.isOngoing ? 'Ongoing' : `Closes ${fmtDate(i.live.closing)}`)
    : (i.closes && i.closes !== 'ongoing' ? `Closed ${fmtDate(i.closes)}` : 'No longer listed');
  const seenOn = i.at ? `Seen ${new Date(i.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : '';
  return (
    `<div class="show-card seen-history ${i.image ? '' : 'no-image'}" onclick="openSeen('${i.key.replace(/'/g, "\\'")}')">` +
      (i.image ? `<img src="${i.image}" alt="" loading="lazy" onerror="this.style.display='none'">` : '') +
      `<div class="card-overlay"></div>` +
      `<div class="card-text">` +
        (hood ? `<div class="seen-hood"><span class="dot" style="background:${hood.color}"></span>${shortHood(i.neighborhood)}</div>` : '') +
        `<div class="card-artist">${i.artist}</div>` +
        `<div class="card-show-title">${i.title}</div>` +
        `<div class="card-meta">` +
          `<div class="card-gallery">${i.gallery}</div>` +
          `<div class="card-close-wrap"><span class="card-close-label">${seenOn}</span><span class="card-close-date seen-status">${status}</span></div>` +
        `</div>` +
      `</div>` +
      `<button class="unhide-btn" onclick="event.stopPropagation();unmarkSeen('${i.key.replace(/'/g, "\\'")}')">Unmark</button>` +
    `</div>`
  );
}
function unmarkSeen(key) { unseeByKey(key); rerenderCurrent(); }

// A live seen show opens its usual detail; a closed one opens a short record.
function openSeen(key) {
  const i = seenItems().find(x => x.key === key); if (!i) return;
  if (i.live) return openDetail(i.live.id);
  const hood = i.neighborhood ? hoodInfo(i.neighborhood) : null;
  const row = (label, value) => value ? `<div class="detail-meta-label">${label}</div><div class="detail-meta-value">${value}</div>` : '';
  const seenOn = i.at ? new Date(i.at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Date not recorded';
  document.getElementById('detailContent').innerHTML =
    `<div class="detail-hero">${i.image ? `<img src="${i.image}" alt="" onerror="this.style.display='none'">` : ''}</div>` +
    `<div class="detail-content">` +
      (hood ? `<div class="detail-hood-tag"><span class="swatch" style="background:${hood.color}"></span>${shortHood(i.neighborhood)} · ${hood.b}</div>` : '') +
      `<div class="detail-artist">${i.artist}</div>` +
      `<div class="detail-show-title">${i.title}</div>` +
      `<div class="detail-divider"></div>` +
      row('Gallery', i.gallery) +
      row('Seen', seenOn) +
      row('Closed', i.closes && i.closes !== 'ongoing' ? fmtDate(i.closes) : '') +
      row('This show', i.url ? `<a href="${i.url}" target="_blank" rel="noopener">Show page ↗</a>` : '') +
      `<div class="detail-actions">` +
        `<button class="detail-seen-btn" onclick="unmarkSeen('${key.replace(/'/g, "\\'")}');closeDetail()">Unmark Seen</button>` +
      `</div>` +
    `</div>`;
  const page = document.getElementById('detailPage');
  page.classList.add('active');
  page.scrollTop = 0;
  document.getElementById('detailScrim').classList.add('active');
}

function toggleSaveKey(key) {
  if (savedKeys.has(key)) { savedKeys.delete(key); queueOp({ op: 'unsave', key }); }
  else { savedKeys.add(key); queueOp({ op: 'save', key }); }
  persistLocalState();
}
function toggleSeenShow(s) {
  const key = s.showKey;
  if (seenKeys.has(key)) { unseeByKey(key); return; }
  const record = seenRecordFor(s, new Date().toISOString());
  seenKeys.add(key);
  logSeen(key, record);
  queueOp({ op: 'seen', key, record });
  persistLocalState();
}

function toggleSave(e, id) {
  e.stopPropagation();
  const s = findShow(id); if (!s) return;
  toggleSaveKey(s.showKey);
  renderToolbar(); renderList();
}
function toggleSeen(id) {
  const s = findShow(id); if (!s) return;
  toggleSeenShow(s);
  rerenderCurrent();
}
function unhideShow(e, key) {
  e.stopPropagation();
  unhideByKey(key);
  rerenderCurrent();
}

// ─── WALK MODE ───
function renderWalk() {
  const wm = document.getElementById('walkMode');
  wm.classList.toggle('view-list', walkView === 'list');
  wm.classList.toggle('view-map', walkView === 'map');
  if (walkView === 'list') renderWalkList();
  else initOrUpdateWalkMap();
}
function setWalkView(v) { walkView = v; rerenderCurrent(); }

function savedVisible() { return SHOWS.filter(s => savedKeys.has(s.showKey) && !hiddenMap.has(s.showKey)); }
function walkShows() { return savedVisible().filter(passesClosing); }

// List view: your visit, grouped by neighborhood in geographic order;
// within each, unseen first. Seen shows stay, faded, so you can undo.
function renderWalkList() {
  const container = document.getElementById('walkList');
  const saved = savedVisible();
  if (saved.length === 0) {
    container.innerHTML = '<div class="walk-no-saves"><strong>No shows saved</strong>In Plan, tap ◇ on a show to add it to your visit.</div>';
    return;
  }
  const shows = walkShows();
  if (shows.length === 0) {
    container.innerHTML = '<div class="walk-no-saves"><strong>Nothing closing soon</strong>None of your saved shows closes within 7 days.</div>';
    return;
  }
  const groups = {};
  shows.forEach(s => { (groups[s.neighborhood] = groups[s.neighborhood] || []).push(s); });
  container.innerHTML = Object.keys(groups).sort((a, b) => hoodRank(a) - hoodRank(b)).map(hood => {
    const nb = hoodInfo(hood);
    const list = groups[hood].sort((a, b) => seenKeys.has(a.showKey) - seenKeys.has(b.showKey));
    return (
      `<div class="walk-group-head"><span class="walk-dot" style="background:${nb.color}"></span>${shortHood(hood)}` +
        `<span class="walk-group-count">${list.filter(s => !seenKeys.has(s.showKey)).length} to see</span></div>` +
      list.map(s => {
        const isSeen = seenKeys.has(s.showKey);
        const { urgent, closingLine } = pinClosing(s);
        return (
          `<div class="walk-card ${isSeen ? 'is-seen' : ''}" onclick="openDetail('${s.id}')">` +
            `<div class="walk-thumb">${s.thumb ? `<img src="${s.thumb}" alt="" loading="lazy">` : ''}</div>` +
            `<div class="walk-card-info">` +
              `<div class="walk-artist">${s.artist}</div>` +
              `<div class="walk-meta">${s.galleryLabel}</div>` +
              `<div class="walk-closing ${urgent ? 'urgent' : ''}">${closingLine}</div>` +
            `</div>` +
            `<button class="seen-btn ${isSeen ? 'is-seen' : ''}" onclick="event.stopPropagation();toggleSeen('${s.id}')">${isSeen ? 'Seen' : 'Mark Seen'}</button>` +
          `</div>`
        );
      }).join('')
    );
  }).join('');
}

function initOrUpdateWalkMap() {
  if (!walkMap) {
    walkMap = L.map('walkMap', { zoomControl: false, attributionControl: false });
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 19 }).addTo(walkMap);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 19 }).addTo(walkMap);
    L.control.attribution({ prefix: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors', position: 'bottomright' }).addTo(walkMap);
    L.control.zoom({ position: 'topright' }).addTo(walkMap);
  }
  setTimeout(() => { walkMap.invalidateSize(); updateWalkMarkers(); }, 30);
}

function makePinIcon(color, faded, count) {
  const label = count > 1
    ? `<text x="14" y="17.5" text-anchor="middle" font-family="Bebas Neue, sans-serif" font-size="11" fill="${color}">${count}</text>` : '';
  const svg =
    `<svg width="28" height="36" viewBox="0 0 28 36" xmlns="http://www.w3.org/2000/svg" style="opacity:${faded ? 0.3 : 1}">` +
    `<path d="M14 0C6.268 0 0 6.268 0 14c0 9.333 14 22 14 22S28 23.333 28 14C28 6.268 21.732 0 14 0z" fill="${color}" stroke="rgba(255,255,255,0.55)" stroke-width="1"/>` +
    `<circle cx="14" cy="14" r="${count > 1 ? 7 : 6}" fill="white" opacity="0.9"/>` + label + `</svg>`;
  return L.divIcon({ html: svg, iconSize: [28, 36], iconAnchor: [14, 36], popupAnchor: [0, -36], className: 'map-pin' });
}

function pinClosing(s) {
  const days = s.isOngoing ? null : daysUntil(s.closing);
  const urgent = days !== null && days <= 7;
  const closingLine = s.isOngoing ? 'Ongoing'
    : `Closes ${fmtDate(s.closing)}${urgent ? ' — ' + days + (days === 1 ? ' day' : ' days') + ' left' : ''}`;
  return { urgent, closingLine };
}

function updateWalkMarkers() {
  if (!walkMap) return;
  Object.values(walkMarkers).forEach(m => walkMap.removeLayer(m));
  walkMarkers = {};
  const saved = walkShows().filter(s => s.lat != null && s.lng != null);
  if (saved.length === 0) { walkMap.setView([40.740, -74.000], 13); return; }

  // One pin per LOCATION (not per gallery): two shows at one space share a
  // pin; two spaces of one gallery get two pins.
  const byVenue = new Map();
  saved.forEach(s => { if (!byVenue.has(s.venueKey)) byVenue.set(s.venueKey, []); byVenue.get(s.venueKey).push(s); });

  byVenue.forEach((shows, venueKey) => {
    const first = shows[0];
    const color = hoodInfo(first.neighborhood).color;
    const allSeen = shows.every(s => seenKeys.has(s.showKey));
    const body = shows.length === 1
      ? (() => { const { urgent, closingLine } = pinClosing(first);
          return (first.thumb ? `<img class="pin-popup-img" src="${first.thumb}" alt="">` : '') +
            `<div class="pin-popup-body"><div class="pin-popup-artist">${first.artist}</div>` +
            `<div class="pin-popup-show">${first.title}</div><div class="pin-popup-gallery">${first.galleryLabel}</div>` +
            `<div class="pin-popup-closing ${urgent ? 'urgent' : ''}">${closingLine}</div></div>`; })()
      : `<div class="pin-popup-body"><div class="pin-popup-gallery pin-popup-venue">${first.galleryLabel} · ${shows.length} shows</div>` +
          shows.map(s => { const { urgent, closingLine } = pinClosing(s);
            return `<div class="pin-popup-item ${seenKeys.has(s.showKey) ? 'is-seen' : ''}" onclick="openDetail('${s.id}')">` +
              `<div class="pin-popup-artist">${s.artist}</div><div class="pin-popup-show">${s.title}</div>` +
              `<div class="pin-popup-closing ${urgent ? 'urgent' : ''}">${closingLine}</div></div>`; }).join('') +
        `</div>`;
    const opts = shows.length > 1 ? { maxHeight: Math.max(120, walkMap.getSize().y - 70), autoPanPaddingBottomRight: [5, 30] } : {};
    const marker = L.marker([first.lat, first.lng], { icon: makePinIcon(color, allSeen, shows.length) })
      .addTo(walkMap).bindPopup(`<div class="pin-popup">${body}</div>`, opts);
    walkMarkers[venueKey] = marker;
  });
  walkMap.fitBounds(L.featureGroup(Object.values(walkMarkers)).getBounds().pad(0.25), { maxZoom: 16 });
}

// ─── DETAIL ───
function openDetail(id) {
  const s = findShow(id); if (!s) return;
  const nb = hoodInfo(s.neighborhood);
  const days = s.isOngoing ? null : daysUntil(s.closing);
  const urgent = !s.isOngoing && days !== null && days <= 7;
  const isSaved = savedKeys.has(s.showKey);
  const isSeen = seenKeys.has(s.showKey);
  const isHidden = hiddenMap.has(s.showKey);

  let closingBlock = '';
  if (s.isOngoing) {
    closingBlock = `<div class="detail-closing-block ongoing"><div class="closing-info"><span class="label">Closing date</span><div class="date">Ongoing</div></div></div>`;
  } else if (s.closing) {
    const daysLabel = days === 0 ? 'Closes today' : days === 1 ? '1 day left' : `${days} days left`;
    closingBlock =
      `<div class="detail-closing-block ${urgent ? 'urgent' : ''}"><div class="closing-info">` +
      `<span class="label">${urgent ? '⚠ Closing soon' : 'Closing date'}</span><div class="date">${fmtDate(s.closing)}</div></div>` +
      `<div class="days-left">${daysLabel}</div></div>`;
  }

  const row = (label, value) => value ? `<div class="detail-meta-label">${label}</div><div class="detail-meta-value">${value}</div>` : '';
  const addr = s.address ? `<a href="${mapsUrl(s.address + ', New York')}">${s.address}</a>` : '';
  let website = '';
  if (s.website) {
    const url = s.website.startsWith('http') ? s.website : 'https://' + s.website;
    website = `<a href="${url}" target="_blank" rel="noopener">${s.website.replace(/^https?:\/\//, '')}</a>`;
  }
  const showPage = s.url ? `<a href="${s.url}" target="_blank" rel="noopener">Show page ↗</a>` : '';
  // Several locations: name this show's space, then list the others.
  const alsoAt = s.otherLocations.length
    ? `<div class="detail-also">Also at ${s.otherLocations.map(l => `${l.label} <span>(${shortHood(l.neighborhood)})</span>`).join(', ')}</div>` : '';

  let photoNoteHtml = '';
  if (s.photoNote) {
    const note = /^[A-Z][a-z]/.test(s.photoNote) ? s.photoNote[0].toLowerCase() + s.photoNote.slice(1) : s.photoNote;
    const prefix = s.isPhotography === true ? 'Photography: ' : s.isPhotography === false ? 'Not photography: ' : '';
    photoNoteHtml = `<div class="detail-photo-note">${prefix ? prefix + note : s.photoNote}</div>`;
  }

  document.getElementById('detailContent').innerHTML =
    `<div class="detail-hero">${s.thumb ? `<img src="${s.thumb}" alt="">` : ''}</div>` +
    `<div class="detail-content">` +
      `<div class="detail-hood-tag"><span class="swatch" style="background:${nb.color}"></span>${shortHood(s.neighborhood)} · ${nb.b}</div>` +
      `<div class="detail-artist">${s.artist}</div>` +
      `<div class="detail-show-title">${s.title}</div>` +
      `<div class="detail-divider"></div>` +
      `<div class="detail-meta-label">Gallery</div>` +
      `<div class="detail-meta-value gallery">${s.gallery}${s.location ? ` · ${s.location.label}` : ''}</div>` +
      alsoAt +
      row('Address', addr) + row('Hours', s.hours) + row('Website', website) + row('This show', showPage) +
      row('Seen', isSeen && seenLog.get(s.showKey) && seenLog.get(s.showKey).at
        ? new Date(seenLog.get(s.showKey).at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '') +
      closingBlock + photoNoteHtml +
      `<div class="detail-actions">` +
        `<button class="detail-save-btn ${isSaved ? 'saved' : ''}" onclick="detailToggle('save','${s.id}')">${isSaved ? '♦ Saved to Visit' : '◇ Add to Visit'}</button>` +
        `<button class="detail-seen-btn ${isSeen ? 'seen' : ''}" onclick="detailToggle('seen','${s.id}')">${isSeen ? '✓ Seen' : 'Mark Seen'}</button>` +
      `</div>` +
      `<button class="detail-hide-btn ${isHidden ? 'is-hidden' : ''}" onclick="detailToggle('hide','${s.id}')">${isHidden ? 'Unhide — mark as photography' : 'Not photography'}</button>` +
    `</div>`;

  const page = document.getElementById('detailPage');
  page.classList.add('active');
  page.scrollTop = 0;
  document.getElementById('detailScrim').classList.add('active');
}

function detailToggle(what, id) {
  const s = findShow(id); if (!s) return;
  const k = s.showKey;
  if (what === 'save') toggleSaveKey(k);
  if (what === 'seen') toggleSeenShow(s);
  if (what === 'hide') {
    if (hiddenMap.has(k)) unhideByKey(k);
    else { hideShowByKey(k, s.gallery, s.title); closeDetail(); rerenderCurrent(); return; }
  }
  rerenderCurrent();
  openDetail(id);
}

function closeDetail() {
  const page = document.getElementById('detailPage');
  page.classList.remove('active');
  document.getElementById('detailScrim').classList.remove('active');
}

// ─── DATA ───
async function loadData() {
  try {
    const [gRes, sRes] = await Promise.all([fetch('data/galleries.json'), fetch('data/shows.json')]);
    if (!gRes.ok || !sRes.ok) throw new Error(`data fetch failed (${gRes.status}, ${sRes.status})`);
    const galleries = await gRes.json();
    const showsData = await sRes.json();

    const byId = {};
    galleries.forEach(g => { byId[g.id] = g; });

    const usedIds = new Set();
    SHOWS = showsData.shows.map(sh => {
      const gal = byId[sh.galleryId];
      if (!gal || gal.status !== 'open') return null;
      const multi = Array.isArray(gal.locations) && gal.locations.length > 1;
      const locId = sh.locationId;
      const loc = multi ? (gal.locations.find(l => l.id === locId) || gal.locations[0]) : null;
      const neighborhood = loc ? loc.neighborhood : gal.neighborhood;
      const isOngoing = sh.closes === 'ongoing';
      const closing = (!isOngoing && sh.closes) ? sh.closes : null;
      const showKey = showKeyFor(sh.galleryId, sh.title);
      const id = usedIds.has(sh.id) ? showKey : sh.id;
      usedIds.add(id);
      return {
        id, showKey,
        galleryId: sh.galleryId,
        gallery: gal.name,
        galleryLabel: loc ? `${gal.name} · ${loc.label}` : gal.name,
        location: loc,
        otherLocations: multi ? gal.locations.filter(l => l !== loc) : [],
        venueKey: loc ? `${gal.id}::${loc.id}` : gal.id,
        artist: sh.artists || 'Group Exhibition',
        artistRaw: sh.artists || null,
        title: sh.title,
        url: sh.url || null,
        neighborhood,
        borough: hoodInfo(neighborhood).b,
        address: loc ? loc.address : gal.address,
        hours: (loc && loc.hours) || gal.hours,
        website: gal.website,
        closing, isOngoing,
        thumb: sh.image,
        isPhotography: sh.isPhotography === undefined ? null : sh.isPhotography,
        photoNote: sh.photoNote || null,
        lat: loc ? loc.lat : gal.lat,
        lng: loc ? loc.lng : gal.lng,
      };
    }).filter(Boolean);

    const local = loadLocalState();
    savedKeys = local.saved;
    seenKeys  = local.seen;
    hiddenMap = local.hidden;
    seenLog   = local.seenLog;
    runMigration();

    const monthYear = TODAY.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    document.querySelector('.tagline').textContent = `Current exhibitions — ${monthYear}`;
    document.title = `NYC Photo Shows · ${monthYear}`;

    computeLayout();
    rerenderCurrent();

    if (getSyncKey()) syncNow(); else backfillSeen();
  } catch (err) {
    console.error('Failed to load gallery data:', err);
    document.getElementById('listingPage').innerHTML =
      '<div class="empty-state">Couldn’t load gallery data. Please reload the page.</div>';
  }
}

// ─── INIT ───
updateSyncStatusUI();
computeLayout();
loadData();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') syncNow();
});
window.addEventListener('online', flushPending);
setInterval(() => { if (pendingOps.length > 0) flushPending(); }, 30000);
