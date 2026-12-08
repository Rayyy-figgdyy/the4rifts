# Cooling model and simulation (Phase 5)

Code: `backend/models/cooling/`. Per-square output: `backend/data/processed/cooling_model.csv` (join on `cell_id`). Metrics: `backend/data/processed/cooling_model_metrics.json`. What-if function for the app: `models.cooling.simulate.Simulator`.

## What it does

1. **Predicts how hot each square's surface gets** from its tree canopy, other greenery, water, buildings, roads and location.
2. **Simulates greening**: change a square's tree canopy or other greenery and see the predicted change in temperature.
3. **Estimates air temperature (mean daily maximum) for every square**, so the 32°C target can be checked square by square instead of from 16 weather stations.

## 1. Surface temperature model

| | |
|---|---|
| Target | Median daytime surface temperature per square, Landsat 2024–25 (~10:30 am) |
| Inputs | Tree canopy % (Phase 4), other greenery % (greenery % minus canopy), water %, building footprint %, mean building height, expressway + major road length, distance to coast, position |
| Model | LightGBM with **monotone constraints**: more tree canopy, other greenery or water can never predict a hotter square; more building footprint or road can never predict a cooler one. This keeps simulations physically sensible. |
| Training | 857 squares that are at least 30% land |

**Accuracy**, using spatial cross-validation: whole 4 km × 4 km blocks are held out, so the model is tested on areas it never saw.

| | Mean error | R² |
|---|---|---|
| Model | **0.98°C** | **0.86** |
| Linear regression, for comparison | 1.02°C | 0.85 |

What drives surface temperature (share of the model's gain): building footprint 50%, tree canopy 24%, water 14%, location 9%. Other greenery (grass, shrubs) adds just 1%: in our data, grass cools surfaces far less than trees.

## 2. From surface to air temperature

Air warms less than surfaces. We convert with a factor of **0.35°C of air per 1°C of surface**, calibrated to Singapore:
- At One-North, the measured daytime **air** gap between dense and sparse greenery was **2.4 K** (Jusuf et al., ASCE Journal of Urban Planning and Development, 2011).
- In our data, the **surface** gap between dense (≥ 70%) and sparse (≤ 30%) greenery squares is **6.9°C**.
- 2.4 / 6.9 = 0.35.

As an upper end we also report 0.52, the air-to-surface ratio measured with a dense sensor network in Calgary during a heatwave (Zaerpour et al. 2025, *npj Urban Sustainability*, doi:10.1038/s42949-025-00277-x).

## 3. Air temperature per square

`air_tmax_est_c` = regional value + local adjustment:
- **Regional:** NEA stations' 2023 mean daily maximum, spread by distance (as in Phase 2). Stations sit over open grass, so they measure the area's background air temperature.
- **Local:** 0.35 × (the square's surface temperature − the surface temperature at the nearby stations), capped at ±3°C, which is Singapore's daytime urban heat island range.

| Area | Station-only (Phase 3) | Estimated (Phase 5) |
|---|---|---|
| Outram | 31.81°C | 33.11°C |
| Jurong West | 31.87°C | 33.22°C |
| Downtown Core | 31.77°C | 32.39°C |
| Tampines | 31.35°C | 31.65°C |
| Ang Mo Kio | 32.18°C | 31.31°C |
| Central Water Catchment | 32.07°C | 29.50°C |

Squares above 32°C now follow built-up areas: their median greenery is 40%, against 62% with station-only values. Only 10 mainland squares with ≥ 70% greenery are above 32°C (previously most temperature-flagged squares were nature reserves).

**These estimates aren't measured.** The 16 stations can't confirm them square by square: in leave-one-station-out tests, no method (station-only, distance to coast, surface temperature) predicted held-out stations meaningfully better than the island average, because the stations span only 1°C. The local adjustment rests on the Singapore calibration above.

## 4. Simulation results

Average over mainland squares that are at least half land:

| Change | Air temperature change (mean daily max) |
|---|---|
| +10 points of tree canopy | **−0.36°C** (up to −0.53°C with the upper factor) |
| +10 points of other greenery | −0.03°C |
| Flagged squares raised to 50% greenery, all as trees | −0.70°C on average |

Examples from `Simulator.run`:

| Square | Change | Air now | After |
|---|---|---|---|
| City Hall (E30-N30) | +10 points trees | 32.59°C | 32.04°C (−0.55) |
| City Hall (E30-N30) | +30 points trees (to 54% greenery) | 32.59°C | 31.36°C (−1.23) |
| Tanjong Pagar (E29-N28) | +20 points trees | 33.66°C | 32.60°C (−1.06) |
| Tampines (E40-N37) | +15 points other greenery | 31.96°C | 31.92°C (−0.04) |

**Check against published Singapore figures:** tree-shaded streets are 0.9–2.6°C cooler than unshaded ones. Our square-wide effects are smaller (−0.4 to −1.2°C for realistic planting), which is expected: a street-level comparison is under the trees, while ours is averaged over a whole 1 km² square. For comparison, Zaerpour et al. (2025) found −0.8°C per 10% more canopy in Calgary.

## Known limits

- **Green walls** aren't in the data, so the model can't simulate them. Phase 8 will use published figures for them.
- **Other greenery shows almost no cooling.** This is what the data says about grass. But rooftop gardens also cool the building below, which surface temperature from above partly misses. Treat the rooftop result as a lower bound.
- **One time of day.** Landsat passes at ~10:30 am; peak air temperature is around 2–3 pm.
- **Associations, not experiments.** The model learns how greener squares differ from less green ones; actual planting may differ.

## Outputs (`cooling_model.csv`)

| Column | Meaning |
|---|---|
| `surface_temp_pred_c` | Model's surface temperature for the square as it is |
| `air_tmax_est_c` | Estimated mean daily maximum air temperature |
| `air_tmax_station_c` | Station-only value (as in Phases 2–3), for comparison |
| `air_change_10pt_trees_c`, `air_change_10pt_other_green_c` | Air change from +10 points of trees / other greenery (capped by available land) |
| `greenery_gap_pct` | Points needed to reach 50% greenery (capped by available land) |
| `air_change_to_target_trees_c`, `air_change_to_target_other_green_c` | Air change from closing that gap with trees / other greenery |
| `trees_needed_for_32c_pct` | Extra tree canopy (5-point steps) to bring the estimate to 32°C; 0 if already there; empty if trees alone can't |

## Rerunning

```bash
HOME=/tmp ../.venv/bin/python -m models.cooling.train   # ~1 minute, from backend/
```

![Air temperature and cooling](images/phase5_cooling.png)
