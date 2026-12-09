import { useEffect, useMemo, useRef, useState } from "react";
import type { FeatureCollection, Polygon } from "geojson";
import type { DeepDive, Meta, Mode, Square } from "./types";
import { MapView } from "./MapView";
import { Sidebar, type AreaFilter } from "./Sidebar";
import { Tooltip } from "./Tooltip";
import { DetailsPanel } from "./DetailsPanel";
import { footfallScale, islandImpact, type IslandPlan, type Option } from "./impact";
import { zoneName } from "./format";
import { CompareModal } from "./CompareModal";
import { MapLegend } from "./MapLegend";
import { SimBar } from "./SimBar";
import { Ranger } from "./Ranger";
import { ErrorBoundary } from "./ErrorBoundary";

/** Width the open details drawer covers on the right of the map (drawer + gap for the zoom buttons). */
const DRAWER_INSET = 456;

function centreOf(ring: number[][]): [number, number] {
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  return [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2];
}

type Data = { squares: FeatureCollection<Polygon, Square>; meta: Meta; deepDives: DeepDive[]; subzones: Record<string, string> };
const NO_IDS: string[] = [];
type Bounds = [[number, number], [number, number]];

export function App() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("status");
  const [showSatellite, setShowSatellite] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [resetViewToken, setResetViewToken] = useState(0);
  // The area chosen in the Priority squares filter, for the map to frame.
  const [focus, setFocus] = useState<{ bounds: Bounds; token: number } | null>(null);
  // Island plan: the actions chosen per zone, summed in the left panel.
  // Before / After: whether the map shows the simulated plan or the real data.
  const [showAfter, setShowAfter] = useState(true);
  const [islandPlan, setIslandPlan] = useState<IslandPlan>({});
  // Side-by-side comparison: the zone pinned first, and the open pair.
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [comparing, setComparing] = useState<[string, string] | null>(null);
  const comparingRef = useRef(comparing);
  comparingRef.current = comparing;
  const [hover, setHover] = useState<{ square: Square; x: number; y: number } | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("data/squares.geojson").then((r) => r.json()),
      fetch("data/meta.json").then((r) => r.json()),
      fetch("data/deep_dives.json").then((r) => (r.ok ? r.json() : [])).catch(() => []),
      // Optional: without it, rows inside a town show the town name.
      fetch("data/square_subzones.json")
        .then((r) => (r.ok ? r.json() : {}))
        .then((d: { subzones?: Record<string, string> }) => d.subzones ?? {})
        .catch(() => ({})),
    ])
      .then(([squares, meta, deepDives, subzones]) => setData({ squares, meta, deepDives, subzones }))
      .catch((e) => setError(String(e)));
  }, []);

  const squareList = useMemo(() => data?.squares.features.map((f) => f.properties) ?? [], [data]);
  const footfallOf = useMemo(() => footfallScale(squareList), [squareList]);

  const selected = useMemo(() => {
    const f = data?.squares.features.find((x) => x.properties.id === selectedId);
    return f ? { square: f.properties, centre: centreOf(f.geometry.coordinates[0]) } : null;
  }, [data, selectedId]);

  const impact = useMemo(() => islandImpact(squareList, islandPlan), [squareList, islandPlan]);
  const setZonePlan = (id: string, options: Option[] | null) => {
    setShowAfter(true); // a new edit shows its effect
    setIslandPlan((cur) => {
      const next = { ...cur };
      if (options === null) delete next[id];
      else next[id] = options;
      return next;
    });
  };
  /** Add every given zone with all of its recommended actions (zones with none are skipped). */
  const planAll = (ids: string[]) => {
    setShowAfter(true);
    setIslandPlan((cur) => {
      const next = { ...cur };
      const byId = new Map(squareList.map((s) => [s.id, s]));
      for (const id of ids) {
        const s = byId.get(id);
        if (s && s.recs.length) next[id] = s.recs.map((r) => r.option);
      }
      return next;
    });
  };
  const nameOf = (s: Square) => zoneName(s, data?.subzones);

  /** Frame a region or town (its mainland zones' bounding box), or go back to the whole island. */
  const focusArea = (area: AreaFilter) => {
    if (!data || area.kind === "all") {
      setResetViewToken((n) => n + 1);
      return;
    }
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const f of data.squares.features) {
      const p = f.properties;
      if (p.offshore || (area.kind === "region" ? p.region : p.area) !== area.name) continue;
      for (const [x, y] of f.geometry.coordinates[0]) [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
    }
    if (w === Infinity) return;
    setFocus((cur) => ({ bounds: [[w, s], [e, n]], token: (cur?.token ?? 0) + 1 }));
  };

  useEffect(() => {
    // Esc closes the comparison first, then the drawer.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (comparingRef.current) setComparing(null);
      else setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (error) return <div className="loading">Couldn't load the map data: {error}</div>;
  if (!data) return <div className="loading">Loading map data…</div>;

  return (
    <div className={`app${selected ? " drawer-open" : ""}`}>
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
        subzones={data.subzones}
        onArea={focusArea}
        impact={impact}
        onPlanAll={planAll}
        onClearPlan={() => setIslandPlan({})}
      />
      <main className="map-wrap">
        <MapView
          squares={data.squares}
          meta={data.meta}
          mode={mode}
          showSatellite={showSatellite}
          selectedId={selectedId}
          resetViewToken={resetViewToken}
          focus={focus}
          healthyIds={showAfter ? impact.healthyIds : NO_IDS}
          onHover={(square, x, y) => setHover(square ? { square, x, y } : null)}
          onSelect={setSelectedId}
        />
        <MapLegend mode={mode} />
        <SimBar impact={impact} after={showAfter} onAfter={setShowAfter} drawerOpen={Boolean(selected)} />
        {hover && hover.square.id !== selectedId && (
          <Tooltip square={hover.square} x={hover.x} y={hover.y} rightInset={selected ? DRAWER_INSET : 0} subzone={data.subzones[hover.square.id]} />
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
              squares={squareList}
              centre={selected.centre}
              meta={data.meta}
              deepDive={data.deepDives.find((d) => d.focus === selected.square.id)}
              footfall={footfallOf(selected.square)}
              name={nameOf(selected.square)}
              subzone={data.subzones[selected.square.id]}
              plan={{ saved: islandPlan[selected.square.id], set: (o) => setZonePlan(selected.square.id, o) }}
              compare={{
                pinned: squareList.find((s) => s.id === pinnedId) ?? null,
                pinnedName: (() => {
                  const p = squareList.find((s) => s.id === pinnedId);
                  return p ? nameOf(p) : undefined;
                })(),
                pin: () => setPinnedId(selected.square.id),
                unpin: () => setPinnedId(null),
                open: () => pinnedId && setComparing([pinnedId, selected.square.id]),
              }}
              onClose={() => setSelectedId(null)}
            />
          </ErrorBoundary>
        )}
        {comparing && (
          <ErrorBoundary name="the zone comparison" fallback={() => null}>
            <CompareModal
              a={squareList.find((s) => s.id === comparing[0])}
              b={squareList.find((s) => s.id === comparing[1])}
              nameOf={nameOf}
              all={squareList}
              onClose={() => {
                setComparing(null);
                setPinnedId(null);
              }}
            />
          </ErrorBoundary>
        )}
      </main>
      <ErrorBoundary name="Ranger Ah Boy" fallback={() => null}>
        <Ranger
          meta={data.meta}
          squares={squareList}
          deepDives={data.deepDives}
          subzones={data.subzones}
          drawerOpen={Boolean(selected)}
          selected={selected?.square ?? null}
          onSelect={setSelectedId}
          onResetView={() => setResetViewToken((n) => n + 1)}
        />
      </ErrorBoundary>
    </div>
  );
}
