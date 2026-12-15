import { kmlToGeoJSON, kmzToGeoJSON } from './kmlToGeoJSON.js';
import { shpToGeoJSON, shpZipWithPrj } from './shpToGeoJSON.js';
import { dxfToGeoJSON } from './dxfToGeoJSON.js';
import { parsePrj, reprojectFeatureCollection } from './reproject.js';
import { parseGeoJSONText } from './validate.js';

/**
 * @typedef {'needs_georef'|'needs_epsg'|'needs_gdb'|'ok'|'error'} ImportStage
 * @typedef {{ stage: ImportStage, fc?: import('geojson').FeatureCollection, error?: string, prjText?: string, gdbBuffer?: ArrayBuffer, rawDxfFc?: import('geojson').FeatureCollection }} ImportParseResult
 */

/**
 * @param {File} file
 * @returns {Promise<ImportParseResult>}
 */
export async function parseImportFile(file) {
  const name = file.name || 'upload';
  const low = name.toLowerCase();

  if (low.endsWith('.dwg')) {
    return {
      stage: 'error',
      error: 'DWG is not supported in the browser. Please export the drawing as DXF from AutoCAD / LibreCAD and upload the .dxf file.',
    };
  }

  try {
    if (low.endsWith('.geojson') || low.endsWith('.json')) {
      const fc = parseGeoJSONText(await file.text());
      return { stage: 'ok', fc };
    }
    if (low.endsWith('.kml')) {
      return { stage: 'ok', fc: kmlToGeoJSON(await file.text()) };
    }
    if (low.endsWith('.kmz')) {
      return { stage: 'ok', fc: await kmzToGeoJSON(await file.arrayBuffer()) };
    }
    if (low.endsWith('.zip') || low.endsWith('.shp')) {
      const buf = await file.arrayBuffer();
      const { prjText, isFileGdb } = low.endsWith('.zip')
        ? await shpZipWithPrj(buf)
        : { prjText: '', isFileGdb: false };
      if (isFileGdb) return { stage: 'needs_gdb', gdbBuffer: buf };
      if (!prjText) {
        return { stage: 'needs_epsg', prjText: '' };
      }
      const prj = parsePrj(prjText);
      if (prj.isWgs84) {
        const fc = await shpToGeoJSON(buf, { prjText });
        return { stage: 'ok', fc };
      }
      if (prj.epsg) {
        const fc = await shpToGeoJSON(buf, { prjText, epsgOverride: prj.epsg });
        return { stage: 'ok', fc };
      }
      return { stage: 'needs_epsg', prjText };
    }
    if (low.endsWith('.dxf')) {
      const raw = dxfToGeoJSON(await file.text());
      return { stage: 'needs_georef', rawDxfFc: raw, fc: raw };
    }
    return { stage: 'error', error: `Unsupported file type: ${name}` };
  } catch (e) {
    return { stage: 'error', error: e.message || String(e) };
  }
}

/**
 * @param {import('geojson').FeatureCollection} fc
 * @param {string} epsg
 */
export function applyEpsgToFC(fc, epsg, file) {
  if (!epsg || epsg === 'EPSG:4326') return fc;
  return reprojectFeatureCollection(fc, epsg, 'EPSG:4326');
}

/**
 * Re-parse shapefile after user picks EPSG (zip buffer retained).
 * @param {ArrayBuffer} buf
 * @param {string} epsg
 */
export async function parseShapefileWithEpsg(buf, epsg) {
  return shpToGeoJSON(buf, { epsgOverride: epsg });
}