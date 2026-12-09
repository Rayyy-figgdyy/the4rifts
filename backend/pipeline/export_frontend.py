"""Export the data the web app needs into frontend/public/data/.

Run from backend/ after the other pipeline steps:
    python -m pipeline.export_frontend

Writes:
- squares.geojson: one feature per grid square with the fields the map,
  tooltip and lists use (joined from grid_features, grid_status,
  greenery_model and cooling_model on cell_id).
- meta.json: targets, island summary and the date range of the satellite data.
- satellite_2024_2025.jpg + its corner coordinates in meta.json: a true-colour
  image of the 2024-25 cloud-free Sentinel-2 composite (Phase 4), warped to Web
  Mercator for the map's satellite photo layer. Viewing only.
"""

import json

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
from PIL import Image
from rasterio.warp import Resampling, calculate_default_transform, reproject, transform_bounds

from pipeline.config import BACKEND_DIR, PROCESSED_DIR

FRONTEND_DATA = BACKEND_DIR.parent / "frontend" / "public" / "data"
COMPOSITE = PROCESSED_DIR.parent / "raw" / "greenery_model" / "s2_composite_2024_2025.tif"
SATELLITE_JPG = "satellite_2024_2025.jpg"
SATELLITE_PERIOD = "2024–2025"
SATELLITE_LATEST = "2025-12-05"  # newest Sentinel-2 / Landsat scene used (Phase 2/4 search results)
SATELLITE_MAX_WIDTH = 3000

FIELDS = {
    # grid
    "cell_id": "id", "planning_area": "area", "region": "region", "land_fraction": "land",
    "priority_excluded": "offshore",
    # status (Phase 3, temperature from Phase 5)
    "greenery_pct": "green", "water_pct": "water", "tmax_est_c": "tmax",
    "tmax_mean_c": "tmax_station", "surface_temp_median_c": "surface",
    "flag_greenery": "flag_green", "flag_temperature": "flag_temp", "flagged": "flagged",
    "flag_reason": "reason", "greenery_gap_pct": "green_gap", "temperature_gap_c": "temp_gap",
    # Phase 4
    "tree_canopy_pct": "canopy",
    # Phase 5
    "air_change_to_target_trees_c": "cool_to_target",
    # Phase 2 context for the tooltip and details panel
    "rh_afternoon_mean_pct": "humidity", "rh_mean_pct": "humidity_all_day",
    "building_footprint_pct": "buildings", "building_mean_height_m": "building_height",
    "building_max_height_m": "building_max_height", "built_volume_density_m": "built_volume",
    "building_height_measured_share": "height_measured",
    "foot_traffic_weekday_daily": "foot_traffic", "foot_traffic_peak_hour": "foot_peak",
    "bus_stop_count": "bus_stops", "train_station_count": "train_stations",
    "road_expressway_km": "road_expressway", "road_major_km": "road_major", "road_minor_km": "road_minor",
    "traffic_speed_band_mean": "speed_band", "traffic_congested_share": "congested",
    "lst_computed_share": "surface_computed",
    "tree_canopy_change_pct": "canopy_change",
}
# Cooling curve: estimated air temperature change for adding 0, 5, ..., 50 points
# of tree canopy or of other greenery (Phase 5 model), so the details panel's
# slider works without a server.
SIM_STEPS = list(range(0, 55, 5))


def squares() -> gpd.GeoDataFrame:
    grid = gpd.read_file(PROCESSED_DIR / "grid_features.geojson")
    status = pd.read_csv(PROCESSED_DIR / "grid_status.csv", keep_default_na=False, na_values=[""])
    greenery = pd.read_csv(PROCESSED_DIR / "greenery_model.csv")
    cooling = pd.read_csv(PROCESSED_DIR / "cooling_model.csv")
    grid_cols = ["cell_id"] + [c for c in FIELDS if c in grid.columns and c not in status.columns] + ["geometry"]
    g = (
        grid[grid_cols]
        .merge(status, on="cell_id")
        .merge(greenery[["cell_id", "tree_canopy_pct", "tree_canopy_change_pct"]], on="cell_id")
        .merge(cooling[["cell_id", "air_change_to_target_trees_c"]], on="cell_id")
    )
    g["flag_reason"] = g["flag_reason"].fillna("")
    out = g[list(FIELDS) + ["geometry"]].rename(columns=FIELDS)
    for col in ("offshore", "flag_green", "flag_temp", "flagged"):
        out[col] = out[col].astype(str).str.lower().eq("true")
    for col in ("foot_traffic", "foot_peak", "bus_stops", "train_stations"):
        out[col] = out[col].round(0)
    for col in ("green", "water", "canopy", "canopy_change", "buildings", "humidity", "humidity_all_day",
                "green_gap", "building_height", "building_max_height"):
        out[col] = out[col].round(1)
    for col in ("tmax", "tmax_station", "surface", "temp_gap", "cool_to_target", "land", "built_volume",
                "height_measured", "road_expressway", "road_major", "road_minor", "speed_band", "congested",
                "surface_computed"):
        out[col] = out[col].round(2)

    sims = cooling_curves()
    out = out.merge(sims, left_on="id", right_index=True, how="left")
    out = out.merge(recommendations(), left_on="id", right_index=True, how="left")
    return out


def recommendations() -> pd.DataFrame:
    """Phase 8: ranked options and summary per square (from models.recommend)."""
    recs = pd.read_csv(PROCESSED_DIR / "recommendations.csv")
    summ = pd.read_csv(PROCESSED_DIR / "recommendations_summary.csv").set_index("cell_id")
    recs = recs[recs["useful"]].sort_values(["cell_id", "rank"])
    lists = recs.groupby("cell_id").apply(
        lambda d: [
            {"option": r.option, "green": r.greenery_added_pts, "canopy": r.canopy_added_pts,
             "air": r.air_change_c, "air_upper": r.air_change_upper_c}
            for r in d.itertuples()
        ],
        include_groups=False,
    )
    return pd.DataFrame({
        "recs": lists.reindex(summ.index).apply(lambda v: v if isinstance(v, list) else []),
        "rec_summary": summ["summary"],
        "rec_all_air": summ["all_air_change_c"],
        "rec_green_after": summ["greenery_after_pct"],
        "rec_tmax_after": summ["tmax_after_c"],
    })


def cooling_curves() -> pd.DataFrame:
    """Per square: air temperature change for each SIM_STEPS amount of added trees / other greenery."""
    import lightgbm as lgb

    from models.cooling.data import feature_matrix, load_table
    from models.cooling.train import AIR_PER_SURFACE, MODEL_PATH

    t = load_table()
    booster = lgb.Booster(model_file=str(MODEL_PATH))
    base = booster.predict(feature_matrix(t))
    room = (100 - t["water_pct"] - t["tree_canopy_pct"] - t["other_green_pct"]).clip(lower=0).to_numpy()
    curves = {"sim_trees": [], "sim_other": []}
    for col, key in (("tree_canopy_pct", "sim_trees"), ("other_green_pct", "sim_other")):
        steps = []
        for add in SIM_STEPS:
            s = t.copy()
            s[col] = t[col] + np.minimum(add, room)
            steps.append(AIR_PER_SURFACE * (booster.predict(feature_matrix(s)) - base))
        curves[key] = np.round(np.vstack(steps).T, 2).tolist()
    return pd.DataFrame(
        {"sim_trees": curves["sim_trees"], "sim_other": curves["sim_other"], "sim_room": np.round(room, 1)},
        index=t["cell_id"].values,
    )


def satellite_image() -> dict:
    """Warp the 2024-25 composite's red/green/blue bands to Web Mercator and save as JPEG."""
    with rasterio.open(COMPOSITE) as src:
        bands = {name: i for i, name in enumerate(src.descriptions, start=1)}
        dst_crs = "EPSG:3857"
        transform, width, height = calculate_default_transform(src.crs, dst_crs, src.width, src.height, *src.bounds)
        scale = min(1.0, SATELLITE_MAX_WIDTH / width)
        width, height = int(width * scale), int(height * scale)
        transform = transform * transform.scale(1 / scale, 1 / scale)
        rgb = np.zeros((3, height, width), dtype="float32")
        for k, name in enumerate(("B04", "B03", "B02")):
            band = src.read(bands[name]).astype("float32")
            band[band <= 0] = np.nan
            reproject(band, rgb[k], src_transform=src.transform, src_crs=src.crs, dst_transform=transform,
                      dst_crs=dst_crs, resampling=Resampling.average, src_nodata=np.nan, dst_nodata=np.nan)
    # Brighten: reflectance ~0-0.25 -> 0-255 with gamma, a common true-colour stretch.
    img = np.clip(np.nan_to_num(rgb / 10000 / 0.22, nan=0), 0, 1) ** (1 / 1.6)
    img = (np.moveaxis(img, 0, -1) * 255).astype("uint8")
    FRONTEND_DATA.mkdir(parents=True, exist_ok=True)
    Image.fromarray(img).save(FRONTEND_DATA / SATELLITE_JPG, quality=82, optimize=True)

    left, top = transform.c, transform.f
    right, bottom = left + width * transform.a, top + height * transform.e
    w, s, e, n = transform_bounds("EPSG:3857", "EPSG:4326", left, bottom, right, top)
    # MapLibre image source corners: top-left, top-right, bottom-right, bottom-left.
    return {"url": f"data/{SATELLITE_JPG}", "coordinates": [[w, n], [e, n], [e, s], [w, s]]}


def main() -> None:
    sq = squares()
    FRONTEND_DATA.mkdir(parents=True, exist_ok=True)
    sq.to_file(FRONTEND_DATA / "squares.geojson", driver="GeoJSON", COORDINATE_PRECISION=5)

    summary = json.loads((PROCESSED_DIR / "baseline_summary.json").read_text())
    grid = gpd.read_file(PROCESSED_DIR / "grid_features.geojson")
    from models.cooling.train import AIR_PER_SURFACE, AIR_PER_SURFACE_UPPER

    meta = {
        "simulation": {"steps": SIM_STEPS, "air_per_surface": AIR_PER_SURFACE,
                       "air_per_surface_upper": AIR_PER_SURFACE_UPPER},
        "data_dates": {
            "passenger_month": str(grid["pax_month"].iloc[0]),
            "traffic_snapshot": str(grid["traffic_snapshot"].iloc[0]),
            "air_temperature_year": "2023",
            "humidity_year": "2024",
            "satellite": "2024–2025",
        },
        "targets": summary["targets"],
        "island": summary["island"],
        "mainland": summary["mainland"],
        "satellite": {"period": SATELLITE_PERIOD, "latest_scene": SATELLITE_LATEST, **satellite_image()},
        "sources": {
            "greenery": "Sentinel-2 NDVI ≥ 0.3, cloud-free composite 2024–25",
            "tree_canopy": "Share of the zone's land under tree tops, estimated by our AI model from satellite images; it learned from a detailed 1 m tree map made by Meta and the World Resources Institute",
            "temperature": "Estimated mean daily maximum (NEA stations 2023 + Landsat surface temperature 2024–25)",
        },
    }
    (FRONTEND_DATA / "meta.json").write_text(json.dumps(meta, indent=1, ensure_ascii=False))
    size = (FRONTEND_DATA / "squares.geojson").stat().st_size / 1e3
    print(f"Wrote {len(sq)} squares ({size:.0f} KB), meta.json, {SATELLITE_JPG}")


if __name__ == "__main__":
    main()
