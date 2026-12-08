"""Buildings and roads per grid square, from Overture Maps.

Overture combines OpenStreetMap with building outlines from Microsoft and
Google, so it covers more buildings than OpenStreetMap alone.

Building heights, in order of preference:
1. Overture's own height, or floor count x 3 m (~13% of buildings).
2. NUS HDB 3D model (2019), matched by footprint.
3. HDB's current block register (floors x metres per floor), located by address.
4. A 10 m default. Each square records how much of its footprint has a real height.

Tested and rejected: GlobalBuildingAtlas (TUM, 2025) and GHSL building height
(JRC, 100 m). Against 10,966 HDB blocks with known heights, both put the median
block at ~57% of its real height and showed almost no correlation (r < 0.1)
block by block, so they would add error rather than remove it.

Source: Overture Maps Foundation, release below (ODbL for OSM-derived data).
Queried directly from Overture's public S3 bucket with DuckDB.
"""

import json

import duckdb
import geopandas as gpd
import numpy as np
import pandas as pd
import requests
import shapely

from pipeline.cells import SG_BBOX, load_land_cells
from pipeline.config import RAW_DIR, SVY21
from pipeline.sources.hdb import load_hdb_points, metres_per_floor

RELEASE = "2026-11-18.0"
BASE = f"s3://overturemaps-us-west-2/release/{RELEASE}"
BUILDINGS_PATH = RAW_DIR / "overture" / "buildings.parquet"
ROADS_PATH = RAW_DIR / "overture" / "roads.parquet"
ADDRESSES_PATH = RAW_DIR / "overture" / "addresses.parquet"
HDB3D_URL = "https://raw.githubusercontent.com/ualsg/hdb3d-data/master/hdb.json"
HDB3D_PATH = RAW_DIR / "hdb3d" / "hdb.json"

METRES_PER_FLOOR = 3.0
DEFAULT_HEIGHT_M = 10.0  # ~3 storeys, for buildings with no height or floor count

ROAD_GROUPS = {
    "road_expressway_km": ["motorway", "trunk"],
    "road_major_km": ["primary", "secondary"],
    "road_minor_km": ["tertiary", "residential", "unclassified", "living_street"],
}


def _connect() -> duckdb.DuckDBPyConnection:
    # DuckDB stores extensions under $HOME; fall back to a writable folder.
    home = RAW_DIR / ".duckdb"
    home.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.sql(f"SET home_directory='{home}'")
    con.sql("INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
    return con


def _bbox_filter() -> str:
    x0, y0, x1, y1 = SG_BBOX
    return f"bbox.xmin <= {x1} AND bbox.xmax >= {x0} AND bbox.ymin <= {y1} AND bbox.ymax >= {y0}"


def download(force: bool = False) -> None:
    if BUILDINGS_PATH.exists() and ROADS_PATH.exists() and ADDRESSES_PATH.exists() and not force:
        return
    BUILDINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = _connect()
    con.sql(
        f"""COPY (
            SELECT number, street, postcode, ST_X(geometry) AS lon, ST_Y(geometry) AS lat
            FROM read_parquet('{BASE}/theme=addresses/type=address/*', hive_partitioning=1)
            WHERE country = 'SG' AND {_bbox_filter()}
        ) TO '{ADDRESSES_PATH}' (FORMAT parquet)"""
    )
    con.sql(
        f"""COPY (
            SELECT id, height, num_floors, subtype, class, ST_AsWKB(geometry) AS wkb
            FROM read_parquet('{BASE}/theme=buildings/type=building/*', hive_partitioning=1)
            WHERE {_bbox_filter()}
        ) TO '{BUILDINGS_PATH}' (FORMAT parquet)"""
    )
    con.sql(
        f"""COPY (
            SELECT id, class, ST_AsWKB(geometry) AS wkb
            FROM read_parquet('{BASE}/theme=transportation/type=segment/*', hive_partitioning=1)
            WHERE subtype = 'road' AND {_bbox_filter()}
        ) TO '{ROADS_PATH}' (FORMAT parquet)"""
    )


def _read(path) -> gpd.GeoDataFrame:
    df = pd.read_parquet(path)
    geom = shapely.from_wkb(df.pop("wkb").map(bytes))
    return gpd.GeoDataFrame(df, geometry=geom, crs="EPSG:4326").to_crs(SVY21)


def load_hdb_footprints() -> gpd.GeoDataFrame:
    """HDB block footprints and heights from the NUS Urban Analytics Lab 3D model.

    Source: Biljecki F (2020), https://github.com/ualsg/hdb3d-data (CityJSON, EPSG:3414).
    The footprint is the solid's ground face (all vertices at z = 0).
    """
    if not HDB3D_PATH.exists():
        HDB3D_PATH.parent.mkdir(parents=True, exist_ok=True)
        resp = requests.get(HDB3D_URL, timeout=300)
        resp.raise_for_status()
        HDB3D_PATH.write_bytes(resp.content)

    model = json.loads(HDB3D_PATH.read_text())
    vertices = np.asarray(model["vertices"], dtype=float)
    rows = []
    for obj in model["CityObjects"].values():
        height = obj.get("attributes", {}).get("height")
        if not height:
            continue
        for geom in obj.get("geometry", []):
            for shell in geom["boundaries"]:
                for face in shell:
                    ring = vertices[face[0]]
                    if np.all(ring[:, 2] == 0) and len(ring) >= 3:
                        poly = shapely.Polygon(ring[:, :2])
                        if poly.is_valid and poly.area > 0:
                            rows.append({"hdb_height_m": float(height), "geometry": poly})
    return gpd.GeoDataFrame(rows, crs=SVY21)


def _fill_hdb_heights(b: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Where Overture has no height, use the HDB height of the block under the building's centre."""
    hdb = load_hdb_footprints()
    points = gpd.GeoDataFrame(geometry=b.geometry.representative_point(), crs=SVY21)
    hit = gpd.sjoin(points, hdb, how="inner", predicate="within")
    hdb_height = hit.groupby(level=0)["hdb_height_m"].max()
    missing = b["height_m"].isna()
    b.loc[missing, "height_m"] = hdb_height.reindex(b.index[missing])
    print(f"HDB 3D: {len(hdb):,} blocks, filled height for {b.index[missing].isin(hdb_height.index).sum():,} buildings")
    return b


def _fill_hdb_register_heights(b: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Where there's still no height, use HDB's register (floors x metres per floor).

    Covers blocks built after the 2019 3D model. Each register record is located
    by its Overture address point; the building containing that point gets the height.
    """
    floor_m = metres_per_floor(HDB3D_PATH)
    points = load_hdb_points(pd.read_parquet(ADDRESSES_PATH))
    points["register_height_m"] = points["max_floor_lvl"] * floor_m
    missing = b.index[b["height_m"].isna()]
    hit = gpd.sjoin(b.loc[missing, ["geometry"]], points[["register_height_m", "geometry"]], how="inner", predicate="contains")
    register_height = hit.groupby(level=0)["register_height_m"].max()
    b.loc[register_height.index, "height_m"] = register_height
    print(f"HDB register: {floor_m:.2f} m per floor, filled height for {len(register_height):,} more buildings")
    return b


def buildings_by_cell(cells: gpd.GeoDataFrame) -> pd.DataFrame:
    b = _read(BUILDINGS_PATH)
    b = b[b.geometry.geom_type.isin(["Polygon", "MultiPolygon"])].copy()
    b["geometry"] = b.geometry.make_valid()

    b["height_m"] = b["height"].fillna(b["num_floors"] * METRES_PER_FLOOR)
    b = _fill_hdb_heights(b)
    b = _fill_hdb_register_heights(b)
    measured = b["height_m"].notna()
    b["height_m"] = b["height_m"].fillna(DEFAULT_HEIGHT_M)
    b["height_measured"] = measured

    pieces = gpd.overlay(b[["height_m", "height_measured", "geometry"]], cells, how="intersection", keep_geom_type=True)
    pieces["area"] = pieces.geometry.area
    pieces["volume"] = pieces["area"] * pieces["height_m"]
    pieces["measured_area"] = pieces["area"] * pieces["height_measured"]

    g = pieces.groupby("cell_id")
    out = pd.DataFrame(
        {
            "building_footprint_m2": g["area"].sum(),
            "building_volume_m3": g["volume"].sum(),
            "building_max_height_m": g["height_m"].max(),
            "building_height_measured_share": g["measured_area"].sum() / g["area"].sum(),
            "building_count": g.size(),
        }
    )
    out["building_mean_height_m"] = out["building_volume_m3"] / out["building_footprint_m2"]
    print(f"Buildings: {len(b):,} total, {measured.mean():.0%} with a measured height")
    return out


def roads_by_cell(cells: gpd.GeoDataFrame) -> pd.DataFrame:
    r = _read(ROADS_PATH)
    pieces = gpd.overlay(r[["class", "geometry"]], cells, how="intersection", keep_geom_type=True)
    pieces["km"] = pieces.geometry.length / 1000
    out = pd.DataFrame(index=pd.Index(cells["cell_id"], name="cell_id"))
    for col, classes in ROAD_GROUPS.items():
        out[col] = pieces[pieces["class"].isin(classes)].groupby("cell_id")["km"].sum()
    print(f"Roads: {len(r):,} segments")
    return out


def overture_by_cell() -> pd.DataFrame:
    download()
    cells = load_land_cells()
    cells = cells[~cells.geometry.is_empty]
    land_m2 = cells.set_index("cell_id").geometry.area

    out = pd.DataFrame(index=pd.Index(cells["cell_id"], name="cell_id"))
    out = out.join(buildings_by_cell(cells)).join(roads_by_cell(cells))
    fill_zero = [c for c in out.columns if c not in ("building_height_measured_share", "building_mean_height_m", "building_max_height_m")]
    out[fill_zero] = out[fill_zero].fillna(0)

    out["building_footprint_pct"] = out["building_footprint_m2"] / land_m2 * 100
    # Built volume spread evenly over the square's land: m³ of building per m² of land.
    out["built_volume_density_m"] = out["building_volume_m3"] / land_m2
    out = out.reset_index()
    out["building_count"] = out["building_count"].astype(int)
    return out.round(3)
