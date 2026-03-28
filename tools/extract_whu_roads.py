import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
DEFAULT_DATA_JS = DATA_DIR / "whuCampusData.js"
DEFAULT_GEOJSON = DATA_DIR / "whu_roads.geojson"
DEFAULT_JS = DATA_DIR / "whuRoadNetwork.js"
DEFAULT_OGR2OGR = Path(r"c:\gmt\bin\ogr2ogr.exe")

HIGHWAY_TYPES = [
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "residential",
    "unclassified",
    "service",
    "living_street",
    "pedestrian",
    "footway",
    "path",
    "cycleway",
    "steps",
    "track",
]


def parse_points(js_path: Path):
    text = js_path.read_text(encoding="utf-8")
    pattern = re.compile(r"lon:\s*([0-9.]+)\s*,\s*lat:\s*([0-9.]+)")
    points = [(float(lon), float(lat)) for lon, lat in pattern.findall(text)]
    if not points:
        raise RuntimeError(f"No coordinates were found in {js_path}.")
    return points


def build_bbox(points, lon_buffer=0.01, lat_buffer=0.008):
    lons = [lon for lon, _ in points]
    lats = [lat for _, lat in points]
    return (
        min(lons) - lon_buffer,
        min(lats) - lat_buffer,
        max(lons) + lon_buffer,
        max(lats) + lat_buffer,
    )


def build_where_clause():
    values = ", ".join(f"'{item}'" for item in HIGHWAY_TYPES)
    return f"highway IN ({values})"


def run_ogr2ogr(ogr2ogr_path: Path, pbf_path: Path, geojson_path: Path, bbox):
    min_lon, min_lat, max_lon, max_lat = bbox
    command = [
        str(ogr2ogr_path),
        "-f",
        "GeoJSON",
        str(geojson_path),
        str(pbf_path),
        "lines",
        "-spat",
        f"{min_lon:.8f}",
        f"{min_lat:.8f}",
        f"{max_lon:.8f}",
        f"{max_lat:.8f}",
        "-select",
        "osm_id,name,highway,z_order,other_tags",
        "-where",
        build_where_clause(),
    ]
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(result.stderr or result.stdout or "ogr2ogr failed.")
    return result


def clean_feature(feature):
    properties = feature.get("properties", {})
    cleaned = {
        "type": "Feature",
        "properties": {
            "osm_id": properties.get("osm_id"),
            "name": properties.get("name") or "",
            "highway": properties.get("highway") or "",
            "z_order": properties.get("z_order") or 0,
        },
        "geometry": feature.get("geometry"),
    }
    if properties.get("other_tags"):
        cleaned["properties"]["other_tags"] = properties["other_tags"]
    return cleaned


def postprocess_geojson(geojson_path: Path, bbox):
    raw = json.loads(geojson_path.read_text(encoding="utf-8"))
    cleaned_features = []
    for feature in raw.get("features", []):
        geometry = feature.get("geometry") or {}
        if geometry.get("type") != "LineString":
            continue
        if not geometry.get("coordinates"):
            continue
        cleaned_features.append(clean_feature(feature))

    cleaned = {
        "type": "FeatureCollection",
        "name": "whu_roads",
        "bbox": [round(value, 8) for value in bbox],
        "featureCount": len(cleaned_features),
        "features": cleaned_features,
    }
    geojson_path.write_text(
        json.dumps(cleaned, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    return cleaned


def write_js_module(js_path: Path, data):
    content = "var WHU_ROAD_NETWORK = " + json.dumps(
        data, ensure_ascii=False, separators=(",", ":")
    ) + ";\n"
    js_path.write_text(content, encoding="utf-8")


def main():
    if len(sys.argv) < 2:
        raise SystemExit("Usage: python tools/extract_whu_roads.py <path-to-osm-pbf>")

    pbf_path = Path(sys.argv[1]).expanduser().resolve()
    if not pbf_path.exists():
        raise FileNotFoundError(f"OSM PBF not found: {pbf_path}")
    if not DEFAULT_OGR2OGR.exists():
        raise FileNotFoundError(f"ogr2ogr not found: {DEFAULT_OGR2OGR}")

    points = parse_points(DEFAULT_DATA_JS)
    bbox = build_bbox(points)
    result = run_ogr2ogr(DEFAULT_OGR2OGR, pbf_path, DEFAULT_GEOJSON, bbox)
    cleaned = postprocess_geojson(DEFAULT_GEOJSON, bbox)
    write_js_module(DEFAULT_JS, cleaned)

    warnings = (result.stderr or "").strip()
    if warnings:
        print("ogr2ogr warnings:")
        print(warnings)
        print()

    print("WHU road extraction completed.")
    print(f"Input PBF: {pbf_path}")
    print("BBox: " + ", ".join(f"{value:.6f}" for value in bbox))
    print(f"Features: {cleaned['featureCount']}")
    print(f"GeoJSON: {DEFAULT_GEOJSON}")
    print(f"JS: {DEFAULT_JS}")


if __name__ == "__main__":
    main()
