import { useId, useMemo } from "react";
import type { Square } from "./types";
import { CO2_SOURCE, co2PerYear, cooling, optionName, type Combined, type Option } from "./impact";
import { InfoTip } from "./InfoTip";
import { degC } from "./format";
import { HEAT_LABEL, timeOffset, type TimeOfDay } from "./timeOfDay";

/* Both charts are plain SVG / CSS, so they add no dependency and scale with the drawer's width. */

const OPTION_COLOURS: Record<Option, string> = {
  street_trees: "#2f6b3a",
  open_ground_trees: "#8fcf6b",
  rooftop_gardens: "#5b8def",
};

/* ------------------------------------------------------------------ Greenery vs heat scatter */

const W = 360;
const H = 250;
const M = { l: 40, r: 12, t: 12, b: 36 };
const GREEN_GOAL = 50;
const HEAT_GOAL = 32;

interface ScatterProps {
  /** Every square on the map; offshore islands are left out of the plot. */
  squares: Square[];
  /** The open zone. */
  s: Square;
  /** The open zone with its ticked actions; the green dot appears when they change it. */
  combined: Combined;
  /** Time of day: every dot moves with it, like the open zone. */
  time: TimeOfDay;
}

/**
 * Every mainland zone as a muted dot (green cover across, afternoon heat up), dashed lines at the two goals, the open
 * zone in red, and, when ticked actions change it, a green dot it moves to. The bottom-right corner meets both goals.
 */
export function GreenHeatScatter({ squares, s, combined, time }: ScatterProps) {
  const arrowId = `arrow-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  // Each mainland zone with its estimated heat at the chosen time (the 2 PM peak is the data's own value).
  const mainland = useMemo(
    () => squares.filter((q) => !q.offshore).map((q) => ({ id: q.id, green: q.green, t: q.tmax + timeOffset(q.green, time, false) })),
    [squares, time],
  );
  const [lo, hi] = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    for (const q of mainland) {
      min = Math.min(min, q.t);
      max = Math.max(max, q.t);
    }
    if (!Number.isFinite(min)) return [HEAT_GOAL - 3, HEAT_GOAL + 3];
    return [Math.floor(Math.min(min, HEAT_GOAL) - 0.2), Math.ceil(Math.max(max, HEAT_GOAL) + 0.2)];
  }, [mainland]);

  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  const x = (green: number) => M.l + (clamp(green, 0, 100) / 100) * (W - M.l - M.r);
  const y = (t: number) => M.t + (1 - (clamp(t, lo, hi) - lo) / (hi - lo)) * (H - M.t - M.b);

  const dots = useMemo(
    () => mainland.map((q) => <circle key={q.id} cx={x(q.green)} cy={y(q.t)} r={1.7} />),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mainland, lo, hi],
  );

  const moved = Math.abs(combined.tmaxAfter - s.tmax) > 0.005 || Math.abs(combined.greenAfter - s.green) > 0.05;
  const from = { x: x(s.green), y: y(s.tmax) };
  const to = { x: x(combined.greenAfter), y: y(combined.tmaxAfter) };
  // Stop the arrow at the edge of the green dot, so its head stays visible.
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const tip = { x: to.x - ((to.x - from.x) / len) * 7, y: to.y - ((to.y - from.y) / len) * 7 };

  const step = hi - lo > 6 ? 2 : 1;
  const yTicks: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) yTicks.push(t);

  const caption = moved
    ? `Your actions move this zone from ${degC(s.tmax)}, ${s.green.toFixed(0)}% green to ${degC(combined.tmaxAfter)}, ${combined.greenAfter.toFixed(0)}% green.`
    : "Each dot is a 1 km² zone; the green corner meets both goals. Tick actions to see this zone move.";

  return (
    <section className="details-section chart">
      <h3>
        Greenery vs. Heat
        <InfoTip label="About this chart">
          Green cover is the share of land that is green in satellite images; heat is our estimate of the
          daily high at the time set on the map (2 PM peak by default). Mainland zones only; offshore islands are left out. Dashed lines mark the 50% green and 32°C
          goals.
        </InfoTip>
      </h3>
      <svg
        className="scatter"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Scatter plot of green cover against heat for every mainland zone. This zone: ${s.green.toFixed(0)}% green, ${degC(s.tmax)}.${moved ? ` With your actions: ${combined.greenAfter.toFixed(0)}% green, ${degC(combined.tmaxAfter)}.` : ""}`}
      >
        <defs>
          <marker id={arrowId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill="#1b7a2a" />
          </marker>
        </defs>
        {/* Healthy corner: at least 50% green and 32°C or cooler. */}
        <rect x={x(GREEN_GOAL)} y={y(HEAT_GOAL)} width={x(100) - x(GREEN_GOAL)} height={y(lo) - y(HEAT_GOAL)} fill="#4dac26" opacity={0.12} />
        <text x={x(100) - 4} y={y(lo) - 5} textAnchor="end" className="scatter-note">
          Healthy
        </text>
        {/* Axes and ticks */}
        <line x1={M.l} y1={y(lo)} x2={W - M.r} y2={y(lo)} className="scatter-axis" />
        <line x1={M.l} y1={M.t} x2={M.l} y2={y(lo)} className="scatter-axis" />
        {[0, 25, 50, 75, 100].map((g) => (
          <text key={g} x={x(g)} y={y(lo) + 13} textAnchor="middle" className="scatter-tick">
            {g}%
          </text>
        ))}
        {yTicks.map((t) => (
          <text key={t} x={M.l - 5} y={y(t) + 3} textAnchor="end" className="scatter-tick">
            {t}°
          </text>
        ))}
        <text x={(M.l + W - M.r) / 2} y={H - 4} textAnchor="middle" className="scatter-label">
          Green cover
        </text>
        <text transform={`translate(10 ${(M.t + y(lo)) / 2}) rotate(-90)`} textAnchor="middle" className="scatter-label">
          {HEAT_LABEL[time]}
        </text>
        {/* Goals */}
        <line x1={x(GREEN_GOAL)} y1={M.t} x2={x(GREEN_GOAL)} y2={y(lo)} className="scatter-goal" />
        <line x1={M.l} y1={y(HEAT_GOAL)} x2={W - M.r} y2={y(HEAT_GOAL)} className="scatter-goal" />
        <text x={x(GREEN_GOAL) + 3} y={M.t + 9} className="scatter-note">
          50% goal
        </text>
        <text x={W - M.r - 2} y={y(HEAT_GOAL) - 4} textAnchor="end" className="scatter-note">
          32°C goal
        </text>
        {/* Every mainland zone */}
        <g className="scatter-dots">{dots}</g>
        {/* This zone, and where its ticked actions take it */}
        {moved && (
          <line x1={from.x} y1={from.y} x2={tip.x} y2={tip.y} stroke="#1b7a2a" strokeWidth={1.8} markerEnd={`url(#${arrowId})`} />
        )}
        <circle cx={from.x} cy={from.y} r={5.5} fill="#e8590c" stroke="#fff" strokeWidth={1.5}>
          <title>{`This zone now: ${s.green.toFixed(0)}% green, ${degC(s.tmax)}`}</title>
        </circle>
        {moved && (
          <circle cx={to.x} cy={to.y} r={5.5} fill="#4dac26" stroke="#fff" strokeWidth={1.5}>
            <title>{`With your actions: ${combined.greenAfter.toFixed(0)}% green, ${degC(combined.tmaxAfter)}`}</title>
          </circle>
        )}
      </svg>
      <div className="chart-legend">
        <span>
          <i style={{ background: "#94a3b8" }} /> Other zones
        </span>
        <span>
          <i style={{ background: "#e8590c" }} /> This zone now
        </span>
        {moved && (
          <span>
            <i style={{ background: "#4dac26" }} /> With your actions
          </span>
        )}
      </div>
      <p className="muted small chart-caption">{caption}</p>
    </section>
  );
}

/* ------------------------------------------------------------------ Cooling and carbon breakdown */

interface BreakdownProps {
  s: Square;
  /** The actions ticked in the Action Plan tab. */
  on: Set<Option>;
  combined: Combined;
}

/**
 * One stacked bar for cooling (°C) and one for carbon (tonnes of CO₂ a year), split by the ticked actions. The cooling bar
 * is drawn against the cooling this zone needs to reach 32°C. Single actions use the model's own numbers; with several
 * ticked, cooling is scaled so the parts add up to the combined estimate (as in the plan total).
 */
export function ImpactBreakdown({ s, on, combined }: BreakdownProps) {
  const picked = s.recs.filter((r) => on.has(r.option));
  const sumAir = picked.reduce((t, r) => t + r.air, 0);
  const k = sumAir === 0 ? 1 : combined.air / sumAir;
  const parts = picked.map((r) => ({ option: r.option, cool: Math.abs(r.air * k), carbon: co2PerYear(s, r.canopy) }));
  const totalCool = parts.reduce((t, p) => t + p.cool, 0);
  const totalCarbon = parts.reduce((t, p) => t + p.carbon, 0);
  const need = s.temp_gap > 0 ? s.temp_gap : 0;
  const scale = Math.max(totalCool, need, 0.01);

  const heading = (
    <h3>
      What Each Action Adds
      <InfoTip label="About this breakdown">
        Cooling is the estimated drop in afternoon heat from our cooling model, averaged over the zone; with several actions
        ticked it is shared out so the parts add up to the plan total. {CO2_SOURCE}
      </InfoTip>
    </h3>
  );

  if (!s.recs.length || picked.length === 0) {
    return (
      <section className="details-section chart">
        {heading}
        <p className="muted small chart-caption">
          {s.recs.length ? "Tick actions in the Action Plan tab to see what each one adds." : "No new greenery fits in this zone, so there is nothing to add."}
        </p>
      </section>
    );
  }

  return (
    <section className="details-section chart">
      {heading}
      <div className="bar-row">
        <div className="bar-head">
          <span>Cooler by</span>
          <b>{cooling(totalCool)}</b>
          <span className="muted tiny">{need > 0 ? `of ${cooling(need)} needed for 32°C` : "already 32°C or cooler"}</span>
        </div>
        <div className="stack" role="img" aria-label={`Cooling by action: ${parts.map((p) => `${optionName(p.option)} ${cooling(p.cool)}`).join(", ")}`}>
          {parts.map((p) => (
            <span key={p.option} style={{ width: `${(p.cool / scale) * 100}%`, background: OPTION_COLOURS[p.option] }} />
          ))}
          {need > 0 && <em className="stack-goal" style={{ left: `${(need / scale) * 100}%` }} title="Cooling needed to reach 32°C" />}
        </div>
      </div>
      <div className="bar-row">
        <div className="bar-head">
          <span>Carbon captured</span>
          <b>+{totalCarbon.toFixed(0)} t CO₂/yr</b>
          <span className="muted tiny">from new tree shade</span>
        </div>
        <div className="stack" role="img" aria-label={`Carbon by action: ${parts.map((p) => `${optionName(p.option)} ${p.carbon.toFixed(0)} tonnes`).join(", ")}`}>
          {totalCarbon > 0 ? (
            parts.map((p) => <span key={p.option} style={{ width: `${(p.carbon / totalCarbon) * 100}%`, background: OPTION_COLOURS[p.option] }} />)
          ) : (
            <span className="stack-empty" />
          )}
        </div>
      </div>
      <ul className="bar-legend">
        {parts.map((p) => (
          <li key={p.option}>
            <i style={{ background: OPTION_COLOURS[p.option] }} />
            <span className="bar-name">{optionName(p.option)}</span>
            <span className="muted">
              {cooling(p.cool)} cooler · {p.carbon > 0 ? `+${p.carbon.toFixed(0)} t CO₂/yr` : "no carbon"}
            </span>
          </li>
        ))}
      </ul>
      <p className="muted small chart-caption">Each colour is an action you ticked: how much cooler it makes this zone and how much CO₂ its new trees capture a year.</p>
    </section>
  );
}
