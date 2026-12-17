# Import layer (CSMRDA Village GIS)

Browser modules for uploading KML, KMZ, GeoJSON, shapefile (.zip), DXF, and ESRI File Geodatabases onto the existing Leaflet map (WGS84 / EPSG:4326), plus georeferenced image overlays and manual building-footprint tracing.

## Import an ESRI File Geodatabase

The Import panel accepts either a ZIP containing one complete `.gdb` folder or a `.gdb` folder selected with the folder picker. It packages the selected folder without flattening its internal directory structure. A ZIP may also contain a parent directory above the `.gdb` folder. Individual `.gdbtable` files are never imported as separate datasets.

File Geodatabase reading and CRS transformation use Pyogrio/GeoPandas with GDAL/OGR's **OpenFileGDB** driver in the local API worker. The API lists the available layers, then the user chooses one or more layers to import. The worker transforms their actual geometries to WGS 84 (EPSG:4326), retains their feature IDs and original attribute fields, and includes the source CRS and layer name in the GeoJSON metadata. Layers without a defined CRS, empty layers, and unsupported geometry types are reported rather than silently assigned or skipped. The imported layers are rendered on the existing Leaflet map and fitted to their actual feature extent.

The browser can parse GeoJSON, KML, KMZ, and Shapefile ZIPs without the local API, but accounts must be verified by the API before importing. If the API becomes unavailable after sign-in, these imports can use browser-local storage. File Geodatabase imports always require the local API:

### Authentication and account provisioning

The import API manages accounts; there is no public signup and the old browser-only role selector is not an authentication mechanism. After installing dependencies below, start the API and create the first administrator from a second interactive terminal. The password is hidden while entered and is never placed in the command line:

```powershell
cd import-layer\server
npm start
```

In a second terminal:

```powershell
cd import-layer\server
npm run user:add -- admin admin
```

The command asks for a username and a password of at least 12 characters. Sign in to the portal as that admin to provision viewer, officer, or admin accounts from the Import panel. Officers and admins can import, attach PDFs, edit, and delete; viewers can browse saved layers. The server enforces these permissions on layer, PDF, and File Geodatabase writes. Account hashes are stored in the ignored `server/data/users.json` file. Back up that file securely; do not commit it.

Open **Login** at the top-right of the portal header. Signing in as an officer or admin opens the import panel; later, use **Account → Import layout** to reopen it. The standalone **+ Import** map button has been removed. Viewers can browse saved layers but cannot import.

The API binds to `127.0.0.1`, so with the default address the portal and API must run on the same computer. Starting it also enables shared server-side storage for PDFs and layers. When the API is unavailable, an already signed-in officer/admin can still use the existing browser-local fallback; those layers and PDFs are not shared across browsers or computers.

### Repeat KML uploads

All plots in a KML import must use the same proposal code. The normalized proposal code identifies the layout. Re-uploading that proposal code replaces the prior layout features instead of matching by filename or geometry overlap; status, PDF, and other saved properties are carried over only for geometries that exactly match. New or changed geometries come from the latest KML and do not inherit another feature's details. Legacy KML records without a stored layout key are matched only when their plot proposal codes identify the same layout.

### KML Placemark details

KML imports retain each Placemark's name, description, ExtendedData, and nested folder path in the saved GeoJSON. The map popup and View details dialog show the clicked feature's name, folder, and sanitized KML description, omitting the “Residential layout linework” section and repeated sections with the same heading. Imported KML searches match plot identifiers on any geometry and bring the matching layer into view. If features overlap, polygon clicks prefer the smallest containing feature; imported KML lines use an expanded click tolerance without changing their visible style. Existing status controls and the View details/PDF flow are unchanged.

The portal's **Layers** tab includes an **Imported layouts → Sanctioned layouts** toggle when KML layouts are present. Selecting it shows the full KML layer (including its boundary, roads, amenities, and plots) for each layout containing a sanctioned plot; other imported KML layouts are temporarily hidden. Unselect it to restore the prior visibility.

1. Install the Node and Python dependencies:

   ```powershell
   cd import-layer\server
   npm install
   python -m pip install -r requirements.txt
   ```

2. Verify the Python packages in the same Python environment that will run the API:

   ```powershell
   python -c "import pyogrio; print(pyogrio.__gdal_version__, pyogrio.list_drivers().get('OpenFileGDB'))"
   ```

   The command must show a GDAL version and an OpenFileGDB driver, not `None`. The Windows Pyogrio package supplies the GDAL-backed driver; a separate `osgeo` Python binding or Conda install is not required.
3. In a terminal, start the import API:

   ```powershell
   npm start
   ```

   If `python` is not the environment where Pyogrio was installed, set `CSMRDA_PYTHON` to that interpreter's full path before `npm start`.
4. Open the CSMRDA portal and sign in with an officer/admin account. The import panel opens after sign-in; use **Account → Import layout** to reopen it later. Choose a `.gdb` folder or a ZIP containing one. Select the layers and click **Import selected**. The map will fit the combined extent of the imported layers.

The API binds to `127.0.0.1` and keeps an uploaded geodatabase temporarily for up to one hour while layers are selected. Imported layers are saved through the existing layer API. Large source archives are limited to 1 GB and their extracted contents to 2 GB.

### Real dataset checks

- **File Geodatabase:** Use a complete copy of a real `.gdb` directory, or ZIP the directory so the ZIP contains the directory and all its files (including `.gdbtable` and `.gdbtablx`). Confirm the detected layer names, counts, geometry types, and CRS. Import a polygon layer and verify its actual boundaries align with the existing village map; click a feature to inspect its ID and original fields. Also test a line or point layer if present.
- **Shapefile regression:** Upload the existing complete Shapefile ZIP with its `.shp`, `.shx`, `.dbf`, and `.prj` files. Verify it still opens the existing preview and renders through the same Leaflet map. A missing `.prj` should continue to show the existing EPSG prompt.
- If an imported layer reports an undefined CRS, assign and define its correct CRS in the source dataset before importing; the portal deliberately does not guess.

## Import a stitched image and trace buildings

1. Sign in with an officer/admin account and expand **Import stitched image & trace buildings** in the import panel. To reopen the panel later, use **Account → Import layout**.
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
cd import-layer\server
npm install
npm start
```

API default: `http://127.0.0.1:3927` (override with `window.CSMRDA_IMPORT_API`). Data is stored under `import-layer/server/data/*.json` (no native DB build required). For production, swap the store for PostgreSQL + PostGIS using the same REST shapes.

Without the API, existing browser-local layers remain readable from `localStorage`; new imports still require a verified officer/admin session.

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
| `apiClient.js` | Authentication, REST + browser-local fallback |
| `server/auth.js` | Password hashing and expiring bearer sessions |
| `server/manage-user.js` | Secure interactive initial account provisioning |
| `server/server.js` | Authenticated layer, PDF, account, and File Geodatabase API |
| `server/gdb_worker.py` | Safe ZIP extraction, GDAL layer discovery, CRS transform, and GeoJSON export |