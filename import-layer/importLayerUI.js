import { parseImportFile, parseShapefileWithEpsg } from './fileImport.js';
import {
  inspectGdbArchive,
  readGdbLayer,
  closeGdbSession,
  zipGdbFolder,
} from './gdbClient.js';
import {
  summarizeFeatureCollection,
  checkOutsideBoundary,
  enrichImportedFeatures,
} from './validate.js';
import { looksLikeWgs84, samplePositionsFromFC, reprojectFeatureCollection } from './reproject.js';
import {
  similarityFromControlPoints,
  transformFeatureCollectionSimilarity,
} from './georeference.js';
import {
  hasKmlPolygonGeometry,
  applyKmlImportStatus,
  isKmlLayoutBoundary,
  kmlGeometryIdentity,
  kmlPropertyValue,
  kmlFeatureMatchesSearch,
  mergeKmlFeatureProperties,
} from './kmlFeatureUtils.js';
import {
  DEFAULT_EPSG_SUGGEST,
  PLAN_PDF_URL,
  styleForStatus,
  ATTRIBUTE_FIELDS,
} from './constants.js';
import {
  saveLayer,
  listLayers,
  getLayer,
  deleteLayer,
  exportGeoJSONDownload,
  uploadPlanPdf,
  resolvePlanPdfUrl,
  saveLayerRemote,
  getRole,
  setRole,
  getUserId,
} from './apiClient.js';

/**
 * @param {{
 *   map: L.Map,
 *   getBoundary: () => Promise<import('geojson').FeatureCollection|null>,
 *   onLegendChange?: () => void,
 * }} opts
 */
export function initImportLayers(opts) {
  const { map, getBoundary, onLegendChange } = opts;
  const userId = getUserId();

  if (!map.getPane('importPane')) {
    map.createPane('importPane');
    map.getPane('importPane').style.zIndex = '460';
  }

  /** @type {Map<string, { id: string, name: string, group: L.LayerGroup, layer: L.Layer, fc: object, visible: boolean, gdb?: boolean, style?: object, renderToken?: number }>} */
  const layers = new Map();
  let filters = { status: '', gat_no: '' };
  let pendingShpBuffer = null;
  let pendingGdbSession = null;
  let georefState = null;
  let imageFile = null;
  let imageObjectUrl = null;
  let imageOverlay = null;
  let imageCornerPickHandler = null;
  let traceLayerId = null;
  let activeTrace = null;
  let doubleClickWasEnabled = false;

  buildDom();
  bindImportedPlotSearch();
  ensureImagePane();
  loadPersistedLayers();
  refreshLegend();

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/"/g, '&quot;');
  }

  function bindImportedPlotSearch() {
    const mapSearch = document.getElementById('ms');
    const villageSearch = document.getElementById('q');
    const mapSearchButton = document.getElementById('ms-go');
    if (mapSearch) {
      mapSearch.placeholder = 'Search village, Gut/Gat, survey or proposal';
      mapSearch.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && searchImportedPlots(mapSearch.value)) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }, true);
    }
    if (villageSearch) {
      villageSearch.placeholder = 'Search village, Gut/Gat, survey or proposal';
      villageSearch.setAttribute('aria-label', 'Search villages and imported plots');
      villageSearch.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && searchImportedPlots(villageSearch.value)) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }, true);
    }
    if (mapSearchButton && mapSearch) {
      mapSearchButton.addEventListener('click', (event) => {
        if (searchImportedPlots(mapSearch.value)) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }, true);
    }
  }

  function buildDom() {
    const host = document.getElementById('imp-layer-root');
    if (!host) return;

    ensureImageToolsStyles();
    host.innerHTML = `
      <button type="button" class="imp-fab" id="imp-fab" title="Import layer">+ Import</button>
      <div class="imp-panel" id="imp-panel" hidden>
        <header class="imp-panel-hd"><b>Import layers</b><button type="button" class="g imp-close" id="imp-close">✕</button></header>
        <div class="imp-drop" id="imp-drop">Drop a file or <label class="imp-browse">browse<input type="file" id="imp-file" accept=".geojson,.json,.kml,.kmz,.zip,.dxf,.shp" hidden></label><br><label class="imp-browse">select a .gdb folder<input type="file" id="imp-gdb-folder" webkitdirectory directory multiple hidden></label></div>
        <label class="imp-pdf-input">Attach a PDF for KML plots (optional)
          <input type="file" id="imp-kml-pdf" accept="application/pdf,.pdf">
        </label>
        <section class="imp-kml-review" id="imp-kml-review" aria-live="polite">
          <h4>KML plot status, details &amp; PDF</h4>
          <p class="note">Choose a KML/KMZ file above. Its plot fields will appear here; save them before the plots are added to the map.</p>
        </section>
        <p class="note imp-note">GeoJSON, KML, KMZ, shapefile (.zip), DXF or File Geodatabase (.gdb / ZIP). File Geodatabase import requires the local GDAL import API.</p>
        <p class="note imp-progress" id="imp-progress" role="status" hidden></p>
        <details class="imp-image-tools">
          <summary>Import stitched image &amp; trace buildings</summary>
          <div class="imp-image-body">
            <p class="note">Use a north-up PNG, JPEG or WebP with known map bounds. The image is temporary; traced polygons are saved as an editable GeoJSON layer. This traces by hand; it does not automatically detect buildings.</p>
            <label class="imp-image-file">Image <input type="file" id="imp-image-file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"></label>
            <div class="imp-image-bounds">
              <label>West longitude <input type="number" id="imp-image-west" step="any" placeholder="75.20"></label>
              <label>North latitude <input type="number" id="imp-image-north" step="any" placeholder="19.90"></label>
              <label>East longitude <input type="number" id="imp-image-east" step="any" placeholder="75.30"></label>
              <label>South latitude <input type="number" id="imp-image-south" step="any" placeholder="19.80"></label>
            </div>
            <p class="note">Bounds use decimal degrees (WGS 84 / EPSG:4326). For a north-up image, set the northwest and southeast corners:</p>
            <div class="imp-image-picks"><button type="button" class="g" id="imp-image-pick-nw">Pick NW on map</button><button type="button" class="g" id="imp-image-pick-se">Pick SE on map</button></div>
            <label class="imp-image-opacity">Image opacity <input type="range" id="imp-image-opacity" min="0.1" max="1" step="0.05" value="0.72"></label>
            <div class="imp-actions"><button type="button" class="b" id="imp-image-show">Show image</button><button type="button" class="g" id="imp-image-remove">Remove image</button></div>
            <p class="note imp-image-status" id="imp-image-status" role="status">Choose an image and set its map bounds.</p>
            <div class="imp-actions">
              <button type="button" class="b" id="imp-trace-start">Start tracing</button>
              <button type="button" class="g" id="imp-trace-undo" disabled>Undo point</button>
              <button type="button" class="g" id="imp-trace-finish" disabled>Save polygon</button>
              <button type="button" class="g" id="imp-trace-cancel" disabled>Cancel polygon</button>
            </div>
            <p class="note">Click the building outline on the map to add corners; use at least 3 points, then Save polygon. Repeat for each building. Export the saved layer as GeoJSON from the layer list.</p>
          </div>
        </details>
        <div class="imp-role fld"><label>Role <select id="imp-role"><option value="viewer">Viewer</option><option value="officer">Officer</option></select></label></div>
        <div class="imp-filters fld"><label>Filter status <select id="imp-f-status"><option value="">All</option><option value="pending">Pending</option><option value="sanctioned">Sanctioned</option><option value="gunthewari">Gunthewari</option><option value="unauthorised">Unauthorised</option></select></label>
        <label style="margin-top:6px">Filter gat no. <input type="text" id="imp-f-gat" placeholder="e.g. 58/2"></label></div>
        <div id="imp-layer-list" class="imp-layer-list"></div>
        <div id="imp-legend" class="imp-legend"></div>
        <h4 class="imp-h4">Attributes (selected layer)</h4>
        <div id="imp-attr" class="imp-attr note">Select a feature on the map.</div>
      </div>
      <div class="imp-modal" id="imp-preview" hidden></div>
      <div class="imp-modal" id="imp-georef" hidden></div>
      <div class="imp-modal" id="imp-epsg" hidden></div>
      <div class="imp-modal" id="imp-gdb" hidden></div>
      <div class="imp-modal" id="imp-feature-details" hidden></div>
    `;

    const roleSel = document.getElementById('imp-role');
    roleSel.value = getRole();
    roleSel.onchange = () => setRole(roleSel.value);

    document.getElementById('imp-fab').onclick = () => {
      const p = document.getElementById('imp-panel');
      p.hidden = !p.hidden;
    };
    document.getElementById('imp-close').onclick = () => {
      document.getElementById('imp-panel').hidden = true;
    };

    const drop = document.getElementById('imp-drop');
    drop.ondragover = (e) => {
      e.preventDefault();
      drop.classList.add('imp-drop-over');
    };
    drop.ondragleave = () => drop.classList.remove('imp-drop-over');
    drop.ondrop = (e) => {
      e.preventDefault();
      drop.classList.remove('imp-drop-over');
      const f = e.dataTransfer?.files?.[0];
      if (f) handleFile(f);
    };
    document.getElementById('imp-file').onchange = (e) => {
      const f = e.target.files?.[0];
      if (f) handleFile(f);
      e.target.value = '';
    };
    document.getElementById('imp-gdb-folder').onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      if (files?.length) await handleGdbFolder(files);
    };

    document.getElementById('imp-f-status').onchange = (e) => {
      filters.status = e.target.value;
      redrawAll();
    };
    document.getElementById('imp-f-gat').oninput = (e) => {
      filters.gat_no = e.target.value.trim();
      redrawAll();
    };

    document.getElementById('imp-image-file').onchange = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!/\.(png|jpe?g|webp)$/i.test(file.name)) {
        setImageStatus('Choose a PNG, JPEG or WebP image. Convert TIFF or other raster formats before importing.');
        e.target.value = '';
        return;
      }
      if (activeTrace) cancelBuildingTrace();
      cancelImageCornerPick();
      removeImageOverlay();
      imageFile = file;
      traceLayerId = null;
      setImageStatus(`${file.name} selected. Set its geographic bounds, then show it on the map.`);
    };
    document.getElementById('imp-image-opacity').oninput = (e) => {
      if (imageOverlay) imageOverlay.setOpacity(Number(e.target.value));
    };
    document.getElementById('imp-image-show').onclick = showImageOverlay;
    document.getElementById('imp-image-remove').onclick = removeImageOverlay;
    document.getElementById('imp-image-pick-nw').onclick = () => pickImageCorner('nw');
    document.getElementById('imp-image-pick-se').onclick = () => pickImageCorner('se');
    document.getElementById('imp-trace-start').onclick = startBuildingTrace;
    document.getElementById('imp-trace-undo').onclick = undoTracePoint;
    document.getElementById('imp-trace-finish').onclick = finishBuildingTrace;
    document.getElementById('imp-trace-cancel').onclick = cancelBuildingTrace;
  }

  function ensureImageToolsStyles() {
    if (document.getElementById('imp-image-tools-style')) return;
    const style = document.createElement('style');
    style.id = 'imp-image-tools-style';
    style.textContent = `
      .imp-image-tools{margin:8px 0;padding:8px;border:1px solid var(--line,#d5d9d4);border-radius:5px}
      .imp-image-tools summary{font-weight:700;cursor:pointer}
      .imp-image-body{padding-top:8px}
      .imp-image-body>p{font-size:11px;line-height:1.4;margin:6px 0}
      .imp-image-file,.imp-image-bounds label,.imp-image-opacity{display:block;font-size:11px;color:var(--mut,#5d6b73);margin:6px 0}
      .imp-image-bounds{display:grid;grid-template-columns:1fr 1fr;gap:4px 8px}
      .imp-image-bounds input{width:100%;margin-top:3px}
      .imp-image-picks{display:flex;flex-wrap:wrap;gap:6px}
      .imp-image-opacity input{display:block;width:100%}
      .imp-image-status{min-height:1.4em}
      .imp-image-body .imp-actions{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0}
      .imp-image-body button:disabled{opacity:.5;cursor:not-allowed}
      .imp-gdb-rows{max-height:42vh;overflow:auto;border:1px solid var(--line,#d5d9d4);border-radius:5px;margin:10px 0}
      .imp-gdb-row{display:flex;align-items:flex-start;gap:8px;padding:8px;border-bottom:1px solid var(--line,#d5d9d4);font-size:12px}
      .imp-gdb-row:last-child{border-bottom:0}
      .imp-gdb-row input,.imp-gdb-all input{width:auto}
      .imp-gdb-row small{display:block;color:var(--mut,#5d6b73);margin-top:3px;overflow-wrap:anywhere}
      .imp-gdb-all{font-size:12px}
      .imp-gdb-all input{width:auto}
      .imp-gdb-style{display:flex;flex-wrap:wrap;gap:8px;align-items:center;width:100%;font-size:11px}
      .imp-gdb-style label{display:flex;align-items:center;gap:3px}
      .imp-gdb-style input[type=color]{width:26px;height:24px;padding:1px}
      .imp-gdb-style input[type=range]{width:66px}
      .imp-gdb-style input[type=checkbox]{width:auto}
      .imp-gdb-attrs{margin:8px 0}
      .imp-gdb-attr{padding:4px 0;border-bottom:1px solid var(--line,#d5d9d4);overflow-wrap:anywhere}
      .imp-gdb-attr dt{font-weight:700}
      .imp-gdb-attr dd{margin:2px 0 0;white-space:pre-wrap}
      .imp-plan-pdf{margin-top:12px}
      .imp-plan-pdf iframe{display:block;width:100%;height:360px;border:1px solid var(--line,#d5d9d4);border-radius:5px;background:#fff}
      .imp-plan-pdf a{display:inline-block;margin-top:6px}
      .imp-kml-preview{max-width:min(1000px,96vw)}
      .imp-plot-rows{max-height:48vh;overflow:auto;border:1px solid var(--line,#d5d9d4);border-radius:5px;margin:10px 0}
      .imp-plot-row{padding:10px;border-bottom:1px solid var(--line,#d5d9d4)}
      .imp-plot-row:last-child{border-bottom:0}
      .imp-plot-row summary{font-weight:700;cursor:pointer}
      .imp-plot-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:5px 8px;padding-top:8px}
      .imp-plot-fields label{font-size:11px;color:var(--mut,#5d6b73)}
      .imp-plot-fields input,.imp-plot-fields select{display:block;width:100%;margin-top:3px}
      .imp-kml-shared-fields{margin:10px 0}
      .imp-pdf-input{display:block;margin:10px 0}
      .imp-kml-status{display:block;margin:10px 0;font-size:12px}
      .imp-kml-status select{display:block;width:100%;margin-top:4px}
      .imp-kml-review{margin:10px 12px;padding:10px;border:1px solid var(--line,#d5d9d4);border-radius:6px;background:var(--pan,#fff)}
      .imp-kml-review[hidden]{display:none!important}
      .imp-kml-review h4{margin:0 0 6px;font-size:13px}
      .imp-kml-review>p{font-size:11px;line-height:1.4;margin:6px 0}
      .imp-kml-card .imp-plot-rows{max-height:34vh}
      .imp-kml-card .imp-sum-list{font-size:11px;padding-left:18px}
      .imp-kml-card .imp-actions{display:flex;gap:6px;margin-top:8px}
      .imp-kml-card button:disabled{opacity:.6;cursor:wait}
      .imp-kml-error{color:#c0392b}
      .imp-kml-error[hidden]{display:none}
      .imp-detail-box{max-width:min(760px,96vw)}
      .imp-detail-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin:12px 0}
      .imp-detail-item{padding:8px;border:1px solid var(--line,#d5d9d4);border-radius:5px;overflow-wrap:anywhere}
      .imp-detail-item b{display:block;font-size:11px;color:var(--mut,#5d6b73);margin-bottom:3px}
      .imp-detail-status{text-transform:capitalize}
      .imp-detail-pdf iframe{display:block;width:100%;height:min(58vh,560px);border:1px solid var(--line,#d5d9d4);background:#fff}
      @media(max-width:520px){.imp-image-bounds{grid-template-columns:1fr}}
    `;
    document.head.appendChild(style);
  }

  function ensureImagePane() {
    if (map.getPane('importImagePane')) return;
    map.createPane('importImagePane');
    map.getPane('importImagePane').style.zIndex = '410';
  }

  function setImageStatus(message) {
    const status = document.getElementById('imp-image-status');
    if (status) status.textContent = message;
  }

  function isMapSurfaceTarget(target) {
    return target instanceof Element &&
      !target.closest('#imp-layer-root,.leaflet-control,.map-search,.lg,.sb,.map-feat,.map-feat-backdrop,.gmaps-pane');
  }

  function readImageBounds() {
    const read = (id) => {
      const value = document.getElementById(id)?.value.trim();
      if (!value) throw new Error('Enter all four image bounds or pick both corners from the map.');
      const number = Number(value);
      if (!Number.isFinite(number)) throw new Error('Image bounds must be valid numbers.');
      return number;
    };
    const west = read('imp-image-west');
    const north = read('imp-image-north');
    const east = read('imp-image-east');
    const south = read('imp-image-south');
    if (
      west < -180 || west > 180 || east < -180 || east > 180 ||
      south < -90 || south > 90 || north < -90 || north > 90
    ) {
      throw new Error('Bounds must use WGS 84 decimal degrees (longitude ±180, latitude ±90).');
    }
    if (west >= east || south >= north) {
      throw new Error('West must be less than east and south must be less than north.');
    }
    return L.latLngBounds([[south, west], [north, east]]);
  }

  function pickImageCorner(corner) {
    if (activeTrace) {
      setImageStatus('Finish or cancel the current polygon before picking image bounds.');
      return;
    }
    cancelImageCornerPick();
    setImageStatus(`Click the ${corner === 'nw' ? 'northwest' : 'southeast'} corner of the image area on the map.`);
    const container = map.getContainer();
    imageCornerPickHandler = (event) => {
      const target = event.target;
      if (event.button !== 0 || !isMapSurfaceTarget(target)) return;
      event.preventDefault();
      event.stopPropagation();
      const latlng = map.mouseEventToLatLng(event);
      if (corner === 'nw') {
        document.getElementById('imp-image-west').value = latlng.lng.toFixed(7);
        document.getElementById('imp-image-north').value = latlng.lat.toFixed(7);
      } else {
        document.getElementById('imp-image-east').value = latlng.lng.toFixed(7);
        document.getElementById('imp-image-south').value = latlng.lat.toFixed(7);
      }
      cancelImageCornerPick();
      setImageStatus(`${corner === 'nw' ? 'Northwest' : 'Southeast'} corner set. Pick the other corner or show the image.`);
    };
    container.addEventListener('click', imageCornerPickHandler, true);
  }

  function cancelImageCornerPick() {
    if (!imageCornerPickHandler) return;
    map.getContainer().removeEventListener('click', imageCornerPickHandler, true);
    imageCornerPickHandler = null;
  }

  async function showImageOverlay() {
    try {
      if (!imageFile) throw new Error('Choose a PNG, JPEG or WebP image first.');
      if (activeTrace) throw new Error('Finish or cancel the current polygon before replacing the image.');
      const bounds = readImageBounds();
      cancelImageCornerPick();
      const objectUrl = URL.createObjectURL(imageFile);
      const image = new Image();
      try {
        await new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = () => reject(new Error('The selected image could not be decoded by this browser.'));
          image.src = objectUrl;
        });
      } catch (error) {
        URL.revokeObjectURL(objectUrl);
        throw error;
      }
      removeImageOverlay();
      imageObjectUrl = objectUrl;
      imageOverlay = L.imageOverlay(objectUrl, bounds, {
        pane: 'importImagePane',
        opacity: Number(document.getElementById('imp-image-opacity').value),
        interactive: false,
      }).addTo(map);
      map.fitBounds(bounds, { padding: [24, 24] });
      setImageStatus(`${imageFile.name} overlaid (${image.naturalWidth} × ${image.naturalHeight}). Check alignment, then trace building outlines.`);
    } catch (error) {
      setImageStatus(error.message || String(error));
    }
  }

  function removeImageOverlay() {
    if (activeTrace) cancelBuildingTrace();
    cancelImageCornerPick();
    if (imageOverlay) {
      map.removeLayer(imageOverlay);
      imageOverlay = null;
    }
    if (imageObjectUrl) {
      URL.revokeObjectURL(imageObjectUrl);
      imageObjectUrl = null;
    }
    setImageStatus('Image removed. Traced GeoJSON layers remain available in the layer list.');
  }

  function setTraceControls(isTracing) {
    document.getElementById('imp-trace-start').disabled = isTracing;
    document.getElementById('imp-trace-undo').disabled = !isTracing || !activeTrace?.points.length;
    document.getElementById('imp-trace-finish').disabled = !isTracing || activeTrace?.points.length < 3;
    document.getElementById('imp-trace-cancel').disabled = !isTracing;
  }

  function startBuildingTrace() {
    if (!imageOverlay || !map.hasLayer(imageOverlay)) {
      setImageStatus('Show the georeferenced image on the map before tracing.');
      return;
    }
    if (activeTrace) return;
    activeTrace = {
      points: [],
      markers: [],
      line: L.polyline([], {
        pane: 'importPane',
        color: '#ff6d00',
        weight: 2,
        dashArray: '5 4',
        interactive: false,
      }).addTo(map),
    };
    activeTrace.clickHandler = (event) => {
      const target = event.target;
      if (event.button !== 0 || !isMapSurfaceTarget(target)) return;
      event.preventDefault();
      event.stopPropagation();
      addTracePoint({ latlng: map.mouseEventToLatLng(event) });
    };
    doubleClickWasEnabled = map.doubleClickZoom.enabled();
    map.doubleClickZoom.disable();
    map.getContainer().style.cursor = 'crosshair';
    map.getContainer().addEventListener('click', activeTrace.clickHandler, true);
    setTraceControls(true);
    setImageStatus('Tracing: click the building outline to add corners. Save when at least 3 points are set.');
  }

  function addTracePoint(e) {
    if (!activeTrace) return;
    activeTrace.points.push(e.latlng);
    activeTrace.markers.push(L.circleMarker(e.latlng, {
      pane: 'importPane',
      radius: 4,
      color: '#fff',
      weight: 1,
      fillColor: '#ff6d00',
      fillOpacity: 1,
      interactive: false,
    }).addTo(map));
    activeTrace.line.setLatLngs(activeTrace.points);
    setTraceControls(true);
  }

  function undoTracePoint() {
    if (!activeTrace?.points.length) return;
    activeTrace.points.pop();
    map.removeLayer(activeTrace.markers.pop());
    activeTrace.line.setLatLngs(activeTrace.points);
    setTraceControls(true);
  }

  async function finishBuildingTrace() {
    if (!activeTrace || activeTrace.points.length < 3) {
      setImageStatus('Add at least 3 corners before saving a building polygon.');
      return;
    }
    const ring = activeTrace.points.map((point) => [point.lng, point.lat]);
    ring.push(ring[0].slice());
    const feature = {
      type: 'Feature',
      id: `trace-bld-${Date.now().toString(36)}`,
      properties: { layer: 'building_footprint', trace_method: 'manual', source_image: imageFile?.name || '' },
      geometry: { type: 'Polygon', coordinates: [ring] },
    };
    const fc = enrichImportedFeatures(
      { type: 'FeatureCollection', features: [feature] },
      imageFile?.name || 'image',
      userId
    );
    try {
      if (traceLayerId && layers.has(traceLayerId)) {
        const rec = layers.get(traceLayerId);
        rec.fc.features.push(fc.features[0]);
        try {
          await persistLayer(rec);
        } catch (error) {
          rec.fc.features.pop();
          throw error;
        }
        redrawLayer(rec);
      } else {
        const rec = await addLayer(`Traced buildings — ${imageFile?.name || 'image'}`, fc, imageFile?.name || 'image');
        traceLayerId = rec.id;
      }
      cancelBuildingTrace();
      setImageStatus('Building polygon saved. Start tracing again for the next building; export the layer from the list when finished.');
    } catch (error) {
      setImageStatus(`Could not save building polygon: ${error.message || String(error)}`);
    }
  }

  function cancelBuildingTrace() {
    if (!activeTrace) return;
    map.getContainer().removeEventListener('click', activeTrace.clickHandler, true);
    map.removeLayer(activeTrace.line);
    activeTrace.markers.forEach((marker) => map.removeLayer(marker));
    activeTrace = null;
    map.getContainer().style.cursor = '';
    if (doubleClickWasEnabled) map.doubleClickZoom.enable();
    setTraceControls(false);
  }

  async function handleFile(file) {
    showError('');
    try {
      const res = await parseImportFile(file);
      if (res.stage === 'error') {
        showError(res.error || 'Import failed.');
        return;
      }
      if (res.stage === 'needs_epsg') {
        pendingShpBuffer = await file.arrayBuffer();
        showEpsgModal(file.name);
        return;
      }
      if (res.stage === 'needs_georef') {
        openGeorefModal(file.name, res.rawDxfFc || res.fc);
        return;
      }
      if (res.stage === 'needs_gdb') {
        await inspectGdbUpload(new Blob([res.gdbBuffer], { type: 'application/zip' }), file.name);
        return;
      }
      if (res.fc) await showPreviewModal(file.name, res.fc);
    } catch (error) {
      showError(error.message || String(error));
    }
  }

  async function handleGdbFolder(files) {
    showError('');
    setImportProgress('Preparing the selected .gdb folder…');
    try {
      const zip = await zipGdbFolder(files, (percent) => {
        setImportProgress(`Packaging File Geodatabase: ${percent}%`);
      });
      await inspectGdbUpload(zip, files[0]?.webkitRelativePath?.split(/[\\/]/)[0] || 'File Geodatabase');
    } catch (error) {
      showError(error.message || String(error));
    } finally {
      setImportProgress('');
    }
  }

  async function inspectGdbUpload(zipBlob, sourceName) {
    setImportProgress('Uploading and reading the File Geodatabase with GDAL…');
    try {
      const result = await inspectGdbArchive(zipBlob);
      if (!result.sessionId || !Array.isArray(result.layers)) {
        throw new Error('The import API returned an invalid File Geodatabase layer list.');
      }
      pendingGdbSession = {
        id: result.sessionId,
        sourceName,
        layers: result.layers,
        imported: new Set(),
      };
      openGdbLayerSelector();
    } catch (error) {
      const message = error.message || String(error);
      if (/failed to fetch|networkerror/i.test(message)) {
        throw new Error(
          'Cannot reach the local GIS import service at http://127.0.0.1:3927. Start the API from import-layer/server with the Python packages in server/requirements.txt installed.'
        );
      }
      if (/GDAL-backed Python packages are missing|OpenFileGDB driver/i.test(message)) throw error;
      throw new Error(`${message} Check that the API's Python environment has Pyogrio and the OpenFileGDB driver.`);
    } finally {
      setImportProgress('');
    }
  }

  function setImportProgress(message) {
    const status = document.getElementById('imp-progress');
    if (!status) return;
    status.textContent = message;
    status.hidden = !message;
  }

  function openGdbLayerSelector() {
    const session = pendingGdbSession;
    const el = document.getElementById('imp-gdb');
    if (!session || !el) return;
    const available = session.layers.filter(
      (layer) => Number(layer.featureCount) !== 0 && layer.crs && layer.hasGeometry !== false &&
        !session.imported.has(layer.name)
    );
    const rows = session.layers.map((layer) => {
      const canImport = Number(layer.featureCount) !== 0 && !!layer.crs && layer.hasGeometry !== false;
      const crsText = layer.crs
        ? `${layer.crs.authority || layer.crs.name}`
        : 'CRS undefined — cannot import safely';
      const count = Number(layer.featureCount) < 0 ? 'count unavailable' : `${layer.featureCount} features`;
      const imported = session.imported.has(layer.name);
      return `<label class="imp-gdb-row">
        <input type="checkbox" data-gdb-layer="${esc(layer.name)}" ${canImport && !imported ? 'checked' : ''} ${!canImport || imported ? 'disabled' : ''}>
        <span><b>${esc(layer.name)}</b><small>${esc(layer.geometryType || 'Unknown geometry')} · ${esc(count)} · ${esc(crsText)}${imported ? ' · imported' : ''}</small></span>
      </label>`;
    }).join('');
    el.hidden = false;
    el.innerHTML = `
      <div class="imp-modal-box">
        <h3>File Geodatabase layers</h3>
        <p class="note"><b>${esc(session.sourceName)}</b> · ${session.layers.length} layer(s) detected. Select the layers to add to the map.</p>
        <p class="note">Output coordinates will be transformed to the portal map's WGS 84 (EPSG:4326). Layers with missing CRS are blocked rather than assigned a guessed CRS.</p>
        <div class="imp-gdb-rows">${rows || '<p class="note">No feature layers found.</p>'}</div>
        <label class="imp-gdb-all"><input type="checkbox" id="imp-gdb-all" ${available.length && available.every((l) => session.imported.has(l.name)) ? '' : 'checked'}> Select all available layers</label>
        <p class="note" id="imp-gdb-progress" role="status"></p>
        <div class="imp-actions">
          <button type="button" class="g" id="imp-gdb-cancel">Cancel</button>
          <button type="button" class="b" id="imp-gdb-import" ${available.length ? '' : 'disabled'}>Import selected</button>
        </div>
      </div>`;
    const all = document.getElementById('imp-gdb-all');
    all.onchange = () => {
      el.querySelectorAll('[data-gdb-layer]:not(:disabled)').forEach((input) => {
        input.checked = all.checked;
      });
    };
    el.querySelectorAll('[data-gdb-layer]:not(:disabled)').forEach((input) => {
      input.onchange = () => {
        const selectable = [...el.querySelectorAll('[data-gdb-layer]:not(:disabled)')];
        all.checked = selectable.length > 0 && selectable.every((item) => item.checked);
      };
    });
    document.getElementById('imp-gdb-cancel').onclick = cancelGdbImport;
    document.getElementById('imp-gdb-import').onclick = importSelectedGdbLayers;
  }

  async function importSelectedGdbLayers() {
    const session = pendingGdbSession;
    if (!session) return;
    const el = document.getElementById('imp-gdb');
    const button = document.getElementById('imp-gdb-import');
    const names = [...el.querySelectorAll('[data-gdb-layer]:checked')].map((input) => input.dataset.gdbLayer);
    if (!names.length) {
      const progress = document.getElementById('imp-gdb-progress');
      if (progress) progress.textContent = 'Select at least one layer with features and a defined CRS.';
      return;
    }
    button.disabled = true;
    const cancelButton = document.getElementById('imp-gdb-cancel');
    if (cancelButton) cancelButton.disabled = true;
    const bounds = L.latLngBounds([]);
    const errors = [];
    for (let index = 0; index < names.length; index++) {
      const name = names[index];
      const progress = document.getElementById('imp-gdb-progress');
      if (progress) progress.textContent = `Reading layer ${index + 1} of ${names.length}: ${name}…`;
      try {
        const fc = await readGdbLayer(session.id, name);
        if (fc.type !== 'FeatureCollection' || !fc.features?.length) {
          throw new Error(`Layer "${name}" returned no features.`);
        }
        fc.metadata = {
          source: 'file-geodatabase',
          sourceLayer: fc.sourceLayer || name,
          sourceCRS: fc.sourceCRS || '',
          sourceCRSName: fc.sourceCRSName || '',
          sourceCRSWkt: fc.sourceCRSWkt || '',
          sourceGeometryType: fc.sourceGeometryType || '',
        };
        const rec = await addLayer(name, fc, session.sourceName, { gdb: true, fitBounds: false });
        session.imported.add(name);
        const layerBounds = boundsForFeatureCollection(fc);
        if (layerBounds?.isValid()) bounds.extend(layerBounds);
        if (rec.group.getBounds().isValid()) bounds.extend(rec.group.getBounds());
      } catch (error) {
        errors.push(`${name}: ${error.message || String(error)}`);
      }
    }
    if (bounds.isValid()) map.fitBounds(bounds.pad(0.12));
    if (errors.length) {
      const message = errors.join(' | ');
      const progress = document.getElementById('imp-gdb-progress');
      if (progress) {
        progress.textContent = message;
        progress.style.color = '#c0392b';
      }
      if (names.every((name) => session.imported.has(name))) {
        button.textContent = 'Imported';
      } else {
        button.disabled = false;
        if (cancelButton) cancelButton.disabled = false;
        openGdbLayerSelector();
        const progress = document.getElementById('imp-gdb-progress');
        if (progress) {
          progress.textContent = message;
          progress.style.color = '#c0392b';
        }
      }
      return;
    }

    document.getElementById('imp-gdb').hidden = true;
    setImportProgress(`Imported ${names.length} layer(s) from ${session.sourceName}.`);
    const sessionId = session.id;
    pendingGdbSession = null;
    try {
      await closeGdbSession(sessionId);
    } catch (error) {
      showError(error.message || String(error));
    }
  }

  async function cancelGdbImport() {
    const session = pendingGdbSession;
    pendingGdbSession = null;
    document.getElementById('imp-gdb').hidden = true;
    if (!session) return;
    try {
      await closeGdbSession(session.id);
    } catch (error) {
      showError(error.message || String(error));
    }
  }

  function boundsForFeatureCollection(fc) {
    const bbox = fc.bbox;
    if (!Array.isArray(bbox) || bbox.length < 4 || !bbox.every(Number.isFinite)) return null;
    return L.latLngBounds([bbox[1], bbox[0]], [bbox[3], bbox[2]]);
  }

  function showError(msg) {
    const drop = document.getElementById('imp-drop');
    if (!drop) return;
    let el = drop.querySelector('.imp-err');
    if (!msg) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement('p');
      el.className = 'imp-err note';
      el.style.color = '#c0392b';
      drop.appendChild(el);
    }
    el.textContent = msg;
  }

  function showEpsgModal(filename) {
    const el = document.getElementById('imp-epsg');
    el.hidden = false;
    el.innerHTML = `
      <div class="imp-modal-box">
        <h3>Coordinate system</h3>
        <p class="note">No .prj in shapefile, or unknown CRS. Enter source EPSG (suggested: ${DEFAULT_EPSG_SUGGEST} UTM 43N).</p>
        <div class="fld"><label>EPSG <input type="text" id="imp-epsg-in" value="${DEFAULT_EPSG_SUGGEST}"></label></div>
        <div class="imp-actions"><button type="button" class="g" id="imp-epsg-cancel">Cancel</button><button type="button" class="b" id="imp-epsg-ok">Continue</button></div>
      </div>`;
    document.getElementById('imp-epsg-cancel').onclick = () => {
      el.hidden = true;
      pendingShpBuffer = null;
    };
    document.getElementById('imp-epsg-ok').onclick = async () => {
      const epsg = document.getElementById('imp-epsg-in').value.trim();
      if (!pendingShpBuffer) return;
      try {
        const fc = await parseShapefileWithEpsg(pendingShpBuffer, epsg);
        pendingShpBuffer = null;
        el.hidden = true;
        await showPreviewModal(filename, fc);
      } catch (e) {
        showError(e.message || String(e));
      }
    };
  }

  function openGeorefModal(filename, localFc) {
    georefState = {
      filename,
      localFc,
      pairs: [],
      epsg: '',
      previewLayer: null,
    };
    const el = document.getElementById('imp-georef');
    el.hidden = false;
    el.innerHTML = `
      <div class="imp-modal-box imp-georef-box">
        <h3>Georeference DXF</h3>
        <p class="note">Left: drawing (local coordinates). Right: map (WGS84). Click a point on the drawing, then the same point on the map (2–4 pairs). Or enter source EPSG.</p>
        <div class="imp-georef-maps">
          <div id="imp-dxf-mini" class="imp-dxf-mini" title="DXF drawing"></div>
          <div class="imp-georef-hint note">↔ control pairs ↔ main map behind this dialog</div>
        </div>
        <div class="fld"><label>Source EPSG (optional) <input type="text" id="imp-georef-epsg" placeholder="EPSG:32643"></label></div>
        <p id="imp-georef-status" class="note">Pairs: 0</p>
        <div class="imp-actions">
          <button type="button" class="g" id="imp-georef-cancel">Cancel</button>
          <button type="button" class="g" id="imp-georef-clear">Clear pairs</button>
          <button type="button" class="g" id="imp-georef-preview">Preview on map</button>
          <button type="button" class="b" id="imp-georef-done">Apply & continue</button>
        </div>
      </div>`;

    let pickPhase = 'src';
    let pendingSrc = null;
    let miniMap = null;

    setTimeout(() => {
      miniMap = L.map('imp-dxf-mini', { crs: L.CRS.Simple, zoomControl: true, attributionControl: false });
      const dxfLayer = L.geoJSON(localFc, {
        style: { color: '#e67e22', weight: 2, fillOpacity: 0.12 },
        pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 4 }),
      }).addTo(miniMap);
      const b = dxfLayer.getBounds();
      if (b.isValid()) miniMap.fitBounds(b.pad(0.1));
      miniMap.on('click', (e) => {
        if (pickPhase !== 'src') return;
        pendingSrc = [e.latlng.lng, e.latlng.lat];
        pickPhase = 'dst';
        map.getContainer().style.cursor = 'crosshair';
        syncStatus();
      });
    }, 0);

    function syncStatus() {
      const elSt = document.getElementById('imp-georef-status');
      if (!elSt) return;
      elSt.textContent = `Pairs: ${georefState.pairs.length} · ${
        pickPhase === 'src' ? 'Click a point on the DXF preview (left)' : 'Click the same point on the map'
      }`;
    }

    function onMapClick(e) {
      if (pickPhase === 'dst') {
        georefState.pairs.push({ src: pendingSrc, dst: [e.latlng.lng, e.latlng.lat] });
        pendingSrc = null;
        pickPhase = 'src';
        map.getContainer().style.cursor = '';
        syncStatus();
      }
    }

    map.on('click', onMapClick);
    syncStatus();

    document.getElementById('imp-georef-clear').onclick = () => {
      georefState.pairs = [];
      pickPhase = 'src';
      pendingSrc = null;
      map.getContainer().style.cursor = '';
      syncStatus();
    };
    document.getElementById('imp-georef-cancel').onclick = () => {
      map.off('click', onMapClick);
      map.getContainer().style.cursor = '';
      if (miniMap) {
        miniMap.remove();
        miniMap = null;
      }
      georefState = null;
      el.hidden = true;
    };

    document.getElementById('imp-georef-preview').onclick = () => {
      try {
        const epsg = document.getElementById('imp-georef-epsg').value.trim();
        let fc = localFc;
        if (epsg) {
          fc = reprojectFeatureCollection(fc, epsg, 'EPSG:4326');
        } else if (georefState.pairs.length >= 2) {
          const t = similarityFromControlPoints(georefState.pairs);
          if (!t) throw new Error('Could not compute transform from control points.');
          fc = transformFeatureCollectionSimilarity(localFc, t);
        } else {
          throw new Error('Add at least 2 control pairs or enter EPSG.');
        }
        if (georefState.previewLayer) georefState.previewLayer.remove();
        georefState.previewLayer = L.geoJSON(fc, {
          pane: 'importPane',
          style: { color: '#2980b9', weight: 2, dashArray: '6 4', fillOpacity: 0.15 },
        }).addTo(map);
        const b = georefState.previewLayer.getBounds();
        if (b.isValid()) map.fitBounds(b.pad(0.1));
      } catch (err) {
        showError(err.message);
      }
    };

    document.getElementById('imp-georef-done').onclick = async () => {
      try {
        const epsg = document.getElementById('imp-georef-epsg').value.trim();
        let fc = localFc;
        if (epsg) {
          fc = reprojectFeatureCollection(fc, epsg, 'EPSG:4326');
        } else if (georefState.pairs.length >= 2) {
          const t = similarityFromControlPoints(georefState.pairs);
          if (!t) throw new Error('Could not compute transform.');
          fc = transformFeatureCollectionSimilarity(localFc, t);
        } else if (looksLikeWgs84(samplePositionsFromFC(localFc, 100))) {
          fc = localFc;
        } else {
          throw new Error('Georeference required: 2+ control pairs or EPSG.');
        }
        map.off('click', onMapClick);
        map.getContainer().style.cursor = '';
        if (miniMap) {
          miniMap.remove();
          miniMap = null;
        }
        if (georefState.previewLayer) georefState.previewLayer.remove();
        el.hidden = true;
        georefState = null;
        await showPreviewModal(filename, fc);
      } catch (err) {
        showError(err.message);
      }
    };
  }

  async function showPreviewModal(filename, fc) {
    const boundary = await getBoundary();
    const sum = summarizeFeatureCollection(fc);
    const outCheck = checkOutsideBoundary(fc, boundary);
    const isKml = /\.(?:kml|kmz)$/i.test(filename);
    const el = document.getElementById(isKml ? 'imp-kml-review' : 'imp-preview');
    el.hidden = false;
    const types = Object.entries(sum.geometryTypes)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ');
    const attrs = sum.attributeColumns.slice(0, 12).join(', ') || '—';
    const bb = sum.bbox
      ? `${sum.bbox.minLon.toFixed(5)}, ${sum.bbox.minLat.toFixed(5)} → ${sum.bbox.maxLon.toFixed(5)}, ${sum.bbox.maxLat.toFixed(5)}`
      : '—';
    const savedByGeometry = new Map();
    if (isKml) {
      [...layers.values()].filter(isImportedKmlRecord).forEach((rec) => {
        rec.fc.features.forEach((feature) => {
          const identity = kmlGeometryIdentity(feature.geometry);
          if (identity) savedByGeometry.set(identity, feature.properties || {});
        });
      });
    }
    const plotFeatures = isKml
      ? (fc.features || []).map((feature, index) => ({ feature, index }))
        .filter(({ feature }) =>
          hasKmlPolygonGeometry(feature.geometry) &&
          !isKmlLayoutBoundary(feature.properties || {})
        ).map((entry) => ({
          ...entry,
          saved: savedByGeometry.get(kmlGeometryIdentity(entry.feature.geometry)) || {},
        }))
      : [];
    const hasSavedPdf = plotFeatures.length > 0 && plotFeatures.every(({ saved }) =>
      !!saved.plan_file_url && saved.plan_file_url !== PLAN_PDF_URL
    );
    const kmlFields = [
      ['permit_no', 'Permit number'],
      ['owner_name', 'Owner'],
      ['property_id', 'Property ID'],
      ['plot_area', 'Plot area'],
      ['built_up_area', 'Built-up area'],
      ['floors', 'Floors'],
      ['remarks', 'Remarks'],
    ];
    const requiredKmlFields = [
      ['gat_no', 'Gut / Gat number'],
      ['survey_no', 'Survey number'],
      ['proposal_code', 'Proposal code'],
    ];
    const statusOptions = [
      ['pending', 'Pending'],
      ['sanctioned', 'Sanctioned'],
      ['gunthewari', 'Gunthewari'],
      ['unauthorised', 'Unauthorised'],
    ];
    const sharedKmlFieldValue = (key) => {
      const values = plotFeatures.map(({ feature, saved }) => {
        const savedValue = kmlPropertyValue(saved, key);
        const value = savedValue != null && String(savedValue).trim() !== ''
          ? savedValue : kmlPropertyValue(feature.properties || {}, key);
        return String(value ?? '').trim();
      }).filter(Boolean);
      const uniqueValues = [...new Set(values)];
      return uniqueValues.length === 1 ? uniqueValues[0] : '';
    };
    const missingKmlFieldCount = (key) => plotFeatures.filter(({ feature, saved }) =>
      !String(kmlPropertyValue(saved, key) || kmlPropertyValue(feature.properties || {}, key) || '').trim()
    ).length;

    el.innerHTML = `
      ${isKml ? '<div class="imp-kml-card">' : '<div class="imp-modal-box">'}
        <h3>${isKml ? 'Review KML plots before importing' : 'Confirm import'}</h3>
        <p><b>${esc(filename)}</b></p>
        <ul class="imp-sum-list">
          <li>Features: ${sum.featureCount}</li>
          <li>Geometry: ${esc(types)}</li>
          <li>Bbox (lon/lat): ${bb}</li>
          <li>Attributes: ${esc(attrs)}${sum.attributeColumns.length > 12 ? '…' : ''}</li>
        </ul>
        ${isKml ? `
          <p>Select one status for this KML import. It will be applied consistently to all plots. Values present in the KML are prefilled per plot; enter a shared Gut / Gat, survey number, or proposal code only when plots are missing that value. The original KML geometry and other KML details are preserved.</p>
          <p>The PDF attachment field above is optional. ${hasSavedPdf ? 'The existing PDF remains attached if you do not choose a replacement.' : 'If attached, the PDF will be saved with these plots.'}</p>
          <p class="imp-kml-error" role="alert" hidden></p>
          ${plotFeatures.length ? `<label class="imp-kml-status">Status for all plots
            <select data-kml-import-status required>
              <option value="">Select status</option>
              ${statusOptions.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}
            </select>
          </label>` : ''}
          ${plotFeatures.length ? `<div class="imp-plot-fields imp-kml-shared-fields">
            ${requiredKmlFields.map(([key, label]) => {
              const isMissing = missingKmlFieldCount(key) > 0;
              return `<label>${label}${isMissing ? ' *' : ''}<input type="text" data-kml-shared-key="${key}" value="${esc(sharedKmlFieldValue(key))}" ${isMissing ? 'required' : ''}></label>`;
            }).join('')}
          </div>` : '<p class="note">No polygon plots found to edit.</p>'}
          <div class="imp-plot-rows">
            ${plotFeatures.length ? plotFeatures.map(({ feature, index, saved }) => {
              const props = feature.properties || {};
              const title = props.name || props.Name || saved.name || `Plot ${index + 1}`;
              return `<details class="imp-plot-row" ${plotFeatures.length <= 8 ? 'open' : ''}>
                <summary>${esc(title)}</summary>
                <div class="imp-plot-fields">
                  ${kmlFields.map(([key, label]) => {
                    const savedValue = saved[key];
                    const value = savedValue != null && String(savedValue).trim() !== ''
                      ? savedValue : kmlPropertyValue(props, key);
                    if (key === 'status') {
                      const selectedStatus = statusOptions.some(([status]) =>
                        status === String(value || '').trim().toLowerCase()
                      ) ? String(value || '').trim().toLowerCase() : 'pending';
                      return `<label>${label}<select data-kml-index="${index}" data-kml-key="${key}">
                        ${statusOptions.map(([v, text]) => `<option value="${v}" ${selectedStatus === v ? 'selected' : ''}>${text}</option>`).join('')}
                      </select></label>`;
                    }
                    return `<label>${label}<input type="text" data-kml-index="${index}" data-kml-key="${key}" value="${esc(value)}"></label>`;
                  }).join('')}
                </div>
              </details>`;
            }).join('') : '<p class="note">No polygon plots found to edit.</p>'}
          </div>` : ''}
        ${outCheck.outside ? `<p class="imp-warn">⚠ ${esc(outCheck.message)}</p>` : ''}
        ${!sum.wgs84Likely ? `<p class="imp-warn">⚠ Coordinates may not be WGS84 — check before confirming.</p>` : ''}
        <div class="imp-actions">
          <button type="button" class="g" id="imp-prev-cancel">Cancel</button>
          <button type="button" class="b" id="imp-prev-ok">${isKml ? 'Save & add plots to map' : 'Add to map'}</button>
        </div>
      </div>`;

    document.getElementById('imp-prev-cancel').onclick = () => {
      if (isKml) {
        el.innerHTML = '<h4>KML plot status, details &amp; PDF</h4><p class="note">Choose a KML/KMZ file above. Its plot fields will appear here; save them before the plots are added to the map.</p>';
      } else {
        el.hidden = true;
      }
    };
    document.getElementById('imp-prev-ok').onclick = async () => {
      const addButton = document.getElementById('imp-prev-ok');
      addButton.disabled = true;
      try {
        const enriched = enrichImportedFeatures(fc, filename, userId);
        if (isKml) {
          const edits = new Map();
          el.querySelectorAll('[data-kml-index][data-kml-key]').forEach((input) => {
            const index = Number(input.dataset.kmlIndex);
            const values = edits.get(index) || {};
            values[input.dataset.kmlKey] = input.value;
            edits.set(index, values);
          });
          const sharedValues = {};
          el.querySelectorAll('[data-kml-shared-key]').forEach((input) => {
            sharedValues[input.dataset.kmlSharedKey] = input.value.trim();
          });
          const importStatus = el.querySelector('[data-kml-import-status]')?.value || '';
          if (plotFeatures.length && !importStatus) {
            throw new Error('Select one status to apply to all plots in this KML.');
          }
          edits.forEach((values, index) => {
            const feature = enriched.features[index];
            feature.properties = {
              ...feature.properties,
              ...values,
              status_color_override: true,
            };
          });
          const plotsMissingRequiredFields = [];
          plotFeatures.forEach(({ index, feature: sourceFeature, saved }) => {
            const feature = enriched.features[index];
            const missing = [];
            requiredKmlFields.forEach(([key, label]) => {
              const value = kmlPropertyValue(sourceFeature.properties || {}, key) ||
                kmlPropertyValue(saved, key) ||
                sharedValues[key] ||
                '';
              if (!String(value).trim()) missing.push(label);
              else feature.properties[key] = value;
            });
            if (missing.length) plotsMissingRequiredFields.push({ index, missing });
            enriched.features[index] = applyKmlImportStatus(feature, importStatus);
          });
          if (plotsMissingRequiredFields.length) {
            const missingCount = plotsMissingRequiredFields.length;
            const missingFields = [...new Set(plotsMissingRequiredFields.flatMap(({ missing }) => missing))];
            throw new Error(`Some plots are missing required identifiers: ${missingFields.join(', ')} (${missingCount} plot(s)). KML values are used automatically; enter a shared value above only to fill missing data.`);
          }
          const pdf = document.getElementById('imp-kml-pdf')?.files?.[0];
          if (pdf) {
            if (pdf.type !== 'application/pdf' && !/\.pdf$/i.test(pdf.name)) {
              throw new Error('Choose a PDF document.');
            }
            const pdfUrl = await uploadPlanPdf(pdf);
            enriched.features.forEach((feature) => {
              if (!isKmlLayoutBoundary(feature.properties || {})) feature.properties.plan_file_url = pdfUrl;
            });
          }
        }
        if (isKml) await addKmlLayer(filename.replace(/\.[^.]+$/, ''), enriched, filename);
        else await addLayer(filename.replace(/\.[^.]+$/, ''), enriched, filename);
        if (isKml) {
          el.innerHTML = `<h4>KML plots saved</h4><p class="note">${plotFeatures.length} plot(s) and their details are now on the map.</p>`;
          const pdfInput = document.getElementById('imp-kml-pdf');
          if (pdfInput) {
            pdfInput.value = '';
            pdfInput.required = false;
          }
        } else {
          el.hidden = true;
        }
      } catch (error) {
        addButton.disabled = false;
        const message = error.message || String(error);
        const inlineError = isKml && el.querySelector('.imp-kml-error');
        if (inlineError) {
          inlineError.textContent = message;
          inlineError.hidden = false;
        } else {
          showError(message);
        }
      }
    };
  }

  function featurePassesFilter(props) {
    if (filters.status && props.status !== filters.status) return false;
    if (filters.gat_no && !String(props.gat_no || '').includes(filters.gat_no)) return false;
    return true;
  }

  function styleFn(feature, rec) {
    if (rec?.gdb) {
      const style = rec.style;
      const base = { color: style.color, weight: style.weight, opacity: 0.95 };
      if (feature.geometry?.type === 'LineString' || feature.geometry?.type === 'MultiLineString') {
        return base;
      }
      return {
        ...base,
        fill: style.fill,
        fillColor: style.color,
        fillOpacity: style.fill ? 0.2 : 0,
      };
    }
    const kmlStyle = feature.properties?.kml_style;
    if (kmlStyle && !feature.properties?.status_color_override) {
      const base = {
        color: kmlStyle.color,
        fillColor: kmlStyle.fillColor,
        fillOpacity: kmlStyle.fillOpacity,
        opacity: kmlStyle.opacity,
        weight: kmlStyle.weight,
      };
      if (feature.geometry?.type === 'LineString' || feature.geometry?.type === 'MultiLineString') {
        return { color: base.color, weight: base.weight, opacity: base.opacity };
      }
      return base;
    }
    const st = feature.properties?.status || 'pending';
    const base = styleForStatus(st);
    if (feature.geometry?.type === 'LineString' || feature.geometry?.type === 'MultiLineString') {
      return { color: base.color, weight: base.weight, opacity: 0.9, dashArray: base.dashArray };
    }
    return base;
  }

  function popupHtml(props, rec, feature) {
    if (rec?.gdb) {
      const entries = Object.entries(props || {}).slice(0, 4)
        .map(([key, value]) => `<div>${esc(key)}: ${esc(typeof value === 'object' ? JSON.stringify(value) : value)}</div>`)
        .join('');
      return `<div class="imp-popup"><b>${esc(rec.name)}</b><div>Feature ID: ${esc(feature.id)}</div>${entries}<button type="button" class="g imp-view-det" data-imp-det="1">View all attributes</button></div>`;
    }
    const st = props.status || 'pending';
    const col = styleForStatus(st).color;
    return `<div class="imp-popup">
      <span class="imp-badge" style="background:${col}">${esc(st)}</span>
      <div>Gut / Gat no.: ${esc(props.gat_no || '—')} · Survey no.: ${esc(props.survey_no || '—')}</div>
      <div>Proposal: ${esc(props.proposal_code || '—')} · Permit: ${esc(props.permit_no || '—')}</div>
      <div>Owner: ${esc(props.owner_name || '—')}</div>
      <div>Plot / built-up: ${esc(props.plot_area || '—')} / ${esc(props.built_up_area || '—')}</div>
      <button type="button" class="g imp-view-det" data-imp-det="1">View details</button>
    </div>`;
  }

  function wireFeatureClick(layer, layerId, feature) {
    if (isKmlLayoutBoundary(feature.properties || {})) return;
    layer.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      const f = feature;
      layer.unbindPopup();
      layer.bindPopup(popupHtml(f.properties || {}, layers.get(layerId), f)).openPopup(e.latlng);
      setTimeout(() => {
        const det = layer.getPopup()?.getElement()?.querySelector('[data-imp-det]');
        if (det) det.onclick = () => {
          const record = layers.get(layerId);
          const isKmlFeature = /\.(?:kml|kmz)$/i.test(String(f.properties?.source_file || ''));
          if (record?.gdb || !isKmlFeature) showAttrPanel(layerId, f, true);
          else showFeatureDetails(f);
        };
      }, 0);
    });
  }

  async function showFeatureDetails(feature) {
    const p = feature.properties || {};
    const fields = [
      ['Status', p.status || 'pending'],
      ['Gut / Gat number', p.gat_no],
      ['Survey number', p.survey_no],
      ['Proposal code', p.proposal_code],
      ['Permit number', p.permit_no],
      ['Permit date', p.permit_date],
      ['Owner', p.owner_name],
      ['Property ID', p.property_id],
      ['Plot area', p.plot_area],
      ['Built-up area', p.built_up_area],
      ['Floors', p.floors],
      ['Remarks', p.remarks],
    ];
    const pdfUrl = p.plan_file_url;
    const title = p.name || p.Name || `Plot ${feature.id || ''}`.trim();
    const modal = document.getElementById('imp-feature-details');
    modal.innerHTML = `
      <div class="imp-modal-box imp-detail-box">
        <h3>${esc(title)}</h3>
        <div class="imp-detail-grid">
          ${fields.map(([label, value]) => `<div class="imp-detail-item${label === 'Status' ? ' imp-detail-status' : ''}"><b>${esc(label)}</b>${esc(value || '—')}</div>`).join('')}
        </div>
        <section class="imp-detail-pdf">
          <h4>Attached PDF</h4>
          ${pdfUrl
            ? '<iframe data-imp-pdf-frame title="Attached plot document"></iframe><a data-imp-pdf-link target="_blank" rel="noopener">Open PDF in a new tab</a>'
            : '<p class="note">No PDF was attached to this plot during import.</p>'}
        </section>
        <div class="imp-actions"><button type="button" class="b" data-imp-details-close>Close</button></div>
      </div>`;
    modal.hidden = false;
    if (pdfUrl) {
      const frame = modal.querySelector('[data-imp-pdf-frame]');
      const link = modal.querySelector('[data-imp-pdf-link]');
      try {
        const resolvedUrl = await resolvePlanPdfUrl(pdfUrl);
        if (frame?.isConnected) frame.src = resolvedUrl;
        if (link?.isConnected) link.href = resolvedUrl;
      } catch (error) {
        const detail = modal.querySelector('.imp-detail-pdf');
        if (detail) {
          const message = document.createElement('p');
          message.className = 'note';
          message.textContent = error.message || String(error);
          detail.appendChild(message);
        }
      }
    }
    const close = () => {
      modal.hidden = true;
      modal.innerHTML = '';
    };
    modal.onclick = (event) => {
      if (event.target === modal ||
        (event.target instanceof Element && event.target.closest('[data-imp-details-close]'))) close();
    };
  }

  function showAttrPanel(layerId, feature, editAll) {
    const host = document.getElementById('imp-attr');
    if (!host) return;
    const p = { ...(feature.properties || {}) };
    const record = layers.get(layerId);
    if (record?.gdb) {
      const rows = Object.entries(p).map(([key, value]) => {
        const text = value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
        return `<div class="imp-gdb-attr"><dt>${esc(key)}</dt><dd>${esc(text)}</dd></div>`;
      }).join('');
      host.innerHTML = `<b>Feature ${esc(feature.id)}</b>
        <p>Layer: ${esc(record.fc.sourceLayer || record.name)}<br>
        Geometry: ${esc(feature.geometry?.type || 'None')}<br>
        Source CRS: ${esc(record.fc.sourceCRS || 'Unknown')}</p>
        <dl class="imp-gdb-attrs">${rows || '<p>No attributes.</p>'}</dl>`;
      return;
    }
    const role = getRole();
    const fields = ATTRIBUTE_FIELDS.filter((k) => k !== 'updated_at' && k !== 'updated_by');
    const isKml = /\.(?:kml|kmz)$/i.test(String(p.source_file || ''));
    let html = `<b>Feature ${esc(feature.id)}</b>`;
    for (const k of fields) {
      const ro = k === 'status' && role !== 'officer' && !isKml ? 'disabled' : '';
      const val = p[k] ?? '';
      if (k === 'status') {
        html += `<div class="fld"><label>${k} <select data-imp-k="${k}" ${ro}>
          <option value="pending" ${val === 'pending' ? 'selected' : ''}>pending</option>
          <option value="sanctioned" ${val === 'sanctioned' ? 'selected' : ''}>sanctioned</option>
          <option value="gunthewari" ${val === 'gunthewari' ? 'selected' : ''}>gunthewari</option>
          <option value="unauthorised" ${val === 'unauthorised' ? 'selected' : ''}>unauthorised</option>
        </select></label></div>`;
      } else {
        html += `<div class="fld"><label>${k} <input type="text" data-imp-k="${k}" value="${esc(val)}"></label></div>`;
      }
    }
    html += `<button type="button" class="b" id="imp-save-feat">Save feature</button>`;
    if (editAll) html += `<button type="button" class="g" id="imp-bulk-status">Bulk status (whole layer)</button>`;
    host.innerHTML = html;
    const planUrl = p.plan_file_url || PLAN_PDF_URL;
    host.insertAdjacentHTML('beforeend', `
      <section class="imp-plan-pdf">
        <h4>Plan document</h4>
        <iframe data-imp-plan-pdf title="Plan PDF"></iframe>
        <a data-imp-plan-pdf-link target="_blank" rel="noopener">Open PDF in a new tab</a>
      </section>`);
    const planFrame = host.querySelector('[data-imp-plan-pdf]');
    const planLink = host.querySelector('[data-imp-plan-pdf-link]');
    resolvePlanPdfUrl(planUrl).then((resolvedUrl) => {
      if (planFrame?.isConnected) planFrame.src = resolvedUrl;
      if (planLink?.isConnected) planLink.href = resolvedUrl;
    }).catch((error) => {
      const section = host.querySelector('.imp-plan-pdf');
      if (!section) return;
      const message = document.createElement('p');
      message.className = 'note';
      message.textContent = error.message || String(error);
      section.appendChild(message);
    });

    document.getElementById('imp-save-feat').onclick = () => saveFeatureProps(layerId, feature.id);
    const bulk = document.getElementById('imp-bulk-status');
    if (bulk) bulk.onclick = () => bulkStatus(layerId);
  }

  async function saveFeatureProps(layerId, featureId) {
    const rec = layers.get(layerId);
    if (!rec) return;
    const role = getRole();
    const inputs = document.querySelectorAll('#imp-attr [data-imp-k]');
    const feat = rec.fc.features.find((f) => String(f.id) === String(featureId));
    if (!feat) return;
    const prev = { ...feat.properties };
    inputs.forEach((inp) => {
      const k = inp.dataset.impK;
      let v = inp.value;
      const isKml = /\.(?:kml|kmz)$/i.test(String(prev.source_file || ''));
      if (k === 'status' && !isKml) {
        if (v === 'sanctioned' && role !== 'officer') {
          alert('Only officers can set status to sanctioned.');
          inp.value = prev.status || 'pending';
          return;
        }
      }
      feat.properties[k] = v;
      if (k === 'status' && isKml) feat.properties.status_color_override = true;
    });
    feat.properties.updated_by = userId;
    feat.properties.updated_at = new Date().toISOString();
    await persistLayer(rec);
    redrawLayer(rec);
  }

  async function bulkStatus(layerId) {
    const rec = layers.get(layerId);
    if (!rec) return;
    const role = getRole();
    const st = document.querySelector('#imp-attr [data-imp-k="status"]')?.value || 'pending';
    const isKml = rec.fc.features.some((feature) =>
      /\.(?:kml|kmz)$/i.test(String(feature.properties?.source_file || ''))
    );
    if (st === 'sanctioned' && role !== 'officer' && !isKml) {
      alert('Only officers can set sanctioned.');
      return;
    }
    rec.fc.features.forEach((f) => {
      f.properties.status = st;
      if (isKml) f.properties.status_color_override = true;
      f.properties.updated_by = userId;
      f.properties.updated_at = new Date().toISOString();
    });
    await persistLayer(rec);
    redrawLayer(rec);
  }

  async function persistLayer(rec) {
    const payload = {
      id: rec.id,
      name: rec.name,
      geojson: rec.fc,
      userId,
    };
    if (rec.gdb) await saveLayerRemote(payload);
    else await saveLayer(payload);
  }

  function redrawLayer(rec) {
    rec.group.clearLayers();
    const token = (rec.renderToken || 0) + 1;
    rec.renderToken = token;
    const filtered = {
      type: 'FeatureCollection',
      features: rec.gdb
        ? rec.fc.features
        : rec.fc.features.filter((f) => featurePassesFilter(f.properties)),
    };
    if (rec.gdb) {
      rec.layer = rec.group;
      let offset = 0;
      const renderBatch = () => {
        if (rec.renderToken !== token) return;
        const features = filtered.features.slice(offset, offset + 300);
        offset += features.length;
        if (features.length) {
          L.geoJSON({ type: 'FeatureCollection', features }, {
            pane: 'importPane',
            smoothFactor: 0,
            style: (feature) => styleFn(feature, rec),
            pointToLayer: (_feature, latlng) => L.circleMarker(latlng, {
              radius: 5,
              color: rec.style.color,
              weight: rec.style.weight,
              fillColor: rec.style.color,
              fillOpacity: rec.style.fill ? 0.85 : 0.15,
            }),
            onEachFeature: (feature, layer) => {
              layer.feature = feature;
              wireFeatureClick(layer, rec.id, feature);
            },
          }).addTo(rec.group);
        }
        if (offset < filtered.features.length) requestAnimationFrame(renderBatch);
      };
      requestAnimationFrame(renderBatch);
      return;
    }
    const gj = L.geoJSON(filtered, {
      pane: 'importPane',
      style: styleFn,
      onEachFeature: (f, l) => {
        l.feature = f;
        wireFeatureClick(l, rec.id, f);
      },
    });
    gj.addTo(rec.group);
    rec.layer = gj;
  }

  function redrawAll() {
    layers.forEach((rec) => redrawLayer(rec));
  }

  async function addLayer(name, fc, sourceFile, options = {}) {
    const id = 'layer-' + Date.now().toString(36);
    const group = L.featureGroup().addTo(map);
    const gdb = !!options.gdb || fc.metadata?.source === 'file-geodatabase';
    const style = fc.metadata?.displayStyle || {
      color: ['#1769aa', '#d35400', '#7d3c98', '#178f78', '#b03a2e', '#6658a6'][layers.size % 6],
      weight: 2,
      fill: true,
    };
    if (gdb) fc.metadata = { ...(fc.metadata || {}), displayStyle: style };
    const rec = { id, name, group, layer: null, fc, visible: true, gdb, style };
    layers.set(id, rec);
    redrawLayer(rec);
    try {
      await persistLayer(rec);
    } catch (error) {
      map.removeLayer(group);
      layers.delete(id);
      throw error;
    }
    if (options.fitBounds !== false) {
      const b = group.getBounds();
      const fcBounds = boundsForFeatureCollection(fc);
      if (b.isValid()) map.fitBounds(b.pad(0.12));
      else if (fcBounds?.isValid()) map.fitBounds(fcBounds.pad(0.12));
    }
    renderLayerList();
    refreshLegend();
    onLegendChange?.();
    return rec;
  }

  function isImportedKmlRecord(rec) {
    return !rec.gdb && rec.fc.features?.some((feature) =>
      /\.(?:kml|kmz)$/i.test(String(feature.properties?.source_file || ''))
    );
  }

  function searchImportedPlots(query) {
    const matches = [];
    layers.forEach((rec) => {
      if (!isImportedKmlRecord(rec)) return;
      (rec.fc.features || []).forEach((feature) => {
        if (!hasKmlPolygonGeometry(feature.geometry) ||
          isKmlLayoutBoundary(feature.properties || {}) ||
          !kmlFeatureMatchesSearch(feature, query, rec.name)) return;
        matches.push({ rec, feature });
      });
    });
    if (!matches.length) return false;

    if (filters.status || filters.gat_no) {
      filters.status = '';
      filters.gat_no = '';
      document.getElementById('imp-f-status').value = '';
      document.getElementById('imp-f-gat').value = '';
      redrawAll();
    }

    const records = new Set(matches.map(({ rec }) => rec));
    records.forEach((rec) => {
      if (!rec.visible) {
        rec.visible = true;
        rec.group.addTo(map);
      }
    });
    renderLayerList();

    const bounds = L.latLngBounds([]);
    matches.forEach(({ feature }) => {
      const featureBounds = L.geoJSON(feature).getBounds();
      if (featureBounds.isValid()) bounds.extend(featureBounds);
    });
    if (!bounds.isValid()) return false;
    map.fitBounds(bounds.pad(0.12), { maxZoom: 17 });
    if (matches.length === 1) showFeatureDetails(matches[0].feature);
    const status = document.getElementById('sb');
    if (status) {
      status.textContent = matches.length === 1
        ? 'Plot found and zoomed to. Its details are open.'
        : `${matches.length} imported plots matched and are in view. Click a plot to view its details.`;
    }
    return true;
  }

  async function addKmlLayer(name, fc, sourceFile) {
    const incoming = fc.features || [];
    const identities = new Set(incoming.map((feature) => kmlGeometryIdentity(feature.geometry)).filter(Boolean));
    const existing = [...layers.values()].filter(isImportedKmlRecord);
    const sameName = existing.find((rec) => rec.name === name);
    const overlap = existing.map((rec) => ({
      rec,
      count: rec.fc.features.filter((feature) => identities.has(kmlGeometryIdentity(feature.geometry))).length,
    })).sort((a, b) => b.count - a.count)[0];
    const target = sameName || (overlap?.count ? overlap.rec : null);
    filters.status = '';
    filters.gat_no = '';
    document.getElementById('imp-f-status').value = '';
    document.getElementById('imp-f-gat').value = '';
    if (!target) {
      redrawAll();
      return addLayer(name, fc, sourceFile);
    }

    const originals = new Map(existing.map((rec) => [rec, rec.fc]));
    const changed = new Set();
    const empty = [];
    const previousByGeometry = new Map();
    existing.forEach((rec) => rec.fc.features.forEach((feature) => {
      const identity = kmlGeometryIdentity(feature.geometry);
      if (identity) previousByGeometry.set(identity, feature.properties || {});
    }));
    incoming.forEach((feature) => {
      const previous = previousByGeometry.get(kmlGeometryIdentity(feature.geometry));
      if (previous) {
        feature.properties = mergeKmlFeatureProperties(previous, feature.properties || {}, PLAN_PDF_URL);
      }
    });
    existing.forEach((rec) => {
      const remaining = rec.fc.features.filter((feature) =>
        !identities.has(kmlGeometryIdentity(feature.geometry))
      );
      if (rec === target) {
        rec.fc = { ...rec.fc, ...fc, features: [...remaining, ...incoming] };
        rec.name = name;
        changed.add(rec);
      } else if (remaining.length !== rec.fc.features.length) {
        rec.fc = { ...rec.fc, features: remaining };
        if (remaining.length) changed.add(rec);
        else empty.push(rec);
      }
    });

    target.visible = true;
    target.group.addTo(map);
    redrawAll();
    try {
      for (const rec of changed) await persistLayer(rec);
      for (const rec of empty) {
        rec.renderToken = (rec.renderToken || 0) + 1;
        map.removeLayer(rec.group);
        layers.delete(rec.id);
        await deleteLayer(rec.id);
      }
    } catch (error) {
      originals.forEach((original, rec) => {
        rec.fc = original;
        layers.set(rec.id, rec);
        rec.group.addTo(map);
      });
      redrawAll();
      renderLayerList();
      throw error;
    }

    const bounds = target.group.getBounds();
    if (bounds.isValid()) map.fitBounds(bounds.pad(0.12));
    renderLayerList();
    refreshLegend();
    onLegendChange?.();
    return target;
  }

  function renderLayerList() {
    const host = document.getElementById('imp-layer-list');
    if (!host) return;
    if (!layers.size) {
      host.innerHTML = '<p class="note">No imported layers yet.</p>';
      return;
    }
    host.innerHTML = [...layers.values()]
      .map(
        (rec) => `
      <div class="imp-layer-row${rec.gdb ? ' imp-layer-row-gdb' : ''}">
        <label><input type="checkbox" data-imp-vis="${rec.id}" ${rec.visible ? 'checked' : ''}> ${esc(rec.name)}</label>
        <button type="button" class="g" data-imp-exp="${rec.id}">Export</button>
        <button type="button" class="g" data-imp-del="${rec.id}">Delete</button>
        ${rec.gdb ? `<div class="imp-gdb-style">
          <label>Colour <input type="color" data-imp-color="${rec.id}" value="${esc(rec.style.color)}"></label>
          <label>Outline <input type="range" min="1" max="6" step="0.5" data-imp-weight="${rec.id}" value="${rec.style.weight}"></label>
          <label>Fill <input type="checkbox" data-imp-fill="${rec.id}" ${rec.style.fill ? 'checked' : ''}></label>
        </div>` : ''}
      </div>`
      )
      .join('');
    host.querySelectorAll('[data-imp-vis]').forEach((cb) => {
      cb.onchange = () => {
        const rec = layers.get(cb.dataset.impVis);
        if (!rec) return;
        rec.visible = cb.checked;
        if (rec.visible) rec.group.addTo(map);
        else map.removeLayer(rec.group);
      };
    });
    host.querySelectorAll('[data-imp-exp]').forEach((btn) => {
      btn.onclick = () => {
        const rec = layers.get(btn.dataset.impExp);
        if (rec) exportGeoJSONDownload(rec.fc, `${rec.name}.geojson`);
      };
    });
    host.querySelectorAll('[data-imp-del]').forEach((btn) => {
      btn.onclick = async () => {
        const rec = layers.get(btn.dataset.impDel);
        if (!rec || !confirm('Delete this imported layer?')) return;
        rec.renderToken = (rec.renderToken || 0) + 1;
        map.removeLayer(rec.group);
        layers.delete(rec.id);
        await deleteLayer(rec.id);
        renderLayerList();
        refreshLegend();
      };
    });
    host.querySelectorAll('[data-imp-color],[data-imp-weight],[data-imp-fill]').forEach((input) => {
      input.oninput = () => updateGdbStyle(input);
      input.onchange = () => updateGdbStyle(input, true);
    });
  }

  function updateGdbStyle(input, persist = false) {
    const id = input.dataset.impColor || input.dataset.impWeight || input.dataset.impFill;
    const rec = layers.get(id);
    if (!rec?.gdb) return;
    if (input.dataset.impColor) rec.style.color = input.value;
    if (input.dataset.impWeight) rec.style.weight = Number(input.value);
    if (input.dataset.impFill) rec.style.fill = input.checked;
    rec.fc.metadata = { ...(rec.fc.metadata || {}), displayStyle: { ...rec.style } };
    redrawLayer(rec);
    refreshLegend();
    if (persist) {
      persistLayer(rec).catch((error) => showError(error.message || String(error)));
    }
  }

  function refreshLegend() {
    const el = document.getElementById('imp-legend');
    if (!el) return;
    el.innerHTML = `
      <p class="imp-legend-h">Import status</p>
      <div><s style="background:#27ae60"></s> Sanctioned</div>
      <div><s style="background:#f1c40f"></s> Gunthewari</div>
      <div><s style="background:#e74c3c"></s> Unauthorised</div>
      <div><s style="background:#95a5a6"></s> Pending</div>`;
    const lg = document.getElementById('lg');
    if (lg) {
      let block = lg.querySelector('.imp-lg-extra');
      if (layers.size) {
        if (!block) {
          block = document.createElement('div');
          block.className = 'imp-lg-extra';
          lg.appendChild(block);
        }
        block.innerHTML =
          '<p class="note" style="margin:6px 0 2px;font-weight:700">Imported</p>' +
          [...layers.values()].map((r) => `<div>${r.gdb ? `<s style="background:${esc(r.style.color)}"></s> ` : ''}${esc(r.name)}</div>`).join('');
      } else if (block) {
        block.remove();
      }
    }
  }

  async function loadPersistedLayers() {
    const ids = await listLayers();
    for (const meta of ids) {
      const full = await getLayer(meta.id);
      if (!full?.geojson) continue;
      const group = L.featureGroup().addTo(map);
      const rec = {
        id: meta.id,
        name: meta.name || meta.id,
        group,
        layer: null,
        fc: full.geojson,
        visible: true,
        gdb: full.geojson.metadata?.source === 'file-geodatabase',
        style: full.geojson.metadata?.displayStyle || {
          color: '#1769aa',
          weight: 2,
          fill: true,
        },
      };
      layers.set(meta.id, rec);
      redrawLayer(rec);
    }
    renderLayerList();
    refreshLegend();
  }
}