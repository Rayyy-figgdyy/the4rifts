"""Phase 4: train and evaluate the greenery model, then apply it to 2024-25.

Run from backend/ (after composite.py and labels.py):
    python -m models.greenery.train

Model: LightGBM gradient-boosted trees, regression. For each 10 m pixel it
predicts two fractions from Sentinel-2 features (see features.py):
- green: share of the pixel that is greenery (tree canopy or low vegetation)
- canopy: share that is tree canopy only

Training data: 2018-19 composite paired with labels from the ~1 m canopy map
(labels.py). Water pixels and pixels outside Singapore's land are left out.

Evaluation: grouped 5-fold cross-validation by 1 km grid square, so every test
pixel comes from a square the model never saw. Reported per pixel and per square,
and compared with the current baseline (share of pixels with NDVI >= 0.3).

Output: data/processed/greenery_model.csv with, per square (share of land; water
counts as land and as not green, per the team decision):
- tree_canopy_pct: model's tree canopy, 2024-25 (the figure the app and Phase 5 use)
- tree_canopy_2018_19_pct, tree_canopy_change_pct: canopy from the 1 m map and the change
- green_strict_pct: trees + grass-only pixels; misses lawns and verges, reference only
Team decision (Phase 4): the 50% greenery target keeps using greenery_pct from
Phase 3 (NDVI >= 0.3); tree canopy is reported alongside it.
Metrics go to data/processed/greenery_model_metrics.json.
"""

import json

import lightgbm as lgb
import numpy as np
import pandas as pd
import rasterio
from rasterio.warp import Resampling, reproject, transform_bounds
from rasterio.windows import Window, from_bounds

from models.greenery.composite import composite_path
from models.greenery.features import band_stats, feature_names, strip_features, strips
from models.greenery.labels import LABELS_PATH, WORLDCOVER_2020_URL
from pipeline.cells import cell_index_raster, load_land_cells
from pipeline.config import PROCESSED_DIR, RAW_DIR
from pipeline.sources.landcover import TILE_URL as WORLDCOVER_2021_URL

OUT_CSV = PROCESSED_DIR / "greenery_model.csv"
METRICS_PATH = PROCESSED_DIR / "greenery_model_metrics.json"
MODEL_DIR = RAW_DIR / "greenery_model"
PREDICTION_PATH = MODEL_DIR / "greenery_prediction_2024_2025.tif"

SAMPLE_PIXELS = 1_500_000
N_FOLDS = 5
SEED = 42
WATER_CLASS = 80
MIN_PIXELS_PER_SQUARE = 200
PARAMS = dict(
    objective="regression", learning_rate=0.05, num_leaves=63, min_data_in_leaf=200,
    feature_fraction=0.8, bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0,
    verbose=-1, seed=SEED, num_threads=8,
)
NUM_ROUNDS = 400


def _worldcover_on_grid(url, transform, shape, crs) -> np.ndarray:
    out = np.zeros(shape, dtype="uint8")
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(url) as src:
        left, top = transform.c, transform.f
        right, bottom = left + shape[1] * transform.a, top + shape[0] * transform.e
        window = from_bounds(*transform_bounds(crs, src.crs, left, bottom, right, top), transform=src.transform)
        window = window.round_offsets().round_lengths()
        reproject(src.read(1, window=window), out, src_transform=src.window_transform(window), src_crs=src.crs,
                  dst_transform=transform, dst_crs=crs, resampling=Resampling.nearest)
    return out


def _metrics(y, p) -> dict:
    err = p - y
    ss_tot = float(((y - y.mean()) ** 2).sum())
    return {
        "mae": round(float(np.abs(err).mean()), 4),
        "bias": round(float(err.mean()), 4),
        "r2": round(1 - float((err ** 2).sum()) / ss_tot, 4),
        "n": int(len(y)),
    }


def sample_training_pixels(path, stats, land, water, labels, cell_index, rng):
    """Sample feature rows from usable land pixels, strip by strip."""
    y_green, y_canopy = labels
    usable = land & ~water & np.isfinite(y_green)
    rate = min(1.0, SAMPLE_PIXELS / usable.sum())
    X, yg, yc, groups = [], [], [], []
    for r0, r1 in strips(land.shape[0]):
        f = strip_features(path, stats, r0, r1)
        ok = usable[r0:r1] & np.all(np.isfinite(f), axis=0)
        ok &= rng.random(ok.shape) < rate
        rr, cc = np.nonzero(ok)
        X.append(f[:, rr, cc].T)
        yg.append(y_green[r0 + rr, cc])
        yc.append(y_canopy[r0 + rr, cc])
        groups.append(cell_index[r0 + rr, cc])
    return np.vstack(X), np.concatenate(yg), np.concatenate(yc), np.concatenate(groups), int(usable.sum())


def cross_validate(X, targets, groups, ndvi_col, rng) -> dict:
    """Grouped K-fold by 1 km square; returns metrics vs the NDVI >= 0.3 rule."""
    unique_cells = np.unique(groups)
    fold_of_cell = pd.Series(rng.integers(0, N_FOLDS, len(unique_cells)), index=unique_cells)
    fold = fold_of_cell.reindex(groups).values
    preds = {}
    for target, y in targets.items():
        pred = np.zeros_like(y)
        for k in range(N_FOLDS):
            tr, te = fold != k, fold == k
            booster = lgb.train(PARAMS, lgb.Dataset(X[tr], y[tr]), NUM_ROUNDS)
            pred[te] = np.clip(booster.predict(X[te]), 0, 1)
        preds[target] = pred
        print(f"  CV {target}: pixel MAE {np.abs(pred - y).mean():.3f}", flush=True)

    y = targets["green"]
    rule = (X[:, ndvi_col] >= 0.3).astype("float32")
    sq = pd.DataFrame({"cell": groups, "label": y, "model": preds["green"], "rule": rule})
    sq = sq.groupby("cell").agg(label=("label", "mean"), model=("model", "mean"), rule=("rule", "mean"), n=("label", "size"))
    sq = sq[sq["n"] >= MIN_PIXELS_PER_SQUARE]
    return {
        "pixel_green_model": _metrics(y, preds["green"]),
        "pixel_green_ndvi_rule": _metrics(y, rule),
        "pixel_canopy_model": _metrics(targets["canopy"], preds["canopy"]),
        "square_green_model": _metrics(sq["label"].values, sq["model"].values),
        "square_green_ndvi_rule": _metrics(sq["label"].values, sq["rule"].values),
        "squares_evaluated": int(len(sq)),
    }


def predict(path, stats, boosters, land, water, shape) -> dict[str, np.ndarray]:
    out = {t: np.full(shape, np.nan, dtype="float32") for t in boosters}
    for r0, r1 in strips(shape[0]):
        f = strip_features(path, stats, r0, r1)
        flat = f.reshape(f.shape[0], -1).T
        ok = land[r0:r1].ravel() & np.all(np.isfinite(flat), axis=1)
        for target, booster in boosters.items():
            p = np.full(flat.shape[0], np.nan, dtype="float32")
            if ok.any():
                p[ok] = np.clip(booster.predict(flat[ok]), 0, 1)
            out[target][r0:r1] = p.reshape(r1 - r0, -1)
    for arr in out.values():
        arr[water & land] = 0.0  # water counts as land but not greenery
    return out


def _square_mean_pct(arr, cell_index, land, n) -> np.ndarray:
    m = land & np.isfinite(arr)
    sums = np.bincount(cell_index[m], weights=arr[m], minlength=n + 1)[1:]
    counts = np.bincount(cell_index[m], minlength=n + 1)[1:]
    return np.round(np.divide(sums, counts, out=np.full(n, np.nan), where=counts > 0) * 100, 1)


def per_square(out, canopy_label, cell_index, land, cells) -> pd.DataFrame:
    n = len(cells)
    result = pd.DataFrame({"cell_id": cells["cell_id"].values})
    result["tree_canopy_pct"] = _square_mean_pct(out["canopy"], cell_index, land, n)
    # Canopy from the ~1 m map (2017-19), for change over time.
    result["tree_canopy_2018_19_pct"] = _square_mean_pct(canopy_label, cell_index, land, n)
    result["tree_canopy_change_pct"] = (result["tree_canopy_pct"] - result["tree_canopy_2018_19_pct"]).round(1)
    # Trees plus grass-only pixels: a strict definition that misses lawns and verges
    # narrower than a pixel. Kept for reference; not used for the 50% target.
    result["green_strict_pct"] = _square_mean_pct(out["green"], cell_index, land, n)
    return result


def main() -> None:
    rng = np.random.default_rng(SEED)
    train_path, apply_path = composite_path("2018_2019"), composite_path("2024_2025")
    with rasterio.open(train_path) as ref:
        transform, shape, crs, band_names = ref.transform, (ref.height, ref.width), ref.crs, ref.descriptions
    names = feature_names(band_names)

    cells = load_land_cells()
    cell_index = cell_index_raster(cells, transform, shape, crs)  # 0 = sea / outside Singapore
    land = cell_index > 0
    with rasterio.open(LABELS_PATH) as src:
        labels = (src.read(1), src.read(2))
    canopy_label = labels[1].copy()

    water_2020 = _worldcover_on_grid(WORLDCOVER_2020_URL, transform, shape, crs) == WATER_CLASS
    X, y_green, y_canopy, groups, n_usable = sample_training_pixels(
        train_path, band_stats(train_path, land), land, water_2020, labels, cell_index, rng
    )
    del labels, water_2020
    print(f"Training pixels: {len(X):,} sampled from {n_usable:,} usable land pixels; {len(names)} features", flush=True)

    targets = {"green": y_green, "canopy": y_canopy}
    metrics = cross_validate(X, targets, groups, names.index("ndvi"), rng)

    boosters = {t: lgb.train(PARAMS, lgb.Dataset(X, y), NUM_ROUNDS) for t, y in targets.items()}
    for t, b in boosters.items():
        b.save_model(str(MODEL_DIR / f"lgbm_{t}.txt"))
    gain = pd.Series(boosters["green"].feature_importance("gain"), index=names).sort_values(ascending=False)
    metrics["top_features"] = (gain / gain.sum()).round(3).head(8).to_dict()
    metrics["training_pixels"] = int(len(X))
    metrics["label_mean_green"] = round(float(y_green.mean()), 4)
    del X

    water_2021 = _worldcover_on_grid(WORLDCOVER_2021_URL, transform, shape, crs) == WATER_CLASS
    out = predict(apply_path, band_stats(apply_path, land), boosters, land, water_2021, shape)
    canopy_label[water_2021 & land] = 0.0
    per_square(out, canopy_label, cell_index, land, cells).to_csv(OUT_CSV, index=False)

    with rasterio.open(apply_path) as ref:
        profile = ref.profile | dict(count=2, dtype="float32", nodata=np.nan)
    with rasterio.open(PREDICTION_PATH, "w", **profile) as dst:
        dst.write(out["green"], 1)
        dst.write(out["canopy"], 2)
        dst.set_band_description(1, "green")
        dst.set_band_description(2, "canopy")

    METRICS_PATH.write_text(json.dumps(metrics, indent=2))
    print(json.dumps(metrics, indent=1))
    print(f"Wrote {OUT_CSV}")


if __name__ == "__main__":
    main()
