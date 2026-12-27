// A boat that sails a course properly: straight legs, marks rounded on the asked side. Used to check the engine on every
// kind of course, anywhere on Earth and with trackers of any pace.
import { buildCourse, type BuildInput, type PointRow } from '../../src/services/racing/courses.js';
import type { Fix, Waypoint } from '../../src/services/racing/engine.js';
import type { LatLon } from '../../src/services/racing/geo.js';

export type P = [number, number];
const M = 111_195.08, rad = (d: number) => (d * Math.PI) / 180;

/** Metres east and north of a place, the whole course turned by `turn` degrees clockwise. */
export const placer = (ref: LatLon, turn = 0) => ([x, y]: P): LatLon => {
  const a = rad(-turn), ex = x * Math.cos(a) - y * Math.sin(a), ny = x * Math.sin(a) + y * Math.cos(a);
  const lon = ref.lon + ex / (M * Math.cos(rad(ref.lat)));
  return { lat: ref.lat + ny / M, lon: ((lon + 540) % 360) - 180 };
};

/** Ids of the elements of a course and where they lie. */
export const PLACES: Record<number, P> = { 1: [-120, 0], 2: [120, 0], 3: [0, 1000], 4: [-600, 600], 5: [-600, 150], 6: [-60, 150], 7: [60, 150], 8: [0, 150] };
export const ELEMENTS = { start: [1, 2] as P, finish: [1, 2] as P, m1: 3, m2: 4, m3: 5, gate: [6, 7] as P, leeward: 8 };

export const waypointsOf = (rows: PointRow[], at: (p: P) => LatLon): Waypoint[] => rows.map((r, i) => ({ seq: i + 1, kind: r.kind, label: r.label, rounding: r.rounding, a: () => at(PLACES[r.mark_a_id]), ...(r.mark_b_id ? { b: () => at(PLACES[r.mark_b_id!]) } : {}) }));

/** The way round the course in metres: `off` metres from each mark; and the place on it where each point counts as passed. */
export function wayRound(input: BuildInput, off = 15): P[] {
  const rows = buildCourse(input), mid = (r: PointRow): P => { const a = PLACES[r.mark_a_id], b = r.mark_b_id ? PLACES[r.mark_b_id] : a; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
  const way: P[] = [[0, -60]];
  rows.forEach((r, i) => {
    const m = mid(r), prev = way.at(-1)!, next = rows[i + 1] ? mid(rows[i + 1]) : null;
    if (r.kind === 'start_line') return void way.push(m);
    if (r.kind === 'finish_line') { const d = Math.hypot(m[0] - prev[0], m[1] - prev[1]); return void way.push([m[0] + ((m[0] - prev[0]) / d) * 80, m[1] + ((m[1] - prev[1]) / d) * 80]); }
    if (r.kind === 'gate') return void way.push([m[0] + 10, m[1] - 25], [m[0] - 5, m[1] - 25]); // through it and away to one side
    const s = r.rounding === 'starboard' ? -1 : 1; // a mark left to port is gone round counter-clockwise
    const from = Math.atan2(m[1] - prev[1], m[0] - prev[0]) - (s * Math.PI) / 2, to = Math.atan2(next![1] - m[1], next![0] - m[0]) - (s * Math.PI) / 2;
    const sweep = (((s * (to - from)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    for (let k = 0; k <= 6; k++) { const a = from + (s * sweep * k) / 6; way.push([m[0] + off * Math.cos(a), m[1] + off * Math.sin(a)]); }
  });
  return way;
}

const courseOf = (a: LatLon, b: LatLon) => ((Math.atan2((b.lon - a.lon) * Math.cos(rad(a.lat)), b.lat - a.lat) * 180) / Math.PI + 360) % 360;
/** Positions along a way, one every `every` s (all from `t0`), at a steady speed. */
export function sailWay(way: P[], at: (p: P) => LatLon, speed: number, t0: number, every = 1, shift = 0): Fix[] {
  const len = way.slice(1).map((p, i) => Math.hypot(p[0] - way[i][0], p[1] - way[i][1])), total = len.reduce((a, b) => a + b, 0), out: Fix[] = [];
  for (let s = shift; s * speed <= total; s += every) {
    let d = s * speed, i = 0;
    while (i < len.length - 1 && d > len[i]) d -= len[i++];
    const k = len[i] ? Math.min(1, d / len[i]) : 0, a = way[i], b = way[i + 1];
    out.push({ t: t0 + s * 1000, ...at([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]), speedKn: speed / 0.514444, course: courseOf(at([0, 0]), at([b[0] - a[0], b[1] - a[1]])) });
  }
  return out;
}
export const lengthOf = (way: P[]) => way.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - way[i][0], p[1] - way[i][1]), 0);
