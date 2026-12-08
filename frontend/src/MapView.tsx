import { useEffect, useRef } from "react";
import maplibregl, { type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { FeatureCollection, Polygon } from "geojson";
import type { Meta, Mode, Square } from "./types";
import { fillColour } from "./colours";

interface Props {
  squares: FeatureCollection<Polygon, Square>;
  meta: Meta;
  mode: Mode;
  showSatellite: boolean;
  selectedId: string | null;
  onHover: (square: Square | null, x: number, y: number) => void;
  onSelect: (id: string | null) => void;
}

const ISLAND: [[number, number], [number, number]] = [[103.6, 1.19], [104.1, 1.475]];

/** Sea colour, shared by the basemap's water, the map container and the page (see styles.css). */
export const SEA = "#cbd5e1";
/** Singapore's land, slightly brighter than the sea, and its coastline stroke. */
const LAND = "#f1f5f9";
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
  // The background is the land colour in this style; outside Singapore the mask covers it.
  if (has("background")) m.setPaintProperty("background", "background-color", LAND);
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
// Frame for the mask, well beyond the map's pan limits.
const FRAME = [[102.6, 0.6], [105.0, 0.6], [105.0, 2.1], [102.6, 2.1], [102.6, 0.6]];
/**
 * Area left visible: all of Singapore plus a strip of Johor north of the Strait, for context. The southern
 * edge runs through the Singapore Strait, north of Batam and the other Riau islands, so Indonesia stays
 * hidden. Clockwise; checked to contain every point of the Singapore outline.
 */
const CONTEXT = [
  [103.56, 1.505], [104.14, 1.505], [104.14, 1.3], [104.05, 1.25], [103.9, 1.215],
  [103.8, 1.18], [103.725, 1.147], [103.64, 1.16], [103.56, 1.25], [103.56, 1.505],
];
/** Opacity of the sea-coloured veil over the Johor strip, so Singapore stands out. */
const NEIGHBOUR_VEIL = 0.55;
/**
 * The veil covers everything in CONTEXT except Singapore's land. With the satellite photo on it turns fully
 * opaque, which clips the photo to the coastline: no rectangular photo edge across Johor or the sea.
 */
const veilOpacity = (m: maplibregl.Map) =>
  m.getLayer("satellite") && m.getLayoutProperty("satellite", "visibility") === "visible" ? 1 : NEIGHBOUR_VEIL;

type Ring = number[][];
const reversed = (r: Ring) => [...r].reverse();

/**
 * Focus on Singapore: hide everything outside CONTEXT with sea colour, fade the Johor strip inside it
 * with a translucent veil, and keep only place labels inside Singapore. Land rings are counter-clockwise
 * and holes clockwise, so in the veil the land rings are flipped to act as holes, and land holes become
 * veil polygons.
 */
async function showSingaporeOnly(m: maplibregl.Map) {
  const r = await fetch(OUTLINE_URL);
  if (!r.ok) throw new Error(`${OUTLINE_URL}: HTTP ${r.status}`);
  const outline = await r.json();
  const land = outline.features[0].geometry as { type: "MultiPolygon"; coordinates: Ring[][] };
  const mask = { type: "Polygon", coordinates: [FRAME, CONTEXT] };
  const veil = {
    type: "MultiPolygon",
    coordinates: [
      [reversed(CONTEXT), ...land.coordinates.map((poly) => reversed(poly[0]))],
      ...land.coordinates.flatMap((poly) => poly.slice(1).map((hole) => [reversed(hole)])),
    ],
  };
  m.addSource("sg-mask", {
    type: "geojson",
    data: { type: "Feature", properties: {}, geometry: mask } as never,
    attribution: OUTLINE_ATTRIBUTION,
  });
  m.addSource("sg-veil", { type: "geojson", data: { type: "Feature", properties: {}, geometry: veil } as never });
  // Above the basemap and the satellite photo, below the grid squares.
  const beforeSquares = m.getLayer("squares-fill") ? "squares-fill" : undefined;
  m.addLayer(
    { id: "sg-veil", type: "fill", source: "sg-veil", paint: { "fill-color": SEA, "fill-opacity": veilOpacity(m), "fill-antialias": false } },
    beforeSquares,
  );
  m.addLayer(
    { id: "sg-mask", type: "fill", source: "sg-mask", paint: { "fill-color": SEA, "fill-antialias": false } },
    beforeSquares,
  );
  // Crisp coastline, under the grid squares, so the island's outline stays clear when zoomed out.
  m.addSource("sg-land", { type: "geojson", data: { type: "Feature", properties: {}, geometry: land } as never });
  m.addLayer(
    {
      id: "sg-coast",
      type: "line",
      source: "sg-land",
      paint: { "line-color": COAST, "line-width": 1.5 },
      layout: { "line-join": "round" },
    },
    m.getLayer("squares-fill") ? "squares-fill" : undefined,
  );
  for (const id of PLACE_LABELS) {
    if (!m.getLayer(id)) continue;
    const current = m.getFilter(id);
    const within = ["within", land];
    m.setFilter(id, (current ? ["all", current, within] : within) as never);
  }
}

/** Screen space covered by the floating sidebar (desktop only; on phones it sits below the map). */
function insets(m: maplibregl.Map, drawerOpen = false) {
  const wide = m.getContainer().clientWidth > 760 && window.innerWidth > 760;
  return {
    left: wide ? 352 + 24 : 24,
    right: wide && drawerOpen ? 456 + 24 : 56,
    top: 24,
    bottom: 32,
  };
}

/**
 * Stop zooming out past the whole-island view and panning away from Singapore. The limits follow the
 * screen size: min zoom is where the island just fits beside the sidebar, and the pan bounds are a bit
 * larger than the view at that zoom.
 */
function constrain(m: maplibregl.Map) {
  m.setMaxBounds(null);
  m.setMinZoom(0);
  const cam = m.cameraForBounds(ISLAND, { padding: insets(m) });
  if (!cam || cam.zoom == null || !cam.center) return;
  const minZoom = cam.zoom - 0.3;
  const c = maplibregl.LngLat.convert(cam.center);
  const { clientWidth: w, clientHeight: h } = m.getContainer();
  // Degrees per pixel at minZoom (512 px tiles; Singapore is close enough to the equator to use one scale).
  const deg = 360 / (512 * 2 ** minZoom);
  const halfW = (w * deg) / 2 + 0.03;
  const halfH = (h * deg) / 2 + 0.03;
  m.setMinZoom(minZoom);
  m.setMaxBounds([[c.lng - halfW, c.lat - halfH], [c.lng + halfW, c.lat + halfH]]);
}

const fitIsland = (m: maplibregl.Map, duration = 0) => m.fitBounds(ISLAND, { padding: insets(m), duration });

/** Bottom-right button that re-centres Singapore, like lepak's fit-to-bounds button. */
class ResetControl {
  private box?: HTMLDivElement;
  onAdd(m: maplibregl.Map) {
    const box = document.createElement("div");
    box.className = "maplibregl-ctrl maplibregl-ctrl-group";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "reset-view";
    b.title = "Reset view";
    b.setAttribute("aria-label", "Reset view: centre Singapore");
    b.innerHTML =
      '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">' +
      '<path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>';
    b.onclick = () => fitIsland(m, 700);
    box.appendChild(b);
    this.box = box;
    return box;
  }
  onRemove() {
    this.box?.remove();
  }
}

export function MapView({ squares, meta, mode, showSatellite, selectedId, onHover, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const hovered = useRef<string | null>(null);
  const callbacks = useRef({ onHover, onSelect });
  callbacks.current = { onHover, onSelect };

  // Create the map once.
  useEffect(() => {
    if (!container.current) return;
    const m = new maplibregl.Map({
      container: container.current,
      style: BASEMAP_STYLE,
      // Fit the whole island (Tuas to Changi) beside the sidebar, whatever the screen size.
      bounds: ISLAND,
      fitBoundsOptions: { padding: { left: 376, right: 56, top: 24, bottom: 32 } },
      maxZoom: 17,
      attributionControl: { compact: false },
    });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.addControl(new ResetControl(), "bottom-right");
    fitIsland(m);
    constrain(m);
    const onResize = () => {
      constrain(m);
      if (m.getZoom() < m.getMinZoom()) fitIsland(m);
    };
    m.on("resize", onResize);

    m.on("load", () => {
      tuneBasemap(m);
      // Our layers go under the basemap's labels, so town names stay readable on top of the squares.
      const beforeLabels = m.getStyle().layers.find((l) => l.type === "symbol")?.id;
      m.addSource("satellite", { type: "image", url: meta.satellite.url, coordinates: meta.satellite.coordinates as never });
      m.addLayer({
        id: "satellite",
        type: "raster",
        source: "satellite",
        layout: { visibility: "none" },
        paint: { "raster-fade-duration": 0 },
      }, beforeLabels);
      m.addSource("squares", { type: "geojson", data: squares, promoteId: "id" });
      m.addLayer({
        id: "squares-fill",
        type: "fill",
        source: "squares",
        paint: {
          "fill-color": fillColour(mode),
          "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.85, 0.62],
        },
      }, beforeLabels);
      m.addLayer({
        id: "squares-line",
        type: "line",
        source: "squares",
        paint: { "line-color": "#ffffff", "line-width": 0.4, "line-opacity": 0.8 },
      }, beforeLabels);
      // Offshore squares: dashed outline, since they're left out of the priority list.
      m.addLayer({
        id: "squares-offshore",
        type: "line",
        source: "squares",
        filter: ["==", ["get", "offshore"], true],
        paint: { "line-color": "#555", "line-width": 0.8, "line-dasharray": [2, 2] },
      }, beforeLabels);
      m.addLayer({
        id: "squares-selected",
        type: "line",
        source: "squares",
        filter: ["==", ["get", "id"], ""],
        paint: { "line-color": "#111", "line-width": 3 },
      }, beforeLabels);

      showSingaporeOnly(m).catch((err) => console.warn("Singapore outline not loaded; showing the full basemap.", err));

      m.on("mousemove", "squares-fill", (e: MapLayerMouseEvent) => {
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
      m.on("mouseleave", "squares-fill", clearHover);
      // The drawer, sidebar and map controls sit over the map; leaving the canvas for any of them hides the tooltip.
      m.getCanvas().addEventListener("mouseleave", clearHover);
      m.on("movestart", clearHover);
      m.on("click", "squares-fill", (e: MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties.id as string | undefined;
        callbacks.current.onSelect(id ?? null);
      });
    });
    return () => m.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update colours when the mode changes.
  useEffect(() => {
    const m = map.current;
    if (m?.getLayer("squares-fill")) m.setPaintProperty("squares-fill", "fill-color", fillColour(mode));
  }, [mode]);

  // Satellite photo on/off; squares get more transparent over the photo.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => {
      m.setLayoutProperty("satellite", "visibility", showSatellite ? "visible" : "none");
      if (m.getLayer("sg-veil")) m.setPaintProperty("sg-veil", "fill-opacity", veilOpacity(m));
      m.setPaintProperty("squares-fill", "fill-opacity", [
        "case", ["boolean", ["feature-state", "hover"], false], showSatellite ? 0.6 : 0.85, showSatellite ? 0.32 : 0.62,
      ]);
    };
    if (m.getLayer("satellite")) apply();
    else m.once("load", apply);
  }, [showSatellite]);

  // Highlight and fly to the selected square.
  useEffect(() => {
    const m = map.current;
    if (!m?.getLayer("squares-selected")) return;
    m.setFilter("squares-selected", ["==", ["get", "id"], selectedId ?? ""]);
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
  }, [selectedId, squares]);

  // Keep the GeoJSON source in sync if the data object changes.
  useEffect(() => {
    (map.current?.getSource("squares") as GeoJSONSource | undefined)?.setData(squares);
  }, [squares]);

  return <div ref={container} className="map" />;
}
