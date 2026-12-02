# CSMRDA Village GIS Portal (demo)

Single-page **Leaflet** map for **311 villages** in the CSMRDA jurisdiction (Maharashtra). Primary file: **`CSMRDA Village GIS Portal (Demo).html`**.

**Run with HTTP** (e.g. VS Code Live Server) so `fetch()` can load GeoJSON/KML beside the HTML. Hard-refresh (`Ctrl+F5`) after data or script changes.

---

## Data files (same folder as HTML)

| File | Role |
|------|------|
| `CSMRDA_311_Villages2.geojson` | Village boundaries, census codes, attributes |
| `csmrda_supplement_villages.geojson` | Supplement villages (e.g. Tisgaon · Khuldabad) |
| `tisgaon_demo_layers.geojson` | Illustrative Tisgaon (CSN) layers: roads, water boxes, temples, demo POIs |
| `tisgaon_khuldabad_demo_layers.geojson` | Demo layers for Tisgaon · Khuldabad |
| **`tisgaon_traced_layers.geojson`** | **Traced / OSM pack** (~3k features): real road centre-lines, 8 water polygons, green, hospitals, poles |
| **`Tisgaon_AMRUT_GIS_Layer.kml`** | **Village boundary only** (AMRUT 2.0 template; thematic folders are empty placeholders) |
| `amrut_layer_registry.json` | Class/sub-class registry for popups (backend metadata) |
| `village_profile_ext.json` | Extended profile fields (officials, codes) |

---

## Tisgaon · Chhatrapati Sambhajinagar — layer architecture

This is the only village with full **Layers** tab toggles and traced overlay support.

### 1. AMRUT KML (boundary superimpose)

- **Loaded by:** `loadTisgaonAmrutKml()` → `toGeoJSON.kml` (Togeojson in page).
- **Drawn by:** `drawTisgaonAmrutOverlay()` — orange dashed line + light fill on `demoPane`, **non-interactive**, under thematic layers.
- **Content:** One placemark — *Tisgaon Village Boundary*. The KML document’s `01_`–`19_` folders are **schema placeholders** with **no geometry**; they are **not** rendered on the map.
- **Purpose:** AMRUT reference boundary aligned with CSMRDA village polygon; does **not** replace the 311-village boundary layer.

### 2. Traced pack (`tisgaon_traced_layers.geojson`)

- **Source pipeline:** `tisgaon_amrut_fast.py` / `tisgaon_normalise.py` (OSM bbox inside boundary, optional Google Earth KML import).
- **Loaded by:** `fetchTisgaonTracedPack()` after the demo pack loads (also on cache hits and before every map rebuild).
- **IDs:** Prefixed `tr-` via `prefixTracedIds()`.
- **Typical counts:** 706 roads, 8 water, 13 green, 8 hospitals, 49 poles (OSM-sourced; label *Publicly sourced – OSM* in data).

### 3. Demo pack (`tisgaon_demo_layers.geojson`)

- Curated demo roads, **3 rectangular** water placeholders, temples/masjid with Google embed fields, toilets, etc.
- Used for POIs that are not in the traced pack (e.g. masjid 360°, gram-ground pins).

### 4. Map layer set (Layers tab radio)

Persisted in `localStorage` as `csm_tg_src`:

| Mode | Value | Map behaviour |
|------|--------|----------------|
| **Hybrid** (default) | `demo` | Demo features for landmarks/toilets/layouts; for **water, road, green, hospital, pole** the portal **replaces** demo geometries with matching **traced** features when a sub-layer is checked (`mergeTracedLayersForMap`). |
| **Full traced pack** | `traced` | Entire active map set from `tisgaon_traced_layers.geojson` only (checkboxes filter features). |

### 5. Symbolized rendering (Google Maps–style)

| Layer type | Function | Notes |
|------------|----------|--------|
| Water | `addGmapWater()` / `addGmapWaterway()` | Ponds/tanks: shore outline + blue fill. Rivers (e.g. Kham): blue traced centre-line along `LineString` / `MultiLineString` |
| Roads | `addGmapRoad()` | Dark casing + class colour (NH/MDR/ODR/VR), kaccha dash |
| Green | `addGmapGreen()` | Soft green fill + edge |
| Hospitals / POIs | `addGmapPoi()` | Red/green/saffron dots; traced hospitals get `poi_type: hospital` |
| Other polygons/lines | `L.geoJSON` + `tgStyle()` | Fallback styling |

Water is drawn **under** roads (water features rendered first in `rebuildTgDemoMap`).

### 6. Layer toggles (`TG_SUB`)

Grouped in the **Layers** tab (Transport, Water, Health, etc.). All default **off** until you check them (opening Layers for CSN runs `presetTisgaonDemoLayers()` once per session: water + NH/ODR/VR + health).

**Counts** in the UI prefer **traced** feature counts when the traced pack is loaded.

### 7. Loading order (CSN)

1. `tisgaon_demo_layers.geojson`
2. `tisgaon_traced_layers.geojson`
3. `syncTgLayerSource()` (demo vs traced)
4. `Tisgaon_AMRUT_GIS_Layer.kml` (boundary)
5. `rebuildTgDemoMap()` — applies hybrid merge + symbolized draw

If traced GeoJSON fails to load, check the browser console for `[Tisgaon CSN] tisgaon_traced_layers.geojson not loaded`.

---

## Other portal features (short index)

| Feature | Implementation |
|---------|----------------|
| Village list / search | `CSMRDA_311_Villages2` + supplement; search by name · taluka |
| List click | Zoom + highlight only (`villageListFocus`); profile from map label/boundary |
| Profile dialog | Census tables, officials, boundary banner, map layer summary |
| Basemaps | Esri satellite / labels / OSM (no API key) |
| Jurisdiction layers | Regional, taluka, 311 villages, planning overlays (Layers tab for non-CSN catalog) |
| Import Earth files | GeoJSON / KML / KMZ on Data path (when enabled) |
| AMRUT registry metadata | `amrutDeriveProps()` in feature popups |

---

## Regenerating traced data

```text
python tisgaon_amrut_fast.py
# or: python tisgaon_normalise.py --input your_traced.kml
```

Output overwrites `tisgaon_traced_layers.geojson` (keep backup if needed). Do **not** edit `tisgaon_demo_layers.geojson` unless you intend to change illustrative demo content only.

---

## Related docs

- `CHANGELOG-traced-layers.md` — traced overlay history
- `CHANGELOG-AMRUT-integrate.md` — registry/profile integration
- `PRESENTATION.md` — demo talking points
- `API_AND_SERVICES_LATER.md` — future API notes

---

## Quick verify (Tisgaon CSN)

1. Live Server on this folder → open portal → `Ctrl+F5`.
2. Select **Tisgaon · Chhatrapati Sambhajinagar**.
3. **Layers** → confirm **Hybrid** → enable **Water bodies** → count **[8]**.
4. Satellite basemap: irregular blue ponds/tanks (not three demo rectangles); enable **VR/ODR/NH** for traced road network.
5. Orange dashed loop = **AMRUT KML boundary** (not water).