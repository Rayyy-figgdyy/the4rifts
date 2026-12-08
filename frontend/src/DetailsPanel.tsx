import { useEffect, useState } from "react";
import type { DeepDive, Meta, Square } from "./types";
import { STATUS_COLOURS } from "./colours";
import { degC, pct, statusText } from "./format";
import { liveReadings, timeAgo, type LiveReadings } from "./live";
import { Recommendations } from "./Recommendations";

interface Props {
  square: Square;
  centre: [number, number];
  meta: Meta;
  deepDive?: DeepDive;
  onClose: () => void;
}

const SPEED_BANDS = ["", "under 10 km/h", "10–20 km/h", "20–30 km/h", "30–40 km/h", "40–50 km/h", "50–60 km/h", "60–70 km/h", "70 km/h or more"];
const num = (v: number) => Math.round(v).toLocaleString("en-SG");

export function DetailsPanel({ square: s, centre, meta, deepDive, onClose }: Props) {
  return (
    <aside className="details" aria-label={`Details for ${s.area} ${s.id}`}>
      <header className="details-head">
        <div>
          <h2 className="details-title">{s.area}</h2>
          <div className="muted small">
            Square {s.id} · {s.region}
            {s.land < 0.99 && ` · ${Math.round(s.land * 100)}% land`}
          </div>
        </div>
        <button className="close" onClick={onClose} aria-label="Close details">×</button>
      </header>

      <div className="details-status" style={{ borderColor: STATUS_COLOURS[s.reason] }}>
        {statusText(s)}
        {s.offshore && <div className="muted small">Offshore island: shown on the map, not in the priority list.</div>}
      </div>

      {deepDive && (
        <div className="deep-dive-note">
          <div className="small"><b>Deep dive: {deepDive.name}</b></div>
          <div className="small">{deepDive.why}</div>
          <div className="small">
            <b>{deepDive.verdict}</b> In the 3 × 3 km block, {deepDive.block.flagged} of {deepDive.block.squares} squares are flagged,
            with ~{deepDive.block.foot_traffic_weekday.toLocaleString("en-SG")} bus and MRT taps per weekday.
          </div>
        </div>
      )}
      <Targets s={s} />
      <Recommendations s={s} />
      <Simulation s={s} meta={meta} />
      <Live centre={centre} />
      <Facts s={s} meta={meta} />
    </aside>
  );
}

function Bar({ value, target, max, goodBelow }: { value: number; target: number; max: number; goodBelow?: boolean }) {
  const ok = goodBelow ? value <= target : value >= target;
  return (
    <div className="gauge">
      <div className="gauge-fill" style={{ width: `${Math.min(100, (value / max) * 100)}%`, background: ok ? "#4dac26" : "#d7191c" }} />
      <div className="gauge-target" style={{ left: `${(target / max) * 100}%` }} />
    </div>
  );
}

function Targets({ s }: { s: Square }) {
  return (
    <section className="details-section">
      <h3>Against the targets</h3>
      <div className="target-row">
        <div className="target-label">
          Greenery <b>{pct(s.green)}</b>
          <span className="muted small"> target 50%</span>
        </div>
        <Bar value={s.green} target={50} max={100} />
        <div className="muted small">
          {s.green_gap > 0 ? `${s.green_gap.toFixed(1)} points short. ` : "Meets the target. "}
          Tree canopy {pct(s.canopy)}
          {Math.abs(s.canopy_change) >= 2 && ` (${s.canopy_change > 0 ? "+" : ""}${s.canopy_change.toFixed(1)} since 2018–19)`}.
          {s.water >= 10 && ` Water covers ${pct(s.water)}, which lowers greenery %.`}
        </div>
      </div>
      <div className="target-row">
        <div className="target-label">
          Est. daily high <b>{degC(s.tmax)}</b>
          <span className="muted small"> target 32°C</span>
        </div>
        {/* Gauge from 28 to 36 °C. */}
        <Bar value={s.tmax - 28} target={4} max={8} goodBelow />
        <div className="muted small">
          {s.temp_gap > 0 ? `${s.temp_gap.toFixed(1)}°C over. ` : "At or under the target. "}
          Estimated from NEA stations and satellite surface temperature; not measured here.
        </div>
      </div>
    </section>
  );
}

function Simulation({ s, meta }: { s: Square; meta: Meta }) {
  const steps = meta.simulation.steps;
  const maxStep = steps.filter((x) => x <= Math.max(s.sim_room, 0)).length - 1;
  const defaultStep = Math.max(0, Math.min(maxStep, steps.findIndex((x) => x >= s.green_gap)));
  const [i, setI] = useState(defaultStep);
  useEffect(() => setI(defaultStep), [s.id, defaultStep]);
  if (maxStep < 1) {
    return (
      <section className="details-section">
        <h3>What if we add greenery?</h3>
        <p className="muted small">No room left for new greenery in this square (it's already green or water).</p>
      </section>
    );
  }
  const add = steps[i];
  const trees = s.sim_trees[i];
  const other = s.sim_other[i];
  const upper = (trees * meta.simulation.air_per_surface_upper) / meta.simulation.air_per_surface;
  const after = s.tmax + trees;
  return (
    <section className="details-section">
      <h3>What if we add greenery?</h3>
      <label className="slider">
        <span>
          Add <b>{add} points</b> of greenery (to {pct(Math.min(100, s.green + add))})
        </span>
        <input type="range" min={0} max={maxStep} value={i} onChange={(e) => setI(Number(e.target.value))} />
      </label>
      <table className="sim">
        <thead>
          <tr>
            <th />
            <th>Daily high change</th>
            <th>New daily high</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>As trees</th>
            <td>
              <b>{trees.toFixed(2)}°C</b>
              <div className="muted small">up to {upper.toFixed(2)}°C</div>
            </td>
            <td className={after <= 32 ? "ok" : ""}>{degC(after)}</td>
          </tr>
          <tr>
            <th>As grass, shrubs or rooftop gardens</th>
            <td>{other.toFixed(2)}°C</td>
            <td>{degC(s.tmax + other)}</td>
          </tr>
        </tbody>
      </table>
      <p className="muted small">
        Phase 5 cooling model: trees shade roads and roofs, so they cool far more than low greenery seen from above.
        Rooftop gardens also cool the building below, which this doesn't capture. Averaged over the whole 1 km².
      </p>
    </section>
  );
}

function Live({ centre }: { centre: [number, number] }) {
  const [data, setData] = useState<LiveReadings | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setData(null);
    setFailed(false);
    liveReadings(centre[1], centre[0])
      .then((d) => active && setData(d))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [centre]);

  return (
    <section className="details-section">
      <h3>
        Right now <span className="live-dot" aria-hidden />
      </h3>
      {failed && <p className="muted small">Couldn't reach NEA's live data. Try again later.</p>}
      {!data && !failed && <p className="muted small">Loading live readings…</p>}
      {data && (
        <>
          <div className="live-grid">
            <LiveTile label="Air temperature" value={data.temperature && `${data.temperature.value.toFixed(1)}°C`} reading={data.temperature} />
            <LiveTile label="Humidity" value={data.humidity && `${Math.round(data.humidity.value)}%`} reading={data.humidity} />
            <LiveTile
              label="Heat stress (WBGT)"
              value={data.heatStress && `${data.heatStress.value.toFixed(1)}°C · ${data.heatStress.level}`}
              reading={data.heatStress}
            />
          </div>
          {data.errors.length > 0 && <p className="muted small">Some readings unavailable.</p>}
          <p className="muted small">From the nearest NEA station, via data.gov.sg. Flags use the baseline, not these.</p>
        </>
      )}
    </section>
  );
}

function LiveTile({ label, value, reading }: { label: string; value?: string; reading?: { stationName: string; distanceKm: number; timestamp: string } }) {
  return (
    <div className="live-tile">
      <div className="muted small">{label}</div>
      <div className="live-value">{value ?? "–"}</div>
      {reading && (
        <div className="muted tiny">
          {reading.stationName}, {reading.distanceKm.toFixed(1)} km · {timeAgo(reading.timestamp)}
        </div>
      )}
    </div>
  );
}

function Facts({ s, meta }: { s: Square; meta: Meta }) {
  const d = meta.data_dates;
  const rows: [string, string, string][] = [
    ["Surface temperature", `${degC(s.surface)} median`, `Landsat, ${d.satellite}, ~10:30 am${s.surface_computed > 0.5 ? "; calculated from radiance (USGS gap)" : ""}`],
    ["Station-only daily high", degC(s.tmax_station), `NEA stations, ${d.air_temperature_year}`],
    ["Humidity", `${pct(s.humidity)} afternoon, ${pct(s.humidity_all_day)} all day`, `NEA stations, ${d.humidity_year}`],
    ["Building cover", pct(s.buildings), "Overture Maps"],
    [
      "Building height",
      s.building_height == null ? "No buildings" : `${s.building_height.toFixed(0)} m average, ${s.building_max_height?.toFixed(0)} m tallest`,
      s.height_measured == null ? "" : `${Math.round(s.height_measured * 100)}% measured, rest assumed 10 m`,
    ],
    ["Built volume", `${s.built_volume.toFixed(1)} m³ per m² of land`, "Overture + HDB"],
    ["Foot traffic", `${num(s.foot_traffic)} per weekday`, `Bus + MRT taps at ${s.bus_stops} stops, ${s.train_stations} stations; LTA, ${d.passenger_month}`],
    ["Busiest hour", `${num(s.foot_peak)} taps`, "Weekday average"],
    ["Roads", `${(s.road_expressway + s.road_major).toFixed(1)} km main, ${s.road_minor.toFixed(1)} km minor`, "Overture Maps"],
    [
      "Traffic",
      s.speed_band == null ? "No monitored main road" : `${Math.round((s.congested ?? 0) * 100)}% of main roads congested`,
      s.speed_band == null ? "" : `Average ${SPEED_BANDS[Math.round(s.speed_band)]}; LTA snapshot ${d.traffic_snapshot.slice(0, 16)}`,
    ],
  ];
  return (
    <section className="details-section">
      <h3>Conditions</h3>
      <table className="facts">
        <tbody>
          {rows.map(([k, v, src]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>
                {v}
                {src && <div className="muted tiny">{src}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
