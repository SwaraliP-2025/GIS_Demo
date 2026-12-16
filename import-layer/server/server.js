import express from 'express';
import cors from 'cors';
import { randomUUID } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, 'data');
const attachmentsDir = path.join(dataDir, 'attachments');
const layersFile = path.join(dataDir, 'layers.json');
const auditFile = path.join(dataDir, 'audit.json');
const gdbWorker = path.join(__dirname, 'gdb_worker.py');
const planPdfFile = 'E:\\Drive E Data\\MIPL Docs\\CSMRDA\\GIS\\1786876296_AMRDA-25-110620_R0.pdf_9_50DSE_Sign.pdfSign.pdf';
const execFileAsync = promisify(execFile);
const gdbSessions = new Map();
const GDB_SESSION_TTL_MS = 60 * 60 * 1000;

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

const app = express();
app.use(cors());
app.use(express.json({ limit: '200mb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true, store: 'json' }));

app.get('/api/plan-pdf', (_req, res) => {
  res.sendFile(planPdfFile);
});

app.post(
  '/api/attachments',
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

app.post('/api/gdb/sessions/:id/layers', async (req, res) => {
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

app.delete('/api/gdb/sessions/:id', (req, res) => {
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

app.post('/api/layers', (req, res) => {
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
  appendAudit(layerId, null, 'save', '', 'layer', userId);
  res.json({ id: layerId, name: store.layers[layerId].name, updated_at: now });
});

app.put('/api/layers/:id', (req, res) => {
  const { geojson, userId } = req.body || {};
  const layerId = req.params.id;
  const store = loadStore();
  const prev = store.layers[layerId];
  if (!prev) return res.status(404).json({ error: 'Not found' });
  const now = new Date().toISOString();
  logPropertyDiffs(layerId, prev.geojson, geojson, userId);
  store.layers[layerId] = {
    ...prev,
    updated_at: now,
    geojson,
  };
  saveStore(store);
  res.json({ ok: true, updated_at: now });
});

app.delete('/api/layers/:id', (req, res) => {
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
app.listen(PORT, '127.0.0.1', () => {
  console.log(`CSMRDA import-layer API (JSON store) on http://127.0.0.1:${PORT}`);
});