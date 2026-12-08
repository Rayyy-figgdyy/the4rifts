"""Landsat 8/9 land surface temperature (LST) per grid square.

LST is how hot the ground and rooftops are, measured from space at about
10:30 am local time. It is not air temperature (which is what the 32°C
target and weather stations measure), but it shows street-level differences
that 20 weather stations can't. Label it "surface temperature" in the app.

Source: Landsat Collection 2 Level-2 surface temperature (USGS), via
Microsoft Planetary Computer. Cloud and shadow pixels are masked with QA_PIXEL.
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
    per_scene = []
    dates = []
    for item in items:
        with rasterio.open(item.assets["lwir11"].href) as st, rasterio.open(item.assets["qa_pixel"].href) as qa:
            to_utm = Transformer.from_crs("EPSG:4326", st.crs, always_xy=True)
            x0, y0 = to_utm.transform(SG_BBOX[0], SG_BBOX[1])
            x1, y1 = to_utm.transform(SG_BBOX[2], SG_BBOX[3])
            window = from_bounds(x0, y0, x1, y1, transform=st.transform)
            dn = st.read(1, window=window, boundless=True, fill_value=0)
            qa_arr = qa.read(1, window=window, boundless=True, fill_value=1)
            transform = st.window_transform(window)
            crs = st.crs

        clear = (dn > 0) & ((qa_arr & REJECT_BITS) == 0)
        lst_c = np.where(clear, dn * ST_SCALE + ST_OFFSET - 273.15, np.nan).astype("float32")
        index = cell_index_raster(cells, transform, lst_c.shape, crs)
        mean, counts = zonal_mean(index, lst_c, n)
        totals = np.bincount(index[index > 0], minlength=n + 1)[1:]
        # Only trust a scene for a square if at least half the square was clear.
        mean[counts < 0.5 * np.maximum(totals, 1)] = np.nan
        per_scene.append(mean)
        dates.append(item.datetime.date().isoformat())
        print(f"  {item.id}: clear over {np.isfinite(mean).mean():.0%} of squares")

    stack = np.vstack(per_scene)  # scenes x cells
    valid_scenes = np.isfinite(stack).sum(axis=0)
    with np.errstate(all="ignore"):
        out = pd.DataFrame(
            {
                "cell_id": cells["cell_id"].values,
                "lst_median_c": np.nanmedian(stack, axis=0).round(2),
                "lst_p90_c": np.nanpercentile(stack, 90, axis=0).round(2),
                "lst_scenes": valid_scenes,
            }
        )
    out = _fill_gaps(out, cells)
    print(f"Landsat: {len(items)} scenes, {dates[-1]} to {dates[0]}; "
          f"{out['lst_filled'].sum()} squares filled from neighbours")
    return out


def _fill_gaps(out: pd.DataFrame, cells) -> pd.DataFrame:
    """Fill squares with no usable scenes from the mean of nearby squares.

    Landsat's surface temperature product has no data over parts of north-east
    Singapore (Sengkang, Punggol, Pasir Ris, Pulau Ubin) in all 2024-2025 scenes.
    The QA band marks these pixels as not fill, so this is most likely a gap in
    the product's emissivity input rather than cloud. Those squares are
    estimated from neighbours within 1.5 km, widening until filled, and marked
    with lst_filled = True so the app can say the value is an estimate.
    """
    centres = cells.geometry.centroid
    xy = np.column_stack([centres.x, centres.y])
    cols = ["lst_median_c", "lst_p90_c"]
    out["lst_filled"] = out["lst_median_c"].isna()
    radius = 1500.0
    while out[cols[0]].isna().any() and radius < 10_000:
        missing = np.flatnonzero(out[cols[0]].isna().values)
        known = np.flatnonzero(out[cols[0]].notna().values)
        dist = np.linalg.norm(xy[missing, None, :] - xy[None, known, :], axis=2)
        for row, d in zip(missing, dist):
            near = known[d <= radius]
            if len(near):
                out.loc[row, cols] = out.loc[near, cols].mean().round(2).values
        radius += 1000
    return out
