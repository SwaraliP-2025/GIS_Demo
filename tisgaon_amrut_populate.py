#!/usr/bin/env python3
"""
Populate Tisgaon AMRUT 2.0 GIS folders from OpenStreetMap (Overpass), clipped via boundary poly.
Does not modify the input template in place — writes to Tisgaon_AMRUT_2_Output/.
"""
from __future__ import annotations

import copy
import csv
import json
import math
import re
import sys
import time
import zipfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

import requests
from shapely.geometry import LineString, Point, Polygon, mapping, shape
from shapely.ops import unary_union

try:
    import geopandas as gpd
except ImportError:
    gpd = None

try:
    from openpyxl import Workbook
except ImportError:
    Workbook = None

GIS_DIR = Path(__file__).resolve().parent
TEMPLATE = GIS_DIR / "Tisgaon_AMRUT_GIS_Layer.kml"
OUT_DIR = GIS_DIR / "Tisgaon_AMRUT_2_Output"
KML_OUT = OUT_DIR / "Tisgaon_AMRUT_2_GIS_Complete.kml"
KMZ_OUT = OUT_DIR / "Tisgaon_AMRUT_2_GIS_Complete.kmz"
GPKG_OUT = OUT_DIR / "Tisgaon_AMRUT_2_GIS.gpkg"
CSV_OUT = OUT_DIR / "Tisgaon_GIS_Data_Sources.csv"
XLSX_OUT = OUT_DIR / "Tisgaon_GIS_Layer_Summary.xlsx"
README_OUT = OUT_DIR / "README.md"

NS = "http://www.opengis.net/kml/2.2"
KML_NS = {"kml": NS}
OVERPASS_URLS = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
VERIFY_OSM = "Publicly sourced – OSM"

FOLDER_STYLES = {
    "01_Base_Transport": ("ff3300", "ff9933", 3),
    "02_Water_Supply": ("3333ff", "3333ff", 2),
    "03_Sewerage_and_Septage": ("5d4037", "5d4037", 2),
    "04_Storm_Water_Drainage": ("00bcd4", "00bcd4", 2),
    "05_Water_Bodies_and_Rainwater": ("0d47a1", "1565c0", 2),
    "06_Buildings_and_Property": ("bdbdbd", "9e9e9e", 1),
    "07_Land_Use_Land_Cover": ("8bc34a", "aed581", 2),
    "08_Education": ("ffeb3b", "fbc02d", 2),
    "09_Health": ("f44336", "e53935", 2),
    "10_Parks_Playgrounds_and_Green": ("2e7d32", "43a047", 2),
    "11_Public_and_Civic_Amenities": ("7b1fa2", "8e24aa", 2),
    "12_Solid_Waste_Management": ("424242", "616161", 2),
    "13_Transport_Public_Facilities": ("ff5722", "ff7043", 2),
    "14_Electricity_and_Street_Lighting": ("ef6c00", "fb8c00", 2),
    "15_Telecom_and_Utility_Assets": ("5c6bc0", "7986cb", 2),
    "16_Disaster_and_Environment": ("00695c", "00897b", 2),
    "17_Cadastral_and_Administrative": ("795548", "8d6e63", 2),
    "18_Terrain_and_Control": ("546e7a", "78909c", 2),
    "19_Field_Verification_and_Metadata": ("212121", "424242", 1),
}

HW_TO_CLASS = {
    "motorway": "NH",
    "trunk": "NH",
    "primary": "MDR",
    "secondary": "ODR",
    "tertiary": "ODR",
    "unclassified": "VR",
    "residential": "VR",
    "living_street": "VR",
    "service": "VR",
    "track": "VR",
    "path": "VR",
    "footway": "VR",
    "bridleway": "VR",
}


def q(tag: str) -> str:
    return f"{{{NS}}}{tag}"


def parse_boundary_ring(path: Path) -> list[tuple[float, float]]:
    root = ET.parse(path).getroot()
    for pm in root.findall(".//kml:Placemark", KML_NS):
        name = pm.find("kml:name", KML_NS)
        if name is not None and "boundary" in (name.text or "").lower():
            ring_el = pm.find("kml:Polygon/kml:outerBoundaryIs/kml:LinearRing/kml:coordinates", KML_NS)
            if ring_el is None or not ring_el.text:
                continue
            coords = []
            for chunk in ring_el.text.replace("\n", " ").split():
                parts = chunk.split(",")
                if len(parts) >= 2:
                    coords.append((float(parts[0]), float(parts[1])))
            if coords and coords[0] != coords[-1]:
                coords.append(coords[0])
            return coords
    raise SystemExit("Boundary polygon not found in template KML")


def bbox_from_ring(ring: list[tuple[float, float]]) -> tuple[float, float, float, float]:
    lons = [p[0] for p in ring]
    lats = [p[1] for p in ring]
    return min(lats), min(lons), max(lats), max(lons)


def overpass_query(body: str) -> list[dict]:
    headers = {"User-Agent": "CSMRDA-Tisgaon-AMRUT-GIS/1.0", "Accept": "application/json"}
    last_err = None
    for url in OVERPASS_URLS:
        for attempt in range(2):
            try:
                r = requests.post(
                    url, data=body.encode("utf-8"), headers=headers, timeout=180
                )
                if r.status_code in (429, 503, 504):
                    time.sleep(20 * (attempt + 1))
                    continue
                if r.status_code == 406:
                    r = requests.get(
                        url, params={"data": body}, headers=headers, timeout=180
                    )
                r.raise_for_status()
                data = r.json()
                return data.get("elements", [])
            except Exception as ex:
                last_err = ex
                time.sleep(8 * (attempt + 1))
    if last_err:
        raise last_err
    return []


def elements_to_features(elements: list[dict], target_folder: str, boundary: Polygon) -> list[dict]:
    feats = []
    for el in elements:
        tags = el.get("tags") or {}
        osm_type = el["type"]
        osm_id = el["id"]
        geom = None
        gtype = None
        if osm_type == "node" and "lat" in el:
            pt = Point(el["lon"], el["lat"])
            if not boundary.intersects(pt):
                continue
            geom = pt
            gtype = "Point"
        elif osm_type == "way" and el.get("geometry"):
            pts = [(n["lon"], n["lat"]) for n in el["geometry"]]
            if len(pts) < 2:
                continue
            if pts[0] == pts[-1] and len(pts) >= 4:
                poly = Polygon(pts)
                if not boundary.intersects(poly):
                    continue
                geom = poly.intersection(boundary)
                gtype = "Polygon"
            else:
                line = LineString(pts)
                if not boundary.intersects(line):
                    continue
                geom = line.intersection(boundary)
                gtype = "LineString"
        else:
            continue

        if geom.is_empty:
            continue

        name = tags.get("name") or tags.get("name:en") or f"osm_{osm_type}_{osm_id}"
        props = {
            "name": name,
            "amrut_folder": target_folder,
            "data_source": "OpenStreetMap",
            "osm_type": osm_type,
            "osm_id": str(osm_id),
            "verification_status": VERIFY_OSM,
            "survey_date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
            "osm_tags_json": json.dumps(tags, ensure_ascii=True)[:4000],
        }
        if tags.get("highway"):
            props["osm_highway"] = tags["highway"]
            props["road_class"] = HW_TO_CLASS.get(tags["highway"], "VR")
            surf = (tags.get("surface") or "").lower()
            if "asphalt" in surf or "paved" in surf:
                props["road_material"] = "bituminous"
            elif "concrete" in surf or "cement" in surf:
                props["road_material"] = "cement"
            elif surf:
                props["road_material"] = "kaccha"
        if tags.get("amenity"):
            props["amenity_type"] = tags["amenity"]
        if tags.get("building"):
            props["building_type"] = tags["building"]
        if tags.get("landuse"):
            props["landuse"] = tags["landuse"]

        feats.append(
            {
                "type": "Feature",
                "properties": props,
                "geometry": mapping(geom) if hasattr(geom, "__geo_interface__") else geom,
                "_gtype": gtype,
                "_folder": target_folder,
            }
        )
    return feats


def run_osm_fetch(bbox: tuple[float, float, float, float], boundary: Polygon) -> tuple[list[dict], dict[str, str]]:
    """Returns all features + per-folder source notes."""
    s, w, n, e = bbox
    bb = f"{s},{w},{n},{e}"
    specs: list[tuple[str, str, str]] = [
        ("01_Base_Transport", "highway", f'[out:json][timeout:120];(way["highway"]({bb}););out geom;'),
        (
            "05_Water_Bodies_and_Rainwater",
            "water",
            f'[out:json][timeout:90];(way["natural"="water"]({bb});way["waterway"]({bb});node["natural"="spring"]({bb}););out geom;',
        ),
        ("06_Buildings_and_Property", "buildings", f'[out:json][timeout:120];(way["building"]({bb}););out geom;'),
        ("07_Land_Use_Land_Cover", "landuse", f'[out:json][timeout:90];(way["landuse"]({bb}););out geom;'),
        (
            "08_Education",
            "education",
            f'[out:json][timeout:90];(node["amenity"~"school|college|kindergarten|university|childcare"]({bb});way["amenity"~"school|college|kindergarten|university|childcare"]({bb}););out geom;',
        ),
        (
            "09_Health",
            "health",
            f'[out:json][timeout:90];(node["amenity"~"hospital|clinic|doctors|pharmacy"]({bb});way["amenity"~"hospital|clinic|doctors|pharmacy"]({bb});node["healthcare"]({bb}););out geom;',
        ),
        (
            "10_Parks_Playgrounds_and_Green",
            "parks",
            f'[out:json][timeout:90];(way["leisure"~"park|playground|garden|pitch"]({bb});node["leisure"="playground"]({bb}););out geom;',
        ),
        (
            "11_Public_and_Civic_Amenities",
            "civic",
            f'[out:json][timeout:90];(node["amenity"~"townhall|community_centre|public_building|place_of_worship|toilets|library|social_facility"]({bb});way["amenity"~"townhall|community_centre|public_building"]({bb});node["office"="government"]({bb}););out geom;',
        ),
        (
            "12_Solid_Waste_Management",
            "waste",
            f'[out:json][timeout:60];(node["amenity"~"waste_disposal|recycling"]({bb});way["amenity"~"waste_disposal|recycling"]({bb}););out geom;',
        ),
        (
            "13_Transport_Public_Facilities",
            "transit",
            f'[out:json][timeout:60];(node["highway"="bus_stop"]({bb});node["amenity"="bus_station"]({bb});node["amenity"="parking"]({bb}););out geom;',
        ),
        (
            "14_Electricity_and_Street_Lighting",
            "power",
            f'[out:json][timeout:90];(node["power"~"tower|pole|substation|transformer"]({bb});way["power"~"line|minor_line"]({bb}););out geom;',
        ),
        (
            "15_Telecom_and_Utility_Assets",
            "telecom",
            f'[out:json][timeout:60];(node["man_made"="tower"]({bb});node["man_made"="mast"]({bb});node["communication"="mobile_phone"]({bb}););out geom;',
        ),
    ]
    empty_note = {
        "02_Water_Supply": "Not available from OSM — requires water utility / AMRUT DPR GIS",
        "03_Sewerage_and_Septage": "Not available from OSM — underground networks rarely mapped",
        "04_Storm_Water_Drainage": "Not available from OSM — requires municipal drain survey",
        "16_Disaster_and_Environment": "Not available from OSM at village scale",
        "17_Cadastral_and_Administrative": "Not available from OSM — requires revenue/cadastral maps",
        "18_Terrain_and_Control": "Not available — requires survey-grade DEM/contours",
        "19_Field_Verification_and_Metadata": "Metadata only — see README and CSV",
    }
    all_feats: list[dict] = []
    source_rows: dict[str, str] = dict(empty_note)
    source_rows["00_Administrative_Boundary"] = "Preserved from template (CSMRDA / user boundary) — not re-surveyed"

    for folder, key, qbody in specs:
        print(f"Overpass: {folder} ({key})…")
        try:
            els = overpass_query(qbody)
            feats = elements_to_features(els, folder, boundary)
            all_feats.extend(feats)
            source_rows[folder] = (
                f"OpenStreetMap Overpass ({len(feats)} features) — {VERIFY_OSM}"
                if feats
                else "OSM queried — no mapped features in boundary"
            )
            print(f"  → {len(feats)} features")
        except Exception as ex:
            source_rows[folder] = f"Overpass error: {ex}"
            print(f"  → ERROR: {ex}", file=sys.stderr)
        time.sleep(2)

    return all_feats, source_rows


def append_extended_data(pm: ET.Element, props: dict) -> None:
    ext = ET.SubElement(pm, q("ExtendedData"))
    for k, v in props.items():
        if k.startswith("_") or v is None:
            continue
        d = ET.SubElement(ext, q("Data"), name=k)
        val = ET.SubElement(d, q("value"))
        val.text = str(v)


def geom_to_kml(parent: ET.Element, geometry: dict) -> None:
    gtype = geometry["type"]
    if gtype == "Point":
        lon, lat = geometry["coordinates"]
        pt = ET.SubElement(parent, q("Point"))
        c = ET.SubElement(pt, q("coordinates"))
        c.text = f"{lon},{lat},0"
    elif gtype == "LineString":
        line = ET.SubElement(parent, q("LineString"))
        c = ET.SubElement(line, q("coordinates"))
        c.text = " ".join(f"{x},{y},0" for x, y in geometry["coordinates"])
    elif gtype == "Polygon":
        poly = ET.SubElement(parent, q("Polygon"))
        ob = ET.SubElement(poly, q("outerBoundaryIs"))
        ring = ET.SubElement(ob, q("LinearRing"))
        c = ET.SubElement(ring, q("coordinates"))
        ring_coords = geometry["coordinates"][0]
        c.text = " ".join(f"{x},{y},0" for x, y in ring_coords)
    elif gtype == "MultiLineString":
        mg = ET.SubElement(parent, q("MultiGeometry"))
        for part in geometry["coordinates"]:
            line = ET.SubElement(mg, q("LineString"))
            c = ET.SubElement(line, q("coordinates"))
            c.text = " ".join(f"{x},{y},0" for x, y in part)
    elif gtype == "MultiPolygon":
        mg = ET.SubElement(parent, q("MultiGeometry"))
        for poly_coords in geometry["coordinates"]:
            poly = ET.SubElement(mg, q("Polygon"))
            ob = ET.SubElement(poly, q("outerBoundaryIs"))
            ring = ET.SubElement(ob, q("LinearRing"))
            c = ET.SubElement(ring, q("coordinates"))
            c.text = " ".join(f"{x},{y},0" for x, y in poly_coords[0])
    elif gtype == "GeometryCollection":
        mg = ET.SubElement(parent, q("MultiGeometry"))
        for g in geometry.get("geometries", []):
            wrap = ET.SubElement(mg, q("MultiGeometry"))
            geom_to_kml(wrap, g)


def ensure_styles(doc: ET.Element) -> None:
    for fname, (line_c, poly_c, width) in FOLDER_STYLES.items():
        sid = f"style_{fname}"
        style = ET.SubElement(doc, q("Style"), id=sid)
        ls = ET.SubElement(style, q("LineStyle"))
        ET.SubElement(ls, q("color")).text = "ff" + line_c if len(line_c) == 6 else line_c
        ET.SubElement(ls, q("width")).text = str(width)
        ps = ET.SubElement(style, q("PolyStyle"))
        ET.SubElement(ps, q("color")).text = "80" + poly_c if len(poly_c) == 6 else poly_c
        pt = ET.SubElement(style, q("IconStyle"))
        ET.SubElement(pt, q("scale")).text = "0.9"


def find_folder(doc: ET.Element, name: str) -> ET.Element | None:
    for f in doc.findall(".//kml:Folder", KML_NS):
        n = f.find("kml:name", KML_NS)
        if n is not None and (n.text or "").strip() == name:
            return f
    return None


def placemark_from_feature(feat: dict, idx: int) -> ET.Element:
    props = feat["properties"]
    folder = props["amrut_folder"]
    pm = ET.Element(q("Placemark"))
    ET.SubElement(pm, q("name")).text = props.get("name") or f"feature-{idx}"
    desc_bits = [
        f"AMRUT folder: {folder}",
        f"Source: {props.get('data_source', '')}",
        f"Verification: {props.get('verification_status', '')}",
        f"OSM: {props.get('osm_type')} {props.get('osm_id')}",
    ]
    ET.SubElement(pm, q("description")).text = " | ".join(desc_bits)
    ET.SubElement(pm, q("styleUrl")).text = f"#style_{folder}"
    append_extended_data(pm, props)
    geom_to_kml(pm, feat["geometry"])
    return pm


def build_kml(template: Path, features: list[dict]) -> ET.ElementTree:
    tree = ET.parse(template)
    root = tree.getroot()
    doc = root.find("kml:Document", KML_NS)
    if doc is None:
        raise SystemExit("No Document in template")
    ensure_styles(doc)
    by_folder: dict[str, list] = defaultdict(list)
    for f in features:
        by_folder[f["properties"]["amrut_folder"]].append(f)
    for fname, feats in by_folder.items():
        folder = find_folder(doc, fname)
        if folder is None:
            continue
        for i, feat in enumerate(feats):
            folder.append(placemark_from_feature(feat, i))
    return tree


def write_kmz(kml_path: Path, kmz_path: Path) -> None:
    with zipfile.ZipFile(kmz_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(kml_path, arcname="doc.kml")


def write_gpkg(features: list[dict]) -> None:
    if gpd is None or not features:
        return
    gdf = gpd.GeoDataFrame.from_features(features, crs="EPSG:4326")
    gdf.to_file(GPKG_OUT, driver="GPKG", layer="amrut_osm")


def write_csv(source_rows: dict[str, str], counts: dict[str, int]) -> None:
    with CSV_OUT.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["amrut_folder", "feature_count", "source_and_verification"])
        for fname in sorted(set(list(source_rows.keys()) + list(counts.keys()))):
            w.writerow([fname, counts.get(fname, 0), source_rows.get(fname, "")])


def write_xlsx(counts: dict[str, int], source_rows: dict[str, str]) -> None:
    if Workbook is None:
        return
    wb = Workbook()
    ws = wb.active
    ws.title = "Layer summary"
    ws.append(["AMRUT folder", "Feature count", "Notes"])
    for fname in sorted(counts.keys()):
        ws.append([fname, counts[fname], source_rows.get(fname, "")])
    wb.save(XLSX_OUT)


def write_readme(ring: list, counts: dict[str, int], total: int) -> None:
    README_OUT.write_text(
        f"""# Tisgaon AMRUT 2.0 GIS — OSM preliminary base

**Village:** Tisgaon, Chhatrapati Sambhajinagar, Maharashtra  
**CRS:** WGS84 (EPSG:4326)  
**Generated:** {datetime.now(timezone.utc).isoformat()}

## Method
- Boundary polygon **preserved verbatim** from `Tisgaon_AMRUT_GIS_Layer.kml` (folder `00_Administrative_Boundary`).
- Thematic features populated only from **OpenStreetMap** via Overpass API, intersected/clipped to the boundary polygon using Shapely.
- **No fabricated** geometries. Empty AMRUT folders are documented as unavailable from public OSM.

## Verification
All OSM features are labelled **`{VERIFY_OSM}`** — not officially verified government survey.

## Files
| File | Purpose |
|------|---------|
| `Tisgaon_AMRUT_2_GIS_Complete.kml` | Multi-folder Google Earth map |
| `Tisgaon_AMRUT_2_GIS_Complete.kmz` | Compressed KMZ |
| `Tisgaon_AMRUT_2_GIS.gpkg` | GeoPackage (if GeoPandas available) |
| `Tisgaon_GIS_Data_Sources.csv` | Per-folder sources |
| `Tisgaon_GIS_Layer_Summary.xlsx` | Feature counts |

## Totals
- **{total}** OSM-derived features across populated folders.
- Boundary vertices: **{len(ring)-1}**

## Limitations
Underground water supply, sewerage, storm drains, cadastral parcels, contours, and official AMRUT asset registers require **departmental GIS / field survey**. This dataset is a **working base** for planning and further verification.

## Portal overlay
Run `python tisgaon_normalise.py --input Tisgaon_AMRUT_2_Output/Tisgaon_AMRUT_2_GIS_Complete.kml` to refresh `tisgaon_traced_layers.geojson` for the CSMRDA Village GIS Portal (traced mode).
""",
        encoding="utf-8",
    )


def main() -> int:
    if not TEMPLATE.exists():
        print("Missing template:", TEMPLATE, file=sys.stderr)
        return 1
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    ring = parse_boundary_ring(TEMPLATE)
    boundary = Polygon(ring)
    if not boundary.is_valid:
        boundary = boundary.buffer(0)
    bbox = bbox_from_ring(ring)

    features, source_rows = run_osm_fetch(bbox, boundary)
    counts: dict[str, int] = defaultdict(int)
    for f in features:
        counts[f["properties"]["amrut_folder"]] += 1
    counts["00_Administrative_Boundary"] = 1

    tree = build_kml(TEMPLATE, features)
    tree.write(KML_OUT, encoding="UTF-8", xml_declaration=True)
    write_kmz(KML_OUT, KMZ_OUT)
    write_gpkg(features)
    write_csv(source_rows, dict(counts))
    write_xlsx(dict(counts), source_rows)
    write_readme(ring, dict(counts), len(features))

    print("\n=== Layer counts ===")
    for k in sorted(counts.keys()):
        print(f"  {k}: {counts[k]}")
    print(f"\nWrote {KML_OUT}")
    print(f"Total OSM features (excl. boundary): {len(features)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())