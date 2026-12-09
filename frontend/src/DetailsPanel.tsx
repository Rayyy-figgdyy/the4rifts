import { useEffect, useMemo, useRef, useState } from "react";
import type { DeepDive, Meta, Square } from "./types";
import { STATUS_COLOURS } from "./colours";
import { busyWord, commuters, degC, greeneryNeed, heatOver, pct, statusText, zoneSummary } from "./format";
import { liveReadings, timeAgo, type LiveReadings } from "./live";
import { ActionChecklist, PlanCard } from "./Recommendations";
import { InfoTip } from "./InfoTip";
import { StepHeading } from "./StepHeading";
import { GreenHeatScatter, ImpactBreakdown } from "./Charts";
import { CAR_SOURCE, CO2_SOURCE, blueprint, carsText, co2PerYear, combine, optimizePlan, planSummary, type Footfall, type Option } from "./impact";

interface Props {
  square: Square;
  /** Every square on the map, for the greenery vs. heat chart. */
  squares: Square[];
  centre: [number, number];
  meta: Meta;
  deepDive?: DeepDive;
  footfall: Footfall;
  /** Plain-English name (town, plus neighbourhood when different), used instead of the grid code. */
  name: string;
  /** The zone's neighbourhood, if it differs from the town. */
  subzone?: string;
  /** Simulation: the actions recorded for this zone once the user edits them (undefined until then), and a setter. */
  plan: { saved?: Option[]; set: (options: Option[]) => void };
  /** Side-by-side comparison: the zone pinned earlier, and the controls. */
  compare: { pinned: Square | null; pinnedName?: string; pin: () => void; unpin: () => void; open: () => void };
  onClose: () => void;
}

type Tab = "plan" | "data";

/**
 * Zone drawer with two tabs. "Action Plan" (default) is for beginners: a one-line summary, progress towards
 * both goals, carbon and foot traffic, the action checklist and the AI action plan. "Zone Data & Simulator"
 * holds the details: the greenery slider, live weather and the conditions table with sources.
 * The header and tab bar stay pinned at the top; the tab stays chosen while you click between zones.
 */
export function DetailsPanel({ square: s, squares, centre, meta, deepDive, footfall, name, subzone, plan, compare, onClose }: Props) {
  const [tab, setTab] = useState<Tab>("plan");
  const scroller = useRef<HTMLElement>(null);
  // New zone: back to the top of the drawer.
  // Effects here use block bodies so they never return a value: React 19 calls any non-undefined return value
  // as the clean-up when the drawer unmounts, and scrollTo() now returns a Promise in Chromium. Returning it
  // crashed the whole app (blank screen) when the drawer was closed.
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [s.id]);
  // Ticked actions; all on by default (or as saved in the island plan), reset when another zone is opened.
  const savedRef = useRef(plan.saved);
  savedRef.current = plan.saved;
  const startOn = () => new Set<Option>(savedRef.current ?? s.recs.map((r) => r.option));
  const [on, setOn] = useState<Set<Option>>(startOn);
  useEffect(() => {
    setOn(startOn());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s]);
  const combined = useMemo(() => combine(s, on), [s, on]);
  const toggle = (o: Option) => {
    const next = new Set(on);
    if (next.has(o)) next.delete(o);
    else next.add(o);
    setOn(next);
    // Any edit counts towards the simulation (map colour and "Your simulated impact").
    plan.set([...next]);
  };
  /** Tick exactly these actions (used by AI Auto-Optimize). */
  const apply = (options: Option[]) => {
    setOn(new Set(options));
    plan.set(options);
  };
  // "Reset simulations" clears the record: put this open zone's ticks back to the default too.
  const hadSaved = useRef(plan.saved !== undefined);
  useEffect(() => {
    if (hadSaved.current && plan.saved === undefined) setOn(new Set(s.recs.map((r) => r.option)));
    hadSaved.current = plan.saved !== undefined;
  }, [plan.saved, s]);

  const tabs: { id: Tab; label: string }[] = [
    { id: "plan", label: "Action Plan" },
    { id: "data", label: "Zone Data & Simulator" },
  ];

  return (
    <aside className="details" aria-label={`Details for ${name}`} ref={scroller}>
      <div className="details-top">
        <header className="details-head">
          <div>
            <h2 className="details-title">{s.area}</h2>
            <div className="muted small">
              <span className="status-dot" style={{ background: STATUS_COLOURS[s.reason] }} aria-hidden="true" />
              {statusText(s)}
              {subzone && subzone.toLowerCase() !== s.area.toLowerCase() && ` · ${subzone}`}
              {tab === "data" && ` · Zone ${s.id}`}
              {s.land < 0.99 && ` · ${Math.round(s.land * 100)}% land`}
            </div>
          </div>
          <button className="close" onClick={onClose} aria-label="Close details">×</button>
        </header>
        <div className="drawer-tabs" role="tablist" aria-label="Zone views">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              className={tab === t.id ? "active" : ""}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "plan" ? (
        <div role="tabpanel" id="panel-plan" aria-labelledby="tab-plan">
          <ActionPlanTab s={s} name={name} footfall={footfall} deepDive={deepDive} on={on} onToggle={toggle} onApply={apply} combined={combined} plan={plan} compare={compare} />
        </div>
      ) : (
        <div role="tabpanel" id="panel-data" aria-labelledby="tab-data">
          <Simulation s={s} meta={meta} />
          <ImpactBreakdown s={s} on={on} combined={combined} />
          <GreenHeatScatter squares={squares} s={s} combined={combined} />
          <Live centre={centre} />
          <Conditions s={s} meta={meta} />
          <Methodology meta={meta} />
        </div>
      )}
    </aside>
  );
}

/* ---------------------------------------------------------------- Tab 1: Action Plan */

function ActionPlanTab({
  s,
  name,
  footfall,
  deepDive,
  on,
  onToggle,
  onApply,
  combined,
  plan: simPlan,
  compare,
}: {
  s: Square;
  name: string;
  plan: Props["plan"];
  compare: Props["compare"];
  footfall: Footfall;
  deepDive?: DeepDive;
  on: Set<Option>;
  onToggle: (o: Option) => void;
  onApply: (options: Option[]) => void;
  combined: ReturnType<typeof combine>;
}) {
  const [planShown, setPlanShown] = useState(false);
  useEffect(() => {
    setPlanShown(false);
  }, [s.id]);
  const plan = useMemo(() => blueprint(s, footfall), [s, footfall]);
  const planRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (planShown) planRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [planShown]);

  return (
    <>
      <p className="zone-summary">{zoneSummary(s)}</p>
      {s.offshore && <p className="muted small">Offshore island: shown on the map, not in the priority list.</p>}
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

      <section className="details-section">
        <StepHeading n={1}>How this zone is doing</StepHeading>
        <Progress
          label="Green cover"
          value={`${s.green.toFixed(1)}%`}
          detail={`Target: 50% · ${greeneryNeed(s) ?? "Green enough"}`}
          ok={s.green >= 50}
          fill={s.green / 100}
          mark={0.5}
          tip={s.water >= 10 ? `Water covers ${pct(s.water)} of this zone, which lowers green cover.` : undefined}
        />
        <Progress
          label="Afternoon heat"
          value={degC(s.tmax)}
          detail={`Target: ≤32°C · ${heatOver(s)?.replace(" than our 32°C healthy goal", " than healthy goal") ?? "Cool enough"}`}
          ok={s.tmax <= 32}
          // Scale from 28 to 36 °C.
          fill={(s.tmax - 28) / 8}
          mark={0.5}
          tip="Estimated average daily high, from NEA weather stations and satellite surface temperature; not measured in the zone itself."
        />
        <div className="impact-grid">
          <div className="impact-tile">
            <div className="impact-label">
              Yearly carbon captured
              <InfoTip label="How carbon captured is estimated">
                {CO2_SOURCE} {CAR_SOURCE}
              </InfoTip>
            </div>
            <div className="impact-value">{co2PerYear(s, s.canopy).toFixed(0)} tonnes</div>
            <div className="impact-compare">{carsText(co2PerYear(s, s.canopy))}</div>
          </div>
          <div className="impact-tile">
            <div className="impact-label">
              Daily foot traffic
              <InfoTip label="How foot traffic is measured">
                Commuters counted from bus and MRT card taps per weekday (LTA; taps in and out). No public pedestrian
                counts exist, so this stands in for people on foot. Zones with a stop or station are split into thirds:
                Quiet, Busy, Very busy.
              </InfoTip>
            </div>
            <div className={`impact-value level-${footfall.level === "None" ? "low" : footfall.level.toLowerCase()}`}>
              {busyWord(footfall.level)}
            </div>
            <div className="muted tiny">
              {footfall.level === "None" ? "no MRT/bus nearby" : `${commuters(s.foot_traffic)} commuters`}
            </div>
          </div>
        </div>
      </section>

      <AutoOptimize s={s} footfall={footfall} on={on} onApply={onApply} />

      <ActionChecklist s={s} on={on} onToggle={onToggle} />

      {planShown && (
        <section className="details-section" ref={planRef}>
          <StepHeading
            n={3}
            tip="Built from this zone's roads, roof area, building heights and foot traffic, ranked with the cooling model's estimates. Fixed rules; no chatbot or language model."
          >
            AI action plan
          </StepHeading>
          <ol className="blueprint">
            {plan.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </section>
      )}

      {/* Pinned to the bottom of the drawer, so the plan total and the button are always in view. */}
      <div className="plan-footer">
        <PlanCard s={s} on={on} combined={combined} />
        <button className="blueprint-btn" onClick={() => (planShown ? planRef.current?.scrollIntoView({ behavior: "smooth" }) : setPlanShown(true))}>
          {planShown ? "View AI Action Plan ↑" : "Create AI Action Plan"}
        </button>
        <div className="mini-row">
          <CopyButton text={() => planSummary(s, name, on, combined, footfall, plan)} />
          {compare.pinned?.id === s.id ? (
            <button className="mini-btn active" onClick={compare.unpin} title="Unpin this zone">
              ✓ Pinned
            </button>
          ) : compare.pinned ? (
            <button className="mini-btn" onClick={compare.open} title={`Compare with ${compare.pinnedName ?? "the pinned zone"}`}>
              Compare ↔ {compare.pinnedName?.split(" (")[0]}
            </button>
          ) : (
            <button className="mini-btn" onClick={compare.pin} title="Pin this zone, then open another zone to compare them side by side">
              Compare
            </button>
          )}
        </div>
        {(simPlan.saved?.length ?? 0) > 0 && <p className="muted tiny sim-note">✓ Counted in Your simulated impact (left panel)</p>}
      </div>
    </>
  );
}

/**
 * AI Auto-Optimize: picks the least-effort actions that reach both targets (see optimizePlan), ticks them, and says
 * why in a sentence or two. The explanation clears when the user changes the ticks by hand, since it no longer matches.
 */
function AutoOptimize({ s, footfall, on, onApply }: { s: Square; footfall: Footfall; on: Set<Option>; onApply: (options: Option[]) => void }) {
  const [result, setResult] = useState<{ text: string; options: Option[]; meetsBoth: boolean } | null>(null);
  const stillMatches = result && result.options.length === on.size && result.options.every((o) => on.has(o));
  const run = () => {
    const r = optimizePlan(s, footfall);
    setResult(r);
    onApply(r.options);
  };
  return (
    <section className="details-section optimize">
      <div className="optimize-row">
        <button className="optimize-btn" onClick={run} disabled={!s.recs.length} title={s.recs.length ? undefined : "No new greenery fits in this zone"}>
          <span aria-hidden="true">✦</span> AI Auto-Optimize
        </button>
        <InfoTip label="About AI Auto-Optimize">
          Tries every combination of this zone's possible actions, scores each with our cooling model, and ticks the
          least-effort one that reaches both goals (50% green, 32°C or cooler). Effort order: trees on open ground, then
          street trees, then rooftop gardens. Fixed rules over model estimates; no chatbot.
        </InfoTip>
      </div>
      {result && stillMatches && (
        <p className={`optimize-why${result.meetsBoth ? " ok-note" : ""}`} aria-live="polite">
          {result.text}
        </p>
      )}
    </section>
  );
}

/** Copies text (built on click) to the clipboard and briefly says so. */
function CopyButton({ text }: { text: () => string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(t);
  }, [state]);
  const copy = async () => {
    const value = text();
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      // Clipboard API blocked (e.g. no permission): fall back to a hidden textarea.
      const box = document.createElement("textarea");
      box.value = value;
      box.style.position = "fixed";
      box.style.opacity = "0";
      document.body.appendChild(box);
      box.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      box.remove();
      setState(ok ? "copied" : "failed");
    }
  };
  return (
    <button className="mini-btn" onClick={copy} aria-live="polite" title="Copy this zone's plan as text">
      {state === "copied" ? "✓ Copied" : state === "failed" ? "Copy failed" : "Copy summary"}
    </button>
  );
}

function Progress({ label, value, detail, ok, fill, mark, tip }: { label: string; value: string; detail: string; ok: boolean; fill: number; mark: number; tip?: string }) {
  return (
    <div className="progress-row">
      <div className="progress-label">
        <b>{label}:</b> <b className={ok ? "ok" : "bad"}>{value}</b>{" "}
        <span className="muted small">({detail})</span>
        {tip && <InfoTip label={`About ${label.toLowerCase()}`}>{tip}</InfoTip>}
      </div>
      <div className="gauge">
        <div className="gauge-fill" style={{ width: `${Math.min(100, Math.max(0, fill * 100))}%`, background: ok ? "#4dac26" : "#d7191c" }} />
        <div className="gauge-target" style={{ left: `${mark * 100}%` }} />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Tab 2: Zone Data & Simulator */

function Simulation({ s, meta }: { s: Square; meta: Meta }) {
  const steps = meta.simulation.steps;
  const maxStep = steps.filter((x) => x <= Math.max(s.sim_room, 0)).length - 1;
  const defaultStep = Math.max(0, Math.min(maxStep, steps.findIndex((x) => x >= s.green_gap)));
  const [i, setI] = useState(defaultStep);
  useEffect(() => {
    setI(defaultStep);
  }, [s.id, defaultStep]);
  const heading = (
    <h3>
      What if we add greenery?
      <InfoTip>
        From our cooling model. Trees shade roads and roofs, so they cool far more than grass or rooftop gardens seen
        from above (rooftop gardens also cool the building below, which this doesn't capture). Averaged over the whole
        1 km² zone. "Up to" uses a stronger air-to-surface cooling ratio measured in another city.
      </InfoTip>
    </h3>
  );
  if (maxStep < 1) {
    return (
      <section className="details-section">
        {heading}
        <p className="muted small">No room left for new greenery here: the zone is already green or mostly water.</p>
      </section>
    );
  }
  const add = steps[i];
  const trees = s.sim_trees[i];
  const other = s.sim_other[i];
  const upper = (trees * meta.simulation.air_per_surface_upper) / meta.simulation.air_per_surface;
  return (
    <section className="details-section">
      {heading}
      <label className="slider">
        <span>
          Add <b>+{add}% greenery</b> (green cover {pct(s.green)} → {pct(Math.min(100, s.green + add))})
        </span>
        <input type="range" min={0} max={maxStep} value={i} onChange={(e) => setI(Number(e.target.value))} />
      </label>
      <table className="sim">
        <thead>
          <tr>
            <th>Planted as</th>
            <th>Cooler by</th>
            <th>Afternoon heat</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>Trees</th>
            <td>
              <b>{Math.abs(trees).toFixed(2)}°C</b>
              <div className="muted tiny">up to {Math.abs(upper).toFixed(2)}°C</div>
            </td>
            <td className={s.tmax + trees <= 32 ? "ok" : ""}>{degC(s.tmax + trees)}</td>
          </tr>
          <tr>
            <th>Grass, shrubs or rooftop gardens</th>
            <td>{Math.abs(other).toFixed(2)}°C</td>
            <td className={s.tmax + other <= 32 ? "ok" : ""}>{degC(s.tmax + other)}</td>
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
        <InfoTip>
          Live readings from the nearest NEA weather station, via data.gov.sg. Feels-like heat is NEA's heat stress
          (WBGT) reading, which combines temperature, humidity, sun and wind. The zone's status uses long-term averages,
          not these readings.
        </InfoTip>
      </h3>
      {failed && <p className="muted small">Couldn't reach NEA's live weather. Try again later.</p>}
      {!data && !failed && <p className="muted small">Loading live weather…</p>}
      {data && (
        <>
          <div className="live-grid">
            <LiveTile label="Air temperature" value={data.temperature && `${data.temperature.value.toFixed(1)}°C`} reading={data.temperature} />
            <LiveTile label="Humidity" value={data.humidity && `${Math.round(data.humidity.value)}%`} reading={data.humidity} />
            <LiveTile
              label="Feels-like heat"
              value={data.heatStress && (data.heatStress.level || `${data.heatStress.value.toFixed(1)}°C`)}
              sub={data.heatStress?.level ? `${data.heatStress.value.toFixed(1)}°C` : undefined}
              reading={data.heatStress}
            />
          </div>
          {data.errors.length > 0 && <p className="muted small">Some readings unavailable.</p>}
        </>
      )}
    </section>
  );
}

function LiveTile({
  label,
  value,
  sub,
  reading,
}: {
  label: string;
  value?: string;
  sub?: string;
  reading?: { stationName: string; distanceKm: number; timestamp: string };
}) {
  return (
    <div className="live-tile">
      <div className="muted small">{label}</div>
      <div className="live-value">
        {value ?? "–"}
        {sub && <span className="muted tiny"> {sub}</span>}
      </div>
      {reading && (
        <div className="muted tiny">
          {reading.stationName}, {reading.distanceKm.toFixed(1)} km · {timeAgo(reading.timestamp)}
        </div>
      )}
    </div>
  );
}

/** Share of main-road length moving under 30 km/h in LTA's snapshot, as a plain level. */
function congestion(s: Square): string {
  if (s.speed_band == null || s.congested == null) return "No monitored main road";
  const share = s.congested;
  const level = share < 0.1 ? "Low" : share < 0.25 ? "Moderate" : "High";
  return `${level} · ${Math.round(share * 100)}% of main roads slow`;
}

function Conditions({ s, meta }: { s: Square; meta: Meta }) {
  const d = meta.data_dates;
  const rows: [string, string, string][] = [
    ["Tree shade", pct(s.canopy), meta.sources.tree_canopy],
    ["Water", pct(s.water), "Satellite land cover; counts against green cover"],
    ["Building cover", `${pct(s.buildings)} of the land`, "Overture Maps building footprints"],
    [
      "Building height",
      s.building_height == null ? "No buildings" : `${s.building_height.toFixed(0)} m on average, ${s.building_max_height?.toFixed(0)} m tallest`,
      s.height_measured == null ? "Overture Maps + HDB" : `Overture Maps + HDB; ${Math.round(s.height_measured * 100)}% measured, the rest assumed 10 m`,
    ],
    ["Roads", `${(s.road_expressway + s.road_major).toFixed(1)} km main, ${s.road_minor.toFixed(1)} km minor`, "Overture Maps"],
    ["Road congestion", congestion(s), `LTA traffic speed bands, snapshot ${d.traffic_snapshot.slice(0, 16)}`],
    ["Busiest hour", `~${Math.round(s.foot_peak).toLocaleString("en-SG")} commuters`, `LTA bus and MRT taps, weekday average, ${d.passenger_month}`],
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
                <div className="muted tiny">{src}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted tiny sources-note">
        Coastline: URA Master Plan 2019. Carbon: Nowak et al. 2013; car comparison: US EPA. Live weather: NEA via
        data.gov.sg.
      </p>
    </section>
  );
}

/** How the three headline measures are made (moved here from the bottom of the left sidebar). */
function Methodology({ meta }: { meta: Meta }) {
  return (
    <section className="details-section">
      <h3>How these numbers are made</h3>
      <dl className="method-list">
        <dt>Green cover</dt>
        <dd>{meta.sources.greenery}.</dd>
        <dt>Afternoon heat</dt>
        <dd>{meta.sources.temperature}; an estimate, not a measurement.</dd>
        <dt>Tree shade</dt>
        <dd>{meta.sources.tree_canopy}.</dd>
      </dl>
    </section>
  );
}
