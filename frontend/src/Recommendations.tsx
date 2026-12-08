import type { Recommendation, Square } from "./types";
import { degC, pct } from "./format";
import { InfoTip } from "./InfoTip";
import { actionLabel, carsText, co2PerYear, cooling, optionName, type Combined, type Option } from "./impact";

const HOW: Record<Recommendation["option"], string> = {
  street_trees:
    "Shade along both sides of main roads and one side of minor roads (12 m / 6 m of canopy per km), less where roads are already shaded.",
  open_ground_trees:
    "Plant trees on half the square's open grass and bare ground, leaving the rest for fields and paths. Trees on existing grass don't raise greenery %, but they cool.",
  rooftop_gardens:
    "Green 30% of the roof area. Counts towards the 50% target; cooling seen from above is small, and the model misses the cooling inside the building.",
};


interface Props {
  s: Square;
  on: Set<Option>;
  onToggle: (o: Option) => void;
  combined: Combined;
}

export function Recommendations({ s, on, onToggle, combined }: Props) {
  if (!s.recs.length) {
    return (
      <section className="details-section">
        <h3>Recommendations</h3>
        <p className="small">{s.rec_summary}</p>
      </section>
    );
  }
  const top = s.recs[0];
  const co2Added = co2PerYear(s, combined.canopyAdded);
  return (
    <section className="details-section">
      <h3>
        Recommendations
        <InfoTip>
          Estimates from the Phase 5 cooling model, averaged over the whole 1 km². The amounts that fit are rough
          assumptions, not a site survey. Ranked by estimated cooling.
        </InfoTip>
      </h3>
      <div className="top-action">
        <span className="top-action-label">Top action</span>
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
                  {r.green > 0 && `+${r.green.toFixed(1)}% green cover`}
                  {r.green > 0 && r.canopy > 0 && " · "}
                  {r.canopy > 0 && `+${r.canopy.toFixed(1)}% tree shade`}
                </span>
              </span>
              <span className="rec-cool">{cooling(r.air)}</span>
            </label>
            <InfoTip label={`How ${optionName(r.option).toLowerCase()} is estimated`}>
              {HOW[r.option]} Upper estimate: {r.air_upper.toFixed(2)}°C.
            </InfoTip>
          </li>
        ))}
        <li>
          <label className="rec-row rec-row-off">
            <input type="checkbox" disabled />
            <span className="rec-rank">–</span>
            <span className="rec-name">Green walls</span>
            <span className="rec-cool muted">not estimated</span>
          </label>
          <InfoTip label="Why green walls aren't estimated">
            Count towards greenery, but satellites can't see them, so the model can't estimate them. Their cooling is
            mostly right next to the wall.
          </InfoTip>
        </li>
      </ul>

      <div className="rec-total" aria-live="polite">
        <div className="rec-total-head">
          Your selected plan
          <span className="rec-total-count">
            {on.size === 0 ? "nothing ticked" : `${on.size} of ${s.recs.length} actions`}
          </span>
          {combined.approximate && (
            <InfoTip label="About this combination">
              The model was run for each option alone and for all together. Other combinations are scaled from those
              runs, so they're approximate.
            </InfoTip>
          )}
        </div>
        <div className="rec-total-grid">
          <div>
            <span>Greenery</span>
            <b className={combined.greenAfter >= 50 ? "ok" : ""}>{pct(combined.greenAfter)}</b>
            <small>from {pct(s.green)}</small>
          </div>
          <div>
            <span>Daily high</span>
            <b className={combined.tmaxAfter <= 32 ? "ok" : ""}>{degC(combined.tmaxAfter)}</b>
            <small>{combined.air === 0 ? `from ${degC(s.tmax)}` : `${combined.air.toFixed(2)}°C`}</small>
          </div>
          <div>
            <span>Carbon absorbed</span>
            <b>+{co2Added.toFixed(0)} t/yr</b>
            <small>{co2Added > 0 ? carsText(co2Added).replace(" off the road", "") : "new trees"}</small>
          </div>
        </div>
      </div>
    </section>
  );
}
