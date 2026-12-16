import { getAuthHeaders } from './apiClient.js';

const API_BASE =
  (typeof window !== 'undefined' && window.CSMRDA_IMPORT_API) || 'http://127.0.0.1:3927';

async function readJsonResponse(response) {
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(text || `Import API returned HTTP ${response.status}.`);
  }
  if (!response.ok) {
    throw new Error(payload.error || `Import API returned HTTP ${response.status}.`);
  }
  return payload;
}

export async function inspectGdbArchive(zipBlob) {
  const response = await fetch(`${API_BASE}/api/gdb/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip', ...getAuthHeaders() },
    body: zipBlob,
  });
  return readJsonResponse(response);
}

export async function readGdbLayer(sessionId, layerName) {
  const response = await fetch(
    `${API_BASE}/api/gdb/sessions/${encodeURIComponent(sessionId)}/layers`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ layerName }),
    }
  );
  if (!response.ok) return readJsonResponse(response);
  try {
    return await response.json();
  } catch {
    throw new Error(`The import API returned invalid GeoJSON for layer "${layerName}".`);
  }
}

export async function closeGdbSession(sessionId) {
  if (!sessionId) return;
  const response = await fetch(
    `${API_BASE}/api/gdb/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE', headers: getAuthHeaders() }
  );
  if (!response.ok) {
    throw new Error(`Could not release the temporary geodatabase upload (HTTP ${response.status}).`);
  }
}

export async function zipGdbFolder(files, onProgress = () => {}) {
  if (typeof JSZip === 'undefined') {
    throw new Error('ZIP support is unavailable. Reload the portal and try again.');
  }
  const inputs = Array.from(files || []);
  if (!inputs.length) throw new Error('The selected .gdb folder contains no files.');
  if (inputs.length > 100000) throw new Error('The .gdb folder contains too many files (maximum 100,000).');

  const rootPaths = new Set();
  const normalized = inputs.map((file) => {
    const path = String(file.webkitRelativePath || file.name || '').replace(/\\/g, '/');
    const parts = path.split('/').filter(Boolean);
    const rootIndex = parts.findIndex((part) => /\.gdb$/i.test(part));
    if (rootIndex < 0) {
      throw new Error('Select a complete File Geodatabase folder whose folder name ends in .gdb.');
    }
    const root = parts.slice(0, rootIndex + 1).join('/');
    rootPaths.add(root);
    return { file, zipPath: parts.slice(rootIndex).join('/') };
  });
  if (rootPaths.size !== 1) {
    throw new Error('Select files from exactly one .gdb folder at a time.');
  }

  const zip = new JSZip();
  normalized.forEach(({ file, zipPath }) => zip.file(zipPath, file));
  return zip.generateAsync(
    { type: 'blob', compression: 'STORE' },
    (progress) => onProgress(Math.round(progress.percent))
  );
}
