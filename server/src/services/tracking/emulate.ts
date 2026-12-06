/**
 * Builds GeoRacing-shaped API answers from a race state at one moment (used by the archive replay and the
 * synthetic generator). The shapes copy what the real API returns (see parse.ts), so the tracking module
 * cannot tell a mock from the real thing.
 */
import { LatLng } from './geo.js';
import { CourseMark, courseDistance, courseLegs, fmtClock, MS_TO_KN } from './calc.js';

export interface SimActor { id: string; name: string; shortName: string; startNumber: string; nationality: string; color: string }
export interface SimMarkElement { id: string; name: string; pos: LatLng }
/** A course object: one element (mark) or two (gate, start/finish line). */
export interface SimCourseObject { id: string; name: string; role: 'start' | 'none' | 'finish'; type: 'mark' | 'gate'; elementIds: string[] }
export interface SimRace { id: string; eventId: string; name: string; availableTime: string; startTime: string; endTime: string; timeZone: string }
export interface SimMeta { race: SimRace; actors: SimActor[]; course: { id: string; name: string; objects: SimCourseObject[] } }

export interface SimBoat {
  id: string; pos: LatLng | null; speed: number; heading: number;
  /** time of the last GPS point (ms), NaN when none yet */
  lastData: number;
  /** passing time (ms) of each course object, in course order; missing = not yet */
  passes: number[];
}
export interface SimState { time: number; boats: SimBoat[]; elements: SimMarkElement[] }

const iso = (ms: number) => new Date(ms).toISOString();
const r6 = (n: number) => Math.round(n * 1e7) / 1e7;
const r1 = (n: number) => Math.round(n * 10) / 10;

export function courseMarks(meta: SimMeta, elements: SimMarkElement[]): CourseMark[] {
  const byId = new Map(elements.map((e) => [e.id, e.pos]));
  const out: CourseMark[] = [];
  for (const o of meta.course.objects) {
    const ps = o.elementIds.map((id) => byId.get(id)).filter((p): p is LatLng => !!p);
    if (!ps.length) continue;
    out.push({ id: o.id, name: o.name, role: o.role, pos: { lat: ps.reduce((s, p) => s + p.lat, 0) / ps.length, lng: ps.reduce((s, p) => s + p.lng, 0) / ps.length } });
  }
  return out;
}

interface Computed { boat: SimBoat; d: number; passed: number; finish: number; rank: number }

function compute(meta: SimMeta, st: SimState): Computed[] {
  const marks = courseMarks(meta, st.elements);
  const n = meta.course.objects.length;
  const rows = st.boats.map((b) => {
    const passed = b.passes.filter((t) => t <= st.time).length;
    const finish = passed >= n ? b.passes[n - 1] : NaN;
    const d = b.pos && marks.length === n ? courseDistance(marks, passed, b.pos) : 0;
    return { boat: b, d, passed, finish, rank: 0 };
  });
  rows.sort((a, b) => {
    const fa = Number.isFinite(a.finish), fb = Number.isFinite(b.finish);
    if (fa !== fb) return fa ? -1 : 1;
    if (fa && fb) return a.finish - b.finish;
    return b.d - a.d;
  });
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}

/** Answer for one API request (`data`, `raw`, `start_number`) at the state's moment. `null` = HTTP 404. */
export function emulate(meta: SimMeta, st: SimState, q: { data: string; raw?: string | null; start_number?: string | null }): unknown {
  const actors = new Map(meta.actors.map((a) => [a.id, a]));
  const avail = Date.parse(meta.race.availableTime), end = Date.parse(meta.race.endTime);
  const live = st.time >= avail && st.time <= end;
  switch (q.data) {
    case 'event':
      return { id: Number(meta.race.eventId), name: 'MOCK EVENT', short_name: 'MOCK EVENT', time_zone: meta.race.timeZone };
    case 'races':
      return [raceJson(meta.race)];
    case 'race':
      return raceJson(meta.race);
    case 'actors':
      return meta.actors.map((a) => ({ id: a.id, race_id: meta.race.id, event_id: meta.race.eventId, start_number: a.startNumber, first_name: '', last_name: '', name: a.name, big_name: a.name, short_name: a.shortName, members: '', color: a.color, active: 1, visible: 1, full_name: a.name, nationality: a.nationality, model: 'SSL47', type: 'competitor', states: [], person: [] }));
    case 'courses':
      return [{
        id: Number(meta.course.id), name: meta.course.name, active: 1,
        course_objects: meta.course.objects.map((o, i) => ({
          id: Number(o.id), name: o.name, short_name: '', order: i + 1, lap_number: 0, distance: null, type: o.type, role: o.role, rounding: 'port', splittimes_visible: 1,
          course_elements: o.elementIds.map((id) => ({ id: Number(id), name: st.elements.find((e) => e.id === id)?.name ?? id, type: 'course_element', course_element_type: 'tracked', longitude: null, latitude: null })),
        })),
      }];
    case 'splittimes':
      return splittimes(meta, st);
  }
  if (!live) return q.data === 'live' || q.data === 'ranks' ? [] : null;
  const rows = compute(meta, st);
  if (q.data === 'live' && q.raw === '1') {
    return [{ time: iso(st.time), positions: [
      ...st.boats.filter((b) => b.pos && st.time - b.lastData < 1500).map((b) => ({ id: Number(b.id), type: 1, time_received: iso(b.lastData + 400), lg: r6(b.pos!.lng), lt: r6(b.pos!.lat), al: 0, s: r1(b.speed), h: Math.round(b.heading), st: null, gps: 7, gsm: 1, quality_tracker: 5, bat: 80 })),
      ...st.elements.map((e) => ({ id: Number(e.id), type: 2, time_received: iso(st.time), lg: r6(e.pos.lng), lt: r6(e.pos.lat), al: 0, s: 0, h: 0, st: null, gps: 1, gsm: 90, quality_tracker: 5, bat: 85 })),
    ] }];
  }
  if (q.data === 'live') {
    const lead = rows[0];
    return [{ time: iso(st.time), positions: [
      ...rows.map((r) => ({
        id: Number(r.boat.id), type: 1, r: r.rank, d: r1(r.d), lt: r6(r.boat.pos?.lat ?? 0), lg: r6(r.boat.pos?.lng ?? 0), s: r1(r.boat.speed), h: Math.round(r.boat.heading), cl: 255,
        gap: '0', gap_d: String(r1(Math.max(0, lead.d - r.d))), gap_t: '0', quality: '99',
        ftime: Number.isFinite(r.finish) ? iso(r.finish) : '', last_raw_data_time: Number.isFinite(r.boat.lastData) ? iso(r.boat.lastData) : '',
      })),
      ...st.elements.map((e) => ({ id: Number(e.id), type: 2, r: 9999, d: 0, lt: r6(e.pos.lat), lg: r6(e.pos.lng), s: 0, h: 0, cl: 255, gap: '0', gap_d: '0', gap_t: '0', quality: '', ftime: '', last_raw_data_time: '' })),
    ] }];
  }
  if (q.data === 'ranks') {
    const lead = rows[0];
    const list = rows.map((r) => {
      const a = actors.get(r.boat.id)!;
      return {
        id: r.boat.id, first_name: '', last_name: '', name: a.name, start_number: a.startNumber, nationality: a.nationality, members: '',
        flag_url: `https://player.georacing.com/resources/images/flags/mini_28/${a.nationality}.png`, rank: r.rank, distance: r1(r.d),
        speed_ms: r1(r.boat.speed), speed_kmh: r1(r.boat.speed * 3.6), speed_kn: r1(r.boat.speed * MS_TO_KN), heading: Math.round(r.boat.heading),
        lt: r6(r.boat.pos?.lat ?? 0), lg: r6(r.boat.pos?.lng ?? 0), finish_time: Number.isFinite(r.finish) ? iso(r.finish) : '',
        gap_last_data: Number.isFinite(r.boat.lastData) ? String(Math.max(0, Math.round((st.time - r.boat.lastData) / 1000))) : '', gap: r1(Math.max(0, lead.d - r.d)),
      };
    });
    if (q.start_number) return list.find((x) => x.start_number === q.start_number) ?? null;
    return list;
  }
  return null;
}

function raceJson(r: SimRace) {
  return { id: Number(r.id), event_id: Number(r.eventId), name: r.name, time_zone: r.timeZone, available_time: r.availableTime, start_time: r.startTime, end_time: r.endTime, time_zone_int: -3, is_test_race: 1 };
}

function splittimes(meta: SimMeta, st: SimState) {
  const actors = new Map(meta.actors.map((a) => [a.id, a]));
  const start = Date.parse(meta.race.startTime);
  return meta.course.objects.map((o, i) => {
    const passes = st.boats.map((b) => ({ b, t: b.passes[i] })).filter((x) => Number.isFinite(x.t) && x.t <= st.time).sort((a, b) => a.t - b.t);
    const first = passes[0]?.t;
    return {
      id: Number(o.id), name: o.name, short_name: '', lap_number: 0, role: o.role,
      splittimes: passes.map((x, k) => {
        const a = actors.get(x.b.id)!;
        const gap = k === 0 ? (x.t - start) / 1000 : (x.t - first) / 1000;
        return { id: Number(`${o.id}${k}`), first_name: '', last_name: '', name: a.name, start_number: a.startNumber, nationality: a.nationality, members: '', rank: k + 1, gap: Math.round(gap * 1000) / 1000, time: iso(x.t), gap_formatted: fmtClock(gap) };
      }),
    };
  });
}

/** Total course length for a state (for tests and the dashboard preview). */
export function courseLength(meta: SimMeta, st: SimState) {
  return courseLegs(courseMarks(meta, st.elements)).total;
}
