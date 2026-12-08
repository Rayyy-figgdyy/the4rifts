"""Phase 1: build the 1 km x 1 km grid over Singapore.

Run from the backend/ folder:
    python -m pipeline.build_grid

Output: data/processed/grid.geojson (WGS84), one feature per grid square.

How the grid is built:
- Squares are laid out in SVY21 (metres) and snapped to whole-kilometre
  coordinates, so every square is exactly 1 km x 1 km and the grid is stable
  between runs.
- Each square's ID is the SVY21 easting and northing of its south-west
  corner in km, e.g. "E29-N31".
- A square is kept if at least MIN_LAND_FRACTION of it lies inside a
  planning area (i.e. on land, not sea). Mostly-sea slivers along the coast
  are dropped because a greenery % over a few hectares of land would be
  misleading.
- Each square is tagged with the planning area covering most of its land.
  All overlapping planning areas and their shares are kept too, since many
  squares straddle a boundary.
"""

import math

import geopandas as gpd
import pandas as pd
from shapely.geometry import box

from pipeline.config import CELL_SIZE_M, GRID_PATH, SVY21, WGS84
from pipeline.sources.planning_areas import load_planning_areas

MIN_LAND_FRACTION = 0.10
CELL_AREA_M2 = CELL_SIZE_M * CELL_SIZE_M

# Offshore planning areas (e.g. Jurong Island, Pulau Tekong). Their squares are
# shown on the map and still flagged, but left out of the priority list,
# because the public can't access them and planners can't green them like
# residential or commercial areas. Decided by the team; see steering file.
PRIORITY_EXCLUDED_AREAS = {"Western Islands", "North-Eastern Islands"}


def make_square_grid(bounds: tuple[float, float, float, float]) -> gpd.GeoDataFrame:
    """Return every 1 km square covering `bounds` (SVY21), snapped to whole km."""
    minx, miny, maxx, maxy = bounds
    x0 = math.floor(minx / CELL_SIZE_M) * CELL_SIZE_M
    y0 = math.floor(miny / CELL_SIZE_M) * CELL_SIZE_M
    x1 = math.ceil(maxx / CELL_SIZE_M) * CELL_SIZE_M
    y1 = math.ceil(maxy / CELL_SIZE_M) * CELL_SIZE_M

    rows = []
    for x in range(x0, x1, CELL_SIZE_M):
        for y in range(y0, y1, CELL_SIZE_M):
            rows.append(
                {
                    "cell_id": f"E{x // 1000}-N{y // 1000}",
                    "svy21_x": x,
                    "svy21_y": y,
                    "geometry": box(x, y, x + CELL_SIZE_M, y + CELL_SIZE_M),
                }
            )
    return gpd.GeoDataFrame(rows, crs=SVY21)


def build_grid() -> gpd.GeoDataFrame:
    areas = load_planning_areas()
    grid = make_square_grid(tuple(areas.total_bounds))

    # Pieces of each square that fall inside each planning area.
    pieces = gpd.overlay(grid, areas, how="intersection", keep_geom_type=True)
    pieces["piece_area_m2"] = pieces.geometry.area

    land = pieces.groupby("cell_id")["piece_area_m2"].sum().rename("land_area_m2")
    grid = grid.merge(land, on="cell_id", how="inner")
    grid["land_fraction"] = grid["land_area_m2"] / CELL_AREA_M2
    grid = grid[grid["land_fraction"] >= MIN_LAND_FRACTION].copy()

    # Share of each square's land in each planning area, largest first.
    pieces = pieces[pieces["cell_id"].isin(grid["cell_id"])]
    per_area = (
        pieces.groupby(["cell_id", "planning_area", "region"])["piece_area_m2"]
        .sum()
        .reset_index()
        .merge(land, on="cell_id")
    )
    per_area["share"] = per_area["piece_area_m2"] / per_area["land_area_m2"]
    per_area = per_area.sort_values(["cell_id", "share"], ascending=[True, False])

    primary = per_area.groupby("cell_id").first()[["planning_area", "region", "share"]]
    primary = primary.rename(columns={"share": "planning_area_share"})
    all_areas = per_area.groupby("cell_id").apply(
        lambda df: [
            {"name": n, "share": round(s, 3)} for n, s in zip(df["planning_area"], df["share"])
        ],
        include_groups=False,
    )
    grid = grid.merge(primary, on="cell_id").merge(
        all_areas.rename("planning_areas_all"), on="cell_id"
    )

    centroids = grid.geometry.centroid.to_crs(WGS84)
    grid["centroid_lon"] = centroids.x.round(6)
    grid["centroid_lat"] = centroids.y.round(6)
    grid["land_area_km2"] = (grid["land_area_m2"] / 1e6).round(4)
    grid["land_fraction"] = grid["land_fraction"].round(4)
    grid["planning_area_share"] = grid["planning_area_share"].round(3)
    grid["priority_excluded"] = grid["planning_area"].isin(PRIORITY_EXCLUDED_AREAS)

    columns = [
        "cell_id",
        "svy21_x",
        "svy21_y",
        "land_area_km2",
        "land_fraction",
        "planning_area",
        "region",
        "planning_area_share",
        "planning_areas_all",
        "priority_excluded",
        "centroid_lon",
        "centroid_lat",
        "geometry",
    ]
    return grid[columns].sort_values(["svy21_y", "svy21_x"]).reset_index(drop=True)


def summarise(grid: gpd.GeoDataFrame, total_land_km2: float) -> None:
    kept = grid["land_area_km2"].sum()
    print(f"Squares kept: {len(grid)}")
    print(f"Full-land squares (>=99% land): {(grid['land_fraction'] >= 0.99).sum()}")
    print(f"Land covered: {kept:.1f} of {total_land_km2:.1f} km² ({kept / total_land_km2:.1%})")
    print(f"Planning areas with a primary square: {grid['planning_area'].nunique()} of 55")
    print(f"Squares left out of the priority list (offshore islands): {grid['priority_excluded'].sum()}")


def main() -> None:
    grid = build_grid()
    GRID_PATH.parent.mkdir(parents=True, exist_ok=True)
    out = grid.to_crs(WGS84)
    out.to_file(GRID_PATH, driver="GeoJSON", COORDINATE_PRECISION=6)
    total_land = load_planning_areas().area.sum() / 1e6
    summarise(grid, total_land)
    print(f"Wrote {GRID_PATH}")


if __name__ == "__main__":
    pd.set_option("display.width", 120)
    main()
