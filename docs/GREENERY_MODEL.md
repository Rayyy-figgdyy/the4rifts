# Greenery model (Phase 4)

Code: `backend/models/greenery/`. Output: `backend/data/processed/greenery_model.csv` (join on `cell_id`). Metrics: `backend/data/processed/greenery_model_metrics.json`.

## What it does

A machine-learning model estimates, for every 10 m pixel of Singapore, **what share of the pixel is tree canopy**. It works from Sentinel-2 satellite images, so it can be rerun whenever new images arrive. Averaged over each 1 km square, this gives `tree_canopy_pct`.

It sees partial cover: a 10 m pixel that is 40% street-tree canopy and 60% road scores 0.4, where a land-cover map has to call the whole pixel either "tree" or "built".

## Team decision: how it's used

- **The 50% greenery target keeps using `greenery_pct` from Phase 3** (share of land with NDVI ≥ 0.3, 53.2% island-wide, close to the published 56%).
- **Tree canopy is reported alongside it**, and feeds the cooling model (Phase 5) and street-tree recommendations (Phase 8), since trees do most of the cooling.
- The model's broader "trees + grass" estimate (`green_strict_pct`, 30.7% island-wide) is kept for reference only. Its training labels count grass only where a whole 10 m pixel is grass, so it misses lawns and verges and would flag almost every square.

## How it was built

| Step | Detail |
|---|---|
| Training labels | Tree canopy share of each 10 m pixel, from Meta / WRI's **1 m High Resolution Canopy Height Map** (Tolan et al. 2024, CC BY 4.0, imagery 2017–19): share of ~1.2 m cells with canopy ≥ 2 m tall. Grass: ESA WorldCover 2020 grassland / cropland / wetland. |
| Training images | Cloud-free median of 54 Sentinel-2 scenes from 2018–19, matching the label dates. |
| Applied to | Cloud-free median of 30 Sentinel-2 scenes from 2024–25. |
| Features (20) | 6 vegetation / water / built-up indices, 10 bands standardised within each period (the two periods differ in brightness by 5–20% because ESA changed its processing), and NDVI averaged and varied over 3×3 and 7×7 pixel windows. |
| Model | LightGBM gradient-boosted trees (regression), trained on 1.5 million sampled land pixels; water excluded. |

## How accurate it is

Tested with 5-fold cross-validation **by 1 km square**: each test pixel comes from a square the model never saw in training.

| Measure | Model | Current rule (NDVI ≥ 0.3), for comparison |
|---|---|---|
| Tree canopy, per pixel: R² | **0.69** (mean error 0.13) | n/a |
| Trees + grass, per pixel: R² | 0.58 (mean error 0.20) | −0.14 (mean error 0.26) |
| Trees + grass, per 1 km square: R² | **0.89** (mean error 5.5 points) | −0.06 (mean error 21.6 points) |
| Bias | ~0 | +20 points (counts part-green pixels as fully green) |

R² is how much of the variation the model explains (1 = perfect, 0 = no better than guessing the average).

Most useful inputs: the green-band vegetation index (GNDVI, 44% of the model's gain), the water index (NDWI, 20%), and how much NDVI varies within 3×3 pixels (7%), which picks up mixed tree / road pixels.

## Results

| Area | Tree canopy 2024–25 | Greenery % (Phase 3, for the target) |
|---|---|---|
| Island | 22.3% | 53.2% |
| Downtown Core | 8.6% | 30.3% |
| Tampines | 13.4% | 50.4% |
| Ang Mo Kio | 25.9% | 59.1% |
| Bukit Timah | 28.2% | 70.5% |
| Central Water Catchment | 60.6% | 79.0% |

(Planning-area figures are averages of their squares.)

**Change since 2018–19:** comparing the model's 2024–25 canopy with the 1 m map's 2017–19 canopy, squares agree closely overall (r = 0.92, median change 0). The largest losses are in Tengah (58.7% → 32.7% across the area), where a new HDB town has been built on former forest, and in parts of the Western Water Catchment.

## Known limits

- **Grass and shrubs under 2 m** aren't in `tree_canopy_pct` by design. Use `greenery_pct` for total greenery.
- **Small offshore islands**: in 4 squares (mostly Western and Southern Islands) the 1 m map shows almost no canopy where WorldCover shows forest, likely gaps in Meta's imagery. The model, trained on all of Singapore, gives these squares 25–50% canopy, which looks more plausible; their `tree_canopy_change_pct` (+25 to +48 points) is not a real change.
- **Label age**: labels are from 2017–19. Areas that changed after that (e.g. Tengah) were still learned from the right images, because training used the 2018–19 composite.
- **Green walls** are invisible from above, as with every satellite measure.

## Rerunning

From `backend/` (needs ~3 GB of downloads; each step stays under the sandbox's ~3 GB memory limit):

```bash
HOME=/tmp ../.venv/bin/python -m models.greenery.composite   # ~25 min: both Sentinel-2 composites
HOME=/tmp ../.venv/bin/python -m models.greenery.labels      # ~1 min after the 1.5 GB canopy tiles download
HOME=/tmp ../.venv/bin/python -m models.greenery.train       # ~3 min: cross-validation, training, prediction
```

![Tree canopy and change](images/phase4_canopy.png)
