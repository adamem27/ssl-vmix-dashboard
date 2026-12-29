// Where an event is sailed: a rectangle marked on the map. The 3D makes its shore, hills and buildings from it (docs/FEED-3D.md).
import { badRequest } from '../errors.js';
import { project } from './geo.js';

export interface Area { w: number; s: number; e: number; n: number }
/** 100 m to 30 km across, like the 3D takes it (src/engine/area.js there). */
export function cleanArea(v: unknown): Area {
  const a = v as Record<string, unknown>, k = ['w', 's', 'e', 'n'].map((x) => (typeof a?.[x] === 'number' ? (a[x] as number) : NaN));
  if (k.some((x) => !Number.isFinite(x))) throw badRequest('Race area: mark it on the map.');
  const r = (x: number) => Math.round(x * 1e5) / 1e5, o = { w: r(Math.min(k[0], k[2])), s: r(Math.min(k[1], k[3])), e: r(Math.max(k[0], k[2])), n: r(Math.max(k[1], k[3])) };
  if (o.s < -80 || o.n > 80 || o.w < -180 || o.e > 180) throw badRequest('Race area: it is outside the map.');
  const d = project({ lat: o.n, lon: o.e }, { lat: o.s, lon: o.w }), size = Math.max(Math.abs(d.x), d.y);
  if (size > 30_000 || o.e - o.w > 180) throw badRequest('Race area: 30 km across at most.');
  if (size < 100) throw badRequest('Race area: it is too small.');
  return o;
}
const parsed = <T>(s: unknown): T | null => { try { return s ? (JSON.parse(String(s)) as T) : null; } catch { return null; } };
export const areaOf = (e: { area?: unknown }) => parsed<Area>(e.area);
export const testCourseOf = (e: { test_course?: unknown }) => parsed<Record<string, unknown>>(e.test_course);
