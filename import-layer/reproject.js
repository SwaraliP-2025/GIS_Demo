/**
 * Reproject GeoJSON coordinates using proj4 (global).
 * @param {import('geojson').FeatureCollection} fc
 * @param {string} fromEpsg e.g. 'EPSG:32643'
 * @param {string} [toEpsg='EPSG:4326']
 */
export function reprojectFeatureCollection(fc, fromEpsg, toEpsg = 'EPSG:4326') {
  if (typeof proj4 === 'undefined') {
    throw new Error('proj4 is not loaded. Add the proj4 script before import-layer modules.');
  }
  const from = fromEpsg.trim();
  const to = toEpsg.trim();
  if (from.replace(/\s/g, '').toUpperCase() === 'EPSG:4326') return fc;

  const transformer = proj4(from, to);

  function mapPos(coord) {
    if (typeof coord[0] !== 'number' || typeof coord[1] !== 'number') return coord;
    const out = transformer.forward([coord[0], coord[1]]);
    const z = coord.length > 2 ? coord[2] : undefined;
    return z !== undefined ? [out[0], out[1], z] : [out[0], out[1]];
  }

  function walk(coords) {
    if (typeof coords[0] === 'number') return mapPos(coords);
    return coords.map(walk);
  }

  const features = (fc.features || []).map((f) => {
    if (!f.geometry) return f;
    const g = { ...f.geometry, coordinates: walk(f.geometry.coordinates) };
    return { ...f, geometry: g };
  });

  return { type: 'FeatureCollection', features };
}

/**
 * @param {string} prjWkt
 * @returns {{ isWgs84: boolean, epsg: string|null, wkt: string }}
 */
export function parsePrj(prjWkt) {
  const wkt = String(prjWkt || '').trim();
  const upper = wkt.toUpperCase();
  if (!wkt) return { isWgs84: false, epsg: null, wkt };
  if (/EPSG["\s,]*4326|WGS[\s_]*84|CRS:84/i.test(wkt)) {
    return { isWgs84: true, epsg: 'EPSG:4326', wkt };
  }
  const m = wkt.match(/AUTHORITY\["EPSG","(\d+)"\]/i);
  if (m) {
    const epsg = `EPSG:${m[1]}`;
    return { isWgs84: m[1] === '4326', epsg, wkt };
  }
  return { isWgs84: false, epsg: null, wkt };
}

/**
 * @param {import('geojson').Position[]} positions flat list of [lon,lat] or local
 */
export function looksLikeWgs84(positions) {
  if (!positions.length) return false;
  let ok = 0;
  for (const c of positions) {
    const x = c[0];
    const y = c[1];
    if (x >= -180 && x <= 180 && y >= -90 && y <= 90) ok++;
  }
  return ok / positions.length >= 0.85;
}

/** Collect sample positions from a FeatureCollection (max n). */
export function samplePositionsFromFC(fc, max = 500) {
  /** @type {import('geojson').Position[]} */
  const out = [];
  for (const f of fc.features || []) {
    collectFromGeom(f.geometry, out, max);
    if (out.length >= max) break;
  }
  return out;
}

function collectFromGeom(geom, out, max) {
  if (!geom || out.length >= max) return;
  const { type, coordinates } = geom;
  if (!coordinates) return;
  if (type === 'Point') {
    out.push(coordinates);
    return;
  }
  if (type === 'LineString' || type === 'MultiPoint') {
    for (const c of coordinates) {
      out.push(c);
      if (out.length >= max) return;
    }
    return;
  }
  if (type === 'Polygon' || type === 'MultiLineString') {
    for (const ring of coordinates) {
      for (const c of ring) {
        out.push(c);
        if (out.length >= max) return;
      }
    }
    return;
  }
  if (type === 'MultiPolygon') {
    for (const poly of coordinates) {
      for (const ring of poly) {
        for (const c of ring) {
          out.push(c);
          if (out.length >= max) return;
        }
      }
    }
  }
}