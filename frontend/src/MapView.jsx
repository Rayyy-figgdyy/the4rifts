import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { REGIONS } from "./regions.js";

const STYLES = {
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
};
const CENTER = [103.82, 1.352];
const ZOOM = 10.3;

function fillColor(colorBy, theme) {
  if (colorBy === "land") {
    const lo = theme === "dark" ? "#2b3a35" : "#e3eee8";
    return [
      "interpolate", ["linear"], ["get", "land_fraction"],
      0, lo,
      1, "#1b7f5c",
    ];
  }
  const match = ["match", ["get", "region"]];
  for (const r of REGIONS) match.push(r.name, r.color);
  match.push("#999999");
  return match;
}

function layerFilter(activeRegions, showExcluded) {
  const f = ["all", ["in", ["get", "region"], ["literal", activeRegions]]];
  if (!showExcluded) f.push(["!", ["get", "priority_excluded"]]);
  return f;
}

export default function MapView({
  grid,
  theme,
  colorBy,
  activeRegions,
  showExcluded,
  selectedId,
  onSelect,
  resetKey,
}) {
  const container = useRef(null);
  const mapRef = useRef(null);
  const popupRef = useRef(null);
  const hoverId = useRef(null);
  const selectedRef = useRef(null);
  // Latest props, read by map callbacks that outlive a single render.
  const latest = useRef({});
  latest.current = { grid, theme, colorBy, activeRegions, showExcluded, selectedId, onSelect };

  const addGrid = () => {
    const map = mapRef.current;
    const { grid, theme, colorBy, activeRegions, showExcluded } = latest.current;
    if (!map || !grid || map.getSource("grid")) return;
    map.addSource("grid", { type: "geojson", data: grid, promoteId: "cell_id" });
    const filter = layerFilter(activeRegions, showExcluded);
    map.addLayer({
      id: "grid-fill",
      type: "fill",
      source: "grid",
      filter,
      paint: {
        "fill-color": fillColor(colorBy, theme),
        "fill-opacity": [
          "case",
          ["boolean", ["feature-state", "hover"], false], 0.8,
          0.5,
        ],
      },
    });
    map.addLayer({
      id: "grid-line",
      type: "line",
      source: "grid",
      filter,
      paint: {
        "line-color": theme === "dark" ? "#ffffff" : "#2b2f36",
        "line-opacity": 0.18,
        "line-width": 0.6,
      },
    });
    map.addLayer({
      id: "grid-excluded",
      type: "line",
      source: "grid",
      filter: ["all", filter, ["get", "priority_excluded"]],
      paint: { "line-color": "#d63a2f", "line-width": 1, "line-opacity": 0.8 },
    });
    map.addLayer({
      id: "grid-selected",
      type: "line",
      source: "grid",
      paint: {
        "line-color": theme === "dark" ? "#ffffff" : "#111111",
        "line-width": [
          "case",
          ["boolean", ["feature-state", "selected"], false], 3,
          0,
        ],
      },
    });
    if (latest.current.selectedId) setSelectedState(latest.current.selectedId);
  };

  const setSelectedState = (id) => {
    const map = mapRef.current;
    if (!map?.getSource("grid")) return;
    if (selectedRef.current)
      map.setFeatureState({ source: "grid", id: selectedRef.current }, { selected: false });
    if (id) map.setFeatureState({ source: "grid", id }, { selected: true });
    selectedRef.current = id;
  };

  // Create the map once.
  useEffect(() => {
    const map = new maplibregl.Map({
      container: container.current,
      style: STYLES[latest.current.theme],
      center: CENTER,
      zoom: ZOOM,
      attributionControl: false,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.AttributionControl({ compact: false }), "bottom-left");
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    popupRef.current = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      className: "tip",
    });

    map.on("style.load", addGrid);

    map.on("mousemove", "grid-fill", (e) => {
      const f = e.features?.[0];
      if (!f) return;
      map.getCanvas().style.cursor = "pointer";
      if (hoverId.current !== f.id) {
        if (hoverId.current != null)
          map.setFeatureState({ source: "grid", id: hoverId.current }, { hover: false });
        hoverId.current = f.id;
        map.setFeatureState({ source: "grid", id: f.id }, { hover: true });
      }
      const p = f.properties;
      popupRef.current
        .setLngLat(e.lngLat)
        .setHTML(
          `<strong>${p.planning_area}</strong>` +
            `<span>Greenery –</span><span>Max temp –</span>` +
            `<span>${p.priority_excluded ? "Offshore, not prioritised" : "Not yet assessed"}</span>`
        )
        .addTo(map);
    });
    map.on("mouseleave", "grid-fill", () => {
      map.getCanvas().style.cursor = "";
      if (hoverId.current != null)
        map.setFeatureState({ source: "grid", id: hoverId.current }, { hover: false });
      hoverId.current = null;
      popupRef.current.remove();
    });
    map.on("click", "grid-fill", (e) => {
      const f = e.features?.[0];
      if (f) latest.current.onSelect({ ...f.properties });
    });

    return () => map.remove();
  }, []);

  // Add the grid once the data arrives.
  useEffect(() => {
    const map = mapRef.current;
    if (!grid || !map) return;
    if (map.isStyleLoaded()) addGrid();
    else map.once("style.load", addGrid);
  }, [grid]);

  // Switch basemap with the theme; the grid is re-added on style.load.
  const firstTheme = useRef(true);
  useEffect(() => {
    if (firstTheme.current) {
      firstTheme.current = false;
      return;
    }
    mapRef.current?.setStyle(STYLES[theme]);
  }, [theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.getLayer("grid-fill"))
      map.setPaintProperty("grid-fill", "fill-color", fillColor(colorBy, theme));
  }, [colorBy, theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map?.getLayer("grid-fill")) return;
    const filter = layerFilter(activeRegions, showExcluded);
    map.setFilter("grid-fill", filter);
    map.setFilter("grid-line", filter);
    map.setFilter("grid-excluded", ["all", filter, ["get", "priority_excluded"]]);
  }, [activeRegions, showExcluded, grid]);

  useEffect(() => setSelectedState(selectedId), [selectedId]);

  useEffect(() => {
    if (resetKey > 0) mapRef.current?.flyTo({ center: CENTER, zoom: ZOOM });
  }, [resetKey]);

  return <div ref={container} className="map" />;
}
