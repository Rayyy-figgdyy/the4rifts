"""Landsat 8/9 land surface temperature (LST) per grid square.

LST is how hot the ground and rooftops are, measured from space at about
10:30 am local time. It is not air temperature (which is what the 32°C
target and weather stations measure), but it shows street-level differences
that ~16 weather stations can't. Label it "surface temperature" in the app.

Source: Landsat Collection 2 Level-2 surface temperature (USGS), via
Microsoft Planetary Computer. Cloud and shadow pixels are masked with QA_PIXEL.

Gap in the official product
---------------------------
USGS's surface temperature band (ST_B10) has no data over parts of north-east
Singapore (Sengkang, Punggol, Pasir Ris, Pulau Ubin) in every scene, because
its emissivity input (ASTER GED) has a hole there: ST_EMIS is -9999 while the
thermal radiance and atmosphere bands are present. For those pixels we run the
same single-channel calculation USGS uses, with emissivity estimated from NDVI.
The NDVI-to-emissivity lookup is fitted per scene on pixels where USGS's own
emissivity exists. Tested on held-out pixels in eastern Singapore, our values
match the official ones with a mean error of 0.35°C (bias under 0.1°C).
"""

import numpy as np
import pandas as pd
import planetary_computer
import pystac_client
import rasterio
from pyproj import Transformer
from rasterio.windows import from_bounds

from pipeline.cells import SG_BBOX, cell_index_raster, load_land_cells, zonal_mean

STAC_URL = "https://planetarycomputer.microsoft.com/api/stac/v1"
DATE_RANGE = "2024-01-01/2025-12-31"
MAX_SCENE_CLOUD = 40

# Collection 2 ST_B10 scaling: kelvin = DN * 0.00341802 + 149.0
ST_SCALE, ST_OFFSET = 0.00341802, 149.0
# QA_PIXEL bits to reject: fill (0), dilated cloud (1), cirrus (2), cloud (3), cloud shadow (4).
REJECT_BITS = (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4)
NODATA = -9999

# Band 10 thermal constants (from the scene metadata, identical for every scene).
THERMAL_K = {"landsat-8": (774.8853, 1321.0789), "landsat-9": (799.0284, 1329.2405)}
# Surface reflectance scaling for red / NIR.
SR_SCALE, SR_OFFSET = 2.75e-05, -0.2

NDVI_BIN_EDGES = np.linspace(-1, 1, 41)
MIN_PIXELS_PER_BIN = 200


def _read_bands(item, names):
    """Read the Singapore window of each named asset. Returns dict, transform, crs."""
    out = {}
    transform = crs = None
    for name in names:
        with rasterio.open(item.assets[name].href) as src:
            to_utm = Transformer.from_crs("EPSG:4326", src.crs, always_xy=True)
            x0, y0 = to_utm.transform(SG_BBOX[0], SG_BBOX[1])
            x1, y1 = to_utm.transform(SG_BBOX[2], SG_BBOX[3])
            window = from_bounds(x0, y0, x1, y1, transform=src.transform)
            fill = 1 if name == "qa_pixel" else 0
            out[name] = src.read(1, window=window, boundless=True, fill_value=fill)
            if transform is None:
                transform, crs = src.window_transform(window), src.crs
    return out, transform, crs


def _computed_lst(b: dict, platform: str, clear: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Single-channel LST (°C) from thermal radiance, with NDVI-based emissivity.

    Returns (lst, mask) where mask marks pixels this was computed for: clear,
    radiance present, but no official emissivity.
    """
    red = b["red"].astype("float64") * SR_SCALE + SR_OFFSET
    nir = b["nir08"].astype("float64") * SR_SCALE + SR_OFFSET
    with np.errstate(all="ignore"):
        ndvi = np.clip((nir - red) / (nir + red), -1, 1)

    emis = b["emis"].astype("float64")
    has_emis = emis != NODATA
    fit = clear & has_emis & np.isfinite(ndvi)
    centres = (NDVI_BIN_EDGES[:-1] + NDVI_BIN_EDGES[1:]) / 2
    bins = np.digitize(ndvi[fit], NDVI_BIN_EDGES) - 1
    emis_fit = emis[fit] * 1e-4
    lookup = np.array(
        [np.median(emis_fit[bins == i]) if (bins == i).sum() >= MIN_PIXELS_PER_BIN else np.nan for i in range(len(centres))]
    )
    ok = np.isfinite(lookup)
    if ok.sum() < 5:
        # Too cloudy to fit the lookup: skip the calculation for this scene.
        return np.full(red.shape, np.nan), np.zeros(red.shape, dtype=bool)
    e = np.interp(ndvi, centres[ok], lookup[ok])

    trad = b["trad"].astype("float64")
    target = clear & ~has_emis & (trad > 0) & (b["atran"] > 0) & np.isfinite(ndvi)
    tau = b["atran"] * 1e-4
    up = b["urad"] * 1e-3
    down = b["drad"] * 1e-3
    with np.errstate(all="ignore"):
        surface_radiance = (trad * 1e-3 - up - tau * (1 - e) * down) / (tau * e)
        k1, k2 = THERMAL_K[platform]
        lst = k2 / np.log(k1 / surface_radiance + 1) - 273.15
    lst = np.where(target & np.isfinite(lst), lst, np.nan)
    return lst, target & np.isfinite(lst)


def lst_by_cell() -> pd.DataFrame:
    client = pystac_client.Client.open(STAC_URL, modifier=planetary_computer.sign_inplace)
    items = list(
        client.search(
            collections=["landsat-c2-l2"],
            bbox=SG_BBOX,
            datetime=DATE_RANGE,
            query={
                "eo:cloud_cover": {"lt": MAX_SCENE_CLOUD},
                "platform": {"in": ["landsat-8", "landsat-9"]},
            },
        ).items()
    )
    if not items:
        raise RuntimeError("No Landsat scenes found")

    cells = load_land_cells()
    n = len(cells)
    per_scene, computed_share = [], []
    dates = []
    names = ["lwir11", "qa_pixel", "trad", "urad", "drad", "atran", "emis", "red", "nir08"]
    index = None
    for item in items:
        b, transform, crs = _read_bands(item, names)
        if index is None or index.shape != b["lwir11"].shape:
            index = cell_index_raster(cells, transform, b["lwir11"].shape, crs)

        clear = (b["qa_pixel"] & REJECT_BITS) == 0
        official = np.where(clear & (b["lwir11"] > 0), b["lwir11"] * ST_SCALE + ST_OFFSET - 273.15, np.nan)
        computed, computed_mask = _computed_lst(b, item.properties["platform"], clear)
        lst_c = np.where(np.isfinite(official), official, computed).astype("float32")

        mean, counts = zonal_mean(index, lst_c, n)
        share, _ = zonal_mean(index, np.where(np.isfinite(lst_c), computed_mask.astype("float32"), np.nan), n)
        totals = np.bincount(index[index > 0], minlength=n + 1)[1:]
        # Only trust a scene for a square if at least half the square was clear.
        keep = counts >= 0.5 * np.maximum(totals, 1)
        mean[~keep] = np.nan
        share[~keep] = np.nan
        per_scene.append(mean)
        computed_share.append(share)
        dates.append(item.datetime.date().isoformat())
        print(f"  {item.id}: clear over {np.isfinite(mean).mean():.0%} of squares")

    stack = np.vstack(per_scene)  # scenes x cells
    with np.errstate(all="ignore"):
        out = pd.DataFrame(
            {
                "cell_id": cells["cell_id"].values,
                "lst_median_c": np.nanmedian(stack, axis=0).round(2),
                "lst_p90_c": np.nanpercentile(stack, 90, axis=0).round(2),
                "lst_scenes": np.isfinite(stack).sum(axis=0),
                # Share of the square's readings calculated by us rather than taken from USGS.
                "lst_computed_share": np.nanmean(np.vstack(computed_share), axis=0).round(3),
            }
        )
    missing = out["lst_median_c"].isna().sum()
    print(
        f"Landsat: {len(items)} scenes, {dates[-1]} to {dates[0]}; "
        f"{(out['lst_computed_share'] > 0.5).sum()} squares mostly calculated from radiance; "
        f"{missing} squares with no value"
    )
    return out
