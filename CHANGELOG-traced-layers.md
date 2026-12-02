# CHANGELOG — Tisgaon traced layers (2026-12-01)

## Added
- `tisgaon_normalise.py` — inspect Google Earth KML (folder / placemark / geometry table), map to portal `layer` values, emit `tisgaon_traced_layers.geojson` with `source: CSMRDA Tisgaon KML`, `is_traced: true`, `length_km` / `area_ha`, and `tr-` feature ids.
- `tisgaon_traced_layers.geojson` — populated OSM/traced pack (see `README.md`; regenerate with `tisgaon_amrut_fast.py`).
- `CSMRDA Village GIS Portal (Demo).html` — additive traced-layer pipeline for **Tisgaon · Chhatrapati Sambhajinagar** only:
  - Loads `tisgaon_traced_layers.geojson` after demo pack (404 / empty → silent fallback to demo-only behaviour).
  - Layers tab toggle: **Traced layers (real)** vs **Demo layers (illustrative)** (persisted `csm_tg_src` in localStorage).
  - Counts, map overlay, Data-tab summary, and popups reflect the **active** set only; **TRACED** / **DEMO** badges.
- Backup: `CSMRDA Village GIS Portal (Demo).html.bak-2026-12-01-traced`.

## Unchanged (per spec)
- `tisgaon_demo_layers.geojson`, `tisgaon_khuldabad_demo_layers.geojson`, `CSMRDA_311_Villages2.geojson` — not modified.
- `TG_SUB` keys, `TG_PANELS`, layer property vocabulary — unchanged.

## Populate traced data
1. Export your Tisgaon Google Earth vectors as `CSMRDA_Tisgaon_traced.kml` (or pass any path).
2. Run inspect first:
   ```text
   python tisgaon_normalise.py --input CSMRDA_Tisgaon_traced.kml --inspect-only
   ```
3. Write GeoJSON:
   ```text
   python tisgaon_normalise.py --input CSMRDA_Tisgaon_traced.kml
   ```
4. Reload portal for Tisgaon (CSN); default switches to **Traced** when features &gt; 0.

## Verification report (current workspace — no KML on disk)
| Item | Result |
|------|--------|
| KML source in GIS folder | **Not found** — run normaliser after adding KML |
| Traced features | **0** (placeholder GeoJSON) |
| Portal behaviour with 0 traced | Demo pack only (prior behaviour) |
| Road km by class (traced) | — |
| Water / green ha (traced) | 0 |

After you normalise, re-open Tisgaon (CSN) and check the browser console for the boundary vertex check message from `reportTgTracedBoundaryCheck`.