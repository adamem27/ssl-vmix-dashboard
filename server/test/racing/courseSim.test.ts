import { describe, expect, it } from 'vitest';
import { CourseRun, type CourseLeg, type CourseShape, type XY } from '../../src/services/racing/courseSim.js';
import { RaceEngine } from '../../src/services/racing/engine.js';
import { project, unproject } from '../../src/services/racing/geo.js';

const O = { lat: 54.52, lon: 18.6 }, T0 = Date.parse('2026-12-29T12:00:00Z'), xy = (x: number, y: number): XY => ({ x, y }), at = (p: XY) => () => unproject(p, O);
/** Sails it to the end and judges it with the same engine as a real race. */
function sail(c: CourseShape, n: number) {
  const run = new CourseRun(O, c, T0, n);
  const e = new RaceEngine({ startAt: T0, circleM: 45, waypoints: [{ seq: 1, kind: 'start_line', label: 'S', a: at(c.start[0]), b: at(c.start[1]) }, ...c.legs.map((l, i) => ({ seq: i + 2, kind: l.kind, label: `${i}`, a: at(l.a), ...(l.b ? { b: at(l.b) } : {}) })), { seq: 99, kind: 'finish_line', label: 'F', a: at(c.finish[0]), b: at(c.finish[1]) }] });
  let t = T0 - 180_000, closest = 1e9, jump = 0, was: XY[] = [], early = false;
  for (; t < T0 + 2 * 3600_000 && !run.over(t); t += 1000) {
    const f = run.step(t), p = f.map((x) => project(x, O)); f.forEach((x, i) => e.ingest(String(i), x));
    if (t > T0) for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) closest = Math.min(closest, Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y));
    if (was.length) jump = Math.max(jump, ...p.map((q, i) => Math.hypot(q.x - was[i].x, q.y - was[i].y))); was = p;
    if (t < T0) { const [a, b] = c.start, g = c.legs[0]?.a ?? c.finish[0], side = (q: XY) => Math.sign((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x)); if (p.some((q) => side(q) === side(g))) early = true; }
  }
  return { r: e.ranking(t), closest, jump, early, min: (t - T0) / 60_000 };
}
const line: [XY, XY] = [xy(-90, 0), xy(90, 0)], WL: CourseLeg[] = [{ kind: 'mark', a: xy(0, 1100), side: 'port' }, { kind: 'gate', a: xy(-40, 130), b: xy(40, 130) }, { kind: 'mark', a: xy(0, 1100), side: 'port' }];
const CASES: [string, CourseShape, number][] = [
  ['windward and leeward', { start: line, legs: WL, finish: line, windFrom: 0, windKn: 13 }, 8],
  ['a buoy left to starboard', { start: line, legs: [{ kind: 'mark', a: xy(0, 900), side: 'starboard' }], finish: line, windFrom: 10, windKn: 18 }, 4],
  ['a triangle, light wind', { start: line, legs: [{ kind: 'mark', a: xy(0, 900) }, { kind: 'mark', a: xy(-600, 450) }, { kind: 'mark', a: xy(-50, 200) }], finish: [xy(120, 60), xy(120, 200)], windFrom: 5, windKn: 6 }, 6],
  ['a start with the wind, then all round', { start: line, legs: [{ kind: 'mark', a: xy(0, 700) }, { kind: 'mark', a: xy(700, 600) }, { kind: 'mark', a: xy(600, -300) }], finish: [xy(-200, -350), xy(-200, -200)], windFrom: 180, windKn: 15 }, 5],
  ['a reach out and back', { start: line, legs: [{ kind: 'mark', a: xy(50, 900) }], finish: line, windFrom: 90, windKn: 22 }, 10],
  ['one buoy the boats pass without turning', { start: line, legs: [{ kind: 'mark', a: xy(0, 500) }], finish: [xy(-80, 1100), xy(80, 1100)], windFrom: 0, windKn: 12 }, 2],
];
describe('boats that sail any course', () => {
  it.each(CASES)('%s: everybody starts after the gun, rounds every buoy and finishes', (_n, c, n) => {
    const s = sail(c, n); expect(s.r.map((x) => x.status)).toEqual(Array(n).fill('finished')); expect(s.early).toBe(false); expect(s.jump).toBeLessThan(14); expect(s.closest).toBeGreaterThan(5); expect(s.min).toBeLessThan(45);
  });
  it('any wind over the same course', () => {
    for (let w = 0; w < 360; w += 30) { const s = sail({ ...CASES[0][1], windFrom: w }, 4); expect([w, ...s.r.map((x) => x.status)]).toEqual([w, ...Array(4).fill('finished')]); }
  });
});
