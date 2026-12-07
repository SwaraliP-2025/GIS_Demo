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
  const gj = toGeoJSON.kml(doc);
  if (!gj || gj.type !== 'FeatureCollection') {
    return { type: 'FeatureCollection', features: gj?.type === 'Feature' ? [gj] : [] };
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