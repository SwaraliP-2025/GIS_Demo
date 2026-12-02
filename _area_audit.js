const fs = require('fs');
const path = require('path');
const dir = 'E:/Drive E Data/MIPL Docs/CSMRDA/GIS';

function areaHa(geom) {
  if (!geom) return 0;
  const rings =
    geom.type === 'Polygon'
      ? [geom.coordinates[0]]
      : geom.type === 'MultiPolygon'
        ? geom.coordinates.map((p) => p[0])
        : [];
  let total = 0;
  for (const ring of rings) {
    let a = 0,
      mid = 0,
      n = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[j],
        [x2, y2] = ring[i];
      a += (x2 - x1) * (y2 + y1);
      mid += y1 + y2;
      n += 2;
    }
    a = Math.abs(a) / 2;
    mid = n ? mid / n : 19.85;
    const m2 = a * 111320 * 111320 * Math.cos((mid * Math.PI) / 180);
    total += m2 / 10000;
  }
  return total;
}

// External GeoJSON (what fetch loads if served)
for (const file of ['CSMRDA_311_Villages2.geojson', 'CSMRDA_311_villages.geojson']) {
  const p = path.join(dir, file);
  if (!fs.existsSync(p)) continue;
  const g = JSON.parse(fs.readFileSync(p, 'utf8'));
  const feats = g.features || [];
  let sumGeom = 0;
  feats.forEach((f) => (sumGeom += areaHa(f.geometry)));
  console.log(file + ':', feats.length, 'villages, polygon sum', sumGeom.toFixed(2), 'ha');
}

// Embedded HTML initial V (from first village feature area_ha pattern)
const html = fs.readFileSync(path.join(dir, 'CSMRDA Village GIS Portal (Demo).html'), 'utf8');
let regHa = 0;
const rKey = ',"region":';
const tKey = ',"talukas":';
const r0 = html.indexOf(rKey);
const t0 = html.indexOf(tKey, r0);
if (r0 > 0 && t0 > r0) {
  try {
    const reg = JSON.parse(html.slice(r0 + 1, t0));
  const g = reg.geometry || reg.features?.[0]?.geometry;
    regHa = areaHa(g);
  } catch (e) {
    console.log('region parse err', e.message);
  }
}
// Fallback: sum area_ha from embedded property strings (sample from grep - count all area_ha in villages section)
const areas = [...html.matchAll(/"area_ha":([\d.]+)/g)].map((x) => +x[1]);
const sumEmbeddedProps = areas.reduce((a, b) => a + b, 0);
console.log('Embedded area_ha fields counted:', areas.length, 'sum', sumEmbeddedProps.toFixed(2), 'ha', '=', (sumEmbeddedProps / 100).toFixed(2), 'km²');
if (regHa) console.log('Embedded region polygon (if parsed):', regHa.toFixed(2), 'ha', '=', (regHa / 100).toFixed(2), 'km²');