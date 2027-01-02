import { ref } from 'vue';
import axios from 'axios';
import { toast } from 'vue3-toastify';
import { Capacitor } from '@capacitor/core';
import { useAppStore } from '../stores/appStore';
import { storeToRefs } from 'pinia';
import { extractColor } from '../utils/colors.js';
import { getCubixAutoImage } from '../utils/cubixAutoLink.js';
import { getParagonEekenAutoImage, isEligibleForFutureAutoLink } from '../utils/paragonEekenAutoLink.js';
import { useGitHubTokenModal, DEFAULT_GITHUB_TOKEN } from './useGitHubTokenModal';
import { markCloudFailed } from '../utils/cloudStatus.js';
import {
    saveStagedBase64,
    getStagedBase64,
    removeStagedBase64,
    clearAllStagedBase64,
    getAllStagedPhotos
} from '../utils/stagedPhotoStorage.js';
import { checkAndNotifyNewArrivals } from '../utils/notifications.js';

const SYNC_KEY = 'sbe_last_sync_timestamp';
const REMOTE_DATA_URL = 'https://raw.githubusercontent.com/sahilsync07/sbe/refs/heads/main/frontend/public/assets/stock-data.json';

/**
 * Fast stream reader that extracts lastSync from the _META_DATA_ header of stock-data.json
 * without downloading the entire 3.8MB catalog.
 */
export async function fetchStockMetadataLastSync() {
    const appStore = useAppStore();

    const applySync = (isoString) => {
        if (!isoString) return null;
        const date = new Date(isoString);
        if (!isNaN(date.getTime())) {
            appStore.setSyncTime(date);
            try {
                localStorage.setItem(SYNC_KEY, isoString);
            } catch (e) {}
            return date;
        }
        return null;
    };

    // 1. Try remote GitHub raw (fast stream of first ~8KB)
    try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);
        const remoteUrl = `${REMOTE_DATA_URL}?t=${Date.now()}`;
        const res = await fetch(remoteUrl, { signal: controller.signal });
        clearTimeout(timeout);
        if (res.ok) {
            if (res.body && res.body.getReader) {
                const reader = res.body.getReader();
                let text = '';
                while (true) {
                    const { done, value } = await reader.read();
                    if (value) {
                        text += new TextDecoder().decode(value);
                        const match = text.match(/"lastSync"\s*:\s*"([^"]+)"/);
                        if (match) {
                            await reader.cancel();
                            const date = applySync(match[1]);
                            if (date) return date;
                        }
                    }
                    if (done || text.length > 25000) break;
                }
            } else {
                const headText = await res.text();
                const match = headText.slice(0, 5000).match(/"lastSync"\s*:\s*"([^"]+)"/);
                if (match) {
                    const date = applySync(match[1]);
                    if (date) return date;
                }
            }
        }
    } catch (e) {
        // Fall through to local bundle
    }

    // 2. Try local bundle assets/stock-data.json
    try {
        const baseUrl = import.meta.env.BASE_URL.endsWith('/')
            ? import.meta.env.BASE_URL
            : `${import.meta.env.BASE_URL}/`;
        const localUrl = `${baseUrl}assets/stock-data.json?t=${Date.now()}`;
        const res = await fetch(localUrl);
        if (res.ok) {
            if (res.body && res.body.getReader) {
                const reader = res.body.getReader();
                let text = '';
                while (true) {
                    const { done, value } = await reader.read();
                    if (value) {
                        text += new TextDecoder().decode(value);
                        const match = text.match(/"lastSync"\s*:\s*"([^"]+)"/);
                        if (match) {
                            await reader.cancel();
                            const date = applySync(match[1]);
                            if (date) return date;
                        }
                    }
                    if (done || text.length > 25000) break;
                }
            } else {
                const headText = await res.text();
                const match = headText.slice(0, 5000).match(/"lastSync"\s*:\s*"([^"]+)"/);
                if (match) {
                    const date = applySync(match[1]);
                    if (date) return date;
                }
            }
        }
    } catch (e) {
        // Fall through to localStorage
    }

    // 3. Fallback to localStorage
    try {
        const saved = localStorage.getItem(SYNC_KEY);
        if (saved) {
            const date = applySync(saved);
            if (date) return date;
        }
    } catch (e) {}

    return null;
}

/**
 * Generate clean, standardized Cloudinary public_id from product name
 * Example: 'PARAGON VERTEX BLK/RED 7*10 @399' -> 'PARAGON_VERTEX_BLK_RED'
 */
export function generateProductPublicId(productName) {
    if (!productName) return `PRODUCT_${Date.now()}`;
    const colorInfo = extractColor(productName);
    let colorSlug = '';
    if (colorInfo && colorInfo.originalTokens && colorInfo.originalTokens.length > 0) {
        colorSlug = colorInfo.originalTokens.join('_').toUpperCase();
    } else if (colorInfo && colorInfo.text) {
        colorSlug = colorInfo.text.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
    }

    // Extract size group (e.g. 6X10, 11X1, 2X5, 6X11) so distinct size groups don't collide
    const sizeMatch = productName.match(/(?:^|[\s\(])(\d{1,2})\s*[xX*]\s*(\d{1,2})(?:[\s\)]|$)/i);
    const sizeSlug = sizeMatch ? `${sizeMatch[1]}X${sizeMatch[2]}`.toUpperCase() : '';

    let clean = productName;
    if (colorInfo && colorInfo.originalTokens) {
        colorInfo.originalTokens.forEach(t => { 
            clean = clean.replace(new RegExp('(?:\\b|[\\/\\-_])' + t + '(?:\\b|[\\/\\-_])', 'gi'), ' '); 
        });
    }
    clean = clean.replace(/((?:RS|MRPP|MRP|MP|@))[\.\s]*(\d+(\.\d+)?)/gi, '');
    clean = clean.replace(/(?:^|[\s\(])(\d{1,2})\s*[xX*]\s*(\d{1,2})(?:[\s\)]|$)/g, ' ');
    clean = clean.replace(/\(\s*\)/g, '');
    clean = clean.replace(/[\/\-\_\.\,\:\&]+/g, ' ');

    const articleSlug = clean.trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_]/g, '').toUpperCase();
    const parts = [articleSlug];
    if (sizeSlug) parts.push(sizeSlug);
    if (colorSlug) parts.push(colorSlug.replace(/[^A-Za-z0-9_]/g, ''));
    const slug = parts.filter(Boolean).join('_').replace(/_+/g, '_').replace(/^_|_$/g, '');
    return slug || `PRODUCT_${Date.now()}`;
}

/**
 * Robust UTF-8 to Base64 encoder that handles arbitrary size without call stack overflow
 */
function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    const len = bytes.byteLength;
    const chunkSize = 8192;
    for (let i = 0; i < len; i += chunkSize) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunkSize, len)));
    }
    return btoa(binary);
}

/**
 * Sequential async queue ensuring GitHub file commits never stomp each other with SHA race conditions
 */
let syncQueuePromise = Promise.resolve();
function enqueueSync(taskFn) {
    const next = syncQueuePromise.then(taskFn, taskFn);
    syncQueuePromise = next.catch(() => {});
    return next;
}

const getGitHubToken = () => {
    return localStorage.getItem('sbe_github_token') || 
           import.meta.env.VITE_GITHUB_TOKEN || 
           DEFAULT_GITHUB_TOKEN || 
           '';
};

/**
 * Direct commit to GitHub repository via GitHub REST API with auto-retry on 409 SHA conflict
 */
async function commitFileToGitHub(filePath, updatedContentString, commitMessage, tokenOverride = null) {
    const token = tokenOverride || getGitHubToken();
    const owner = import.meta.env.VITE_GITHUB_OWNER || 'sahilsync07';
    const repo = import.meta.env.VITE_GITHUB_REPO || 'sbe';
    const branch = import.meta.env.VITE_GITHUB_BRANCH || 'main';

    if (!token) {
        console.warn('[GitHub Sync] No GitHub token configured; skipping direct GitHub commit');
        const err = new Error('No GitHub token configured');
        err.status = 401;
        throw err;
    }

    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`;
    const headers = {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json'
    };

    let retries = 3;
    while (retries > 0) {
        // 1. Fetch current file SHA
        const metaRes = await fetch(`${apiUrl}?ref=${branch}&_t=${Date.now()}`, { headers });
        if (metaRes.status === 401 || metaRes.status === 403) {
            const err = new Error(`GitHub authentication failed (${metaRes.status}): Bad credentials or token expired`);
            err.status = metaRes.status;
            throw err;
        }
        if (!metaRes.ok) {
            throw new Error(`Failed to fetch file SHA for ${filePath} (${metaRes.status})`);
        }
        const metaData = await metaRes.json();
        const currentSha = metaData.sha;

        // 2. Commit update
        const b64Content = utf8ToBase64(updatedContentString);
        const putRes = await fetch(apiUrl, {
            method: 'PUT',
            headers,
            body: JSON.stringify({
                message: commitMessage,
                content: b64Content,
                sha: currentSha,
                branch
            })
        });

        if (putRes.status === 401 || putRes.status === 403) {
            const err = new Error(`GitHub commit authentication failed (${putRes.status}): Bad credentials or token expired`);
            err.status = putRes.status;
            throw err;
        }

        if (putRes.status === 409) {
            console.warn(`[GitHub Sync] SHA conflict on ${filePath}, retrying with fresh SHA...`);
            retries--;
            await new Promise(r => setTimeout(r, 800));
            continue;
        }

        if (!putRes.ok) {
            const errBody = await putRes.json().catch(() => ({}));
            throw new Error(errBody.message || `GitHub commit failed (${putRes.status})`);
        }

        const putData = await putRes.json();
        console.log(`[GitHub Sync] Successfully committed ${filePath}: ${putData.commit?.sha?.slice(0, 7)}`);
        return putData;
    }
    throw new Error(`Failed to commit ${filePath} to GitHub after retry attempts due to SHA conflict`);
}

// Module-scoped reactive pending uploads queue (shared across all components)
const pendingUploads = ref([]);
const PENDING_UPLOADS_KEY = 'sbe_pending_uploads';

// In-memory cache for staged image Base64 data (avoids localStorage size limit)
const stagedBase64Map = new Map();

try {
    const saved = localStorage.getItem(PENDING_UPLOADS_KEY);
    if (saved) {
        pendingUploads.value = JSON.parse(saved);
    }
} catch (e) {
    console.warn('[Pending Uploads] Failed to parse cached pending uploads:', e);
}

// Hydrate in-memory base64 map from IndexedDB on startup
if (typeof window !== 'undefined') {
    getAllStagedPhotos().then(records => {
        records.forEach(r => {
            if (r.productName && r.base64Data) {
                stagedBase64Map.set(r.productName.trim().toLowerCase(), r.base64Data);
            }
        });
    }).catch(() => {});
}

const savePendingUploads = () => {
    try {
        localStorage.setItem(PENDING_UPLOADS_KEY, JSON.stringify(pendingUploads.value));
    } catch (e) {
        console.warn('[Pending Uploads] Failed to cache pending uploads:', e);
    }
};

export function useStockData(isLocal) {
    const appStore = useAppStore();
    const { stockData, isRefreshing, lastSyncTime: lastRefresh } = storeToRefs(appStore);
    const { promptForToken } = useGitHubTokenModal();
    
    const loading = ref(false);
    const error = ref(null);
    const uploading = ref({});
    const uploadErrors = ref({});
    const imageFiles = ref({});
    const CACHE_KEY = 'sbe_stock_data_cache';

    const addPendingUpload = ({ productName, imageUrl, oldImageUrl, groupName, status = 'uploaded', base64Data = null, publicId = '' }) => {
        const norm = (productName || '').trim().toLowerCase();
        const existingIndex = pendingUploads.value.findIndex(u => (u.productName || '').trim().toLowerCase() === norm);
        const resolvedPublicId = publicId || (existingIndex !== -1 ? pendingUploads.value[existingIndex].publicId : '') || generateProductPublicId(productName);
        const record = {
            productName,
            publicId: resolvedPublicId,
            imageUrl: imageUrl || null,
            oldImageUrl: oldImageUrl !== undefined ? oldImageUrl : (existingIndex !== -1 ? pendingUploads.value[existingIndex].oldImageUrl : null),
            groupName: groupName || '',
            status,
            timestamp: Date.now()
        };
        if (existingIndex !== -1) {
            pendingUploads.value[existingIndex] = record;
        } else {
            pendingUploads.value.push(record);
        }
        if (base64Data) {
            stagedBase64Map.set(norm, base64Data);
            saveStagedBase64(productName, base64Data, resolvedPublicId);
        } else if (imageUrl === null) {
            stagedBase64Map.delete(norm);
            removeStagedBase64(productName);
        }
        savePendingUploads();
    };

    const discardPendingUpload = (productName) => {
        const norm = (productName || '').trim().toLowerCase();
        const idx = pendingUploads.value.findIndex(u => (u.productName || '').trim().toLowerCase() === norm);
        if (idx === -1) return;
        const item = pendingUploads.value[idx];

        // Revert in-memory stockData
        if (stockData.value && Array.isArray(stockData.value)) {
            stockData.value.forEach(group => {
                (group.products || []).forEach(p => {
                    if ((p.productName || '').trim().toLowerCase() === norm) {
                        p.imageUrl = item.oldImageUrl || null;
                        p.secondaryImageUrl = item.oldImageUrl || null;
                        if (!item.oldImageUrl) delete p.imageUploadedAt;
                    }
                });
            });
            try {
                localStorage.setItem(CACHE_KEY, JSON.stringify(stockData.value));
            } catch (e) {}
        }

        stagedBase64Map.delete(norm);
        removeStagedBase64(productName);
        pendingUploads.value.splice(idx, 1);
        savePendingUploads();
        toast.info(`Discarded changes for ${productName}`);
    };

    const clearPendingUploads = (revert = false) => {
        if (revert && stockData.value && Array.isArray(stockData.value)) {
            pendingUploads.value.forEach(item => {
                const norm = (item.productName || '').trim().toLowerCase();
                stockData.value.forEach(group => {
                    (group.products || []).forEach(p => {
                        if ((p.productName || '').trim().toLowerCase() === norm) {
                            p.imageUrl = item.oldImageUrl || null;
                            p.secondaryImageUrl = item.oldImageUrl || null;
                            if (!item.oldImageUrl) delete p.imageUploadedAt;
                        }
                    });
                });
            });
            try {
                localStorage.setItem(CACHE_KEY, JSON.stringify(stockData.value));
            } catch (e) {}
        }
        stagedBase64Map.clear();
        clearAllStagedBase64();
        pendingUploads.value = [];
        localStorage.removeItem(PENDING_UPLOADS_KEY);
    };

    // Check if truly on a local node dev server (native mobile devices should always fetch live remote)
    const isLocalMachine = () => {
        if (Capacitor.isNativePlatform()) return false;
        if (isLocal && isLocal.value !== undefined) return isLocal.value;
        return window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    };

    // Safely extract and apply metadata timestamp from any data array
    const extractAndApplyMetadata = (dataArray) => {
        if (!dataArray || !Array.isArray(dataArray)) return;
        const metaItem = dataArray.find(g => g.groupName === '_META_DATA_' || g.group === '_META_DATA_');
        if (metaItem && metaItem.lastSync) {
            const syncDate = new Date(metaItem.lastSync);
            if (!isNaN(syncDate.getTime())) {
                lastRefresh.value = syncDate;
                appStore.setSyncTime(syncDate);
                try {
                    localStorage.setItem(SYNC_KEY, metaItem.lastSync);
                } catch (e) {}
            }
        }
    };

    // Initialize persisted sync time immediately
    try {
        const savedSync = localStorage.getItem(SYNC_KEY);
        if (savedSync && !lastRefresh.value) {
            const parsed = new Date(savedSync);
            if (!isNaN(parsed.getTime())) {
                lastRefresh.value = parsed;
                appStore.setSyncTime(parsed);
            }
        }
    } catch (e) {}

    // Helper: Custom Grouping Interceptor
    const processCustomGroups = (data) => {
        if (!Array.isArray(data)) return data;

        // Custom Rule: P-TOES PARALITE
        const targetName = "P-TOES PARALITE";
        let foundProduct = null;

        for (let i = 0; i < data.length; i++) {
            const group = data[i];
            if (!group.products || group.groupName === '_META_DATA_') continue;
            const pIndex = group.products.findIndex(p => p.productName && p.productName.toUpperCase() === targetName);

            if (pIndex !== -1) {
                foundProduct = group.products[pIndex];
                group.products.splice(pIndex, 1);
                break;
            }
        }

        if (foundProduct) {
            const existingGroup = data.find(g => g.groupName === targetName);
            if (!existingGroup) {
                data.push({
                    groupName: targetName,
                    products: [foundProduct],
                    isSpecial: true
                });
            }
        }

        // Extract Ajanta from Airson into its own group
        const airsonGroup = data.find(g => g.groupName === 'Airson' || g.group === 'Airson');
        if (airsonGroup && airsonGroup.brands) {
            const ajantaBrands = airsonGroup.brands.filter(b => b.brand === 'AJANTA');
            if (ajantaBrands.length > 0) {
                airsonGroup.brands = airsonGroup.brands.filter(b => b.brand !== 'AJANTA');
                if (!data.some(g => g.groupName === 'AJANTA')) {
                    data.push({
                        groupName: 'AJANTA',
                        group: 'AJANTA',
                        brands: ajantaBrands,
                        products: ajantaBrands.flatMap(b => b.products || [])
                    });
                }
            }
        }

        // Auto-link verified sbe-photos URLs for imageless Cubix articles
        // and future Paragon/Eeken/Flatlite entries only (older SKUs untouched).
        for (const group of data) {
            if (!group.products || group.groupName === '_META_DATA_') continue;
            for (const p of group.products) {
                if (!p.imageUrl && p.productName) {
                    const autoUrl =
                        getCubixAutoImage(p.productName) ||
                        (isEligibleForFutureAutoLink(p)
                            ? getParagonEekenAutoImage(p.productName, group.groupName)
                            : null);
                    if (autoUrl) {
                        p.imageUrl = autoUrl;
                        if (!p.secondaryImageUrl) p.secondaryImageUrl = autoUrl;
                    }
                }
            }
        }

        return data;
    };

    // Fetch Initial Data
    const loadStockData = async () => {
        loading.value = true;
        let hasData = false;

        try {
            // --- Tier 1: LocalStorage Cache (Instant) ---
            const cached = localStorage.getItem(CACHE_KEY);
            if (cached) {
                try {
                    const parsed = JSON.parse(cached);
                    if (parsed && Array.isArray(parsed)) {
                        extractAndApplyMetadata(parsed);
                        stockData.value = processCustomGroups(parsed);
                        hasData = true;
                        loading.value = false;
                        console.log("Loaded stock data from LocalStorage Cache (Tier 1), sync:", lastRefresh.value);
                    }
                } catch (e) {
                    console.error("Cache parse error", e);
                    localStorage.removeItem(CACHE_KEY);
                }
            }

            // --- Tier 2: Local Bundle (Fast Fallback for First Time) ---
            if (!hasData) {
                try {
                    const baseUrl = import.meta.env.BASE_URL.endsWith('/')
                        ? import.meta.env.BASE_URL
                        : `${import.meta.env.BASE_URL}/`;

                    const localUrl = `${baseUrl}assets/stock-data.json`;
                    console.log("Attempting Local Bundle fetch:", localUrl);

                    const response = await fetch(`${localUrl}?t=${Date.now()}`);
                    if (response.ok) {
                        const localData = await response.json();
                        extractAndApplyMetadata(localData);
                        stockData.value = processCustomGroups(localData);
                        hasData = true;
                        loading.value = false;
                        console.log("Loaded stock data from Local Bundle (Tier 2), sync:", lastRefresh.value);

                        try {
                            localStorage.setItem(CACHE_KEY, JSON.stringify(localData));
                        } catch (e) { }
                    }
                } catch (localErr) {
                    console.warn("Local Bundle fetch failed:", localErr);
                }
            }

            // --- Tier 3: Live Network Fetch (Always Validate) ---
            try {
                if (isLocalMachine()) {
                    console.log("Skipping Live Fetch on local machine.");
                    return;
                }
                console.log("Starting Background Live Fetch (Tier 3)...");

                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 7000);

                const liveUrl = REMOTE_DATA_URL;

                // Simple GET request without custom headers avoids CORS OPTIONS preflight check
                const response = await fetch(`${liveUrl}?t=${Date.now()}`, {
                    signal: controller.signal
                });
                clearTimeout(timeoutId);

                if (response.ok) {
                    const liveData = await response.json();
                    extractAndApplyMetadata(liveData);
                    stockData.value = processCustomGroups(liveData);

                    try {
                        localStorage.setItem(CACHE_KEY, JSON.stringify(liveData));
                    } catch (e) {}

                    console.log("Updated stock data from Live URL (Tier 3), sync:", lastRefresh.value);
                    checkAndNotifyNewArrivals(stockData.value);
                }
            } catch (liveErr) {
                console.warn("Background live fetch failed or timed out:", liveErr);
                if (!hasData) {
                    error.value = "Failed to load stock data. Please check connection.";
                }
            }

            // Final Metadata Clean-up for views
            if (stockData.value && Array.isArray(stockData.value) && stockData.value.length > 0) {
                extractAndApplyMetadata(stockData.value);
                const data = stockData.value;
                const metaIndex = data.findIndex((g) => g.groupName === "_META_DATA_");
                if (metaIndex !== -1) {
                    data.splice(metaIndex, 1);
                }
                error.value = null;
            }
        } finally {
            loading.value = false;
        }
    };

    // Update Data (Admin)
    const updateStockData = async () => {
        loading.value = true;
        error.value = null;
        const toastId = toast.loading("Syncing stock & ledger data from Tally... Please wait.", { autoClose: false, closeButton: false });
        try {
            const response = await axios.post(
                `${import.meta.env.VITE_BACKEND_URL}/api/updateStockData`,
                {},
                { timeout: 180000 } // 3 minutes timeout to give Tally ample time to compute stock & voucher summaries
            );
            
            const resData = response.data;
            let data = resData.data;

            toast.remove(toastId);

            if (resData.tallyError || resData.message?.includes('existing data') || resData.message?.includes('Tally unavailable')) {
                toast.warning('Tally is offline — showing cached data', { autoClose: 4000 });
                return;
            }

            if (!data || !Array.isArray(data)) {
                toast.error('Unexpected response: ' + (resData.message || 'No data returned'), { autoClose: 4000 });
                return;
            }

            extractAndApplyMetadata(data);
            stockData.value = processCustomGroups(data);
            
            try {
                localStorage.setItem(CACHE_KEY, JSON.stringify(data));
            } catch (e) {}

            const metaIndex = data.findIndex((g) => g.groupName === "_META_DATA_");
            if (metaIndex !== -1) {
                data.splice(metaIndex, 1);
            }

            toast.success(`✓ Stock synced (${data.length} brands updated)!`, { autoClose: 3000 });
            checkAndNotifyNewArrivals(stockData.value);
        } catch (err) {
            console.error(err);
            toast.remove(toastId);

            let userMsg = '';
            if (err.code === 'ERR_NETWORK' || err.message?.includes('Network Error') || err.code === 'ECONNREFUSED') {
                userMsg = 'Sync server is offline or unreachable (Make sure local sync server is running).';
            } else if (err.code === 'ECONNABORTED' || err.message?.includes('timeout')) {
                userMsg = 'Sync request timed out after waiting. Please verify Tally connection and ensure Tally is responsive.';
            } else {
                userMsg = err.response?.data?.error || err.response?.data?.message || err.message || 'Failed to update stock';
            }

            error.value = userMsg;
            toast.error(userMsg, { autoClose: 4500 });
        } finally {
            loading.value = false;
        }
    };

    const handleFileChange = (event, productName) => {
        const file = event?.target?.files?.[0];
        if (file) {
            imageFiles.value[productName] = file;
            uploadErrors.value[productName] = null;
        }
    };

    const syncImageChange = async (productName, newImageUrl) => {
        const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3000';
        let backendSuccess = false;

        // Step 1: Attempt local backend first (PC with server running, 2500ms timeout)
        try {
            const endpoint = newImageUrl ? `${backendUrl}/api/updateImage` : `${backendUrl}/api/removeImage`;
            const payload = newImageUrl ? { productName, imageUrl: newImageUrl } : { productName };
            const res = await axios.post(endpoint, payload, { 
                timeout: 2500,
                validateStatus: (status) => status < 500 // Don't throw Axios error on 404 or non-200 responses
            });
            if (res.status === 200 && res.data?.success !== false) {
                backendSuccess = true;
                console.log(`[Sync] Step 1 passed: Updated via local backend for ${productName}`);
                return { success: true, via: 'backend' };
            }
        } catch (backendErr) {
            console.log(`[Sync] Step 1: Local backend offline or bypassed (${backendErr.message}), falling back to direct GitHub sync`);
        }

        // Step 2 & 3: GitHub direct sync
        return await enqueueSync(async () => {
            // Step 2: Check if GitHub token is already present
            let token = getGitHubToken();

            // Step 3: If token not present, prompt user with modal
            if (!token) {
                console.log('[Sync] Step 3: GitHub token missing, prompting user via modal...');
                token = await promptForToken('missing');
                if (!token) {
                    console.warn('[Sync] User canceled GitHub token modal');
                    return { success: false, reason: 'canceled' };
                }
            }

            // Always fetch the freshest remote stock-data to prevent overwriting parallel updates
            let fullCatalog = null;
            try {
                const res = await fetch(`${REMOTE_DATA_URL}?_t=${Date.now()}`);
                if (res.ok) {
                    fullCatalog = await res.json();
                }
            } catch (e) {
                console.warn('[Sync] Could not fetch remote catalog, falling back to local memory:', e.message);
            }
            if (!fullCatalog || !Array.isArray(fullCatalog) || fullCatalog.length === 0) {
                fullCatalog = stockData.value;
            }

            if (!fullCatalog || !Array.isArray(fullCatalog)) {
                throw new Error('Catalog data not available for GitHub sync');
            }

            // Update catalog image reference with case-insensitive & trimmed matching
            const targetNorm = (productName || '').trim().toLowerCase();
            fullCatalog.forEach(group => {
                if (!group.products || !Array.isArray(group.products)) return;
                group.products.forEach(p => {
                    const prodNorm = (p.productName || '').trim().toLowerCase();
                    if (p.productName === productName || (prodNorm && prodNorm === targetNorm)) {
                        p.imageUrl = newImageUrl || null;
                        if (newImageUrl) {
                            p.secondaryImageUrl = newImageUrl;
                            p.imageUploadedAt = new Date().toISOString();
                        } else {
                            p.secondaryImageUrl = null;
                            delete p.imageUploadedAt;
                        }
                    }
                });
            });

            const jsonString = JSON.stringify(fullCatalog, null, 2);
            const commitMessage = newImageUrl ? `Update image for ${productName}` : `Remove image for ${productName}`;

            // Helper to execute commits with automatic expired-token handling (Step 3 popup if 401)
            const executeCommit = async (currentToken) => {
                try {
                    const resFrontend = await commitFileToGitHub('frontend/public/assets/stock-data.json', jsonString, commitMessage, currentToken);
                    if (!resFrontend) {
                        return { success: false, reason: 'commit_failed' };
                    }

                    // Mirror commit to sbe-hub
                    try {
                        await commitFileToGitHub('sbe-hub/public/assets/stock-data.json', jsonString, commitMessage, currentToken);
                    } catch (hubErr) {
                        console.warn('[Sync] SBE Hub mirror sync non-fatal warning:', hubErr.message);
                    }

                    return { success: true, via: 'github' };
                } catch (commitErr) {
                    if (commitErr.status === 401 || commitErr.status === 403 || commitErr.message?.includes('401') || commitErr.message?.includes('Bad credentials')) {
                        console.warn('[Sync] GitHub token expired or unauthorized (401), prompting user...');
                        const freshToken = await promptForToken('expired');
                        if (freshToken) {
                            const resRetry = await commitFileToGitHub('frontend/public/assets/stock-data.json', jsonString, commitMessage, freshToken);
                            try {
                                await commitFileToGitHub('sbe-hub/public/assets/stock-data.json', jsonString, commitMessage, freshToken);
                            } catch (hubErr) {}
                            return { success: true, via: 'github' };
                        }
                        return { success: false, reason: 'expired' };
                    }
                    throw commitErr;
                }
            };

            return await executeCommit(token);
        });
    };

    /**
     * Compress image before upload using native Canvas API (reduces 4-8MB camera photo to ~120KB)
     */
    const compressImageFile = async (file, maxWidth = 1200, maxHeight = 1200, quality = 0.82) => {
        if (!file || !file.type || !file.type.startsWith('image/')) return file;
        return new Promise((resolve) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                URL.revokeObjectURL(url);
                let { width, height } = img;
                if (width > maxWidth || height > maxHeight) {
                    if (width > height) {
                        height = Math.round((height * maxWidth) / width);
                        width = maxWidth;
                    } else {
                        width = Math.round((width * maxHeight) / height);
                        height = maxHeight;
                    }
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                canvas.toBlob(
                    (blob) => {
                        if (blob && blob.size < file.size) {
                            resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
                        } else {
                            resolve(file);
                        }
                    },
                    'image/jpeg',
                    quality
                );
            };
            img.onerror = () => resolve(file);
            img.src = url;
        });
    };

    /**
     * Push all staged photo binaries to sahilsync07/sbe-photos in ONE single combined Git commit
     * using the GitHub Git Database API (Blobs -> Tree -> Commit -> Ref update)
     */
    const batchUploadToGitHubPhotosRepo = async (items, token) => {
        if (!token) throw new Error('No GitHub token available for CDN upload');

        // Deduplicate items by publicId (keeping the latest)
        const dedupedMap = new Map();
        items.forEach(it => {
            const pid = it.publicId || generateProductPublicId(it.productName);
            if (it.base64Data && pid) {
                dedupedMap.set(pid, { ...it, publicId: pid });
            }
        });
        const uploadItems = Array.from(dedupedMap.values());
        if (uploadItems.length === 0) return { success: true, count: 0, cdnMap: new Map() };

        console.log(`[Batch Photos CDN] Creating Git blobs for ${uploadItems.length} photos...`);

        // 1. Create Git blobs for each photo in parallel
        const treeEntries = await Promise.all(uploadItems.map(async (item) => {
            const blobRes = await fetch(`https://api.github.com/repos/sahilsync07/sbe-photos/git/blobs`, {
                method: 'POST',
                headers: {
                    'Authorization': `token ${token}`,
                    'Accept': 'application/vnd.github.v3+json',
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    content: item.base64Data,
                    encoding: 'base64'
                })
            });

            if (!blobRes.ok) {
                const err = await blobRes.json().catch(() => ({}));
                const error = new Error(`Failed to create blob for ${item.publicId}: ${err.message || blobRes.status}`);
                error.status = blobRes.status;
                throw error;
            }

            const blobData = await blobRes.json();
            return {
                path: `photos/${item.publicId}.jpg`,
                mode: '100644',
                type: 'blob',
                sha: blobData.sha,
                publicId: item.publicId
            };
        }));

        // 2. Fetch current main branch commit SHA
        const refRes = await fetch(`https://api.github.com/repos/sahilsync07/sbe-photos/git/refs/heads/main`, {
            headers: {
                'Authorization': `token ${token}`,
                'Accept': 'application/vnd.github.v3+json'
            }
        });
        if (!refRes.ok) {
            const err = await refRes.json().catch(() => ({}));
            const error = new Error(`Could not fetch main ref for sbe-photos: ${err.message || refRes.status}`);
            error.status = refRes.status;
            throw error;
        }
        const refData = await refRes.json();
        const parentCommitSha = refData.object.sha;

        // 3. Fetch parent commit tree SHA
        const commitRes = await fetch(`https://api.github.com/repos/sahilsync07/sbe-photos/git/commits/${parentCommitSha}`, {
            headers: {
                'Authorization': `token ${token}`,
                'Accept': 'application/vnd.github.v3+json'
            }
        });
        if (!commitRes.ok) {
            const err = await commitRes.json().catch(() => ({}));
            const error = new Error(`Could not fetch parent commit for sbe-photos: ${err.message || commitRes.status}`);
            error.status = commitRes.status;
            throw error;
        }
        const commitData = await commitRes.json();
        const baseTreeSha = commitData.tree.sha;

        // 4. Create new Git tree with all photo blobs
        const newTreeRes = await fetch(`https://api.github.com/repos/sahilsync07/sbe-photos/git/trees`, {
            method: 'POST',
            headers: {
                'Authorization': `token ${token}`,
                'Accept': 'application/vnd.github.v3+json',
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                base_tree: baseTreeSha,
                tree: treeEntries.map(({ path, mode, type, sha }) => ({ path, mode, type, sha }))
            })
        });
        if (!newTreeRes.ok) {
            const err = await newTreeRes.json().catch(() => ({}));
            const error = new Error(`Could not create tree for sbe-photos: ${err.message || newTreeRes.status}`);
            error.status = newTreeRes.status;
            throw error;
        }
        const newTreeData = await newTreeRes.json();

        // 5. Create ONE single Git commit
        const newCommitRes = await fetch(`https://api.github.com/repos/sahilsync07/sbe-photos/git/commits`, {
            method: 'POST',
            headers: {
                'Authorization': `token ${token}`,
                'Accept': 'application/vnd.github.v3+json',
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                message: `Upload photos for ${uploadItems.length} article${uploadItems.length > 1 ? 's' : ''}`,
                tree: newTreeData.sha,
                parents: [parentCommitSha]
            })
        });
        if (!newCommitRes.ok) {
            const err = await newCommitRes.json().catch(() => ({}));
            const error = new Error(`Could not create commit for sbe-photos: ${err.message || newCommitRes.status}`);
            error.status = newCommitRes.status;
            throw error;
        }
        const newCommitData = await newCommitRes.json();

        // 6. Update main branch ref
        const updateRefRes = await fetch(`https://api.github.com/repos/sahilsync07/sbe-photos/git/refs/heads/main`, {
            method: 'PATCH',
            headers: {
                'Authorization': `token ${token}`,
                'Accept': 'application/vnd.github.v3+json',
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                sha: newCommitData.sha,
                force: false
            })
        });
        if (!updateRefRes.ok) {
            const err = await updateRefRes.json().catch(() => ({}));
            const error = new Error(`Could not update ref for sbe-photos: ${err.message || updateRefRes.status}`);
            error.status = updateRefRes.status;
            throw error;
        }

        console.log(`[Batch Photos CDN] ✓ Successfully committed ${uploadItems.length} photos to sbe-photos in 1 commit: ${newCommitData.sha}`);

        const cdnMap = new Map();
        const shortSha = newCommitData.sha ? newCommitData.sha.slice(0, 7) : 'main';
        treeEntries.forEach(entry => {
            cdnMap.set(entry.publicId, `https://cdn.jsdelivr.net/gh/sahilsync07/sbe-photos@${shortSha}/${entry.path}`);
        });

        return {
            success: true,
            count: uploadItems.length,
            commitSha: newCommitData.sha,
            cdnMap
        };
    };

    /**
     * Upload helper for a single Cloudinary instance with resilience against preset restrictions
     */
    const uploadToCloudinaryInstance = async (file, cloudConfig, publicId) => {
        const { cloudName, uploadPreset, folder } = cloudConfig;
        const formData = new FormData();
        formData.append('file', file);
        formData.append('upload_preset', uploadPreset);
        if (publicId) formData.append('public_id', publicId);
        if (folder) formData.append('folder', folder);

        let res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
            method: 'POST',
            body: formData
        });

        // Resilient fallback: If preset disallows custom public_id, retry without public_id
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            if (errData.error?.message?.toLowerCase().includes('public_id')) {
                console.warn(`[Cloudinary ${cloudName}] Preset does not permit public_id override; retrying without public_id...`);
                const fallbackFormData = new FormData();
                fallbackFormData.append('file', file);
                fallbackFormData.append('upload_preset', uploadPreset);
                if (folder) fallbackFormData.append('folder', folder);
                res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
                    method: 'POST',
                    body: fallbackFormData
                });
            }
        }

        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error?.message || `HTTP ${res.status}`);
        }

        const data = await res.json();
        if (!data.secure_url) {
            throw new Error('No secure_url returned from Cloudinary');
        }
        return data.secure_url;
    };

    const uploadImage = async (productOrName, fileOverride = null) => {
        const productName = typeof productOrName === 'object' ? productOrName?.productName : productOrName;
        if (!productName) return null;

        const file = fileOverride || imageFiles.value[productName];
        if (!file) {
            toast.warning('Please select an image file first.', { autoClose: 2500 });
            return null;
        }

        // Dual-Cloud Configuration: Primary and Secondary with automatic failover
        const clouds = [
            {
                name: 'Primary',
                cloudName: import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || 'dg365ewal',
                uploadPreset: import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || 'sbe-stock',
                folder: import.meta.env.VITE_CLOUDINARY_FOLDER || ''
            },
            {
                name: 'Secondary',
                cloudName: import.meta.env.VITE_CLOUDINARY_SECONDARY_CLOUD_NAME || 'dieqsg5tr',
                uploadPreset: import.meta.env.VITE_CLOUDINARY_SECONDARY_UPLOAD_PRESET || 'e-sbe-pics',
                folder: import.meta.env.VITE_CLOUDINARY_SECONDARY_FOLDER || 'e-sbe'
            }
        ];

        uploading.value[productName] = true;
        uploadErrors.value[productName] = null;
        const toastId = toast.loading(`Uploading photo for ${productName}...`, { autoClose: false, closeButton: false });

        try {
            const publicId = generateProductPublicId(productName);
            let newImageUrl = null;
            let lastError = null;
            let usedProvider = null;

            // 1. Compress image client-side to ~120KB for fast, lightweight upload
            let uploadFile = file;
            try {
                uploadFile = await compressImageFile(file);
                console.log(`[Upload] Image compressed: ${(file.size / 1024).toFixed(0)}KB -> ${(uploadFile.size / 1024).toFixed(0)}KB`);
            } catch (compErr) {
                console.warn('[Upload] Image compression skipped:', compErr.message);
            }

            // 2. Read image as Base64 for batch CDN commit on final Push
            let base64Data = null;
            try {
                base64Data = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => {
                        const res = String(reader.result || '');
                        resolve(res.split(',')[1] || '');
                    };
                    reader.onerror = reject;
                    reader.readAsDataURL(uploadFile);
                });
            } catch (b64Err) {
                console.warn('[Upload] Failed to convert image to Base64:', b64Err.message);
            }

            // 3. Spontaneous Cloudinary Upload (Zero Git lock collisions, instant live preview)
            for (const cloud of clouds) {
                if (!cloud.cloudName || !cloud.uploadPreset) continue;
                if (cloud.name === 'Primary') continue;
                try {
                    console.log(`[Multi-Cloud] Spontaneously uploading via ${cloud.name} Cloud (${cloud.cloudName})...`);
                    newImageUrl = await uploadToCloudinaryInstance(uploadFile, cloud, publicId);
                    usedProvider = cloud.name;
                    console.log(`[Multi-Cloud] ✓ Spontaneous upload succeeded via ${cloud.name} Cloud: ${newImageUrl}`);
                    break;
                } catch (cloudErr) {
                    console.warn(`[Multi-Cloud] ⚠️ ${cloud.name} Cloud (${cloud.cloudName}) failed: ${cloudErr.message}`);
                    markCloudFailed(cloud.cloudName);
                    lastError = cloudErr;
                }
            }

            // Fallback: If Cloudinary fails/offline, use local dataUrl for instant on-device preview
            if (!newImageUrl && base64Data) {
                newImageUrl = `data:image/jpeg;base64,${base64Data}`;
                usedProvider = 'Local-Preview';
                console.log(`[Multi-Cloud] Using instant local preview dataUrl for ${productName}`);
            }

            if (!newImageUrl) {
                throw new Error(`Upload failed on image providers. Last error: ${lastError?.message || 'Unknown error'}`);
            }

            // 4. Instant Optimistic UI & localStorage update (Zero latency on screen)
            const nowIso = new Date().toISOString();
            const targetNorm = (productName || '').trim().toLowerCase();
            let oldImageUrl = null;
            if (stockData.value && Array.isArray(stockData.value)) {
                stockData.value.forEach(group => {
                    (group.products || []).forEach(p => {
                        const prodNorm = (p.productName || '').trim().toLowerCase();
                        if (p.productName === productName || (prodNorm && prodNorm === targetNorm)) {
                            if (!oldImageUrl && p.imageUrl) oldImageUrl = p.imageUrl;
                            p.imageUrl = newImageUrl;
                            p.secondaryImageUrl = newImageUrl;
                            p.imageUploadedAt = nowIso;
                        }
                    });
                });
                try {
                    localStorage.setItem(CACHE_KEY, JSON.stringify(stockData.value));
                } catch (e) {}
            }

            if (typeof productOrName === 'object' && productOrName) {
                if (!oldImageUrl && productOrName.imageUrl) oldImageUrl = productOrName.imageUrl;
                productOrName.imageUrl = newImageUrl;
                productOrName.secondaryImageUrl = newImageUrl;
                productOrName.imageUploadedAt = nowIso;
            }

            delete imageFiles.value[productName];

            // 5. Stage into pendingUploads session queue (BATCH GITHUB COMMITS TO PREVENT ACTIONS COLLISION)
            addPendingUpload({
                productName,
                publicId,
                base64Data, // held in session for batch push to sbe-photos
                imageUrl: newImageUrl,
                oldImageUrl,
                groupName: typeof productOrName === 'object' ? productOrName?.groupName : '',
                status: 'uploaded'
            });

            // If local machine dev server is running, inform local server non-blockingly
            if (isLocalMachine()) {
                try {
                    axios.post(`${import.meta.env.VITE_BACKEND_URL || 'http://localhost:3000'}/api/updateImage`, {
                        productName,
                        imageUrl: newImageUrl
                    }, { timeout: 1500 }).catch(() => {});
                } catch (e) {}
            }

            toast.remove(toastId);
            toast.success(`✓ Photo uploaded! Staged in session (${pendingUploads.value.length} pending commit)`, { autoClose: 3500 });
            return newImageUrl;
        } catch (err) {
            console.error('Error uploading image:', err);
            toast.remove(toastId);
            uploadErrors.value[productName] = err.message;
            toast.error(`Upload failed: ${err.message}`, { autoClose: 4500 });
            return null;
        } finally {
            toast.remove(toastId);
            uploading.value[productName] = false;
        }
    };

    const deleteImage = async (productOrName) => {
        const productName = typeof productOrName === 'object' ? productOrName?.productName : productOrName;
        if (!productName) return false;

        if (!confirm(`Are you sure you want to remove the photo for "${productName}"?`)) {
            return false;
        }

        uploading.value[productName] = true;
        const toastId = toast.loading(`Removing photo for ${productName}...`, { autoClose: false, closeButton: false });

        try {
            // 1. Instant Optimistic UI & localStorage update (clears both imageUrl and secondaryImageUrl)
            const targetNorm = (productName || '').trim().toLowerCase();
            let existingImageUrl = null;
            if (stockData.value && Array.isArray(stockData.value)) {
                stockData.value.forEach(group => {
                    (group.products || []).forEach(p => {
                        const prodNorm = (p.productName || '').trim().toLowerCase();
                        if (p.productName === productName || (prodNorm && prodNorm === targetNorm)) {
                            if (!existingImageUrl && p.imageUrl) existingImageUrl = p.imageUrl;
                            p.imageUrl = null;
                            p.secondaryImageUrl = null;
                            delete p.imageUploadedAt;
                        }
                    });
                });
                try {
                    localStorage.setItem(CACHE_KEY, JSON.stringify(stockData.value));
                } catch (e) {}
            }

            if (typeof productOrName === 'object' && productOrName) {
                if (!existingImageUrl && productOrName.imageUrl) existingImageUrl = productOrName.imageUrl;
                productOrName.imageUrl = null;
                productOrName.secondaryImageUrl = null;
                delete productOrName.imageUploadedAt;
            }

            delete imageFiles.value[productName];

            // Invalidate local Web CacheStorage so deleted image doesn't linger
            if (typeof window !== 'undefined' && 'caches' in window && existingImageUrl) {
                try {
                    caches.open('sbe-images-v1').then(cache => cache.delete(existingImageUrl)).catch(() => {});
                } catch (e) {}
            }

            // 2. Stage deletion into pendingUploads session queue (BATCH COMMITS)
            addPendingUpload({
                productName,
                imageUrl: null,
                oldImageUrl: existingImageUrl,
                groupName: typeof productOrName === 'object' ? productOrName?.groupName : '',
                status: 'deleted'
            });

            if (isLocalMachine()) {
                try {
                    axios.post(`${import.meta.env.VITE_BACKEND_URL || 'http://localhost:3000'}/api/removeImage`, {
                        productName
                    }, { timeout: 1500 }).catch(() => {});
                } catch (e) {}
            }

            toast.remove(toastId);
            toast.info(`Photo removed! Staged in session (${pendingUploads.value.length} pending commit)`, { autoClose: 3000 });
            return true;
        } catch (err) {
            console.error('Error removing image:', err);
            toast.remove(toastId);
            toast.error(`Failed to remove photo: ${err.message}`, { autoClose: 4000 });
            return false;
        } finally {
            toast.remove(toastId);
            uploading.value[productName] = false;
        }
    };

    /**
     * Push all local image additions/updates to GitHub repository in one batch
     */
    const pushPendingPhotosToGitHub = async () => {
        let token = getGitHubToken();
        if (!token) {
            token = await promptForToken('missing');
            if (!token) {
                toast.warning('GitHub Sync Token required to commit pending photos.', { autoClose: 4000 });
                return { success: false, reason: 'no_token' };
            }
        }

        const toastId = toast.loading('Checking local photos against GitHub...', { autoClose: false, closeButton: false });

        try {
            // 1. Fetch live remote catalog
            const res = await fetch(`${REMOTE_DATA_URL}?_t=${Date.now()}`);
            if (!res.ok) throw new Error(`Could not fetch remote catalog (HTTP ${res.status})`);
            const remoteCatalog = await res.json();

            // Map remote products by productName
            const remoteMap = new Map();
            remoteCatalog.forEach(g => {
                (g.products || []).forEach(p => {
                    remoteMap.set(p.productName, p);
                });
            });

            // 2. Scan local catalog for new / updated imageUrls
            const localCatalog = stockData.value || [];
            const pendingUpdates = [];

            localCatalog.forEach(g => {
                (g.products || []).forEach(p => {
                    if (p.imageUrl) {
                        const remoteP = remoteMap.get(p.productName);
                        if (!remoteP || remoteP.imageUrl !== p.imageUrl) {
                            pendingUpdates.push({
                                productName: p.productName,
                                imageUrl: p.imageUrl,
                                imageUploadedAt: p.imageUploadedAt || new Date().toISOString()
                            });
                        }
                    }
                });
            });

            if (pendingUpdates.length === 0) {
                toast.remove(toastId);
                toast.info('Catalog is already up to date with GitHub! (0 pending photos)', { autoClose: 3000 });
                return { success: true, count: 0 };
            }

            toast.remove(toastId);
            const commitToastId = toast.loading(`Committing ${pendingUpdates.length} photos to GitHub...`, { autoClose: false, closeButton: false });

            // 3. Apply updates to remote catalog
            pendingUpdates.forEach(u => {
                const remoteP = remoteMap.get(u.productName);
                if (remoteP) {
                    remoteP.imageUrl = u.imageUrl;
                    remoteP.imageUploadedAt = u.imageUploadedAt;
                }
            });

            const jsonString = JSON.stringify(remoteCatalog, null, 2);
            const commitMessage = `feat(catalog): sync ${pendingUpdates.length} photos from mobile`;

            // Helper to execute commit with expired-token retry
            const doCommit = async (currentToken) => {
                try {
                    await commitFileToGitHub('frontend/public/assets/stock-data.json', jsonString, commitMessage, currentToken);
                    try {
                        await commitFileToGitHub('sbe-hub/public/assets/stock-data.json', jsonString, commitMessage, currentToken);
                    } catch (hubErr) {
                        console.warn('[Sync] SBE Hub mirror warning:', hubErr.message);
                    }
                } catch (commitErr) {
                    if (commitErr.status === 401 || commitErr.status === 403 || commitErr.message?.includes('401') || commitErr.message?.includes('Bad credentials')) {
                        const freshToken = await promptForToken('expired');
                        if (freshToken) {
                            await commitFileToGitHub('frontend/public/assets/stock-data.json', jsonString, commitMessage, freshToken);
                            try {
                                await commitFileToGitHub('sbe-hub/public/assets/stock-data.json', jsonString, commitMessage, freshToken);
                            } catch (e) {}
                            return;
                        }
                    }
                    throw commitErr;
                }
            };

            await doCommit(token);

            toast.remove(commitToastId);
            toast.success(`✓ Successfully committed ${pendingUpdates.length} photos to GitHub!`, { autoClose: 4000 });
            return { success: true, count: pendingUpdates.length };
        } catch (err) {
            toast.remove(toastId);
            console.error('Failed to push pending changes to GitHub:', err);
            toast.error(`Push failed: ${err.message}`, { autoClose: 5000 });
            return { success: false, error: err.message };
        }
    };

    /**
     * Batch commit all staged session uploads to GitHub in ONE single combined commit
     */
    const commitPendingUploadsToGitHub = async (customCommitMessage = '') => {
        if (!pendingUploads.value || pendingUploads.value.length === 0) {
            toast.info('No pending uploads to commit.', { autoClose: 2500 });
            return { success: false, reason: 'empty' };
        }

        const count = pendingUploads.value.length;
        const toastId = toast.loading(`Committing batch of ${count} changes to GitHub...`, { autoClose: false, closeButton: false });

        try {
            let token = getGitHubToken();
            if (!token) {
                token = await promptForToken('missing');
                if (!token) {
                    toast.remove(toastId);
                    toast.warning('Commit canceled: GitHub token required.', { autoClose: 4000 });
                    return { success: false, reason: 'canceled' };
                }
            }

            // 1. Collect staged photo binaries for sahilsync07/sbe-photos CDN batch commit
            const stagedPhotosToUpload = [];
            for (const item of pendingUploads.value) {
                if (item.imageUrl) {
                    const norm = (item.productName || '').trim().toLowerCase();
                    let b64 = stagedBase64Map.get(norm);
                    if (!b64) {
                        try {
                            b64 = await getStagedBase64(item.productName);
                        } catch (e) {}
                    }
                    const pid = item.publicId || generateProductPublicId(item.productName);
                    if (b64) {
                        stagedPhotosToUpload.push({
                            productName: item.productName,
                            publicId: pid,
                            base64Data: b64
                        });
                    }
                }
            }

            // 2. Batch commit photos to sahilsync07/sbe-photos repository in ONE single commit
            let cdnMap = new Map();
            if (stagedPhotosToUpload.length > 0) {
                try {
                    console.log(`[Batch Photos CDN] Uploading ${stagedPhotosToUpload.length} photos in 1 commit to sbe-photos...`);
                    const batchRes = await batchUploadToGitHubPhotosRepo(stagedPhotosToUpload, token);
                    if (batchRes && batchRes.cdnMap) {
                        cdnMap = batchRes.cdnMap;
                    }
                } catch (batchErr) {
                    console.warn('[Batch Photos CDN] Warning: Batch photo upload to sbe-photos failed, falling back to Cloudinary URLs:', batchErr.message);
                    if (batchErr.status === 401 || batchErr.status === 403 || batchErr.message?.includes('401') || batchErr.message?.includes('Bad credentials')) {
                        const freshToken = await promptForToken('expired');
                        if (freshToken) {
                            token = freshToken;
                            try {
                                const retryRes = await batchUploadToGitHubPhotosRepo(stagedPhotosToUpload, token);
                                if (retryRes && retryRes.cdnMap) {
                                    cdnMap = retryRes.cdnMap;
                                }
                            } catch (retryErr) {
                                console.warn('[Batch Photos CDN] Retry also failed, keeping Cloudinary URLs:', retryErr.message);
                            }
                        }
                    }
                }
            }

            // 3. Fetch absolute freshest remote stock data directly from GitHub API (0ms Fastly CDN lag)
            let fullCatalog = null;
            if (token) {
                try {
                    const owner = import.meta.env.VITE_GITHUB_OWNER || 'sahilsync07';
                    const repo = import.meta.env.VITE_GITHUB_REPO || 'sbe';
                    const branch = import.meta.env.VITE_GITHUB_BRANCH || 'main';
                    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/frontend/public/assets/stock-data.json?ref=${branch}&_t=${Date.now()}`;
                    const res = await fetch(apiUrl, {
                        headers: {
                            Authorization: `Bearer ${token}`,
                            Accept: 'application/vnd.github.v3.raw',
                            'Cache-Control': 'no-cache, no-store, must-revalidate',
                        },
                    });
                    if (res.ok) {
                        const text = await res.text();
                        fullCatalog = JSON.parse(text);
                    }
                } catch (e) {
                    console.warn('[Sync] Direct GitHub API fetch failed, trying fallback:', e.message);
                }
            }
            if (!fullCatalog) {
                try {
                    const res = await fetch(`${REMOTE_DATA_URL}?_t=${Date.now()}`);
                    if (res.ok) {
                        fullCatalog = await res.json();
                    }
                } catch (e) {
                    console.warn('[Sync] Could not fetch remote catalog, falling back to local memory:', e.message);
                }
            }
            if (!fullCatalog || !Array.isArray(fullCatalog) || fullCatalog.length === 0) {
                fullCatalog = stockData.value;
            }

            if (!fullCatalog || !Array.isArray(fullCatalog)) {
                throw new Error('Catalog data not available for GitHub sync');
            }

            // 4. Apply all pending changes with jsDelivr CDN URLs (or Cloudinary fallback)
            const pendingMap = new Map();
            pendingUploads.value.forEach(item => {
                const norm = (item.productName || '').trim().toLowerCase();
                const pid = item.publicId || generateProductPublicId(item.productName);
                const finalUrl = cdnMap.get(pid) || item.imageUrl || null;
                pendingMap.set(norm, {
                    ...item,
                    finalUrl
                });
            });

            // 4b. Preserve existing photos from in-memory catalog if remote returned a stale snapshot
            if (stockData.value && Array.isArray(stockData.value)) {
                const localImageMap = new Map();
                stockData.value.forEach(group => {
                    (group.products || []).forEach(p => {
                        if (p.imageUrl) {
                            localImageMap.set((p.productName || '').trim().toLowerCase(), {
                                imageUrl: p.imageUrl,
                                secondaryImageUrl: p.secondaryImageUrl || p.imageUrl,
                                imageUploadedAt: p.imageUploadedAt
                            });
                        }
                    });
                });
                fullCatalog.forEach(group => {
                    (group.products || []).forEach(p => {
                        const norm = (p.productName || '').trim().toLowerCase();
                        const staged = pendingMap.get(norm);
                        if (!p.imageUrl && (!staged || staged.status !== 'deleted') && localImageMap.has(norm)) {
                            const local = localImageMap.get(norm);
                            p.imageUrl = local.imageUrl;
                            p.secondaryImageUrl = local.secondaryImageUrl;
                            if (local.imageUploadedAt) p.imageUploadedAt = local.imageUploadedAt;
                        }
                    });
                });
            }

            const nowIso = new Date().toISOString();
            fullCatalog.forEach(group => {
                if (!group.products || !Array.isArray(group.products)) return;
                group.products.forEach(p => {
                    const norm = (p.productName || '').trim().toLowerCase();
                    if (pendingMap.has(norm)) {
                        const staged = pendingMap.get(norm);
                        if (staged.finalUrl) {
                            p.imageUrl = staged.finalUrl;
                            p.secondaryImageUrl = staged.finalUrl;
                            p.imageUploadedAt = nowIso;
                        } else {
                            p.imageUrl = null;
                            p.secondaryImageUrl = null;
                            delete p.imageUploadedAt;
                        }
                    }
                });
            });

            // 5. Build smart commit message
            let commitMessage = (customCommitMessage || '').trim();
            if (!commitMessage) {
                const names = pendingUploads.value.map(u => u.productName).slice(0, 3).join(', ');
                const more = count > 3 ? ` +${count - 3} more` : '';
                commitMessage = `Upload photos for ${count} article${count > 1 ? 's' : ''} (${names}${more})`;
            }

            const jsonString = JSON.stringify(fullCatalog, null, 2);

            // 6. Commit to frontend and sbe-hub in one batch
            const executeCommit = async (currentToken) => {
                try {
                    await commitFileToGitHub('frontend/public/assets/stock-data.json', jsonString, commitMessage, currentToken);
                    try {
                        await commitFileToGitHub('sbe-hub/public/assets/stock-data.json', jsonString, commitMessage, currentToken);
                    } catch (hubErr) {
                        console.warn('[Sync] SBE Hub mirror warning:', hubErr.message);
                    }
                    return { success: true };
                } catch (commitErr) {
                    if (commitErr.status === 401 || commitErr.status === 403 || commitErr.message?.includes('401') || commitErr.message?.includes('Bad credentials')) {
                        const freshToken = await promptForToken('expired');
                        if (freshToken) {
                            await commitFileToGitHub('frontend/public/assets/stock-data.json', jsonString, commitMessage, freshToken);
                            try {
                                await commitFileToGitHub('sbe-hub/public/assets/stock-data.json', jsonString, commitMessage, freshToken);
                            } catch (e) {}
                            return { success: true };
                        }
                        return { success: false, reason: 'expired' };
                    }
                    throw commitErr;
                }
            };

            const result = await executeCommit(token);
            if (!result.success) {
                toast.remove(toastId);
                toast.error('GitHub commit failed. Changes remain held in session.', { autoClose: 5000 });
                return result;
            }

            // 7. Update local storage cache with committed data
            stockData.value = fullCatalog;
            try {
                localStorage.setItem(CACHE_KEY, JSON.stringify(fullCatalog));
            } catch (e) {}

            // 6. Clear pending session
            clearPendingUploads(false);

            toast.remove(toastId);
            toast.success(`✓ Successfully pushed ${count} photo changes to GitHub!`, { autoClose: 4000 });
            return { success: true, count };
        } catch (err) {
            toast.remove(toastId);
            console.error('[Sync] Batch commit error:', err);
            toast.error(`GitHub commit failed: ${err.message}`, { autoClose: 5000 });
            return { success: false, error: err.message };
        }
    };

    return {
        stockData,
        loading,
        error,
        uploading,
        uploadErrors,
        imageFiles,
        pendingUploads,
        discardPendingUpload,
        clearPendingUploads,
        commitPendingUploadsToGitHub,
        lastRefresh,
        isRefreshing,
        loadStockData,
        updateStockData,
        handleFileChange,
        uploadImage,
        deleteImage,
        fetchStockMetadataLastSync,
        pushPendingPhotosToGitHub
    };
}
