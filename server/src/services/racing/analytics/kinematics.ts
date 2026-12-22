// Speed and course over ground from raw positions. Trackers differ: some send SOG/COG, some do not, some send
// noisy values at 1 s. All analytics use the same derived values so that every tracker brand gives comparable numbers.
import { project, type LatLon } from '../geo.js';

export interface RawPt { t: number; lat: number; lon: number }
export interface KPt { t: number; lat: number; lon: number; x: number; y: number; sog: number; cog: number }

export const MS_TO_KN = 1.943844;
export const rad = (d: number) => (d * Math.PI) / 180;
export const deg = (r: number) => (r * 180) / Math.PI;
export const norm360 = (a: number) => ((a % 360) + 360) % 360;
/** signed smallest difference b - a, in -180..180 */
export const angSigned = (a: number, b: number) => ((b - a + 540) % 360) - 180;
export const angDiff = (a: number, b: number) => Math.abs(angSigned(a, b));
/** bearing (deg, 0 = north, clockwise) of the vector dx (east), dy (north) */
export const bearingXY = (dx: number, dy: number) => norm360(deg(Math.atan2(dx, dy)));

/** Weighted circular mean of angles in degrees; null when the vectors cancel out. */
export function circMean(angles: number[], weights?: number[]): number | null {
  let sx = 0, sy = 0, w = 0;
  angles.forEach((a, i) => { const k = weights?.[i] ?? 1; sx += Math.sin(rad(a)) * k; sy += Math.cos(rad(a)) * k; w += k; });
  if (!w || Math.hypot(sx, sy) / w < 1e-3) return null;
  return bearingXY(sx, sy);
}

/**
 * Resamples a track to a regular grid (default 1 s) by linear interpolation, without bridging gaps longer than `maxGapMs`,
 * then derives SOG (knots) and COG (degrees) by a central difference over ±`halfMs`. The result is in time order.
 */
export function kinematics(pts: RawPt[], ref: LatLon, opts: { stepMs?: number; halfMs?: number; maxGapMs?: number } = {}): KPt[] {
  const step = opts.stepMs ?? 1000, half = opts.halfMs ?? 2000, maxGap = opts.maxGapMs ?? 15_000;
  const src = [...pts].filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)).sort((a, b) => a.t - b.t);
  if (src.length < 2) return [];
  const grid: { t: number; x: number; y: number; lat: number; lon: number }[] = [];
  let t = Math.ceil(src[0].t / step) * step;
  for (let i = 0; i < src.length - 1; i++) {
    const a = src[i], b = src[i + 1];
    if (b.t <= a.t) continue;
    if (b.t - a.t > maxGap) { t = Math.ceil(b.t / step) * step; continue; }
    for (; t <= b.t; t += step) {
      if (t < a.t) continue;
      const f = (t - a.t) / (b.t - a.t);
      const lat = a.lat + (b.lat - a.lat) * f, lon = a.lon + (b.lon - a.lon) * f;
      const xy = project({ lat, lon }, ref);
      grid.push({ t, lat, lon, x: xy.x, y: xy.y });
    }
  }
  const k = Math.max(1, Math.round(half / step));
  const out: KPt[] = [];
  for (let i = 0; i < grid.length; i++) {
    let j0 = Math.max(0, i - k), j1 = Math.min(grid.length - 1, i + k);
    // never difference across a gap
    while (j0 < i && grid[i].t - grid[j0].t > k * step) j0++;
    while (j1 > i && grid[j1].t - grid[i].t > k * step) j1--;
    const a = grid[j0], b = grid[j1];
    const dt = (b.t - a.t) / 1000;
    const dx = b.x - a.x, dy = b.y - a.y;
    const sog = dt > 0 ? (Math.hypot(dx, dy) / dt) * MS_TO_KN : 0;
    const cog = dt > 0 && Math.hypot(dx, dy) > 0.05 ? bearingXY(dx, dy) : out.length ? out[out.length - 1].cog : 0;
    out.push({ ...grid[i], sog, cog });
  }
  return out;
}

/** Index of the last point at or before t (binary search), -1 if none. */
export function indexAt(pts: { t: number }[], t: number): number {
  let lo = 0, hi = pts.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m].t <= t) lo = m + 1; else hi = m; }
  return lo - 1;
}

/** Interpolated state at time t, or null outside the track or inside a gap. */
export function stateAt(pts: KPt[], t: number, maxGapMs = 15_000): KPt | null {
  const i = indexAt(pts, t);
  if (i < 0) return null;
  const a = pts[i], b = pts[i + 1];
  if (!b) return t - a.t <= maxGapMs ? a : null;
  if (b.t - a.t > maxGapMs) return t - a.t <= maxGapMs ? a : null;
  const f = (t - a.t) / (b.t - a.t || 1);
  return {
    t, lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f,
    sog: a.sog + (b.sog - a.sog) * f, cog: norm360(a.cog + angSigned(a.cog, b.cog) * f),
  };
}
