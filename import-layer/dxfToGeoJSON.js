/**
 * @param {string} dxfText
 * @returns {import('geojson').FeatureCollection}
 */
export function dxfToGeoJSON(dxfText) {
  if (typeof DxfParser === 'undefined') {
    throw new Error('DxfParser is not loaded. Add dxf-parser before import-layer modules.');
  }
  const parser = new DxfParser();
  let dxf;
  try {
    dxf = parser.parseSync(dxfText);
  } catch (e) {
    throw new Error(`DXF parse failed: ${e.message || e}`);
  }
  if (!dxf) throw new Error('DXF parse returned empty.');

  /** @type {import('geojson').Feature[]} */
  const features = [];
  let idx = 0;

  const ents = dxf.entities || [];
  for (const ent of ents) {
    const type = ent.type;
    if (type === 'LINE' && ent.vertices?.length >= 2) {
      const coords = ent.vertices.map((v) => [v.x, v.y]);
      features.push({
        type: 'Feature',
        id: `dxf-${idx++}`,
        properties: { dxf_type: 'LINE', layer: ent.layer || '' },
        geometry: { type: 'LineString', coordinates: coords },
      });
      continue;
    }
    if ((type === 'LWPOLYLINE' || type === 'POLYLINE') && ent.vertices?.length >= 2) {
      const coords = ent.vertices.map((v) => [v.x, v.y]);
      const closed =
        ent.shape === true ||
        ent.closed === true ||
        (ent.flags & 1) === 1 ||
        (coords.length >= 3 &&
          Math.hypot(coords[0][0] - coords[coords.length - 1][0], coords[0][1] - coords[coords.length - 1][1]) <
            1e-6);
      if (closed && coords.length >= 3) {
        const ring = coords.slice();
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
        features.push({
          type: 'Feature',
          id: `dxf-${idx++}`,
          properties: { dxf_type: type, layer: ent.layer || '' },
          geometry: { type: 'Polygon', coordinates: [ring] },
        });
      } else {
        features.push({
          type: 'Feature',
          id: `dxf-${idx++}`,
          properties: { dxf_type: type, layer: ent.layer || '' },
          geometry: { type: 'LineString', coordinates: coords },
        });
      }
      continue;
    }
    if (type === 'CIRCLE' && ent.center && ent.radius != null) {
      const ring = circleRing(ent.center.x, ent.center.y, ent.radius, 48);
      features.push({
        type: 'Feature',
        id: `dxf-${idx++}`,
        properties: { dxf_type: 'CIRCLE', layer: ent.layer || '' },
        geometry: { type: 'Polygon', coordinates: [ring] },
      });
      continue;
    }
    if ((type === 'TEXT' || type === 'MTEXT') && ent.startPoint) {
      const text = ent.text || ent.string || ent.value || '';
      features.push({
        type: 'Feature',
        id: `dxf-${idx++}`,
        properties: { dxf_type: type, layer: ent.layer || '', label: String(text) },
        geometry: { type: 'Point', coordinates: [ent.startPoint.x, ent.startPoint.y] },
      });
      continue;
    }
  }

  return { type: 'FeatureCollection', features };
}

function circleRing(cx, cy, r, segments) {
  /** @type {import('geojson').Position[]} */
  const ring = [];
  for (let i = 0; i <= segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    ring.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  }
  return ring;
}