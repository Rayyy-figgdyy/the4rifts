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
| `road_expressway_km`, `road_major_km`, `road_minor_km` | Road length by type, a stand-in for vehicle traffic until LTA data is added | Overture |

Known limits (say so in the app and pitch):
- **Air temperature is coarse.** It comes from 16 stations, so values change smoothly across the island. Surface temperature shows street-level differences but measures the ground, not the air.
- **Data years differ.** Air temperature is from 2023 (the latest full year NEA has published), humidity from 2024, land cover from 2021, satellite imagery from 2024–2025.
- **Building heights are partly estimated.** About a quarter of building footprint has a measured height; HDB blocks are well covered, including those built after 2019. The rest assumes 10 m, which undercounts tall private buildings. GlobalBuildingAtlas and GHSL building height were tested as fillers and rejected: against 10,966 HDB blocks with known heights, both estimate the median block at ~57% of its real height, with almost no block-by-block correlation (r < 0.1).
- **Surface temperature is checked against MODIS.** On the same days, our values correlate with NASA's 1 km MODIS readings at r = 0.80 for USGS's values and r = 0.84 for the ones we calculated. Landsat reads about 8°C hotter than MODIS, which is expected: Landsat's 30 m pixels pick out hot roofs and roads that MODIS averages over 1 km.
- **WorldCover misses street trees** mixed with roads at 10 m, so its green share (44% island-wide) is lower than the 56% from the 2011 vegetation map. Phase 3 compares it with NDVI, and Phase 4 replaces both with our own model.
