"""Phase 8: ranked greening recommendations for every square.

Run from backend/ (after models.cooling.train):
    python -m models.recommend

For each square, estimates how much of each intervention could fit, then uses
the Phase 5 cooling model to estimate the change in daily high (air, °C) and
the new greenery %. Interventions are ranked by cooling. Writes
data/processed/recommendations.csv (one row per square and intervention) and
data/processed/recommendations_summary.csv (one row per square: the combined
effect and a plain-English summary built from templates).

How much fits (assumptions, all stated in the app):
- Street trees: a canopy strip along roads, STREET_CANOPY_M_PER_KM wide per km
  of road (both sides of main roads, one side of minor roads), reduced by the
  square's existing canopy share since some roads are already shaded.
  Expressways are left out (verges are already planted and hard to widen).
- Trees on open ground: OPEN_GROUND_PLANTABLE of the square's grass and bare
  land (ESA WorldCover) becomes tree canopy. The rest stays open for fields,
  play areas and paths. Planting trees on grass doesn't raise greenery % (grass
  already counts) but does cool, because trees shade the ground.
- Rooftop gardens: ROOF_GREENABLE of building footprint. Raises greenery %, which
  counts towards the target. The cooling model sees rooftops from above only,
  so its rooftop cooling is a lower bound (it misses cooling inside buildings).
- Green walls: listed without a number. They can't be seen by satellite, so the
  model can't estimate them; their cooling is mostly right next to the wall.
"""

import numpy as np
import pandas as pd
import lightgbm as lgb

from models.cooling.data import feature_matrix, load_table
from models.cooling.train import AIR_PER_SURFACE, AIR_PER_SURFACE_UPPER, MODEL_PATH, OUT_CSV as COOLING_CSV
from pipeline.config import PROCESSED_DIR

OUT_CSV = PROCESSED_DIR / "recommendations.csv"
SUMMARY_CSV = PROCESSED_DIR / "recommendations_summary.csv"

STREET_CANOPY_M_PER_KM = {"road_major_km": 12.0, "road_minor_km": 6.0}
OPEN_GROUND_PLANTABLE = 0.5
ROOF_GREENABLE = 0.3
GREENERY_TARGET_PCT = 50.0
TEMPERATURE_TARGET_C = 32.0
MIN_USEFUL_PTS = 0.5  # below this, an option isn't listed

LABELS = {
    "street_trees": "Street trees",
    "open_ground_trees": "Trees on open ground",
    "rooftop_gardens": "Rooftop gardens",
}


def capacity(t: pd.DataFrame) -> pd.DataFrame:
    """Percentage points of each square's land each intervention could add."""
    land_m2 = t["land_area_km2"] * 1e6
    street_m2 = sum(t[col] * 1000 * width for col, width in STREET_CANOPY_M_PER_KM.items())
    street = street_m2 * (1 - t["tree_canopy_pct"] / 100) / land_m2 * 100
    grass = t["lc_grass"] * 100 * OPEN_GROUND_PLANTABLE
    bare = t["lc_bare"] * 100 * OPEN_GROUND_PLANTABLE
    roof = t["building_footprint_pct"] * ROOF_GREENABLE
    return pd.DataFrame(
        {"street_trees": street, "open_ground_grass": grass, "open_ground_bare": bare, "rooftop_gardens": roof},
        index=t.index,
    ).fillna(0).clip(lower=0)


def _apply(t, cap, options):
    """Feature table after applying a set of interventions; also returns the greenery % added."""
    s = t.copy()
    room = (100 - t["water_pct"] - t["tree_canopy_pct"] - t["other_green_pct"]).clip(lower=0)
    green_added = pd.Series(0.0, index=t.index)
    if "street_trees" in options:
        add = np.minimum(cap["street_trees"], room - green_added)
        s["tree_canopy_pct"] += add
        green_added += add
    if "open_ground_trees" in options:
        # Grass -> trees: canopy up, other greenery down, total greenery unchanged.
        g = np.minimum(cap["open_ground_grass"], s["other_green_pct"])
        s["tree_canopy_pct"] += g
        s["other_green_pct"] -= g
        b = np.minimum(cap["open_ground_bare"], room - green_added)
        s["tree_canopy_pct"] += b
        green_added += b
    if "rooftop_gardens" in options:
        add = np.minimum(cap["rooftop_gardens"], room - green_added)
        s["other_green_pct"] += add
        green_added += add
    return s, green_added


def main() -> None:
    t = load_table().set_index("cell_id", drop=False)
    booster = lgb.Booster(model_file=str(MODEL_PATH))
    base = booster.predict(feature_matrix(t))
    air_now = pd.read_csv(COOLING_CSV).set_index("cell_id")["air_tmax_est_c"].reindex(t.index)
    cap = capacity(t)

    def effect(options):
        s, green_added = _apply(t, cap, options)
        surface = booster.predict(feature_matrix(s)) - base
        canopy_added = s["tree_canopy_pct"] - t["tree_canopy_pct"]
        return surface, green_added, canopy_added

    rows = []
    for key in LABELS:
        surface, green_added, canopy_added = effect([key])
        rows.append(pd.DataFrame({
            "cell_id": t["cell_id"].values,
            "option": key,
            "greenery_added_pts": green_added.round(1).values,
            "canopy_added_pts": canopy_added.round(1).values,
            "air_change_c": np.round(AIR_PER_SURFACE * surface, 2),
            "air_change_upper_c": np.round(AIR_PER_SURFACE_UPPER * surface, 2),
        }))
    recs = pd.concat(rows, ignore_index=True)
    recs["useful"] = (recs["greenery_added_pts"] >= MIN_USEFUL_PTS) | (recs["canopy_added_pts"] >= MIN_USEFUL_PTS)
    recs["rank"] = (
        recs[recs["useful"]].sort_values(["cell_id", "air_change_c"]).groupby("cell_id").cumcount() + 1
    ).reindex(recs.index)
    recs.to_csv(OUT_CSV, index=False)

    surface, green_added, canopy_added = effect(list(LABELS))
    combined = pd.DataFrame({
        "cell_id": t["cell_id"].values,
        "all_air_change_c": np.round(AIR_PER_SURFACE * surface, 2),
        "all_greenery_added_pts": green_added.round(1).values,
        "greenery_after_pct": (t["greenery_pct"] + green_added).round(1).values,
        "tmax_after_c": (air_now + AIR_PER_SURFACE * surface).round(2).values,
    })
    combined["meets_greenery_after"] = combined["greenery_after_pct"] >= GREENERY_TARGET_PCT
    combined["meets_temperature_after"] = combined["tmax_after_c"] <= TEMPERATURE_TARGET_C
    combined["summary"] = [summary_text(t.loc[c], recs[recs["cell_id"] == c], r, air_now[c]) for c, r in zip(combined["cell_id"], combined.itertuples())]
    combined.to_csv(SUMMARY_CSV, index=False)

    flagged = pd.read_csv(PROCESSED_DIR / "grid_status.csv").set_index("cell_id")["flagged"]
    mainland = ~t["priority_excluded"].values & flagged.reindex(t.index).fillna(False).values & (t["land_fraction"].values >= 0.5)
    c = combined[mainland]
    print(f"Flagged mainland squares: {len(c)}")
    print(f"  mean combined cooling {c['all_air_change_c'].mean():.2f}°C; "
          f"reach 50% greenery {c['meets_greenery_after'].mean():.0%}; reach 32°C {c['meets_temperature_after'].mean():.0%}")
    top = recs[(recs["rank"] == 1) & recs["cell_id"].isin(c["cell_id"])]["option"].value_counts()
    print(f"  top option: {top.to_dict()}")
    print(f"Wrote {OUT_CSV.name}, {SUMMARY_CSV.name}")


def summary_text(sq, recs, combined, air_now) -> str:
    """One or two plain-English sentences, built from templates."""
    useful = recs[recs["useful"]].sort_values("air_change_c")
    gaps = []
    if sq["greenery_pct"] < GREENERY_TARGET_PCT:
        gaps.append(f"greenery is {sq['greenery_pct']:.0f}%, {GREENERY_TARGET_PCT - sq['greenery_pct']:.0f} points short of 50%")
    if air_now > TEMPERATURE_TARGET_C:
        gaps.append(f"its estimated daily high is {air_now:.1f}°C, {air_now - TEMPERATURE_TARGET_C:.1f}°C over 32°C")
    opening = f"{sq['planning_area']}: " + (" and ".join(gaps) + "." if gaps else "meets both targets.")
    if useful.empty:
        return opening + " There's little room for new greenery here."
    best = useful.iloc[0]
    detail = {
        "street_trees": f"planting street trees along its {sq['road_major_km'] + sq['road_minor_km']:.0f} km of roads",
        "open_ground_trees": "planting trees on half its open grass and bare ground",
        "rooftop_gardens": "greening 30% of its roofs",
    }[best["option"]]
    text = f"{opening} The biggest single gain is {detail}: about {abs(best['air_change_c']):.1f}°C cooler."
    if combined.meets_greenery_after and combined.meets_temperature_after:
        text += " Doing everything listed would meet both targets."
    else:
        missing = []
        if not combined.meets_greenery_after:
            missing.append(f"greenery would reach {combined.greenery_after_pct:.0f}%")
        if not combined.meets_temperature_after:
            # Two decimals when close, so "32.0°C" never appears as a miss.
            fmt = ".2f" if combined.tmax_after_c - TEMPERATURE_TARGET_C < 0.1 else ".1f"
            missing.append(f"the daily high would still be {combined.tmax_after_c:{fmt}}°C")
        text += f" Doing everything listed cools it by about {abs(combined.all_air_change_c):.1f}°C, but {' and '.join(missing)}."
    return text


if __name__ == "__main__":
    main()
