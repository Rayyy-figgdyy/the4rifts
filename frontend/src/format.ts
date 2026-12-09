import type { Square } from "./types";

export const pct = (v: number) => `${v.toFixed(1)}%`;
/** One decimal, or two within 0.1°C of the 32°C target so a miss never reads as "32.0°C". */
export const degC = (v: number) => `${v.toFixed(Math.abs(v - 32) < 0.1 ? 2 : 1)}°C`;

/** Lower-cases small joining words in a place name ("National University Of S'pore" → "National University of S'pore"). */
export function tidyName(name: string): string {
  const small = new Set(["of", "the", "and", "at", "on"]);
  return name.split(" ").map((w, i) => (i > 0 && small.has(w.toLowerCase()) ? w.toLowerCase() : w)).join(" ");
}

/** Zone ID → neighbourhood (URA subzone) name, from square_subzones.json. */
export type Subzones = Record<string, string>;

/**
 * A zone's plain-English name: its town, plus its neighbourhood when that differs ("Bedok (Kembangan)").
 * Used wherever a raw grid code (E29-N30) would otherwise show; the code stays in Zone Data & Simulator.
 */
export function zoneName(s: Square, subzones: Subzones = {}): string {
  const sub = subzones[s.id];
  return sub && sub.trim().toLowerCase() !== s.area.trim().toLowerCase() ? `${s.area} (${sub})` : s.area;
}

/** Plain-English status, matching the map legend. */
export function statusText(s: Square): string {
  switch (s.reason) {
    case "greenery and temperature":
      return "Needs urgent action: too hot and not green enough";
    case "greenery":
      return "Needs more greenery";
    case "temperature":
      return "Too hot in afternoons";
    default:
      return "Healthy & cool";
  }
}

/** "Needs 25% more green cover" (percentage points short of the 50% goal), or null if it's green enough. */
export const greeneryNeed = (s: Square) => (s.green_gap > 0 ? `Needs ${s.green_gap.toFixed(0)}% more green cover` : null);

/** "1.8°C hotter than our 32°C healthy goal", or null if it's cool enough. */
export const heatOver = (s: Square) => (s.temp_gap > 0 ? `${s.temp_gap.toFixed(1)}°C hotter than our 32°C healthy goal` : null);

/** Bus and MRT taps per weekday, rounded for reading: ~6,680. */
export const commuters = (v: number) => `~${Number(v.toPrecision(v >= 1000 ? 3 : 2)).toLocaleString("en-SG")}`;

/** Foot-traffic level in everyday words (the levels split zones with a stop or station into thirds). */
export const busyWord = (level: "None" | "Low" | "Medium" | "High") =>
  level === "High" ? "Very busy" : level === "Medium" ? "Busy" : "Quiet";

/** One sentence on why a zone matters, for the top of its drawer. */
export function zoneSummary(s: Square): string {
  const who = s.foot_traffic >= 50 ? `its ${commuters(s.foot_traffic)} daily commuters` : "the people who live and work here";
  if (s.temp_gap > 0 && s.green_gap > 0)
    return `This neighbourhood is ${s.temp_gap.toFixed(1)}°C hotter than our healthy goal and needs more shade for ${who}.`;
  if (s.temp_gap > 0)
    return `This neighbourhood is green enough, but still ${s.temp_gap.toFixed(1)}°C hotter than our healthy goal: more tree shade would cool it for ${who}.`;
  if (s.green_gap > 0)
    return `This neighbourhood stays cool enough, but needs ${s.green_gap.toFixed(0)}% more green cover to reach our 50% goal.`;
  return "This neighbourhood is healthy and cool: it meets both our heat and greenery goals, so the job is to protect its trees.";
}
