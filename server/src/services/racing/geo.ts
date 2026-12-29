// Small geometry helpers on a local flat projection (fine for race areas of a few km).
export interface LatLon {
  lat: number;
  lon: number;
}
export interface XY {
  x: number;
  y: number;
}

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Equirectangular projection around a reference point; meters, x east, y north. */
export function project(p: LatLon, ref: LatLon): XY {
  let dLon = p.lon - ref.lon;
  if (dLon > 180) dLon -= 360; else if (dLon < -180) dLon += 360; // across the date line
  return { x: rad(dLon) * Math.cos(rad(ref.lat)) * R, y: rad(p.lat - ref.lat) * R };
}

/** The other way round: metres from the reference point to latitude and longitude. */
export const unproject = (q: XY, ref: LatLon): LatLon => ({ lat: ref.lat + q.y / rad(1) / R, lon: ref.lon + q.x / (rad(1) * R * Math.cos(rad(ref.lat))) });

export const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);

/** Signed side of point p relative to the directed line a->b: >0 left, <0 right. */
export const side = (a: XY, b: XY, p: XY) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

/** Where segment p1->p2 crosses segment a->b: fraction t along p1->p2 (0..1), or null. */
export function crossing(p1: XY, p2: XY, a: XY, b: XY): number | null {
  const rx = p2.x - p1.x, ry = p2.y - p1.y;
  const sx = b.x - a.x, sy = b.y - a.y;
  const d = rx * sy - ry * sx;
  if (d === 0) return null;
  const t = ((a.x - p1.x) * sy - (a.y - p1.y) * sx) / d;
  const u = ((a.x - p1.x) * ry - (a.y - p1.y) * rx) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

/** Shortest distance from point c to segment p1->p2. */
export function segPointDist(p1: XY, p2: XY, c: XY): number {
  const dx = p2.x - p1.x, dy = p2.y - p1.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((c.x - p1.x) * dx + (c.y - p1.y) * dy) / l2));
  return dist({ x: p1.x + t * dx, y: p1.y + t * dy }, c);
}
