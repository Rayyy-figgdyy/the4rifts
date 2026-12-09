import { useEffect, useMemo, useState } from "react";
import type { FeatureCollection, Polygon } from "geojson";
import type { DeepDive, Meta, Mode, Square } from "./types";
import { MapView } from "./MapView";
import { Sidebar } from "./Sidebar";
import { Tooltip } from "./Tooltip";
import { DetailsPanel } from "./DetailsPanel";
import { footfallScale } from "./impact";
import { Ranger } from "./Ranger";
import { ErrorBoundary } from "./ErrorBoundary";

/** Width the open details drawer covers on the right of the map (drawer + gap for the zoom buttons). */
const DRAWER_INSET = 456;

function centreOf(ring: number[][]): [number, number] {
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  return [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2];
}

type Data = { squares: FeatureCollection<Polygon, Square>; meta: Meta; deepDives: DeepDive[] };

export function App() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("status");
  const [showSatellite, setShowSatellite] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [resetViewToken, setResetViewToken] = useState(0);
  const [hover, setHover] = useState<{ square: Square; x: number; y: number } | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("data/squares.geojson").then((r) => r.json()),
      fetch("data/meta.json").then((r) => r.json()),
      fetch("data/deep_dives.json").then((r) => (r.ok ? r.json() : [])).catch(() => []),
    ])
      .then(([squares, meta, deepDives]) => setData({ squares, meta, deepDives }))
      .catch((e) => setError(String(e)));
  }, []);

  const squareList = useMemo(() => data?.squares.features.map((f) => f.properties) ?? [], [data]);
  const footfallOf = useMemo(() => footfallScale(squareList), [squareList]);

  const selected = useMemo(() => {
    const f = data?.squares.features.find((x) => x.properties.id === selectedId);
    return f ? { square: f.properties, centre: centreOf(f.geometry.coordinates[0]) } : null;
  }, [data, selectedId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelectedId(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (error) return <div className="loading">Couldn't load the map data: {error}</div>;
  if (!data) return <div className="loading">Loading map data…</div>;

  return (
    <div className="app">
      <Sidebar
        squares={data.squares.features.map((f) => f.properties)}
        meta={data.meta}
        deepDives={data.deepDives}
        mode={mode}
        onMode={setMode}
        showSatellite={showSatellite}
        onSatellite={setShowSatellite}
        selectedId={selectedId}
        onSelect={setSelectedId}
      />
      <main className="map-wrap">
        <MapView
          squares={data.squares}
          meta={data.meta}
          mode={mode}
          showSatellite={showSatellite}
          selectedId={selectedId}
          resetViewToken={resetViewToken}
          onHover={(square, x, y) => setHover(square ? { square, x, y } : null)}
          onSelect={setSelectedId}
        />
        {hover && hover.square.id !== selectedId && (
          <Tooltip square={hover.square} x={hover.x} y={hover.y} rightInset={selected ? DRAWER_INSET : 0} />
        )}
        {selected && (
          // Keyed by zone, so a drawer error only affects that zone and opening another zone starts fresh.
          <ErrorBoundary
            key={selected.square.id}
            name="the zone drawer"
            fallback={() => (
              <aside className="details details-error" role="alert">
                <p>Sorry, something went wrong showing this zone.</p>
                <button className="blueprint-btn" onClick={() => setSelectedId(null)}>
                  Close
                </button>
              </aside>
            )}
          >
            <DetailsPanel
              square={selected.square}
              centre={selected.centre}
              meta={data.meta}
              deepDive={data.deepDives.find((d) => d.focus === selected.square.id)}
              footfall={footfallOf(selected.square)}
              onClose={() => setSelectedId(null)}
            />
          </ErrorBoundary>
        )}
      </main>
      <ErrorBoundary name="Ranger Ah Boy" fallback={() => null}>
        <Ranger
          meta={data.meta}
          squares={squareList}
          deepDives={data.deepDives}
          drawerOpen={Boolean(selected)}
          selected={selected?.square ?? null}
          onSelect={setSelectedId}
          onResetView={() => setResetViewToken((n) => n + 1)}
        />
      </ErrorBoundary>
    </div>
  );
}
