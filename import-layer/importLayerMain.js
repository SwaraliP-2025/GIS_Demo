import { initImportLayers } from './importLayerUI.js?v=20261216-8';

let boundaryCache = null;

async function loadTisgaonBoundary() {
  if (boundaryCache) return boundaryCache;
  try {
    const r = await fetch('CSMRDA_Tisgaon_Village_Boundary.geojson');
    if (r.ok) {
      boundaryCache = await r.json();
      return boundaryCache;
    }
  } catch (_) {}
  return null;
}

/**
 * Call after Leaflet map is ready (window.CSMRDA_MAP).
 */
export function bootstrapImportLayers() {
  const map = window.CSMRDA_MAP;
  if (!map) {
    console.warn('Import layers: CSMRDA_MAP not set.');
    return;
  }
  initImportLayers({
    map,
    getBoundary: loadTisgaonBoundary,
    onLegendChange: () => {
      try {
        if (typeof window.refreshMapLegend === 'function') window.refreshMapLegend();
      } catch (_) {}
    },
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('csmrda-map-ready', () => bootstrapImportLayers());
  if (window.CSMRDA_MAP) bootstrapImportLayers();
}