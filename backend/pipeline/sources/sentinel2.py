"""Sentinel-2 NDVI (vegetation index) per grid square.

Builds a cloud-free composite: for every 10 m pixel, the median NDVI across
all clear observations from low-cloud 2024-2025 scenes. Clouds and shadows
are removed with the scene classification layer (SCL).

Source: Sentinel-2 L2A via Element 84 Earth Search (Copernicus data, free and open).
The composite is also saved to data/raw/ for the Phase 4 greenery model.
"""

import numpy as np
import pandas as pd
import pystac_client
import rasterio
from pyproj import Transformer
from rasterio.windows import from_bounds

from pipeline.cells import SG_BBOX, cell_index_raster, load_land_cells, zonal_mean
from pipeline.config import RAW_DIR

STAC_URL = "https://earth-search.aws.element84.com/v1"
DATE_RANGE = "2024-01-01/2025-12-31"
MAX_SCENE_CLOUD = 40
# SCL classes treated as clear: vegetation, bare soil, water, unclassified.
CLEAR_SCL = (4, 5, 6, 7)
COMPOSITE_PATH = RAW_DIR / "sentinel2" / "ndvi_median_2024_2025.tif"


def _read(href: str, bounds, out_shape=None):
    with rasterio.open(href) as src:
        window = from_bounds(*bounds, transform=src.transform)
        kwargs = {"window": window, "boundless": True, "fill_value": 0}
        if out_shape is not None:
            kwargs["out_shape"] = out_shape  # nearest-neighbour upsampling for 20 m SCL
        return src.read(1, **kwargs), src.crs


def build_composite() -> tuple[np.ndarray, object, object, int]:
    """Return (median NDVI array, transform, crs, number of scenes used)."""
    client = pystac_client.Client.open(STAC_URL)
    items = list(
        client.search(
            collections=["sentinel-2-l2a"],
            bbox=SG_BBOX,
            datetime=DATE_RANGE,
            query={"eo:cloud_cover": {"lt": MAX_SCENE_CLOUD}, "grid:code": {"eq": "MGRS-48NUG"}},
        ).items()
    )
    if not items:
        raise RuntimeError("No Sentinel-2 scenes found")

    with rasterio.open(items[0].assets["red"].href) as src:
        crs = src.crs
        to_utm = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
        x0, y0 = to_utm.transform(SG_BBOX[0], SG_BBOX[1])
        x1, y1 = to_utm.transform(SG_BBOX[2], SG_BBOX[3])
        bounds = (x0, y0, x1, y1)
        window = from_bounds(*bounds, transform=src.transform)
        transform = src.window_transform(window)

    layers = []
    for item in items:
        red, _ = _read(item.assets["red"].href, bounds)
        nir, _ = _read(item.assets["nir"].href, bounds)
        scl, _ = _read(item.assets["scl"].href, bounds, out_shape=red.shape)
        # Processing baseline >= 04.00 adds +1000 to DNs. Earth Search removes it
        # already when earthsearch:boa_offset_applied is true, so only subtract it otherwise.
        baseline = float(item.properties.get("s2:processing_baseline", "0"))
        already_applied = item.properties.get("earthsearch:boa_offset_applied", False)
        offset = 1000 if baseline >= 4.0 and not already_applied else 0
        red = (red.astype("float32") - offset) / 10000
        nir = (nir.astype("float32") - offset) / 10000
        clear = np.isin(scl, CLEAR_SCL) & (red > 0) & (nir > 0)
        ndvi = np.full(red.shape, np.nan, dtype="float32")
        np.divide(nir - red, nir + red, out=ndvi, where=clear)
        layers.append(ndvi)
        print(f"  {item.id}: {np.isfinite(ndvi).mean():.0%} clear")

    composite = np.nanmedian(np.stack(layers), axis=0).astype("float32")
    return composite, transform, crs, len(items)


def save_composite(composite, transform, crs) -> None:
    COMPOSITE_PATH.parent.mkdir(parents=True, exist_ok=True)
    profile = dict(
        driver="GTiff", height=composite.shape[0], width=composite.shape[1], count=1,
        dtype="float32", crs=crs, transform=transform, nodata=np.nan, compress="deflate",
    )
    with rasterio.open(COMPOSITE_PATH, "w", **profile) as dst:
        dst.write(composite, 1)


def ndvi_by_cell() -> pd.DataFrame:
    composite, transform, crs, n_scenes = build_composite()
    save_composite(composite, transform, crs)
    cells = load_land_cells()
    index = cell_index_raster(cells, transform, composite.shape, crs)
    n = len(cells)

    mean, counts = zonal_mean(index, composite, n)
    out = pd.DataFrame({"cell_id": cells["cell_id"].values, "ndvi_mean": mean.round(3)})
    # Share of clear land pixels above common vegetation thresholds.
    for threshold in (0.3, 0.5):
        above = np.where(np.isfinite(composite), (composite >= threshold).astype("float32"), np.nan)
        share, _ = zonal_mean(index, above, n)
        out[f"ndvi_share_ge_{str(threshold).replace('.', '_')}"] = share.round(4)
    out["ndvi_clear_pixels"] = counts.astype(int)
    print(f"Sentinel-2: {n_scenes} scenes in composite")
    return out
