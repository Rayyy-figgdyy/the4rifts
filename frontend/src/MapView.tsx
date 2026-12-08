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

const SINGAPORE: [number, number] = [103.82, 1.352];
const BOUNDS: [[number, number], [number, number]] = [[103.4, 1.05], [104.25, 1.6]];
const ISLAND: [[number, number], [number, number]] = [[103.6, 1.19], [104.1, 1.475]];

// OneMap (Singapore Land Authority) grey basemap.
const BASEMAP_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    onemap: {
      type: "raster",
      tiles: ["https://www.onemap.gov.sg/maps/tiles/Grey/{z}/{x}/{y}.png"],
      tileSize: 256,
      minzoom: 11,
      maxzoom: 19,
      attribution:
        '<img src="https://www.onemap.gov.sg/web-assets/images/logo/om_logo.png" style="height:14px;vertical-align:middle"/> ' +
        '<a href="https://www.onemap.gov.sg/" target="_blank" rel="noopener">OneMap</a> © contributors, ' +
        '<a href="https://www.sla.gov.sg/" target="_blank" rel="noopener">Singapore Land Authority</a>',
    },
  },
  layers: [
    { id: "background", type: "background", paint: { "background-color": "#e8edf0" } },
    { id: "onemap", type: "raster", source: "onemap" },
  ],
};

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
      center: SINGAPORE,
      zoom: 10.6,
      // Fit the whole island (Tuas to Changi) whatever the screen size.
      bounds: ISLAND,
      fitBoundsOptions: { padding: 24 },
      minZoom: 10,
      maxZoom: 17,
      maxBounds: BOUNDS,
      attributionControl: { compact: false },
    });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    m.on("load", () => {
      m.addSource("satellite", { type: "image", url: meta.satellite.url, coordinates: meta.satellite.coordinates as never });
      m.addLayer({
        id: "satellite",
        type: "raster",
        source: "satellite",
        layout: { visibility: "none" },
        paint: { "raster-fade-duration": 0 },
      });
      m.addSource("squares", { type: "geojson", data: squares, promoteId: "id" });
      m.addLayer({
        id: "squares-fill",
        type: "fill",
        source: "squares",
        paint: {
          "fill-color": fillColour(mode),
          "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.85, 0.62],
        },
      });
      m.addLayer({
        id: "squares-line",
        type: "line",
        source: "squares",
        paint: { "line-color": "#ffffff", "line-width": 0.4, "line-opacity": 0.8 },
      });
      // Offshore squares: dashed outline, since they're left out of the priority list.
      m.addLayer({
        id: "squares-offshore",
        type: "line",
        source: "squares",
        filter: ["==", ["get", "offshore"], true],
        paint: { "line-color": "#555", "line-width": 0.8, "line-dasharray": [2, 2] },
      });
      m.addLayer({
        id: "squares-selected",
        type: "line",
        source: "squares",
        filter: ["==", ["get", "id"], ""],
        paint: { "line-color": "#111", "line-width": 3 },
      });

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
    m.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], {
      padding: 160, maxZoom: 14.5, duration: 800,
    });
  }, [selectedId, squares]);

  // Keep the GeoJSON source in sync if the data object changes.
  useEffect(() => {
    (map.current?.getSource("squares") as GeoJSONSource | undefined)?.setData(squares);
  }, [squares]);

  return <div ref={container} className="map" />;
}
