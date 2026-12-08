# Project context: Singapore greenery and heat map

This file is read by every Kiro session on this repo. Keep it up to date when goals, data sources or the stack change.

## What we're building

A web app for the HackRift hackathon. It divides Singapore into 1 km × 1 km squares and flags squares that miss our greenery or temperature targets. Clicking a square shows its conditions, a cooling simulation, and recommended interventions.

- **Main goal:** reduce the urban heat island effect by increasing greenery. Lower carbon emissions are a secondary benefit; urban greenery's carbon impact is small, so the pitch leads with cooling.
- **Users:** urban planners (to prioritise where to green) and the public (for awareness).
- **Scope:** the whole island at grid level, with deep dives on 3–4 flagged areas.

## Targets

- **Greenery:** at least 50% of each 1 km² square, counting ground-level, rooftop and vertical greenery.
- **Temperature:** daily maximum of 32°C or lower.

A square is flagged if it misses either target. Temperature is checked against Phase 5's **estimated** per-square mean daily maximum (`tmax_est_c` in `grid_status.csv`, from `air_tmax_est_c` in `cooling_model.csv`). Label it "estimated" wherever it's shown. (History: flagging was greenery-only in Phase 3 because station-only temperature flagged inland nature reserves; the team switched temperature flags back on after Phase 5.)

Pipeline run order: `pipeline.build_features` → `pipeline.baseline` → `models.greenery.*` → `models.cooling.train` → `pipeline.baseline` again (baseline and the cooling model read each other's outputs) → `pipeline.export_frontend` (writes the web app's data to `frontend/public/data/`).

**Greenery measures (team decision, Phase 4):** the 50% target uses `greenery_pct` (share of land with Sentinel-2 NDVI ≥ 0.3, Phase 3). The Phase 4 model's `tree_canopy_pct` is shown alongside it and used for the cooling model and street-tree recommendations. Don't use `green_strict_pct` for the target; it misses lawns and verges.

**Cooling figures (Phase 5):** air temperature change = 0.35 × surface temperature change (Singapore-calibrated; 0.52 as the upper end). Present simulated cooling as estimates from the model, with that range. Per-square air temperature is `air_tmax_est_c` in `cooling_model.csv`; it's an estimate, not a measurement.

"Mean daily maximum" means: each day's highest reading at a station, averaged over the year (the typical day's peak), not an hourly average.

### Team decisions on how targets are calculated

- **Water:** water (reservoirs, rivers) stays in each square's land area, so it lowers greenery %. Each square also shows its water %, so a low score caused by a reservoir is visible and explained. Water does not count as greenery.
- **Offshore islands:** squares whose main planning area is Western Islands or North-Eastern Islands (170 squares, including Jurong Island and Pulau Tekong) are shown on the map and flagged like any other square, but left out of the priority list and deep dives. The grid marks them with `priority_excluded = true`.

## Baseline facts (cite these sources in the pitch)

- Island-wide vegetation cover is 56% of land area (Yee et al. 2011, Gardens' Bulletin Singapore 63: 205–212).
- Rooftop and vertical greenery exceeded 255 ha by end-2025 (Straits Times).
- Annual mean daily maximum was 31.8°C in 2025 and 31.9°C in 2023 (MSS "Year in Numbers" reports).
- Record high: 37°C at Ang Mo Kio on 13 May 2023 (MSS).
- Urban heat island effect averages about 4°C and can exceed 7°C at some hours.
- Measured cooling from greenery in Singapore: 2.4°C daytime difference between dense and sparse greenery at One-North (ASCE study); 0.9–2.6°C from tree-shaded streets.

No public source gives greenery % per 1 km² square or per planning area. We compute those ourselves (Phase 3).

## Data sources

| Metric | Source | Notes |
|---|---|---|
| Greenery | Sentinel-2 imagery (10 m), ESA WorldCover | Satellites see rooftop greenery but not green walls; vertical greenery is estimated and labelled as such. |
| Air temperature, humidity | data.gov.sg real-time weather API (`api-open.data.gov.sg/v2`) | No key needed. Station-level, not per square; interpolate across the grid. |
| Surface temperature | Landsat 8/9 thermal band | Measures ground temperature, not air temperature. Say so wherever it is shown. |
| Building volume | OpenStreetMap footprints + NUS Urban Analytics Lab HDB 3D model | Non-HDB building heights are estimated. |
| Vehicle traffic | LTA DataMall traffic speed bands | Requires a free LTA DataMall account key, stored in an env var. |
| Foot traffic | LTA DataMall passenger volume by MRT station / bus stop | Proxy: no public hourly pedestrian counts exist. |
| Area names | URA Master Plan planning area boundaries (data.gov.sg) | |

## AI components

1. **Greenery detection:** pixel classifier on Sentinel-2 imagery → greenery % per square.
2. **Cooling model:** predicts surface temperature from square features; powers the "what if we add X% greenery" simulation.
3. **Recommendations:** ranks interventions per flagged square using the cooling model. Summaries are generated from templates; no LLM API is used.

## Tech stack

- **Backend, data and models:** Python, FastAPI. Code in `backend/`.
- **Frontend:** React with MapLibre GL. Code in `frontend/`.

## Plan

The phased build plan and progress are in #[[file:docs/PLAN.md]].

## Working conventions

- Four team members work in separate Kiro sessions. Work on a branch per task and merge into `main` through a pull request; never commit straight to `main`.
- Check open PRs and GitHub issues before starting a phase, so two people don't build the same thing.
- Never commit API keys or secrets. Use environment variables and list required ones in `.env.example`.
- When showing a number in the app or pitch, keep a record of its source.
- Kiro may merge a pull request (via `gh api repos/Rayyy-figgdyy/the4rifts/pulls/{n}/merge -X PUT`) only after a team member explicitly approves that PR in chat. Never merge on its own initiative.
- The LTA DataMall key is read from the `LTA_ACCOUNT_KEY` environment variable. Add it as a Secret in Kiro (Settings > Environments), never in code or chat.
