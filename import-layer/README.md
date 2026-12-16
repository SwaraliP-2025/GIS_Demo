# Import layer (CSMRDA Village GIS)

Browser modules for uploading KML, KMZ, GeoJSON, shapefile (.zip), DXF, and ESRI File Geodatabases onto the existing Leaflet map (WGS84 / EPSG:4326), plus georeferenced image overlays and manual building-footprint tracing.

## Import an ESRI File Geodatabase

The Import panel accepts either a ZIP containing one complete `.gdb` folder or a `.gdb` folder selected with the folder picker. It packages the selected folder without flattening its internal directory structure. A ZIP may also contain a parent directory above the `.gdb` folder. Individual `.gdbtable` files are never imported as separate datasets.

File Geodatabase reading and CRS transformation use Pyogrio/GeoPandas with GDAL/OGR's **OpenFileGDB** driver in the local API worker. The API lists the available layers, then the user chooses one or more layers to import. The worker transforms their actual geometries to WGS 84 (EPSG:4326), retains their feature IDs and original attribute fields, and includes the source CRS and layer name in the GeoJSON metadata. Layers without a defined CRS, empty layers, and unsupported geometry types are reported rather than silently assigned or skipped. The imported layers are rendered on the existing Leaflet map and fitted to their actual feature extent.

The browser-only map can continue to import GeoJSON, KML, KMZ, and Shapefile ZIPs without a local API. File Geodatabase imports use Pyogrio's GDAL/OGR runtime and require the local API:

### KML PDF attachments

KML/KMZ imports work without the API. When the API is unavailable, KML plot details are saved in browser storage and PDFs are stored in IndexedDB for the same browser profile. These local imports remain available after reload on that browser, but are not shared across browsers or computers. If the API is available, both layers and PDFs are saved by the API instead.

```powershell
cd import-layer\server
npm start
```

Starting the API enables shared server-side storage for PDFs and layers. File Geodatabase imports still require the API. The portal and API must run on the same computer when using the default `http://127.0.0.1:3927` address.

1. Install the Python packages in the same Python environment that will run the API:

   ```powershell
   python -m pip install -r import-layer\server\requirements.txt
   python -c "import pyogrio; print(pyogrio.__gdal_version__, pyogrio.list_drivers().get('OpenFileGDB'))"
   ```

   The command must show a GDAL version and an OpenFileGDB driver, not `None`. The Windows Pyogrio package supplies the GDAL-backed driver; a separate `osgeo` Python binding or Conda install is not required.
2. In that same terminal, start the import API:

   ```powershell
   cd import-layer/server
   npm install
   npm start
   ```

   If `python` is not the environment where Pyogrio was installed, set `CSMRDA_PYTHON` to that interpreter's full path before `npm start`.
3. Open the CSMRDA portal and use **+ Import**. Choose a `.gdb` folder or a ZIP containing one. Select the layers and click **Import selected**. The map will fit the combined extent of the imported layers.

The API binds to `127.0.0.1` and keeps an uploaded geodatabase temporarily for up to one hour while layers are selected. Imported layers are saved through the existing layer API. Large source archives are limited to 1 GB and their extracted contents to 2 GB.

### Real dataset checks

- **File Geodatabase:** Use a complete copy of a real `.gdb` directory, or ZIP the directory so the ZIP contains the directory and all its files (including `.gdbtable` and `.gdbtablx`). Confirm the detected layer names, counts, geometry types, and CRS. Import a polygon layer and verify its actual boundaries align with the existing village map; click a feature to inspect its ID and original fields. Also test a line or point layer if present.
- **Shapefile regression:** Upload the existing complete Shapefile ZIP with its `.shp`, `.shx`, `.dbf`, and `.prj` files. Verify it still opens the existing preview and renders through the same Leaflet map. A missing `.prj` should continue to show the existing EPSG prompt.
- If an imported layer reports an undefined CRS, assign and define its correct CRS in the source dataset before importing; the portal deliberately does not guess.

## Import a stitched image and trace buildings

1. Open **+ Import** and expand **Import stitched image & trace buildings**.
2. Select a north-up PNG, JPEG, or WebP. TIFF and other unsupported browser image formats must first be converted to PNG/JPEG.
3. Set the image's WGS 84 (EPSG:4326) bounds in decimal degrees, either by entering west/north/east/south or by picking its northwest and southeast corners on the map. The image is stretched to this rectangle, so the bounds must be accurate and the image must be north-up.
4. Choose **Show image**, adjust opacity, and verify that roads and landmarks line up before tracing.
5. Choose **Start tracing**, click at least three corners around a building footprint, then **Save polygon**. Repeat per building; Undo point and Cancel polygon affect the in-progress outline only.
6. Export the saved **Traced buildings** layer as GeoJSON from the layer list.

The raster overlay uses a temporary browser object URL and must be reselected after a page reload; the saved polygons persist through the existing layer storage. This workflow traces manually and does not infer buildings with AI. For accurate outlines, use orthorectified imagery and reliable bounds; a screenshot or image with unknown coordinates cannot be aligned automatically.

## Portal integration

The demo HTML loads:

- `import-layer/importLayerMain.js` (ES module)
- CDN: `shpjs`, `proj4`, `dxf-parser`
- CDN: JSZip (already loaded by the portal; used to package a selected `.gdb` folder)
- Local API worker: `import-layer/server/gdb_worker.py` (GDAL/OGR OpenFileGDB)

Start the optional API for JSON-file persistence:

```powershell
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
python -m unittest discover -s ..\tests -p test_gdb_worker.py -v
```

(Node tests cover georeference, validation, and PRJ parsing; Python tests cover File Geodatabase ZIP validation. KML/DXF browser tests use the portal.)

## Module map

| File | Role |
|------|------|
| `kmlToGeoJSON.js` | KML / KMZ |
| `shpToGeoJSON.js` | Shapefile zip + PRJ / EPSG |
| `dxfToGeoJSON.js` | DXF entities |
| `reproject.js` | proj4 → EPSG:4326 |
| `georeference.js` | DXF control-point similarity transform |
| `fileImport.js` | Format routing, including detection of File Geodatabase ZIPs |
| `gdbClient.js` | Upload a `.gdb` archive/folder and request selected layers from the local API |
| `validate.js` | Preview stats + Tisgaon boundary check |
| `importLayerUI.js` | Map UI, styling, filters, attributes, and imported-layer management |
| `apiClient.js` | REST + localStorage fallback |
| `server/server.js` | Existing layer API plus temporary File Geodatabase upload endpoints |
| `server/gdb_worker.py` | Safe ZIP extraction, GDAL layer discovery, CRS transform, and GeoJSON export |