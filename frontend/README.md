# Frontend

React + MapLibre GL web app, built with Vite. It reads `../backend/data/processed/grid.geojson` directly.

```bash
cd frontend
npm install
npm run dev
```

## Live site

`.github/workflows/deploy-frontend.yml` builds the app on every pull request that touches `frontend/`, and publishes it to GitHub Pages when changes reach `main`: https://rayyy-figgdyy.github.io/the4rifts/

One-time setup by the repo owner: **Settings → Pages → Source: GitHub Actions**.

Greenery and temperature colouring are disabled until the Phase 2 and 3 data is merged.
