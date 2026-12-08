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
  /** Mean relative humidity 12:00–16:00, %. */
  humidity: number;
  humidity_all_day: number;
  buildings: number;
  building_height: number | null;
  building_max_height: number | null;
  /** Building volume per m² of land, m. */
  built_volume: number;
  /** Share of building footprint with a measured height (rest assumed 10 m). */
  height_measured: number | null;
  /** Bus + train tap-ins and tap-outs per weekday. */
  foot_traffic: number;
  foot_peak: number;
  bus_stops: number;
  train_stations: number;
  road_expressway: number;
  road_major: number;
  road_minor: number;
  /** LTA speed band 1–8 on main roads, from one snapshot; null if no main road. */
  speed_band: number | null;
  /** Share of main-road length under 30 km/h in that snapshot. */
  congested: number | null;
  /** Share of surface temperature readings calculated from radiance (USGS gap). */
  surface_computed: number;
  /** Tree canopy change since 2018–19, percentage points. */
  canopy_change: number;
  /** Air temperature change (°C) for adding meta.simulation.steps points of trees / other greenery. */
  sim_trees: number[];
  sim_other: number[];
  /** Land available for new greenery, percentage points. */
  sim_room: number;
  /** Phase 8: options ranked by estimated cooling (only ones that fit). */
  recs: Recommendation[];
  rec_summary: string;
  /** All listed options together. */
  rec_all_air: number;
  rec_green_after: number;
  rec_tmax_after: number;
}

export interface Recommendation {
  option: "street_trees" | "open_ground_trees" | "rooftop_gardens";
  /** Greenery % added (counts towards the 50% target). */
  green: number;
  /** Tree canopy % added. */
  canopy: number;
  /** Estimated daily-high change, °C, and its upper end. */
  air: number;
  air_upper: number;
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
  simulation: { steps: number[]; air_per_surface: number; air_per_surface_upper: number };
  data_dates: {
    passenger_month: string;
    traffic_snapshot: string;
    air_temperature_year: string;
    humidity_year: string;
    satellite: string;
  };
}

export type Mode = "status" | "greenery" | "temperature" | "canopy";

/** Phase 9 deep dive (backend/analysis/deep_dives.py). */
export interface DeepDive {
  slug: string;
  name: string;
  focus: string;
  why: string;
  verdict: string;
  square: { greenery_pct: number; tmax_est_c: number };
  all_options: { air_change_c: number; greenery_after_pct: number; tmax_after_c: number };
  block: { squares: number; flagged: number; foot_traffic_weekday: number };
}
