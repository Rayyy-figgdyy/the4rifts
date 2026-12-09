# Frontend: heatmap app (Phase 6)

React + TypeScript + MapLibre GL, built with Vite. A static site: no server needed.

**Live site:** https://rayyy-figgdyy.github.io/the4rifts/. It's rebuilt by `.github/workflows/deploy-pages.yml` on every merge to `main` that touches `frontend/`. To publish new data, rerun `pipeline.export_frontend` and merge the updated `public/data/` files.

## Run it

```bash
cd frontend
npm install
npm run dev      # local dev server, prints a URL
npm run build    # static build in dist/, can be hosted anywhere (e.g. GitHub Pages)
```

## What's on screen

- **Map of the 1 km grid** over OpenFreeMap's Positron basemap (OpenStreetMap data; no API key). The sea is recoloured to match the page, road and water labels are hidden, and town names sit above the squares. Singapore is the study area: its land (URA MP2019 coastline) is drawn brighter with a crisp coastline, while Johor, Batam and Bintan show from the basemap in muted grey (#e2e8f0) on the sea (#cbd5e1). The grid squares and the satellite photo are cut to the coastline in the browser (`src/clip.ts`; 15 squares around Changi East that the MP2019 outline doesn't cover keep their full shape), and only place names inside Singapore are kept. Min zoom is exactly the whole-island fit beside the sidebar (recomputed on resize), and panning stops at that frame; the bottom-right button resets the view.
- **Map view** (plain-English labels; the data fields are unchanged):
  - **Needs action** (default; flags): Healthy & cool, Needs more greenery (under 50%), Too hot in afternoons (above 32°C), or Needs urgent action (both).
  - **Green cover** (greenery %), **Afternoon heat** (estimated mean daily max) and **Tree shade** (tree canopy %). Greenery and temperature use colour scales centred on the target, so the colour shows how far a square is from it.
- **Hover tooltip:** planning area, square ID, flag status, greenery % and how far short of 50%, estimated daily max and how far over 32°C, tree canopy %, and water % where it's high.
- **Satellite photo toggle:** the cloud-free Sentinel-2 composite from 2024–25 (from Phase 4), dated. For viewing only, clipped to Singapore's coastline (drawn on a canvas through the outline, so it's transparent outside Singapore and its rectangular edge never shows).
- **Priority squares:** flagged mainland zones that are mostly land, sorted by the active tab (Hottest, Least green, Most cooling from trees). An area filter in the header picks *All Singapore* (default: the most urgent zone in each of up to 10 towns, so no town repeats), a region, or a town (its own top 10 zones, labelled by URA subzone, e.g. "Kian Teck", numbered if a subzone repeats; regions also show the town). Choosing an area frames it on the map; *All Singapore* flies back to the whole island. Rows show a plain name and the value; the zone code is in the hover title. Clicking a row flies to that zone and opens its drawer on the Action Plan tab.
- **Offshore islands** look like any other square (same solid border): they're flagged on the map but left out of the priority list.

**Ranger Ah Boy guide** (bottom right): a cartoon ranger drawn from a 38-pose sprite sheet (`public/ranger-ah-boy-sprites.webp`, 8 × 5 frames of 135 × 134 px with a transparent background, made from the uploaded `public/ranger-ah-boy-sheet.jpg` by keying out its grey background and re-centring each pose on its hat and feet). He stands with a gentle float, points at his map while telling a fact, waves a thumbs-up when reacting to a zone, changes pose for each tour step (map, pointing, binoculars, thumbs-up), facing the section each step highlights, and runs (Row 3 at ~13 fps, flipped to face the drag direction) while you drag him. A click on him (pointer moved 5 px or less; more is a drag) starts the tour, or goes to the next step while it's running. He runs a 4-step plain-English tour (Map legend, Priority squares, the zone Action Plan and the AI action plan button, opening the hottest priority zone for the last two if none is open) on the first visit in a browser session (key `urbanlens.tourDone` in sessionStorage). × or Esc ends it; **Done** also closes the zone the tour opened (a zone you opened yourself stays) and flies the map back to the whole-island view. While idle he shows a small text-only pixel balloon above-left of his head. It starts on "Psst! Click me for a tour!" and, on a timer only (every 13 s), alternates it with one of 6 Singapore eco fun facts (sources in `FACTS` in `src/Ranger.tsx`, shown on hover). The rotation pauses while he's dragged, during the tour and during a zone reaction, and restarts on "Psst!" afterwards. Clicking a zone swaps in a one-sentence reaction to that zone (busy commuter hub, hot spot, too hot only, greenery only, or healthy "Shiok!") until its drawer closes. Clicking the balloon or him starts the tour; the balloon stays attached while he's dragged. The tour's last step offers *Ask me* (Q&A chat); × closes the tour or any panel. The tour and chat use the same pixel balloon (2 px #1e293b outline, notched corners, stepped pixel tail pointing at him from whichever side it's on). While a zone drawer is open he shrinks to a badge, and his balloon stays beside it in the map area. Drag him around the open map area (mouse, trackpad or touch): he's rendered through a portal on `<body>` at `z-index: 9999` with pointer capture; under 5 px of movement counts as a click; he's clamped to the map area between the left sidebar and the open drawer (12 px padding, 36 px above the map credits), re-measured as the drawer opens and on resize, and so is his speech bubble, his position is kept for the session (`urbanlens.rangerPos`), with the bubble flipping below him near the top, to his right near the sidebar, and to his left near the drawer or right edge when there's no room above or below. Behaviour: `src/Ranger.tsx`. Questions are answered by fixed rules in `src/qa.ts` (no language model): square IDs, deep dives, planning areas (with aliases like CBD and AMK), island-wide and per-area rankings (hottest, greenest, most canopy, busiest, where trees would cool most), and how-it-works topics (flags, temperature estimate, model accuracy, CO₂, footfall, data dates). Answers use only the app's data and figures from `docs/`; anything else gets "I don't know" plus suggested questions. Tour numbers come from `meta.json`.

**Clicking a square** (or a priority list entry) opens the zone drawer. Escape or × closes it. The zone name, its status and a two-tab bar stay pinned at the top; the chosen tab is kept while you click between zones.

*Action Plan* (default, for beginners):
- A one-sentence plain-English summary of why the zone matters.
- **1. How this zone is doing:** progress bars for *Green cover* ("25.0% (Target: 50% · Needs +25% more greenery)") and *Afternoon heat* ("33.8°C (Target: ≤32°C · 1.8°C hotter than healthy goal)"), then *Yearly carbon captured* (tonnes of CO₂ taken up by tree canopy, 0.28 kg carbon per m² of canopy, Nowak et al. 2013, with "Like taking ~34 cars off the road" at 4.6 t CO₂ per car per year, US EPA) and *Daily foot traffic* ("Busy (~6,680 commuters)", from LTA bus and MRT taps).
- **2. Action checklist:** street trees, trees on open ground and rooftop gardens as checkboxes, labelled like "Adds +6.4% shade & greenery", each with an effort tag (Quick win / Moderate / High effort) and its cooling.
- Pinned at the bottom: *Your selected plan* (green cover, afternoon heat and carbon captured for the ticked actions; green with a *Target met* badge once it reaches ≤ 32°C or ≥ 50% green cover) and the *Create AI Action Plan* button, which adds **3. AI action plan**: 3 points from fixed rules in `src/impact.ts`, no language model. One option or all options use the model's exact numbers; other combinations are scaled from those runs.

*Zone Data & Simulator* (details):
- **What if we add greenery?** A slider adds up to +50% greenery (capped by the land available) and shows how much cooler the afternoons get if it's planted as trees or as grass / shrubs / rooftop gardens, with an upper estimate. Precomputed per zone from the Phase 5 model, so no server is needed.
- **Right now:** live air temperature, humidity and *Feels-like heat* (NEA's WBGT heat-stress reading) from the nearest NEA station, fetched in the browser from data.gov.sg (no key), cached for 5 minutes. The zone's status doesn't use these.
- **How these numbers are made:** the green cover, afternoon heat and tree shade methods (moved from the bottom of the left sidebar).
- **Conditions:** tree shade, water, building cover, building height, roads, road congestion (Low < 10%, Moderate 10–25%, High ≥ 25% of main-road length under 30 km/h in the LTA snapshot) and the busiest hour, each with its source, plus the remaining dataset citations.

Live LTA traffic isn't shown: it needs an API key, which a static site can't keep secret. Traffic comes from the Phase 2 snapshot instead.

## Data

The app reads three files from `public/data/`, generated by the backend:

```bash
cd backend
../.venv/bin/python -m pipeline.export_frontend
```

| File | Contents |
|---|---|
| `squares.geojson` | One feature per square with the fields in `src/types.ts` (~575 KB) |
| `meta.json` | Targets, summary counts, satellite image date and corner coordinates, source notes |
| `square_subzones.json` | Zone ID → URA subzone name (most of 25 sample points in the zone), for Priority squares rows inside a town or region. From URA Master Plan 2019 Subzone Boundary (No Sea), data.gov.sg, Singapore Open Data Licence v1.0, via joshuaadela/singapore-json-maps v1.0.0. Not generated by the backend. |
| `singapore_outline.geojson` | Singapore's land outline (42 polygons, 6 holes), used to mask out neighbouring countries. Merged from the 5 regions of URA's Master Plan 2019 Region Boundary (No Sea) (data.gov.sg, Singapore Open Data Licence v1.0), via [joshuaadela/singapore-json-maps](https://github.com/joshuaadela/singapore-json-maps) v1.0.0 medres. Not generated by the backend. |
| `satellite_2024_2025.jpg` | True-colour satellite image, warped to Web Mercator (~1.3 MB) |

Rerun the export after any backend step changes the data.

## Files

| File | Purpose |
|---|---|
| `src/App.tsx` | Loads data, holds the shared state (colour mode, satellite toggle, hovered and selected square) |
| `src/MapView.tsx` | MapLibre map, basemap, satellite layer, square layers, hover and click |
| `src/Sidebar.tsx` | Summary, colour mode buttons, legend, satellite toggle, priority list |
| `src/Tooltip.tsx` | Hover preview (hidden when the cursor leaves the map for a panel) |
| `src/DetailsPanel.tsx`, `src/Recommendations.tsx` | Zone drawer: Action Plan tab (progress, checklist, plan total, AI action plan) and Zone Data & Simulator tab |
| `src/impact.ts` | CO₂, footfall level, combined option effects and the cooling blueprint |
| `src/InfoTip.tsx`, `src/StepHeading.tsx` | (i) icon for secondary notes; numbered step headings in the drawer |
| `src/clip.ts` | Cuts the grid squares and the satellite photo to Singapore's coastline |
| `src/Ranger.tsx` | Ranger Ah Boy guide: sprite-sheet poses and running, idle balloon with fun facts, zone reactions, tour, Q&A chat |
| `src/qa.ts` | Ranger Ah Boy's rule-based question answering |
| `src/colours.ts` | Flag colours and colour scales |
| `src/types.ts` | Data types matching the export |
