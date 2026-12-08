"""Phase 2: attach every data source to the grid squares.

Run from the backend/ folder:
    python -m pipeline.build_features            # use cached results where present
    python -m pipeline.build_features --refresh  # recompute every source

Each source's per-square table is cached in data/raw/cache/ so one source can be
rerun without redoing the slow ones. Outputs (committed):
- data/processed/grid_features.geojson: the grid with every metric attached
- data/processed/grid_features.csv: the same table without geometry
- data/processed/weather_stations.geojson: NEA stations and their summaries
"""

import argparse
from collections.abc import Callable

import geopandas as gpd
import pandas as pd

from pipeline.cells import load_grid
from pipeline.config import PROCESSED_DIR, RAW_DIR, WGS84

CACHE_DIR = RAW_DIR / "cache"
FEATURES_PATH = PROCESSED_DIR / "grid_features.geojson"
FEATURES_CSV = PROCESSED_DIR / "grid_features.csv"
STATIONS_PATH = PROCESSED_DIR / "weather_stations.geojson"


def _cached(name: str, compute: Callable[[], pd.DataFrame], refresh: bool) -> pd.DataFrame:
    path = CACHE_DIR / f"{name}.parquet"
    if path.exists() and not refresh:
        return pd.read_parquet(path)
    print(f"Computing {name}...")
    df = compute()
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    df.to_parquet(path)
    return df


def _weather(refresh: bool) -> pd.DataFrame:
    from pipeline.sources.weather import weather_by_cell

    stations_cache = CACHE_DIR / "stations.parquet"

    def compute():
        cells, stations = weather_by_cell()
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        stations.to_parquet(stations_cache)
        return cells

    cells = _cached("weather", compute, refresh)
    stations = pd.read_parquet(stations_cache).dropna(subset=["location_longitude"])
    gpd.GeoDataFrame(
        stations,
        geometry=gpd.points_from_xy(stations["location_longitude"], stations["location_latitude"]),
        crs=WGS84,
    ).to_file(STATIONS_PATH, driver="GeoJSON")
    return cells


def _lta(refresh: bool) -> pd.DataFrame | None:
    from pipeline.sources import lta

    if not (CACHE_DIR / "lta.parquet").exists() or refresh:
        if not lta.has_key():
            print(f"Skipping LTA DataMall (foot traffic, speed bands): set {lta.KEY_ENV} to include it.")
            return None
    return _cached("lta", lambda: lta.lta_by_cell(refresh=refresh), refresh)


def build(refresh: bool = False) -> gpd.GeoDataFrame:
    from pipeline.sources.landcover import landcover_by_cell
    from pipeline.sources.landsat import lst_by_cell
    from pipeline.sources.overture import overture_by_cell
    from pipeline.sources.sentinel2 import ndvi_by_cell

    tables = [
        _cached("landcover", landcover_by_cell, refresh),
        _cached("sentinel2", ndvi_by_cell, refresh),
        _cached("landsat", lst_by_cell, refresh),
        _weather(refresh),
        _cached("overture", overture_by_cell, refresh),
    ]
    lta = _lta(refresh)
    if lta is not None:
        tables.append(lta)

    grid = load_grid()
    for table in tables:
        grid = grid.merge(table, on="cell_id", how="left", validate="one_to_one")
    return grid


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--refresh", action="store_true", help="recompute every source")
    args = parser.parse_args()

    grid = build(refresh=args.refresh)
    out = grid.to_crs(WGS84)
    out.to_file(FEATURES_PATH, driver="GeoJSON", COORDINATE_PRECISION=6)
    out.drop(columns=["geometry", "planning_areas_all"]).to_csv(FEATURES_CSV, index=False)

    metrics = [c for c in grid.columns if c not in ("geometry", "planning_areas_all")]
    missing = grid[metrics].isna().sum()
    print(f"Wrote {FEATURES_PATH} ({len(grid)} squares, {len(metrics)} columns)")
    if missing.any():
        print("Columns with missing values (expected for squares with no buildings or no LTA-monitored roads):")
        print(missing[missing > 0].to_string())


if __name__ == "__main__":
    main()
