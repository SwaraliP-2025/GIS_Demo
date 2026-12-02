# Running the CSMRDA Village GIS Portal (demo)

## For a live presentation (recommended)

1. Open the folder `E:\Drive E Data\MIPL Docs\CSMRDA\GIS` in **Cursor** or **VS Code**.
2. Install the **Live Server** extension (if you do not already have it).
3. Right‑click **`CSMRDA Village GIS Portal (Demo).html`** → **Open with Live Server**.
4. Your browser opens something like `http://127.0.0.1:5500/CSMRDA%20Village%20GIS%20Portal%20(Demo).html`.

**Why Live Server:** The portal loads village data and PDF boundaries with `fetch()`. Opening the HTML as `file://` often blocks those requests; a local HTTP server avoids that.

**Internet:** Basemap tiles (OpenStreetMap / satellite) need an internet connection unless you change basemap settings offline.

## What to show

| Step | Action |
|------|--------|
| Jurisdiction | Search **CSMRDA** or use the region view — outer limit from the official PDF plan loads automatically. |
| Layers tab | Under **CSMRDA jurisdiction**, toggle **Planning & municipal limits (PDF)** for MC, MIDC, DMIC, CIDCO, cantonment, Khultabad MC, etc. |
| Villages | Click any village polygon → profile dialog. |
| Tisgaon demo | Search **Tisgaon** (Chhatrapati Sambhajinagar) → **Layers** tab for thematic toggles. |

## Optional: refresh PDF boundaries from source

If the plan PDF is updated:

```powershell
cd "E:\Drive E Data\MIPL Docs\CSMRDA\GIS"
python csmrda_pdf_georef.py
python build_csmrda_master_pack.py
```

Then restart Live Server and hard‑refresh the browser (`Ctrl+F5`).

## Alternative without Live Server

From the GIS folder:

```powershell
python -m http.server 8765
```

Open in the browser: `http://127.0.0.1:8765/CSMRDA%20Village%20GIS%20Portal%20(Demo).html`

## Files the portal expects (same folder as the HTML)

- `CSMRDA_All_Boundaries_from_PDF.geojson` (or `CSMRDA_Outer_Limit_from_PDF.geojson`)
- `csmrda_jurisdiction_legend.json`
- `tisgaon_traced_layers.geojson` / `tisgaon_demo_layers.geojson` (Tisgaon overlays)
- Village annexure is **embedded** in the HTML; external `CSMRDA_311_Villages2.geojson` is optional fallback on import.