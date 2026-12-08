"""Phase 5: train the cooling model, estimate air temperature per square, run simulations.

Run from backend/ (after Phases 2-4):
    python -m models.cooling.train

1. Surface model. LightGBM predicts each square's median daytime surface
   temperature (Landsat, ~10:30 am) from tree canopy, other greenery, water,
   buildings, roads and location. Monotone constraints force more greenery or
   water never to predict a hotter square, and more building footprint or road
   never to predict a cooler one, so simulations move in a physically sensible
   direction. Tested with spatial block cross-validation (whole 4 km x 4 km
   blocks held out) against a linear regression.

2. Surface -> air. Air temperature responds less than surface temperature.
   AIR_PER_SURFACE = 0.35 is calibrated to a Singapore field study (see the
   constant below). The ratio measured by Zaerpour et al. (2025, npj Urban
   Sustainability, doi:10.1038/s42949-025-00277-x) in a Canadian heatwave, 0.52,
   is reported as the upper end of the range.

3. Air temperature per square = regional value + local adjustment.
   Regional: NEA stations' mean daily maximum spread by distance weighting
   (as in Phase 2). Local: AIR_PER_SURFACE x (square's surface temperature minus
   the surface temperature around the nearby stations). NEA stations are sited
   over open grass, so they measure regional air; the local term estimates how
   much hotter or cooler a street-level square is.

4. Simulations per square (air temperature change, °C):
   - adding 10 points of tree canopy, or of other greenery
   - raising greenery to the 50% target, as trees or as other greenery
   - the tree canopy needed to bring the estimated air temperature to 32 °C

Outputs: data/processed/cooling_model.csv (per square), cooling_model_metrics.json,
data/raw/cooling_model/lgbm_surface.txt (the model, for the Phase 7/8 API).
"""

import json

import lightgbm as lgb
import numpy as np
import pandas as pd

from models.cooling.data import FEATURES, TARGET, feature_matrix, load_table, model_rows
from pipeline.config import PROCESSED_DIR, RAW_DIR

OUT_CSV = PROCESSED_DIR / "cooling_model.csv"
METRICS_PATH = PROCESSED_DIR / "cooling_model_metrics.json"
MODEL_DIR = RAW_DIR / "cooling_model"
MODEL_PATH = MODEL_DIR / "lgbm_surface.txt"

GREENERY_TARGET_PCT = 50.0
TEMPERATURE_TARGET_C = 32.0
# Air change per 1 °C of surface change. Calibrated to Singapore: at One-North the
# daytime air temperature gap between dense and sparse greenery was 2.4 K (Jusuf
# et al., ASCE J. Urban Planning & Development, 2011), and in our data the surface
# gap between dense (>= 70%) and sparse (<= 30%) greenery squares is 6.9 °C:
# 2.4 / 6.9 = 0.35. Zaerpour et al. (2025) measured 0.52 in a Canadian heatwave;
# results scale linearly, so that is reported as the upper end.
AIR_PER_SURFACE = 0.35
AIR_PER_SURFACE_UPPER = 0.52
# Singapore's daytime urban heat island is 2-3 °C, so the local adjustment
# to station air temperature is capped at +/- 3 °C. Without this, squares that
# are mostly water (cool surface) would get implausible ~25 °C air maxima.
MAX_LOCAL_ADJUSTMENT_C = 3.0
BLOCK_M = 4000
N_FOLDS = 5
SEED = 7
IDW_NEIGHBOURS = 4
PARAMS = dict(
    objective="regression", learning_rate=0.03, num_leaves=15, min_data_in_leaf=15,
    feature_fraction=0.9, bagging_fraction=0.8, bagging_freq=1, lambda_l2=2.0,
    monotone_constraints=list(FEATURES.values()), monotone_constraints_method="advanced",
    verbose=-1, seed=SEED, num_threads=4,
)
NUM_ROUNDS = 600


def _metrics(y, p) -> dict:
    e = p - y
    return {
        "mae_c": round(float(np.abs(e).mean()), 3),
        "rmse_c": round(float(np.sqrt((e ** 2).mean())), 3),
        "r2": round(1 - float((e ** 2).sum() / ((y - y.mean()) ** 2).sum()), 3),
        "n": int(len(y)),
    }


def spatial_cv(X, y, blocks) -> dict:
    rng = np.random.default_rng(SEED)
    ub = np.unique(blocks)
    fold = pd.Series(rng.integers(0, N_FOLDS, len(ub)), index=ub).reindex(blocks).values
    p_gbm, p_lin = np.zeros_like(y), np.zeros_like(y)
    for k in range(N_FOLDS):
        tr, te = fold != k, fold == k
        p_gbm[te] = lgb.train(PARAMS, lgb.Dataset(X[tr], y[tr]), NUM_ROUNDS).predict(X[te])
        A = np.c_[np.ones(tr.sum()), X[tr]]
        coef = np.linalg.lstsq(A, y[tr], rcond=None)[0]
        p_lin[te] = np.c_[np.ones(te.sum()), X[te]] @ coef
    return {"model": _metrics(y, p_gbm), "linear_regression": _metrics(y, p_lin)}


def _idw(src_xy, src_v, dst_xy):
    d = np.maximum(np.linalg.norm(dst_xy[:, None] - src_xy[None], axis=2), 1.0)
    k = min(IDW_NEIGHBOURS, len(src_v))
    o = np.argsort(d, axis=1)[:, :k]
    w = 1 / np.take_along_axis(d, o, axis=1) ** 2
    return (w * src_v[o]).sum(1) / w.sum(1)


def air_temperature(t: pd.DataFrame, lst: np.ndarray) -> np.ndarray:
    """Regional station air temperature + local adjustment from surface temperature."""
    import geopandas as gpd

    from pipeline.config import SVY21

    stations = gpd.read_file(PROCESSED_DIR / "weather_stations.geojson").to_crs(SVY21)
    stations = stations[stations["tmax_days"] >= 100]  # as in Phase 2's interpolation
    sq = gpd.sjoin_nearest(stations, t[["geometry"]].assign(lst=lst), how="left").drop_duplicates("station_id")
    st_xy = np.c_[sq.geometry.x, sq.geometry.y]
    xy = np.c_[t.geometry.centroid.x, t.geometry.centroid.y]
    regional = _idw(st_xy, sq["tmax_mean_c"].values, xy)
    station_surface = _idw(st_xy, sq["lst"].values, xy)
    local = np.clip(AIR_PER_SURFACE * (lst - station_surface), -MAX_LOCAL_ADJUSTMENT_C, MAX_LOCAL_ADJUSTMENT_C)
    return regional + local


def predict_with(booster, t: pd.DataFrame, **changes) -> np.ndarray:
    """Predicted surface temperature after applying column changes (absolute values)."""
    s = t.copy()
    for col, values in changes.items():
        s[col] = values
    return booster.predict(feature_matrix(s))


def simulations(booster, t: pd.DataFrame, air_now: np.ndarray) -> pd.DataFrame:
    base = booster.predict(feature_matrix(t))
    canopy, other = t["tree_canopy_pct"].values, t["other_green_pct"].values
    # Greenery added takes space from other land (roads, roofs, bare ground), so
    # total greenery can't exceed the land that isn't water.
    room = (100 - t["water_pct"].values - canopy - other).clip(min=0)

    def air_change(**changes):
        return AIR_PER_SURFACE * (predict_with(booster, t, **changes) - base)

    out = pd.DataFrame({"cell_id": t["cell_id"].values})
    add10 = np.minimum(10, room)
    out["air_change_10pt_trees_c"] = air_change(tree_canopy_pct=canopy + add10)
    out["air_change_10pt_other_green_c"] = air_change(other_green_pct=other + add10)

    gap = np.minimum((GREENERY_TARGET_PCT - t["greenery_pct"].values).clip(min=0), room)
    out["greenery_gap_pct"] = gap
    out["air_change_to_target_trees_c"] = air_change(tree_canopy_pct=canopy + gap)
    out["air_change_to_target_other_green_c"] = air_change(other_green_pct=other + gap)

    # Smallest extra tree canopy (in 5-point steps) that brings air temperature to 32 °C.
    need = np.full(len(t), np.nan)
    over = air_now > TEMPERATURE_TARGET_C
    need[~over] = 0
    for extra in range(5, 101, 5):
        todo = over & np.isnan(need) & (extra <= room)
        if not todo.any():
            continue
        new_air = air_now + air_change(tree_canopy_pct=canopy + extra)
        need[todo & (new_air <= TEMPERATURE_TARGET_C)] = extra
    out["trees_needed_for_32c_pct"] = need  # NaN: not reachable with trees alone
    return out


def main() -> None:
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    t = load_table()
    rows = model_rows(t)
    train = t[rows]
    X, y = feature_matrix(train), train[TARGET].to_numpy()
    blocks = (train["svy21_x"] // BLOCK_M).astype(int).astype(str) + "_" + (train["svy21_y"] // BLOCK_M).astype(int).astype(str)
    metrics = {"surface_cv": spatial_cv(X, y, blocks.values), "training_squares": int(len(train))}
    print("Spatial CV:", json.dumps(metrics["surface_cv"]))

    booster = lgb.train(PARAMS, lgb.Dataset(X, y), NUM_ROUNDS)
    booster.save_model(str(MODEL_PATH))
    gain = pd.Series(booster.feature_importance("gain"), index=list(FEATURES))
    metrics["feature_importance"] = (gain / gain.sum()).round(3).sort_values(ascending=False).to_dict()

    # Surface temperature for every square: measured where available (all squares have it).
    lst = t[TARGET].to_numpy()
    air_now = air_temperature(t, lst)
    sims = simulations(booster, t, air_now)

    out = pd.DataFrame({
        "cell_id": t["cell_id"].values,
        "surface_temp_pred_c": booster.predict(feature_matrix(t)).round(2),
        "air_tmax_est_c": air_now.round(2),
        "air_tmax_station_c": t["tmax_mean_c"].round(2).values,
    }).merge(sims.round(2), on="cell_id")
    out.to_csv(OUT_CSV, index=False)

    # Checks against published Singapore results, on mainland squares >= 50% land.
    main_ = (~t["priority_excluded"]) & (t["land_fraction"] >= 0.5)
    o = out[main_.values]
    tm = t[main_]
    dense = tm["greenery_pct"] >= 70
    sparse = tm["greenery_pct"] <= 30
    land_main = main_ & (t["water_pct"] < 20)
    tl = t[land_main]
    metrics["checks"] = {
        "air_per_surface": AIR_PER_SURFACE,
        "air_per_surface_upper": AIR_PER_SURFACE_UPPER,
        "surface_gap_dense_vs_sparse_c": round(float(
            tl.loc[tl["greenery_pct"] >= 70, TARGET].mean() - tl.loc[tl["greenery_pct"] <= 30, TARGET].mean()), 2),
        "mean_air_change_10pt_trees_c": round(float(o["air_change_10pt_trees_c"].mean()), 2),
        "mean_air_change_10pt_other_green_c": round(float(o["air_change_10pt_other_green_c"].mean()), 2),
        "dense_vs_sparse_greenery_air_diff_c": round(float(o.loc[dense.values, "air_tmax_est_c"].mean() - o.loc[sparse.values, "air_tmax_est_c"].mean()), 2),
        "flagged_mean_air_change_to_target_trees_c": round(float(o.loc[o["greenery_gap_pct"] > 0, "air_change_to_target_trees_c"].mean()), 2),
        "air_tmax_est_range_c": [round(float(o["air_tmax_est_c"].min()), 2), round(float(o["air_tmax_est_c"].max()), 2)],
        "squares_above_32c_est": int((o["air_tmax_est_c"] > TEMPERATURE_TARGET_C).sum()),
        "squares_above_32c_station_only": int((tm["tmax_mean_c"] > TEMPERATURE_TARGET_C).sum()),
        "mainland_squares": int(main_.sum()),
    }
    METRICS_PATH.write_text(json.dumps(metrics, indent=2))
    print(json.dumps(metrics, indent=1))
    print(f"Wrote {OUT_CSV}")


if __name__ == "__main__":
    main()
