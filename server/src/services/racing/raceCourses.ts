// Several courses prepared for one race (2 laps, 3 laps, a spare), one of them in use. The course in use is the race's
// trk_course_points, which everything else reads; the others wait in trk_courses until they are switched on.
import type { DB } from '../../db/db.js';
import { badRequest, notFound } from '../errors.js';
import type { PointRow } from './live.js';

type Pt = Omit<PointRow, 'id' | 'race_id'>;
interface Row { id: number; race_id: number; name: string; active: number; points: string; passings: string }
interface Fixed { team_id: string; waypoint_no: number; at: number }

const COLS = ['seq', 'kind', 'mark_a_id', 'mark_b_id', 'label', 'short_name', 'rounding', 'circle_m', 'direction', 'show_layline', 'split_visible'] as const;
const inUse = (db: DB, raceId: number) => db.prepare(`SELECT ${COLS.join(', ')} FROM trk_course_points WHERE race_id = ? ORDER BY seq, id`).all(raceId) as Pt[];
const rows = (db: DB, raceId: number) => db.prepare('SELECT * FROM trk_courses WHERE race_id = ? ORDER BY id').all(raceId) as Row[];
const cleanName = (n: unknown) => { const s = String(n ?? '').trim().slice(0, 60); if (!s) throw badRequest('Name the course.'); return s; };

/** Same waypoint for the boats: the same kind at the same buoys. */
const same = (a: Pt | undefined, b: Pt | undefined) => !!a && !!b && a.kind === b.kind && a.mark_a_id === b.mark_a_id && a.mark_b_id === b.mark_b_id;

/** A race from before this list, or with its first course, gets a row for the course in use. */
function ensureActive(db: DB, raceId: number): Row {
  const cur = rows(db, raceId).find((r) => r.active);
  if (cur) return cur;
  const id = Number(db.prepare('INSERT INTO trk_courses (race_id, name, active) VALUES (?, ?, 1)').run(raceId, 'Main course').lastInsertRowid);
  return db.prepare('SELECT * FROM trk_courses WHERE id = ?').get(id) as Row;
}

export function listCourses(db: DB, raceId: number) {
  const list = rows(db, raceId), pts = inUse(db, raceId);
  const out = list.map((r) => ({ id: r.id, name: r.name, active: !!r.active, points: r.active ? pts : (JSON.parse(r.points) as Pt[]) }));
  return out.some((c) => c.active) || (!out.length && !pts.length) ? out : [{ id: 0, name: 'Main course', active: true, points: pts }, ...out];
}

function get(db: DB, raceId: number, id: number): Row {
  const r = id === 0 ? ensureActive(db, raceId) : (db.prepare('SELECT * FROM trk_courses WHERE id = ? AND race_id = ?').get(id, raceId) as Row | undefined);
  if (!r) throw notFound('Course');
  return r;
}

/** A new course that waits: a copy of another one (the one in use by default), or the points given. */
export function addCourse(db: DB, raceId: number, name: string, from: { id?: number; points?: Partial<PointRow>[] } = {}): number {
  const n = cleanName(name);
  return db.transaction(() => {
    ensureActive(db, raceId);
    const src = from.points ?? (() => { const r = get(db, raceId, from.id ?? 0); return r.active ? inUse(db, raceId) : (JSON.parse(r.points) as Pt[]); })();
    const pts = src.map((p, i) => Object.fromEntries(COLS.map((c) => [c, c === 'seq' ? i + 1 : (p as Record<string, unknown>)[c] ?? (c === 'show_layline' || c === 'split_visible' ? 1 : c === 'label' || c === 'short_name' ? '' : null)])));
    return Number(db.prepare('INSERT INTO trk_courses (race_id, name, points) VALUES (?, ?, ?)').run(raceId, n, JSON.stringify(pts)).lastInsertRowid);
  })();
}

export function renameCourse(db: DB, raceId: number, id: number, name: string) {
  db.prepare('UPDATE trk_courses SET name = ? WHERE id = ?').run(cleanName(name), get(db, raceId, id).id);
}

export function deleteCourse(db: DB, raceId: number, id: number) {
  const r = get(db, raceId, id);
  if (r.active) throw badRequest('This course is in use. Switch to another one first.');
  db.prepare('DELETE FROM trk_courses WHERE id = ?').run(r.id);
}

/**
 * Puts a waiting course in use. Times corrected by hand stay as long as both courses are the same up to that mark;
 * the rest are kept with the course they were made on and come back with it.
 */
export function useCourse(db: DB, raceId: number, id: number) {
  db.transaction(() => {
    const cur = ensureActive(db, raceId), next = get(db, raceId, id);
    if (cur.id === next.id) return;
    const before = inUse(db, raceId);
    const marks = new Set((db.prepare('SELECT m.id FROM trk_marks m JOIN trk_races r ON r.event_id = m.event_id WHERE r.id = ?').all(raceId) as { id: number }[]).map((x) => x.id));
    const keep = (m: number | null) => (m != null && marks.has(m) ? m : null); // a buoy may have been deleted meanwhile
    const after = (JSON.parse(next.points) as Pt[]).map((p) => ({ ...p, mark_a_id: keep(p.mark_a_id), mark_b_id: keep(p.mark_b_id) }));
    const fixed = db.prepare('SELECT team_id, waypoint_no, at FROM trk_passing_overrides WHERE race_id = ?').all(raceId) as Fixed[];
    const real = (l: Pt[]) => l.filter((p) => p.kind !== 'extra_mark');
    const a = real(before), b = real(after);
    let common = 0;
    while (same(a[common], b[common])) common++;

    db.prepare('UPDATE trk_courses SET active = 0, points = ?, passings = ? WHERE id = ?').run(JSON.stringify(before), JSON.stringify(fixed), cur.id);
    db.prepare(`UPDATE trk_courses SET active = 1, points = '[]', passings = '[]' WHERE id = ?`).run(next.id);
    db.prepare('DELETE FROM trk_course_points WHERE race_id = ?').run(raceId);
    const ins = db.prepare(`INSERT INTO trk_course_points (race_id, ${COLS.join(', ')}) VALUES (?${', ?'.repeat(COLS.length)})`);
    for (const p of after) ins.run(raceId, ...COLS.map((c) => p[c]));
    db.prepare('DELETE FROM trk_passing_overrides WHERE race_id = ?').run(raceId);
    const put = db.prepare('INSERT OR IGNORE INTO trk_passing_overrides (race_id, team_id, waypoint_no, at) VALUES (?, ?, ?, ?)');
    for (const f of [...fixed.filter((x) => x.waypoint_no <= common), ...(JSON.parse(next.passings) as Fixed[]).filter((x) => x.waypoint_no > common)]) put.run(raceId, f.team_id, f.waypoint_no, f.at);
  })();
}

/**
 * The committee shortens the course during the race: the boats finish at a later point of it (at the gate, or between a
 * mark and the committee boat), or go from there straight to the finish line. The full course waits in the list and
 * can be put back in use.
 */
export function shortenCourse(db: DB, raceId: number, at: number, how: 'here' | 'line'): { id: number; name: string } {
  const pts = inUse(db, raceId), real = pts.filter((p) => p.kind !== 'extra_mark'), p = real[at];
  if (!p || at < 1 || at >= real.length - 1 || (p.kind !== 'mark' && p.kind !== 'gate')) throw badRequest('Choose a mark or a gate between the start and the finish.');
  const last = real[real.length - 1], boat = real[0].mark_b_id;
  if (how === 'line' && (last.kind !== 'finish_line' || at === real.length - 2)) throw badRequest('The course already goes from there to the finish.');
  if (how === 'here' && p.mark_b_id == null && (boat == null || boat === p.mark_a_id)) throw badRequest('Finishing at a mark needs the committee boat: set it as the end of the start line.');
  const finish: Pt = how === 'line' ? last : { ...p, kind: 'finish_line', mark_b_id: p.mark_b_id ?? boat, label: 'Finish', short_name: 'F', rounding: null, circle_m: null, direction: 'any' };
  const keep = real.slice(0, how === 'line' ? at + 1 : at), left = pts.filter((x) => x.kind === 'extra_mark');
  const name = `Shortened: ${how === 'line' ? `${p.label || p.kind}, then the finish` : `finish at ${p.label || p.kind}`}`.slice(0, 60);
  const id = addCourse(db, raceId, name, { points: [...keep, finish, ...left] });
  useCourse(db, raceId, id);
  return { id, name };
}

/** A new race starts with the same list of courses as the one it follows (without that race's corrected times). */
export function copyCourseList(db: DB, from: number, to: number) {
  db.prepare('DELETE FROM trk_courses WHERE race_id = ?').run(to);
  const ins = db.prepare('INSERT INTO trk_courses (race_id, name, active, points) VALUES (?, ?, ?, ?)');
  for (const r of rows(db, from)) ins.run(to, r.name, r.active, r.points);
}
