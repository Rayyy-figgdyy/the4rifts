import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DeepDive, Meta, Square } from "./types";
import { STATUS_COLOURS } from "./colours";
import { busyWord, commuters, degC, pct, statusText, zoneSummary } from "./format";
import { liveReadings, timeAgo, type LiveReadings } from "./live";
import { ActionChecklist, PlanCard } from "./Recommendations";
import { InfoTip } from "./InfoTip";
import { StepHeading } from "./StepHeading";
import { GreenHeatScatter, ImpactBreakdown } from "./Charts";
import { CitizenImpact, comfortOf } from "./CitizenImpact";
import { AiPlanModal } from "./AiPlanModal";
import { CheckIcon, SparkleIcon } from "./icons";
import { AIRFLOW_LABEL, breezeWith, type Airflow } from "./airflow";
import { heatLabel, squareAtTime, timeOffset, type TimeOfDay } from "./timeOfDay";
import { CAR_SOURCE, CO2_SOURCE, blueprint, carsText, co2PerYear, combine, optimizePlan, type Combined, type Footfall, type Optimized, type Option } from "./impact";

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
  /** Simulation: the actions recorded for this zone once the user edits them (undefined until then), and a setter (null removes it). */
  plan: { saved?: Option[]; set: (options: Option[] | null) => void };
  /** Breeze and airflow for this zone (estimate from geography and building cover). */
  airflow?: Airflow;
  /** Time of day for the temperatures shown (the data's own values are the 2 PM peak). */
  time: TimeOfDay;
  /** The user confirmed an AI Action Plan for this zone (for the "Added to your Island Plan" toast). */
  onPlanConfirmed?: () => void;
  /** The ticked actions just made the zone Shaded & Comfortable (from High Heat Exposure or Moderate Warmth). */
  onCheer: () => void;
  onClose: () => void;
}

type Tab = "plan" | "data";

/**
 * Zone drawer with two tabs. "Action Plan" (default) is for beginners: a one-line summary, progress towards
 * both goals, carbon and foot traffic, the action checklist and the AI action plan. "Zone Data & Simulator"
 * holds the details: the greenery slider, live weather and the conditions table with sources.
 * The header and tab bar stay pinned at the top; the tab stays chosen while you click between zones.
 */
export function DetailsPanel({ square: s, squares, centre, meta, deepDive, footfall, name, subzone, plan, time, airflow, onCheer, onPlanConfirmed, onClose }: Props) {
  const [tab, setTab] = useState<Tab>("plan");
  const scroller = useRef<HTMLElement>(null);
  // New zone: back to the top of the drawer.
  // Effects here use block bodies so they never return a value: React 19 calls any non-undefined return value
  // as the clean-up when the drawer unmounts, and scrollTo() now returns a Promise in Chromium. Returning it
  // crashed the whole app (blank screen) when the drawer was closed.
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [s.id]);
  // Ticked actions; all on by default (or as saved in the Island Plan), reset when another zone is opened.
  const savedRef = useRef(plan.saved);
  savedRef.current = plan.saved;
  const startOn = () => new Set<Option>(savedRef.current ?? s.recs.map((r) => r.option));
  const [on, setOn] = useState<Set<Option>>(startOn);
  useEffect(() => {
    setOn(startOn());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s]);
  // The zone as it looks at the chosen time. At the 2 PM peak this is the zone itself, so nothing changes.
  const view = useMemo(() => squareAtTime(s, time), [s, time]);
  // A set of actions at the chosen time. With actions the zone counts as planned, so at night it cools the faster Island
  // Plan way (see timeOfDay.ts); the cooling shown ("air") is the full drop from this time's reading.
  const project = (options: Set<Option>) => {
    const base = combine(view, options);
    const shiftNow = view.tmax - s.tmax;
    const shiftAfter = options.size > 0 ? timeOffset(base.greenAfter, time, true) : shiftNow;
    const tmaxAfter = base.tmaxAfter + (shiftAfter - shiftNow);
    return { ...base, tmaxAfter, air: tmaxAfter - view.tmax };
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const combined = useMemo(() => project(on), [view, on, time, s]);
  const toggle = (o: Option) => {
    quiet.current = false;
    const next = new Set(on);
    if (next.has(o)) next.delete(o);
    else next.add(o);
    setOn(next);
    // Any edit counts towards the simulation (map colour and "Your simulated impact").
    plan.set([...next]);
  };
  /** Tick exactly these actions (used by AI Auto-Optimize). */
  const apply = (options: Option[]) => {
    quiet.current = false;
    setOn(new Set(options));
    plan.set(options);
  };
  // Ranger Ah Boy cheers when the user's ticks take this zone to Shaded & Comfortable from High Heat Exposure or Moderate
  // Warmth (only 3 mainland zones go from High to Comfortable, so Moderate counts too).
  const comfort = comfortOf(combined.tmaxAfter);
  const prevComfort = useRef(comfort);
  const quiet = useRef(false);
  // Changing the time of day can flip the comfort status too, but only the user's own ticks get a cheer.
  useEffect(() => {
    quiet.current = true;
  }, [time]);
  useEffect(() => {
    if (prevComfort.current !== "comfortable" && comfort === "comfortable" && !quiet.current) onCheer();
    prevComfort.current = comfort;
    quiet.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comfort]);
  // "Reset simulations" clears the record: put this open zone's ticks back to the default too (no cheer for that).
  const hadSaved = useRef(plan.saved !== undefined);
  useEffect(() => {
    if (hadSaved.current && plan.saved === undefined) {
      quiet.current = true;
      setOn(new Set(s.recs.map((r) => r.option)));
    }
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
            <div className="muted small details-status-row">
              <span className="status-dot" style={{ background: STATUS_COLOURS[view.reason] }} aria-hidden="true" />
              <span>
                {statusText(view)}
              {subzone && subzone.toLowerCase() !== s.area.toLowerCase() && ` · ${subzone}`}
              {tab === "data" && ` · Zone ${s.id}`}
                {s.land < 0.99 && ` · ${Math.round(s.land * 100)}% land`}
              </span>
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
          <ActionPlanTab s={view} name={name} time={time} airflow={airflow} footfall={footfall} deepDive={deepDive} on={on} onToggle={toggle} onApply={apply} combined={combined} project={project} plan={plan} onPlanConfirmed={onPlanConfirmed} />
        </div>
      ) : (
        <div role="tabpanel" id="panel-data" aria-labelledby="tab-data">
          <Simulation s={view} meta={meta} heatLabel={heatLabel(time)} />
          <ImpactBreakdown s={view} on={on} combined={combined} />
          <GreenHeatScatter squares={squares} s={view} combined={combined} time={time} />
          <Live centre={centre} />
          <Conditions s={view} airflow={airflow} />
          <SourcesAccordion s={view} meta={meta} airflow={airflow} heatName={heatLabel(time)} />
        </div>
      )}
    </aside>
  );
}

/* ---------------------------------------------------------------- Tab 1: Action Plan */

function ActionPlanTab({
  s,
  name,
  onPlanConfirmed,
  project,
  footfall,
  deepDive,
  on,
  onToggle,
  onApply,
  combined,
  plan: simPlan,
  time,
  airflow,
}: {
  s: Square;
  name: string;
  onPlanConfirmed?: () => void;
  project: (options: Set<Option>) => Combined;
  time: TimeOfDay;
  airflow?: Airflow;
  plan: Props["plan"];
  footfall: Footfall;
  deepDive?: DeepDive;
  on: Set<Option>;
  onToggle: (o: Option) => void;
  onApply: (options: Option[]) => void;
  combined: ReturnType<typeof combine>;
}) {
  const added = (simPlan.saved?.length ?? 0) > 0;
  const [planShown, setPlanShown] = useState(false);
  useEffect(() => {
    setPlanShown(false);
  }, [s.id]);
  const plan = useMemo(() => blueprint(s, footfall), [s, footfall]);
  const planRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (planShown) planRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [planShown]);

  // AI Action Plan modal: the recommended (least-effort) actions with before / after readings, applied only on Confirm.
  const [modalOpen, setModalOpen] = useState(false);
  const closeModal = useCallback(() => setModalOpen(false), []);
  useEffect(() => {
    setModalOpen(false);
  }, [s.id]);
  const modal = useMemo(() => {
    if (!modalOpen) return null;
    const rec = optimizePlan(s, footfall, project);
    const picked = new Set(rec.options);
    const after = project(picked);
    const breezeBefore = airflow ? breezeWith(airflow, new Set()).bonus : 0;
    const breezeAfter = airflow ? breezeWith(airflow, picked).bonus : 0;
    const feelsAfter = after.tmaxAfter + breezeAfter;
    const readings = [
      { label: heatLabel(time), before: degC(s.tmax), after: degC(after.tmaxAfter), ok: after.tmaxAfter <= 32 },
      ...(airflow ? [{ label: "Feels Like", before: degC(s.tmax + breezeBefore), after: degC(feelsAfter), ok: feelsAfter <= 32 }] : []),
      { label: "Green Cover", before: pct(s.green), after: pct(after.greenAfter), ok: after.greenAfter >= 50 },
    ];
    const shadeNow = Math.min(100, s.canopy);
    const shadeAfter = Math.min(100, shadeNow + after.canopyAdded);
    const who = s.foot_traffic >= 50 ? `${commuters(s.foot_traffic)} daily commuters, students and elderly residents` : "residents here";
    const takeaway =
      rec.options.length === 0
        ? `Already comfortable for ${who}; protect its ${shadeNow.toFixed(0)}% tree shade.`
        : shadeAfter - shadeNow >= 0.5
          ? `Walkway shade rises from ${shadeNow.toFixed(0)}% to ${shadeAfter.toFixed(0)}%, a cooler walk for ${who}.`
          : `A cooler walk for ${who}.`;
    const outcome = rec.summary ?? (rec.shortfall ? `Closest estimate: ${rec.shortfall}` : undefined);
    return { rec, readings, takeaway, outcome };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalOpen, s, footfall, airflow, time]);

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
        <StepHeading n={1}>How This Zone Is Doing</StepHeading>
        <Progress
          label="Green Cover"
          value={`${s.green.toFixed(1)}%`}
          detail={`Goal: ≥50% · ${s.green_gap > 0 ? `+${s.green_gap.toFixed(0)}% needed` : "Green enough"}`}
          ok={s.green >= 50}
          fill={s.green / 100}
          mark={0.5}
          tip={s.water >= 10 ? `Water covers ${pct(s.water)} of this zone, which lowers green cover.` : undefined}
        />
        <Progress
          label={heatLabel(time)}
          value={degC(s.tmax)}
          detail={`Goal: ≤32°C · ${s.temp_gap > 0 ? `${s.temp_gap.toFixed(1)}°C over` : "Cool enough"}`}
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

      {s.recs.length > 0 ? (
        <>
          <AutoOptimize s={s} footfall={footfall} on={on} onApply={onApply} project={project} />
          <ActionChecklist s={s} on={on} onToggle={onToggle} />
        </>
      ) : (
        // No action fits this zone: one status line instead of empty blocks.
        <p className="status-line">
          {s.flagged ? "No room for new trees or rooftop gardens here; green walls are the remaining option." : "Already meets green & heat targets."}
        </p>
      )}

      <CitizenImpact s={s} combined={combined} time={time} airflow={airflow} on={on} />

      {planShown && (
        <section className="details-section" ref={planRef}>
          <StepHeading
            n={3}
            tip="Built from this zone's roads, roof area, building heights and foot traffic, ranked with the cooling model's estimates. Fixed rules; no chatbot or language model."
          >
            AI Action Plan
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
        <PlanCard s={s} on={on} combined={combined} heatLabel={heatLabel(time)} />
        <button className="blueprint-btn" onClick={() => setModalOpen(true)} aria-haspopup="dialog">
          {planShown ? "View AI Action Plan" : "Create AI Action Plan"}
        </button>
        {s.recs.length > 0 && (
          <button
            className={`island-btn${added ? " active" : ""}`}
            disabled={!s.recs.length || (!added && on.size === 0)}
            aria-pressed={added}
            title={
              !s.recs.length
                ? "No new greenery fits in this zone"
                : added
                  ? "Remove from Island Plan"
                  : on.size === 0
                    ? "Tick at least one action first"
                    : "Add to Island Plan: counts this zone's ticked actions in Your Simulated Impact"
            }
            onClick={() => simPlan.set(added ? null : [...on])}
          >
            {added ? (
              <>
                <CheckIcon /> Added to Island Plan
              </>
            ) : (
              "Add to Island Plan"
            )}
          </button>
        )}
      </div>
      {modal && (
        <AiPlanModal
          zone={name}
          readings={modal.readings}
          reasons={modal.rec.reasons}
          outcome={modal.outcome}
          takeaway={modal.takeaway}
          canApply={modal.rec.options.length > 0}
          onCancel={closeModal}
          onConfirm={() => {
            onApply(modal.rec.options);
            setPlanShown(true);
            setModalOpen(false);
            onPlanConfirmed?.();
          }}
        />
      )}
    </>
  );
}

/**
 * AI Auto-Optimize: picks the least-effort actions that reach both targets (see optimizePlan), ticks them, and says
 * why in a sentence or two. The explanation clears when the user changes the ticks by hand, since it no longer matches.
 */
function AutoOptimize({
  s,
  footfall,
  on,
  onApply,
  project,
}: {
  s: Square;
  footfall: Footfall;
  on: Set<Option>;
  onApply: (options: Option[]) => void;
  /** Scores actions at the hour chosen on the map, like the plan card. */
  project: (options: Set<Option>) => Combined;
}) {
  const [result, setResult] = useState<Optimized | null>(null);
  const stillMatches = result && result.options.length === on.size && result.options.every((o) => on.has(o));
  const cardRef = useRef<HTMLDivElement>(null);
  const run = () => {
    const r = optimizePlan(s, footfall, project);
    setResult(r);
    onApply(r.options);
  };
  // Bring the new card into view above the pinned plan footer, which would otherwise cover it.
  useEffect(() => {
    const card = cardRef.current;
    if (!result || !card) return;
    const drawer = card.closest(".details");
    const footer = drawer?.querySelector(".plan-footer");
    if (!drawer || !footer) return;
    const hidden = card.getBoundingClientRect().bottom - footer.getBoundingClientRect().top + 12;
    if (hidden > 0) drawer.scrollBy({ top: hidden, behavior: "smooth" });
  }, [result]);
  return (
    <section className="details-section optimize">
      <div className="optimize-row">
        <button className="optimize-btn" onClick={run} disabled={!s.recs.length} title={s.recs.length ? undefined : "No new greenery fits in this zone"}>
          <SparkleIcon /> AI Auto-Optimize
        </button>
        <InfoTip label="About AI Auto-Optimize">
          Tries every combination of this zone's possible actions, scores each with our cooling model, and ticks the
          least-effort one that reaches both goals (50% green, 32°C or cooler). Effort order: Open Ground Trees, then
          Street Trees, then Rooftop Gardens. Fixed rules over model estimates; no chatbot.
        </InfoTip>
      </div>
      {result && stillMatches && (
        <div className={`optimize-why${result.meetsBoth ? " ok-note" : ""}`} aria-live="polite" ref={cardRef}>
          {result.reasons.length > 0 && (
            <>
              <div className="optimize-title">Why These Actions</div>
              <ul className="optimize-list">
                {result.reasons.map((r) => (
                  <li key={r.option}>
                    <b>{r.title}:</b> {r.text}
                  </li>
                ))}
              </ul>
            </>
          )}
          {result.summary && <p className={result.reasons.length ? "optimize-foot" : "optimize-solo"}>{result.summary}</p>}
          {result.shortfall && (
            <p className="optimize-foot">
              <b>Closest estimate:</b> {result.shortfall}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function Progress({ label, value, detail, ok, fill, mark, tip }: { label: string; value: string; detail: string; ok: boolean; fill: number; mark: number; tip?: string }) {
  return (
    <div className="progress-row">
      <div className="progress-label">
        <span className="progress-head">
          <b>{label}:</b> <b className={ok ? "ok" : "bad"}>{value}</b>
          {tip && <InfoTip label={`About ${label}`}>{tip}</InfoTip>}
        </span>
        <span className="progress-goal muted small">{detail}</span>
      </div>
      <div className="gauge">
        <div className="gauge-fill" style={{ width: `${Math.min(100, Math.max(0, fill * 100))}%`, background: ok ? "#16a34a" : "#ef4444" }} />
        <div className="gauge-target" style={{ left: `${mark * 100}%` }} />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Tab 2: Zone Data & Simulator */

function Simulation({ s, meta, heatLabel }: { s: Square; meta: Meta; heatLabel: string }) {
  const steps = meta.simulation.steps;
  const maxStep = steps.filter((x) => x <= Math.max(s.sim_room, 0)).length - 1;
  const defaultStep = Math.max(0, Math.min(maxStep, steps.findIndex((x) => x >= s.green_gap)));
  const [i, setI] = useState(defaultStep);
  useEffect(() => {
    setI(defaultStep);
  }, [s.id, defaultStep]);
  const heading = (
    <h3>
      What If We Add Greenery?
      <InfoTip>
        From our cooling model. Trees shade roads and roofs, so they cool far more than grass or Rooftop Gardens seen
        from above (Rooftop Gardens also cool the building below, which this doesn't capture). Averaged over the whole
        1 km² zone. "Up to" uses a stronger air-to-surface cooling ratio measured in another city.
      </InfoTip>
    </h3>
  );
  // No room for more greenery: the table would be all zeros, so the section is left out.
  if (maxStep < 1) return null;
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
            <th>{heatLabel}</th>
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
            <th>Grass, shrubs or Rooftop Gardens</th>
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

  const tiles = data
    ? [
        data.temperature && { label: "Air temperature", value: `${data.temperature.value.toFixed(1)}°C`, reading: data.temperature },
        data.humidity && { label: "Humidity", value: `${Math.round(data.humidity.value)}%`, reading: data.humidity },
        data.heatStress && {
          label: "Heat stress (NEA)",
          value: data.heatStress.level || `${data.heatStress.value.toFixed(1)}°C`,
          sub: data.heatStress.level ? `${data.heatStress.value.toFixed(1)}°C` : undefined,
          reading: data.heatStress,
        },
      ].filter((x): x is { label: string; value: string; sub?: string; reading: { stationName: string; distanceKm: number; timestamp: string } } => Boolean(x))
    : [];
  // NEA unreachable, or no reading near this zone: leave the section out rather than show an empty block.
  if (failed || (data && tiles.length === 0)) return null;
  return (
    <section className="details-section">
      <h3>
        Right Now <span className="live-dot" aria-hidden />
        <InfoTip>
          Live readings from the nearest NEA weather station, via data.gov.sg. Heat stress is NEA's heat stress
          reading (called WBGT, wet-bulb globe temperature), which combines temperature, humidity, sun and wind. The zone's status uses long-term averages,
          not these readings.
        </InfoTip>
      </h3>
      {!data && <p className="muted small">Loading live weather…</p>}
      {data && (
        <div className="live-grid" style={{ gridTemplateColumns: `repeat(${tiles.length}, 1fr)` }}>
          {tiles.map((t) => (
            <LiveTile key={t.label} label={t.label} value={t.value} sub={t.sub} reading={t.reading} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Station names in short street form: "Old Choa Chu Kang Road" → "Old Choa Chu Kang Rd". */
function shortStation(name: string): string {
  return name
    .replace(/\bRoad\b/g, "Rd")
    .replace(/\bAvenue\b/g, "Ave")
    .replace(/\bStreet\b/g, "St")
    .replace(/\bDrive\b/g, "Dr");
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
        <div className="muted tiny one-line" title={`${reading.stationName}, ${reading.distanceKm.toFixed(1)} km away · updated ${timeAgo(reading.timestamp)}`}>
          {shortStation(reading.stationName)} · {reading.distanceKm.toFixed(1)} km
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

function Conditions({ s, airflow }: { s: Square; airflow?: Airflow }) {
  // Rows with nothing to say (no water, no buildings, no roads, no monitored main road, no commuters) are left out.
  const mainKm = s.road_expressway + s.road_major;
  const row = (show: boolean, k: string, v: string): [string, string][] => (show ? [[k, v]] : []);
  const rows: [string, string][] = [
    ...row(Boolean(airflow), "Feels Like", airflow ? `${degC(s.tmax + airflow.bonus)} · ${AIRFLOW_LABEL[airflow.level]}` : ""),
    ["Tree shade", pct(s.canopy)],
    ...row(s.water >= 0.05, "Water", pct(s.water)),
    ...row(s.buildings >= 0.05, "Building cover", pct(s.buildings)),
    ...row(s.building_height != null, "Building height", `${s.building_height?.toFixed(0)} m avg · ${s.building_max_height?.toFixed(0)} m max`),
    ...row(mainKm + s.road_minor >= 0.05, "Roads", mainKm >= 0.05 ? `${mainKm.toFixed(1)} km main · ${s.road_minor.toFixed(1)} km minor` : `${s.road_minor.toFixed(1)} km minor`),
    ...row(s.speed_band != null && s.congested != null, "Road congestion", congestion(s)),
    ...row(Math.round(s.foot_peak) >= 1, "Busiest hour", `~${Math.round(s.foot_peak).toLocaleString("en-SG")} commuters`),
  ];
  return (
    <section className="details-section">
      <h3>Conditions</h3>
      <table className="facts facts-clean">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * Data Sources & Methodology: every citation and "how it's made" note, collapsed by default at the bottom of the tab so
 * the numbers above stay clean. Native <details>, so it opens with a click, Enter or Space.
 */
function SourcesAccordion({ s, meta, airflow, heatName }: { s: Square; meta: Meta; airflow?: Airflow; heatName: string }) {
  const d = meta.data_dates;
  const notes: [string, string][] = [
    ["Green cover", `${meta.sources.greenery}.`],
    ["Afternoon heat", `${meta.sources.temperature}; an estimate, not a measurement. Other hours of the day are rule-based estimates from it.`],
    ["Tree shade", `${meta.sources.tree_canopy}.`],
    ...(airflow ? ([["Feels Like", `${heatName} with the breeze (${degC(s.tmax)} air). ${airflow.why}. Estimate from geography and building cover, not a wind measurement.`]] as [string, string][]) : []),
    ["Water", "Satellite land cover; counts against green cover."],
    ["Buildings", s.height_measured == null ? "Overture Maps building footprints and HDB heights." : `Overture Maps building footprints and HDB heights; ${Math.round(s.height_measured * 100)}% of heights measured, the rest assumed 10 m.`],
    ["Roads", "Overture Maps road network."],
    ["Road congestion", `LTA DataMall traffic speed bands, snapshot ${d.traffic_snapshot.slice(0, 16)}; share of main roads under 30 km/h.`],
    ["Commuters", `LTA DataMall bus and MRT taps, weekday average, ${d.passenger_month}.`],
    ["Live weather", "NEA real-time readings via data.gov.sg (nearest station)."],
    ["Carbon", `${CO2_SOURCE} ${CAR_SOURCE}`],
    ["Coastline", "URA Master Plan 2019 Region Boundary (No Sea), Singapore Open Data Licence."],
  ];
  return (
    <details className="sources-accordion">
      <summary>Data Sources &amp; Methodology</summary>
      <dl className="method-list">
        {notes.map(([k, v]) => (
          <div key={k} className="method-item">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
