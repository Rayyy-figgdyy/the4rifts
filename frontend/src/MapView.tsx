import { useEffect, useRef } from "react";
import maplibregl, { type ExpressionSpecification, type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { FeatureCollection, Point, Polygon } from "geojson";
import type { Meta, Mode, Square } from "./types";
import { simFillColour } from "./colours";
import { clippedPhoto, type Land } from "./clip";

interface Props {
  squares: FeatureCollection<Polygon, Square>;
  meta: Meta;
  mode: Mode;
  showSatellite: boolean;
  selectedId: string | null;
  /** Bumped to fly back to the whole-island view (e.g. when the tour finishes). */
  resetViewToken?: number;
  /** An area to frame (Priority squares filter); a new token frames it again. */
  focus?: { bounds: [[number, number], [number, number]]; token: number } | null;
  /** Squares the user's simulated actions bring to both targets; drawn green. */
  healthyIds?: string[];
  /** Estimated heat at the chosen time of day, by square ID (null at the 2 PM peak: the data's own values are used). */
  heatAt?: Record<string, { t: number; reason: string }> | null;
  onHover: (square: Square | null, x: number, y: number) => void;
  onSelect: (id: string | null) => void;
}

/**
 * Tight box around Singapore's coastline (URA MP2019 outline: 103.606–104.089 E, 1.159–1.471 N), including
 * the southern islands. The whole-island view fits this box beside the sidebar.
 */
const ISLAND: [[number, number], [number, number]] = [[103.6, 1.155], [104.09, 1.472]];

/** Sea colour, shared by the basemap's water, the map container and the page (see styles.css). */
export const SEA = "#cbd5e1";
/** Singapore's land, slightly brighter than the sea, and its coastline stroke. */
const LAND = "#f1f5f9";
/** Neighbouring land (Johor, Batam, Bintan): muted grey, so Singapore stands out as the study area. */
const NEIGHBOUR_LAND = "#e2e8f0";
const COAST = "#94a3b8";

// OpenFreeMap Positron: OpenStreetMap vector tiles, no API key, no request limit (openfreemap.org).
// MapLibre shows its required credit from the style's sources.
const BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/positron";

// Label layers in the Positron style that clutter the grid; town and suburb names are kept.
const HIDDEN_LABELS = [
  "waterway_line_label", "water_name_point_label", "water_name_line_label",
  "highway-name-path", "highway-name-minor", "highway-name-major",
  "highway-shield-non-us", "highway-shield-us-interstate", "road_shield_us", "airport",
  "label_country_1", "label_country_2", "label_country_3", "label_state",
  // Border lines through the Strait and on neighbouring land.
  "boundary_2", "boundary_3", "boundary_disputed",
];
const PLACE_LABELS = ["label_other", "label_village", "label_town", "label_city", "label_city_capital"];
// Minimum zoom per place label layer. At island-wide zoom only towns and the city show; small places
// (label_other: suburbs, hamlets, facilities such as "Murai Urban Training Facility") wait until zoom 13.
const LABEL_MIN_ZOOM: Record<string, number> = { label_other: 13, label_village: 12 };

/** Recolour the sea, hide busy labels and mute the rest. */
function tuneBasemap(m: maplibregl.Map) {
  const has = (id: string) => Boolean(m.getLayer(id));
  if (has("water")) m.setPaintProperty("water", "fill-color", SEA);
  if (has("waterway")) m.setPaintProperty("waterway", "line-color", "#b8c4d3");
  // The background is the land colour in this style: muted grey for the neighbours. Singapore's land gets its
  // own brighter fill from the coastline (focusOnSingapore).
  if (has("background")) m.setPaintProperty("background", "background-color", NEIGHBOUR_LAND);
  for (const id of HIDDEN_LABELS) if (has(id)) m.setLayoutProperty(id, "visibility", "none");
  for (const id of PLACE_LABELS) {
    if (!has(id)) continue;
    m.setPaintProperty(id, "text-color", "#5f6670");
    m.setPaintProperty(id, "text-halo-color", "rgba(255,255,255,0.85)");
    m.setPaintProperty(id, "text-halo-width", 1.2);
    const minZoom = LABEL_MIN_ZOOM[id];
    if (minZoom !== undefined) m.setLayerZoomRange(id, minZoom, 24);
  }
}

const OUTLINE_URL = "data/singapore_outline.geojson";
const OUTLINE_ATTRIBUTION =
  'Coastline: URA Master Plan 2019 Region Boundary (No Sea), <a href="https://data.gov.sg/open-data-licence" target="_blank" rel="noopener">Singapore Open Data Licence</a>';
interface FocusOptions {
  squares: FeatureCollection<Polygon, Square>;
  satellite: Meta["satellite"];
  /** Whether the satellite photo should be visible when its layer is added. */
  satelliteVisible: () => boolean;
}

/** The unclipped photo, used only if the coastline can't be loaded. */
function addPlainPhoto(m: maplibregl.Map, o: FocusOptions) {
  if (m.getSource("satellite")) return;
  m.addSource("satellite", { type: "image", url: o.satellite.url, coordinates: o.satellite.coordinates as never });
  addPhotoLayer(m, o);
}

function addPhotoLayer(m: maplibregl.Map, o: FocusOptions) {
  const before = m.getLayer("sg-coast") ? "sg-coast" : m.getLayer("dots") ? "dots" : undefined;
  m.addLayer(
    {
      id: "satellite",
      type: "raster",
      source: "satellite",
      layout: { visibility: o.satelliteVisible() ? "visible" : "none" },
      paint: { "raster-fade-duration": 0 },
    },
    before,
  );
}

/**
 * Singapore as the study area, with the real neighbouring land around it. Singapore's land gets a brighter
 * fill and a crisp coastline; the grid squares and the satellite photo are cut to the coastline; only
 * Singapore's place names are kept. Johor, Batam and Bintan show from the basemap in muted grey.
 */
async function focusOnSingapore(m: maplibregl.Map, o: FocusOptions) {
  const r = await fetch(OUTLINE_URL);
  if (!r.ok) throw new Error(`${OUTLINE_URL}: HTTP ${r.status}`);
  const outline = await r.json();
  const land = outline.features[0].geometry as Land;
  m.addSource("sg-land", {
    type: "geojson",
    data: { type: "Feature", properties: {}, geometry: land } as never,
    attribution: OUTLINE_ATTRIBUTION,
  });
  // Brighter land fill straight above the basemap background, so Singapore's parks and roads draw over it.
  const style = m.getStyle().layers;
  const afterBackground = style[style.findIndex((l) => l.id === "background") + 1]?.id;
  m.addLayer({ id: "sg-land-fill", type: "fill", source: "sg-land", paint: { "fill-color": LAND } }, afterBackground);
  // Crisp coastline, under the grid squares, so the island's outline stays clear when zoomed out.
  m.addLayer(
    {
      id: "sg-coast",
      type: "line",
      source: "sg-land",
      paint: { "line-color": COAST, "line-width": 1.5 },
      layout: { "line-join": "round" },
    },
    m.getLayer("dots") ? "dots" : undefined,
  );
  for (const id of PLACE_LABELS) {
    if (!m.getLayer(id)) continue;
    const current = m.getFilter(id);
    const within = ["within", land];
    m.setFilter(id, (current ? ["all", current, within] : within) as never);
  }
  // Satellite photo cut to the coastline (transparent outside it), as a canvas source.
  try {
    const canvas = await clippedPhoto(o.satellite.url, o.satellite.coordinates, land);
    m.addSource("satellite", { type: "canvas", canvas, coordinates: o.satellite.coordinates as never, animate: false });
    addPhotoLayer(m, o);
  } catch (err) {
    console.warn("Couldn't clip the satellite photo; using it unclipped.", err);
    addPlainPhoto(m, o);
  }
}

/**
 * Screen space covered by the floating sidebar (desktop only; on phones it sits below the map) and the open drawer.
 * Under 1024 px the sidebar hides while the drawer is open (styles.css), so its space is free for the map then.
 */
function insets(m: maplibregl.Map, drawerOpen = false) {
  const wide = m.getContainer().clientWidth > 760 && window.innerWidth > 760;
  const sidebarShown = wide && !(window.innerWidth < 1024 && drawerOpen);
  return {
    left: sidebarShown ? 352 + 24 : 24,
    right: wide && drawerOpen ? 456 + 24 : 56,
    top: 24,
    bottom: 32,
  };
}

/** Padding for the whole-island view: clear of the floating sidebar on the left (desktop), 16 px elsewhere. */
function fitPadding(m: maplibregl.Map) {
  const wide = m.getContainer().clientWidth > 760 && window.innerWidth > 760;
  return { left: wide ? 352 + 16 : 16, right: 16, top: 16, bottom: 16 };
}

/**
 * Lock the view to Singapore. Min zoom is exactly the whole-island fit (ISLAND beside the sidebar), so you
 * can't zoom out past it. Max bounds are exactly the screen area at that zoom, so at the fit you can't pan,
 * and when zoomed in panning stops at the same frame. (MapLibre's maxBounds is a hard stop; it has no
 * viscosity setting.) The frame is wider than ISLAND because the sidebar covers the left of the map and
 * the screen's shape differs from the island's; a frame exactly the island's size would force MapLibre to
 * zoom in and hide Tuas under the sidebar. Outside Singapore the frame shows the muted neighbouring land and sea.
 * `refit` jumps to the whole-island view (on load and from the reset button).
 */
function lockToSingapore(m: maplibregl.Map, refit: boolean) {
  m.setMaxBounds(null);
  m.setMinZoom(0);
  const cam = m.cameraForBounds(ISLAND, { padding: fitPadding(m) });
  if (!cam || cam.zoom == null || !cam.center) return;
  const c = maplibregl.LngLat.convert(cam.center);
  const { clientWidth: w, clientHeight: h } = m.getContainer();
  // Degrees per pixel at the fit zoom (512 px tiles; at Singapore's latitude one scale serves both axes).
  // A hair of slack stops rounding from nudging the zoom in at the limit.
  const deg = 360 / (512 * 2 ** cam.zoom);
  const halfW = (w * deg) / 2 + 1e-4;
  const halfH = (h * deg) / 2 + 1e-4;
  if (refit || m.getZoom() < cam.zoom) m.jumpTo({ center: c, zoom: cam.zoom });
  m.setMinZoom(cam.zoom);
  m.setMaxBounds([[c.lng - halfW, c.lat - halfH], [c.lng + halfW, c.lat + halfH]]);
}

const fitIsland = (m: maplibregl.Map, duration = 0) => m.fitBounds(ISLAND, { padding: fitPadding(m), duration });

/** Button under the zoom buttons: flies back to the whole island and lets the app clear the open zone. */
class ResetControl {
  private box?: HTMLDivElement;
  constructor(private onReset: () => void) {}
  onAdd(m: maplibregl.Map) {
    const box = document.createElement("div");
    box.className = "maplibregl-ctrl maplibregl-ctrl-group";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "reset-view";
    b.title = "Reset View";
    b.setAttribute("aria-label", "Reset View: show all of Singapore and clear the selected zone");
    b.innerHTML =
      '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">' +
      '<path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>';
    b.onclick = () => {
      fitIsland(m, 700);
      this.onReset();
    };
    box.appendChild(b);
    this.box = box;
    return box;
  }
  onRemove() {
    this.box?.remove();
  }
}

const NO_IDS: string[] = [];

/** Dot fill opacity on the plain basemap (0.75 over the satellite photo). */
const DOT_OPACITY = 0.92;

/**
 * Dot radius in pixels: about 0.42 km at every zoom (doubles per zoom level), so neighbouring dots keep a small gap.
 * Zones that are partly sea get smaller dots (by the square root of their land share, at least 55%). Hovered dots grow
 * by 12%. `scale` enlarges the selection rings slightly.
 */
function dotRadius(scale: number): ExpressionSpecification {
  const size = ["*", scale, ["max", 0.55, ["sqrt", ["to-number", ["get", "land"], 1]]], ["case", ["boolean", ["feature-state", "hover"], false], 1.12, 1]];
  return ["interpolate", ["exponential", 2], ["zoom"], 8, ["*", 1.4, size], 16, ["*", 358.4, size]] as unknown as ExpressionSpecification;
}

/** One point per zone, at the centre of its square, carrying all the zone's properties. */
function dotsOf(squares: FeatureCollection<Polygon, Square>): FeatureCollection<Point, Square> {
  return {
    type: "FeatureCollection",
    features: squares.features.map((f) => {
      const ring = f.geometry.coordinates[0];
      const xs = ring.map((p) => p[0]);
      const ys = ring.map((p) => p[1]);
      const centre: [number, number] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      return { type: "Feature", properties: f.properties, geometry: { type: "Point", coordinates: centre } };
    }),
  };
}

export function MapView({ squares, meta, mode, showSatellite, selectedId, resetViewToken = 0, focus = null, healthyIds = NO_IDS, heatAt = null, onHover, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const hovered = useRef<string | null>(null);
  const callbacks = useRef({ onHover, onSelect });
  callbacks.current = { onHover, onSelect };
  const satelliteOn = useRef(showSatellite);
  satelliteOn.current = showSatellite;

  // Create the map once.
  useEffect(() => {
    if (!container.current) return;
    const m = new maplibregl.Map({
      container: container.current,
      style: BASEMAP_STYLE,
      // Whole island (Tuas to Changi, plus the southern islands) beside the sidebar; locked below.
      bounds: ISLAND,
      fitBoundsOptions: { padding: { left: 368, right: 16, top: 16, bottom: 16 } },
      maxZoom: 17,
      attributionControl: { compact: false },
    });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.addControl(new ResetControl(() => callbacks.current.onSelect(null)), "top-right");
    lockToSingapore(m, true);
    const onResize = () => lockToSingapore(m, false);
    m.on("resize", onResize);

    m.on("load", () => {
      tuneBasemap(m);
      // Our layers go under the basemap's labels, so town names stay readable on top of the squares.
      const beforeLabels = m.getStyle().layers.find((l) => l.type === "symbol")?.id;
      // One dot per 1 km² zone, at the square's centre, so the muted basemap shows between them. The source keeps the
      // name "squares" and the zone ID, so hover, time-of-day and simulation states work as before.
      m.addSource("squares", { type: "geojson", data: dotsOf(squares) as never, promoteId: "id" });
      m.addLayer({
        id: "dots",
        type: "circle",
        source: "squares",
        paint: {
          "circle-color": simFillColour(mode),
          "circle-radius": dotRadius(1),
          "circle-opacity": DOT_OPACITY,
          "circle-stroke-color": "rgba(255, 255, 255, 0.7)",
          "circle-stroke-width": ["case", ["boolean", ["feature-state", "hover"], false], 1.5, 0],
          "circle-color-transition": { duration: 300 },
        },
      }, beforeLabels);
      // Selected dot: a 4 px white ring under a 2.5 px deep charcoal ring, which leaves a 1.5 px white halo outside it.
      m.addLayer({
        id: "dots-selected-halo",
        type: "circle",
        source: "squares",
        filter: ["==", ["get", "id"], ""],
        paint: { "circle-radius": dotRadius(1.08), "circle-opacity": 0, "circle-stroke-color": "#ffffff", "circle-stroke-width": 4 },
      }, beforeLabels);
      m.addLayer({
        id: "dots-selected",
        type: "circle",
        source: "squares",
        filter: ["==", ["get", "id"], ""],
        paint: { "circle-radius": dotRadius(1.08), "circle-opacity": 0, "circle-stroke-color": "#0f172a", "circle-stroke-width": 2.5 },
      }, beforeLabels);

      const focus: FocusOptions = {
        squares,
        satellite: meta.satellite,
        satelliteVisible: () => satelliteOn.current,
      };
      focusOnSingapore(m, focus).catch((err) => {
        console.warn("Singapore outline not loaded; showing full squares and the unclipped photo.", err);
        addPlainPhoto(m, focus);
      });

      m.on("mousemove", "dots", (e: MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (!f) return;
        const id = f.properties.id as string;
        if (hovered.current !== id) {
          if (hovered.current) m.setFeatureState({ source: "squares", id: hovered.current }, { hover: false });
          hovered.current = id;
          m.setFeatureState({ source: "squares", id }, { hover: true });
        }
        m.getCanvas().style.cursor = "pointer";
        callbacks.current.onHover(f.properties as unknown as Square, e.point.x, e.point.y);
      });
      const clearHover = () => {
        if (hovered.current) m.setFeatureState({ source: "squares", id: hovered.current }, { hover: false });
        hovered.current = null;
        m.getCanvas().style.cursor = "";
        callbacks.current.onHover(null, 0, 0);
      };
      m.on("mouseleave", "dots", clearHover);
      // The drawer, sidebar and map controls sit over the map; leaving the canvas for any of them hides the tooltip.
      m.getCanvas().addEventListener("mouseleave", clearHover);
      m.on("movestart", clearHover);
      m.on("click", "dots", (e: MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties.id as string | undefined;
        callbacks.current.onSelect(id ?? null);
      });
    });
    return () => m.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back to the whole-island view, smoothly, when asked (the same fit as the reset button).
  useEffect(() => {
    const m = map.current;
    if (!resetViewToken || !m) return;
    fitIsland(m, 900);
  }, [resetViewToken]);

  // Frame a chosen region or town, clear of the sidebar (and the drawer if it's open). MapLibre keeps the camera
  // inside the locked Singapore bounds and min zoom, so this can't zoom out past the island or pan away.
  useEffect(() => {
    const m = map.current;
    if (!focus || !m) return;
    const pad = insets(m, Boolean(selectedId));
    const room = m.getContainer().clientWidth - pad.left - pad.right;
    m.fitBounds(focus.bounds, { padding: room > 240 ? { ...pad, top: 40, bottom: 40 } : 30, maxZoom: 14, duration: 900 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.token]);

  // Squares the simulation has brought to both targets turn green (feature state `sim`, read by simFillColour).
  const simApplied = useRef<Set<string>>(new Set());
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => {
      const next = new Set(healthyIds);
      for (const id of simApplied.current) if (!next.has(id)) m.setFeatureState({ source: "squares", id }, { sim: false });
      for (const id of next) m.setFeatureState({ source: "squares", id }, { sim: true });
      simApplied.current = next;
    };
    // Before the squares layer exists (map still loading), apply once it does.
    if (m.getSource("squares")) apply();
    else m.once("load", apply);
  }, [healthyIds]);

  // Time of day: each square's estimated temperature (tt) and status (rs) go in as feature state, read by fillColour.
  // At the 2 PM peak they are removed, so the map shows the data's own values again.
  const heatApplied = useRef<Set<string>>(new Set());
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => {
      const target = { source: "squares" } as const;
      if (!heatAt) {
        for (const id of heatApplied.current) {
          m.removeFeatureState({ ...target, id }, "tt");
          m.removeFeatureState({ ...target, id }, "rs");
        }
        heatApplied.current = new Set();
        return;
      }
      for (const [id, v] of Object.entries(heatAt)) m.setFeatureState({ ...target, id }, { tt: v.t, rs: v.reason });
      heatApplied.current = new Set(Object.keys(heatAt));
    };
    if (m.getSource("squares")) apply();
    else m.once("load", apply);
  }, [heatAt]);

  // Update colours when the mode changes.
  useEffect(() => {
    const m = map.current;
    if (m?.getLayer("dots")) m.setPaintProperty("dots", "circle-color", simFillColour(mode));
  }, [mode]);

  // Satellite photo on/off; squares get more transparent over the photo.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    // The photo layer is added once it's been cut to the coastline; it reads satelliteOn then.
    const apply = () => {
      if (m.getLayer("satellite")) m.setLayoutProperty("satellite", "visibility", showSatellite ? "visible" : "none");
      m.setPaintProperty("dots", "circle-opacity", showSatellite ? 0.75 : DOT_OPACITY);
    };
    if (m.getLayer("dots")) apply();
    else m.once("load", apply);
  }, [showSatellite]);

  // Highlight and fly to the selected square.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => {
      const only = ["==", ["get", "id"], selectedId ?? ""] as maplibregl.FilterSpecification;
      m.setFilter("dots-selected", only);
      m.setFilter("dots-selected-halo", only);
      if (!selectedId) return;
      const f = squares.features.find((x) => x.properties.id === selectedId);
      if (!f) return;
      const ring = f.geometry.coordinates[0];
      const lons = ring.map((p) => p[0]);
      const lats = ring.map((p) => p[1]);
      // Keep the square clear of the sidebar and the drawer; fall back to plain padding on narrow screens.
      const pad = insets(m, true);
      const room = m.getContainer().clientWidth - pad.left - pad.right;
      m.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], {
        padding: room > 240 ? { ...pad, top: 120, bottom: 120 } : 40, maxZoom: 14.5, duration: 800,
      });
    };
    // A zone chosen before the map's layers exist (e.g. by the tour right after load) is applied once they do.
    if (m.getLayer("dots-selected")) apply();
    else m.once("load", apply);
  }, [selectedId, squares]);

  // Keep the GeoJSON source in sync if the data object changes.
  useEffect(() => {
    (map.current?.getSource("squares") as GeoJSONSource | undefined)?.setData(dotsOf(squares) as never);
  }, [squares]);

  return <div ref={container} className="map" />;
}
