/**
 * Live readings from NEA via data.gov.sg (public, no key, CORS allowed).
 * Each reading is taken from the station nearest to the square.
 * Results are cached for 5 minutes so clicking around doesn't refetch.
 */

const BASE = "https://api-open.data.gov.sg/v2/real-time/api/";
const CACHE_MS = 5 * 60 * 1000;

export interface StationReading {
  value: number;
  stationName: string;
  distanceKm: number;
  timestamp: string;
}

export interface HeatStress extends StationReading {
  level: string;
}

export interface LiveReadings {
  temperature?: StationReading;
  humidity?: StationReading;
  heatStress?: HeatStress;
  errors: string[];
}

interface Point {
  id: string;
  name: string;
  lat: number;
  lon: number;
  value: number;
  extra?: string;
  timestamp: string;
}

const cache = new Map<string, { at: number; points: Promise<Point[]> }>();

function cached(key: string, load: () => Promise<Point[]>): Promise<Point[]> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.points;
  const points = load();
  cache.set(key, { at: Date.now(), points });
  points.catch(() => cache.delete(key));
  return points;
}

/** Air temperature or relative humidity: { stations, readings: [{ timestamp, data: [{stationId, value}] }] }. */
async function stationEndpoint(endpoint: string): Promise<Point[]> {
  const r = await fetch(BASE + endpoint);
  if (!r.ok) throw new Error(`${endpoint}: HTTP ${r.status}`);
  const d = (await r.json()).data;
  const latest = d.readings[0];
  const stations = new Map<string, { name: string; location: { latitude: number; longitude: number } }>(
    d.stations.map((s: { id: string }) => [s.id, s]),
  );
  return latest.data.flatMap((x: { stationId: string; value: number }) => {
    const s = stations.get(x.stationId);
    if (!s) return [];
    return [{ id: x.stationId, name: s.name, lat: s.location.latitude, lon: s.location.longitude, value: x.value, timestamp: latest.timestamp }];
  });
}

/** Heat stress (WBGT), every 15 minutes: records[0].item.readings[]. */
async function wbgtEndpoint(): Promise<Point[]> {
  const r = await fetch(BASE + "weather?api=wbgt");
  if (!r.ok) throw new Error(`WBGT: HTTP ${r.status}`);
  const rec = (await r.json()).data.records[0];
  return rec.item.readings.map(
    (x: { station: { id: string; name: string }; location: { latitude: string; longitude: string }; wbgt: string; heatStress: string }) => ({
      id: x.station.id,
      name: x.station.name,
      lat: Number(x.location.latitude),
      lon: Number(x.location.longitude),
      value: Number(x.wbgt),
      extra: x.heatStress,
      timestamp: rec.datetime,
    }),
  );
}

function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
  return Math.sqrt(dLat * dLat + dLon * dLon) * 6371;
}

function nearest(points: Point[], lat: number, lon: number): StationReading & { extra?: string } {
  let best = points[0];
  let bestD = Infinity;
  for (const p of points) {
    const d = distanceKm(lat, lon, p.lat, p.lon);
    if (d < bestD) [best, bestD] = [p, d];
  }
  return { value: best.value, stationName: best.name, distanceKm: bestD, timestamp: best.timestamp, extra: best.extra };
}

export async function liveReadings(lat: number, lon: number): Promise<LiveReadings> {
  const [t, h, w] = await Promise.allSettled([
    cached("temp", () => stationEndpoint("air-temperature")),
    cached("rh", () => stationEndpoint("relative-humidity")),
    cached("wbgt", wbgtEndpoint),
  ]);
  const out: LiveReadings = { errors: [] };
  if (t.status === "fulfilled" && t.value.length) out.temperature = nearest(t.value, lat, lon);
  else if (t.status === "rejected") out.errors.push(String(t.reason));
  if (h.status === "fulfilled" && h.value.length) out.humidity = nearest(h.value, lat, lon);
  else if (h.status === "rejected") out.errors.push(String(h.reason));
  if (w.status === "fulfilled" && w.value.length) {
    const n = nearest(w.value, lat, lon);
    out.heatStress = { ...n, level: n.extra ?? "" };
  } else if (w.status === "rejected") out.errors.push(String(w.reason));
  return out;
}

export function timeAgo(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} h ago`;
}
