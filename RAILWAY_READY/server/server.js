import express from 'express';
import cors from 'cors';
import { randomUUID } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  createSessionStore,
  hashPassword,
  isValidRole,
  normalizeUsername,
  verifyPassword,
} from './auth.js';
import { PLAN_PDF_URL } from '../constants.js';
import {
  kmlGeometryIdentity,
  mergeKmlFeatureProperties,
  normalizeLayoutKey,
} from '../kmlFeatureUtils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.CSMRDA_DATA_DIR || path.join(__dirname, 'data'));
const attachmentsDir = path.join(dataDir, 'attachments');
const layersFile = path.join(dataDir, 'layers.json');
const auditFile = path.join(dataDir, 'audit.json');
const gdbWorker = path.join(__dirname, 'gdb_worker.py');
const planPdfFile = 'E:\\Drive E Data\\MIPL Docs\\CSMRDA\\GIS\\1786876296_AMRDA-25-110620_R0.pdf_9_50DSE_Sign.pdfSign.pdf';
const execFileAsync = promisify(execFile);
const gdbSessions = new Map();
const GDB_SESSION_TTL_MS = 60 * 60 * 1000;
const usersFile = path.join(dataDir, 'users.json');
const authSessions = createSessionStore();

if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(attachmentsDir)) fs.mkdirSync(attachmentsDir, { recursive: true });

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function loadStore() {
  return readJson(layersFile, { layers: {} });
}

function saveStore(store) {
  writeJson(layersFile, store);
}

function loadAudit() {
  return readJson(auditFile, { entries: [] });
}

function saveAudit(audit) {
  writeJson(auditFile, audit);
}

function loadUsers() {
  if (!fs.existsSync(usersFile)) return { users: {} };
  const store = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
  if (!store || !store.users || typeof store.users !== 'object' || Array.isArray(store.users)) {
    throw new Error('The account store is invalid; refusing to authenticate users.');
  }
  return store;
}

function saveUsers(store) {
  const temporaryFile = `${usersFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryFile, `${JSON.stringify(store, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  fs.renameSync(temporaryFile, usersFile);
}

function requireAuth(req, res, next) {
  const authorization = req.get('authorization') || '';
  const match = /^Bearer ([a-f0-9]{64})$/i.exec(authorization);
  if (!match) return res.status(401).json({ error: 'Sign in is required.' });
  const session = authSessions.get(match[1]);
  const account = session && loadUsers().users[session.username];
  if (!account) return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
  req.authToken = match[1];
  req.user = account;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => requireAuth(req, res, () => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Your account does not have permission to perform this action.' });
    }
    next();
  });
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '200mb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true, store: 'json' }));

app.post('/api/auth/login', async (req, res) => {
  const username = normalizeUsername(req.body?.username);
  const password = req.body?.password;
  if (typeof password !== 'string' || password.length > 1024) {
    return res.status(400).json({ error: 'Enter a valid username and password.' });
  }
  const account = loadUsers().users[username];
  if (!account || !await verifyPassword(password, account)) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  const session = authSessions.create(username);
  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    user: { username: account.username, role: account.role },
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: { username: req.user.username, role: req.user.role } });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  authSessions.delete(req.authToken);
  res.json({ ok: true });
});

app.post('/api/admin/users', requireRole('admin'), async (req, res) => {
  const username = normalizeUsername(req.body?.username);
  const { password, role } = req.body || {};
  if (!/^[a-z0-9._-]{3,48}$/.test(username)) {
    return res.status(400).json({ error: 'Username must be 3-48 characters: letters, numbers, dot, underscore or hyphen.' });
  }
  if (!isValidRole(role)) {
    return res.status(400).json({ error: 'Role must be admin, officer, or viewer.' });
  }
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
    return res.status(400).json({ error: 'Password must be between 12 and 1024 characters.' });
  }
  const store = loadUsers();
  if (store.users[username]) return res.status(409).json({ error: 'That username already exists.' });
  const credentials = await hashPassword(password);
  store.users[username] = {
    username,
    role,
    ...credentials,
    createdAt: new Date().toISOString(),
    createdBy: req.user.username,
  };
  saveUsers(store);
  res.status(201).json({ user: { username, role } });
});

app.get('/api/plan-pdf', (_req, res) => {
  res.sendFile(planPdfFile);
});

app.post(
  '/api/attachments',
  requireRole('admin', 'officer'),
  express.raw({ type: 'application/pdf', limit: '50mb' }),
  (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      return res.status(400).json({ error: 'Choose a valid PDF document.' });
    }
    const id = randomUUID();
    fs.writeFileSync(path.join(attachmentsDir, `${id}.pdf`), req.body, { flag: 'wx' });
    res.json({ url: `/api/attachments/${id}` });
  }
);

app.get('/api/attachments/:id', (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) {
    return res.status(400).json({ error: 'Invalid PDF attachment id.' });
  }
  res.sendFile(path.join(attachmentsDir, `${req.params.id}.pdf`));
});

app.post(
  '/api/gdb/sessions',
  requireRole('admin', 'officer'),
  express.raw({ type: ['application/zip', 'application/octet-stream'], limit: '1gb' }),
  async (req, res) => {
    const id = randomUUID();
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `csmrda-gdb-${id}-`));
    const archivePath = path.join(workDir, 'upload.zip');
    const extractedDir = path.join(workDir, 'extracted');
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        fs.rmSync(workDir, { recursive: true, force: true });
        return res.status(400).json({ error: 'Choose a ZIP containing a complete .gdb folder.' });
      }
      fs.writeFileSync(archivePath, req.body);
      const { stdout } = await runGdbWorker(['inspect', archivePath, extractedDir], 5 * 60 * 1000);
      const result = JSON.parse(stdout);
      fs.rmSync(archivePath, { force: true });
      const session = { workDir, gdbDir: result.gdbPath, createdAt: Date.now() };
      gdbSessions.set(id, session);
      expireGdbSession(id, session);
      res.json({ sessionId: id, layers: result.layers || [] });
    } catch (error) {
      fs.rmSync(workDir, { recursive: true, force: true });
      const status = isGdalUnavailable(error.message) ? 503 : 400;
      res.status(status).json({ error: error.message || 'Could not read the File Geodatabase.' });
    }
  }
);

app.post('/api/gdb/sessions/:id/layers', requireRole('admin', 'officer'), async (req, res) => {
  const session = gdbSessions.get(req.params.id);
  const layerName = req.body?.layerName;
  if (!session) return res.status(404).json({ error: 'This temporary upload has expired. Upload the .gdb again.' });
  if (typeof layerName !== 'string' || !layerName.trim()) {
    return res.status(400).json({ error: 'Choose a geodatabase feature layer.' });
  }

  const outputPath = path.join(session.workDir, `layer-${randomUUID()}.geojson`);
  try {
    await runGdbWorker(['export', session.gdbDir, layerName, outputPath], 30 * 60 * 1000);
    res.type('application/geo+json');
    const stream = fs.createReadStream(outputPath);
    stream.on('error', (error) => {
      if (!res.headersSent) res.status(500).json({ error: error.message });
      else res.destroy(error);
    });
    stream.on('close', () => fs.rmSync(outputPath, { force: true }));
    stream.pipe(res);
  } catch (error) {
    fs.rmSync(outputPath, { force: true });
    const status = isGdalUnavailable(error.message) ? 503 : 400;
    res.status(status).json({ error: error.message || `Could not read layer "${layerName}".` });
  }
});

app.delete('/api/gdb/sessions/:id', requireRole('admin', 'officer'), (req, res) => {
  const session = gdbSessions.get(req.params.id);
  if (session) {
    clearTimeout(session.expiryTimer);
    gdbSessions.delete(req.params.id);
    fs.rmSync(session.workDir, { recursive: true, force: true });
  }
  res.json({ ok: true });
});

app.get('/api/layers', (_req, res) => {
  const store = loadStore();
  const layers = Object.values(store.layers).map(({ id, name, source_file, updated_at }) => ({
    id,
    name,
    source_file,
    updated_at,
  }));
  layers.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  res.json({ layers });
});

app.get('/api/layers/:id', (req, res) => {
  const store = loadStore();
  const layer = store.layers[req.params.id];
  if (!layer) return res.status(404).json({ error: 'Not found' });
  res.json(layer);
});

app.post('/api/layouts/replace', requireRole('admin', 'officer'), (req, res) => {
  const { id, name, geojson } = req.body || {};
  const layoutKey = normalizeLayoutKey(req.body?.layoutKey || geojson?.metadata?.layout_key);
  if (!layoutKey || layoutKey.length > 128) {
    return res.status(400).json({ error: 'Enter a proposal code no longer than 128 characters.' });
  }
  if (id != null &&
      (typeof id !== 'string' || !/^[a-z0-9._-]{1,128}$/i.test(id) ||
        ['__proto__', 'constructor', 'prototype'].includes(id.toLowerCase()))) {
    return res.status(400).json({ error: 'The layout record ID is invalid.' });
  }
  if (geojson?.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
    return res.status(400).json({ error: 'A valid GeoJSON FeatureCollection is required.' });
  }
  const store = loadStore();
  store.layers = store.layers || {};
  const matching = Object.values(store.layers)
    .filter((layer) => isKmlLayerRecord(layer) && layoutKeyForLayer(layer) === layoutKey)
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  const now = new Date().toISOString();
  let layerId = matching[0]?.id || id || randomUUID();
  if (!matching.length && store.layers[layerId]) {
    return res.status(409).json({ error: 'The new layer ID is already in use; retry the import.' });
  }

  const previousByGeometry = new Map();
  matching.forEach((layer) => (layer.geojson.features || []).forEach((feature) => {
    const identity = kmlGeometryIdentity(feature.geometry);
    if (identity && !previousByGeometry.has(identity)) {
      previousByGeometry.set(identity, feature.properties || {});
    }
  }));
  const features = geojson.features.map((feature) => {
    const previous = previousByGeometry.get(kmlGeometryIdentity(feature.geometry));
    return previous
      ? {
        ...feature,
        properties: mergeKmlFeatureProperties(previous, feature.properties || {}, PLAN_PDF_URL),
      }
      : feature;
  });
  const previousTarget = matching.find((layer) => layer.id === layerId);
  const sourceFile = features[0]?.properties?.source_file || '';
  matching.forEach((layer) => {
    if (layer.id !== layerId) delete store.layers[layer.id];
  });
  store.layers[layerId] = {
    id: layerId,
    name: name || layerId,
    source_file: sourceFile,
    created_at: previousTarget?.created_at || now,
    updated_at: now,
    geojson: {
      ...geojson,
      metadata: { ...(geojson.metadata || {}), layout_key: layoutKey },
      features,
    },
  };
  saveStore(store);
  appendAudit(layerId, null, 'replace-layout', '', layoutKey, req.user.username);
  res.json({
    id: layerId,
    name: store.layers[layerId].name,
    updated_at: now,
    removed_ids: matching.filter((layer) => layer.id !== layerId).map((layer) => layer.id),
  });
});

app.post('/api/layers', requireRole('admin', 'officer'), (req, res) => {
  const { id, name, geojson, userId } = req.body || {};
  const layerId = id || randomUUID();
  const now = new Date().toISOString();
  const src = geojson?.features?.[0]?.properties?.source_file || '';
  const store = loadStore();
  const prev = store.layers[layerId];
  store.layers[layerId] = {
    id: layerId,
    name: name || layerId,
    source_file: src,
    created_at: prev?.created_at || now,
    updated_at: now,
    geojson,
  };
  saveStore(store);
  appendAudit(layerId, null, 'save', '', 'layer', req.user.username);
  res.json({ id: layerId, name: store.layers[layerId].name, updated_at: now });
});

app.put('/api/layers/:id', requireRole('admin', 'officer'), (req, res) => {
  const { geojson, userId } = req.body || {};
  const layerId = req.params.id;
  const store = loadStore();
  const prev = store.layers[layerId];
  if (!prev) return res.status(404).json({ error: 'Not found' });
  const now = new Date().toISOString();
  logPropertyDiffs(layerId, prev.geojson, geojson, req.user.username);
  store.layers[layerId] = {
    ...prev,
    updated_at: now,
    geojson,
  };
  saveStore(store);
  res.json({ ok: true, updated_at: now });
});

app.delete('/api/layers/:id', requireRole('admin', 'officer'), (req, res) => {
  const store = loadStore();
  delete store.layers[req.params.id];
  saveStore(store);
  res.json({ ok: true });
});

app.get('/api/audit', (req, res) => {
  const audit = loadAudit();
  let entries = audit.entries || [];
  if (req.query.layerId) entries = entries.filter((e) => e.layer_id === req.query.layerId);
  res.json({ audit: entries.slice(-200).reverse() });
});

function appendAudit(layerId, featureId, field, oldValue, newValue, userId) {
  const audit = loadAudit();
  audit.entries.push({
    layer_id: layerId,
    feature_id: featureId,
    field,
    old_value: oldValue,
    new_value: newValue,
    user_id: userId || 'system',
    created_at: new Date().toISOString(),
  });
  if (audit.entries.length > 5000) audit.entries = audit.entries.slice(-5000);
  saveAudit(audit);
}

function logPropertyDiffs(layerId, oldGeojson, newGeojson, userId) {
  const oldById = new Map((oldGeojson?.features || []).map((f) => [String(f.id), f.properties || {}]));
  for (const f of newGeojson?.features || []) {
    const id = String(f.id);
    const oldP = oldById.get(id) || {};
    const newP = f.properties || {};
    if (oldP.status !== newP.status) {
      appendAudit(layerId, id, 'status', oldP.status || '', newP.status || '', userId);
    }
  }
}

function isKmlLayerRecord(layer) {
  return (layer.geojson?.features || []).some((feature) =>
    /\.(?:kml|kmz)$/i.test(String(feature.properties?.source_file || ''))
  );
}

function layoutKeyForLayer(layer) {
  const storedKey = normalizeLayoutKey(layer.geojson?.metadata?.layout_key);
  if (storedKey) return storedKey;
  const keys = new Set((layer.geojson?.features || [])
    .map((feature) => normalizeLayoutKey(feature.properties?.proposal_code))
    .filter(Boolean));
  return keys.size === 1 ? [...keys][0] : '';
}

async function runGdbWorker(args, timeout) {
  const python = process.env.CSMRDA_PYTHON || process.env.PYTHON || 'python';
  try {
    return await execFileAsync(python, [gdbWorker, ...args], {
      cwd: __dirname,
      windowsHide: true,
      timeout,
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (error) {
    const message = error.stderr?.trim() || error.message || 'GDAL File Geodatabase processing failed.';
    throw new Error(message);
  }
}

function expireGdbSession(id, session) {
  session.expiryTimer = setTimeout(() => {
    if (gdbSessions.get(id) !== session) return;
    gdbSessions.delete(id);
    fs.rmSync(session.workDir, { recursive: true, force: true });
  }, GDB_SESSION_TTL_MS);
  session.expiryTimer.unref?.();
}

function isGdalUnavailable(message) {
  return /GDAL-backed Python packages are missing|OpenFileGDB driver/i.test(message);
}

const PORT = process.env.PORT || 3927;
const HOST = process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1';
app.listen(PORT, HOST, () => {
  const url = process.env.NODE_ENV === 'production' ? `http://localhost:${PORT}` : `http://127.0.0.1:${PORT}`;
  console.log(`CSMRDA import-layer API (JSON store) on ${url}`);
});