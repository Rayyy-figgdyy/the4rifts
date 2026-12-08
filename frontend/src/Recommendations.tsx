import type { Recommendation, Square } from "./types";
import { degC, pct } from "./format";

const OPTIONS: Record<Recommendation["option"], { title: string; how: string }> = {
  street_trees: {
    title: "Street trees",
    how: "Shade along both sides of main roads and one side of minor roads (12 m / 6 m of canopy per km), less where roads are already shaded.",
  },
  open_ground_trees: {
    title: "Trees on open ground",
    how: "Plant trees on half the square's open grass and bare ground, leaving the rest for fields and paths. Trees on existing grass don't raise greenery %, but they cool.",
  },
  rooftop_gardens: {
    title: "Rooftop gardens",
    how: "Green 30% of the roof area. Counts towards the 50% target; cooling seen from above is small, and the model misses the cooling inside the building.",
  },
};

export function Recommendations({ s }: { s: Square }) {
  if (!s.recs.length) {
    return (
      <section className="details-section">
        <h3>Recommendations</h3>
        <p className="small">{s.rec_summary}</p>
      </section>
    );
  }
  return (
    <section className="details-section">
      <h3>Recommendations</h3>
      <p className="rec-summary">{s.rec_summary}</p>
      <ol className="recs">
        {s.recs.map((r) => (
          <li key={r.option}>
            <div className="rec-head">
              <b>{OPTIONS[r.option].title}</b>
              <span className="rec-cool">
                {Math.abs(r.air) < 0.01 ? (
                  <span className="muted small">under 0.01°C</span>
                ) : (
                  <>
                    {r.air.toFixed(2)}°C<span className="muted small"> (to {r.air_upper.toFixed(2)})</span>
                  </>
                )}
              </span>
            </div>
            <div className="small">
              {r.green > 0 && <>+{r.green.toFixed(1)} pts greenery</>}
              {r.green > 0 && r.canopy > 0 && " · "}
              {r.canopy > 0 && <>+{r.canopy.toFixed(1)} pts tree canopy</>}
            </div>
            <div className="muted tiny">{OPTIONS[r.option].how}</div>
          </li>
        ))}
        <li className="rec-static">
          <div className="rec-head">
            <b>Green walls</b>
            <span className="muted small">not estimated</span>
          </div>
          <div className="muted tiny">
            Count towards greenery, but satellites can't see them, so the model can't estimate them. Their cooling is
            mostly right next to the wall.
          </div>
        </li>
      </ol>
      <div className="rec-total">
        <div>
          All listed options: <b>{s.rec_all_air.toFixed(2)}°C</b>
        </div>
        <div className="small">
          Greenery {pct(s.green)} to <b className={s.rec_green_after >= 50 ? "ok" : ""}>{pct(s.rec_green_after)}</b> · daily high{" "}
          {degC(s.tmax)} to <b className={s.rec_tmax_after <= 32 ? "ok" : ""}>{degC(s.rec_tmax_after)}</b>
        </div>
      </div>
      <p className="muted tiny">
        Estimates from the Phase 5 cooling model, averaged over the whole 1 km². The amounts that fit are rough
        assumptions, not a site survey.
      </p>
    </section>
  );
}
