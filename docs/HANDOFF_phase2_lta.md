# Handoff: finish Phase 2 with LTA DataMall data

Status: everything in Phase 2 except LTA data is done on branch `phase-2-data` (draft PR #2). This note is for the Kiro session that adds the LTA part. Delete this file in the same PR once the LTA part is merged.

## Before starting

1. Work on branch `phase-2-data` (PR #2 is still open). Don't create a new branch.
2. Check the key is available: `LTA_ACCOUNT_KEY` must be set in the environment. Never print it, log it or commit it.
3. Set up: `python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt`. Run commands from `backend/` with `HOME=/tmp` (DuckDB needs a writable home).
4. Cached results for other sources are not in git (`backend/data/raw/` is ignored). `python -m pipeline.build_features` recomputes them on first run (~10 minutes, ~1.5 GB download).

## What to add

New module `backend/pipeline/sources/lta.py`, wired into `pipeline/build_features.py` like the other sources (cached as `data/raw/cache/lta.parquet`). If `LTA_ACCOUNT_KEY` is missing, skip LTA with a clear message instead of failing.

API basics: base URL `https://datamall2.mytransport.sg/ltaodataservice/`, header `AccountKey: <key>`, JSON results under `value`, paged 500 records at a time with `$skip`. **Confirm exact endpoint paths and versions against the current LTA DataMall API User Guide** (https://datamall.lta.gov.sg/content/datamall/en/dynamic-data.html), since LTA moves some endpoints to new versions (e.g. `v3/`, `v4/`).

| Data | Endpoint (verify) | Per-square output |
|---|---|---|
| Bus stop locations | `BusStops` | Needed to place bus passenger volumes |
| Passenger volume by bus stop | `PV/Bus?Date=YYYYMM` (returns a link to a zipped CSV, latest ~3 months available) | Weekday / weekend tap-ins + tap-outs by hour; derive `bus_pax_weekday_daily`, `bus_pax_peak_hour` |
| Passenger volume by train station | `PV/Train?Date=YYYYMM` | Same, `train_pax_*`. Station codes like `NS1-EW24` need locations: try Overture places or OpenStreetMap station `ref` tags, or LTA's static "Train Station Exit" geospatial dataset |
| Traffic speed bands | `TrafficSpeedBands` | Live snapshot only (speed band 1–8 per road segment). Per square: road-length-weighted mean speed band and share of length in bands 1–3 (congested). Note this is congestion, not vehicle volume |

Foot traffic = bus + train passenger volumes in the square (a stand-in: no public pedestrian counts exist). Vehicle traffic = road length by type (already in the data) plus speed bands.

## Then

1. Rebuild with `python -m pipeline.build_features`, sanity-check values for Downtown Core, Outram, Tampines (busy) vs Central Water Catchment (near zero).
2. Add the new columns to the table in `backend/README.md`, with sources and limits.
3. Update `docs/PLAN.md` (Phase 2 line) and the PR #2 description, then mark PR #2 ready for review (`gh api repos/Rayyy-figgdyy/the4rifts/pulls/2 -X PATCH -F draft=false` may not work for drafts; if not, tell the user to click "Ready for review").
4. Only merge when a team member approves it in chat (see `.kiro/steering/project.md`).
