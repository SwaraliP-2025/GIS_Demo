import { parsePrj, reprojectFeatureCollection } from './reproject.js';

/**
 * @param {ArrayBuffer} zipBuffer
 * @param {{ epsgOverride?: string, prjText?: string }} opts
 * @returns {Promise<import('geojson').FeatureCollection>}
 */
export async function shpToGeoJSON(zipBuffer, opts = {}) {
  if (typeof shp === 'undefined') {
    throw new Error('shpjs is not loaded. Add the shpjs script before import-layer modules.');
  }
  /** @type {import('geojson').FeatureCollection} */
  let fc;
  try {
    fc = await shp(zipBuffer);
  } catch (e) {
    throw new Error(`Shapefile read failed: ${e.message || e}`);
  }
  if (fc.type !== 'FeatureCollection') {
    fc = { type: 'FeatureCollection', features: fc.type === 'Feature' ? [fc] : [] };
  }

  let epsg = opts.epsgOverride || null;
  if (!epsg && opts.prjText) {
    const prj = parsePrj(opts.prjText);
    if (prj.isWgs84) return fc;
    if (prj.epsg) epsg = prj.epsg;
    else if (prj.wkt) {
      if (typeof proj4 !== 'undefined') {
        try {
          return reprojectFeatureCollection(fc, prj.wkt, 'EPSG:4326');
        } catch (_) {
          /* fall through */
        }
      }
    }
  }
  if (epsg && epsg !== 'EPSG:4326') {
    fc = reprojectFeatureCollection(fc, epsg, 'EPSG:4326');
  }
  return fc;
}

/**
 * Read .zip shapefile buffer; extract .prj if present.
 * @param {ArrayBuffer} buffer
 */
export async function shpZipWithPrj(buffer) {
  if (typeof JSZip === 'undefined') throw new Error('JSZip required for shapefile zip.');
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    throw new Error(`Invalid or corrupted ZIP archive: ${error.message || error}`);
  }
  const prjKey = Object.keys(zip.files).find((k) => /\.prj$/i.test(k) && !zip.files[k].dir);
  const isFileGdb = Object.keys(zip.files).some((name) =>
    /(?:^|\/)[^/]+\.gdb(?:\/|$)|\.gdbtable$/i.test(name.replace(/\\/g, '/'))
  );
  let prjText = '';
  if (prjKey) prjText = await zip.file(prjKey).async('text');
  return { prjText, isFileGdb };
}