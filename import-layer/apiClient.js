const API_BASE = (typeof window !== 'undefined' && window.CSMRDA_IMPORT_API) || 'http://127.0.0.1:3927';
const ATTACHMENT_DB_NAME = 'csmrda-import-attachments';
const ATTACHMENT_STORE_NAME = 'pdfs';
const localPdfObjectUrls = new Map();
const AUTH_TOKEN_KEY = 'csmrda_auth_token';
let currentUser = null;

function getAuthToken() {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

function storeAuthToken(token) {
  try {
    if (token) localStorage.setItem(AUTH_TOKEN_KEY, token);
    else localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    throw new Error('Browser storage is unavailable; this session cannot be saved.');
  }
}

function authHeaders() {
  const token = getAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function getAuthHeaders() {
  return authHeaders();
}

async function readAuthResponse(response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `Authentication failed (HTTP ${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

export async function login(username, password) {
  const response = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const payload = await readAuthResponse(response);
  storeAuthToken(payload.token);
  currentUser = payload.user;
  return currentUser;
}

export async function restoreSession() {
  const token = getAuthToken();
  if (!token) {
    currentUser = null;
    return null;
  }
  try {
    const response = await fetch(`${API_BASE}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const payload = await readAuthResponse(response);
    currentUser = payload.user;
    return currentUser;
  } catch (error) {
    if (error.status === 401) {
      storeAuthToken('');
      currentUser = null;
      return null;
    }
    throw error;
  }
}

export async function logout() {
  const token = getAuthToken();
  try {
    if (token) {
      await fetch(`${API_BASE}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    }
  } finally {
    storeAuthToken('');
    currentUser = null;
  }
}

export async function createAccount(username, password, role) {
  const response = await fetch(`${API_BASE}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ username, password, role }),
  });
  return readAuthResponse(response);
}

export function getCurrentUser() {
  return currentUser;
}

export function canWrite() {
  return currentUser?.role === 'officer' || currentUser?.role === 'admin';
}

function requireWriteAccess() {
  if (!canWrite()) throw new Error('Sign in with an officer or admin account to make changes.');
}

function openAttachmentDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('This browser does not support local PDF attachment storage.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(ATTACHMENT_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(ATTACHMENT_STORE_NAME)) {
        request.result.createObjectStore(ATTACHMENT_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local PDF storage.'));
  });
}

async function savePlanPdfLocal(file) {
  const id = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const db = await openAttachmentDb();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(ATTACHMENT_STORE_NAME, 'readwrite');
      transaction.objectStore(ATTACHMENT_STORE_NAME).put(file, id);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error('Could not save the PDF locally.'));
      transaction.onabort = () => reject(transaction.error || new Error('Local PDF storage was aborted.'));
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not save the PDF in browser storage. Check available storage space. (${detail})`);
  } finally {
    db.close();
  }
  return `local-pdf:${id}`;
}

export async function resolvePlanPdfUrl(url) {
  if (!String(url || '').startsWith('local-pdf:')) return url;
  const id = url.slice('local-pdf:'.length);
  if (localPdfObjectUrls.has(id)) return localPdfObjectUrls.get(id);
  const db = await openAttachmentDb();
  let blob;
  try {
    blob = await new Promise((resolve, reject) => {
      const request = db.transaction(ATTACHMENT_STORE_NAME, 'readonly')
        .objectStore(ATTACHMENT_STORE_NAME)
        .get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not read the saved PDF.'));
    });
  } finally {
    db.close();
  }
  if (!(blob instanceof Blob)) throw new Error('The saved PDF attachment could not be found in browser storage.');
  const objectUrl = URL.createObjectURL(blob);
  localPdfObjectUrls.set(id, objectUrl);
  return objectUrl;
}

export function getRole() {
  return currentUser?.role || 'viewer';
}

export function getUserId() {
  if (currentUser?.username) return currentUser.username;
  try {
    let id = localStorage.getItem('csmrda_import_user');
    if (!id) {
      id = 'user-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem('csmrda_import_user', id);
    }
    return id;
  } catch {
    return 'anonymous';
  }
}

async function request(path, options = {}) {
  const { fallbackLocal, throwOnError, ...fetchOptions } = options;
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...fetchOptions,
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(),
        ...(fetchOptions.headers || {}),
      },
    });
    if (!res.ok) {
      const t = await res.text();
      const error = new Error(t || res.statusText);
      error.status = res.status;
      throw error;
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) return res.json();
    return res.text();
  } catch (e) {
    if (e.status || throwOnError) throw e;
    if (fallbackLocal && canWrite()) {
      console.warn('Import API unavailable; using browser storage.', e);
      return null;
    }
    if (!throwOnError) return null;
    throw e;
  }
}

/** @param {{ id: string, name: string, geojson: object, userId: string }} payload */
export async function saveLayer(payload) {
  requireWriteAccess();
  const usesLocalPdf = (payload.geojson?.features || []).some((feature) =>
    String(feature.properties?.plan_file_url || '').startsWith('local-pdf:')
  );
  if (usesLocalPdf) return saveLayerLocal(payload);
  const body = JSON.stringify(payload);
  const remote = await request('/api/layers', {
    method: 'POST',
    body,
    fallbackLocal: true,
  });
  if (remote) return remote;
  return saveLayerLocal(payload);
}

export async function saveLayerRemote(payload) {
  requireWriteAccess();
  const remote = await request('/api/layers', {
    method: 'POST',
    body: JSON.stringify(payload),
    throwOnError: true,
  });
  if (!remote) {
    throw new Error(
      'The import API is unavailable. Start the local import server to save this large File Geodatabase layer.'
    );
  }
  return remote;
}

export async function replaceKmlLayout(payload, layoutKey) {
  requireWriteAccess();
  const remote = await request('/api/layouts/replace', {
    method: 'POST',
    body: JSON.stringify({ ...payload, layoutKey }),
    fallbackLocal: true,
  });
  if (remote) return remote;
  return saveLayerLocal(payload);
}

export async function uploadPlanPdf(file) {
  requireWriteAccess();
  let res;
  try {
    res = await fetch(`${API_BASE}/api/attachments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf', ...authHeaders() },
      body: file,
    });
  } catch (error) {
    if (error.status) throw error;
    console.warn('Import API unavailable; saving the PDF in browser storage.', error);
    return savePlanPdfLocal(file);
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `PDF upload failed (HTTP ${res.status}).`);
  }
  const payload = await res.json();
  return `${API_BASE}${payload.url}`;
}

function saveLayerLocal(payload) {
  const key = 'csmrda_import_layers';
  const raw = localStorage.getItem(key);
  const list = raw ? JSON.parse(raw) : [];
  const entry = {
    id: payload.id,
    name: payload.name,
    source_file: payload.geojson?.features?.[0]?.properties?.source_file || '',
    updated_at: new Date().toISOString(),
    geojson: payload.geojson,
  };
  const i = list.findIndex((x) => x.id === entry.id);
  if (i >= 0) list[i] = entry;
  else list.push(entry);
  localStorage.setItem(key, JSON.stringify(list));
  return entry;
}

export async function listLayers() {
  const remote = await request('/api/layers');
  if (remote?.layers) return remote.layers;
  const raw = localStorage.getItem('csmrda_import_layers');
  if (!raw) return [];
  const list = JSON.parse(raw);
  return list.map(({ id, name, source_file, updated_at }) => ({ id, name, source_file, updated_at }));
}

export async function getLayer(id) {
  const remote = await request(`/api/layers/${encodeURIComponent(id)}`);
  if (remote?.geojson) return remote;
  const raw = localStorage.getItem('csmrda_import_layers');
  if (!raw) return null;
  const list = JSON.parse(raw);
  return list.find((x) => x.id === id) || null;
}

export async function updateLayerGeoJSON(id, geojson, userId) {
  requireWriteAccess();
  const remote = await request(`/api/layers/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({ geojson, userId }),
    fallbackLocal: true,
  });
  if (remote) return remote;
  const layer = await getLayer(id);
  if (!layer) throw new Error('Layer not found');
  layer.geojson = geojson;
  layer.updated_at = new Date().toISOString();
  saveLayerLocal({ id, name: layer.name, geojson, userId });
  return layer;
}

export async function deleteLayer(id) {
  requireWriteAccess();
  const remote = await request(`/api/layers/${encodeURIComponent(id)}`, { method: 'DELETE', fallbackLocal: true });
  if (remote) return true;
  const raw = localStorage.getItem('csmrda_import_layers');
  if (!raw) return true;
  const list = JSON.parse(raw).filter((x) => x.id !== id);
  localStorage.setItem('csmrda_import_layers', JSON.stringify(list));
  return true;
}

export function exportGeoJSONDownload(fc, filename) {
  const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = filename || 'import-layer.geojson';
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}