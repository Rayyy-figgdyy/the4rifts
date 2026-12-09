import { useCallback, useEffect, useMemo, useState } from "react";
import type { FeatureCollection, Polygon } from "geojson";
import type { DeepDive, Meta, Mode, Square } from "./types";
import { MapView } from "./MapView";
import { Sidebar, type AreaFilter } from "./Sidebar";
import { Tooltip } from "./Tooltip";
import { DetailsPanel } from "./DetailsPanel";
import { combine, footfallScale, islandImpact, type IslandPlan, type Option } from "./impact";
import { tidyName, zoneName } from "./format";
import { MapLegend } from "./MapLegend";
import { IslandPlanModal } from "./IslandPlanModal";
import { SimBar } from "./SimBar";
import { TimeControl } from "./TimeControl";
import { airflowByZone } from "./airflow";
import { PEAK_HOUR, heatLabel, singaporeHour, squareAtTime, type TimeOfDay } from "./timeOfDay";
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
  // Island Plan: the actions chosen per zone, summed in Your Simulated Impact (left panel).
  // Time of day for the map and drawer temperatures (the data's own values are the 2 PM peak). Live follows the
  // current hour in Singapore, checked every minute; picking an hour on the slider switches to Simulated Time.
  const [liveHour, setLiveHour] = useState<TimeOfDay>(() => singaporeHour());
  const [customHour, setCustomHour] = useState<TimeOfDay | null>(null);
  useEffect(() => {
    const t = window.setInterval(() => setLiveHour(singaporeHour()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const time = customHour ?? liveHour;
  // Before / After: whether the map shows the simulated plan or the real data.
  const [showAfter, setShowAfter] = useState(true);
  const [islandPlan, setIslandPlan] = useState<IslandPlan>({});
  // Island Plan Summary modal, and the short toast shown after Confirm & Apply Plan.
  const [planOpen, setPlanOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; token: number } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 7000);
    return () => window.clearTimeout(t);
  }, [toast]);
  // Bumped when ticked actions make a zone Shaded & Comfortable, so Ranger Ah Boy can cheer.
  const [cheer, setCheer] = useState<{ token: number } | null>(null);
  const [hover, setHover] = useState<{ square: Square; x: number; y: number } | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("data/squares.geojson").then((r) => r.json()),
      fetch("data/meta.json").then((r) => r.json()),
      fetch("data/deep_dives.json").then((r) => (r.ok ? r.json() : [])).catch(() => []),
      // Optional: without it, rows inside a town show the town name.
      fetch("data/square_subzones.json")
        .then((r) => (r.ok ? r.json() : {}))
        .then((d: { subzones?: Record<string, string> }) =>
          Object.fromEntries(Object.entries(d.subzones ?? {}).map(([id, n]) => [id, tidyName(n)])),
        )
        .catch(() => ({})),
    ])
      .then(([squares, meta, deepDives, subzones]) => setData({ squares, meta, deepDives, subzones }))
      .catch((e) => setError(String(e)));
  }, []);

  const squareList = useMemo(() => data?.squares.features.map((f) => f.properties) ?? [], [data]);
  const footfallOf = useMemo(() => footfallScale(squareList), [squareList]);
  const airflowOf = useMemo(() => airflowByZone(squareList), [squareList]);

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
  // Estimated heat at the chosen time, per square. In the After view, zones in the Island Plan use the faster night cool-down.
  const heatAt = useMemo(() => {
    if (time === PEAK_HOUR) return null;
    const out: Record<string, { t: number; reason: string }> = {};
    for (const s of squareList) {
      const options = showAfter ? islandPlan[s.id] : undefined;
      const inPlan = Boolean(options && options.length > 0);
      const v = squareAtTime(s, time, inPlan, inPlan ? combine(s, new Set(options)).greenAfter : s.green);
      out[s.id] = { t: v.tmax, reason: v.reason };
    }
    return out;
  }, [squareList, time, islandPlan, showAfter]);
  /** The hovered square with its heat at the chosen time (as drawn on the map). */
  const tipSquare = (s: Square): Square => {
    const h = heatAt?.[s.id];
    return h ? { ...s, tmax: h.t, temp_gap: Math.max(0, h.t - 32), reason: h.reason as Square["reason"] } : s;
  };
  const closePlan = useCallback(() => setPlanOpen(false), []);
  const nameOf = useCallback((s: Square) => zoneName(s, data?.subzones), [data]);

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
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelectedId(null);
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
        onViewPlan={() => setPlanOpen(true)}
        time={time}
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
          heatAt={heatAt}
          onHover={(square, x, y) => setHover(square ? { square, x, y } : null)}
          onSelect={setSelectedId}
        />
        <MapLegend mode={mode} time={time} />
        <div className={`map-top${selected ? " with-drawer" : ""}`}>
          <TimeControl hour={time} live={customHour === null} onHour={setCustomHour} onLive={() => setCustomHour(null)} />
          <SimBar impact={impact} after={showAfter} onAfter={setShowAfter} />
          {/* In the top stack, so Ranger Ah Boy (kept below the stack) can never cover it. */}
          {toast && (
            <div className="plan-toast" role="status" key={toast.token}>
              <span>{toast.text}</span>
              <button
                className="toast-link"
                onClick={() => {
                  setToast(null);
                  setPlanOpen(true);
                }}
              >
                View Island Plan
              </button>
              <button className="toast-x" onClick={() => setToast(null)} aria-label="Dismiss">
                ×
              </button>
            </div>
          )}
        </div>
        {hover && hover.square.id !== selectedId && (
          <Tooltip
            square={tipSquare(hover.square)}
            x={hover.x}
            y={hover.y}
            rightInset={selected ? DRAWER_INSET : 0}
            subzone={data.subzones[hover.square.id]}
            heatLabel={heatLabel(time)}
          />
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
              time={time}
              airflow={airflowOf.get(selected.square.id)}
              plan={{ saved: islandPlan[selected.square.id], set: (o) => setZonePlan(selected.square.id, o) }}
              onPlanConfirmed={() =>
                setToast((t) => ({ text: `${nameOf(selected.square)} added to your Island Plan`, token: (t?.token ?? 0) + 1 }))
              }
              onCheer={() => setCheer((c) => ({ token: (c?.token ?? 0) + 1 }))}
              onClose={() => setSelectedId(null)}
            />
          </ErrorBoundary>
        )}
      </main>
      {planOpen && (
        <ErrorBoundary name="the Island Plan Summary" fallback={() => null}>
          <IslandPlanModal
            squares={squareList}
            plan={islandPlan}
            nameOf={nameOf}
            onClose={closePlan}
            onRemove={(id) => setZonePlan(id, null)}
            onLocate={(id) => {
              setPlanOpen(false);
              setSelectedId(id);
            }}
          />
        </ErrorBoundary>
      )}
      <ErrorBoundary name="Ranger Ah Boy" fallback={() => null}>
        <Ranger
          meta={data.meta}
          squares={squareList}
          deepDives={data.deepDives}
          subzones={data.subzones}
          cheer={cheer}
          drawerOpen={Boolean(selected)}
          selected={selected?.square ?? null}
          onSelect={setSelectedId}
          onResetView={() => setResetViewToken((n) => n + 1)}
        />
      </ErrorBoundary>
    </div>
  );
}
