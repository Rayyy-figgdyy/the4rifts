import type { Square } from "./types";

export const pct = (v: number) => `${v.toFixed(1)}%`;
/** One decimal, or two within 0.1°C of the 32°C target so a miss never reads as "32.0°C". */
export const degC = (v: number) => `${v.toFixed(Math.abs(v - 32) < 0.1 ? 2 : 1)}°C`;

export function statusText(s: Square): string {
  switch (s.reason) {
    case "greenery and temperature":
      return "Flagged: greenery under 50% and hotter than 32°C";
    case "greenery":
      return "Flagged: greenery under 50%";
    case "temperature":
      return "Flagged: hotter than 32°C";
    default:
      return "Meets both targets";
  }
}
