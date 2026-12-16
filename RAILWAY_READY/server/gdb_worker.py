import base64
import datetime
import json
import math
import os
import shutil
import sys
import zipfile
from pathlib import Path, PurePosixPath


MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024
MAX_EXTRACTED_BYTES = 2 * 1024 * 1024 * 1024
MAX_ARCHIVE_ENTRIES = 100000
SUPPORTED_GEOMETRIES = {
    "POINT",
    "LINESTRING",
    "MULTILINESTRING",
    "POLYGON",
    "MULTIPOLYGON",
}


def extract_geodatabase(archive_path, destination):
    archive_path = Path(archive_path)
    destination = Path(destination).resolve()
    if not archive_path.is_file() or archive_path.stat().st_size == 0:
        raise ValueError("The uploaded ZIP is empty or unavailable.")
    if archive_path.stat().st_size > MAX_ARCHIVE_BYTES:
        raise ValueError("The ZIP exceeds the 1 GB upload limit.")

    try:
        archive = zipfile.ZipFile(archive_path)
    except (OSError, zipfile.BadZipFile) as error:
        raise ValueError("The upload is not a valid or complete ZIP file.") from error

    with archive:
        entries = archive.infolist()
        if not entries or len(entries) > MAX_ARCHIVE_ENTRIES:
            raise ValueError("The ZIP is empty or contains too many files.")

        gdb_roots = set()
        expanded_size = 0
        for entry in entries:
            if "\\" in entry.filename:
                raise ValueError("The ZIP contains a file path with unsupported separators.")
            relative = PurePosixPath(entry.filename)
            if relative.is_absolute() or ".." in relative.parts or not relative.parts:
                raise ValueError("The ZIP contains an unsafe file path.")
            if ":" in relative.parts[0]:
                raise ValueError("The ZIP contains an unsupported drive-qualified path.")
            if entry.flag_bits & 0x1:
                raise ValueError("Encrypted ZIP files are not supported.")
            if entry.external_attr >> 16 & 0o170000 == 0o120000:
                raise ValueError("ZIP symbolic links are not supported.")
            expanded_size += entry.file_size
            if expanded_size > MAX_EXTRACTED_BYTES:
                raise ValueError("The uncompressed geodatabase exceeds the 2 GB limit.")

            for index, part in enumerate(relative.parts):
                if part.lower().endswith(".gdb"):
                    gdb_roots.add(PurePosixPath(*relative.parts[: index + 1]))
                    break

        if len(gdb_roots) != 1:
            raise ValueError(
                "ZIP must contain exactly one complete .gdb folder, including its original file structure."
            )

        root = next(iter(gdb_roots))
        table_files = set()
        index_files = set()
        for entry in entries:
            relative = PurePosixPath(entry.filename)
            if relative == root or root not in relative.parents:
                continue
            suffix = relative.suffix.lower()
            if suffix == ".gdbtable":
                table_files.add(relative)
            elif suffix == ".gdbtablx":
                index_files.add(relative)
        if not table_files or not index_files:
            raise ValueError(
                "The .gdb folder is incomplete: required .gdbtable or .gdbtablx files are missing."
            )

        if destination.exists():
            shutil.rmtree(destination)
        destination.mkdir(parents=True)
        for entry in entries:
            relative = PurePosixPath(entry.filename)
            target = (destination / Path(*relative.parts)).resolve()
            if os.path.commonpath((str(destination), str(target))) != str(destination):
                raise ValueError("The ZIP contains a file outside the extraction folder.")
            if entry.is_dir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as source, target.open("wb") as output:
                shutil.copyfileobj(source, output)

    gdb_path = destination.joinpath(*root.parts)
    return gdb_path


def _gis():
    try:
        import geopandas
        import pandas
        import pyogrio
        from pyproj import CRS
        from shapely.geometry import mapping
    except ImportError as error:
        raise RuntimeError(
            "GDAL-backed Python packages are missing. Install them with "
            "`python -m pip install -r import-layer/server/requirements.txt` and restart the import API."
        ) from error
    if "OpenFileGDB" not in pyogrio.list_drivers():
        raise RuntimeError(
            "This GDAL installation does not include the OpenFileGDB driver. "
            "Install the server requirements and restart the import API."
        )
    return geopandas, pandas, pyogrio, CRS, mapping


def _crs_metadata(crs_text, crs_class):
    if not crs_text:
        return None
    try:
        source_crs = crs_class.from_user_input(crs_text)
    except Exception:
        return None
    authority = source_crs.to_authority()
    return {
        "name": source_crs.name,
        "authority": f"{authority[0]}:{authority[1]}" if authority else None,
        "wkt": source_crs.to_wkt(),
    }


def inspect_geodatabase(gdb_path):
    _, _, pyogrio, crs_class, _ = _gis()
    try:
        layer_rows = pyogrio.list_layers(str(gdb_path))
    except Exception as error:
        raise ValueError(
            "GDAL could not open this File Geodatabase. Check that the .gdb folder is complete "
            f"and OpenFileGDB is available: {error}"
        ) from error

    layers = []
    for row in layer_rows:
        layer_name = str(row[0])
        try:
            info = pyogrio.read_info(str(gdb_path), layer=layer_name)
        except Exception as error:
            raise ValueError(f"Could not inspect geodatabase layer '{layer_name}': {error}") from error
        crs = _crs_metadata(info.get("crs"), crs_class)
        geometry_type = info.get("geometry_type")
        feature_count = info.get("features")
        layers.append({
            "name": layer_name,
            "geometryType": str(geometry_type or "None"),
            "hasGeometry": bool(geometry_type and str(geometry_type).lower() != "none"),
            "featureCount": int(feature_count) if feature_count is not None else -1,
            "crs": crs,
        })
    if not layers:
        raise ValueError("The File Geodatabase contains no readable feature layers.")
    return {"gdbPath": str(gdb_path), "layers": layers}


def _json_value(value, pandas):
    if value is None or value is pandas.NA or value is pandas.NaT:
        return None
    if isinstance(value, bytes):
        return {"encoding": "base64", "value": base64.b64encode(value).decode("ascii")}
    if isinstance(value, (datetime.date, datetime.datetime)):
        return value.isoformat()
    if isinstance(value, (tuple, list)):
        return [_json_value(item, pandas) for item in value]
    if hasattr(value, "tolist"):
        return _json_value(value.tolist(), pandas)
    if hasattr(value, "item"):
        value = value.item()
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value


def export_layer(gdb_path, layer_name, output_path):
    geopandas, pandas, pyogrio, crs_class, geometry_mapping = _gis()
    try:
        info = pyogrio.read_info(str(gdb_path), layer=layer_name, force_feature_count=True)
    except Exception as error:
        raise ValueError(f"Could not open geodatabase layer '{layer_name}': {error}") from error
    feature_count = info.get("features")
    if feature_count == 0:
        raise ValueError(f"Feature layer '{layer_name}' is empty.")
    if not info.get("geometry_type") or str(info["geometry_type"]).lower() == "none":
        raise ValueError(f"Layer '{layer_name}' has no geographic geometry.")
    if not info.get("crs"):
        raise ValueError(
            f"Feature layer '{layer_name}' has no defined CRS. Import stopped; no CRS was assumed."
        )
    try:
        source_crs_obj = crs_class.from_user_input(info["crs"])
        frame = pyogrio.read_dataframe(
            str(gdb_path),
            layer=layer_name,
            fid_as_index=True,
            on_invalid="raise",
        )
        if frame.crs is None:
            raise ValueError("the layer CRS is undefined")
        frame = frame.to_crs("EPSG:4326")
    except Exception as error:
        raise ValueError(
            f"Could not read or transform the CRS for layer '{layer_name}' to EPSG:4326: {error}"
        ) from error
    if frame.empty:
        raise ValueError(f"Feature layer '{layer_name}' is empty.")

    source_crs_meta = _crs_metadata(info["crs"], crs_class)
    source_crs = source_crs_meta["authority"] or source_crs_meta["name"]
    source_crs_name = source_crs_meta["name"]
    source_crs_wkt = source_crs_meta["wkt"]
    source_geometry_type = str(info.get("geometry_type") or "Unknown")
    geometry_column = frame.geometry.name
    field_names = [str(field) for field in info.get("fields", [])]

    output_path = Path(output_path)
    min_x = min_y = float("inf")
    max_x = max_y = float("-inf")
    written = 0
    output_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with output_path.open("w", encoding="utf-8") as output:
            output.write(
                '{"type":"FeatureCollection","name":'
                + json.dumps(layer_name, ensure_ascii=False)
                + ',"source":"file-geodatabase","sourceLayer":'
                + json.dumps(layer_name, ensure_ascii=False)
                + ',"sourceCRS":'
                + json.dumps(source_crs, ensure_ascii=False)
                + ',"sourceCRSName":'
                + json.dumps(source_crs_name, ensure_ascii=False)
                + ',"sourceCRSWkt":'
                + json.dumps(source_crs_wkt, ensure_ascii=False)
                + ',"sourceGeometryType":'
                + json.dumps(source_geometry_type, ensure_ascii=False)
                + ',"features":['
            )

            for feature_id, row in frame.iterrows():
                geometry = row[geometry_column]
                geometry_json = None
                if geometry is not None and not geometry.is_empty:
                    geometry_type = geometry.geom_type.upper()
                    if geometry_type not in SUPPORTED_GEOMETRIES:
                        raise ValueError(
                            f"Layer '{layer_name}' contains unsupported geometry type '{geometry_type}'."
                        )
                    try:
                        min_lon, min_lat, max_lon, max_lat = geometry.bounds
                    except Exception as error:
                        raise ValueError(
                            f"Could not read geometry bounds in layer '{layer_name}': {error}"
                        ) from error
                    min_x, max_x = min(min_x, min_lon), max(max_x, max_lon)
                    min_y, max_y = min(min_y, min_lat), max(max_y, max_lat)
                    geometry_json = geometry_mapping(geometry)

                properties = {
                    field_name: _json_value(row[field_name], pandas)
                    for field_name in field_names
                }
                item = {
                    "type": "Feature",
                    "id": str(feature_id) if feature_id is not None else str(written),
                    "properties": properties,
                    "geometry": geometry_json,
                }
                if written:
                    output.write(",")
                output.write(json.dumps(item, ensure_ascii=False, allow_nan=False, default=str))
                written += 1

            if written == 0:
                raise ValueError(f"Feature layer '{layer_name}' contains no features.")
            if min_x == float("inf"):
                raise ValueError(f"Layer '{layer_name}' contains no supported geographic geometries.")
            output.write("]")
            if min_x != float("inf"):
                output.write(
                    ',"bbox":'
                    + json.dumps([min_x, min_y, max_x, max_y], allow_nan=False)
                )
            output.write("}")
    except Exception:
        output_path.unlink(missing_ok=True)
        raise

    return {"featureCount": written, "sourceCRS": source_crs}


def main(args):
    if len(args) < 3:
        raise ValueError("Usage: gdb_worker.py inspect ZIP EXTRACT_DIR | export GDB_DIR LAYER OUTPUT")
    action = args[0]
    if action == "inspect":
        gdb_path = extract_geodatabase(args[1], args[2])
        result = inspect_geodatabase(gdb_path)
    elif action == "export" and len(args) == 4:
        result = export_layer(args[1], args[2], args[3])
    else:
        raise ValueError("Invalid File Geodatabase worker command.")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
