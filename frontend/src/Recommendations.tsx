import type { Recommendation, Square } from "./types";
import { degC, pct } from "./format";
import { InfoTip } from "./InfoTip";
import { StepHeading } from "./StepHeading";
import { CheckIcon } from "./icons";
import { actionLabel, carsText, co2PerYear, cooling, optionName, type Combined, type Option } from "./impact";

const HOW: Record<Recommendation["option"], string> = {
  street_trees:
    "Shade along both sides of main roads and one side of minor roads (12 m / 6 m of tree shade per km), less where roads are already shaded.",
  open_ground_trees:
    "Plant trees on half the zone's open grass and bare ground, leaving the rest for fields and paths. Trees on existing grass don't raise green cover %, but they cool.",
  rooftop_gardens:
    "Green 30% of the zone's roof space. Counts towards the 50% target; cooling seen from above is small, and the model misses the cooling inside the building.",
};

/**
 * How hard each action is to deliver, for planners. Trees on open ground: public land, no utilities or
 * owners to work around. Street trees: roadside space, underground services and traffic management.
 * Rooftop gardens: many building owners, structural load checks and waterproofing.
 */
const EFFORT: Record<Recommendation["option"], { tag: string; tone: "easy" | "mid" | "hard"; why: string }> = {
  open_ground_trees: { tag: "Quick Win", tone: "easy", why: "Public open land, no utilities or owners to work around." },
  street_trees: { tag: "Moderate", tone: "mid", why: "Needs roadside planting space clear of underground services, and traffic management while planting." },
  rooftop_gardens: { tag: "High Effort", tone: "hard", why: "Involves many building owners, structural load checks and waterproofing." },
};

/** "Adds +6.4% shade & greenery", "Adds +2.7% shade, +0.2% greenery" or "Adds +8.9% greenery". */
function gainText(green: number, shade: number): string {
  const f = (v: number) => `+${v.toFixed(1)}%`;
  if (green > 0 && shade > 0 && Math.abs(green - shade) < 0.05) return `Adds ${f(shade)} shade & greenery`;
  const parts = [shade > 0 && `${f(shade)} shade`, green > 0 && `${f(green)} greenery`].filter(Boolean);
  return parts.length ? `Adds ${parts.join(", ")}` : "Cools without adding greenery";
}

interface Props {
  s: Square;
  on: Set<Option>;
  onToggle: (o: Option) => void;
  combined: Combined;
}

export function ActionChecklist({ s, on, onToggle }: Omit<Props, "combined">) {
  if (!s.recs.length) {
    return (
      <section className="details-section">
        <StepHeading n={2}>Action Checklist</StepHeading>
        <p className="small">{s.rec_summary}</p>
      </section>
    );
  }
  const top = s.recs[0];
  return (
    <section className="details-section">
      <StepHeading
        n={2}
        tip="Tick the actions to include in your plan. Cooling estimates come from the cooling model, averaged over the whole 1 km² zone; the amounts that fit are rough assumptions, not a site survey. Ranked by estimated cooling. Green walls also add greenery, but satellites can't see them, so they aren't estimated."
      >
        Action Checklist
      </StepHeading>
      <div className="top-action">
        <span className="top-action-label">Top Action</span>
        {actionLabel(s, top.option)} <b>({cooling(top.air)})</b>
      </div>

      <ul className="rec-rows">
        {s.recs.map((r, i) => (
          <li key={r.option}>
            <label className="rec-row">
              <input type="checkbox" checked={on.has(r.option)} onChange={() => onToggle(r.option)} />
              <span className="rec-rank">{i + 1}</span>
              <span className="rec-name">
                {optionName(r.option)}
                <span className="rec-gain">
                  <span className={`effort effort-${EFFORT[r.option].tone}`} title={EFFORT[r.option].why}>
                    {EFFORT[r.option].tag}
                  </span>
                  {gainText(r.green, r.canopy)}
                </span>
              </span>
              <span className="rec-cool">{cooling(r.air)}</span>
            </label>
            <InfoTip label={`How ${optionName(r.option)} is estimated`}>
              {HOW[r.option]} Upper estimate: {r.air_upper.toFixed(2)}°C. Effort: {EFFORT[r.option].tag.toLowerCase()}, since{" "}
              {EFFORT[r.option].why.charAt(0).toLowerCase() + EFFORT[r.option].why.slice(1)}
            </InfoTip>
          </li>
        ))}
      </ul>

    </section>
  );
}

/** "Your selected plan": live totals for the ticked actions; green with a badge once it meets a target. */
export function PlanCard({ s, on, combined, heatLabel = "Afternoon heat" }: Omit<Props, "onToggle"> & { heatLabel?: string }) {
  if (!s.recs.length) return null;
  const co2Added = co2PerYear(s, combined.canopyAdded);
  const heatMet = combined.tmaxAfter <= 32;
  const greenMet = combined.greenAfter >= 50;
  const met = heatMet && greenMet ? "Both Targets Met" : heatMet ? "Target Met: ≤32°C" : greenMet ? "Target Met: 50% Green" : "";
  return (
    <div className={`rec-total${met ? " met" : ""}`} aria-live="polite">
      <div className="rec-total-head">
        Your Selected Plan
        <span className="rec-total-count">
          {on.size === 0 ? "nothing ticked" : `${on.size} of ${s.recs.length} actions`}
        </span>
        {met && (
          <span className="met-badge">
            <CheckIcon size={10} /> {met}
          </span>
        )}
        {combined.approximate && (
          <InfoTip label="About this combination">
            The model was run for each option alone and for all together. Other combinations are scaled from those
            runs, so they're approximate.
          </InfoTip>
        )}
      </div>
      <div className="rec-total-grid">
        <div>
          <span>Green cover</span>
          <b className={combined.greenAfter >= 50 ? "ok" : ""}>{pct(combined.greenAfter)}</b>
          <small>from {pct(s.green)}</small>
        </div>
        <div>
          <span>{heatLabel}</span>
          <b className={combined.tmaxAfter <= 32 ? "ok" : ""}>{degC(combined.tmaxAfter)}</b>
          <small>{combined.air === 0 ? `from ${degC(s.tmax)}` : `${combined.air.toFixed(2)}°C`}</small>
        </div>
        <div>
          <span>Carbon captured</span>
          <b>+{co2Added.toFixed(0)} t CO₂/yr</b>
          <small>{co2Added > 0 ? carsText(co2Added) : "from new trees"}</small>
        </div>
      </div>
    </div>
  );
}
