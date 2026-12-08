import { useMemo, useState } from "react";
import type { DeepDive, Meta, Mode, Square } from "./types";
import { SCALES, STATUS_COLOURS, STATUS_LABELS, gradientCss } from "./colours";

const DOC_URL = "https://github.com/Rayyy-figgdyy/the4rifts/blob/main/docs/DEEP_DIVES.md";
import { degC, pct } from "./format";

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
}

const MODES: { id: Mode; label: string }[] = [
  { id: "status", label: "Flags" },
  { id: "greenery", label: "Greenery" },
  { id: "temperature", label: "Temperature" },
  { id: "canopy", label: "Tree canopy" },
];

type SortKey = "hottest" | "least_green" | "most_cooling";
const SORTS: Record<SortKey, { label: string; value: (s: Square) => number; show: (s: Square) => string }> = {
  hottest: { label: "Hottest", value: (s) => -s.tmax, show: (s) => degC(s.tmax) },
  least_green: { label: "Least green", value: (s) => s.green, show: (s) => pct(s.green) },
  most_cooling: {
    label: "Most cooling from trees",
    value: (s) => s.cool_to_target,
    show: (s) => `${s.cool_to_target.toFixed(2)}°C`,
  },
};
const LIST_LENGTH = 10;
// Priority list: flagged mainland squares that are mostly land.
const MIN_LAND = 0.5;
const MAX_WATER = 50;

export function Sidebar({ squares, meta, deepDives, mode, onMode, showSatellite, onSatellite, selectedId, onSelect }: Props) {
  const [sort, setSort] = useState<SortKey>("hottest");
  const priority = useMemo(() => {
    const eligible = squares.filter((s) => s.flagged && !s.offshore && s.land >= MIN_LAND && s.water < MAX_WATER);
    return [...eligible].sort((a, b) => SORTS[sort].value(a) - SORTS[sort].value(b)).slice(0, LIST_LENGTH);
  }, [squares, sort]);
  const m = meta.mainland;

  return (
    <aside className="sidebar">
      <header>
        <h1>Singapore greenery &amp; heat</h1>
        <p className="muted">
          1 km squares that miss either target: at least <b>50% greenery</b>, and an estimated daily high of at most{" "}
          <b>32°C</b>.
        </p>
      </header>

      <section className="stats">
        <div>
          <div className="stat">{m.flagged_squares}</div>
          <div className="muted small">of {m.squares} mainland squares flagged</div>
        </div>
        <div>
          <div className="stat">{meta.island.greenery_pct}%</div>
          <div className="muted small">island greenery</div>
        </div>
      </section>

      {deepDives.length > 0 && (
        <section>
          <h2>Deep dives</h2>
          <ul className="deep-dives">
            {deepDives.map((d) => (
              <li key={d.slug} className={d.focus === selectedId ? "selected" : ""}>
                <button onClick={() => onSelect(d.focus)}>
                  <span className="name">{d.name}</span>
                  <span className="muted small">
                    Now {d.square.greenery_pct.toFixed(0)}% green, {degC(d.square.tmax_est_c)}. With all options:{" "}
                    {d.all_options.greenery_after_pct.toFixed(0)}%, {degC(d.all_options.tmax_after_c)}
                  </span>
                  <span className="small">{d.verdict}</span>
                </button>
              </li>
            ))}
          </ul>
          <a className="small" href={DOC_URL} target="_blank" rel="noopener">
            Full write-up
          </a>
        </section>
      )}

      <section>
        <h2>Colour squares by</h2>
        <div className="segmented" role="radiogroup">
          {MODES.map((x) => (
            <button key={x.id} role="radio" aria-checked={mode === x.id} className={mode === x.id ? "active" : ""} onClick={() => onMode(x.id)}>
              {x.label}
            </button>
          ))}
        </div>
        <Legend mode={mode} meta={meta} />
      </section>

      <section>
        <label className="toggle">
          <input type="checkbox" checked={showSatellite} onChange={(e) => onSatellite(e.target.checked)} />
          <span>Show satellite photo</span>
        </label>
        <p className="muted small">
          Cloud-free Sentinel-2 image, {meta.satellite.period} (newest scene {meta.satellite.latest_scene}). For viewing
          only; flags come from the combined satellite data.
        </p>
      </section>

      <section>
        <h2>Priority squares</h2>
        <div className="segmented small-buttons">
          {(Object.keys(SORTS) as SortKey[]).map((k) => (
            <button key={k} className={sort === k ? "active" : ""} onClick={() => setSort(k)}>
              {SORTS[k].label}
            </button>
          ))}
        </div>
        <ol className="priority">
          {priority.map((s) => (
            <li key={s.id} className={s.id === selectedId ? "selected" : ""}>
              <button onClick={() => onSelect(s.id)}>
                <span className="dot" style={{ background: STATUS_COLOURS[s.reason] }} />
                <span className="name">
                  {s.area} <span className="muted">{s.id}</span>
                </span>
                <span className="value">{SORTS[sort].show(s)}</span>
              </button>
            </li>
          ))}
        </ol>
        <p className="muted small">
          Flagged mainland squares that are mostly land. Offshore islands (dashed outline) are flagged but not listed.
          {sort === "most_cooling" && " Cooling: estimated change in daily high if the square reached 50% greenery with trees."}
        </p>
      </section>

      <footer className="muted small">
        Greenery: {meta.sources.greenery}. Temperature: {meta.sources.temperature}; an estimate, not a measurement. Tree
        canopy: {meta.sources.tree_canopy}.
      </footer>
    </aside>
  );
}

function Legend({ mode, meta }: { mode: Mode; meta: Meta }) {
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
      <div className="small">{scale.title}</div>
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
