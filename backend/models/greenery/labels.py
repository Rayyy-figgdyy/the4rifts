"""Training labels: the fraction of each 10 m pixel that is green, from ~1 m data.

Label = tree canopy fraction + low vegetation, combined as
    green = canopy + (1 - canopy) * low_vegetation

- Tree canopy: share of the pixel's ~1.2 m cells with canopy height >= 2 m in
  Meta / WRI's High Resolution Canopy Height Map (Tolan et al. 2024, CC BY 4.0;
  imagery 2017-2019). At ~1 m this sees individual street trees, which 10 m
  land-cover maps label as "built".
- Low vegetation (grass, crops, wetland): 1 where ESA WorldCover 2020 (v100,
  CC BY 4.0) classes the pixel as grassland, cropland or herbaceous wetland,
  else 0. Grass verges narrower than a pixel are missed.

The canopy map is from 2017-2019, so labels are paired with the 2018-2019
Sentinel-2 composite.
"""

import numpy as np
import rasterio
from rasterio.warp import Resampling, reproject, transform_bounds
from rasterio.windows import from_bounds

from pipeline.config import RAW_DIR

CHM_DIR = RAW_DIR / "meta_chm"
CHM_BASE = "https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm"
CHM_TILES = ["132232213", "132232231", "132232302", "132232320"]  # quadkeys covering Singapore
CANOPY_MIN_HEIGHT_M = 2
WORLDCOVER_2020_URL = (
    "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v100/2020/map/"
    "ESA_WorldCover_10m_2020_v100_N00E102_Map.tif"
)
LOW_VEGETATION_CLASSES = (30, 40, 90)  # grassland, cropland, herbaceous wetland
LABELS_PATH = RAW_DIR / "greenery_model" / "labels_2018_2019.tif"
CHUNK_ROWS = 100  # 1 km strips; keeps the ~1 m read under ~0.5 GB (sandbox memory limit ~3 GB)


def _ensure_chm_tiles() -> list:
    import requests

    paths = []
    for quadkey in CHM_TILES:
        path = CHM_DIR / f"chm_{quadkey}.tif"
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            with requests.get(f"{CHM_BASE}/{quadkey}.tif", stream=True, timeout=600) as resp:
                resp.raise_for_status()
                with open(path, "wb") as f:
                    for block in resp.iter_content(1 << 22):
                        f.write(block)
        paths.append(path)
    return paths


def canopy_fraction(transform, shape, crs) -> np.ndarray:
    """Share of each 10 m pixel with canopy >= 2 m, averaged from the ~1.2 m map."""
    out = np.full(shape, np.nan, dtype="float32")
    for path in _ensure_chm_tiles():
        with rasterio.open(path) as src:
            for r0 in range(0, shape[0], CHUNK_ROWS):
                rows = min(CHUNK_ROWS, shape[0] - r0)
                dst_t = transform * transform.translation(0, r0)
                left, top = dst_t.c, dst_t.f
                right, bottom = left + shape[1] * transform.a, top + rows * transform.e
                b = transform_bounds(crs, src.crs, left, bottom, right, top)
                window = from_bounds(*b, transform=src.transform).intersection(
                    rasterio.windows.Window(0, 0, src.width, src.height)
                ) if _overlaps(b, src.bounds) else None
                if window is None or window.width < 1 or window.height < 1:
                    continue
                window = window.round_offsets().round_lengths()
                chm = src.read(1, window=window)
                canopy = (chm >= CANOPY_MIN_HEIGHT_M).astype("float32")
                part = np.full((rows, shape[1]), np.nan, dtype="float32")
                reproject(canopy, part, src_transform=src.window_transform(window), src_crs=src.crs,
                          dst_transform=dst_t, dst_crs=crs, resampling=Resampling.average,
                          src_nodata=None, dst_nodata=np.nan)
                target = out[r0:r0 + rows]
                fill = np.isfinite(part) & ~np.isfinite(target)
                target[fill] = part[fill]
        print(f"  canopy: {path.name} done")
    return out


def _overlaps(a, b) -> bool:
    return a[0] < b.right and a[2] > b.left and a[1] < b.top and a[3] > b.bottom


def low_vegetation(transform, shape, crs) -> np.ndarray:
    out = np.zeros(shape, dtype="uint8")
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(WORLDCOVER_2020_URL) as src:
        left, top = transform.c, transform.f
        right, bottom = left + shape[1] * transform.a, top + shape[0] * transform.e
        b = transform_bounds(crs, src.crs, left, bottom, right, top)
        window = from_bounds(*b, transform=src.transform).round_offsets().round_lengths()
        wc = src.read(1, window=window)
        reproject(wc, out, src_transform=src.window_transform(window), src_crs=src.crs,
                  dst_transform=transform, dst_crs=crs, resampling=Resampling.nearest)
    return np.isin(out, LOW_VEGETATION_CLASSES).astype("float32")


def build(reference_path, force: bool = False):
    """Write labels on the same grid as the composite at `reference_path`."""
    if LABELS_PATH.exists() and not force:
        return LABELS_PATH
    with rasterio.open(reference_path) as ref:
        transform, shape, crs = ref.transform, (ref.height, ref.width), ref.crs
    canopy = canopy_fraction(transform, shape, crs)
    low = low_vegetation(transform, shape, crs)
    green = np.where(np.isfinite(canopy), canopy + (1 - canopy) * low, np.nan).astype("float32")

    profile = dict(driver="GTiff", height=shape[0], width=shape[1], count=3, dtype="float32", crs=crs,
                   transform=transform, nodata=np.nan, compress="deflate", tiled=True,
                   blockxsize=512, blockysize=512)
    LABELS_PATH.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(LABELS_PATH, "w", **profile) as dst:
        for i, (arr, name) in enumerate([(green, "green"), (canopy, "canopy"), (low, "low_vegetation")], start=1):
            dst.write(arr, i)
            dst.set_band_description(i, name)
    print(f"  labels: mean green fraction {np.nanmean(green):.3f} over the grid")
    return LABELS_PATH


if __name__ == "__main__":
    from models.greenery.composite import composite_path

    build(composite_path("2018_2019"))
