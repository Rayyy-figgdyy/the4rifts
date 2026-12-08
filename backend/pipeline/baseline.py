"""Phase 3: baseline greenery, water and temperature per square, flags, and summary figures.

Run from the backend/ folder (after build_features):
    python -m pipeline.baseline

Reads data/processed/grid_features.geojson. Writes (all new files, keyed by cell_id):
- data/processed/grid_status.csv: per-square greenery %, water %, flags, greenery gap
- data/processed/baseline_by_area.csv: averages per URA planning area
- data/processed/baseline_summary.json: island-wide figures, lowest squares, example places
- docs/BASELINE.md: the same figures written up for the team and pitch

How each value is defined
-------------------------
Greenery % = share of the square's land with Sentinel-2 NDVI >= 0.3 in the 2024-25
cloud-free composite (column ndvi_share_ge_0_3). NDVI picks up trees, grass and
rooftop greenery seen from above. It's used instead of ESA WorldCover because
WorldCover's 10 m classes label mixed street-tree / road pixels as "built": in
squares that are >50% built, NDVI finds ~16 percentage points more greenery.
Island-wide NDVI gives 53% (60% with water excluded), close to the published 56%
(Yee et al. 2011); WorldCover gives 44%. WorldCover's figure is kept for comparison.
Phase 4's model will replace this column.

Vertical greenery (green walls) can't be seen from above and isn't included.
Singapore's ~255 ha of rooftop + vertical greenery (NParks, end-2025) is about 0.3%
of land area, so this undercounts by well under 1 point in most squares.

Water % = WorldCover water share. Water stays in the land area, so it lowers greenery %
(team decision; see .kiro/steering/project.md).

Temperature = mean daily maximum air temperature (the typical day's peak).
tmax_est_c is Phase 5's per-square estimate (cooling_model.csv) and is what the
32°C target is checked against; tmax_mean_c is the station-only value. Hot-day
values (90th percentile) exceed 32°C in every mainland square, so they would
flag everything; they are kept as context.

A square is flagged if greenery < 50% or tmax_est_c > 32°C. Offshore-island
squares (priority_excluded) are flagged the same way but left out of priority
figures.

Run order: baseline -> models.cooling.train -> baseline again (Phase 5 reads
greenery_pct from this file; this file reads Phase 5's air temperature estimate).
"""

import json

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import Point

from pipeline.config import BACKEND_DIR, PROCESSED_DIR, SVY21, WGS84

FEATURES_PATH = PROCESSED_DIR / "grid_features.geojson"
STATUS_PATH = PROCESSED_DIR / "grid_status.csv"
BY_AREA_PATH = PROCESSED_DIR / "baseline_by_area.csv"
SUMMARY_PATH = PROCESSED_DIR / "baseline_summary.json"
REPORT_PATH = BACKEND_DIR.parent / "docs" / "BASELINE.md"

GREENERY_TARGET_PCT = 50.0
TEMPERATURE_TARGET_C = 32.0
# Temperature flags use Phase 5's per-square air temperature estimate
# (air_tmax_est_c in cooling_model.csv). Team decision: flagging was greenery-only
# in Phase 3 because station-only temperature flagged inland nature reserves; it
# was switched back on once Phase 5's estimate existed. If cooling_model.csv is
# missing (Phase 5 not run yet), temperature flags are skipped with a warning.
TEMPERATURE_FLAG_ENABLED = True
COOLING_PATH = PROCESSED_DIR / "cooling_model.csv"
# For "lowest square" figures, ignore coastal squares that are mostly sea:
# a few hectares of land make a misleading extreme.
MIN_LAND_FRACTION_FOR_EXTREMES = 0.5
MAX_WATER_PCT_FOR_LOWEST = 50.0

WORLDCOVER_GREEN = ["lc_tree", "lc_shrub", "lc_grass", "lc_cropland", "lc_wetland", "lc_mangrove"]

# Places the team asked about, located by their MRT station.
EXAMPLE_PLACES = {
    "City Hall": (103.8520, 1.2931),
    "Tanjong Pagar": (103.8457, 1.2764),
    "Tampines": (103.9452, 1.3534),
    "Orchard": (103.8322, 1.3043),
    "Jurong East": (103.7422, 1.3332),
    "Ang Mo Kio": (103.8496, 1.3700),
}


def _air_estimate(grid: gpd.GeoDataFrame) -> pd.Series | None:
    if not COOLING_PATH.exists():
        print("Warning: cooling_model.csv not found; temperature flags skipped. Run models.cooling.train, then rerun this.")
        return None
    est = pd.read_csv(COOLING_PATH).set_index("cell_id")["air_tmax_est_c"]
    return grid["cell_id"].map(est)


def build_status(grid: gpd.GeoDataFrame) -> pd.DataFrame:
    est = _air_estimate(grid)
    temperature_flags_on = TEMPERATURE_FLAG_ENABLED and est is not None
    s = pd.DataFrame(
        {
            "cell_id": grid["cell_id"],
            "planning_area": grid["planning_area"],
            "region": grid["region"],
            "land_area_km2": grid["land_area_km2"],
            "land_fraction": grid["land_fraction"],
            "priority_excluded": grid["priority_excluded"].astype(bool),
            "greenery_pct": grid["ndvi_share_ge_0_3"] * 100,
            "greenery_pct_worldcover": grid[WORLDCOVER_GREEN].sum(axis=1) * 100,
            "water_pct": grid["lc_water"] * 100,
            "built_pct": grid["lc_built"] * 100,
            # Station-only value (NEA stations spread by distance). Phase 5 reads this.
            "tmax_mean_c": grid["tmax_mean_c"],
            "tmax_p90_c": grid["tmax_p90_c"],
            "tmax_days_over_target_pct": grid["tmax_days_over_target_pct"],
            # Phase 5 per-square estimate; the value the 32 °C target is checked against.
            "tmax_est_c": est if est is not None else grid["tmax_mean_c"],
            "surface_temp_median_c": grid["lst_median_c"],
        }
    )
    s["flag_greenery"] = s["greenery_pct"] < GREENERY_TARGET_PCT
    s["flag_temperature"] = s["tmax_est_c"] > TEMPERATURE_TARGET_C
    temp_flags = s["flag_temperature"] & temperature_flags_on
    s["flagged"] = s["flag_greenery"] | temp_flags
    s["flag_reason"] = np.select(
        [s["flag_greenery"] & temp_flags, s["flag_greenery"], temp_flags],
        ["greenery and temperature", "greenery", "temperature"],
        default="",
    )
    # Greenery short of the target, in percentage points and in hectares of land.
    s["greenery_gap_pct"] = (GREENERY_TARGET_PCT - s["greenery_pct"]).clip(lower=0)
    s["greenery_gap_ha"] = s["greenery_gap_pct"] / 100 * s["land_area_km2"] * 100
    s["temperature_gap_c"] = (s["tmax_est_c"] - TEMPERATURE_TARGET_C).clip(lower=0)
    s.attrs["temperature_flags_on"] = temperature_flags_on

    round_cols = {
        "greenery_pct": 1, "greenery_pct_worldcover": 1, "water_pct": 1, "built_pct": 1,
        "greenery_gap_pct": 1, "greenery_gap_ha": 1, "temperature_gap_c": 2,
    }
    return s.round(round_cols)


def _weighted(df: pd.DataFrame, col: str) -> float:
    w = df["land_area_km2"]
    return float((df[col] * w).sum() / w.sum())


def by_area(s: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for area, d in s.groupby("planning_area"):
        rows.append(
            {
                "planning_area": area,
                "region": d["region"].iloc[0],
                "squares": len(d),
                "land_area_km2": round(d["land_area_km2"].sum(), 2),
                "greenery_pct": round(_weighted(d, "greenery_pct"), 1),
                "greenery_pct_worldcover": round(_weighted(d, "greenery_pct_worldcover"), 1),
                "water_pct": round(_weighted(d, "water_pct"), 1),
                "tmax_mean_c": round(_weighted(d, "tmax_mean_c"), 2),
                "tmax_est_c": round(_weighted(d, "tmax_est_c"), 2),
                "surface_temp_median_c": round(_weighted(d, "surface_temp_median_c"), 2),
                "lowest_square_greenery_pct": round(d["greenery_pct"].min(), 1),
                "flagged_squares": int(d["flagged"].sum()),
                "flagged_share_pct": round(d["flagged"].mean() * 100, 1),
                "greenery_gap_ha": round(d["greenery_gap_ha"].sum(), 1),
                "priority_excluded": bool(d["priority_excluded"].all()),
            }
        )
    return pd.DataFrame(rows).sort_values("greenery_pct").reset_index(drop=True)


def _square_record(row: pd.Series) -> dict:
    return {
        "cell_id": row["cell_id"],
        "planning_area": row["planning_area"],
        "greenery_pct": round(float(row["greenery_pct"]), 1),
        "water_pct": round(float(row["water_pct"]), 1),
        "built_pct": round(float(row["built_pct"]), 1),
        "tmax_mean_c": round(float(row["tmax_mean_c"]), 2),
        "tmax_est_c": round(float(row["tmax_est_c"]), 2),
        "surface_temp_median_c": round(float(row["surface_temp_median_c"]), 2),
        "flag_reason": row["flag_reason"] or ("meets both targets" if TEMPERATURE_FLAG_ENABLED else "meets greenery target"),
    }


def example_places(grid: gpd.GeoDataFrame, s: pd.DataFrame) -> dict:
    out = {}
    projected = grid.to_crs(SVY21)
    for name, (lon, lat) in EXAMPLE_PLACES.items():
        point = gpd.GeoSeries([Point(lon, lat)], crs=WGS84).to_crs(SVY21).iloc[0]
        hit = projected[projected.contains(point)]
        if len(hit):
            out[name] = _square_record(s[s["cell_id"] == hit["cell_id"].iloc[0]].iloc[0])
    return out


def summarise(grid: gpd.GeoDataFrame, s: pd.DataFrame, areas: pd.DataFrame) -> dict:
    mainland = s[~s["priority_excluded"]]
    solid = mainland[mainland["land_fraction"] >= MIN_LAND_FRACTION_FOR_EXTREMES]
    # Water still lowers greenery % in every figure, but squares that are mostly
    # water (e.g. Tuas port basins) say nothing useful about where to plant.
    lowest = solid[solid["water_pct"] < MAX_WATER_PCT_FOR_LOWEST].nsmallest(5, "greenery_pct")
    lowest_water = solid[solid["water_pct"] >= MAX_WATER_PCT_FOR_LOWEST]
    hottest = solid.nlargest(5, "tmax_est_c")
    flagged = mainland[mainland["flagged"]]
    reasons = flagged["flag_reason"].value_counts()
    return {
        "targets": {"greenery_pct_min": GREENERY_TARGET_PCT, "tmax_mean_c_max": TEMPERATURE_TARGET_C},
        "island": {
            "squares": len(s),
            "greenery_pct": round(_weighted(s, "greenery_pct"), 1),
            "greenery_pct_excluding_water": round(
                float((s["greenery_pct"] * s["land_area_km2"]).sum()
                      / (s["land_area_km2"] * (1 - s["water_pct"] / 100)).sum()), 1
            ),
            "greenery_pct_worldcover": round(_weighted(s, "greenery_pct_worldcover"), 1),
            "water_pct": round(_weighted(s, "water_pct"), 1),
            "tmax_mean_c": round(_weighted(s, "tmax_mean_c"), 2),
            "tmax_est_c": round(_weighted(s, "tmax_est_c"), 2),
        },
        "mainland": {
            "squares": len(mainland),
            "greenery_pct": round(_weighted(mainland, "greenery_pct"), 1),
            "flagged_squares": len(flagged),
            "flagged_greenery_only": int(reasons.get("greenery", 0)),
            "flagged_temperature_only": int(reasons.get("temperature", 0)),
            "flagged_both": int(reasons.get("greenery and temperature", 0)),
            "temperature_flag_enabled": bool(s.attrs.get("temperature_flags_on", False)),
            "above_temperature_target_squares": int(mainland["flag_temperature"].sum()),
            "above_temperature_target_and_flagged": int((mainland["flag_temperature"] & mainland["flagged"]).sum()),
            "greenery_gap_ha": round(float(mainland["greenery_gap_ha"].sum()), 0),
        },
        "offshore_islands": {
            "squares": int(s["priority_excluded"].sum()),
            "flagged_squares": int(s.loc[s["priority_excluded"], "flagged"].sum()),
        },
        "lowest_greenery_squares": [_square_record(r) for _, r in lowest.iterrows()],
        "mostly_water_squares": int(len(lowest_water)),
        "hottest_squares": [_square_record(r) for _, r in hottest.iterrows()],
        "lowest_greenery_areas": areas[~areas["priority_excluded"]].head(10)[
            ["planning_area", "greenery_pct", "water_pct", "tmax_est_c", "flagged_squares", "squares", "greenery_gap_ha"]
        ].to_dict("records"),
        "example_places": example_places(grid, s),
        "temperature_flag_check": {
            "median_greenery_pct_above_32c": round(float(mainland.loc[mainland["flag_temperature"], "greenery_pct"].median()), 1),
            "green_70pct_squares_above_32c": int((mainland["flag_temperature"] & (mainland["greenery_pct"] >= 70)).sum()),
            "estimate_vs_greenery_r": round(float(mainland["tmax_est_c"].corr(mainland["greenery_pct"])), 2),
            "station_only_vs_greenery_r": round(float(mainland["tmax_mean_c"].corr(mainland["greenery_pct"])), 2),
        },
    }


def _table(rows: list[dict], columns: list[tuple[str, str]]) -> str:
    head = "| " + " | ".join(label for _, label in columns) + " |"
    sep = "|" + "|".join("---" for _ in columns) + "|"
    body = ["| " + " | ".join(str(r[key]) for key, _ in columns) + " |" for r in rows]
    return "\n".join([head, sep, *body])


def write_report(summary: dict) -> None:
    i, m, o = summary["island"], summary["mainland"], summary["offshore_islands"]
    square_cols = [
        ("cell_id", "Square"), ("planning_area", "Area"), ("greenery_pct", "Greenery %"),
        ("water_pct", "Water %"), ("tmax_est_c", "Est. mean daily max °C"),
        ("surface_temp_median_c", "Surface temp °C"), ("flag_reason", "Flagged for"),
    ]
    check = summary["temperature_flag_check"]
    places = [{"place": k, **v} for k, v in summary["example_places"].items()]
    text = f"""# Baseline figures (Phase 3)

Generated by `backend/pipeline/baseline.py`. Don't edit by hand; rerun the script.

**Targets:** greenery at least {summary['targets']['greenery_pct_min']:.0f}% of each square's land; mean daily maximum air temperature at most {summary['targets']['tmax_mean_c_max']:.0f}°C. A square is flagged if it misses either.

Temperature is Phase 5's **estimated** mean daily maximum for each square (see `docs/COOLING_MODEL.md`), not a measurement.

## Island-wide

| Figure | Value |
|---|---|
| Greenery (NDVI ≥ 0.3, 2024–25) | **{i['greenery_pct']}%** of land ({i['greenery_pct_excluding_water']}% with water excluded) |
| Greenery by ESA WorldCover 2021, for comparison | {i['greenery_pct_worldcover']}% |
| Published reference | 56% (Yee et al. 2011, Gardens' Bulletin Singapore 63) |
| Water | {i['water_pct']}% |
| Mean daily maximum air temperature, 2023 (NEA stations) | {i['tmax_mean_c']}°C |

## Mainland squares (offshore islands excluded)

- **{m['flagged_squares']} of {m['squares']} squares are flagged**: {m['flagged_greenery_only']} for greenery only, {m['flagged_temperature_only']} for temperature only, {m['flagged_both']} for both.
- {m['above_temperature_target_squares']} squares have an estimated mean daily maximum above 32°C. Their median greenery is {check['median_greenery_pct_above_32c']}%; {check['green_70pct_squares_above_32c']} of them are at least 70% green.
- Mainland greenery: {m['greenery_pct']}%.
- Bringing every mainland square up to 50% greenery would need about **{m['greenery_gap_ha']:,.0f} ha** of new greenery.
- Offshore islands: {o['flagged_squares']} of {o['squares']} squares flagged (shown on the map, not prioritised).

## Lowest-greenery squares

Mainland squares that are at least half land and less than half water. {summary['mostly_water_squares']} squares are left out of this list because they're mostly water (reservoirs, Tuas port basins); they still count as low greenery on the map.

{_table(summary['lowest_greenery_squares'], square_cols)}

## Hottest squares (estimated mean daily maximum)

{_table(summary['hottest_squares'], square_cols)}

## Lowest-greenery planning areas

{_table(summary['lowest_greenery_areas'], [('planning_area', 'Area'), ('greenery_pct', 'Greenery %'), ('water_pct', 'Water %'), ('tmax_est_c', 'Est. mean daily max °C'), ('flagged_squares', 'Flagged squares'), ('squares', 'Squares'), ('greenery_gap_ha', 'Greenery needed (ha)')])}

All 55 areas are in `backend/data/processed/baseline_by_area.csv`.

## Example places

The square containing each MRT station.

{_table(places, [('place', 'Place'), *square_cols])}

## How to read these figures

- **Greenery** is the share of land where Sentinel-2's vegetation index (NDVI) is at least 0.3 in a cloud-free composite of 30 images from 2024–25. It counts trees, grass and rooftop greenery seen from above. Green walls can't be seen from above; Singapore's ~255 ha of rooftop and vertical greenery is about 0.3% of land, so the undercount is small. Tree canopy alone, from the Phase 4 model, is in `greenery_model.csv`.
- **Water** (reservoirs, rivers, ponds) counts as land, so it lowers greenery %. Squares like MacRitchie show their water % so the reason is visible.
- **Temperature** is the estimated mean daily maximum air temperature for each square (`tmax_est_c`): the typical day's peak. It starts from NEA stations' 2023 values and adjusts each square by how much hotter or cooler its surface is, using a Singapore-calibrated ratio (method in `docs/COOLING_MODEL.md`). It's an estimate: 16 stations can't confirm it square by square. The station-only value is kept as `tmax_mean_c`.

## History: why temperature flags were paused

In Phase 3, temperature came from the stations alone. The warmest stations are inland in the north and west, so temperature flags fell on nature reserves (station-only temperature correlates with greenery at r = {check['station_only_vs_greenery_r']}). Flagging was greenery-only until Phase 5's per-square estimate existed. With it, temperature correlates with greenery at r = {check['estimate_vs_greenery_r']}, and the squares above 32°C are built-up ones.
"""
    REPORT_PATH.write_text(text)


def main() -> None:
    grid = gpd.read_file(FEATURES_PATH)
    status = build_status(grid)
    areas = by_area(status)
    summary = summarise(grid, status, areas)

    status.drop(columns=["planning_area", "region", "land_area_km2", "land_fraction", "priority_excluded"]).to_csv(
        STATUS_PATH, index=False
    )
    areas.to_csv(BY_AREA_PATH, index=False)
    SUMMARY_PATH.write_text(json.dumps(summary, indent=2, default=float))
    write_report(summary)

    m = summary["mainland"]
    print(f"Island greenery {summary['island']['greenery_pct']}%; "
          f"{m['flagged_squares']} of {m['squares']} mainland squares flagged")
    print(f"Wrote {STATUS_PATH.name}, {BY_AREA_PATH.name}, {SUMMARY_PATH.name}, docs/{REPORT_PATH.name}")


if __name__ == "__main__":
    main()
