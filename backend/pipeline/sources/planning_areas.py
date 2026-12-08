"""URA Master Plan 2025 planning area boundaries."""

import geopandas as gpd

from pipeline.config import RAW_DIR, SVY21
from pipeline.sources.datagov import download_dataset

# "Master Plan 2025 Planning Area Boundary (No Sea)" on data.gov.sg.
DATASET_ID = "d_2cc750190544007400b2cfd5d7f53209"
RAW_PATH = RAW_DIR / "mp2025_planning_areas.geojson"


def load_planning_areas() -> gpd.GeoDataFrame:
    """Return the 55 planning areas in SVY21, with columns planning_area, region, geometry.

    The "No Sea" boundaries exclude the sea but still include offshore islands
    and inland water such as reservoirs (~797 km² in total).
    """
    download_dataset(DATASET_ID, RAW_PATH)
    areas = gpd.read_file(RAW_PATH).to_crs(SVY21)
    areas = areas.rename(columns={"PLN_AREA_N": "planning_area", "REGION_N": "region"})
    areas["planning_area"] = areas["planning_area"].str.title()
    areas["region"] = areas["region"].str.title()
    # Fix any invalid rings so overlay operations don't fail.
    areas["geometry"] = areas.geometry.make_valid()
    return areas[["planning_area", "region", "geometry"]]
