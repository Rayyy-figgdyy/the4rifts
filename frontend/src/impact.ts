import type { Recommendation, Square } from "./types";
import { degC } from "./format";

export type Option = Recommendation["option"];

/**
 * CO₂ taken up by tree canopy, tonnes per hectare of canopy per year.
 * Nowak et al. 2013, Environmental Pollution 178: 229–236: urban trees sequester 0.28 kg C per m² of
 * tree cover per year (US average; we found no published per-area rate for Singapore).
 * 0.28 kg C × 44/12 = 1.03 kg CO₂ per m², i.e. 10.3 t CO₂ per ha.
 */
export const CO2_T_PER_HA_CANOPY = (0.28 * 44) / 12 * 10;
export const CO2_SOURCE =
  "Trees only, at 0.28 kg carbon per m² of tree cover per year (Nowak et al. 2013, US urban average; no Singapore per-area rate found). Grass and Rooftop Gardens are left out.";

/** CO₂ from a typical passenger car, tonnes per year (US EPA, "Greenhouse Gas Emissions from a Typical Passenger Vehicle"). */
export const CAR_T_CO2_PER_YEAR = 4.6;
export const CAR_SOURCE = "Car comparison: a typical passenger car emits about 4.6 t of CO₂ a year (US EPA).";

/** Everyday comparison, e.g. "Like taking ~34 cars off the road". */
export function carsText(tonnes: number): string {
  const cars = tonnes / CAR_T_CO2_PER_YEAR;
  if (cars < 0.5) return "Like taking less than 1 car off the road";
  const n = Math.round(cars);
  return `Like taking ~${n.toLocaleString("en-SG")} car${n === 1 ? "" : "s"} off the road`;
}

/** Hectares for a number of percentage points of the square's land. */
export const pointsToHa = (s: Square, pts: number) => pts * s.land;

export const co2PerYear = (s: Square, canopyPts: number) => pointsToHa(s, canopyPts) * CO2_T_PER_HA_CANOPY;

/** Roads that get street trees: major and minor, not expressways (as in backend/models/recommend.py). */
export const streetRoadKm = (s: Square) => s.road_major + s.road_minor;

/** Cooling in °C, with tiny effects shown as under 0.01. */
export const cooling = (v: number) => (Math.abs(v) < 0.005 ? "<0.01°C" : `${v.toFixed(2)}°C`);

/** Roof area in hectares (building footprint % of the square's land). */
export const roofHa = (s: Square) => pointsToHa(s, s.buildings);

/** A standard football pitch (105 × 68 m) is about 0.71 hectares, so 1 hectare ≈ 1.4 football fields. */
export const footballFields = (ha: number) => Math.round(ha * 1.4);

/** Plain-English area: "23 hectares (~32 football fields)", "under 1 hectare (~1 football field)". */
export function areaText(ha: number): string {
  const fields = footballFields(ha);
  const fieldText = fields < 1 ? "less than 1 football field" : `~${fields.toLocaleString("en-SG")} football field${fields === 1 ? "" : "s"}`;
  if (ha < 1) return `under 1 hectare (${fieldText})`;
  const n = Math.round(ha);
  return `${n.toLocaleString("en-SG")} hectare${n === 1 ? "" : "s"} (${fieldText})`;
}

export interface Combined {
  air: number;
  greenAfter: number;
  tmaxAfter: number;
  canopyAdded: number;
  /** True when the cooling is scaled from the model's single and all-options runs. */
  approximate: boolean;
}

/**
 * Effect of the ticked options together. The Phase 8 export has the model's result for each option alone
 * and for all of them together, but not for other combinations. One option or all options: exact model
 * numbers. Other combinations: the sum of the single-option effects, scaled by how much the all-options
 * run differs from the plain sum.
 */
export function combine(s: Square, on: Set<Option>): Combined {
  const picked = s.recs.filter((r) => on.has(r.option));
  const canopyAdded = picked.reduce((t, r) => t + r.canopy, 0);
  if (picked.length === 0) return { air: 0, greenAfter: s.green, tmaxAfter: s.tmax, canopyAdded: 0, approximate: false };
  if (picked.length === s.recs.length) {
    return { air: s.rec_all_air, greenAfter: s.rec_green_after, tmaxAfter: s.rec_tmax_after, canopyAdded, approximate: false };
  }
  const sum = (rs: Recommendation[]) => rs.reduce((t, r) => t + r.air, 0);
  const allSum = sum(s.recs);
  const air = picked.length === 1 ? picked[0].air : allSum === 0 ? sum(picked) : sum(picked) * (s.rec_all_air / allSum);
  const greenAfter = Math.min(100, s.green + picked.reduce((t, r) => t + r.green, 0));
  return { air, greenAfter, tmaxAfter: s.tmax + air, canopyAdded, approximate: picked.length > 1 };
}

export type FootfallLevel = "None" | "Low" | "Medium" | "High";

export interface Footfall {
  level: FootfallLevel;
  /** Share of mainland squares with fewer bus and MRT taps, 0–1. */
  busierThan: number;
}

/**
 * Footfall level from LTA bus + MRT taps per weekday. Squares with no stop or station are "None";
 * the rest are split into thirds across mainland squares.
 */
export function footfallScale(squares: Square[]): (s: Square) => Footfall {
  const all = squares.filter((s) => !s.offshore).map((s) => s.foot_traffic).sort((a, b) => a - b);
  const nonZero = all.filter((v) => v > 0);
  const at = (q: number) => nonZero[Math.floor(q * (nonZero.length - 1))] ?? 0;
  const low = at(1 / 3);
  const high = at(2 / 3);
  const below = (v: number) => {
    let lo = 0;
    let hi = all.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (all[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    return all.length ? lo / all.length : 0;
  };
  return (s) => ({
    level: s.foot_traffic <= 0 ? "None" : s.foot_traffic < low ? "Low" : s.foot_traffic < high ? "Medium" : "High",
    busierThan: below(s.foot_traffic),
  });
}

const OPTION_NAMES: Record<Option, string> = {
  street_trees: "Street Trees",
  open_ground_trees: "Open Ground Trees",
  rooftop_gardens: "Rooftop Gardens",
};
export const optionName = (o: Option) => OPTION_NAMES[o];

/** Road length in plain words: "9 km", or "under 1 km" for short stretches. */
const kmText = (km: number) => (km < 0.5 ? "under 1 km" : `${Math.round(km)} km`);

/** The option with how much of it fits in the square, e.g. "Street Trees along 9 km of roads". */
export function actionLabel(s: Square, o: Option): string {
  switch (o) {
    case "street_trees":
      return `Street Trees along ${kmText(streetRoadKm(s))} of roads`;
    case "open_ground_trees":
      return "Open Ground Trees on half the open land";
    case "rooftop_gardens":
      return `Rooftop Gardens on 30% of ${areaText(roofHa(s))} of roof space`;
  }
}

/**
 * Three-point cooling plan for a square, built with fixed rules from its data and the Phase 5 cooling
 * model's estimates (no language model).
 */
export function blueprint(s: Square, footfall: Footfall): string[] {
  const out: string[] = [];
  const [top, ...rest] = s.recs;
  const stops = s.bus_stops + s.train_stations;
  const gain = (r: Recommendation) =>
    r.option === "street_trees" || r.green <= 0 ? `${r.canopy.toFixed(1)}% tree shade` : `${r.green.toFixed(1)}% green cover`;

  if (!s.flagged) {
    out.push(
      `Meets both targets. Protect the existing ${s.canopy.toFixed(0)}% tree shade${top ? `; optional extra: ${actionLabel(s, top.option)} (${cooling(Math.abs(top.air))} cooler)` : ""}.`,
    );
  } else if (!top) {
    out.push(`Little room for new greenery: protect the existing ${s.canopy.toFixed(0)}% tree shade and add green walls where buildings allow.`);
  } else {
    out.push(`Start with ${actionLabel(s, top.option)}: it cools afternoons by ${cooling(Math.abs(top.air))} and adds ${gain(top)}.`);
  }

  const shade =
    stops > 0 && (footfall.level === "High" || footfall.level === "Medium")
      ? `Shade the walking routes to the ${s.bus_stops} bus stops${s.train_stations ? ` and ${s.train_stations} MRT station${s.train_stations > 1 ? "s" : ""}` : ""} first: about ${Math.round(s.foot_traffic).toLocaleString("en-SG")} commuters a day (${footfall.level === "High" ? "very busy" : "busy"}).`
      : stops > 0
        ? `Foot traffic is quiet here (about ${Math.round(s.foot_traffic).toLocaleString("en-SG")} commuters a day), so place trees where they also shade homes and roads.`
        : "No bus stop or MRT station here, so place trees where they shade roads and buildings.";
  out.push(shade);

  const roof = s.recs.find((r) => r.option === "rooftop_gardens");
  if (roof && s.green_gap > 0 && top?.option !== "rooftop_gardens") {
    out.push(
      `Add ${actionLabel(s, "rooftop_gardens")} for +${roof.green.toFixed(1)}% green cover towards the 50% target${s.building_height && s.building_height >= 20 ? `; with buildings averaging ${s.building_height.toFixed(0)} m, also consider green walls` : ""}.`,
    );
  } else if (s.flagged && rest.length) {
    const next = rest[0];
    out.push(`Then ${actionLabel(s, next.option)}: another ${cooling(Math.abs(next.air))} of cooling.`);
  } else if (s.flagged && s.recs.length) {
    out.push(
      s.rec_tmax_after <= 32 && s.rec_green_after >= 50
        ? "With these, the zone is estimated to meet both targets."
        : `With these, green cover reaches ${s.rec_green_after.toFixed(0)}% and afternoon heat ${s.rec_tmax_after.toFixed(1)}°C. Green walls can add a little more.`,
    );
  } else if (!s.flagged) {
    out.push("Keep shade trees and open ground in any redevelopment, so the zone keeps meeting both targets.");
  } else {
    out.push(`Buildings cover ${s.buildings.toFixed(0)}% of the land; check roofs and walls for small greening gains.`);
  }
  return out;
}

/* ------------------------------------------------------------------ Plan summary and Island Plan */

/** Chosen actions per zone ID: the Island Plan. */
export type IslandPlan = Record<string, Option[]>;

export interface IslandImpact {
  /** Edited zones: those with at least one action ticked. */
  zones: number;
  /** Tonnes of CO₂ a year captured by the new tree canopy. */
  carbonT: number;
  /** Edited zones, flagged to begin with, that would now meet both targets (50% green, 32°C or cooler). */
  reachTargets: number;
  /** IDs of those zones, for colouring them green on the map. */
  healthyIds: string[];
  /** Weekday bus and MRT taps in the edited zones (LTA): people who pass through them. */
  commuters: number;
  /** Average afternoon cooling across the edited land, °C (positive = cooler). */
  avgCoolingC: number;
  /** Land in the edited zones, km². */
  landKm2: number;
}

/** Totals for the simulation. Carbon and commuters add up across zones; cooling is averaged over land, since temperatures can't be added. */
export function islandImpact(squares: Square[], plan: IslandPlan): IslandImpact {
  const byId = new Map(squares.map((s) => [s.id, s]));
  const healthyIds: string[] = [];
  let zones = 0, carbonT = 0, commuters = 0, coolLand = 0, landKm2 = 0;
  for (const [id, options] of Object.entries(plan)) {
    const s = byId.get(id);
    if (!s || options.length === 0) continue;
    const c = combine(s, new Set(options));
    zones++;
    carbonT += co2PerYear(s, c.canopyAdded);
    commuters += s.foot_traffic;
    if (s.flagged && meetsBoth(c)) healthyIds.push(id);
    coolLand += Math.abs(c.air) * s.land;
    landKm2 += s.land;
  }
  return { zones, carbonT, reachTargets: healthyIds.length, healthyIds, commuters, avgCoolingC: landKm2 ? coolLand / landKm2 : 0, landKm2 };
}

/* ------------------------------------------------------------------ AI Auto-Optimize */

/** How hard each action is to deliver (matches the effort tags in Recommendations.tsx): lower is easier. */
export const EFFORT_RANK: Record<Option, number> = { open_ground_trees: 1, street_trees: 2, rooftop_gardens: 3 };

/** Both targets met: green cover at least 50% and afternoon heat 32°C or cooler. */
export const meetsBoth = (c: Combined) => c.tmaxAfter <= 32 && c.greenAfter >= 50;

/** One line of the Auto-Optimize rationale: a chosen action and why it fits this zone. */
export interface OptimizedReason {
  option: Option;
  title: string;
  text: string;
}

export interface Optimized {
  options: Option[];
  /** The chosen actions bring the zone to both targets. */
  meetsBoth: boolean;
  /** One short line per chosen action, from the zone's roads and buildings. */
  reasons: OptimizedReason[];
  /** What the plan reaches when it meets both goals, or a note when there is nothing to choose. */
  summary?: string;
  /** When even every action falls short: the closest estimate. */
  shortfall?: string;
  /** Everything above as one plain sentence (screen readers, chat). */
  text: string;
}

/**
 * Picks the least-effort set of actions that gets a zone to both targets. It tries every combination of the zone's
 * feasible actions (at most three, so at most seven), scores each with the cooling model's estimates (`combine`),
 * keeps those that reach both targets, and takes the one with the lowest total effort (ties: more cooling).
 * If nothing reaches both, it takes every action and says so. Fixed rules over model outputs; no language model.
 * `evaluate` scores a set of actions; the drawer passes its own, so plans are judged at the hour chosen on the map.
 */
export function optimizePlan(s: Square, footfall: Footfall, evaluate: (options: Set<Option>) => Combined = (o) => combine(s, o)): Optimized {
  if (meetsBoth(evaluate(new Set()))) {
    const summary = `Nothing needed here: this zone already has ${s.green.toFixed(0)}% green cover and ${degC(s.tmax)} heat. The best move is protecting its ${s.canopy.toFixed(0)}% tree shade.`;
    return { options: [], meetsBoth: true, reasons: [], summary, text: summary };
  }
  // Only actions with a measurable effect on this zone (cooling, green cover or tree shade).
  const all = s.recs.filter((r) => Math.abs(r.air) >= 0.005 || r.green >= 0.05 || r.canopy >= 0.05).map((r) => r.option);
  if (all.length === 0) {
    const summary = "No new greenery fits in this zone, so there is nothing to optimise. Roofs and walls may still allow small gains.";
    return { options: [], meetsBoth: false, reasons: [], summary, text: summary };
  }
  let best: { options: Option[]; c: Combined; effort: number } | null = null;
  for (let mask = 1; mask < 1 << all.length; mask++) {
    const options = all.filter((_, i) => mask & (1 << i));
    const c = evaluate(new Set(options));
    if (!meetsBoth(c)) continue;
    const effort = options.reduce((t, o) => t + EFFORT_RANK[o], 0);
    if (!best || effort < best.effort || (effort === best.effort && Math.abs(c.air) > Math.abs(best.c.air))) best = { options, c, effort };
  }
  const reached = best !== null;
  // Easiest first, so the list reads in the order a planner would start.
  const options = [...(best ? best.options : all)].sort((a, b) => EFFORT_RANK[a] - EFFORT_RANK[b]);
  const c = best ? best.c : evaluate(new Set(all));

  const busy = s.bus_stops + s.train_stations > 0 && (footfall.level === "High" || footfall.level === "Medium");
  const why = (o: Option): string => {
    switch (o) {
      case "open_ground_trees":
        return "Quickest win: no roadworks or building permits.";
      case "street_trees":
        return `Shades ${kmText(streetRoadKm(s))} of roads${busy ? " and walks to bus stops and MRT" : ""}.`;
      case "rooftop_gardens":
        return `Greens 30% of ${areaText(roofHa(s))} of roofs.`;
    }
  };
  const reasons = options.map((o) => ({ option: o, title: optionName(o), text: why(o) }));
  const left = all.filter((o) => !options.includes(o)).map(optionName);
  const summary = reached
    ? `Reaches about ${degC(c.tmaxAfter)} and ${c.greenAfter.toFixed(0)}% green, the least effort that meets both goals${left.length ? ` (${left.join(" and ")} not needed)` : ""}.`
    : undefined;
  // Say which goal is still missed, so the green-walls hint fits the gap.
  const tooHot = c.tmaxAfter > 32;
  const tooBare = c.greenAfter < 50;
  const hint = tooHot && tooBare ? "green walls can cool it and add green cover" : tooHot ? "green walls can cool it further" : "green walls can add more green cover";
  const shortfall = reached ? undefined : `Reaches ${degC(c.tmaxAfter)} and ${c.greenAfter.toFixed(0)}% green (${hint}).`;
  const text = [...reasons.map((r) => `${r.title}: ${r.text}`), summary ?? `Closest estimate: ${shortfall}`].join(" ");
  return { options, meetsBoth: reached, reasons, summary, shortfall, text };
}
