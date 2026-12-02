# Duplicate village names across tehsils (CSMRDA list)

The same **revenue village name** can appear in **more than one tehsil**. The portal **never merges them**: every feature has a unique **census / village code** and is shown as **`Name · Taluka`** everywhere (list, map labels, search, profile title).

## Two Tisgaon villages (commissioner demo)

| Taluka | Census / village code (in GIS) | LGD (public ref.) | Demo profile & layers |
|--------|--------------------------------|-------------------|------------------------|
| **Chhatrapati Sambhajinagar** | 275150413702378500 | GP LGD 170329 (eGramSwaraj) | Full eGramSwaraj + `tisgaon_demo_layers.geojson` |
| **Khuldabad** | 275150413802489370 | 548937 (Census 2011) | Census summary + `tisgaon_khuldabad_demo_layers.geojson` |

Khuldabad Tisgaon was **missing from the original KMZ export (311 file)**; it is included via **supplement** polygon (`csmrda_supplement_villages.geojson`, merged into `CSMRDA_311_Villages2.geojson`). **Replace that boundary with CSMRDA/MRSAC official geometry** before statutory use.

## All 15 duplicate names in the current dataset

Each row is one name shared by 2–3 tehsils (search with **name + taluka**):

- Chitegaon — Paithan; Chhatrapati Sambhajinagar  
- Itawa — Paithan; Gangapur  
- Naigaon — Chhatrapati Sambhajinagar; Gangapur  
- Warzadi — Chhatrapati Sambhajinagar; Gangapur  
- Borwadi — Chhatrapati Sambhajinagar; Khuldabad  
- Girnera — Chhatrapati Sambhajinagar; Gangapur  
- Malkapur — Chhatrapati Sambhajinagar; Gangapur; Khuldabad  
- Chincholi — Chhatrapati Sambhajinagar; Paithan  
- Mahamadpur — Chhatrapati Sambhajinagar; Khuldabad  
- Ibrahimpur — Chhatrapati Sambhajinagar; Gangapur  
- Balapur — Chhatrapati Sambhajinagar; Paithan  
- Hirapur — Chhatrapati Sambhajinagar; Gangapur  
- Sultanpur — Chhatrapati Sambhajinagar; Gangapur; Khuldabad  
- Anatapur — Chhatrapati Sambhajinagar; Gangapur  
- Rampuri — Chhatrapati Sambhajinagar; Gangapur  

**Tisgaon** is now **explicitly listed twice** (Khuldabad supplement + CSN in main list).

## Search examples

- `Tisgaon Khuldabad`  
- `Tisgaon Chhatrapati Sambhajinagar` or `Tisgaon CSN`  
- `Naigaon Gangapur`

If two villages match, the status bar lists both **with taluka** — click the correct row or polygon.