const STATUS_TEXT = {
  sanctioned: /(?:sanction(?:ed|s)?|approved|permission(?:\s+granted)?|granted|permit(?:ted)?|valid)/i,
  gunthewari: /(?:gunthewari|gunth(?:e)?wari|gunthwari|gunthewari|in[\s_-]*process)/i,
  unauthorised: /(?:unauthori(?:s|z)ed|illegal|violation|rejected|not[\s_-]*approved)/i,
  pending: /(?:pending|proposed|under[\s_-]*(?:review|process)|awaiting)/i,
};

const STATUS_COLORS = {
  sanctioned: ['#27ae60', '#008000', '#00ff00', '#2ecc71'],
  gunthewari: ['#f1c40f', '#ffff00', '#ffd700', '#f4d03f'],
  unauthorised: ['#e74c3c', '#ff0000', '#c0392b', '#e74c3c'],
  pending: ['#95a5a6', '#808080', '#a9a9a9', '#7f8c8d'],
};

const GAT_ALIASES = [
  'gat_no',
  'gat_number',
  'gut_no',
  'gut_number',
  'gat',
  'gut',
  'cts_no',
  'cts_number',
];

const SURVEY_ALIASES = [
  'survey_no',
  'survey_number',
  'survey',
];

function normalKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function statusFromText(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  for (const status of ['sanctioned', 'gunthewari', 'unauthorised', 'pending']) {
    if (STATUS_TEXT[status].test(text)) return status;
  }
  return '';
}

function normalizeHex(value) {
  const match = String(value || '').trim().match(/^#?([0-9a-f]{6})$/i);
  return match ? `#${match[1].toLowerCase()}` : '';
}

function statusFromColor(value) {
  const color = normalizeHex(value);
  if (!color) return '';
  for (const [status, colors] of Object.entries(STATUS_COLORS)) {
    if (colors.includes(color)) return status;
  }
  return '';
}

function parseOpacity(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : null;
}

export function flattenKmlFolderTree(tree) {
  const features = [];
  const flatten = (node, folderPath = []) => {
    if (node?.type === 'folder') {
      const folderName = String(node.meta?.name || '').trim();
      const nestedPath = folderName ? [...folderPath, folderName] : folderPath;
      (node.children || []).forEach((child) => flatten(child, nestedPath));
      return;
    }
    if (node?.type === 'Feature') {
      const properties = { ...(node.properties || {}) };
      if (folderPath.length) {
        properties.kml_folder_name = folderPath[folderPath.length - 1];
        properties.kml_folder_path = folderPath.join(' / ');
      }
      features.push({ ...node, properties });
      return;
    }
    (node?.children || []).forEach((child) => flatten(child, folderPath));
  };
  flatten(tree);
  return features;
}

/**
 * @param {Record<string, unknown>} props
 */
export function kmlStyleFromProperties(props = {}) {
  const normalized = Object.fromEntries(
    Object.entries(props).map(([key, value]) => [normalKey(key), value])
  );
  const fill = normalizeHex(normalized.fill || normalized.fill_color);
  const stroke = normalizeHex(normalized.stroke || normalized.stroke_color);
  if (!fill && !stroke) return null;
  const fillOpacity = parseOpacity(normalized.fill_opacity);
  const strokeOpacity = parseOpacity(normalized.stroke_opacity);
  const weight = Number(normalized.stroke_width);
  return {
    color: stroke || fill,
    fillColor: fill || stroke,
    fillOpacity: fillOpacity ?? (fill ? 0.35 : 0),
    opacity: strokeOpacity ?? 1,
    weight: Number.isFinite(weight) && weight > 0 ? weight : 2,
  };
}

/**
 * Infer status from KML category text before falling back to its fill colour.
 * @param {Record<string, unknown>} props
 */
export function inferStatusFromKmlProperties(props = {}) {
  const entries = Object.entries(props);
  const categoryKeys = new Set([
    'category',
    'classification',
    'type',
    'permission_status',
    'gunthewari_status',
  ]);
  for (const [key, value] of entries) {
    if (categoryKeys.has(normalKey(key))) {
      const status = statusFromText(value);
      if (status) return status;
    }
  }
  for (const [key, value] of entries) {
    if (normalKey(key) === 'status') {
      const status = statusFromText(value);
      if (status) return status;
    }
  }
  for (const [key, value] of entries) {
    if (['name', 'description', 'remarks', 'title'].includes(normalKey(key))) {
      const status = statusFromText(value);
      if (status) return status;
    }
  }
  for (const [key, value] of entries) {
    if (['fill_color', 'fill', 'stroke_color', 'stroke'].includes(normalKey(key))) {
      const status = statusFromColor(value);
      if (status) return status;
    }
  }
  return '';
}

/**
 * Preserve source attributes and expose common KML gut/survey-number aliases
 * through the portal's gat_no field.
 * @param {Record<string, unknown>} props
 */
export function normalizeKmlProperties(props = {}) {
  const normalized = { ...props };
  const entries = Object.entries(normalized);
  if (!String(normalized.gat_no || '').trim()) {
    const alias = entries.find(([key]) => GAT_ALIASES.includes(normalKey(key)));
    if (alias && String(alias[1] ?? '').trim()) normalized.gat_no = alias[1];
  }
  if (!String(normalized.survey_no || '').trim()) {
    const alias = entries.find(([key]) => SURVEY_ALIASES.includes(normalKey(key)));
    if (alias && String(alias[1] ?? '').trim()) normalized.survey_no = alias[1];
  }
  normalized.status = inferStatusFromKmlProperties(normalized) || normalized.status || 'pending';
  const kmlStyle = kmlStyleFromProperties(normalized);
  if (kmlStyle) normalized.kml_style = kmlStyle;
  return normalized;
}

/**
 * @param {string} kmlText
 * @returns {import('geojson').FeatureCollection}
 */
export function kmlToGeoJSON(kmlText) {
  if (typeof toGeoJSON === 'undefined') {
    throw new Error('toGeoJSON (togeojson) is not loaded.');
  }
  const doc = new DOMParser().parseFromString(kmlText, 'text/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid KML/XML.');
  }
  const parsed = typeof toGeoJSON.kmlWithFolders === 'function'
    ? toGeoJSON.kmlWithFolders(doc)
    : toGeoJSON.kml(doc);
  const features = parsed?.type === 'FeatureCollection'
    ? parsed.features || []
    : flattenKmlFolderTree(parsed);
  const gj = { type: 'FeatureCollection', features };
  if (!gj || gj.type !== 'FeatureCollection') {
    return { type: 'FeatureCollection', features: gj?.type === 'Feature' ? [gj] : [] };
  }
  for (const feature of gj.features || []) {
    feature.properties = normalizeKmlProperties(feature.properties || {});
  }
  return gj;
}

/**
 * @param {ArrayBuffer} buffer
 * @returns {Promise<import('geojson').FeatureCollection>}
 */
export async function kmzToGeoJSON(buffer) {
  if (typeof JSZip === 'undefined') throw new Error('JSZip is not loaded.');
  const zip = await JSZip.loadAsync(buffer);
  const keys = Object.keys(zip.files).filter((k) => /\.kml$/i.test(k) && !zip.files[k].dir);
  if (!keys.length) throw new Error('KMZ has no .kml inside.');
  /** @type {import('geojson').Feature[]} */
  const features = [];
  for (const k of keys) {
    const text = await zip.file(k).async('text');
    const part = kmlToGeoJSON(text);
    features.push(...(part.features || []));
  }
  return { type: 'FeatureCollection', features };
}