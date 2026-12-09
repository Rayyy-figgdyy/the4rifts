import type { Square } from "./types";

/**
 * Time-of-day heat. The data holds one temperature per zone: the estimated mean daily maximum (the 2 PM peak). The
 * other two times are an illustrative rule-based estimate from that peak and the zone's green cover, not a
 * measurement and not from a weather model:
 *  - Morning 8 AM: 2.5 to 3.5°C cooler than peak everywhere; greener zones cool slightly more.
 *  - Night 8 PM: dense, low-green zones hold heat (below 30% green: only 1.0 to 1.5°C cooler, as concrete retains heat).
 *    Between 30% and 50% green the drop grows from 1.0 to 3.0°C. Zones at 50% green or more, and zones in the user's
 *    Island Plan, cool much faster: 3.0 to 4.0°C below peak.
 */
export type TimeOfDay = "morning" | "peak" | "night";

export const TIMES: { id: TimeOfDay; label: string }[] = [
  { id: "morning", label: "Morning 8 AM" },
  { id: "peak", label: "Peak 2 PM" },
  { id: "night", label: "Night 8 PM" },
];

/** What the heat reading is called at each time. */
export const HEAT_LABEL: Record<TimeOfDay, string> = {
  morning: "Morning heat",
  peak: "Afternoon heat",
  night: "Night heat",
};

/** One line under the time pill, saying what the map and drawer now show. */
export const TIME_CAPTION: Record<TimeOfDay, string> = {
  peak: "Peak 2 PM: today's baseline afternoon temperatures.",
  morning: "Morning 8 AM: about 2.5 to 3.5°C cooler than peak across Singapore (estimate).",
  night: "Night 8 PM: concrete holds heat (only 1 to 1.5°C cooler), while green and Island Plan zones drop 3 to 4°C (estimate).",
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Change in °C from the 2 PM peak (negative = cooler) for a zone with this green cover %. */
export function timeOffset(green: number, time: TimeOfDay, inIslandPlan: boolean): number {
  const g = clamp(green, 0, 100);
  if (time === "peak") return 0;
  if (time === "morning") return -(2.5 + g / 100);
  if (inIslandPlan) return -(3 + g / 100);
  if (g < 30) return -(1 + (0.5 * (30 - g)) / 30);
  if (g < 50) return -(1 + (2 * (g - 30)) / 20);
  return -(3 + (g - 50) / 50);
}

/** The zone as it looks at this time: temperature, heat gap and status follow the time; everything else is unchanged. */
export function squareAtTime(s: Square, time: TimeOfDay, inIslandPlan = false, greenForRule = s.green): Square {
  if (time === "peak") return s;
  const shift = timeOffset(greenForRule, time, inIslandPlan);
  const tmax = s.tmax + shift;
  const hot = tmax > 32;
  return {
    ...s,
    tmax,
    rec_tmax_after: s.rec_tmax_after + shift,
    temp_gap: Math.max(0, tmax - 32),
    flag_temp: hot,
    flagged: hot || s.flag_green,
    reason: hot ? (s.flag_green ? "greenery and temperature" : "temperature") : s.flag_green ? "greenery" : "",
  };
}
