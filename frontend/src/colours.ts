import type { ExpressionSpecification } from "maplibre-gl";
import type { Mode } from "./types";

/** Dot colours: emerald for target met, amber and violet for one goal missed, coral red for a priority hotspot. */
export const STATUS_COLOURS = {
  "": "#16a34a",
  greenery: "#f59e0b",
  temperature: "#8b5cf6",
  "greenery and temperature": "#ef4444",
} as const;

export const STATUS_LABELS: Record<keyof typeof STATUS_COLOURS, string> = {
  "": "Healthy & cool",
  greenery: "Needs more greenery",
  temperature: "Too hot in afternoons",
  "greenery and temperature": "Needs urgent action",
};

interface Scale {
  title: string;
  /** [value, colour] stops, low to high. */
  stops: [number, string][];
  unit: string;
  /** Value at the target, marked on the legend. */
  target?: number;
}

/** Diverging around each target, so the colour shows how far a square is from it. */
export const SCALES: Record<Exclude<Mode, "status">, Scale> = {
  greenery: {
    title: "Green cover % (healthy goal: 50%)",
    stops: [[0, "#8c510a"], [25, "#d8b365"], [50, "#f5f5f5"], [75, "#5ab4ac"], [100, "#01665e"]],
    unit: "%",
    target: 50,
  },
  temperature: {
    title: "Afternoon heat (healthy goal: 32°C or cooler)",
    stops: [[29.5, "#2166ac"], [31, "#92c5de"], [32, "#f7f7f7"], [33, "#f4a582"], [34.5, "#b2182b"]],
    unit: "°C",
    target: 32,
  },
  canopy: {
    title: "Tree shade % (share of land covered by treetops)",
    stops: [[0, "#f7fcf5"], [15, "#c7e9c0"], [30, "#74c476"], [50, "#238b45"], [80, "#00441b"]],
    unit: "%",
  },
};

const FIELD: Record<Exclude<Mode, "status">, string> = { greenery: "green", temperature: "tmax", canopy: "canopy" };

export function fillColour(mode: Mode): ExpressionSpecification {
  if (mode === "status") {
    // Time-of-day estimates arrive as feature state (rs); without them the zone's own 2 PM status is used.
    return [
      "match", ["to-string", ["coalesce", ["feature-state", "rs"], ["get", "reason"]]],
      "greenery", STATUS_COLOURS.greenery,
      "temperature", STATUS_COLOURS.temperature,
      "greenery and temperature", STATUS_COLOURS["greenery and temperature"],
      STATUS_COLOURS[""],
    ] as unknown as ExpressionSpecification;
  }
  const { stops } = SCALES[mode];
  // Heat follows the time of day through feature state (tt); without it the zone's own 2 PM temperature is used.
  const input = mode === "temperature" ? ["to-number", ["coalesce", ["feature-state", "tt"], ["get", FIELD[mode]]]] : ["get", FIELD[mode]];
  return ["interpolate", ["linear"], input, ...stops.flat()] as unknown as ExpressionSpecification;
}

export function gradientCss(stops: [number, string][]): string {
  const min = stops[0][0];
  const max = stops[stops.length - 1][0];
  return `linear-gradient(to right, ${stops.map(([v, c]) => `${c} ${((v - min) / (max - min)) * 100}%`).join(", ")})`;
}

/**
 * Fill colour with the simulation on top: a square whose feature state `sim` is set (the user's ticked actions bring
 * it to both targets) turns the "healthy" green in every map view; all others use the view's own colours.
 */
export function simFillColour(mode: Mode): ExpressionSpecification {
  return ["case", ["boolean", ["feature-state", "sim"], false], STATUS_COLOURS[""], fillColour(mode)] as unknown as ExpressionSpecification;
}
