import type { Square } from "./types";
import { degC, greeneryNeed, heatOver, pct, statusText } from "./format";
import { STATUS_COLOURS } from "./colours";

interface Props {
  square: Square;
  x: number;
  y: number;
  /** Pixels on the right of the map covered by an open drawer; the tooltip flips to stay clear of it. */
  rightInset?: number;
  /** The zone's neighbourhood name, shown instead of its grid code. */
  subzone?: string;
  /** What the heat reading is called at the chosen time of day. */
  heatLabel?: string;
}

/** Hover preview for one square. Positioned near the cursor, flipped near the edges. */
export function Tooltip({ square: s, x, y, rightInset = 0, subzone, heatLabel = "Afternoon heat" }: Props) {
  // x and y are relative to the map, which no longer starts at the window's left edge.
  const map = document.querySelector(".map-wrap");
  const width = map?.clientWidth ?? window.innerWidth;
  const height = map?.clientHeight ?? window.innerHeight;
  const flipX = x > width - rightInset - 300;
  const flipY = y > height - 220;
  const style = {
    left: flipX ? undefined : x + 14,
    right: flipX ? width - x + 14 : undefined,
    top: flipY ? undefined : y + 14,
    bottom: flipY ? height - y + 14 : undefined,
  };
  return (
    <div className="tooltip" style={style} role="tooltip">
      <div className="tooltip-title">
        {s.area}
        {subzone && subzone.toLowerCase() !== s.area.toLowerCase() && <span className="muted"> · {subzone}</span>}
      </div>
      <div className="tooltip-status" style={{ borderColor: STATUS_COLOURS[s.reason] }}>
        {statusText(s)}
      </div>
      <table>
        <tbody>
          <tr>
            <th>Green cover</th>
            <td>
              {pct(s.green)}
              {greeneryNeed(s) && <div className="muted">{greeneryNeed(s)}</div>}
            </td>
          </tr>
          <tr>
            <th>{heatLabel}</th>
            <td>
              {degC(s.tmax)}
              {heatOver(s) && <div className="muted">{heatOver(s)}</div>}
            </td>
          </tr>
          <tr>
            <th>Tree shade</th>
            <td>{pct(s.canopy)}</td>
          </tr>
          {s.water >= 10 && (
            <tr>
              <th>Water</th>
              <td>{pct(s.water)}</td>
            </tr>
          )}
        </tbody>
      </table>
      {s.offshore && <div className="muted small">Offshore island: shown, not prioritised</div>}
      {s.land < 0.5 && <div className="muted small">Mostly sea: {Math.round(s.land * 100)}% of the square is land</div>}
    </div>
  );
}
