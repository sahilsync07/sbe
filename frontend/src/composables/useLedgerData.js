import { ref, computed } from 'vue';
import axios from 'axios';
import { getGitHubToken } from '@/utils/githubSync';

// ─── Global Shared Reactive State ──────────────────────────────────────────
const ledgerData = ref([]);
const loading = ref(false);      // True ONLY when zero data is available yet
const isSyncing = ref(false);    // True while checking/fetching fresh network data
const error = ref(null);
const lastLedgerSync = ref(null); // Date from _META_DATA_.lastSync
const lastFetchedAt = ref(null);  // Date when we last fetched from network
const dataSource = ref('none');   // 'none' | 'cache' | 'live' | 'bundled' | 'memory'

const REMOTE_OWNER = import.meta.env.VITE_GITHUB_OWNER || 'sahilsync07';
const REMOTE_REPO = import.meta.env.VITE_GITHUB_REPO || 'sbe';
const REMOTE_BRANCH = import.meta.env.VITE_GITHUB_BRANCH || 'main';
const REMOTE_FILE_PATH = 'frontend/public/assets/ledger-data.json';
const REMOTE_RAW_URL = `https://raw.githubusercontent.com/${REMOTE_OWNER}/${REMOTE_REPO}/refs/heads/${REMOTE_BRANCH}/${REMOTE_FILE_PATH}`;

const IDB_NAME = 'sbe_ledger_cache_db';
const IDB_STORE = 'ledger_kv';
const IDB_KEY = 'latest_ledger_v2';
const LEGACY_LS_KEY = 'sbe_ledger_data_cache';

const STALE_AFTER_MS = 60 * 1000; // Auto-revalidate in background if > 60s old
let inFlightPromise = null;
let currentSignature = '';

// ─── Lightweight IndexedDB Cache (Handles 50MB+ unlike 5MB localStorage) ──
function openLedgerDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB unavailable'));
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet() {
  try {
    const db = await openLedgerDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet(payload) {
  try {
    const db = await openLedgerDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const req = tx.objectStore(IDB_STORE).put(payload, IDB_KEY);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
    // Free legacy oversized localStorage entry if present
    try {
      localStorage.removeItem(LEGACY_LS_KEY);
    } catch {}
    return true;
  } catch (e) {
    console.warn('[Ledger] IndexedDB save skipped:', e?.message);
    return false;
  }
}

/**
 * Lightweight signature to detect changes in BOTH Tally syncs AND party-tag edits
 */
function computeDataSignature(rawArray) {
  if (!Array.isArray(rawArray)) return '';
  const meta = rawArray.find((g) => g.groupName === '_META_DATA_');
  const syncTs = meta?.lastSync || '';
  let ledgerCount = 0;
  let tagHash = 0;
  let entrySum = 0;
  for (let i = 0; i < rawArray.length; i++) {
    const g = rawArray[i];
    if (!g || g.groupName === '_META_DATA_' || !Array.isArray(g.ledgers)) continue;
    ledgerCount += g.ledgers.length;
    for (let j = 0; j < g.ledgers.length; j++) {
      const l = g.ledgers[j];
      entrySum += (l.entries?.length || 0);
      if (l.creditStatus && l.creditStatus !== 'normal') tagHash += 3;
      if (l.settlementStatus && l.settlementStatus !== 'normal') tagHash += 5;
      if (l.partyType === 'wholesaler') tagHash += 7;
      tagHash = (tagHash + Math.round(Math.abs(l.closingBalance || 0))) % 1000000007;
    }
  }
  return `${syncTs}|${rawArray.length}|${ledgerCount}|${entrySum}|${tagHash}`;
}

function applyLedgerArray(rawArray, sourceLabel, fetchedTimestamp = null) {
  if (!Array.isArray(rawArray)) return false;

  const meta = rawArray.find((g) => g.groupName === '_META_DATA_');
  if (meta && meta.lastSync) {
    lastLedgerSync.value = new Date(meta.lastSync);
  }

  const sig = computeDataSignature(rawArray);
  const changed = sig !== currentSignature || ledgerData.value.length === 0;

  if (changed) {
    currentSignature = sig;
    ledgerData.value = rawArray.filter((g) => g && g.groupName !== '_META_DATA_');
  }

  dataSource.value = sourceLabel;
  if (fetchedTimestamp) {
    lastFetchedAt.value = new Date(fetchedTimestamp);
  }
  return changed;
}

/**
 * Fetch freshest ledger JSON bypassing CDN cache whenever possible:
 *  1. GitHub Contents API with raw header (0ms CDN lag)
 *  2. raw.githubusercontent.com with cache-busting & no-store
 *  3. Local backend (only if running locally in dev)
 */
async function fetchLiveLedgerFromNetwork() {
  const token = getGitHubToken();
  const stamp = Date.now();

  // 1. Direct GitHub Contents API (0ms CDN lag)
  if (token) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const apiUrl = `https://api.github.com/repos/${REMOTE_OWNER}/${REMOTE_REPO}/contents/${REMOTE_FILE_PATH}?ref=${REMOTE_BRANCH}&_t=${stamp}`;
      const res = await fetch(apiUrl, {
        signal: controller.signal,
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github.v3.raw',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache'
        }
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          return { data, via: 'live-api' };
        }
      }
    } catch (e) {
      console.warn('[Ledger] GitHub Contents API fetch failed:', e?.message);
    } finally {
      clearTimeout(timer);
    }
  }

  // 2. Fallback: raw.githubusercontent.com with cache-buster
  const rawController = new AbortController();
  const rawTimer = setTimeout(() => rawController.abort(), 12000);
  try {
    const res = await fetch(`${REMOTE_RAW_URL}?_t=${stamp}`, {
      signal: rawController.signal,
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store',
        Pragma: 'no-cache'
      }
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        return { data, via: 'live-raw' };
      }
    }
  } catch (e) {
    console.warn('[Ledger] GitHub raw fetch failed:', e?.message);
  } finally {
    clearTimeout(rawTimer);
  }

  return null;
}

/**
 * Fallback to bundled local asset ONLY when offline or remote fails & no cache exists
 */
async function fetchBundledFallback() {
  try {
    const baseUrl = import.meta.env.BASE_URL || '/';
    const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const url = `${cleanBase}assets/ledger-data.json?t=${Date.now()}`;
    const response = await axios.get(url, { timeout: 6000 });
    if (Array.isArray(response.data) && response.data.length > 0) {
      return response.data;
    }
  } catch (e) {
    console.warn('[Ledger] Bundled asset fallback failed:', e?.message);
  }
  return null;
}

export function useLedgerData() {
  /**
   * Stale-While-Revalidate loader:
   *  - Instant render from memory or IndexedDB cache (fixes 3.7MB localStorage quota failure)
   *  - Fetches live data from GitHub API FIRST (fixes stale APK-bundled snapshot bug)
   *  - Only falls back to bundled asset if completely offline with no cache
   */
  const loadLedgerData = async (forceRefresh = false) => {
    const hasMemoryData = ledgerData.value.length > 0;
    const isFreshEnough =
      lastFetchedAt.value &&
      Date.now() - lastFetchedAt.value.getTime() < STALE_AFTER_MS &&
      (dataSource.value === 'live' || dataSource.value === 'memory');

    // Already have very fresh live data and caller didn't force refresh
    if (hasMemoryData && isFreshEnough && !forceRefresh) {
      return { source: dataSource.value, updated: false };
    }

    // Deduplicate concurrent network calls
    if (inFlightPromise && !forceRefresh) {
      return inFlightPromise;
    }

    error.value = null;

    // Step 1: Hydrate instantly from IndexedDB if memory is empty
    if (!hasMemoryData) {
      loading.value = true;
      const cached = await idbGet();
      if (cached && Array.isArray(cached.data) && cached.data.length > 0) {
        applyLedgerArray(cached.data, 'cache', cached.savedAt || null);
        loading.value = false; // Instant render from cache!
      }
    }

    // Step 2: Fetch freshest data from network (GitHub Contents API -> raw -> bundled fallback)
    isSyncing.value = true;

    const runNetworkSync = async () => {
      try {
        const live = await fetchLiveLedgerFromNetwork();
        if (live && Array.isArray(live.data)) {
          const now = Date.now();
          const changed = applyLedgerArray(live.data, 'live', now);
          // Persist asynchronously to IndexedDB (won't block UI or hit 5MB quota)
          if (changed || forceRefresh) {
            idbSet({
              data: live.data,
              savedAt: now,
              signature: currentSignature
            });
          }
          error.value = null;
          return { source: 'live', updated: changed, via: live.via };
        }

        // Network failed: only fallback to bundled snapshot if we have zero data yet
        if (ledgerData.value.length === 0) {
          const bundled = await fetchBundledFallback();
          if (bundled) {
            applyLedgerArray(bundled, 'bundled', null);
            return { source: 'bundled', updated: true };
          }
          error.value = 'Unable to load ledger data. Check internet connection and tap Retry.';
        }
        return { source: dataSource.value, updated: false, offline: true };
      } catch (err) {
        console.error('[Ledger] Sync failed:', err);
        if (ledgerData.value.length === 0) {
          error.value = 'Ledger data not available. Please check connection or sync from Tally.';
        }
        return { source: dataSource.value, updated: false, error: err };
      } finally {
        loading.value = false;
        isSyncing.value = false;
        inFlightPromise = null;
      }
    };

    const promise = runNetworkSync();
    inFlightPromise = promise;

    // On forced refresh OR when we have no data yet, await network so caller gets fresh state.
    // On normal mount with cached data, return quickly and let background sync update reactively!
    if (forceRefresh || ledgerData.value.length === 0) {
      return await promise;
    }

    return { source: dataSource.value, updated: false, backgroundSyncing: true };
  };

  const updateLedgerDataInMemory = (newCatalog) => {
    if (Array.isArray(newCatalog)) {
      const now = Date.now();
      applyLedgerArray(newCatalog, 'memory', now);
      idbSet({
        data: newCatalog,
        savedAt: now,
        signature: currentSignature
      });
    }
  };

  // Flat list of all ledgers across all groups
  const allLedgers = computed(() => {
    if (!ledgerData.value || !Array.isArray(ledgerData.value)) return [];

    const ledgers = [];
    for (const group of ledgerData.value) {
      if (group.ledgers && Array.isArray(group.ledgers)) {
        for (const l of group.ledgers) {
          ledgers.push({
            ...l,
            groupName: group.groupName
          });
        }
      }
    }

    return ledgers.sort((a, b) => (a.ledgerName || '').localeCompare(b.ledgerName || ''));
  });

  return {
    ledgerData,
    allLedgers,
    loading,
    isSyncing,
    error,
    lastLedgerSync,
    lastFetchedAt,
    dataSource,
    loadLedgerData,
    updateLedgerDataInMemory
  };
}
