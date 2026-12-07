import { parseImportFile, parseShapefileWithEpsg } from './fileImport.js';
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
import { DEFAULT_EPSG_SUGGEST, styleForStatus, ATTRIBUTE_FIELDS } from './constants.js';
import {
  saveLayer,
  listLayers,
  getLayer,
  deleteLayer,
  exportGeoJSONDownload,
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

  /** @type {Map<string, { id: string, name: string, group: L.LayerGroup, layer: L.GeoJSON, fc: object, visible: boolean }>} */
  const layers = new Map();
  let filters = { status: '', gat_no: '' };
  let pendingShpBuffer = null;
  let georefState = null;

  buildDom();
  loadPersistedLayers();
  refreshLegend();

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/"/g, '&quot;');
  }

  function buildDom() {
    const host = document.getElementById('imp-layer-root');
    if (!host) return;

    host.innerHTML = `
      <button type="button" class="imp-fab" id="imp-fab" title="Import layer">+ Import</button>
      <div class="imp-panel" id="imp-panel" hidden>
        <header class="imp-panel-hd"><b>Import layers</b><button type="button" class="g imp-close" id="imp-close">✕</button></header>
        <div class="imp-drop" id="imp-drop">Drop file here or <label class="imp-browse">browse<input type="file" id="imp-file" accept=".geojson,.json,.kml,.kmz,.zip,.dxf,.shp" hidden></label></div>
        <p class="note imp-note">GeoJSON, KML, KMZ, shapefile (.zip), DXF. DWG → export as DXF.</p>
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

    document.getElementById('imp-f-status').onchange = (e) => {
      filters.status = e.target.value;
      redrawAll();
    };
    document.getElementById('imp-f-gat').oninput = (e) => {
      filters.gat_no = e.target.value.trim();
      redrawAll();
    };
  }

  async function handleFile(file) {
    showError('');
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
  if (res.fc) await showPreviewModal(file.name, res.fc);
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
    const el = document.getElementById('imp-preview');
    el.hidden = false;
    const types = Object.entries(sum.geometryTypes)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ');
    const attrs = sum.attributeColumns.slice(0, 12).join(', ') || '—';
    const bb = sum.bbox
      ? `${sum.bbox.minLon.toFixed(5)}, ${sum.bbox.minLat.toFixed(5)} → ${sum.bbox.maxLon.toFixed(5)}, ${sum.bbox.maxLat.toFixed(5)}`
      : '—';

    el.innerHTML = `
      <div class="imp-modal-box">
        <h3>Confirm import</h3>
        <p><b>${esc(filename)}</b></p>
        <ul class="imp-sum-list">
          <li>Features: ${sum.featureCount}</li>
          <li>Geometry: ${esc(types)}</li>
          <li>Bbox (lon/lat): ${bb}</li>
          <li>Attributes: ${esc(attrs)}${sum.attributeColumns.length > 12 ? '…' : ''}</li>
        </ul>
        ${outCheck.outside ? `<p class="imp-warn">⚠ ${esc(outCheck.message)}</p>` : ''}
        ${!sum.wgs84Likely ? `<p class="imp-warn">⚠ Coordinates may not be WGS84 — check before confirming.</p>` : ''}
        <div class="imp-actions">
          <button type="button" class="g" id="imp-prev-cancel">Cancel</button>
          <button type="button" class="b" id="imp-prev-ok">Add to map</button>
        </div>
      </div>`;

    document.getElementById('imp-prev-cancel').onclick = () => {
      el.hidden = true;
    };
    document.getElementById('imp-prev-ok').onclick = async () => {
      el.hidden = true;
      const enriched = enrichImportedFeatures(fc, filename, userId);
      await addLayer(filename.replace(/\.[^.]+$/, ''), enriched, filename);
    };
  }

  function featurePassesFilter(props) {
    if (filters.status && props.status !== filters.status) return false;
    if (filters.gat_no && !String(props.gat_no || '').includes(filters.gat_no)) return false;
    return true;
  }

  function styleFn(feature) {
    const st = feature.properties?.status || 'pending';
    const base = styleForStatus(st);
    if (feature.geometry?.type === 'LineString' || feature.geometry?.type === 'MultiLineString') {
      return { color: base.color, weight: base.weight, opacity: 0.9, dashArray: base.dashArray };
    }
    return base;
  }

  function popupHtml(props) {
    const st = props.status || 'pending';
    const col = styleForStatus(st).color;
    return `<div class="imp-popup">
      <span class="imp-badge" style="background:${col}">${esc(st)}</span>
      <div>Gat: ${esc(props.gat_no || '—')} · Permit: ${esc(props.permit_no || '—')}</div>
      <div>Owner: ${esc(props.owner_name || '—')}</div>
      <div>Plot / built-up: ${esc(props.plot_area || '—')} / ${esc(props.built_up_area || '—')}</div>
      <button type="button" class="g imp-view-det" data-imp-det="1">View details</button>
    </div>`;
  }

  function wireFeatureClick(layer, layerId, feature) {
    layer.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      const f = feature;
      showAttrPanel(layerId, f);
      layer.unbindPopup();
      layer.bindPopup(popupHtml(f.properties || {})).openPopup(e.latlng);
      setTimeout(() => {
        const det = layer.getPopup()?.getElement()?.querySelector('[data-imp-det]');
        if (det) det.onclick = () => showAttrPanel(layerId, f, true);
      }, 0);
    });
  }

  function showAttrPanel(layerId, feature, editAll) {
    const host = document.getElementById('imp-attr');
    if (!host) return;
    const p = { ...(feature.properties || {}) };
    const role = getRole();
    const fields = ATTRIBUTE_FIELDS.filter((k) => k !== 'updated_at' && k !== 'updated_by');
    let html = `<b>Feature ${esc(feature.id)}</b>`;
    for (const k of fields) {
      const ro = k === 'status' && role !== 'officer' ? 'disabled' : '';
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
      if (k === 'status') {
        if (v === 'sanctioned' && role !== 'officer') {
          alert('Only officers can set status to sanctioned.');
          inp.value = prev.status || 'pending';
          return;
        }
      }
      feat.properties[k] = v;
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
    if (st === 'sanctioned' && role !== 'officer') {
      alert('Only officers can set sanctioned.');
      return;
    }
    rec.fc.features.forEach((f) => {
      f.properties.status = st;
      f.properties.updated_by = userId;
      f.properties.updated_at = new Date().toISOString();
    });
    await persistLayer(rec);
    redrawLayer(rec);
  }

  async function persistLayer(rec) {
    await saveLayer({
      id: rec.id,
      name: rec.name,
      geojson: rec.fc,
      userId,
    });
  }

  function redrawLayer(rec) {
    rec.group.clearLayers();
    const filtered = {
      type: 'FeatureCollection',
      features: rec.fc.features.filter((f) => featurePassesFilter(f.properties)),
    };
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

  async function addLayer(name, fc, sourceFile) {
    const id = 'layer-' + Date.now().toString(36);
    const group = L.layerGroup().addTo(map);
    const rec = { id, name, group, layer: null, fc, visible: true };
    layers.set(id, rec);
    redrawLayer(rec);
    await persistLayer(rec);
    const b = group.getBounds();
    if (b.isValid()) map.fitBounds(b.pad(0.12));
    renderLayerList();
    refreshLegend();
    onLegendChange?.();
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
      <div class="imp-layer-row">
        <label><input type="checkbox" data-imp-vis="${rec.id}" ${rec.visible ? 'checked' : ''}> ${esc(rec.name)}</label>
        <button type="button" class="g" data-imp-exp="${rec.id}">Export</button>
        <button type="button" class="g" data-imp-del="${rec.id}">Delete</button>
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
        map.removeLayer(rec.group);
        layers.delete(rec.id);
        await deleteLayer(rec.id);
        renderLayerList();
        refreshLegend();
      };
    });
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
    if (lg && layers.size) {
      let block = lg.querySelector('.imp-lg-extra');
      if (!block) {
        block = document.createElement('div');
        block.className = 'imp-lg-extra';
        lg.appendChild(block);
      }
      block.innerHTML =
        '<p class="note" style="margin:6px 0 2px;font-weight:700">Imported</p>' +
        [...layers.values()].map((r) => `<div>${esc(r.name)}</div>`).join('');
    }
  }

  async function loadPersistedLayers() {
    const ids = await listLayers();
    for (const meta of ids) {
      const full = await getLayer(meta.id);
      if (!full?.geojson) continue;
      const group = L.layerGroup().addTo(map);
      const rec = {
        id: meta.id,
        name: meta.name || meta.id,
        group,
        layer: null,
        fc: full.geojson,
        visible: true,
      };
      layers.set(meta.id, rec);
      redrawLayer(rec);
    }
    renderLayerList();
    refreshLegend();
  }
}