import { useEffect, useMemo, useState } from "react";
import type { DeepDive, Meta, Square } from "./types";
import { STATUS_COLOURS } from "./colours";
import { degC, pct, statusText } from "./format";
import { liveReadings, timeAgo, type LiveReadings } from "./live";
import { Recommendations } from "./Recommendations";
import { InfoTip } from "./InfoTip";
import { CAR_SOURCE, CO2_SOURCE, blueprint, carsText, co2PerYear, combine, type Combined, type Footfall, type Option } from "./impact";

interface Props {
  square: Square;
  centre: [number, number];
  meta: Meta;
  deepDive?: DeepDive;
  footfall: Footfall;
  onClose: () => void;
}

const SPEED_BANDS = ["", "under 10 km/h", "10–20 km/h", "20–30 km/h", "30–40 km/h", "40–50 km/h", "50–60 km/h", "60–70 km/h", "70 km/h or more"];
const num = (v: number) => Math.round(v).toLocaleString("en-SG");

export function DetailsPanel({ square: s, centre, meta, deepDive, footfall, onClose }: Props) {
  // Ticked recommendations; all on by default, reset when another square is opened.
  const [on, setOn] = useState<Set<Option>>(() => new Set(s.recs.map((r) => r.option)));
  useEffect(() => setOn(new Set(s.recs.map((r) => r.option))), [s]);
  const combined = useMemo(() => combine(s, on), [s, on]);
  const toggle = (o: Option) =>
    setOn((cur) => {
      const next = new Set(cur);
      if (next.has(o)) next.delete(o);
      else next.add(o);
      return next;
    });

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
          <div className="small">
            <b>Deep dive:</b> {deepDive.verdict}
            <InfoTip label="About this deep dive">
              {deepDive.why} In the 3 × 3 km block, {deepDive.block.flagged} of {deepDive.block.squares} squares are
              flagged, with ~{deepDive.block.foot_traffic_weekday.toLocaleString("en-SG")} bus and MRT taps per weekday.
            </InfoTip>
          </div>
        </div>
      )}
      <Targets s={s} />
      <ExposureCarbon s={s} footfall={footfall} combined={combined} />
      <Recommendations s={s} on={on} onToggle={toggle} combined={combined} />
      <Blueprint s={s} footfall={footfall} />
      <Simulation s={s} meta={meta} />
      <Live centre={centre} />
      <Facts s={s} meta={meta} />
    </aside>
  );
}

function ExposureCarbon({ s, footfall, combined }: { s: Square; footfall: Footfall; combined: Combined }) {
  const now = co2PerYear(s, s.canopy);
  const added = co2PerYear(s, combined.canopyAdded);
  return (
    <section className="details-section">
      <h3>Carbon &amp; crowds</h3>
      <div className="impact-grid">
        <div className="impact-tile">
          <div className="impact-label">
            Carbon absorbed
            <InfoTip label="How carbon absorbed is estimated">
              {CO2_SOURCE} {CAR_SOURCE}
            </InfoTip>
          </div>
          <div className="impact-value">{(now + added).toFixed(0)} t CO₂/yr</div>
          <div className="impact-compare">{carsText(now + added)}</div>
          <div className="muted tiny">
            {added > 0.5 ? `${now.toFixed(0)} now, +${added.toFixed(0)} with your plan` : "from existing trees"}
          </div>
        </div>
        <div className="impact-tile">
          <div className="impact-label">
            Crowd exposure
            <InfoTip label="How crowd exposure is measured">
              How many people pass through, from bus and MRT taps per weekday (LTA). No public pedestrian counts exist,
              so this stands in for people on foot. Zones with a stop or station are split into thirds: Low, Medium,
              High. Zones with none count as Low.
            </InfoTip>
          </div>
          <div className={`impact-value level-${footfall.level === "None" ? "low" : footfall.level.toLowerCase()}`}>
            {footfall.level === "None" ? "Low" : footfall.level}
            <span className="impact-sub">
              {" "}
              ·{" "}
              {footfall.level === "None"
                ? "no MRT/bus nearby"
                : `busier than ${Math.round(footfall.busierThan * 100)}% of zones`}
            </span>
          </div>
          <div className="muted tiny">
            {s.foot_traffic > 0 ? `${Math.round(s.foot_traffic).toLocaleString("en-SG")} bus/MRT taps per weekday` : "no bus/MRT taps"}
          </div>
        </div>
      </div>
    </section>
  );
}

function Blueprint({ s, footfall }: { s: Square; footfall: Footfall }) {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [s.id]);
  const plan = useMemo(() => blueprint(s, footfall), [s, footfall]);
  return (
    <section className="details-section">
      <h3>
        Cooling blueprint
        <InfoTip>
          Built from this square's roads, roof area, building heights and footfall, ranked with the Phase 5 cooling
          model's estimates. Fixed rules; no chatbot or language model.
        </InfoTip>
      </h3>
      {shown ? (
        <ol className="blueprint">
          {plan.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      ) : (
        <button className="blueprint-btn" onClick={() => setShown(true)}>
          Generate AI cooling blueprint
        </button>
      )}
    </section>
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
          {s.green_gap > 0 ? `${s.green_gap.toFixed(1)} pts short` : "Meets the target"} · canopy {pct(s.canopy)}
          {Math.abs(s.canopy_change) >= 2 && ` (${s.canopy_change > 0 ? "+" : ""}${s.canopy_change.toFixed(1)} since 2018–19)`}
          {s.water >= 10 && (
            <InfoTip label="About water">Water covers {pct(s.water)}, which lowers greenery %.</InfoTip>
          )}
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
          {s.temp_gap > 0 ? `${s.temp_gap.toFixed(1)}°C over` : "At or under the target"}
          <InfoTip label="How the daily high is estimated">
            Estimated from NEA stations and satellite surface temperature; not measured here.
          </InfoTip>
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
      <h3>
        What if we add greenery?
        <InfoTip>
          Phase 5 cooling model: trees shade roads and roofs, so they cool far more than low greenery seen from above.
          Rooftop gardens also cool the building below, which this doesn't capture. Averaged over the whole 1 km².
        </InfoTip>
      </h3>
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
        <InfoTip>From the nearest NEA station, via data.gov.sg. Flags use the baseline, not these.</InfoTip>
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
