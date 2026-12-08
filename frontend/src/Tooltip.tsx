import type { Square } from "./types";
import { degC, pct, statusText } from "./format";
import { STATUS_COLOURS } from "./colours";

interface Props {
  square: Square;
  x: number;
  y: number;
}

/** Hover preview for one square. Positioned near the cursor, flipped near the edges. */
export function Tooltip({ square: s, x, y }: Props) {
  const flipX = x > window.innerWidth - 300;
  const flipY = y > window.innerHeight - 220;
  const style = {
    left: flipX ? undefined : x + 14,
    right: flipX ? window.innerWidth - x + 14 : undefined,
    top: flipY ? undefined : y + 14,
    bottom: flipY ? window.innerHeight - y + 14 : undefined,
  };
  return (
    <div className="tooltip" style={style} role="tooltip">
      <div className="tooltip-title">
        {s.area} <span className="muted">· {s.id}</span>
      </div>
      <div className="tooltip-status" style={{ borderColor: STATUS_COLOURS[s.reason] }}>
        {statusText(s)}
      </div>
      <table>
        <tbody>
          <tr>
            <th>Greenery</th>
            <td>
              {pct(s.green)}
              {s.green_gap > 0 && <span className="muted"> ({s.green_gap.toFixed(1)} pts short)</span>}
            </td>
          </tr>
          <tr>
            <th>Est. daily max</th>
            <td>
              {degC(s.tmax)}
              {s.temp_gap > 0 && <span className="muted"> (+{s.temp_gap.toFixed(1)}°C over)</span>}
            </td>
          </tr>
          <tr>
            <th>Tree canopy</th>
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
