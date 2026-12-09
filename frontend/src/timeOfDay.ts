import type { Square } from "./types";

/**
 * Hourly heat. The data holds one temperature per zone: the estimated mean daily maximum, treated as the 2 PM peak.
 * Every other hour is an illustrative, rule-based estimate from that peak and the zone's green cover (Singapore urban
 * heat island pattern), not a measurement and not a weather model:
 *  - 5 to 7 AM, coolest: 3.5 to 4.0°C below peak.
 *  - 8 to 11 AM, warming: 1.5 to 3.0°C below peak.
 *  - 1 to 4 PM, peak heat: 0°C at 2 PM.
 *  - 7 to 11 PM: concrete-heavy zones (under 30% green) hold heat and stay only 1.0 to 1.8°C below peak, while zones at
 *    50% green or more, and zones in the user's Island Plan, cool much faster (3.0 to 4.2°C below peak). Between 30%
 *    and 50% green the night drop is in between.
 *  - Overnight (midnight to 4 AM) both kinds keep cooling towards the early-morning low.
 */

/** Hour of the day, 0 (midnight) to 23 (11 PM). */
export type TimeOfDay = number;

/** The baseline hour: the data's own temperatures. */
export const PEAK_HOUR = 14;

/** Degrees below peak, by hour, for concrete-heavy zones (under 30% green) and for green or planned zones. */
const CONCRETE = [2.08, 2.37, 2.65, 2.93, 3.22, 3.5, 3.5, 3.4, 3.0, 2.5, 2.0, 1.5, 0.7, 0.3, 0, 0.2, 0.5, 0.7, 0.9, 1.0, 1.2, 1.4, 1.6, 1.8];
const GREEN = [4.17, 4.13, 4.1, 4.07, 4.03, 4.0, 4.0, 3.9, 3.15, 2.65, 2.15, 1.65, 0.8, 0.35, 0, 0.25, 0.7, 1.5, 2.4, 3.0, 3.3, 3.6, 3.9, 4.2];

const hourOf = (h: number) => ((Math.round(h) % 24) + 24) % 24;

/** How much a zone behaves like a green one after dark: 0 under 30% green, 1 at 50% or in the Island Plan. */
function greenness(green: number, inIslandPlan: boolean): number {
  if (inIslandPlan) return 1;
  return Math.min(1, Math.max(0, (green - 30) / 20));
}

/** Change in °C from the 2 PM peak (negative = cooler) for a zone with this green cover % at this hour. */
export function timeOffset(green: number, hour: TimeOfDay, inIslandPlan: boolean): number {
  const h = hourOf(hour);
  const k = greenness(green, inIslandPlan);
  return -(CONCRETE[h] + (GREEN[h] - CONCRETE[h]) * k);
}

/** The zone as it looks at this hour: temperature, heat gap and status follow it; everything else is unchanged. */
export function squareAtTime(s: Square, hour: TimeOfDay, inIslandPlan = false, greenForRule = s.green): Square {
  const shift = timeOffset(greenForRule, hour, inIslandPlan);
  if (shift === 0) return s;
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

/** "2:00 PM", "12:00 AM". */
export function hourLabel(hour: TimeOfDay): string {
  const h = hourOf(hour);
  return `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`;
}

/** Short form for slider ticks: "8 AM", "2 PM". */
export const hourShort = (hour: TimeOfDay) => hourLabel(hour).replace(":00", "");

/** What the heat reading is called at this hour. */
export function heatLabel(hour: TimeOfDay): string {
  const h = hourOf(hour);
  if (h >= 5 && h <= 11) return "Morning heat";
  if (h >= 12 && h <= 16) return "Afternoon heat";
  if (h >= 17 && h <= 18) return "Evening heat";
  return "Night heat";
}

/** One short line on what this hour shows, for the status pill under the slider. */
export function hourNote(hour: TimeOfDay): string {
  const h = hourOf(hour);
  if (h === PEAK_HOUR) return "Afternoon peak, our baseline data";
  if (h <= 4) return "Concrete zones still release the day's heat";
  if (h <= 7) return "Coolest hours of the day";
  if (h <= 11) return "Temperatures climb as the sun rises";
  if (h <= 16) return "Peak heat hours";
  if (h <= 18) return "Green zones start cooling first";
  return "Concrete zones retain heat longer after sunset";
}

/** When people are out at this hour, for the Everyday Citizen Impact note. */
export function walkWhen(hour: TimeOfDay): string {
  const h = hourOf(hour);
  if (h >= 5 && h <= 11) return "on their morning walk";
  if (h >= 12 && h <= 16) return "during peak afternoon heat";
  if (h >= 17 && h <= 21) return "on the walk home this evening";
  return "on late-night walks";
}

/** The current hour in Singapore (UTC+8), whatever the viewer's own time zone. */
export function singaporeHour(now = new Date()): TimeOfDay {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Singapore", hour: "numeric", hour12: false }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? PEAK_HOUR);
  return hourOf(h);
}
