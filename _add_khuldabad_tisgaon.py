"""Add Khuldabad Tisgaon to village layers (supplement). Run once; verify boundary with CSMRDA/MRSAC."""
import json
import math

# Census 2011 / public refs: LGD 548937, centroid ~20.14374, 75.18873, area 307 ha
CLAT, CLON = 20.143738, 75.188729
AREA_HA = 307.0
# approximate square side from area (indicative until official polygon supplied)
m_per_deg_lat = 111320
m_per_deg_lon = 111320 * math.cos(math.radians(CLAT))
side_m = math.sqrt(AREA_HA * 10000)
hw_lon = (side_m / 2) / m_per_deg_lon
hh_lat = (side_m / 2) / m_per_deg_lat

ring = [
    [CLON - hw_lon, CLAT - hh_lat],
    [CLON + hw_lon, CLAT - hh_lat],
    [CLON + hw_lon, CLAT + hh_lat],
    [CLON - hw_lon, CLAT + hh_lat],
    [CLON - hw_lon, CLAT - hh_lat],
]

feat = {
    "type": "Feature",
    "id": "CSMRDA_SUPP_TISGAON_KH",
    "properties": {
        "name": "Tisgaon",
        "village_name": "Tisgaon",
        "village_name_caps": "TISGAON",
        "taluka": "Khuldabad",
        "district": "Chhatrapati Sambhajinagar",
        "census_code": "275150413802489370",
        "lgd_code": "548937",
        "pincode": "431102",
        "area_ha_census2011": 307,
        "boundary_note": "Indicative polygon from Census 2011 centroid + area — confirm with CSMRDA annexure / MRSAC before statutory use",
        "serial_no": "",
        "flag": "No",
        "source": "CSMRDA supplement (was missing from KMZ 311 export)",
    },
    "geometry": {"type": "Polygon", "coordinates": [ring]},
}

sup = {"type": "FeatureCollection", "name": "CSMRDA_supplement_villages", "features": [feat]}
with open("csmrda_supplement_villages.geojson", "w", encoding="utf-8") as f:
    json.dump(sup, f, ensure_ascii=False, indent=2)

path = "CSMRDA_311_Villages2.geojson"
g = json.load(open(path, encoding="utf-8"))
codes = {str(f["properties"].get("census_code", "")) for f in g["features"]}
if feat["properties"]["census_code"] not in codes:
    g["features"].append(feat)
    g["properties"] = g.get("properties") or {}
    g["properties"]["note"] = "Includes Khuldabad Tisgaon supplement — verify 311 official list"
    json.dump(g, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    print("Appended Khuldabad Tisgaon; total features:", len(g["features"]))
else:
    print("Already present")