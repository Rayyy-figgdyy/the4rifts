import { useLayoutEffect, useRef, useState } from "react";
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

const GAP = 14;
/** Extra clearance kept around Ranger Ah Boy and his speech bubble. */
const CLEAR = 8;

type Box = { left: number; top: number; right: number; bottom: number };
const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** Ranger Ah Boy and his speech bubble, in map coordinates, padded by CLEAR. */
function mascotBoxes(mapLeft: number, mapTop: number): Box[] {
  return [...document.querySelectorAll(".ranger-mascot, .ranger-bubble")]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({ left: r.left - mapLeft - CLEAR, top: r.top - mapTop - CLEAR, right: r.right - mapLeft + CLEAR, bottom: r.bottom - mapTop + CLEAR }));
}

/**
 * Hover preview for one square, next to the cursor. It tries the four corners around the cursor (below right first),
 * then the same corners slid along the edge to fit, then spots beside Ranger Ah Boy and his bubble. It takes the first
 * that stays inside the open map, clear of them and off the cursor; if none is fully clear, the one overlapping least.
 */
export function Tooltip({ square: s, x, y, rightInset = 0, subzone, heatLabel = "Afternoon heat" }: Props) {
  // x and y are relative to the map, which no longer starts at the window's left edge.
  const map = document.querySelector(".map-wrap");
  const mapRect = map?.getBoundingClientRect();
  const width = map?.clientWidth ?? window.innerWidth;
  const height = map?.clientHeight ?? window.innerHeight;
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 270, h: 190 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && (Math.abs(el.offsetWidth - size.w) > 1 || Math.abs(el.offsetHeight - size.h) > 1)) setSize({ w: el.offsetWidth, h: el.offsetHeight });
  });
  const avoid = mascotBoxes(mapRect?.left ?? 0, mapRect?.top ?? 0);
  const maxRight = width - rightInset;
  const fit = (p: { left: number; top: number }) => {
    const left = Math.max(4, Math.min(p.left, maxRight - size.w - 4));
    const top = Math.max(4, Math.min(p.top, height - size.h - 4));
    return { left, top, right: left + size.w, bottom: top + size.h };
  };
  const corners = [
    { left: x + GAP, top: y + GAP },
    { left: x - GAP - size.w, top: y + GAP },
    { left: x + GAP, top: y - GAP - size.h },
    { left: x - GAP - size.w, top: y - GAP - size.h },
  ];
  // Beside each thing to avoid: left of it, right of it, above it, at the cursor's height where possible.
  const beside = avoid.flatMap((a) => [
    { left: a.left - size.w - 4, top: y - size.h / 2 },
    { left: a.right + 4, top: y - size.h / 2 },
    { left: x - size.w / 2, top: a.top - size.h - 4 },
  ]);
  const candidates: Box[] = [...corners.map((p) => ({ ...p, right: p.left + size.w, bottom: p.top + size.h })), ...corners.map(fit), ...beside.map(fit)];
  const coversCursor = (b: Box) => x >= b.left - 4 && x <= b.right + 4 && y >= b.top - 4 && y <= b.bottom + 4;
  const inside = (b: Box) => b.left >= 4 && b.top >= 4 && b.right <= maxRight - 4 && b.bottom <= height - 4 && !coversCursor(b);
  const overlapArea = (b: Box) =>
    avoid.reduce((t, a) => t + Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)), 0);
  const pick =
    candidates.find((b) => inside(b) && !avoid.some((a) => overlaps(a, b))) ??
    [...candidates].sort((a, b) => Number(inside(b)) - Number(inside(a)) || overlapArea(a) - overlapArea(b))[0];
  const style = {
    left: Math.max(4, Math.min(pick.left, maxRight - size.w - 4)),
    top: Math.max(4, Math.min(pick.top, height - size.h - 4)),
  };
  return (
    <div className="tooltip" style={style} role="tooltip" ref={ref}>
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
