// A test race: start line, buoys, gates and finish put on the map by hand, a wind, and boats that sail it by themselves.
// For showing a client what a race looks like, or trying the 3D and the graphics at a venue before anybody is there.
// It is a rehearsal: no results, hidden from the public player, and the 3D is told that it is a test (scene.race.test).
import { nowIso, type DB } from '../../db/db.js';
import { badRequest } from '../errors.js';
import { CourseRun, type CourseLeg, type CourseShape } from './courseSim.js';
import { project, type LatLon } from './geo.js';
import { addWind, createRace, ensureTracker, insertFixes, REHEARSAL, saveMark, setBoat, setCourse } from './manage.js';
import { participants } from './setup.js';
import type { Sailing, Simulator } from './simulate.js';

export interface TestPoint { kind: 'mark' | 'gate'; name: string; a: LatLon; b: LatLon | null; /** side the buoy is left on; null = the side of the turn */ side: 'port' | 'starboard' | null }
export interface TestCourse { start: [LatLon, LatLon]; points: TestPoint[]; /** null = the start line */ finish: [LatLon, LatLon] | null; laps: number; windFrom: number; windKn: number }

const num = (v: unknown, what: string, min: number, max: number) => { const n = typeof v === 'number' ? v : NaN; if (!Number.isFinite(n) || n < min || n > max) throw badRequest(`${what}: ${min} to ${max}.`); return n; };
const place = (v: unknown, what: string): LatLon => { const p = v as LatLon | null; if (!p || typeof p !== 'object') throw badRequest(`${what}: put it on the map.`); return { lat: Math.round(num(p.lat, `${what}, latitude`, -80, 80) * 1e6) / 1e6, lon: Math.round(num(p.lon, `${what}, longitude`, -180, 180) * 1e6) / 1e6 }; };
const apart = (a: LatLon, b: LatLon) => { const q = project(a, b); return Math.hypot(q.x, q.y); };
const line = (v: unknown, what: string): [LatLon, LatLon] => {
  if (!Array.isArray(v) || v.length !== 2) throw badRequest(`${what}: it needs two ends.`);
  const l: [LatLon, LatLon] = [place(v[0], what), place(v[1], what)], d = apart(...l); if (d < 20 || d > 3000) throw badRequest(`${what}: 20 m to 3 km long, it has ${Math.round(d)} m.`); return l;
};

export function cleanTestCourse(v: unknown): TestCourse {
  const c = (v ?? {}) as Record<string, unknown>; if (!Array.isArray(c.points) || !c.points.length) throw badRequest('Put at least one buoy on the map.');
  if (c.points.length > 12) throw badRequest('At most 12 buoys and gates.');
  const points = (c.points as Record<string, unknown>[]).map((p, i): TestPoint => {
    const name = String(p?.name ?? '').trim().slice(0, 30) || `Mark ${i + 1}`;
    if (p?.kind === 'gate') { const [a, b] = line([p.a, p.b], name); return { kind: 'gate', name, a, b, side: null }; }
    if (p?.kind !== 'mark') throw badRequest(`${name}: a buoy or a gate.`);
    return { kind: 'mark', name, a: place(p.a, name), b: null, side: p.side === 'port' || p.side === 'starboard' ? p.side : null };
  });
  const out: TestCourse = { start: line(c.start, 'Start line'), points, finish: c.finish == null ? null : line(c.finish, 'Finish line'), laps: Math.round(num(c.laps ?? 1, 'Laps', 1, 5)), windFrom: Math.round(num(c.windFrom, 'Wind direction', 0, 360)) % 360, windKn: num(c.windKn, 'Wind, kn', 4, 35) };
  const stops = [out.start[0], ...points.map((p) => p.a), out.finish?.[0] ?? out.start[0]]; for (let i = 1; i < stops.length; i++) if (apart(stops[i - 1], stops[i]) > 20_000) throw badRequest('Two buoys are more than 20 km apart.');
  for (let i = 1; i < points.length; i++) if (apart(points[i - 1].a, points[i].a) < 40) throw badRequest(`${points[i - 1].name} and ${points[i].name} are too close: at least 40 m.`);
  return out;
}
export function saveTestCourse(db: DB, eventId: string, v: unknown) { const c = v == null ? null : cleanTestCourse(v); db.prepare('UPDATE events SET test_course = ?, updated_at = ? WHERE id = ?').run(c && JSON.stringify(c), nowIso(), eventId); return c; }

/** Every buoy in the order it is sailed: the laps one after the other. The last gate is left out when the finish lies beyond it. */
export function legsOf(c: TestCourse): TestPoint[] {
  const all = Array.from({ length: c.laps }, () => c.points).flat(), last = all[all.length - 1], before = all[all.length - 2];
  if (last.kind !== 'gate' || !before) return all;
  const mid = (a: LatLon, b: LatLon | null) => { const q = b ? project(b, last.a) : { x: 0, y: 0 }, p = project(a, last.a); return b ? { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } : p; };
  const g = mid(last.a, last.b), f = mid(...(c.finish ?? c.start)), w = mid(before.a, before.b), inn = { x: g.x - w.x, y: g.y - w.y }, on = { x: f.x - g.x, y: f.y - g.y };
  return inn.x * on.x + inn.y * on.y > 0 ? all.slice(0, -1) : all;
}

export interface TestRaceIn { course?: unknown; fleetId?: unknown; boats?: unknown; /** live: they start in `startInS`; ready: sailed already, to play at once */ how?: unknown; startInS?: unknown }
/** Who sails: a group, else teams of the event, else any teams there are. */
function crews(db: DB, eventId: string, fleetId: string, n: number) {
  if (fleetId) return db.prepare('SELECT t.id, t.code FROM fleet_slots fs JOIN teams t ON t.id = fs.team_id WHERE fs.fleet_id = ? ORDER BY fs.position').all(fleetId) as { id: string; code: string }[];
  const own = participants(db, eventId), has = new Set(own.map((t) => t.id));
  return [...own, ...(db.prepare('SELECT id, code FROM teams ORDER BY code').all() as { id: string; code: string }[]).filter((t) => !has.has(t.id))].slice(0, n);
}
export function startTestRace(db: DB, sim: Simulator, eventId: string, v: TestRaceIn) {
  const c = cleanTestCourse(v.course), ready = v.how === 'ready', fleetId = v.fleetId ? String(v.fleetId) : '', teams = crews(db, eventId, fleetId, Math.round(num(v.boats ?? 6, 'Boats', 2, 20)));
  if (teams.length < 2) throw badRequest(fleetId ? 'This group has fewer than two teams.' : 'Add at least two teams to the database first.');
  if (!ready) sim.room();
  const origin = c.start[0], xy = (p: LatLon) => project(p, origin), pair = (l: [LatLon, LatLon]) => [xy(l[0]), xy(l[1])] as CourseShape['start'], legs = legsOf(c), finish = c.finish ?? c.start;
  const shape: CourseShape = { start: pair(c.start), legs: legs.map((p): CourseLeg => ({ kind: p.kind, a: xy(p.a), ...(p.b ? { b: xy(p.b) } : {}), side: p.side })), finish: pair(finish), windFrom: c.windFrom, windKn: c.windKn };
  const now = Date.now(), before = 150_000; let startAt = now + Math.round(num(v.startInS ?? 60, 'Start in, s', 20, 900)) * 1000, sailed: ReturnType<CourseRun['step']>[] = [], from = startAt - before;
  if (ready) { // sailed in one go, then put back so that it ended just now
    const run = new CourseRun(origin, shape, 0, teams.length); let t = -before;
    for (; !run.over(t); t += 1000) { if (t > 3 * 3600_000) throw badRequest('This race would take more than 3 hours. Make the course shorter or the wind stronger.'); sailed.push(run.step(t)); }
    startAt = Math.floor(now / 1000) * 1000 - t; from = startAt - before; sailed = sailed.map((s) => s.map((f) => ({ ...f, t: f.t + startAt })));
  }
  const taken = sim.buoys(), buoys = ['SIM', 'SIM 2', 'SIM 3'].find((x) => !taken.includes(x))!; let boats: number[] = [];
  const id = db.transaction(() => {
    const known = db.prepare('SELECT id FROM trk_marks WHERE event_id = ? AND name = ?');
    const mark = (name: string, role: string, p: LatLon) => Number(saveMark(db, eventId, { id: (known.get(eventId, `${buoys} ${name}`) as { id: number } | undefined)?.id, name: `${buoys} ${name}`, role, lat: p.lat, lon: p.lon }));
    const raceId = createRace(db, { eventId, name: 'Test race', scheduledStart: startAt });
    db.prepare('UPDATE trk_races SET notes = ?, available_from = ?, updated_at = ? WHERE id = ?').run(REHEARSAL, Math.min(from, now), nowIso(), raceId);
    db.prepare('DELETE FROM trk_race_boats WHERE race_id = ?').run(raceId);
    const pin = mark('Pin', 'pin', c.start[0]), boat = mark('Committee', 'committee', c.start[1]), seen = new Map<TestPoint, { a: number; b: number | null; n: number }>();
    c.points.forEach((p, i) => { const one = p.b ? `Gate ${i + 1}` : `M${i + 1}`; seen.set(p, { a: mark(p.b ? `${one} L` : one, p.kind, p.a), b: p.b ? mark(`${one} R`, 'gate', p.b) : null, n: 0 }); });
    const fin = c.finish ? [mark('Finish pin', 'finish', c.finish[0]), mark('Finish boat', 'finish', c.finish[1])] : [pin, boat];
    setCourse(db, raceId, [{ kind: 'start_line', mark_a_id: pin, mark_b_id: boat, label: 'Start', short_name: 'Start' },
      ...legs.map((p) => { const s = seen.get(p)!; s.n++; const lap = c.laps > 1 ? ` (${s.n})` : ''; return { kind: p.kind, mark_a_id: s.a, mark_b_id: s.b, label: p.name + lap, short_name: (p.kind === 'gate' ? 'G' : 'M') + (c.points.indexOf(p) + 1), rounding: p.side }; }),
      { kind: 'finish_line', mark_a_id: fin[0], mark_b_id: fin[1], label: 'Finish', short_name: 'Fin' }]);
    boats = teams.map((t) => { const k = ensureTracker(db, `test:${raceId}:${t.code}`, { label: `${t.code} (test race)`, kind: 'sim' }); setBoat(db, raceId, t.id, { tracker1_id: k }); return k; });
    addWind(db, raceId, { direction: c.windFrom, speedKn: c.windKn, note: 'test race', at: Math.min(from, now) });
    if (ready) {
      boats.forEach((k, i) => insertFixes(db, k, sailed.map((s) => s[i])));
      db.prepare("UPDATE trk_races SET status = 'finished', actual_start = ?, ends_at = ?, updated_at = ? WHERE id = ?").run(startAt, sailed[sailed.length - 1][0].t, nowIso(), raceId);
    }
    db.prepare('UPDATE events SET test_course = ? WHERE id = ?').run(JSON.stringify(c), eventId);
    return raceId;
  })();
  if (!ready) {
    const run = new CourseRun(origin, shape, startAt, teams.length), sailing: Sailing = { step: (t) => run.step(t).map((fix, i) => ({ trackerId: boats[i], fix })), over: (t) => run.over(t) };
    sim.go(id, sailing, buoys);
  }
  return { id, startAt, minutes: ready ? Math.round((sailed[sailed.length - 1][0].t - startAt) / 60_000) : null };
}
