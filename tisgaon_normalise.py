#!/usr/bin/env python3
"""
One-off: inspect Google Earth KML for Tisgaon (CSN) and emit tisgaon_traced_layers.geojson.

Usage:
  python tisgaon_normalise.py --input path/to/Tisgaon.kml
  python tisgaon_normalise.py --input path/to/Tisgaon.kml --inspect-only
  python tisgaon_normalise.py --input path/to/Tisgaon.kml --out tisgaon_traced_layers.geojson
"""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path

KML_NS = {"kml": "http://www.opengis.net/kml/2.2"}
GIS_DIR = Path(__file__).resolve().parent
DEFAULT_OUT = GIS_DIR / "tisgaon_traced_layers.geojson"
REGISTRY_PATH = GIS_DIR / "amrut_layer_registry.json"
_AMRUT_REG: dict | None = None


def load_amrut_registry() -> dict:
    global _AMRUT_REG
    if _AMRUT_REG is not None:
        return _AMRUT_REG
    try:
        _AMRUT_REG = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    except Exception:
        _AMRUT_REG = {"entries": []}
    return _AMRUT_REG


def apply_amrut_registry(props: dict) -> dict:
    """Attach Code / Class / Sub_Class from registry legacy_match (in memory only)."""
    reg = load_amrut_registry()
    for ent in reg.get("entries") or []:
        lm = ent.get("legacy_match")
        if not lm:
            continue
        if all(str(props.get(k, "")) == str(v) for k, v in lm.items()):
            if ent.get("code"):
                props.setdefault("Code", ent["code"])
            if ent.get("class"):
                props.setdefault("Class", ent["class"])
            if ent.get("sub_class"):
                props.setdefault("Sub_Class", ent["sub_class"])
            props.setdefault("standard_version", ent.get("standard_version"))
            if ent.get("mh_road_class") and props.get("road_class"):
                props.setdefault("mh_road_class", props["road_class"])
            break
    return props
VILLAGE_AREA_HA = 1501.0  # ~15.01 km² from CSMRDA boundary; overridden if boundary geojson present

BOUNDARY_SKIP = re.compile(r"boundary|village boundary|gram panchayat boundary", re.I)


def q(tag: str) -> str:
    return f"{{{KML_NS['kml']}}}{tag}"


def parse_coord_triplet(raw: str) -> list[list[float]]:
    out: list[list[float]] = []
    for chunk in raw.replace("\n", " ").split():
        parts = chunk.split(",")
        if len(parts) < 2:
            continue
        lon, lat = float(parts[0]), float(parts[1])
        out.append([lon, lat])
    return out


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371008.8
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def ring_area_ha(ring: list[list[float]]) -> float:
    if len(ring) < 4:
        return 0.0
    a, mid_lat, n = 0.0, 0.0, 0
    for i in range(len(ring)):
        j = (i - 1) % len(ring)
        x1, y1 = ring[j][0], ring[j][1]
        x2, y2 = ring[i][0], ring[i][1]
        a += (x2 - x1) * (y2 + y1)
        mid_lat += y1
        n += 1
    a = abs(a) / 2.0
    mid = mid_lat / n if n else 19.85
    return a * 111320 * 111320 * math.cos(math.radians(mid)) / 10000.0


def line_length_km(coords: list[list[float]]) -> float:
    d = 0.0
    for i in range(len(coords) - 1):
        lon1, lat1 = coords[i]
        lon2, lat2 = coords[i + 1]
        d += haversine_m(lon1, lat1, lon2, lat2)
    return d / 1000.0


def close_ring(ring: list[list[float]]) -> list[list[float]]:
    if len(ring) < 3:
        return ring
    if ring[0][0] != ring[-1][0] or ring[0][1] != ring[-1][1]:
        ring = ring + [ring[0]]
    return ring


def placemark_name(pm: ET.Element) -> str:
    el = pm.find("kml:name", KML_NS)
    return (el.text or "").strip() if el is not None else ""


def placemark_description(pm: ET.Element) -> str:
    el = pm.find("kml:description", KML_NS)
    if el is None:
        return ""
    raw = el.text or ""
    return re.sub(r"<[^>]+>", " ", raw).strip()


def extended_data(pm: ET.Element) -> dict:
    props: dict = {}
    ext = pm.find("kml:ExtendedData", KML_NS)
    if ext is None:
        return props
    for data in ext.findall("kml:Data", KML_NS):
        name = data.get("name")
        val = data.find("kml:value", KML_NS)
        if name and val is not None and val.text is not None:
            props[name] = val.text.strip()
    for schema in ext.findall("kml:SchemaData", KML_NS):
        for sd in schema.findall("kml:SimpleData", KML_NS):
            name = sd.get("name")
            if name and sd.text:
                props[name] = sd.text.strip()
    return props


def geometries_from_placemark(pm: ET.Element) -> list[tuple[str, object]]:
    out: list[tuple[str, object]] = []

    def walk_multigeom(mg: ET.Element):
        for tag, gtype in (
            ("Point", "Point"),
            ("LineString", "LineString"),
            ("Polygon", "Polygon"),
        ):
            for el in mg.findall(f"kml:{tag}", KML_NS):
                if tag == "Point":
                    c = el.find("kml:coordinates", KML_NS)
                    if c is not None and c.text:
                        out.append((gtype, parse_coord_triplet(c.text.strip())))
                elif tag == "LineString":
                    c = el.find("kml:coordinates", KML_NS)
                    if c is not None and c.text:
                        coords = parse_coord_triplet(c.text.strip())
                        if len(coords) >= 2:
                            out.append((gtype, coords))
                elif tag == "Polygon":
                    ring_el = el.find("kml:outerBoundaryIs/kml:LinearRing/kml:coordinates", KML_NS)
                    if ring_el is not None and ring_el.text:
                        ring = close_ring(parse_coord_triplet(ring_el.text.strip()))
                        if len(ring) >= 4:
                            out.append((gtype, [ring]))

    for tag, gtype in (
        ("Point", "Point"),
        ("LineString", "LineString"),
        ("Polygon", "Polygon"),
    ):
        for el in pm.findall(f"kml:{tag}", KML_NS):
            if tag == "Point":
                c = el.find("kml:coordinates", KML_NS)
                if c is not None and c.text:
                    out.append((gtype, parse_coord_triplet(c.text.strip())))
            elif tag == "LineString":
                c = el.find("kml:coordinates", KML_NS)
                if c is not None and c.text:
                    coords = parse_coord_triplet(c.text.strip())
                    if len(coords) >= 2:
                        out.append((gtype, coords))
            elif tag == "Polygon":
                ring_el = el.find("kml:outerBoundaryIs/kml:LinearRing/kml:coordinates", KML_NS)
                if ring_el is not None and ring_el.text:
                    ring = close_ring(parse_coord_triplet(ring_el.text.strip()))
                    if len(ring) >= 4:
                        out.append((gtype, [ring]))
    for mg in pm.findall("kml:MultiGeometry", KML_NS):
        walk_multigeom(mg)
    return out


def iter_placemarks(folder: ET.Element, folder_path: list[str]):
    for sub in folder.findall("kml:Folder", KML_NS):
        name_el = sub.find("kml:name", KML_NS)
        sub_name = (name_el.text or "").strip() if name_el is not None else ""
        yield from iter_placemarks(sub, folder_path + ([sub_name] if sub_name else []))
    for pm in folder.findall("kml:Placemark", KML_NS):
        yield folder_path, pm


def load_kml_records(path: Path) -> list[dict]:
    root = ET.parse(path).getroot()
    doc = root.find("kml:Document", KML_NS) or root
    records: list[dict] = []
    for fpath, pm in iter_placemarks(doc, []):
        folder_label = " / ".join(p for p in fpath if p) or "(root)"
        name = placemark_name(pm) or "(unnamed)"
        desc = placemark_description(pm)
        ext = extended_data(pm)
        for gtype, coords in geometries_from_placemark(pm):
            records.append(
                {
                    "folder": folder_label,
                    "name": name,
                    "description": desc,
                    "geometry_type": gtype,
                    "extended": ext,
                }
            )
    return records


def print_inspect_table(records: list[dict]) -> None:
    key_counts: Counter = Counter()
    for r in records:
        key_counts[(r["folder"], r["name"], r["geometry_type"])] += 1
    rows = sorted(key_counts.items(), key=lambda x: (x[0][0].lower(), x[0][1].lower()))
    print("\n=== KML inspect (folder | placemark | geometry type | count) ===\n")
    print(f"{'Folder':<40} | {'Placemark':<32} | {'Geom':<12} | n")
    print("-" * 100)
    for (folder, name, gtype), n in rows:
        print(f"{folder[:40]:<40} | {name[:32]:<32} | {gtype:<12} | {n}")
    print(f"\nTotal geometry instances: {len(records)}")
    print(f"Distinct folder/name/geom keys: {len(rows)}")


def infer_road_class(folder: str, name: str, ext: dict) -> str | None:
    blob = " ".join([folder, name, json.dumps(ext)]).upper()
    for cls in ("NH", "MDR", "ODR", "VR"):
        if re.search(rf"\b{cls}\b", blob):
            return cls
    if re.search(r"NATIONAL\s+HIGHWAY", blob):
        return "NH"
    if "VILLAGE" in blob and "ROAD" in blob:
        return "VR"
    return None


def infer_road_material(folder: str, name: str, ext: dict) -> str | None:
    blob = " ".join([folder, name, json.dumps(ext)]).lower()
    if re.search(r"cement|concrete|cc\b", blob):
        return "cement"
    if re.search(r"bitumin|tar|black\s*top|asphalt", blob):
        return "bituminous"
    if re.search(r"kaccha|kacha|murum|unpaved|wbm", blob):
        return "kaccha"
    return None


def infer_road_width(folder: str, name: str, ext: dict) -> str | None:
    blob = " ".join([folder, name, json.dumps(ext)]).lower()
    if "narrow" in blob:
        return "narrow"
    if "wide" in blob or "nh" in blob:
        return "wide"
    if "medium" in blob:
        return "medium"
    return "medium"


def props_highway_class(ext: dict) -> str | None:
    hw = (ext.get("osm_highway") or ext.get("highway") or "").lower()
    return {
        "motorway": "NH",
        "trunk": "NH",
        "primary": "MDR",
        "secondary": "ODR",
        "tertiary": "ODR",
    }.get(hw)


def infer_poi_type(folder: str, name: str) -> str | None:
    blob = (folder + " " + name).lower()
    if "mosque" in blob or "masjid" in blob:
        return "mosque"
    if "temple" in blob or "mandir" in blob or "mahadev" in blob:
        return "temple"
    if "hospital" in blob:
        return "hospital"
    if "bus" in blob:
        return "bus_stop"
    return None


def map_layer(folder: str, name: str, gtype: str, ext: dict, description: str = "") -> tuple[str, dict]:
    blob = (folder + " " + name + " " + description).lower()
    extra: dict = {}

    if re.search(r"00_administrative|administrative_boundary", folder, re.I) or (
        gtype == "Polygon"
        and (
            BOUNDARY_SKIP.search(blob)
            or re.search(r"feature id:\s*csmrda_|placemark index:", description, re.I)
            or (name.lower().startswith("tisgaon") and "boundary" in name.lower())
        )
    ):
        return "boundary", {"kml_folder": folder, "_skip_export": True}

    if re.search(r"01_base_transport", folder, re.I) and gtype == "LineString":
        rc = infer_road_class(folder, name, ext) or props_highway_class(ext) or "VR"
        extra = {"road_class": rc}
        rm = infer_road_material(folder, name, ext)
        if rm:
            extra["road_material"] = rm
        rw = infer_road_width(folder, name, ext)
        if rw:
            extra["road_width"] = rw
        return "road", extra

    if re.search(r"\broad\b|\bhighway\b|\brasta\b|\bpath\b", blob) or gtype == "LineString" and re.search(
        r"road|rasta|nh|mdr|odr|vr", blob
    ):
        rc = infer_road_class(folder, name, ext) or "VR"
        extra["road_class"] = rc
        rm = infer_road_material(folder, name, ext)
        if rm:
            extra["road_material"] = rm
        rw = infer_road_width(folder, name, ext)
        if rw:
            extra["road_width"] = rw
        return "road", extra

    if re.search(r"05_water_bodies", folder, re.I) or re.search(r"water|tank|talav|pond|lake|nala", blob):
        return "water", extra

    if re.search(r"10_parks|07_land_use", folder, re.I) or re.search(r"green|tree|orchard|forest|garden|park|scrub", blob):
        return "green", extra

    if re.search(r"09_health", folder, re.I) or re.search(r"hospital|dispensary|clinic", blob):
        return "hospital", extra

    if re.search(r"14_electricity", folder, re.I) or re.search(r"pole|ht\b|lt\b|electric|power", blob):
        return "pole", extra

    if re.search(r"13_transport_public", folder, re.I) and re.search(r"bus", blob):
        extra["poi_type"] = "bus_stop"
        return "bus_stop", extra

    if re.search(r"08_education", folder, re.I):
        return "utility", extra

    if re.search(r"06_buildings", folder, re.I):
        extra["use"] = ext.get("building_type") or ext.get("building")
        return "other", extra

    if re.search(r"gunthewari", blob):
        return "gunthewari", extra

    if re.search(r"layout", blob):
        return "layout", extra

    if re.search(r"open plot|open_plot", blob):
        return "open_plot", extra

    if re.search(r"unauthor", blob):
        return "unauthorized", extra

    if re.search(r"permission", blob):
        return "permission", extra

    if re.search(r"govt|government", blob):
        return "govt_land", extra

    if re.search(r"\bzone\b|dp\b|planning", blob):
        return "zone", extra

    if re.search(r"bus stop|bus_stop", blob):
        return "bus_stop", extra

    if re.search(r"nh connect|interchange", blob):
        return "nh_connect", extra

    if re.search(r"utility|water supply|anganwadi|icds", blob):
        return "utility", extra

    if re.search(r"temple|mosque|mandir|masjid|landmark|csc|ground|hill", blob):
        pt = infer_poi_type(folder, name)
        if pt:
            extra["poi_type"] = pt
        return "landmark", extra

    extra["kml_folder"] = folder
    return "other", extra


def to_geo_feature(rec: dict, idx: int, counters: dict) -> dict | None:
    folder = rec["folder"]
    name = rec["name"]
    gtype = rec["geometry_type"]
    desc = rec["description"]
    ext = rec["extended"]

    layer, extras = map_layer(folder, name, gtype, ext, desc)
    if extras.get("_skip_export"):
        return None

    props = {
        "name": name,
        "layer": layer,
        "source": "CSMRDA Tisgaon KML",
        "is_traced": True,
        "is_demo": False,
        **{k: v for k, v in extras.items() if not str(k).startswith("_")},
        **ext,
    }
    if desc:
        props["description"] = desc
    if layer == "other" and "kml_folder" not in props:
        props["kml_folder"] = folder
    apply_amrut_registry(props)

    if gtype == "Point":
        coords = rec.get("_coords")
        if not coords:
            return None
        lon, lat = coords[0]
        geom = {"type": "Point", "coordinates": [lon, lat]}
    elif gtype == "LineString":
        geom = {"type": "LineString", "coordinates": rec["_coords"]}
        props["length_km"] = round(line_length_km(geom["coordinates"]), 3)
    elif gtype == "Polygon":
        geom = {"type": "Polygon", "coordinates": rec["_coords"]}
        props["area_ha"] = round(ring_area_ha(geom["coordinates"][0]), 3)
    else:
        return None

    layer_key = layer
    counters[layer_key] = counters.get(layer_key, 0)
    fid = f"tr-{layer_key}-{counters[layer_key]}"
    counters[layer_key] += 1
    return {"type": "Feature", "id": fid, "properties": props, "geometry": geom}


def village_area_ha_from_boundary() -> float:
    bp = GIS_DIR / "CSMRDA_Tisgaon_Village_Boundary.geojson"
    if not bp.exists():
        return VILLAGE_AREA_HA
    try:
        data = json.loads(bp.read_text(encoding="utf-8"))
        f = data["features"][0]
        ring = f["geometry"]["coordinates"][0]
        return ring_area_ha(ring)
    except Exception:
        return VILLAGE_AREA_HA


def build_summary(features: list[dict], village_ha: float) -> dict:
    summary: dict = {
        "road_km": {},
        "gunthewari": {"done": 0, "in_process": 0, "applied": 0, "not_applied": 0},
        "layouts_total": 0,
        "open_plots": 0,
        "unauthorized_cases": 0,
    }
    water_ha = green_ha = 0.0
    for f in features:
        p = f.get("properties") or {}
        ly = p.get("layer")
        if ly == "water":
            water_ha += float(p.get("area_ha") or 0)
        if ly == "green":
            green_ha += float(p.get("area_ha") or 0)
        if ly == "road":
            rc = p.get("road_class") or "VR"
            summary["road_km"][rc] = summary["road_km"].get(rc, 0) + float(p.get("length_km") or 0)
        if ly == "layout":
            summary["layouts_total"] += 1
        if ly == "open_plot":
            summary["open_plots"] += 1
        if ly == "unauthorized":
            summary["unauthorized_cases"] += 1
        if ly == "gunthewari":
            st = (p.get("gunthewari_status") or "").lower()
            if "done" in st:
                summary["gunthewari"]["done"] += 1
            elif "process" in st:
                summary["gunthewari"]["in_process"] += 1
            elif "applied" in st:
                summary["gunthewari"]["applied"] += 1
            else:
                summary["gunthewari"]["not_applied"] += 1
    summary["road_km"] = {k: round(v, 2) for k, v in summary["road_km"].items()}
    summary["water_ha"] = round(water_ha, 2)
    summary["green_ha"] = round(green_ha, 2)
    summary["water_pct"] = round(100 * water_ha / village_ha, 2) if village_ha else 0
    summary["green_pct"] = round(100 * green_ha / village_ha, 2) if village_ha else 0
    return summary


def normalise(path: Path, out_path: Path) -> int:
    print_inspect_table(load_kml_records(path))

    village_ha = village_area_ha_from_boundary()
    features: list[dict] = []
    counters: dict = defaultdict(int)
    layer_counts: Counter = Counter()

    root = ET.parse(path).getroot()
    doc = root.find("kml:Document", KML_NS) or root
    idx = 0
    for fpath, pm in iter_placemarks(doc, []):
        folder_label = " / ".join(p for p in fpath if p) or "(root)"
        name = placemark_name(pm) or "(unnamed)"
        desc = placemark_description(pm)
        ext = extended_data(pm)
        for gtype, coords in geometries_from_placemark(pm):
            if gtype == "Point":
                coord_payload = coords
            elif gtype == "LineString":
                coord_payload = coords
            elif gtype == "Polygon":
                coord_payload = coords
            else:
                continue
            rec = {
                "folder": folder_label,
                "name": name,
                "description": desc,
                "geometry_type": gtype,
                "extended": ext,
                "_coords": coord_payload,
            }
            feat = to_geo_feature(rec, idx, counters)
            idx += 1
            if feat:
                features.append(feat)
                layer_counts[feat["properties"]["layer"]] += 1

    summary = build_summary(features, village_ha)
    fc = {
        "type": "FeatureCollection",
        "name": "Tisgaon_traced_layers",
        "properties": {
            "village": "Tisgaon",
            "taluka": "Chhatrapati Sambhajinagar",
            "census_code": "275150413702378500",
            "source": "CSMRDA Tisgaon KML",
            "normalised_by": "tisgaon_normalise.py",
            "summary": summary,
        },
        "features": features,
    }
    out_path.write_text(json.dumps(fc, indent=2), encoding="utf-8")
    print("\n=== Layer counts (exported) ===")
    for ly in sorted(layer_counts.keys()):
        print(f"  {ly}: {layer_counts[ly]}")
    print(f"\nWrote {len(features)} features → {out_path}")
    return 0


def find_default_input() -> Path | None:
    for name in (
        "CSMRDA_Tisgaon_traced.kml",
        "Tisgaon_traced.kml",
        "Tisgaon.kml",
        "CSMRDA_Tisgaon_Village_Boundary.kml",
    ):
        p = GIS_DIR / name
        if p.exists():
            return p
    return None


def main() -> int:
    ap = argparse.ArgumentParser(description="Inspect and normalise Tisgaon KML → traced GeoJSON")
    ap.add_argument("--input", "-i", type=Path, help="Source KML file")
    ap.add_argument("--out", "-o", type=Path, default=DEFAULT_OUT, help="Output GeoJSON path")
    ap.add_argument("--inspect-only", action="store_true", help="Print inspect table only; do not write GeoJSON")
    args = ap.parse_args()

    src = args.input or find_default_input()
    if not src or not src.exists():
        print(
            "No KML input found. Place your Google Earth export in the GIS folder, e.g.\n"
            "  CSMRDA_Tisgaon_traced.kml\n"
            "Then run:\n"
            "  python tisgaon_normalise.py --input CSMRDA_Tisgaon_traced.kml",
            file=sys.stderr,
        )
        return 1

    records = load_kml_records(src)
    print_inspect_table(records)
    if args.inspect_only:
        return 0

    return normalise(src, args.out)


if __name__ == "__main__":
    raise SystemExit(main())