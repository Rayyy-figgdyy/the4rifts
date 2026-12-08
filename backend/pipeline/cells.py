"""Helpers for attaching data to the Phase 1 grid squares."""

import geopandas as gpd
import numpy as np
import pandas as pd
from rasterio.features import rasterize

from pipeline.config import GRID_PATH, SVY21
from pipeline.sources.planning_areas import load_planning_areas

# Bounding box of the grid in WGS84 (lon/lat), used to query satellite and map data.
SG_BBOX = (103.59, 1.15, 104.10, 1.48)


def load_grid() -> gpd.GeoDataFrame:
    """The Phase 1 grid in SVY21, one row per 1 km square."""
    return gpd.read_file(GRID_PATH).to_crs(SVY21)


def load_land_cells() -> gpd.GeoDataFrame:
    """Each grid square clipped to land (the planning-area boundaries), in SVY21.

    Values are calculated over this clipped shape, so sea never counts towards
    a square's percentages.
    """
    grid = load_grid()[["cell_id", "geometry"]]
    land = load_planning_areas().union_all()
    grid["geometry"] = grid.geometry.intersection(land)
    return grid


def cell_index_raster(cells: gpd.GeoDataFrame, transform, shape, crs) -> np.ndarray:
    """Burn cell positions (1..n) into a raster matching (transform, shape, crs).

    0 means the pixel is outside every land cell. A pixel belongs to a cell
    if its centre falls inside the cell's land shape.
    """
    projected = cells.to_crs(crs)
    shapes = ((geom, i + 1) for i, geom in enumerate(projected.geometry) if not geom.is_empty)
    return rasterize(shapes, out_shape=shape, transform=transform, fill=0, dtype="int32")


def zonal_class_fractions(
    index: np.ndarray, values: np.ndarray, n_cells: int, classes: dict[int, str]
) -> pd.DataFrame:
    """Share of each cell's valid pixels that fall in each class. Rows are cell positions."""
    valid = index > 0
    idx = index[valid]
    vals = values[valid]
    total = np.bincount(idx, minlength=n_cells + 1)[1:].astype(float)
    out = {}
    for code, name in classes.items():
        counts = np.bincount(idx[vals == code], minlength=n_cells + 1)[1:]
        out[name] = np.divide(counts, total, out=np.full(n_cells, np.nan), where=total > 0)
    out["pixel_count"] = total
    return pd.DataFrame(out)


def zonal_mean(index: np.ndarray, values: np.ndarray, n_cells: int) -> tuple[np.ndarray, np.ndarray]:
    """Mean of non-NaN pixel values per cell, and the number of pixels used."""
    ok = (index > 0) & np.isfinite(values)
    idx = index[ok]
    sums = np.bincount(idx, weights=values[ok], minlength=n_cells + 1)[1:]
    counts = np.bincount(idx, minlength=n_cells + 1)[1:].astype(float)
    means = np.divide(sums, counts, out=np.full(n_cells, np.nan), where=counts > 0)
    return means, counts


def cell_pixel_totals(index: np.ndarray, n_cells: int) -> np.ndarray:
    """Number of land pixels in each cell."""
    return np.bincount(index[index > 0], minlength=n_cells + 1)[1:].astype(float)
