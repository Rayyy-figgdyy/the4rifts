import type { IslandImpact } from "./impact";

interface Props {
  impact: IslandImpact;
  /** true: the map shows the simulated plan ("After"); false: the real data ("Before"). */
  after: boolean;
  onAfter: (after: boolean) => void;
}

/**
 * Below the time control: one compact pill with the Before / After toggle and the live totals, shown while at least one
 * zone has actions ticked. Clauses that are zero (no zone healthy yet, no carbon) are left out.
 */
export function SimBar({ impact, after, onAfter }: Props) {
  if (impact.zones === 0) return null;
  const carbon = Math.round(impact.carbonT);
  const parts = [
    `${impact.zones} ${impact.zones === 1 ? "zone" : "zones"} improved`,
    impact.reachTargets > 0 ? `${impact.reachTargets} now healthy` : null,
    carbon > 0 ? `${carbon.toLocaleString("en-SG")} t CO₂/yr` : null,
  ].filter((p): p is string => p !== null);
  return (
    <div className="sim-pill sim-combo">
      <div className="sim-toggle" role="group" aria-label="Map view: before or after the simulated actions">
        <button className={after ? "" : "active"} aria-pressed={!after} onClick={() => onAfter(false)}>
          Before
        </button>
        <button className={after ? "active" : ""} aria-pressed={after} onClick={() => onAfter(true)}>
          After
        </button>
      </div>
      <span
        className={`sim-summary-text${after ? "" : " dim"}`}
        aria-live="polite"
        title="Simulated Impact: zones you've changed, how many now meet both goals (green on the map), and the tonnes of CO₂ their new trees would capture each year."
      >
        <span className="sim-label">Simulated Impact: </span>
        {parts.map((p, i) => (
          <span key={p}>
            {i > 0 && <span className="sim-sep"> · </span>}
            <b>{p}</b>
          </span>
        ))}
      </span>
    </div>
  );
}
