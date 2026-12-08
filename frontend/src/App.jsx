import { useEffect, useMemo, useState } from "react";
import gridUrl from "../../backend/data/processed/grid.geojson?url";
import MapView from "./MapView.jsx";
import Sidebar from "./Sidebar.jsx";
import { REGIONS } from "./regions.js";

export default function App() {
  const [grid, setGrid] = useState(null);
  const [error, setError] = useState(null);
  const [theme, setTheme] = useState("light");
  const [colorBy, setColorBy] = useState("region");
  const [activeRegions, setActiveRegions] = useState(REGIONS.map((r) => r.name));
  const [showExcluded, setShowExcluded] = useState(true);
  const [selected, setSelected] = useState(null);
  const [resetKey, setResetKey] = useState(0);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    fetch(gridUrl)
      .then((r) => r.json())
      .then(setGrid)
      .catch((e) => setError(String(e)));
  }, []);

  const counts = useMemo(() => {
    const byRegion = {};
    let excluded = 0;
    for (const f of grid?.features ?? []) {
      const p = f.properties;
      byRegion[p.region] = (byRegion[p.region] ?? 0) + 1;
      if (p.priority_excluded) excluded += 1;
    }
    return { byRegion, excluded, total: grid?.features.length ?? 0 };
  }, [grid]);

  const toggleRegion = (name) =>
    setActiveRegions((cur) =>
      cur.includes(name) ? cur.filter((n) => n !== name) : [...cur, name]
    );

  const resetView = () => {
    setActiveRegions(REGIONS.map((r) => r.name));
    setShowExcluded(true);
    setSelected(null);
    setResetKey((k) => k + 1);
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden="true">
            <i /><i /><i /><i />
          </span>
          <span className="brand-name">the4rifts</span>
        </div>
        <div className="topbar-actions">
          <button
            className="icon-btn"
            aria-label="Toggle dark mode"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
          >
            {theme === "light" ? "☾" : "☀"}
          </button>
        </div>
      </header>

      <main className="stage">
        <MapView
          grid={grid}
          theme={theme}
          colorBy={colorBy}
          activeRegions={activeRegions}
          showExcluded={showExcluded}
          selectedId={selected?.cell_id ?? null}
          onSelect={setSelected}
          resetKey={resetKey}
        />

        <div className="headline">
          <h1>the4rifts</h1>
          <div className="pills">
            <span className="pill">
              <b>{counts.total.toLocaleString()}</b> squares
            </span>
            <span className="pill pill-dark">1 km × 1 km</span>
          </div>
          {error && <p className="error">Could not load the grid: {error}</p>}
        </div>

        <Sidebar
          counts={counts}
          colorBy={colorBy}
          setColorBy={setColorBy}
          activeRegions={activeRegions}
          toggleRegion={toggleRegion}
          showExcluded={showExcluded}
          setShowExcluded={setShowExcluded}
          selected={selected}
          clearSelected={() => setSelected(null)}
          onReset={resetView}
        />

        <button
          className="fullscreen-btn"
          aria-label="Toggle fullscreen"
          onClick={() =>
            document.fullscreenElement
              ? document.exitFullscreen()
              : document.documentElement.requestFullscreen()
          }
        >
          ⤢
        </button>
      </main>
    </div>
  );
}
