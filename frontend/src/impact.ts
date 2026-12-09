import type { Recommendation, Square } from "./types";
import { busyWord, commuters, degC, pct, statusText } from "./format";

export type Option = Recommendation["option"];

/**
 * CO₂ taken up by tree canopy, tonnes per hectare of canopy per year.
 * Nowak et al. 2013, Environmental Pollution 178: 229–236: urban trees sequester 0.28 kg C per m² of
 * tree cover per year (US average; we found no published per-area rate for Singapore).
 * 0.28 kg C × 44/12 = 1.03 kg CO₂ per m², i.e. 10.3 t CO₂ per ha.
 */
export const CO2_T_PER_HA_CANOPY = (0.28 * 44) / 12 * 10;
export const CO2_SOURCE =
  "Trees only, at 0.28 kg carbon per m² of canopy per year (Nowak et al. 2013, US urban average; no Singapore per-area rate found). Grass and rooftop gardens are left out.";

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
  street_trees: "Street trees",
  open_ground_trees: "Trees on open ground",
  rooftop_gardens: "Rooftop gardens",
};
export const optionName = (o: Option) => OPTION_NAMES[o];

/** The option with how much of it fits in the square, e.g. "Street trees along 9 km of roads". */
export function actionLabel(s: Square, o: Option): string {
  switch (o) {
    case "street_trees":
      return `Street trees along ${streetRoadKm(s).toFixed(0)} km of roads`;
    case "open_ground_trees":
      return "Trees on half the open ground";
    case "rooftop_gardens":
      return `Rooftop gardens on 30% of ${roofHa(s).toFixed(0)} ha of roofs`;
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
    r.option === "street_trees" || r.green <= 0 ? `+${r.canopy.toFixed(1)}% tree shade` : `+${r.green.toFixed(1)}% green cover`;

  if (!s.flagged) {
    out.push(
      `Meets both targets. Protect the existing ${s.canopy.toFixed(0)}% tree canopy${top ? `; optional extra: ${actionLabel(s, top.option).toLowerCase()} (${cooling(top.air)})` : ""}.`,
    );
  } else if (!top) {
    out.push(`Little room for new greenery: protect the existing ${s.canopy.toFixed(0)}% tree canopy and add green walls where buildings allow.`);
  } else {
    out.push(`Start with ${actionLabel(s, top.option).toLowerCase()}: ${cooling(top.air)} on the daily high, ${gain(top)}.`);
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
      `Add ${actionLabel(s, "rooftop_gardens").toLowerCase()} for +${roof.green.toFixed(1)}% green cover towards the 50% target${s.building_height && s.building_height >= 20 ? `; with buildings averaging ${s.building_height.toFixed(0)} m, also consider green walls` : ""}.`,
    );
  } else if (s.flagged && rest.length) {
    const next = rest[0];
    out.push(`Then ${actionLabel(s, next.option).toLowerCase()}: ${cooling(next.air)} more.`);
  } else if (s.flagged && s.recs.length) {
    out.push(
      s.rec_tmax_after <= 32 && s.rec_green_after >= 50
        ? "With these, the square is estimated to meet both targets."
        : `With these: greenery ${s.rec_green_after.toFixed(0)}%, daily high ${s.rec_tmax_after.toFixed(1)}°C. Green walls can add a little more.`,
    );
  } else if (!s.flagged) {
    out.push("Keep shade trees and open ground in any redevelopment, so the square stays under both targets.");
  } else {
    out.push(`Buildings cover ${s.buildings.toFixed(0)}% of the land; check roofs and walls for small greening gains.`);
  }
  return out;
}

/* ------------------------------------------------------------------ Plan summary and island plan */

/** Plain-text summary of one zone's plan, for pasting into an email or a doc. */
export function planSummary(s: Square, name: string, on: Set<Option>, combined: Combined, footfall: Footfall, plan: string[]): string {
  const picked = s.recs.filter((r) => on.has(r.option));
  const co2 = co2PerYear(s, combined.canopyAdded);
  const lines = [
    `UrbanLens plan: ${name}`,
    `Status: ${statusText(s)}`,
    `Today: ${degC(s.tmax)} afternoon heat (goal 32°C or cooler), ${pct(s.green)} green cover (goal 50%)`,
    `Actions: ${picked.length ? picked.map((r) => actionLabel(s, r.option)).join("; ") : "none selected"}`,
  ];
  if (picked.length) {
    lines.push(
      `After these: about ${degC(combined.tmaxAfter)} (${cooling(Math.abs(combined.air))} cooler), ${pct(combined.greenAfter)} green cover`,
      `Carbon: +${co2.toFixed(0)} tonnes of CO₂ captured a year (${carsText(co2).replace("Like taking", "like taking")})`,
    );
  }
  lines.push(
    `Foot traffic: ${footfall.level === "None" ? "no bus stop or MRT station nearby" : `${busyWord(footfall.level)}, about ${commuters(s.foot_traffic)} commuters a weekday`}`,
    "",
    "Action plan:",
    ...plan.map((p, i) => `${i + 1}. ${p}`),
    "",
    `Zone ID: ${s.id}. Heat and cooling figures are estimates from UrbanLens's cooling model, not site surveys.`,
    `${CO2_SOURCE} ${CAR_SOURCE}`,
  );
  return lines.join("\n");
}

/** Chosen actions per zone ID: the island plan. */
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

export interface Optimized {
  options: Option[];
  /** The chosen actions bring the zone to both targets. */
  meetsBoth: boolean;
  /** One or two sentences on why these actions, from the zone's roads and buildings. */
  text: string;
}

/**
 * Picks the least-effort set of actions that gets a zone to both targets. It tries every combination of the zone's
 * feasible actions (at most three, so at most seven), scores each with the cooling model's estimates (`combine`),
 * keeps those that reach both targets, and takes the one with the lowest total effort (ties: more cooling).
 * If nothing reaches both, it takes every action and says so. Fixed rules over model outputs; no language model.
 */
export function optimizePlan(s: Square, footfall: Footfall): Optimized {
  if (meetsBoth(combine(s, new Set()))) {
    return {
      options: [],
      meetsBoth: true,
      text: `Nothing needed here: this zone already has ${s.green.toFixed(0)}% green cover and ${degC(s.tmax)} afternoons. The best move is protecting its ${s.canopy.toFixed(0)}% tree shade.`,
    };
  }
  const all = s.recs.map((r) => r.option);
  if (all.length === 0) {
    return {
      options: [],
      meetsBoth: false,
      text: "No new greenery fits in this zone, so there is nothing to optimise. Roofs and walls may still allow small gains.",
    };
  }
  let best: { options: Option[]; c: Combined; effort: number } | null = null;
  for (let mask = 1; mask < 1 << all.length; mask++) {
    const options = all.filter((_, i) => mask & (1 << i));
    const c = combine(s, new Set(options));
    if (!meetsBoth(c)) continue;
    const effort = options.reduce((t, o) => t + EFFORT_RANK[o], 0);
    if (!best || effort < best.effort || (effort === best.effort && Math.abs(c.air) > Math.abs(best.c.air))) best = { options, c, effort };
  }
  const reached = best !== null;
  const options = best ? best.options : all;
  const c = best ? best.c : combine(s, new Set(all));

  const busy = s.bus_stops + s.train_stations > 0 && (footfall.level === "High" || footfall.level === "Medium");
  const reason = (o: Option): string => {
    switch (o) {
      case "open_ground_trees":
        return "it needs no road works or building owners";
      case "street_trees":
        return `${streetRoadKm(s).toFixed(0)} km of main and minor roads leave room for shade${busy ? " along the walks to its bus stops and stations" : ""}`;
      case "rooftop_gardens":
        return `buildings cover ${s.buildings.toFixed(0)}% of the land${s.building_height ? ` (${s.building_height.toFixed(0)} m on average)` : ""}, about ${roofHa(s).toFixed(0)} ha of roofs`;
    }
  };
  const chosen = options.map((o) => `${optionName(o).toLowerCase()} because ${reason(o)}`);
  const left = all.filter((o) => !options.includes(o)).map((o) => optionName(o).toLowerCase());
  const first = `Chose ${chosen.join(", plus ")}.`;
  const short = [c.greenAfter < 50 && "50% green", c.tmaxAfter > 32 && "32°C"].filter(Boolean).join(" and ");
  const second = reached
    ? `${options.length > 1 ? "Together they bring" : "This brings"} the zone to about ${degC(c.tmaxAfter)} and ${c.greenAfter.toFixed(0)}% green, the least effort that reaches both goals${left.length ? `, so ${left.join(" and ")} are left out` : ""}.`
    : `Even with every action the zone reaches about ${degC(c.tmaxAfter)} and ${c.greenAfter.toFixed(0)}% green, still short of the ${short} goal, so this is the closest estimate; green walls could add a little more.`;
  return { options, meetsBoth: reached, text: `${first} ${second}` };
}
