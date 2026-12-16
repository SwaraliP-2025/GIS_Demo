import { looksLikeWgs84, samplePositionsFromFC } from './reproject.js';
import { PLAN_PDF_URL } from './constants.js';

/**
 * @param {import('geojson').FeatureCollection} fc
 */
export function summarizeFeatureCollection(fc) {
  const types = {};
  const propKeys = new Set();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const f of fc.features || []) {
    const gt = f.geometry?.type || 'null';
    types[gt] = (types[gt] || 0) + 1;
    if (f.properties) Object.keys(f.properties).forEach((k) => propKeys.add(k));
    extendBbox(f.geometry, (x, y) => {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    });
  }

  const bbox =
    minX !== Infinity
      ? { minLon: minX, minLat: minY, maxLon: maxX, maxLat: maxY }
      : null;

  return {
    featureCount: (fc.features || []).length,
    geometryTypes: types,
    attributeColumns: [...propKeys].sort(),
    bbox,
    wgs84Likely: looksLikeWgs84(samplePositionsFromFC(fc, 200)),
  };
}

function extendBbox(geom, visit) {
  if (!geom?.coordinates) return;
  walk(geom.coordinates, visit);
}

function walk(coords, visit) {
  if (typeof coords[0] === 'number') {
    visit(coords[0], coords[1]);
    return;
  }
  for (const c of coords) walk(c, visit);
}

/**
 * @param {import('geojson').FeatureCollection} fc
 * @param {import('geojson').FeatureCollection|null} boundaryFc
 */
export function checkOutsideBoundary(fc, boundaryFc) {
  if (!boundaryFc?.features?.length) {
    return { outside: false, message: 'Village boundary not loaded — skip check.' };
  }
  const boundary = boundaryFc.features.find(
    (f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon'
  );
  if (!boundary) return { outside: false, message: 'No polygon boundary found.' };

  const samples = samplePositionsFromFC(fc, 80);
  if (!samples.length) return { outside: false, message: '' };

  let outside = 0;
  for (const p of samples) {
    if (!pointInBoundary(p, boundary.geometry)) outside++;
  }
  const ratio = outside / samples.length;
  return {
    outside: ratio > 0.25,
    message:
      ratio > 0.25
        ? `Warning: about ${Math.round(ratio * 100)}% of sample points fall outside the Tisgaon boundary.`
        : '',
  };
}

function pointInBoundary(point, geom) {
  if (geom.type === 'Polygon') {
    return pointInPolygon(point, geom.coordinates[0]);
  }
  if (geom.type === 'MultiPolygon') {
    return geom.coordinates.some((poly) => pointInPolygon(point, poly[0]));
  }
  return false;
}

/** Ray casting — ring is GeoJSON [lon, lat][] */
function pointInPolygon(point, ring) {
  const x = point[0];
  const y = point[1];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * @param {string} text
 */
export function parseGeoJSONText(text) {
  let geo;
  try {
    geo = JSON.parse(text);
  } catch {
    throw new Error('Invalid JSON.');
  }
  if (geo.type === 'FeatureCollection') return geo;
  if (geo.type === 'Feature') return { type: 'FeatureCollection', features: [geo] };
  throw new Error('GeoJSON must be FeatureCollection or Feature.');
}

/** Assign stable feature ids + import attributes without dropping source props */
export function enrichImportedFeatures(fc, filename, userId) {
  const now = new Date().toISOString();
  const features = (fc.features || []).map((f, i) => {
    const id = f.id || `imp-${i}-${Date.now()}`;
    const base = {
      status: 'pending',
      permit_no: '',
      permit_date: '',
      gat_no: '',
      survey_no: '',
      proposal_code: '',
      property_id: '',
      owner_name: '',
      floors: '',
      built_up_area: '',
      plot_area: '',
      plan_file_url: PLAN_PDF_URL,
      remarks: '',
      approved_by: '',
      updated_by: userId,
      updated_at: now,
      source_file: filename,
    };
    const merged = { ...base, ...(f.properties || {}) };
    if (!f.properties?.status) merged.status = 'pending';
    return {
      ...f,
      id,
      properties: merged,
    };
  });
  return { ...fc, type: 'FeatureCollection', features };
}