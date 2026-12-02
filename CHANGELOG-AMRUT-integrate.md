# CHANGELOG — GIS standard registry & profile (2026-12-01)

**User constraint:** No AMRUT branding on the frontend (no new layer panels, footer, or “AMRUT-certified” labels).

## New files
- `CSMRDA_Village_GIS_Portal__Demo_.backup.html` — pre-edit backup
- `amrut_layer_registry.json` — class/sub-class registry (`standard_config: DS2016`, `legacy_match` for portal layers)
- `village_profile_ext.json` — census-keyed officials, codes, cadastral placeholders, data-quality notes (Tisgaon CSN pre-filled)
- `village_amrut_ext_template.geojson` — empty ext-layer schema

## HTML — functions/constants added or touched
- `AMRUT_NOMENCLATURE` (`false`), `AMRUT_STANDARD`, `ORIGINAL_LABELS`, `AMRUT_REG`, `V_PROFILE_EXT`
- `amrutLegacyMatch`, `amrutDeriveProps`, `loadAmrutRegistry`, `loadProfileExt`, `profileExtBlock`, `dashPv`
- `mergeVillageLayerFiles` — optional fetch `<census_code>_amrut_ext.geojson` / `_layers.geojson` (404 silent)
- `villageProfileExtSectionsHtml` — appended profile sections (generic titles, no AMRUT UI)
- `featInfoHtml` — derives registry fields; shows Code / Class / Sub-class when present
- `ensureTisgaonDemoLoaded` — calls `mergeVillageLayerFiles` on demo pack
- `villageProfileBodyHtml` — appends ext sections
- Startup: `loadAmrutRegistry(); loadProfileExt();`

## Unchanged by design
- `TG_SUB`, `TG_PANELS`, existing `layer` property vocabulary, demo/traced toggles
- `tisgaon_demo_layers.geojson`, `tisgaon_khuldabad_demo_layers.geojson`, `CSMRDA_311_Villages2.geojson`
- Layers tab layout and labels (no AMRUT panels)

## `tisgaon_normalise.py`
- `load_amrut_registry`, `apply_amrut_registry`, AMRUT folder name hints, `props_highway_class`

## Traced overlay
- `tisgaon_traced_layers.geojson` unchanged path; portal Traced/Demo switch still applies.