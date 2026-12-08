/**
 * Clipping to Singapore's coastline (URA MP2019 outline, data/singapore_outline.geojson), so the grid squares
 * and the satellite photo stay on Singapore while the basemap shows the neighbouring land around it.
 */
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import type { Square } from "./types";

type Pt = number[];
type Ring = Pt[];
export type Land = { type: "MultiPolygon"; coordinates: Ring[][] };

const signedArea = (r: Ring) => {
  let a = 0;
  for (let i = 0; i < r.length - 1; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
  return a / 2;
};

/**
 * Sutherland–Hodgman: clip a ring (any shape) to a convex ring (a grid square). Where the ring leaves and
 * re-enters the square, the result has zero-width joins along the square's edge, which fill invisibly.
 */
function clipRing(subject: Ring, clip: Ring): Ring {
  const dir = Math.sign(signedArea(clip)) || 1;
  const inside = (p: Pt, a: Pt, b: Pt) => dir * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) >= 0;
  const cross = (p: Pt, q: Pt, a: Pt, b: Pt): Pt => {
    const [x1, y1, x2, y2, x3, y3, x4, y4] = [p[0], p[1], q[0], q[1], a[0], a[1], b[0], b[1]];
    const d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if (d === 0) return q;
    const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d;
    return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
  };
  let out = subject.slice(0, -1);
  for (let i = 0; i < clip.length - 1 && out.length; i++) {
    const [a, b] = [clip[i], clip[i + 1]];
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const cur = input[j];
      const prev = input[(j + input.length - 1) % input.length];
      const curIn = inside(cur, a, b);
      if (curIn) {
        if (!inside(prev, a, b)) out.push(cross(prev, cur, a, b));
        out.push(cur);
      } else if (inside(prev, a, b)) {
        out.push(cross(prev, cur, a, b));
      }
    }
  }
  return out.length >= 3 ? [...out, out[0]] : [];
}

type Box = [number, number, number, number];
const bbox = (r: Ring): Box => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of r) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  return [x0, y0, x1, y1];
};
const overlaps = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/**
 * Each square cut to Singapore's land. Squares whose land the MP2019 outline misses (e.g. land reclaimed
 * since, which the grid's MP2025 boundaries include) keep their full shape, so no square disappears.
 */
export function clipSquares(
  squares: FeatureCollection<Polygon, Square>,
  land: Land,
): FeatureCollection<Polygon | MultiPolygon, Square> {
  const polys = land.coordinates.map((poly) => ({ poly, box: bbox(poly[0]) }));
  return {
    type: "FeatureCollection",
    features: squares.features.map((f) => {
      const sq = f.geometry.coordinates[0];
      const box = bbox(sq);
      const parts: Ring[][] = [];
      for (const { poly, box: pb } of polys) {
        if (!overlaps(box, pb)) continue;
        const outer = clipRing(poly[0], sq);
        if (!outer.length) continue;
        parts.push([outer, ...poly.slice(1).map((h) => clipRing(h, sq)).filter((h) => h.length)]);
      }
      const area = parts.reduce((t, p) => t + Math.abs(signedArea(p[0])) - p.slice(1).reduce((u, h) => u + Math.abs(signedArea(h)), 0), 0);
      if (area < 0.5 * f.properties.land * Math.abs(signedArea(sq))) return f;
      return { ...f, geometry: { type: "MultiPolygon", coordinates: parts } as MultiPolygon };
    }),
  };
}

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

/**
 * The satellite photo (warped to Web Mercator, corners [top-left, top-right, bottom-right, bottom-left])
 * drawn onto a canvas through Singapore's outline, so everything outside the coastline is transparent.
 */
export async function clippedPhoto(url: string, corners: [number, number][], land: Land): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas not available");
  const [west, north] = corners[0];
  const [east, south] = corners[2];
  const [yTop, yBottom] = [mercY(north), mercY(south)];
  const px = (lon: number) => ((lon - west) / (east - west)) * canvas.width;
  const py = (lat: number) => ((yTop - mercY(lat)) / (yTop - yBottom)) * canvas.height;
  ctx.beginPath();
  for (const poly of land.coordinates) {
    for (const ring of poly) {
      ring.forEach(([lon, lat], i) => (i ? ctx.lineTo(px(lon), py(lat)) : ctx.moveTo(px(lon), py(lat))));
      ctx.closePath();
    }
  }
  // Even-odd keeps holes (inlets) open and islands inside them filled.
  ctx.clip("evenodd");
  ctx.drawImage(img, 0, 0);
  return canvas;
}
