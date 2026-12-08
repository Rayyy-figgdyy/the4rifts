/** Properties of one 1 km grid square, as exported by backend/pipeline/export_frontend.py. */
export interface Square {
  id: string;
  area: string;
  region: string;
  land: number;
  /** Offshore island: shown and flagged, but left out of the priority list. */
  offshore: boolean;
  green: number;
  water: number;
  /** Estimated mean daily maximum air temperature, °C (Phase 5). */
  tmax: number;
  tmax_station: number;
  surface: number;
  flag_green: boolean;
  flag_temp: boolean;
  flagged: boolean;
  reason: "" | "greenery" | "temperature" | "greenery and temperature";
  green_gap: number;
  temp_gap: number;
  canopy: number;
  /** Estimated air temperature change if the greenery gap were closed with trees, °C. */
  cool_to_target: number;
  humidity: number;
  buildings: number;
  foot_traffic: number;
}

export interface Meta {
  targets: { greenery_pct_min: number; tmax_mean_c_max: number };
  island: { greenery_pct: number; tmax_est_c: number };
  mainland: {
    squares: number;
    flagged_squares: number;
    flagged_greenery_only: number;
    flagged_temperature_only: number;
    flagged_both: number;
  };
  satellite: { period: string; latest_scene: string; url: string; coordinates: [number, number][] };
  sources: Record<string, string>;
}

export type Mode = "status" | "greenery" | "temperature" | "canopy";
