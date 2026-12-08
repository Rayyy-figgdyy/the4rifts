import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // The app reads ../backend/data/processed/grid.geojson directly.
    fs: { allow: [".."] },
  },
});
