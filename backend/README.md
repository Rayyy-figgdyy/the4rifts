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
