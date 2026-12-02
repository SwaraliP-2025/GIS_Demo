# CSMRDA Village GIS — services to add later (not used in current demo)

The demo portal is **offline-first for village intelligence**: boundaries from local GeoJSON, **Tisgaon** layers from `tisgaon_demo_layers.geojson`, GP text from **eGramSwaraj** (copied into the page).  
Basemap tiles may load from the public internet (Esri / OpenStreetMap) but **no API keys** are required for the demo as shipped.

Use this document when moving from **demo** to **production / survey-grade** accuracy.

---

## 1. What the demo uses today (no signup)

| Item | Purpose |
|------|---------|
| `CSMRDA_311_Villages2.geojson` | 311 village boundaries |
| `tisgaon_demo_layers.geojson` | Tisgaon water, roads, utilities, gunthewari, etc. (illustrative) |
| Esri World Imagery + labels | Satellite basemap (public tile endpoint) |
| OpenStreetMap tiles | Optional street basemap |
| Cesium (jsDelivr) | 3D village extrusion + imagery (Bhuvan attempted first inside 3D only) |
| Google Maps link | “Street view” opens in browser tab (not embedded API) |

**Replace demo layers** by editing or swapping `tisgaon_demo_layers.geojson` with MRSAC / survey exports—no code change required for geometry.

---

## 2. What to add later — one government stack (recommended)

| Service | Owner | Purpose | Typical access |
|---------|--------|---------|----------------|
| **Bhuvan imagery WMS/tiles** | NRSC / ISRO | Official satellite background (2D and 3D) | Government network; may need HTTPS allow-list |
| **Bhuvan LULC / hydro layers** | NRSC | Water bodies, land cover % (replace demo polygons) | WMS layer names from Bhuvan |
| **MRSAC MapServer / WMS** | MRSAC Maharashtra | Cadastre, village/revenue boundaries, sometimes thematic layers | URL + permission from MRSAC |
| **MahaBhumi API** | NIC / Revenue | Gut numbers, permissions, gunthewari status | API key / department agreement |
| **eGramSwaraj API** (if exposed) | Panchayat & Rural Dev. | Live GP profile fields | Usually not public; department integration |

Until these are available, keep **local GeoJSON/SHP** per village and per layer theme.

---

## 3. Optional commercial / high-volume items (only if policy allows)

| Service | When you need it |
|---------|------------------|
| **Cesium ion token** | Real terrain (DEM), high-quality global 3D terrain |
| **Google Maps Platform** | Embedded Street View / routing inside the app (paid, key required) |
| **Dedicated OSM / map tile hosting** | Heavy public traffic exceeding OSM fair-use |
| **CARTO / Mapbox** | Styled basemaps at scale (API key) — **not** used in demo after CARTO key issue |

---

## 4. Data accuracy checklist (before official reports)

1. Village boundary: match CSMRDA list + MRSAC/revenue validation.  
2. Area (ha): keep **GIS computed from official boundary** only.  
3. Water / green **%**: from Bhuvan LULC or ground survey—not from demo percentages.  
4. Roads: from PWD / PRoW / MRSAC road centreline with class (NH/SH/MDR/ODR/VR).  
5. Gunthewari, permissions, unauthorized, govt land: **MahaBhumi / revenue GIS**.  
6. Zone plan: **CSMRDA / planning authority** published DP layers.

---

## 5. File map (demo)

| File | Role |
|------|------|
| `CSMRDA Village GIS Portal (Demo).html` | Application |
| `CSMRDA_311_Villages2.geojson` | 311 villages |
| `tisgaon_demo_layers.geojson` | Tisgaon thematic demo (editable in QGIS) |

---

*Last updated for Tisgaon · Chhatrapati Sambhajinagar tehsil demo — replace demo geometries before statutory use.*