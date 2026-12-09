import type { Square } from "./types";
import type { Combined, Option } from "./impact";
import { AIRFLOW_LABEL, breezeWith, type Airflow } from "./airflow";
import { commuters, degC } from "./format";
import { InfoTip } from "./InfoTip";
import { heatLabel, hourLabel, type TimeOfDay } from "./timeOfDay";

/** How comfortable a walk is, from the zone's estimated heat at the chosen time of day. */
export type Comfort = "high" | "moderate" | "comfortable";

/** Over 33°C: High Heat Exposure. 32–33°C: Moderate Warmth. 32°C or cooler: Shaded & Comfortable. */
export function comfortOf(tmax: number): Comfort {
  return tmax > 33 ? "high" : tmax > 32 ? "moderate" : "comfortable";
}

const COMFORT_LABEL: Record<Comfort, string> = {
  high: "High Heat Exposure",
  moderate: "Moderate Warmth",
  comfortable: "Shaded & Comfortable",
};
const RANK: Record<Comfort, number> = { high: 0, moderate: 1, comfortable: 2 };

/** One short line (under 14 words) on who benefits, from the zone's commuter profile. */
function communityNote(s: Square, before: Comfort, after: Comfort): string {
  const busy = s.foot_traffic >= 50;
  const who = busy ? `${commuters(s.foot_traffic)} daily commuters` : "residents here";
  if (after === "comfortable" && before !== "comfortable")
    return busy ? `Cooler walk for ${who}, students and elderly residents.` : "Cooler, safer walk for residents here.";
  if (after === "comfortable") return `Already comfortable for ${who}; protect its trees.`;
  if (RANK[after] > RANK[before]) return `Cooler, but still warm for ${who}; add more shade.`;
  return `Still a hot walk for ${who}; tick actions to add shade.`;
}

/** The breeze line for the info tip: why this zone has its rating, and what the ticked actions change. */
function breezeTip(airflow: Airflow, easing: boolean): string {
  const base = `This zone: ${AIRFLOW_LABEL[airflow.level]}. ${airflow.why}.`;
  if (airflow.level !== "blocked") return base;
  return easing
    ? `${base} Your green corridors let a little more air through (0.2°C cooler).`
    : `${base} Ticking Street Trees or Open Ground Trees opens green corridors that ease it a little.`;
}

/**
 * Everyday Citizen Impact: the zone's heat and shade turned into what a walk feels like. It follows the ticked actions
 * live: shade grows with the tree canopy they add, and the comfort badge uses the zone's projected heat at the chosen time of day.
 */
export function CitizenImpact({ s, combined, time, airflow, on }: { s: Square; combined: Combined; time: TimeOfDay; airflow?: Airflow; on: Set<Option> }) {
  // Tree shade stands in for shade along walkways: street trees and trees on open ground add it, rooftop gardens don't.
  const today = Math.min(100, Math.max(0, s.canopy));
  const shade = Math.min(100, today + Math.max(0, combined.canopyAdded));
  const gained = shade - today;
  const before = comfortOf(s.tmax);
  const after = comfortOf(combined.tmaxAfter);
  const breeze = airflow ? breezeWith(airflow, on) : { bonus: 0, easing: false };

  return (
    <section className="details-section citizen">
      <h3>
        Everyday Citizen Impact
        <InfoTip label="About Everyday Citizen Impact">
          Shade is the share of the zone's land under tree shade (satellite tree cover), a stand-in for shade along
          walkways; Street Trees and Open Ground Trees add to it. Comfort uses the zone's estimated heat at the time chosen on the map: over
          33°C is High Heat Exposure, 32–33°C Moderate Warmth, 32°C or cooler Shaded &amp; Comfortable. Feels Like adds the
          breeze: near the coast or open water up to 1.2°C cooler, inland 0.3 to 0.6°C, none where dense buildings block the
          air (an estimate from geography and building cover). {airflow && breezeTip(airflow, breeze.easing)} Commuters are
          weekday bus and MRT taps (LTA).
        </InfoTip>
      </h3>
      <div className="citizen-row">
        <div className="citizen-head">
          <span>Walkway Shade Coverage</span>
          <b>{shade.toFixed(0)}%</b>
        </div>
        <div className="shade-bar" role="img" aria-label={`Walkway shade coverage ${shade.toFixed(0)} percent, from ${today.toFixed(0)} percent today`}>
          <span className="shade-now" style={{ width: `${today}%` }} />
          <span className="shade-added" style={{ width: `${gained}%` }} />
        </div>
        <div className="muted tiny">{gained >= 0.5 ? `Up from ${today.toFixed(0)}% today` : `${today.toFixed(0)}% today`}</div>
      </div>
      {airflow && (
        <div className="citizen-row">
          <div className="citizen-head">
            <span>Feels Like</span>
            <span className="citizen-value" title={`Air ${degC(combined.tmaxAfter)} with the breeze`}>
              <b>{degC(combined.tmaxAfter + breeze.bonus)}</b>
              <span className={`breeze-pill breeze-${airflow.level}`}>
                {AIRFLOW_LABEL[airflow.level]}
                {breeze.easing ? ", Easing" : ""}
              </span>
            </span>
          </div>
        </div>
      )}
      <div className="citizen-row">
        <div className="citizen-head">
          <span>Walk Comfort Status</span>
          <span className={`comfort-badge comfort-${after}`}>{COMFORT_LABEL[after]}</span>
        </div>
        <div className="muted tiny one-line">
          {hourLabel(time)} · {before !== after ? `Up from ${COMFORT_LABEL[before]}` : heatLabel(time)}
        </div>
      </div>
      <p className="citizen-note">{communityNote(s, before, after)}</p>
    </section>
  );
}

