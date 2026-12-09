import type { IslandImpact } from "./impact";

interface Props {
  impact: IslandImpact;
  /** true: the map shows the simulated plan ("After"); false: the real data ("Before"). */
  after: boolean;
  onAfter: (after: boolean) => void;
  /** The zone drawer is open, so the bar stays clear of it. */
  drawerOpen: boolean;
}

/** Top of the map: Before / After toggle and the live total, shown while at least one zone has actions ticked. */
export function SimBar({ impact, after, onAfter, drawerOpen }: Props) {
  if (impact.zones === 0) return null;
  return (
    <div className={`sim-bar${drawerOpen ? " with-drawer" : ""}`}>
      <div className="sim-pill sim-toggle" role="group" aria-label="Map view: before or after the simulated actions">
        <button className={after ? "" : "active"} aria-pressed={!after} onClick={() => onAfter(false)}>
          Before
        </button>
        <button className={after ? "active" : ""} aria-pressed={after} onClick={() => onAfter(true)}>
          After
        </button>
      </div>
      <div
        className={`sim-pill sim-summary${after ? "" : " dim"}`}
        aria-live="polite"
        title="Zones you've changed, how many of them now meet both goals (shown green on the map), and the CO₂ their new trees would capture each year."
      >
        Simulated Impact: <b>{impact.zones} {impact.zones === 1 ? "zone" : "zones"} improved</b> · <b>{impact.reachTargets} now healthy</b> ·{" "}
        <b>{impact.carbonT.toFixed(0)} tonnes of CO₂ captured a year</b>
      </div>
    </div>
  );
}
