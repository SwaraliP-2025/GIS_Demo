import express from 'express';
import cors from 'cors';
import { randomUUID } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, 'data');
const layersFile = path.join(dataDir, 'layers.json');
const auditFile = path.join(dataDir, 'audit.json');

if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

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
app.use(express.json({ limit: '50mb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true, store: 'json' }));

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

const PORT = process.env.PORT || 3927;
app.listen(PORT, () => {
  console.log(`CSMRDA import-layer API (JSON store) on http://127.0.0.1:${PORT}`);
});