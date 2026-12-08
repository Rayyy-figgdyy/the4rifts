"""ESA WorldCover 2021 (10 m land cover) class shares per grid square.

Source: ESA WorldCover 10 m 2021 v200, https://esa-worldcover.org (CC BY 4.0).
One tile (N00E102) covers all of Singapore; only the Singapore window is read.
"""

import pandas as pd
import rasterio
from rasterio.windows import from_bounds

from pipeline.cells import SG_BBOX, cell_index_raster, load_land_cells, zonal_class_fractions

TILE_URL = (
    "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
    "ESA_WorldCover_10m_2021_v200_N00E102_Map.tif"
)

# WorldCover class codes -> output column names.
CLASSES = {
    10: "lc_tree",
    20: "lc_shrub",
    30: "lc_grass",
    40: "lc_cropland",
    50: "lc_built",
    60: "lc_bare",
    80: "lc_water",
    90: "lc_wetland",
    95: "lc_mangrove",
}


def landcover_by_cell() -> pd.DataFrame:
    cells = load_land_cells()
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
        with rasterio.open(TILE_URL) as src:
            window = from_bounds(*SG_BBOX, transform=src.transform).round_offsets().round_lengths()
            data = src.read(1, window=window)
            transform = src.window_transform(window)
            crs = src.crs

    index = cell_index_raster(cells, transform, data.shape, crs)
    fractions = zonal_class_fractions(index, data, len(cells), CLASSES).round(4)
    fractions = fractions.drop(columns="pixel_count")
    fractions.insert(0, "cell_id", cells["cell_id"].values)
    return fractions
