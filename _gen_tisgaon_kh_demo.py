import json
import math

CLAT, CLON = 20.143738, 75.188729


def box(cx, cy, w, h):
    return [[cx - w, cy - h], [cx + w, cy - h], [cx + w, cy + h], [cx - w, cy + h], [cx - w, cy - h]]


feats = []
feats.append(
    {
        "type": "Feature",
        "id": "kh-water-0",
        "properties": {"layer": "water", "name": "Village tank (demo)", "area_ha": 4.2},
        "geometry": {"type": "Polygon", "coordinates": [box(CLON + 0.002, CLAT - 0.001, 0.0012, 0.0009)]},
    }
)
feats.append(
    {
        "type": "Feature",
        "id": "kh-green-0",
        "properties": {"layer": "green", "name": "Hill scrub / trees (demo)", "area_ha": 28.5},
        "geometry": {"type": "Polygon", "coordinates": [box(CLON - 0.002, CLAT + 0.0015, 0.0018, 0.0012)]},
    }
)
feats.append(
    {
        "type": "Feature",
        "id": "kh-road-0",
        "properties": {"layer": "road", "road_class": "ODR", "name": "ODR to Khuldabad", "surface": "paved"},
        "geometry": {"type": "LineString", "coordinates": [[CLON - 0.003, CLAT], [CLON + 0.004, CLAT + 0.0005]]},
    }
)
feats.append(
    {
        "type": "Feature",
        "id": "kh-road-1",
        "properties": {"layer": "road", "road_class": "VR", "name": "Internal village road", "surface": "unpaved"},
        "geometry": {"type": "LineString", "coordinates": [[CLON, CLAT - 0.002], [CLON + 0.002, CLAT + 0.001]]},
    }
)
feats.append(
    {
        "type": "Feature",
        "id": "kh-nh",
        "properties": {"layer": "nh_connect", "name": "NH link toward Aurangabad (demo)", "distance_km": 18},
        "geometry": {"type": "Point", "coordinates": [CLON + 0.0035, CLAT - 0.001]},
    }
)
feats.append(
    {
        "type": "Feature",
        "id": "kh-pole",
        "properties": {"layer": "pole", "name": "Electric pole KH-3", "facility_type": "LT", "detail": ""},
        "geometry": {"type": "Point", "coordinates": [CLON - 0.001, CLAT]},
    }
)
feats.append(
    {
        "type": "Feature",
        "id": "kh-hosp",
        "properties": {"layer": "hospital", "name": "Outreach health point", "facility_type": "demo", "detail": ""},
        "geometry": {"type": "Point", "coordinates": [CLON + 0.001, CLAT + 0.0008]},
    }
)
feats.append(
    {
        "type": "Feature",
        "id": "kh-gun",
        "properties": {"layer": "gunthewari", "name": "Gunthewari belt (demo)", "gunthewari_status": "applied", "applications": 12, "regularized": 0},
        "geometry": {"type": "Polygon", "coordinates": [box(CLON + 0.001, CLAT - 0.0015, 0.0015, 0.001)]},
    }
)

fc = {
    "type": "FeatureCollection",
    "name": "Tisgaon_Khuldabad_demo_layers",
    "properties": {
        "village": "Tisgaon",
        "taluka": "Khuldabad",
        "census_code": "275150413802489370",
        "lgd_code": "548937",
        "summary": {
            "water_ha": 4.2,
            "water_pct": 1.4,
            "green_ha": 28.5,
            "green_pct": 9.3,
            "road_km": {"ODR": 2.4, "VR": 1.1},
            "layouts_total": 0,
            "open_plots": 1,
            "unauthorized_cases": 1,
            "gunthewari": {"done": 0, "in_process": 0, "applied": 1, "not_applied": 0},
            "permissions": {"granted": 0, "pending": 1},
            "govt_land_ha": 0.6,
        },
    },
    "features": feats,
}
json.dump(fc, open("tisgaon_khuldabad_demo_layers.geojson", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print("wrote", len(feats), "features")