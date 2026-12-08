"""Shared settings for the data pipeline."""

from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = BACKEND_DIR / "data" / "raw"  # downloads, not committed
PROCESSED_DIR = BACKEND_DIR / "data" / "processed"  # pipeline outputs, committed

# SVY21 / Singapore TM: Singapore's official projected CRS, in metres.
# All area and distance calculations happen in this CRS.
SVY21 = "EPSG:3414"
# WGS84 lat/lon: what web maps (MapLibre) expect.
WGS84 = "EPSG:4326"

CELL_SIZE_M = 1000

GRID_PATH = PROCESSED_DIR / "grid.geojson"
