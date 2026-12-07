# Import layer (CSMRDA Village GIS)

Browser modules for uploading KML, KMZ, GeoJSON, shapefile (.zip), and DXF onto the Leaflet map (WGS84 / EPSG:4326).

## Portal integration

The demo HTML loads:

- `import-layer/importLayerMain.js` (ES module)
- CDN: `shpjs`, `proj4`, `dxf-parser`

Start the optional API for SQLite persistence:

```bash
cd import-layer/server
npm install
npm start
```

API default: `http://127.0.0.1:3927` (override with `window.CSMRDA_IMPORT_API`). Data is stored under `import-layer/server/data/*.json` (no native DB build required). For production, swap the store for PostgreSQL + PostGIS using the same REST shapes.

Without the API, layers are stored in `localStorage`.

## Samples

- `samples/sample.geojson` — plot inside Tisgaon (for manual upload test)
- `samples/sample.kml` — point
- `samples/sample-local.dxf` — local coordinates (triggers georeference UI)

## Tests

```bash
cd import-layer/server
npm install
npm test
```

(Node tests cover georeference, validation, and PRJ parsing; KML/DXF browser tests use the portal.)

## Module map

| File | Role |
|------|------|
| `kmlToGeoJSON.js` | KML / KMZ |
| `shpToGeoJSON.js` | Shapefile zip + PRJ / EPSG |
| `dxfToGeoJSON.js` | DXF entities |
| `reproject.js` | proj4 → EPSG:4326 |
| `georeference.js` | DXF control-point similarity transform |
| `fileImport.js` | Format routing |
| `validate.js` | Preview stats + Tisgaon boundary check |
| `importLayerUI.js` | Map UI, styling, filters, attributes |
| `apiClient.js` | REST + localStorage fallback |