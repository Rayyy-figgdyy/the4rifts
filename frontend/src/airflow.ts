import type { Square } from "./types";
import type { Option } from "./impact";

/**
 * Wind and airflow, estimated from geography and building density (a simple rule, not a wind model):
 *  - Good Sea Breeze: the zone is cut by the coastline (under 95% land), has 20% or more open water (sea, reservoir), or
 *    borders the sea on any side (a neighbouring square that is mostly sea or off the grid). Feels 0.8 to 1.2°C cooler,
 *    more where buildings cover less of the land.
 *  - Moderate Breeze: inland with building cover under 22%. Feels 0.3 to 0.6°C cooler, more where it is more open.
 *  - Blocked Airflow: inland with building cover of 22% or more (about the densest third of inland zones). No breeze
 *    relief, so heat lingers. Ticking Street Trees or Open Ground Trees there opens green corridors that ease it slightly
 *    (0.2°C).
 */
export type AirflowLevel = "good" | "moderate" | "blocked";

export interface Airflow {
  level: AirflowLevel;
  /** Feels-like change from the breeze, °C (0 or negative). */
  bonus: number;
  /** Why: near the coast / open water, or how built up it is. */
  why: string;
}

export const AIRFLOW_LABEL: Record<AirflowLevel, string> = {
  good: "Good Sea Breeze",
  moderate: "Moderate Breeze",
  blocked: "Blocked Airflow",
};

/** Building cover (% of land) from which an inland zone counts as blocked. */
const DENSE = 22;
/** Extra relief in a blocked zone once tree corridors are ticked, °C. */
export const CORRIDOR_RELIEF = -0.2;

const gridOf = (id: string) => {
  const m = id.match(/^E(\d+)-N(\d+)$/);
  return m ? { e: Number(m[1]), n: Number(m[2]) } : null;
};

/** Airflow for every square, from its own land and water and its four neighbours. */
export function airflowByZone(squares: Square[]): Map<string, Airflow> {
  const byId = new Map(squares.map((s) => [s.id, s]));
  const out = new Map<string, Airflow>();
  for (const s of squares) {
    const g = gridOf(s.id);
    const seaNext =
      !!g &&
      [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([de, dn]) => {
        const q = byId.get(`E${g.e + de}-N${g.n + dn}`);
        return !q || q.land < 0.7;
      });
    const coastal = s.land < 0.95 || seaNext;
    const water = s.water >= 20;
    const built = Math.max(0, s.buildings);
    if (coastal || water) {
      const open = 1 - Math.min(built, 30) / 30;
      out.set(s.id, {
        level: "good",
        bonus: -(0.8 + 0.4 * open),
        why: `${coastal ? "Near the coast" : "Next to open water"}; buildings cover ${built.toFixed(0)}% of the land`,
      });
    } else if (built < DENSE) {
      const open = 1 - built / DENSE;
      out.set(s.id, { level: "moderate", bonus: -(0.3 + 0.3 * open), why: `Inland; buildings cover ${built.toFixed(0)}% of the land, leaving room for air to move` });
    } else {
      out.set(s.id, { level: "blocked", bonus: 0, why: `Inland and built up: buildings cover ${built.toFixed(0)}% of the land and block the breeze` });
    }
  }
  return out;
}

/** Tree actions that open green corridors for air to move through. */
const CORRIDOR: Option[] = ["street_trees", "open_ground_trees"];

/** Breeze relief with the ticked actions: blocked zones ease slightly once tree corridors are ticked. */
export function breezeWith(a: Airflow, on: Set<Option>): { bonus: number; easing: boolean } {
  const easing = a.level === "blocked" && CORRIDOR.some((o) => on.has(o));
  return { bonus: a.bonus + (easing ? CORRIDOR_RELIEF : 0), easing };
}
