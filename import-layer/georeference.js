/**
 * 2D similarity transform from source (DXF local) to WGS84 map coordinates.
 * Uses least squares for n >= 2 control pairs (src -> dst).
 * dst: [lon, lat], src: [x, y] in drawing units.
 */

/**
 * @typedef {{ src: [number, number], dst: [number, number] }} ControlPair
 */

/**
 * @param {ControlPair[]} pairs
 * @returns {{ a: number, b: number, tx: number, ty: number } | null} x' = a*x - b*y + tx; y' = b*x + a*y + ty
 */
export function similarityFromControlPoints(pairs) {
  if (!pairs || pairs.length < 2) return null;
  const n = pairs.length;
  let sumX = 0;
  let sumY = 0;
  let sumU = 0;
  let sumV = 0;
  let sumUU = 0;
  let sumVV = 0;
  let sumUV = 0;
  let sumXU = 0;
  let sumXV = 0;
  let sumYU = 0;
  let sumYV = 0;
  for (const { src, dst } of pairs) {
    const [x, y] = src;
    const [u, v] = dst;
    sumX += x;
    sumY += y;
    sumU += u;
    sumV += v;
    sumUU += x * x + y * y;
    sumVV += u * u + v * v;
    sumUV += x * u + y * v;
    sumXU += x * u + y * v;
    sumXV += x * v - y * u;
    sumYU += y * u - x * v;
    sumYV += y * v + x * u;
  }
  if (n === 2) {
    const [s0, s1] = pairs;
    const dx1 = s1.src[0] - s0.src[0];
    const dy1 = s1.src[1] - s0.src[1];
    const du1 = s1.dst[0] - s0.dst[0];
    const dv1 = s1.dst[1] - s0.dst[1];
    const lenS = Math.hypot(dx1, dy1);
    const lenD = Math.hypot(du1, dv1);
    if (lenS < 1e-12) return null;
    const scale = lenD / lenS;
    const angS = Math.atan2(dy1, dx1);
    const angD = Math.atan2(dv1, du1);
    const rot = angD - angS;
    const a = scale * Math.cos(rot);
    const b = scale * Math.sin(rot);
    const tx = s0.dst[0] - (a * s0.src[0] - b * s0.src[1]);
    const ty = s0.dst[1] - (b * s0.src[0] + a * s0.src[1]);
    return { a, b, tx, ty };
  }
  const denom = n * sumUU - (sumX * sumX + sumY * sumY);
  if (Math.abs(denom) < 1e-12) return null;
  const a = (n * sumXU - sumX * sumU - sumY * sumV) / denom;
  const b = (n * sumXV - sumX * sumV + sumY * sumU) / denom;
  const tx = (sumU - a * sumX + b * sumY) / n;
  const ty = (sumV - b * sumX - a * sumY) / n;
  return { a, b, tx, ty };
}

/**
 * @param {[number, number]} p
 * @param {{ a: number, b: number, tx: number, ty: number }} t
 */
export function applySimilarity(p, t) {
  const [x, y] = p;
  const lon = t.a * x - t.b * y + t.tx;
  const lat = t.b * x + t.a * y + t.ty;
  return [lon, lat];
}

/**
 * @param {import('geojson').FeatureCollection} fc
 * @param {{ a: number, b: number, tx: number, ty: number }} t
 */
export function transformFeatureCollectionSimilarity(fc, t) {
  function mapPos(coord) {
    if (typeof coord[0] !== 'number') return coord;
    const xy = applySimilarity([coord[0], coord[1]], t);
    return coord.length > 2 ? [xy[0], xy[1], coord[2]] : xy;
  }
  function walk(coords) {
    if (typeof coords[0] === 'number') return mapPos(coords);
    return coords.map(walk);
  }
  const features = (fc.features || []).map((f) => {
    if (!f.geometry) return f;
    return {
      ...f,
      geometry: { ...f.geometry, coordinates: walk(f.geometry.coordinates) },
    };
  });
  return { type: 'FeatureCollection', features };
}