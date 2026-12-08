"""Per-pixel features from a Sentinel-2 composite, computed in row strips.

The 2018-19 and 2024-25 composites differ in brightness by 5-20% per band
(different ESA processing versions), so raw reflectances aren't comparable
across periods. Features are therefore:
- normalised-difference indices (ratios, so unaffected by a uniform scale change),
- each band standardised within its own period: (value - median) / IQR over land,
- neighbourhood context: NDVI mean and spread over 3x3 and 7x7 windows, which
  helps with pixels that are part tree, part road.

Features are built strip by strip (with a small overlap for the window filters)
because the full stack for Singapore is ~1.7 GB and the sandbox kills processes
above ~3 GB.
"""

import numpy as np
import rasterio
from rasterio.windows import Window
from scipy.ndimage import uniform_filter

INDEX_PAIRS = {
    "ndvi": ("B08", "B04"),
    "ndre": ("B8A", "B05"),
    "ndwi": ("B03", "B08"),
    "ndbi": ("B11", "B08"),
    "nbr": ("B08", "B12"),
    "gndvi": ("B08", "B03"),
}
WINDOW_SIZES = (3, 7)
HALO = max(WINDOW_SIZES) // 2
STRIP_ROWS = 512


def _nd(a, b):
    with np.errstate(all="ignore"):
        return np.clip((a - b) / (a + b), -1, 1).astype("float32")


def feature_names(band_names) -> list[str]:
    names = list(INDEX_PAIRS) + [f"{b}_std" for b in band_names]
    for size in WINDOW_SIZES:
        names += [f"ndvi_mean_{size}x{size}", f"ndvi_std_{size}x{size}"]
    return names


def band_stats(path, land_mask: np.ndarray, step: int = 4) -> dict[str, tuple[float, float]]:
    """(median, IQR) of each band over land, from every `step`-th pixel."""
    stats = {}
    sub_land = land_mask[::step, ::step]
    with rasterio.open(path) as src:
        for i, name in enumerate(src.descriptions, start=1):
            band = src.read(i)[::step, ::step]
            vals = band[sub_land & (band > 0)].astype("float32")
            q25, q50, q75 = np.percentile(vals, [25, 50, 75])
            stats[name] = (float(q50), float(max(q75 - q25, 1.0)))
    return stats


def strip_features(path, stats, r0: int, r1: int) -> np.ndarray:
    """Features for rows r0..r1, shape (n_features, r1 - r0, cols)."""
    with rasterio.open(path) as src:
        a0, a1 = max(r0 - HALO, 0), min(r1 + HALO, src.height)
        window = Window(0, a0, src.width, a1 - a0)
        bands = {name: src.read(i, window=window).astype("float32") for i, name in enumerate(src.descriptions, start=1)}
    valid = np.all([b > 0 for b in bands.values()], axis=0)

    layers = [np.where(valid, _nd(bands[a], bands[b]), np.nan) for a, b in INDEX_PAIRS.values()]
    for name, band in bands.items():
        median, iqr = stats[name]
        layers.append(np.where(valid, (band - median) / iqr, np.nan).astype("float32"))
    ndvi = np.nan_to_num(layers[0], nan=0.0)
    for size in WINDOW_SIZES:
        mean = uniform_filter(ndvi, size)
        spread = np.sqrt(np.maximum(uniform_filter(ndvi * ndvi, size) - mean * mean, 0))
        layers += [np.where(valid, mean, np.nan).astype("float32"), np.where(valid, spread, np.nan).astype("float32")]

    crop = slice(r0 - a0, r0 - a0 + (r1 - r0))
    return np.stack([layer[crop] for layer in layers])


def strips(height: int):
    for r0 in range(0, height, STRIP_ROWS):
        yield r0, min(r0 + STRIP_ROWS, height)
