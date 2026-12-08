"""Multi-band cloud-free Sentinel-2 composites on a fixed 10 m grid over Singapore.

For each band, every pixel is the median of its clear observations across all
low-cloud scenes in a date range. Clouds, shadows and snow are removed with the
scene classification layer (SCL). 20 m bands are resampled to 10 m.

Two composites are built on the identical grid:
- 2018-2019: matches the dates of the training labels (Meta canopy map, 2017-19).
- 2024-2025: the current period the model is applied to.
"""

from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pystac_client
import rasterio
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.windows import from_bounds

from pipeline.cells import SG_BBOX
from pipeline.config import RAW_DIR

STAC_URL = "https://earth-search.aws.element84.com/v1"
TILE = "MGRS-48NUG"  # the single Sentinel-2 tile covering Singapore
MAX_SCENE_CLOUD = 40
CLEAR_SCL = (4, 5, 6, 7)  # vegetation, bare soil, water, unclassified

# Earth Search asset name -> band name in the composite.
BANDS = {
    "blue": "B02", "green": "B03", "red": "B04",
    "rededge1": "B05", "rededge2": "B06", "rededge3": "B07",
    "nir": "B08", "nir08": "B8A", "swir16": "B11", "swir22": "B12",
}
PERIODS = {
    "2018_2019": "2018-01-01/2019-12-31",
    "2024_2025": "2024-01-01/2025-12-31",
}
OUT_DIR = RAW_DIR / "greenery_model"
READ_THREADS = 8
STRIP_ROWS = 512


def composite_path(period: str):
    return OUT_DIR / f"s2_composite_{period}.tif"


def _grid():
    """The fixed 10 m UTM grid: (transform, shape, crs), taken from the red band of any scene."""
    client = pystac_client.Client.open(STAC_URL)
    item = next(client.search(collections=["sentinel-2-l2a"], bbox=SG_BBOX, max_items=1,
                              query={"grid:code": {"eq": TILE}}).items())
    with rasterio.open(item.assets["red"].href) as src:
        to_utm = Transformer.from_crs("EPSG:4326", src.crs, always_xy=True)
        x0, y0 = to_utm.transform(SG_BBOX[0], SG_BBOX[1])
        x1, y1 = to_utm.transform(SG_BBOX[2], SG_BBOX[3])
        window = from_bounds(x0, y0, x1, y1, transform=src.transform).round_offsets().round_lengths()
        return src.window_transform(window), (int(window.height), int(window.width)), src.crs


def _read(href, transform, shape, resampling=Resampling.nearest):
    """Read the grid window of one asset, resampled to the 10 m shape."""
    with rasterio.open(href) as src:
        left, top = transform.c, transform.f
        right, bottom = left + shape[1] * transform.a, top + shape[0] * transform.e
        window = from_bounds(left, bottom, right, top, transform=src.transform)
        return src.read(1, window=window, out_shape=shape, boundless=True, fill_value=0, resampling=resampling)


def _offset(item) -> int:
    """DN offset to subtract. Baseline >= 04.00 adds +1000; Earth Search sometimes removes it already."""
    baseline = float(item.properties.get("s2:processing_baseline", "0"))
    applied = item.properties.get("earthsearch:boa_offset_applied", False)
    return 1000 if baseline >= 4.0 and not applied else 0


def build(period: str, force: bool = False):
    path = composite_path(period)
    if path.exists() and not force:
        return path
    transform, shape, crs = _grid()
    client = pystac_client.Client.open(STAC_URL)
    items = list(client.search(collections=["sentinel-2-l2a"], bbox=SG_BBOX, datetime=PERIODS[period],
                               query={"eo:cloud_cover": {"lt": MAX_SCENE_CLOUD}, "grid:code": {"eq": TILE}}).items())
    print(f"{period}: {len(items)} scenes")

    path.parent.mkdir(parents=True, exist_ok=True)
    final_path, path = path, path.with_suffix(".partial.tif")
    profile = dict(driver="GTiff", height=shape[0], width=shape[1], count=len(BANDS), dtype="int16",
                   crs=crs, transform=transform, nodata=-1, compress="deflate", tiled=True,
                   blockxsize=512, blockysize=512, BIGTIFF="IF_SAFER")
    never_clear = 0
    # Process in horizontal strips so memory stays under ~1 GB (the sandbox kills
    # processes above ~3 GB): scenes x strip rows x width, one band at a time.
    with rasterio.open(path, "w", **profile) as dst:
        for b, name in enumerate(BANDS.values(), start=1):
            dst.set_band_description(b, name)
        for r0 in range(0, shape[0], STRIP_ROWS):
            rows = min(STRIP_ROWS, shape[0] - r0)
            strip_t = transform * transform.translation(0, r0)
            strip_shape = (rows, shape[1])
            with ThreadPoolExecutor(READ_THREADS) as pool:
                masks = list(pool.map(lambda it: np.isin(_read(it.assets["scl"].href, strip_t, strip_shape), CLEAR_SCL), items))
            never_clear += int((np.sum(masks, axis=0) == 0).sum())
            for b, (asset, name) in enumerate(BANDS.items(), start=1):
                resampling = Resampling.nearest if name in ("B02", "B03", "B04", "B08") else Resampling.bilinear
                with ThreadPoolExecutor(READ_THREADS) as pool:
                    layers = list(pool.map(lambda it: _read(it.assets[asset].href, strip_t, strip_shape, resampling), items))
                stack = np.full((len(items), *strip_shape), np.nan, dtype="float32")
                for i, (layer, mask, item) in enumerate(zip(layers, masks, items)):
                    valid = mask & (layer > 0)
                    stack[i][valid] = layer[valid].astype("float32") - _offset(item)
                del layers
                with np.errstate(all="ignore"):
                    median = np.nanmedian(stack, axis=0)
                del stack
                out = np.where(np.isfinite(median), np.clip(median, 0, 32000), -1).astype("int16")
                dst.write(out, b, window=rasterio.windows.Window(0, r0, shape[1], rows))
            print(f"  rows {r0}-{r0 + rows} of {shape[0]} done", flush=True)
    print(f"  {never_clear / (shape[0] * shape[1]):.2%} of pixels never clear")
    path.rename(final_path)
    return final_path


if __name__ == "__main__":
    import sys

    for p in sys.argv[1:] or PERIODS:
        build(p)
