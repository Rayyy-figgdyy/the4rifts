# Build plan

Each phase ends with a pull request into `main`. Tick the box when the PR is merged.

## Data foundation

- [ ] **Phase 1: Build the 1 km grid.** Cover Singapore's land area with 1 km × 1 km squares. Give each square an ID and tag it with its URA planning area (e.g. Tampines, Downtown Core).
- [ ] **Phase 2: Load the data.** Pull each data source (see `.kiro/steering/project.md`) and attach its values to the grid squares. Done: land cover, NDVI, surface temperature, air temperature, humidity, buildings, roads, LTA passenger volumes by bus stop and train station (foot traffic stand-in) and LTA traffic speed bands (congestion).
- [ ] **Phase 3: Calculate baseline numbers.** Greenery % per square from ESA WorldCover / Sentinel-2 NDVI as a first pass. Report the island-wide average, the lowest square, and averages per planning area. Also compute water % per square for display. Phase 4 replaces the greenery figures with the model's output.

## AI models

- [ ] **Phase 4: Greenery detection model.** Classify each 10 m pixel of Sentinel-2 imagery as greenery or not, then compute greenery % per square.
- [ ] **Phase 5: Cooling model and simulation.** Train a model that predicts land surface temperature from greenery %, building volume, traffic and similar features. Use it to simulate the temperature change from added greenery. Check results against the 0.9–2.6°C cooling range from published Singapore studies.

## App

- [ ] **Phase 6: Heatmap.** Island-wide map of the grid, coloured by how far each square is from the targets. Flag squares that miss either target. Squares with `priority_excluded = true` are flagged but left out of the priority list. Hovering over a square shows a tooltip preview: planning area, greenery %, max temperature, and whether it's flagged.
- [ ] **Phase 7: Details panel.** Clicking a square shows its temperature, humidity, greenery %, building volume, foot traffic and vehicle traffic.
- [ ] **Phase 8: Recommendations.** For each flagged square, rank interventions (street trees, rooftop gardens, green walls) by predicted cooling from the Phase 5 model. Show a plain-English summary built from templates.

## Finish

- [ ] **Phase 9: Deep dives.** Pick 3–4 flagged areas and run full simulations for each.
- [ ] **Phase 10: Demo and pitch.** Polish the demo, record impact numbers, and prepare the pitch.
