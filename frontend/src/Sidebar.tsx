import { useMemo, useState } from "react";
import type { DeepDive, Meta, Mode, Square } from "./types";
import { SCALES, STATUS_COLOURS, STATUS_LABELS, gradientCss } from "./colours";

const DOC_URL = "https://github.com/Rayyy-figgdyy/the4rifts/blob/main/docs/DEEP_DIVES.md";
import { commuters, degC, pct } from "./format";
import { heatLabel, type TimeOfDay } from "./timeOfDay";
import { InfoTip } from "./InfoTip";
import { CAR_SOURCE, CO2_SOURCE, carsText, type IslandImpact } from "./impact";

interface Props {
  squares: Square[];
  meta: Meta;
  deepDives: DeepDive[];
  mode: Mode;
  onMode: (m: Mode) => void;
  showSatellite: boolean;
  onSatellite: (v: boolean) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Zone ID → URA subzone name, for plain row labels inside a town or region. */
  subzones: Record<string, string>;
  /** The area filter changed: the map frames that area (or the whole island). */
  onArea: (area: AreaFilter) => void;
  /** Totals for the simulation: every zone whose actions the user has ticked or auto-optimised. */
  impact: IslandImpact;
  /** Simulate every recommended action in all of these zones. */
  onPlanAll: (ids: string[]) => void;
  /** Clear all simulated actions (map colours and totals go back to the real data). */
  onClearPlan: () => void;
  /** Open the Island Plan Summary. */
  onViewPlan: () => void;
  /** Time of day shown on the map; the lists and totals here always use the 2 PM peak. */
  time: TimeOfDay;
}

/** Priority squares filter: the whole island, one URA region, or one town (planning area). */
export type AreaFilter = { kind: "all" } | { kind: "region" | "town"; name: string };
const filterValue = (f: AreaFilter) => (f.kind === "all" ? "all" : `${f.kind}:${f.name}`);
function parseFilter(v: string): AreaFilter {
  const [kind, ...rest] = v.split(":");
  return kind === "region" || kind === "town" ? { kind, name: rest.join(":") } : { kind: "all" };
}

const MODES: { id: Mode; label: string }[] = [
  { id: "status", label: "Needs Action" },
  { id: "greenery", label: "Green Cover" },
  { id: "temperature", label: "Afternoon Heat" },
  { id: "canopy", label: "Tree Shade" },
];

type SortKey = "hottest" | "least_green" | "most_cooling" | "most_commuters";
const SORTS: Record<SortKey, { label: string; value: (s: Square) => number; show: (s: Square) => string }> = {
  hottest: { label: "Hottest", value: (s) => -s.tmax, show: (s) => degC(s.tmax) },
  least_green: { label: "Least Green", value: (s) => s.green, show: (s) => pct(s.green) },
  most_cooling: {
    label: "Most Cooling from Trees",
    value: (s) => s.cool_to_target,
    show: (s) => `${s.cool_to_target.toFixed(1)}°C`,
  },
  // Bus and MRT taps per weekday (LTA): a stand-in for how many people on foot a cooler street would help.
  most_commuters: { label: "Most Commuters", value: (s) => -s.foot_traffic, show: (s) => `${commuters(s.foot_traffic)} a day` },
};
const LIST_LENGTH = 10;
// Priority list: flagged mainland squares that are mostly land.
const MIN_LAND = 0.5;
const MAX_WATER = 50;

export function Sidebar({ squares, meta, deepDives, mode, onMode, showSatellite, onSatellite, selectedId, onSelect, subzones, onArea, impact, onPlanAll, onClearPlan, onViewPlan, time }: Props) {
  const [sort, setSort] = useState<SortKey>("hottest");
  // The logo file (public/urbanlens-logo.jpg); the text title shows if it is missing.
  const [logoOk, setLogoOk] = useState(true);
  const [area, setArea] = useState<AreaFilter>({ kind: "all" });
  const eligible = useMemo(
    () => squares.filter((s) => s.flagged && !s.offshore && s.land >= MIN_LAND && s.water < MAX_WATER),
    [squares],
  );
  // Dropdown options: regions and towns that have zones in the list.
  const regions = useMemo(() => [...new Set(eligible.map((s) => s.region))].sort(), [eligible]);
  const towns = useMemo(() => [...new Set(eligible.map((s) => s.area))].sort(), [eligible]);
  const chooseArea = (f: AreaFilter) => {
    setArea(f);
    onArea(f);
  };
  // Sort by the active tab's measure (ties break on the zone ID, so the order is stable). All Singapore keeps only
  // each town's first (most urgent) zone, so no town repeats; a region or town lists its own top zones.
  const priority = useMemo(() => {
    const pool = area.kind === "all" ? eligible : eligible.filter((s) => (area.kind === "region" ? s.region : s.area) === area.name);
    const sorted = [...pool].sort((a, b) => SORTS[sort].value(a) - SORTS[sort].value(b) || a.id.localeCompare(b.id));
    if (area.kind !== "all") return sorted.slice(0, LIST_LENGTH);
    const seen = new Set<string>();
    const topPerTown: Square[] = [];
    for (const s of sorted) {
      if (seen.has(s.area)) continue;
      seen.add(s.area);
      topPerTown.push(s);
      if (topPerTown.length === LIST_LENGTH) break;
    }
    return topPerTown;
  }, [eligible, sort, area]);
  // Row labels: the town for All Singapore; inside a town or region, the URA subzone, numbered if it repeats.
  const labels = useMemo(() => {
    const base = priority.map((s) => (area.kind === "all" ? s.area : subzones[s.id] ?? s.area));
    const total = new Map<string, number>();
    base.forEach((b) => total.set(b, (total.get(b) ?? 0) + 1));
    const seen = new Map<string, number>();
    return base.map((b) => {
      if ((total.get(b) ?? 0) < 2) return b;
      const n = (seen.get(b) ?? 0) + 1;
      seen.set(b, n);
      return `${b} (${n})`;
    });
  }, [priority, area, subzones]);
  const m = meta.mainland;

  return (
    <aside className="sidebar">
      <header>
        {logoOk ? (
          <h1 className="brand">
            <span className="brand-crop">
              <img src="urbanlens-logo.jpg" alt="UrbanLens" onError={() => setLogoOk(false)} />
            </span>
          </h1>
        ) : (
          <h1>UrbanLens</h1>
        )}
        <p className="muted">
          AI-driven greenery, heat and carbon intelligence for a cooler, greener Singapore.
        </p>
      </header>

      <section className="stats" data-tour="kpis">
        <div>
          <div className="stat">{m.flagged_squares}</div>
          <div className="muted small">of {m.squares} mainland zones need action</div>
        </div>
        <div>
          <div className="stat">{meta.island.greenery_pct}%</div>
          <div className="muted small">island green cover</div>
        </div>
      </section>

      <section className="island-plan" data-tour="island-plan">
        <h2>
          Your Simulated Impact
          <InfoTip label="About Your Simulated Impact">
            Totals for every zone you've edited by ticking actions or using AI Auto-Optimize. Zones "now healthy" meet both
            goals and turn green on the map. Commuters are weekday bus and MRT taps (LTA) in those zones, a stand-in for
            people on foot. Estimates come from our cooling model. {CO2_SOURCE} {CAR_SOURCE}
          </InfoTip>
          {impact.zones > 0 && (
            <button className="link-btn" onClick={onClearPlan}>
              Reset Simulations
            </button>
          )}
        </h2>
        {impact.zones === 0 ? (
          <p className="muted small">Tick actions in a zone, or use AI Auto-Optimize, and the totals appear here.</p>
        ) : (
          <>
            <div className="plan-stats" aria-live="polite">
              <div>
                <b>{impact.zones}</b>
                <span>zones improved</span>
              </div>
              <div>
                <b>{impact.carbonT.toFixed(0)} t</b>
                <span>CO₂ captured a year</span>
              </div>
              <div>
                <b>{commuters(impact.commuters)}</b>
                <span>daily commuters protected</span>
              </div>
            </div>
            <p className="muted small">
              {impact.reachTargets} now healthy (green on the map). {carsText(impact.carbonT)}.
            </p>
          </>
        )}
        <div className="plan-actions">
          <button className="view-plan-btn" onClick={onViewPlan} aria-haspopup="dialog">
            View Island Plan ({impact.zones})
          </button>
        </div>
        <div className="plan-actions">
          <button className="mini-btn" disabled={eligible.length === 0} onClick={() => onPlanAll(eligible.map((s) => s.id))}>
            Simulate All {eligible.length} Flagged Zones
          </button>
        </div>
      </section>

      <section data-tour="modes">
        <h2>Map View</h2>
        <div className="segmented" role="radiogroup">
          {MODES.map((x) => (
            <button key={x.id} role="radio" aria-checked={mode === x.id} className={mode === x.id ? "active" : ""} onClick={() => onMode(x.id)}>
              {x.label}
            </button>
          ))}
        </div>
        <Legend mode={mode} meta={meta} time={time} />
      </section>

      {deepDives.length > 0 && (
        <section data-tour="deep-dives">
          <h2>
            Deep Dives{" "}
            <a className="tiny" href={DOC_URL} target="_blank" rel="noopener">
              Full Write-Up
            </a>
          </h2>
          <ul className="deep-dives">
            {deepDives.map((d) => (
              <li key={d.slug} className={d.focus === selectedId ? "selected" : ""}>
                <button
                  onClick={() => onSelect(d.focus)}
                  title={`${d.verdict} With all options: ${d.all_options.greenery_after_pct.toFixed(0)}%, ${degC(d.all_options.tmax_after_c)}`}
                >
                  <span className="name">{d.name.split(" (")[0]}</span>
                  <span className="muted small">
                    {d.square.greenery_pct.toFixed(0)}% · {degC(d.square.tmax_est_c)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <label className="toggle">
          <input type="checkbox" checked={showSatellite} onChange={(e) => onSatellite(e.target.checked)} />
          <span>Show satellite photo</span>
          <InfoTip label="About the satellite photo">
            Cloud-free satellite image, {meta.satellite.period} (newest scene {meta.satellite.latest_scene}). For
            viewing only; flags come from the combined satellite data.
          </InfoTip>
        </label>
      </section>

      <section data-tour="priority">
        <h2 className="priority-head">
          Priority Squares
          <InfoTip>
            All Singapore: the most urgent zone in each town. A region or town: its own most urgent zones, named by
            neighbourhood. The list covers flagged mainland zones that are mostly land; offshore islands are flagged but not listed.
            {sort === "most_cooling" && " Most Cooling from Trees: estimated drop in afternoon heat if the zone reached 50% green cover with trees."}
            {sort === "most_commuters" && " Most Commuters: weekday bus and MRT taps (LTA), a stand-in for people on foot."}
          </InfoTip>
          <select
            className="area-select"
            aria-label="Show Priority Squares for"
            value={filterValue(area)}
            onChange={(e) => chooseArea(parseFilter(e.target.value))}
          >
            <option value="all">All Singapore</option>
            <optgroup label="Regions">
              {regions.map((r) => (
                <option key={r} value={`region:${r}`}>
                  {r.replace(" Region", "")}
                </option>
              ))}
            </optgroup>
            <optgroup label="Towns">
              {towns.map((t) => (
                <option key={t} value={`town:${t}`}>
                  {t}
                </option>
              ))}
            </optgroup>
          </select>
        </h2>
        <div className="segmented small-buttons">
          {(Object.keys(SORTS) as SortKey[]).map((k) => (
            <button key={k} className={sort === k ? "active" : ""} onClick={() => setSort(k)}>
              {SORTS[k].label}
            </button>
          ))}
        </div>
        <ol className="priority">
          {priority.map((s, i) => (
            <li key={s.id} className={s.id === selectedId ? "selected" : ""}>
              <button onClick={() => onSelect(s.id)}>
                <span className="dot" style={{ background: STATUS_COLOURS[s.reason] }} />
                <span className="name">
                  {labels[i]}
                  {area.kind === "region" && <span className="muted"> · {s.area}</span>}
                </span>
                <span className="value">{SORTS[sort].show(s)}</span>
              </button>
            </li>
          ))}
        </ol>
        {priority.length === 0 && (
          <p className="muted small">No flagged zones here: {area.kind === "all" ? "Singapore" : area.name} meets both goals.</p>
        )}
      </section>

    </aside>
  );
}

function Legend({ mode, meta, time }: { mode: Mode; meta: Meta; time: TimeOfDay }) {
  if (mode === "status") {
    const m = meta.mainland;
    const counts: Record<string, number> = {
      greenery: m.flagged_greenery_only,
      temperature: m.flagged_temperature_only,
      "greenery and temperature": m.flagged_both,
      "": m.squares - m.flagged_squares,
    };
    return (
      <ul className="legend-status">
        {(Object.keys(STATUS_COLOURS) as (keyof typeof STATUS_COLOURS)[]).map((k) => (
          <li key={k}>
            <span className="swatch" style={{ background: STATUS_COLOURS[k] }} />
            {STATUS_LABELS[k]}
            <span className="muted"> · {counts[k]}</span>
          </li>
        ))}
      </ul>
    );
  }
  const scale = SCALES[mode];
  const min = scale.stops[0][0];
  const max = scale.stops[scale.stops.length - 1][0];
  return (
    <div className="legend-scale">
      <div className="small">{mode === "temperature" ? scale.title.replace("Afternoon heat", heatLabel(time)) : scale.title}</div>
      <div className="bar" style={{ background: gradientCss(scale.stops) }}>
        {scale.target !== undefined && <span className="target" style={{ left: `${((scale.target - min) / (max - min)) * 100}%` }} />}
      </div>
      <div className="ticks small muted">
        <span>{min}{scale.unit}</span>
        {scale.target !== undefined && <span>target {scale.target}{scale.unit}</span>}
        <span>{max}{scale.unit}</span>
      </div>
    </div>
  );
}
