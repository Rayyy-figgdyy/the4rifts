import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // GitHub Pages serves the site from /the4rifts/; local dev uses /.
  base: process.env.BASE_PATH || "/",
  server: {
    // The app reads ../backend/data/processed/grid.geojson directly.
    fs: { allow: [".."] },
  },
});
