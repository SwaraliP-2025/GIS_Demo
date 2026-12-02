#!/usr/bin/env python3
"""Fast AMRUT populate via OSM API 0.6 /map (single bbox request) + portal GeoJSON."""
from __future__ import annotations

import json
import re
import sys
import zipfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree as ET

import requests
from shapely.geometry import LineString, Point, Polygon, mapping

GIS = Path(__file__).resolve().parent
TEMPLATE = GIS / "Tisgaon_AMRUT_GIS_Layer.kml"
OUT = GIS / "Tisgaon_AMRUT_2_Output"
KML = OUT / "Tisgaon_AMRUT_2_GIS_Complete.kml"
TRACED = GIS / "tisgaon_traced_layers.geojson"
NS = {"kml": "http://www.opengis.net/kml/2.2"}
VERIFY = "Publicly sourced – OSM"
HW = {"motorway": "NH", "trunk": "NH", "primary": "MDR", "secondary": "ODR", "tertiary": "ODR"}


def q(t):
    return f"{{http://www.opengis.net/kml/2.2}}{t}"


def boundary_ring():
    root = ET.parse(TEMPLATE).getroot()
    for pm in root.findall(".//kml:Placemark", NS):
        nm = pm.find("kml:name", NS)
        if nm is not None and "boundary" in (nm.text or "").lower():
            ce = pm.find("kml:Polygon/kml:outerBoundaryIs/kml:LinearRing/kml:coordinates", NS)
            ring = []
            for part in (ce.text or "").replace("\n", " ").split():
                a = part.split(",")
                if len(a) >= 2:
                    ring.append((float(a[0]), float(a[1])))
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            return ring
    sys.exit("No boundary in template")


def folder_for(tags: dict, is_way: bool) -> str | None:
    if tags.get("highway") and is_way:
        return "01_Base_Transport"
    if tags.get("building") and is_way:
        return "06_Buildings_and_Property"
    if tags.get("landuse") and is_way:
        return "07_Land_Use_Land_Cover"
    if tags.get("natural") == "water" or tags.get("waterway"):
        return "05_Water_Bodies_and_Rainwater"
    if tags.get("leisure") in ("park", "playground", "garden", "pitch"):
        return "10_Parks_Playgrounds_and_Green"
    am = tags.get("amenity") or tags.get("healthcare") or ""
    if am in ("school", "college", "kindergarten", "university", "childcare"):
        return "08_Education"
    if am in ("hospital", "clinic", "doctors", "pharmacy") or tags.get("healthcare"):
        return "09_Health"
    if am in ("townhall", "community_centre", "public_building", "place_of_worship", "toilets", "library"):
        return "11_Public_and_Civic_Amenities"
    if am in ("waste_disposal", "recycling"):
        return "12_Solid_Waste_Management"
    if tags.get("highway") == "bus_stop" or am in ("bus_station", "parking"):
        return "13_Transport_Public_Facilities"
    if tags.get("power") in ("tower", "pole", "substation", "transformer", "line", "minor_line"):
        return "14_Electricity_and_Street_Lighting"
    if tags.get("man_made") in ("tower", "mast") or tags.get("communication"):
        return "15_Telecom_and_Utility_Assets"
    return None


def portal_layer(folder: str, tags: dict, gtype: str) -> str:
    if folder == "01_Base_Transport":
        return "road"
    if folder == "05_Water_Bodies_and_Rainwater":
        return "water"
    if folder in ("10_Parks_Playgrounds_and_Green", "07_Land_Use_Land_Cover"):
        return "green"
    if folder == "09_Health":
        return "hospital"
    if folder == "08_Education":
        return "utility"
    if folder == "13_Transport_Public_Facilities":
        return "bus_stop" if tags.get("highway") == "bus_stop" else "landmark"
    if folder == "14_Electricity_and_Street_Lighting":
        return "pole"
    if folder == "11_Public_and_Civic_Amenities":
        if tags.get("amenity") == "place_of_worship":
            return "landmark"
        return "landmark"
    if folder == "06_Buildings_and_Property":
        return "other"
    return "other"


def fetch_osm_map(ring):
    lons = [p[0] for p in ring]
    lats = [p[1] for p in ring]
    bbox = f"{min(lons)},{min(lats)},{max(lons)},{max(lats)}"
    url = f"https://api.openstreetmap.org/api/0.6/map?bbox={bbox}"
    r = requests.get(url, headers={"User-Agent": "CSMRDA-Tisgaon-AMRUT/1.0"}, timeout=120)
    r.raise_for_status()
    return ET.fromstring(r.content)


def parse_osm(root, boundary: Polygon):
    nodes = {}
    for n in root.findall("node"):
        nodes[int(n.attrib["id"])] = (float(n.attrib["lon"]), float(n.attrib["lat"]))
    feats = []
    for w in root.findall("way"):
        wid = int(w.attrib["id"])
        tags = {t.attrib["k"]: t.attrib["v"] for t in w.findall("tag")}
        if not tags:
            continue
        folder = folder_for(tags, True)
        if not folder:
            continue
        pts = [nodes[int(nd.attrib["ref"])] for nd in w.findall("nd") if int(nd.attrib["ref"]) in nodes]
        if len(pts) < 2:
            continue
        if pts[0] == pts[-1] and len(pts) >= 4:
            geom = Polygon(pts)
        else:
            geom = LineString(pts)
        if not boundary.intersects(geom):
            continue
        geom = geom.intersection(boundary)
        if geom.is_empty:
            continue
        name = tags.get("name") or tags.get("name:en") or f"osm_way_{wid}"
        props = {
            "name": name,
            "amrut_folder": folder,
            "layer": portal_layer(folder, tags, type(geom).__name__),
            "data_source": "OpenStreetMap",
            "verification_status": VERIFY,
            "source": "CSMRDA Tisgaon KML",
            "is_traced": True,
            "is_demo": False,
            "osm_id": str(wid),
            "kml_folder": folder,
        }
        if tags.get("highway"):
            props["road_class"] = HW.get(tags["highway"], "VR")
            props["road_material"] = "bituminous" if "asphalt" in (tags.get("surface") or "") else "kaccha"
            props["road_width"] = "medium"
        if props["layer"] == "landmark" and tags.get("amenity") == "place_of_worship":
            props["poi_type"] = "mosque" if "muslim" in str(tags).lower() else "temple"
        feats.append({"props": props, "geom": geom, "folder": folder})
    for n in root.findall("node"):
        nid = int(n.attrib["id"])
        tags = {t.attrib["k"]: t.attrib["v"] for t in n.findall("tag")}
        if not tags:
            continue
        folder = folder_for(tags, False)
        if not folder:
            continue
        pt = Point(float(n.attrib["lon"]), float(n.attrib["lat"]))
        if not boundary.contains(pt):
            continue
        name = tags.get("name") or f"osm_node_{nid}"
        props = {
            "name": name,
            "amrut_folder": folder,
            "layer": portal_layer(folder, tags, "Point"),
            "data_source": "OpenStreetMap",
            "verification_status": VERIFY,
            "source": "CSMRDA Tisgaon KML",
            "is_traced": True,
            "is_demo": False,
            "osm_id": str(nid),
            "kml_folder": folder,
        }
        feats.append({"props": props, "geom": pt, "folder": folder})
    return feats


def kml_coords(geom):
    if isinstance(geom, Point):
        return f"{geom.x},{geom.y},0"
    if isinstance(geom, LineString):
        return " ".join(f"{x},{y},0" for x, y in geom.coords)
    if isinstance(geom, Polygon):
        return " ".join(f"{x},{y},0" for x, y in geom.exterior.coords)
    return ""


def write_kml(feats):
    tree = ET.parse(TEMPLATE)
    doc = tree.getroot().find("kml:Document", NS)

    def find_folder(name):
        for f in doc.findall(".//kml:Folder", NS):
            n = f.find("kml:name", NS)
            if n is not None and (n.text or "").strip() == name:
                return f
        return None

    by_f = defaultdict(list)
    for f in feats:
        by_f[f["folder"]].append(f)
    for fname, items in by_f.items():
        fo = find_folder(fname)
        if not fo:
            continue
        for i, it in enumerate(items):
            pm = ET.SubElement(fo, q("Placemark"))
            ET.SubElement(pm, q("name")).text = it["props"]["name"]
            ET.SubElement(pm, q("description")).text = f"{VERIFY} | OSM {it['props']['osm_id']}"
            g = it["geom"]
            if isinstance(g, Point):
                p = ET.SubElement(pm, q("Point"))
                ET.SubElement(p, q("coordinates")).text = kml_coords(g)
            elif isinstance(g, LineString):
                p = ET.SubElement(pm, q("LineString"))
                ET.SubElement(p, q("coordinates")).text = kml_coords(g)
            elif isinstance(g, Polygon):
                p = ET.SubElement(pm, q("Polygon"))
                ob = ET.SubElement(p, q("outerBoundaryIs"))
                ring = ET.SubElement(ob, q("LinearRing"))
                ET.SubElement(ring, q("coordinates")).text = kml_coords(g)
            ext = ET.SubElement(pm, q("ExtendedData"))
            for k, v in it["props"].items():
                d = ET.SubElement(ext, q("Data"), name=k)
                ET.SubElement(d, q("value")).text = str(v)
    OUT.mkdir(parents=True, exist_ok=True)
    tree.write(KML, encoding="UTF-8", xml_declaration=True)
    with zipfile.ZipFile(OUT / "Tisgaon_AMRUT_2_GIS_Complete.kmz", "w", zipfile.ZIP_DEFLATED) as z:
        z.write(KML, "doc.kml")


def ring_area_ha(ring):
    a, mid, n = 0.0, 0.0, 0
    for i in range(len(ring)):
        j = (i - 1) % len(ring)
        x1, y1 = ring[j]
        x2, y2 = ring[i]
        a += (x2 - x1) * (y2 + y1)
        mid += y1
        n += 1
    a = abs(a) / 2
    mid /= max(n, 1)
    return a * 111320 * 111320 * __import__("math").cos(mid * __import__("math").pi / 180) / 10000


def line_km(geom):
    R = 6371008.8
    tot = 0.0
    coords = list(geom.coords)
    for i in range(len(coords) - 1):
        lon1, lat1 = coords[i]
        lon2, lat2 = coords[i + 1]
        p1, p2 = map(__import__("math").radians, [lat1, lat2])
        dp = __import__("math").radians(lat2 - lat1)
        dl = __import__("math").radians(lon2 - lon1)
        h = __import__("math").sin(dp / 2) ** 2 + __import__("math").cos(p1) * __import__("math").cos(p2) * __import__("math").sin(dl / 2) ** 2
        tot += 2 * R * __import__("math").atan2(__import__("math").sqrt(h), __import__("math").sqrt(1 - h))
    return tot / 1000


def write_traced_geojson(feats, ring):
    vha = ring_area_ha(ring)
    fc_feats = []
    rd = defaultdict(float)
    wh = gh = 0.0
    ctr = defaultdict(int)
    for it in feats:
        p = it["props"].copy()
        ly = p["layer"]
        g = mapping(it["geom"])
        if ly == "road" and it["geom"].geom_type == "LineString":
            p["length_km"] = round(line_km(it["geom"]), 3)
            rd[p.get("road_class") or "VR"] += p["length_km"]
        if ly == "water" and it["geom"].geom_type == "Polygon":
            p["area_ha"] = round(ring_area_ha(list(it["geom"].exterior.coords)), 3)
            wh += p["area_ha"]
        if ly == "green" and it["geom"].geom_type == "Polygon":
            p["area_ha"] = round(ring_area_ha(list(it["geom"].exterior.coords)), 3)
            gh += p["area_ha"]
        ctr[ly] += 1
        fid = f"tr-{ly}-{ctr[ly]-1}"
        fc_feats.append({"type": "Feature", "id": fid, "properties": p, "geometry": g})
    summary = {
        "water_ha": round(wh, 2),
        "green_ha": round(gh, 2),
        "water_pct": round(100 * wh / vha, 2) if vha else 0,
        "green_pct": round(100 * gh / vha, 2) if vha else 0,
        "road_km": {k: round(v, 2) for k, v in rd.items()},
        "layouts_total": 0,
        "open_plots": 0,
        "unauthorized_cases": 0,
        "gunthewari": {"done": 0, "in_process": 0, "applied": 0, "not_applied": 0},
        "amrut_note": VERIFY,
    }
    fc = {
        "type": "FeatureCollection",
        "name": "Tisgaon_traced_layers",
        "properties": {
            "village": "Tisgaon",
            "taluka": "Chhatrapati Sambhajinagar",
            "census_code": "275150413702378500",
            "source": "CSMRDA Tisgaon KML / AMRUT OSM",
            "summary": summary,
        },
        "features": fc_feats,
    }
    TRACED.write_text(json.dumps(fc, indent=2), encoding="utf-8")
    return len(fc_feats), summary


def main():
    ring = boundary_ring()
    boundary = Polygon(ring)
    print("Fetching OSM map for village bbox…")
    osm = fetch_osm_map(ring)
    feats = parse_osm(osm, boundary)
    print(f"OSM features in boundary: {len(feats)}")
    write_kml(feats)
    n, summary = write_traced_geojson(feats, ring)
    (OUT / "README.md").write_text(
        f"# Tisgaon AMRUT — fast OSM base ({datetime.now(timezone.utc).date()})\n\n"
        f"- **{n}** features from OSM API `/map` (not fabricated).\n"
        f"- All labelled **{VERIFY}**.\n"
        f"- Water/sewer/cadastre/terrain folders empty (need official GIS).\n"
        f"- Open `Tisgaon_AMRUT_2_GIS_Complete.kml` in Google Earth.\n"
        f"- Portal: select Tisgaon CSN → Layers → **Traced layers (real)**.\n",
        encoding="utf-8",
    )
    print("Wrote", KML)
    print("Wrote", TRACED)
    print("Summary:", json.dumps(summary))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())