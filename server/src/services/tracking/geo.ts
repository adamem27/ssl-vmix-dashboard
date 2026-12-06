/** Small geodesy helpers for race-course distances (a few km: a local flat projection is accurate to < 0.1 %). */

export interface LatLng { lat: number; lng: number }

const R = 6371008.8; // mean Earth radius, m
const rad = (d: number) => (d * Math.PI) / 180;

export function distance(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing a → b, degrees 0–360. */
export function bearing(a: LatLng, b: LatLng): number {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/** Point at `dist` metres from `a` along `brg` degrees. */
export function destination(a: LatLng, brg: number, dist: number): LatLng {
  const d = dist / R;
  const t = rad(brg);
  const lat1 = rad(a.lat);
  const lng1 = rad(a.lng);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(t));
  const lng2 = lng1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: (lat2 * 180) / Math.PI, lng: (((lng2 * 180) / Math.PI + 540) % 360) - 180 };
}

export function midpoint(points: LatLng[]): LatLng | null {
  if (!points.length) return null;
  return { lat: points.reduce((s, p) => s + p.lat, 0) / points.length, lng: points.reduce((s, p) => s + p.lng, 0) / points.length };
}

/** Smallest signed difference b − a between two headings, −180…180. */
export function headingDelta(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180;
}

/** Local x/y in metres around an origin (equirectangular). */
export function toXY(o: LatLng, p: LatLng) {
  return { x: rad(p.lng - o.lng) * Math.cos(rad(o.lat)) * R, y: rad(p.lat - o.lat) * R };
}

/** Whether segment p1→p2 crosses segment a→b (a gate or finish line). */
export function crosses(p1: LatLng, p2: LatLng, a: LatLng, b: LatLng): boolean {
  const o = a;
  const P1 = toXY(o, p1), P2 = toXY(o, p2), A = toXY(o, a), B = toXY(o, b);
  const cross = (u: { x: number; y: number }, v: { x: number; y: number }, w: { x: number; y: number }) => (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x);
  const d1 = cross(A, B, P1), d2 = cross(A, B, P2), d3 = cross(P1, P2, A), d4 = cross(P1, P2, B);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
