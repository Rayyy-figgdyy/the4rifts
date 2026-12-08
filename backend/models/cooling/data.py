"""Per-square feature table for the cooling model.

Joins Phase 2 (grid_features), Phase 3 (grid_status) and Phase 4 (greenery_model)
outputs on cell_id, and adds distance to the coast.
"""

import geopandas as gpd
import numpy as np
import pandas as pd

from pipeline.config import PROCESSED_DIR, SVY21
from pipeline.sources.planning_areas import load_planning_areas

# Features the model uses, with the direction its prediction is forced to follow
# as the feature increases (-1 = cooler, +1 = hotter, 0 = learned freely).
FEATURES = {
    "tree_canopy_pct": -1,        # Phase 4 model
    "other_green_pct": -1,        # greenery that isn't tree canopy (grass, shrubs, rooftop gardens)
    "water_pct": -1,
    "building_footprint_pct": 1,
    "building_mean_height_m": 0,  # tall buildings add shade but also block breeze
    "main_road_km": 1,            # expressway + major road length in the square
    "coast_km": 0,                # sea breeze
    "svy21_x": 0,                 # regional position (west/east, north/south)
    "svy21_y": 0,
}
TARGET = "lst_median_c"


def load_table() -> gpd.GeoDataFrame:
    grid = gpd.read_file(PROCESSED_DIR / "grid_features.geojson").to_crs(SVY21)
    status = pd.read_csv(PROCESSED_DIR / "grid_status.csv")[["cell_id", "greenery_pct", "water_pct", "tmax_mean_c"]]
    greenery = pd.read_csv(PROCESSED_DIR / "greenery_model.csv")[["cell_id", "tree_canopy_pct"]]
    t = grid.drop(columns=["tmax_mean_c"]).merge(status, on="cell_id").merge(greenery, on="cell_id")

    t["other_green_pct"] = (t["greenery_pct"] - t["tree_canopy_pct"]).clip(lower=0)
    t["main_road_km"] = t["road_expressway_km"] + t["road_major_km"]
    t["building_mean_height_m"] = t["building_mean_height_m"].fillna(0)
    coastline = load_planning_areas().union_all().boundary
    t["coast_km"] = t.geometry.centroid.distance(coastline) / 1000
    return t


def model_rows(t: pd.DataFrame) -> pd.Series:
    """Squares used to train: at least 30% land and with a surface temperature."""
    return (t["land_fraction"] >= 0.3) & t[TARGET].notna()


def feature_matrix(t: pd.DataFrame) -> np.ndarray:
    return t[list(FEATURES)].to_numpy(dtype="float64")
