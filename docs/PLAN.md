# Build plan

Each phase ends with a pull request into `main`. Tick the box when the PR is merged.

## Data foundation

- [x] **Phase 1: Build the 1 km grid.** Cover Singapore's land area with 1 km × 1 km squares. Give each square an ID and tag it with its URA planning area (e.g. Tampines, Downtown Core).
- [x] **Phase 2: Load the data.** Pull each data source (see `.kiro/steering/project.md`) and attach its values to the grid squares. Done: land cover, NDVI, surface temperature, air temperature, humidity, buildings, roads, LTA passenger volumes by bus stop and train station (foot traffic stand-in) and LTA traffic speed bands (congestion).
- [x] **Phase 3: Calculate baseline numbers.** Greenery % per square from Sentinel-2 NDVI (≥ 0.3). Report the island-wide average, the lowest square, and averages per planning area. Also compute water % per square for display. See `docs/BASELINE.md`.

## AI models

- [x] **Phase 4: Greenery detection model.** Estimate the tree canopy share of each 10 m pixel of Sentinel-2 imagery, trained on a 1 m canopy map, then compute tree canopy % per square. Tree canopy is reported alongside greenery % (which stays the measure for the 50% target) and feeds Phases 5 and 8. See `docs/GREENERY_MODEL.md`.
- [ ] **Phase 5: Cooling model and simulation.** Train a model that predicts land surface temperature from greenery %, building volume, traffic and similar features. Use it to simulate the temperature change from added greenery. Check results against the 0.9–2.6°C cooling range from published Singapore studies. Also estimate air temperature (mean daily maximum) per square, so temperature flags can be switched back on (`TEMPERATURE_FLAG_ENABLED`; flagging is greenery-only until then).

**Automatic satellite refresh (alongside Phases 3–6):** a scheduled job (e.g. a monthly GitHub Actions run) reruns the Sentinel-2 and Landsat sources so new cloud-free images are added as they're published, then rebuilds the per-square data. The app shows the date of the newest satellite image used, e.g. "Satellite data as of 3 Dec 2026".

## App

- [ ] **Phase 6: Heatmap.** Island-wide map of the grid, coloured by how far each square is from the targets. Flag squares that miss either target. Squares with `priority_excluded = true` are flagged but left out of the priority list. Hovering over a square shows a tooltip preview: planning area, greenery %, max temperature, and whether it's flagged. A toggle switches the background to the newest cloud-free satellite photo (with its date), so users can see what's on the ground under each square. The photo is for viewing only; flags and numbers come from the combined satellite data.
- [ ] **Phase 7: Details panel.** Clicking a square shows its temperature, humidity, greenery %, building volume, foot traffic and vehicle traffic. Alongside the baseline values, show live readings fetched by the backend when the panel opens: current air temperature and humidity (NEA, every minute), heat stress index (WBGT, every 15 minutes) and road congestion (LTA traffic speed bands). Flags stay based on the baseline, not live readings.
- [ ] **Phase 8: Recommendations.** For each flagged square, rank interventions (street trees, rooftop gardens, green walls) by predicted cooling from the Phase 5 model. Show a plain-English summary built from templates.

## Finish

- [ ] **Phase 9: Deep dives.** Pick 3–4 flagged areas and run full simulations for each.
- [ ] **Phase 10: Demo and pitch.** Polish the demo, record impact numbers, and prepare the pitch.
