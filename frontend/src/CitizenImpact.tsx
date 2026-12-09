import type { Square } from "./types";
import type { Combined, Option } from "./impact";
import { AIRFLOW_LABEL, breezeWith, type Airflow } from "./airflow";
import { commuters, degC } from "./format";
import { InfoTip } from "./InfoTip";
import { heatLabel, hourLabel, walkWhen, type TimeOfDay } from "./timeOfDay";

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

/** One plain-English line on who benefits, from the zone's commuter and resident profile. */
function communityNote(s: Square, before: Comfort, after: Comfort, time: TimeOfDay): string {
  const who = s.foot_traffic >= 50 ? `${commuters(s.foot_traffic)} daily commuters, students walking home and elderly residents` : "the people who live and work here";
  const when = walkWhen(time);
  if (after === "comfortable" && before !== "comfortable") return `Helps ${who} walk safely ${when}.`;
  if (after === "comfortable") return `Already comfortable for ${who}; protecting its trees keeps it that way.`;
  if (RANK[after] > RANK[before]) return `Makes the walk cooler for ${who}, though it is still warm; more shade would finish the job.`;
  return `${who.charAt(0).toUpperCase()}${who.slice(1)} still face a hot walk here ${when}; tick actions above to add shade.`;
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

  return (
    <section className="details-section citizen">
      <h3>
        Everyday Citizen Impact
        <InfoTip label="About Everyday Citizen Impact">
          Shade is the share of the zone's land under tree shade (satellite tree cover), a stand-in for shade along
          walkways; Street Trees and Open Ground Trees add to it. Comfort uses the zone's estimated heat at the time chosen on the map: over
          33°C is High Heat Exposure, 32–33°C Moderate Warmth, 32°C or cooler Shaded &amp; Comfortable. Feels Like adds the
          breeze: near the coast or open water up to 1.2°C cooler, inland 0.3 to 0.6°C, none where dense buildings block the
          air (an estimate from geography and building cover). Commuters are weekday bus and MRT taps (LTA).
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
      {airflow && <FeelsLike airflow={airflow} on={on} heat={combined.tmaxAfter} />}
      <div className="citizen-row">
        <div className="citizen-head">
          <span>Walk Comfort Status</span>
          <span className={`comfort-badge comfort-${after}`}>{COMFORT_LABEL[after]}</span>
        </div>
        <div className="muted tiny">
          {hourLabel(time)} · {heatLabel(time)}
          {before !== after && ` · Today: ${COMFORT_LABEL[before]}`}
        </div>
      </div>
      <p className="citizen-note">{communityNote(s, before, after, time)}</p>
    </section>
  );
}

/** Air temperature with the breeze added: "33.4°C (Feels like 32.5°C · Good Sea Breeze)". */
function FeelsLike({ airflow, on, heat }: { airflow: Airflow; on: Set<Option>; heat: number }) {
  const { bonus, easing } = breezeWith(airflow, on);
  const feels = heat + bonus;
  const note =
    airflow.level === "blocked"
      ? easing
        ? `Your green corridors let a little more air through (${Math.abs(bonus).toFixed(1)}°C cooler).`
        : "Dense buildings block the breeze, so heat lingers. Tree corridors would ease it a little."
      : airflow.level === "good"
        ? "Breeze off the water takes the edge off the heat."
        : "Some breeze gets through between buildings.";
  return (
    <div className="citizen-row">
      <div className="citizen-head">
        <span>Feels Like</span>
        <span className="feels">
          <b>{degC(heat)}</b>{" "}
          <span className="muted">
            (Feels like <b className="feels-val">{degC(feels)}</b> · {AIRFLOW_LABEL[airflow.level]}
            {easing ? ", easing" : ""})
          </span>
        </span>
      </div>
      <div className="muted tiny">{note}</div>
    </div>
  );
}
