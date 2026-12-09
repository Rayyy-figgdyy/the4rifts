import type { Mode } from "./types";
import { SCALES, STATUS_COLOURS, gradientCss } from "./colours";
import { HEAT_LABEL, type TimeOfDay } from "./timeOfDay";

/**
 * Compact legend pill over the bottom-left of the map. In the default view it shows the square colours in three
 * plain groups; in the other views it shows that view's colour scale. The full legend stays in the left panel.
 */
export function MapLegend({ mode, time }: { mode: Mode; time: TimeOfDay }) {
  if (mode === "status") {
    return (
      <div className="map-legend" role="group" aria-label="Map legend">
        <span className="map-legend-item" title="Heat 32°C or cooler and at least 50% green cover.">
          <i style={{ background: STATUS_COLOURS[""] }} />
          Target met
        </span>
        <span
          className="map-legend-item"
          title="Orange: needs more greenery. Purple: too hot in afternoons. Each misses one of the two goals."
        >
          <i style={{ background: STATUS_COLOURS.greenery }} />
          <i style={{ background: STATUS_COLOURS.temperature }} />
          One goal missed
        </span>
        <span className="map-legend-item" title="Too hot in afternoons and not green enough: both goals are missed.">
          <i style={{ background: STATUS_COLOURS["greenery and temperature"] }} />
          Priority hotspot
        </span>
      </div>
    );
  }
  const scale = SCALES[mode];
  const min = scale.stops[0][0];
  const max = scale.stops[scale.stops.length - 1][0];
  return (
    <div className="map-legend" role="group" aria-label="Map legend">
      <span className="map-legend-item">{mode === "temperature" ? scale.title.replace("Afternoon heat", HEAT_LABEL[time]) : scale.title}</span>
      <span className="map-legend-item">
        {min}
        {scale.unit}
        <b className="map-legend-bar" style={{ background: gradientCss(scale.stops) }} />
        {max}
        {scale.unit}
      </span>
    </div>
  );
}
