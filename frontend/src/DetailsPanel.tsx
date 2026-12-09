import { useEffect, useMemo, useState } from "react";
import type { DeepDive, Meta, Square } from "./types";
import { STATUS_COLOURS } from "./colours";
import { degC, pct, statusText } from "./format";
import { liveReadings, timeAgo, type LiveReadings } from "./live";
import { Recommendations } from "./Recommendations";
import { InfoTip } from "./InfoTip";
import { StepHeading } from "./StepHeading";
import { CAR_SOURCE, CO2_SOURCE, blueprint, carsText, co2PerYear, combine, type Footfall, type Option } from "./impact";

interface Props {
  square: Square;
  centre: [number, number];
  meta: Meta;
  deepDive?: DeepDive;
  footfall: Footfall;
  onClose: () => void;
}

/**
 * Zone drawer for planners, in three steps: 1. zone health against the targets, 2. a checklist of greening
 * actions with a live plan summary, 3. the cooling blueprint. Methods and data sources sit behind (i) tips.
 */
export function DetailsPanel({ square: s, centre, meta, deepDive, footfall, onClose }: Props) {
  // Ticked actions; all on by default, reset when another zone is opened.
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
            Zone {s.id} · {s.region}
            {s.land < 0.99 && ` · ${Math.round(s.land * 100)}% land`}
          </div>
        </div>
        <button className="close" onClick={onClose} aria-label="Close details">×</button>
      </header>

      <div className="details-status" style={{ borderColor: STATUS_COLOURS[s.reason] }}>
        {statusText(s)}
        {s.offshore && <div className="muted small">Offshore island: shown on the map, not in the priority list.</div>}
      </div>
      <NowLine centre={centre} />

      {deepDive && (
        <div className="deep-dive-note">
          <div className="small">
            <b>Deep dive:</b> {deepDive.verdict}
            <InfoTip label="About this deep dive">
              {deepDive.why} In the 3 × 3 km block, {deepDive.block.flagged} of {deepDive.block.squares} zones are
              flagged, with ~{deepDive.block.foot_traffic_weekday.toLocaleString("en-SG")} bus and MRT taps per weekday.
            </InfoTip>
          </div>
        </div>
      )}

      <ZoneHealth s={s} footfall={footfall} />
      <Recommendations s={s} on={on} onToggle={toggle} combined={combined} />
      <Blueprint s={s} footfall={footfall} />
      <Sources s={s} meta={meta} />
    </aside>
  );
}

/** Share of main-road length moving under 30 km/h in LTA's snapshot, as a plain level. */
function congestionLevel(s: Square): { level: string; detail: string } {
  if (s.speed_band == null || s.congested == null) return { level: "None", detail: "no monitored main road" };
  const share = s.congested;
  const level = share < 0.1 ? "Low" : share < 0.25 ? "Moderate" : "High";
  return { level, detail: `${Math.round(share * 100)}% of main roads slow` };
}

function Gauge({ value, target, max, goodBelow }: { value: number; target: number; max: number; goodBelow?: boolean }) {
  const ok = goodBelow ? value <= target : value >= target;
  return (
    <div className="gauge">
      <div className="gauge-fill" style={{ width: `${Math.min(100, Math.max(0, (value / max) * 100))}%`, background: ok ? "#4dac26" : "#d7191c" }} />
      <div className="gauge-target" style={{ left: `${(target / max) * 100}%` }} />
    </div>
  );
}

function ZoneHealth({ s, footfall }: { s: Square; footfall: Footfall }) {
  const carbon = co2PerYear(s, s.canopy);
  const roads = congestionLevel(s);
  const crowd = footfall.level === "None" ? "Low" : footfall.level;
  return (
    <section className="details-section">
      <StepHeading n={1}>Zone health</StepHeading>
      <div className="health-grid">
        <div className="health-tile">
          <div className="impact-label">
            Afternoon peak
            <InfoTip label="How the afternoon peak is estimated">
              Estimated average daily high, from NEA stations and satellite surface temperature; not measured in the
              zone itself.
            </InfoTip>
          </div>
          <div className="health-value">
            <b className={s.tmax <= 32 ? "ok" : "bad"}>{degC(s.tmax)}</b>
            <span className="muted small"> vs 32°C target</span>
          </div>
          {/* Gauge from 28 to 36 °C. */}
          <Gauge value={s.tmax - 28} target={4} max={8} goodBelow />
          <div className="muted tiny">{s.temp_gap > 0 ? `${s.temp_gap.toFixed(1)}°C too hot` : "On target"}</div>
        </div>
        <div className="health-tile">
          <div className="impact-label">
            Green cover
            {s.water >= 10 && (
              <InfoTip label="About water">Water covers {pct(s.water)} of this zone, which lowers green cover.</InfoTip>
            )}
          </div>
          <div className="health-value">
            <b className={s.green >= 50 ? "ok" : "bad"}>{s.green.toFixed(0)}%</b>
            <span className="muted small"> vs 50% target</span>
          </div>
          <Gauge value={s.green} target={50} max={100} />
          <div className="muted tiny">{s.green_gap > 0 ? `${s.green_gap.toFixed(0)} points short` : "On target"}</div>
        </div>
        <div className="health-tile">
          <div className="impact-label">
            Carbon balance
            <InfoTip label="How carbon balance is estimated">
              Carbon absorbed: {CO2_SOURCE} {CAR_SOURCE} Road congestion: share of main-road length below 30 km/h in one
              LTA traffic snapshot; more slow traffic means more exhaust per km.
            </InfoTip>
          </div>
          <div className="health-value">
            <b>{carbon.toFixed(0)} t</b>
            <span className="muted small"> CO₂ absorbed/yr</span>
          </div>
          <div className="impact-compare">{carsText(carbon)}</div>
          <div className="muted tiny">
            Road congestion: <b className={`level-${roads.level.toLowerCase()}`}>{roads.level}</b> · {roads.detail}
          </div>
        </div>
        <div className="health-tile">
          <div className="impact-label">
            Daily foot traffic
            <InfoTip label="How foot traffic is measured">
              Bus and MRT taps per weekday (LTA). No public pedestrian counts exist, so this stands in for people on
              foot. Zones with a stop or station are split into thirds: Low, Medium, High.
            </InfoTip>
          </div>
          <div className="health-value">
            <b>{s.foot_traffic > 0 ? Math.round(s.foot_traffic).toLocaleString("en-SG") : "0"}</b>
            <span className="muted small"> people/day</span>
          </div>
          <div className="muted tiny">
            <b className={`level-${crowd.toLowerCase()}`}>{crowd}</b>
            {" · "}
            {footfall.level === "None" ? "no MRT/bus nearby" : `busier than ${Math.round(footfall.busierThan * 100)}% of zones`}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Live weather from the nearest NEA station, as one status line. */
function NowLine({ centre }: { centre: [number, number] }) {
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

  const t = data?.temperature;
  const h = data?.humidity;
  const w = data?.heatStress;
  const parts = [
    t && `${t.value.toFixed(1)}°C`,
    w && `feels-like heat stress ${w.level ? w.level.toLowerCase() : "–"}`,
    h && `${Math.round(h.value)}% humidity`,
  ].filter(Boolean);
  const station = t ?? w ?? h;
  return (
    <div className="now-line">
      <span className="live-dot" aria-hidden />
      <b>Right now</b>
      <span className="now-text">
        {failed || (data && !parts.length) ? "live weather unavailable" : !data ? "loading…" : parts.join(" · ")}
      </span>
      {station && (
        <InfoTip label="About the live weather">
          From NEA's nearest station ({station.stationName}, {station.distanceKm.toFixed(1)} km away, {timeAgo(station.timestamp)}),
          via data.gov.sg. Feels-like heat stress is NEA's WBGT reading{w ? ` (${w.value.toFixed(1)}°C)` : ""}, which
          combines temperature, humidity, sun and wind. The zone's flags use the long-term baseline, not these readings.
        </InfoTip>
      )}
    </div>
  );
}

function Blueprint({ s, footfall }: { s: Square; footfall: Footfall }) {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [s.id]);
  const plan = useMemo(() => blueprint(s, footfall), [s, footfall]);
  return (
    <section className="details-section blueprint-step">
      <StepHeading
        n={3}
        tip="Built from this zone's roads, roof area, building heights and foot traffic, ranked with the cooling model's estimates. Fixed rules; no chatbot or language model."
      >
        Cooling blueprint
      </StepHeading>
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

/** Every dataset behind the drawer, in one tip. */
function Sources({ s, meta }: { s: Square; meta: Meta }) {
  const d = meta.data_dates;
  return (
    <div className="sources-line muted tiny">
      Data sources
      <InfoTip label="Data sources">
        Green cover: {meta.sources.greenery}. Tree shade: {meta.sources.tree_canopy}. Afternoon peak:{" "}
        {meta.sources.temperature}. Foot traffic: LTA DataMall bus and MRT taps, {d.passenger_month}. Road congestion:
        LTA traffic speed bands, snapshot {d.traffic_snapshot.slice(0, 16)}. Roads and buildings: Overture Maps, with
        HDB building heights{s.height_measured != null ? ` (${Math.round(s.height_measured * 100)}% of this zone's footprint measured)` : ""}.
        Live weather: NEA via data.gov.sg. Coastline: URA Master Plan 2019. Carbon: Nowak et al. 2013; car comparison: US EPA.
      </InfoTip>
    </div>
  );
}
