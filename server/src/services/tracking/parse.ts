/**
 * Parsers for the GeoRacing API v1.3 resources, written against the payloads the API really returns
 * (checked on events 102236 and 102239, December 2026), which differ from the documentation in places:
 * - `live` (calculated) is `[{ time, positions: [...] }]`, not a flat array; positions with `type: 2` are marks;
 * - numbers may come as strings (`id`, `gap`, `gap_last_data`, `quality`);
 * - actors' `big_name` is unreliable (it can name another country): never use it;
 * - `races` can embed raw control characters inside strings (HTML race analysis).
 * Every parser is lenient: a missing or empty file means "no data yet" and returns an empty value, never throws.
 */

export interface GrRace { id: string; eventId: string; name: string; availableTime: string; startTime: string; endTime: string; timeZone: string }
export interface GrActor { id: string; name: string; shortName: string; startNumber: string; nationality: string; color: string; active: boolean }
export interface GrCourseElement { id: string; name: string; lat: number | null; lng: number | null }
export interface GrCourseObject { id: string; name: string; order: number; type: string; role: string; lap: number; elements: GrCourseElement[] }
export interface GrCourse { id: string; name: string; active: boolean; objects: GrCourseObject[] }
export interface GrSplit { name: string; startNumber: string; nationality: string; actorId: string; rank: number; gap: number; gapFormatted: string; time: string }
export interface GrSplitMark { id: string; name: string; role: string; lap: number; splits: GrSplit[] }
/** One entry of the calculated live file (boats and marks). */
export interface GrLivePos {
  id: string; type: number; rank: number; distance: number; lat: number; lng: number; speed: number; heading: number;
  gap: number; gapDistance: number; gapTime: number; finishTime: string; lastDataTime: string; quality: string;
}
/** `shown`: the moment the positions are of, when the source says it (this dashboard's own tracking) */
export interface GrLiveFrame { time: string; shown?: string; positions: GrLivePos[] }
export interface GrRank {
  id: string; name: string; startNumber: string; nationality: string; flagUrl: string; rank: number; distance: number;
  speedMs: number; speedKn: number; heading: number; lat: number; lng: number; finishTime: string; gap: number; gapLastData: number;
}
/** One point of the raw live file or of a positions archive. */
export interface GrRawPos { id: string; type: number; time: string; lat: number; lng: number; speed: number; heading: number | null }

export function parseJsonLoose(text: string | undefined | null): unknown {
  if (text == null) return undefined;
  const t = String(text).trim();
  if (!t) return undefined;
  try { return JSON.parse(t); } catch { /* control characters inside strings */ }
  try { return JSON.parse(t.replace(/[\u0000-\u001f]/g, ' ')); } catch { return undefined; }
}

const str = (v: unknown) => (v == null ? '' : String(v));
const num = (v: unknown, d = 0) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : d; };
const numOrNull = (v: unknown) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const input = (v: unknown) => (typeof v === 'string' ? parseJsonLoose(v) : v);

export function parseRaces(v: unknown): GrRace[] {
  return arr(input(v)).map((r) => ({
    id: str(r.id), eventId: str(r.event_id), name: str(r.name), availableTime: str(r.available_time),
    startTime: str(r.start_time), endTime: str(r.end_time), timeZone: str(r.time_zone),
  })).filter((r) => r.id);
}

export function parseActors(v: unknown): GrActor[] {
  return arr(input(v)).filter((a) => !a.type || a.type === 'competitor').map((a) => ({
    id: str(a.id), name: str(a.name || a.full_name), shortName: str(a.short_name), startNumber: str(a.start_number),
    nationality: str(a.nationality).toUpperCase(), color: str(a.color), active: a.active === undefined ? true : Number(a.active) === 1,
  })).filter((a) => a.id);
}

export function parseCourses(v: unknown): GrCourse[] {
  return arr(input(v)).map((c) => ({
    id: str(c.id), name: str(c.name), active: Number(c.active) === 1,
    objects: arr(c.course_objects).map((o) => ({
      id: str(o.id), name: str(o.name), order: num(o.order, -1), type: str(o.type), role: str(o.role), lap: num(o.lap_number),
      elements: arr(o.course_elements).map((e) => ({ id: str(e.id), name: str(e.name), lat: numOrNull(e.latitude), lng: numOrNull(e.longitude) })),
    })).sort((a, b) => a.order - b.order),
  }));
}

/** The active course, without extra marks (`role: extra_mark`, `order: -1`): the ordered list a boat must sail. */
export function activeCourse(courses: GrCourse[]): GrCourse | null {
  const c = courses.find((x) => x.active) ?? null;
  if (!c) return null;
  return { ...c, objects: c.objects.filter((o) => o.order >= 1 && o.role !== 'extra_mark') };
}

export function parseSplittimes(v: unknown): GrSplitMark[] {
  return arr(input(v)).map((m) => ({
    id: str(m.id), name: str(m.name), role: str(m.role), lap: num(m.lap_number),
    splits: arr(m.splittimes).map((s) => ({
      name: str(s.name), startNumber: str(s.start_number), nationality: str(s.nationality).toUpperCase(), actorId: str(s.actor_id),
      rank: num(s.rank), gap: num(s.gap), gapFormatted: str(s.gap_formatted), time: str(s.time),
    })).sort((a, b) => a.rank - b.rank),
  }));
}

function livePos(p: any): GrLivePos {
  return {
    id: str(p.id), type: num(p.type, 1), rank: num(p.r ?? p.rank, 9999), distance: num(p.d ?? p.distance), lat: num(p.lt), lng: num(p.lg),
    speed: num(p.s), heading: num(p.h), gap: num(p.gap), gapDistance: num(p.gap_d), gapTime: num(p.gap_t),
    finishTime: str(p.ftime).trim(), lastDataTime: str(p.last_raw_data_time), quality: str(p.quality),
  };
}

/** Calculated live file. Accepts the real `[{time, positions}]` shape and the documented flat array. */
export function parseLive(v: unknown): GrLiveFrame | null {
  const j = input(v);
  const a = arr(j);
  if (!a.length) return null;
  if (a[0] && Array.isArray(a[0].positions)) {
    // several frames: keep the newest
    const f = a.reduce((x, y) => (Date.parse(y.time) > Date.parse(x.time) ? y : x));
    return { time: str(f.time), ...(f.shown && { shown: str(f.shown) }), positions: arr(f.positions).map(livePos) };
  }
  return { time: '', positions: a.map(livePos) };
}

export function parseRanks(v: unknown): GrRank[] {
  const j = input(v);
  const list = Array.isArray(j) ? j : j && typeof j === 'object' ? [j] : [];
  return list.map((r: any) => ({
    id: str(r.id), name: str(r.name), startNumber: str(r.start_number), nationality: str(r.nationality).toUpperCase(),
    flagUrl: str(r.flag_url), rank: num(r.rank, 9999), distance: num(r.distance), speedMs: num(r.speed_ms), speedKn: num(r.speed_kn),
    heading: num(r.heading), lat: num(r.lt), lng: num(r.lg), finishTime: str(r.finish_time).trim(), gap: num(r.gap), gapLastData: num(r.gap_last_data),
  })).filter((r) => r.id).sort((a, b) => a.rank - b.rank);
}

/** Raw live file (`raw=1`) or a positions archive: `[{time, positions:[{id,type,time_received,lt,lg,s,h}]}]`. */
export function parseRaw(v: unknown): GrRawPos[] {
  const out: GrRawPos[] = [];
  for (const f of arr(input(v))) {
    for (const p of arr(f.positions)) {
      const time = str(p.time_received || f.time);
      if (p.lt == null || p.lg == null) continue;
      out.push({ id: str(p.id), type: num(p.type, 1), time, lat: num(p.lt), lng: num(p.lg), speed: num(p.s), heading: numOrNull(p.h) });
    }
  }
  return out;
}
