# Backend

Python data pipeline, AI models and (later) the FastAPI server.

## Setup

```bash
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
```

## Pipeline steps

Run each step from the `backend/` folder. Raw downloads go to `data/raw/` (not committed). Outputs go to `data/processed/` (committed, so the frontend can use them without re-running the pipeline).

### Phase 1: grid

```bash
../.venv/bin/python -m pipeline.build_grid
```

Writes `data/processed/grid.geojson`: 933 squares of 1 km × 1 km covering Singapore, in WGS84. The squares are laid out in SVY21 (EPSG:3414) and snapped to whole kilometres. Squares that are less than 10% land are dropped. The kept squares cover 99.6% of the planning-area land.

Properties on each square:

| Property | Meaning |
|---|---|
| `cell_id` | SVY21 easting/northing of the south-west corner in km, e.g. `E29-N31` |
| `svy21_x`, `svy21_y` | South-west corner in SVY21 metres |
| `land_area_km2` | Area of the square inside a planning area (land, including reservoirs) |
| `land_fraction` | `land_area_km2` / 1 km² |
| `planning_area`, `region` | URA planning area covering most of the square's land |
| `planning_area_share` | Share of the square's land in that planning area |
| `planning_areas_all` | Every overlapping planning area with its share, largest first |
| `priority_excluded` | `true` for squares in Western Islands or North-Eastern Islands. Shown and flagged on the map, but left out of the priority list |
| `centroid_lon`, `centroid_lat` | Centre of the square |

Later phases should use `land_area_km2` as the denominator for percentages like greenery cover, so coastal squares aren't penalised for the sea.

Source: URA Master Plan 2025 Planning Area Boundary (No Sea), data.gov.sg dataset `d_2cc750190544007400b2cfd5d7f53209`.

### Phase 2: attach data to each square

```bash
HOME=/tmp ../.venv/bin/python -m pipeline.build_features            # reuse cached sources
HOME=/tmp ../.venv/bin/python -m pipeline.build_features --refresh  # recompute everything
```

(`HOME=/tmp` is only needed where the home folder is read-only, as in Kiro's sandbox; DuckDB writes extensions there.)

A full refresh downloads about 1.5 GB and takes around 10 minutes. Each source's result is cached in `data/raw/cache/`, so deleting one file there reruns only that source.

Outputs:
- `data/processed/grid_features.geojson`: the grid with every column below. Use this in the frontend.
- `data/processed/grid_features.csv`: the same table without shapes, for spreadsheets.
- `data/processed/weather_stations.geojson`: the NEA stations and their summaries.

All percentages and shares are over the square's **land** (sea excluded, reservoirs included).

| Columns | Meaning | Source |
|---|---|---|
| `lc_tree`, `lc_shrub`, `lc_grass`, `lc_cropland`, `lc_built`, `lc_bare`, `lc_water`, `lc_wetland`, `lc_mangrove` | Share of land in each land-cover class (0–1, sums to 1) | ESA WorldCover 2021, 10 m |
| `ndvi_mean` | Mean NDVI (vegetation index, −1 to 1) | Sentinel-2, median of 30 scenes from 2024–2025, clouds removed |
| `ndvi_share_ge_0_3`, `ndvi_share_ge_0_5` | Share of land with NDVI ≥ 0.3 (any vegetation) or ≥ 0.5 (dense vegetation) | Same |
| `lst_median_c`, `lst_p90_c` | Median and 90th-percentile **surface** temperature across clear scenes, °C | Landsat 8/9, 31 scenes from 2024–2025, ~10:30 am |
| `lst_scenes` | Number of clear scenes used | Same |
| `lst_computed_share` | Share of the square's readings that we calculated from Landsat's thermal radiance, because USGS's surface temperature has a gap there (71 squares, mostly Sengkang, Punggol, Pasir Ris, Pulau Ubin). Our calculation matches USGS's to within 0.35°C on average where both exist | Same |
| `tmax_mean_c`, `tmax_p90_c` | Mean and 90th-percentile daily maximum **air** temperature, °C | NEA stations, 2023, interpolated |
| `tmax_days_over_target_pct` | % of days with a maximum above 32°C | Same |
| `temp_station_km` | Distance to the nearest station used | Same |
| `rh_mean_pct`, `rh_afternoon_mean_pct` | Mean relative humidity, all day and 12:00–16:00 | NEA stations, 2024, interpolated |
| `building_footprint_m2`, `building_footprint_pct` | Ground area covered by buildings | Overture Maps 2026-11-18 |
| `building_volume_m3` | Total building volume | Overture + NUS HDB 3D model |
| `built_volume_density_m` | Building volume per m² of land (average building height if spread evenly over the land) | Same |
| `building_mean_height_m`, `building_max_height_m` | Footprint-weighted mean and tallest height | Same |
| `building_height_measured_share` | Share of footprint with a real height (from Overture, the NUS HDB 3D model, or HDB's block register); the rest assumes 10 m | Same + HDB Property Information |
| `building_count` | Number of buildings (counted in each square they overlap) | Overture |
| `road_expressway_km`, `road_major_km`, `road_minor_km` | Road length by type, one of the vehicle-traffic measures (with speed bands below) | Overture |
| `bus_pax_weekday_daily`, `bus_pax_weekend_daily` | Average tap-ins + tap-outs per day at the square's bus stops, on weekdays and on weekends/public holidays | LTA DataMall Passenger Volume by Bus Stops (month in `pax_month`) + Bus Stops |
| `bus_pax_peak_hour` | Average tap-ins + tap-outs in the square's busiest weekday hour | Same |
| `train_pax_weekday_daily`, `train_pax_weekend_daily`, `train_pax_peak_hour` | Same for MRT/LRT stations. Interchanges count once (LTA merges their codes, e.g. `EW14/NS26`) | LTA DataMall Passenger Volume by Train Stations; station locations from LTA's GTFS train feed |
| `bus_stop_count`, `train_station_count` | Bus stops and train stations in the square | Same |
| `foot_traffic_weekday_daily`, `foot_traffic_peak_hour` | Bus + train, a stand-in for foot traffic. The peak hour is the busiest weekday hour for both combined | Same |
| `pax_month` | Month of the passenger data (`2026-10` in the committed files) | Same |
| `traffic_speed_band_mean` | Road-length-weighted LTA speed band (1 = under 10 km/h, 8 = 70 km/h or more) on expressways and arterial roads. Empty where the square has none | LTA DataMall Traffic Speed Bands (v4) |
| `traffic_congested_share` | Share of that road length in bands 1–3 (under 30 km/h) | Same |
| `traffic_speed_road_km` | Length of expressway and arterial road the speed band columns are based on | Same |
| `traffic_snapshot` | When the speed bands were read (Singapore time; `2026-12-08 16:56`, a Tuesday afternoon, in the committed files) | Same |

LTA columns need the `LTA_ACCOUNT_KEY` environment variable (a free [LTA DataMall](https://datamall.lta.gov.sg/content/datamall/en/request-for-api.html) key; see `.env.example`). Without it, the pipeline skips them with a message, unless `data/raw/cache/lta.parquet` already exists.

Known limits (say so in the app and pitch):
- **Air temperature is coarse.** It comes from 16 stations, so values change smoothly across the island. Surface temperature shows street-level differences but measures the ground, not the air.
- **Data years differ.** Air temperature is from 2023 (the latest full year NEA has published), humidity from 2024, land cover from 2021, satellite imagery from 2024–2025, passenger volumes from October 2026.
- **Building heights are partly estimated.** About a quarter of building footprint has a measured height; HDB blocks are well covered, including those built after 2019. The rest assumes 10 m, which undercounts tall private buildings. GlobalBuildingAtlas and GHSL building height were tested as fillers and rejected: against 10,966 HDB blocks with known heights, both estimate the median block at ~57% of its real height, with almost no block-by-block correlation (r < 0.1).
- **Surface temperature is checked against MODIS.** On the same days, our values correlate with NASA's 1 km MODIS readings at r = 0.80 for USGS's values and r = 0.84 for the ones we calculated. Landsat reads about 8°C hotter than MODIS, which is expected: Landsat's 30 m pixels pick out hot roofs and roads that MODIS averages over 1 km.
- **Foot traffic is a public-transport stand-in.** No public pedestrian counts exist. Tap-ins + tap-outs miss walking trips that don't start or end at a bus stop or station, and miss rail transfers inside the gantries. Each trip counts at both ends: island-wide, 8.2 M bus and 6.3 M train taps per weekday, against LTA's 2025 average daily ridership of 3.84 M bus and 3.70 M MRT + LRT trips (all days; LTA "Average Daily Public Transport Ridership", DataMall Facts & Figures). Train taps run lower than twice the rail trips because transfers inside the gantries aren't tapped. A square with no stops shows 0 even if people walk there.
- **Speed bands show congestion from a single moment, not vehicle numbers.** They come from one live snapshot (Tuesday 8 Dec 2026, 16:56). Rerunning the LTA source takes a new snapshot, so values change with the time of day. Minor and small roads are left out because their speed limits keep them in low bands whatever the traffic (81% of small-road length is in bands 1–3). 388 squares have no expressway or arterial road and no speed value.
- **WorldCover misses street trees** mixed with roads at 10 m, so its green share (44% island-wide) is lower than the 56% from the 2011 vegetation map. Phase 3 compares it with NDVI, and Phase 4 replaces both with our own model.

### Phase 3: baseline figures and flags

```bash
../.venv/bin/python -m pipeline.baseline
```

Reads `grid_features.geojson` and writes new files only:
- `data/processed/grid_status.csv`: per-square `greenery_pct` (share of land with NDVI ≥ 0.3), `greenery_pct_worldcover` (for comparison), `water_pct`, `built_pct`, temperatures, `flag_greenery`, `flag_temperature`, `flagged`, `flag_reason`, and the gap to each target (`greenery_gap_pct`, `greenery_gap_ha`, `temperature_gap_c`). Join to the grid on `cell_id`.
- `data/processed/baseline_by_area.csv`: land-area-weighted averages and flag counts per planning area.
- `data/processed/baseline_summary.json`: island and mainland figures, lowest and hottest squares, example places.
- `docs/BASELINE.md`: the figures written up, including how each is defined and known issues.

### Phase 4: greenery model (tree canopy)

Code in `models/greenery/`; method, accuracy and limits in `docs/GREENERY_MODEL.md`.

```bash
HOME=/tmp ../.venv/bin/python -m models.greenery.composite
HOME=/tmp ../.venv/bin/python -m models.greenery.labels
HOME=/tmp ../.venv/bin/python -m models.greenery.train
```

Writes `data/processed/greenery_model.csv` (join on `cell_id`):

| Column | Meaning |
|---|---|
| `tree_canopy_pct` | Model estimate of tree canopy share of the square's land, 2024–25 |
| `tree_canopy_2018_19_pct` | Canopy share from Meta's 1 m canopy map (imagery 2017–19) |
| `tree_canopy_change_pct` | Difference in percentage points (unreliable on a few small offshore islands) |
| `green_strict_pct` | Trees + grass-only pixels; misses lawns and verges. Reference only, not used for the target |

The 50% greenery target still uses `greenery_pct` from Phase 3.

### Phase 5: cooling model and simulation

```bash
HOME=/tmp ../.venv/bin/python -m models.cooling.train
```

Writes `data/processed/cooling_model.csv` (join on `cell_id`): estimated air temperature per square (`air_tmax_est_c`) and simulated cooling. For a custom what-if:

```python
from models.cooling.simulate import Simulator
Simulator().run("E30-N30", add_tree_canopy_pct=10)
```

Method, accuracy, calibration and limits: `docs/COOLING_MODEL.md`.

### Phase 8: recommendations

```bash
HOME=/tmp ../.venv/bin/python -m models.recommend   # after models.cooling.train
HOME=/tmp ../.venv/bin/python -m pipeline.export_frontend
```

For every square, estimates how much street trees, trees on open ground and rooftop gardens could add, and the cooling of each from the Phase 5 model. Writes `data/processed/recommendations.csv` (one row per square and option, ranked by cooling) and `recommendations_summary.csv` (all options combined, greenery and daily high afterwards, and a template-built summary). Assumptions are in the docstring of `models/recommend.py`: 12 m of canopy per km of main road and 6 m per km of minor road, half of open grass and bare ground, 30% of roof area. Green walls are listed without an estimate.
