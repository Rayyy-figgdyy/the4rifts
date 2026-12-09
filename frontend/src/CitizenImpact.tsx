import type { Square } from "./types";
import type { Combined } from "./impact";
import { commuters } from "./format";
import { InfoTip } from "./InfoTip";
import { HEAT_LABEL, TIMES, type TimeOfDay } from "./timeOfDay";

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
  const when = time === "morning" ? "on their morning walk" : time === "night" ? "on the walk home tonight" : "during peak afternoon heat";
  if (after === "comfortable" && before !== "comfortable") return `Helps ${who} walk safely ${when}.`;
  if (after === "comfortable") return `Already comfortable for ${who}; protecting its trees keeps it that way.`;
  if (RANK[after] > RANK[before]) return `Makes the walk cooler for ${who}, though it is still warm; more shade would finish the job.`;
  return `${who.charAt(0).toUpperCase()}${who.slice(1)} still face a hot walk here ${when}; tick actions above to add shade.`;
}

/**
 * Everyday Citizen Impact: the zone's heat and shade turned into what a walk feels like. It follows the ticked actions
 * live: shade grows with the tree canopy they add, and the comfort badge uses the zone's projected heat at the chosen time of day.
 */
export function CitizenImpact({ s, combined, time }: { s: Square; combined: Combined; time: TimeOfDay }) {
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
        <InfoTip label="About everyday citizen impact">
          Shade is the share of the zone's land under tree shade (satellite tree cover), a stand-in for shade along
          walkways; street trees and trees on open ground add to it. Comfort uses the zone's estimated heat at the time chosen on the map: over
          33°C is High Heat Exposure, 32–33°C Moderate Warmth, 32°C or cooler Shaded &amp; Comfortable. Commuters are weekday
          bus and MRT taps (LTA).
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
      <div className="citizen-row">
        <div className="citizen-head">
          <span>Walk Comfort Status</span>
          <span className={`comfort-badge comfort-${after}`}>{COMFORT_LABEL[after]}</span>
        </div>
        <div className="muted tiny">
          {TIMES.find((t) => t.id === time)?.label} · {HEAT_LABEL[time]}
          {before !== after && ` · Today: ${COMFORT_LABEL[before]}`}
        </div>
      </div>
      <p className="citizen-note">{communityNote(s, before, after, time)}</p>
    </section>
  );
}
