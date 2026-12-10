import { DB, getSetting, newId, nowIso, setSetting } from '../db/db.js';
import { AssetCtx, listAssets, removeAllForOwner } from './assets.js';
import { assertDate } from './declarations.js';
import { notFound } from './errors.js';

// ---------- weather (one current record) ----------
/** wind_degrees is the direction in degrees as typed (e.g. 050), next to the compass point in wind_direction. */
export const WEATHER_FIELDS = ['forecast', 'air_temp', 'wind_speed', 'wind_direction', 'wind_degrees'] as const;
export type Weather = Record<(typeof WEATHER_FIELDS)[number], string> & { updated_at: string };

export function getWeather(db: DB): Weather {
  let v: Partial<Weather> = {};
  try { v = JSON.parse(getSetting(db, 'weather') || '{}'); } catch { /* reset below */ }
  const old = v as Record<string, string | undefined>;
  if (v.forecast === undefined && old.conditions) v.forecast = old.conditions; // renamed from conditions
  const out = Object.fromEntries(WEATHER_FIELDS.map((k) => [k, String(v[k] ?? '')])) as Weather;
  out.updated_at = v.updated_at ?? '';
  return out;
}

export function setWeather(db: DB, patch: Partial<Record<string, string>>) {
  const cur = getWeather(db);
  for (const k of WEATHER_FIELDS) if (patch[k] !== undefined) cur[k] = String(patch[k]).trim();
  cur.updated_at = nowIso();
  setSetting(db, 'weather', JSON.stringify(cur));
  return cur;
}

// ---------- day schedule ----------
const SCHEDULE_FIELDS = ['date', 'time', 'race', 'fleet', 'status', 'note'] as const;
type ScheduleInput = Partial<Record<(typeof SCHEDULE_FIELDS)[number], string>>;

export function listSchedule(db: DB, eventId: string, date?: string) {
  if (date) assertDate(date);
  return db.prepare(`SELECT id, date, time, race, fleet, status, note FROM schedule_items WHERE event_id = ? ${date ? 'AND date = ?' : ''} ORDER BY date, time, created_at`)
    .all(...(date ? [eventId, date] : [eventId])) as Record<string, string>[];
}

/** The DOUBLE PTS label's text unless the day has its own. */
export const DOUBLE_LABEL = 'DOUBLE PTS';

/** Day-schedule board options: TIME on or off, the row marked as the next race and the DOUBLE PTS label (both per day). */
export interface ScheduleOptions { showTime: boolean; next: Record<string, string>; double: Record<string, boolean>; /** the DOUBLE PTS label's own text for a day (e.g. R4 – DOUBLE PTS: only from race 4); none = DOUBLE PTS */ doubleLabel: Record<string, string>; /** rows of races called off: greyed out on the board */ cancelled: string[] }
export function getScheduleOptions(db: DB): ScheduleOptions {
  try {
    const o = JSON.parse(getSetting(db, 'schedule.options') || '{}');
    const obj = (v: unknown) => (v && typeof v === 'object' ? v : {});
    return { showTime: o.showTime !== false, next: obj(o.next) as Record<string, string>, double: obj(o.double) as Record<string, boolean>, doubleLabel: obj(o.doubleLabel) as Record<string, string>, cancelled: Array.isArray(o.cancelled) ? o.cancelled.filter((x: unknown) => typeof x === 'string') : [] };
  } catch { return { showTime: true, next: {}, double: {}, doubleLabel: {}, cancelled: [] }; }
}
export function setScheduleOptions(db: DB, patch: { showTime?: boolean; date?: string; next?: string | null; double?: boolean; doubleLabel?: string; cancel?: string; cancelled?: boolean }) {
  const o = getScheduleOptions(db);
  if (patch.cancel) o.cancelled = patch.cancelled === false ? o.cancelled.filter((x) => x !== patch.cancel) : [...new Set([...o.cancelled, patch.cancel])];
  if (patch.showTime !== undefined) o.showTime = patch.showTime;
  if (patch.date !== undefined && patch.next !== undefined) {
    assertDate(patch.date);
    if (patch.next) o.next[patch.date] = patch.next; else delete o.next[patch.date];
  }
  if (patch.date !== undefined && patch.double !== undefined) {
    assertDate(patch.date);
    if (patch.double) o.double[patch.date] = true; else delete o.double[patch.date];
  }
  if (patch.date !== undefined && patch.doubleLabel !== undefined) {
    assertDate(patch.date);
    const t = patch.doubleLabel.trim().toUpperCase().slice(0, 24);
    if (t && t !== DOUBLE_LABEL) o.doubleLabel[patch.date] = t; else delete o.doubleLabel[patch.date];
  }
  setSetting(db, 'schedule.options', JSON.stringify(o));
  return o;
}

export function listScheduleDates(db: DB, eventId: string) {
  return db.prepare('SELECT date, COUNT(*) AS items FROM schedule_items WHERE event_id = ? GROUP BY date ORDER BY date').all(eventId);
}

export function createScheduleItem(db: DB, eventId: string, input: ScheduleInput) {
  assertDate(input.date ?? '');
  const id = newId(); const t = nowIso();
  db.prepare('INSERT INTO schedule_items (id, event_id, date, time, race, fleet, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, eventId, input.date, (input.time ?? '').trim(), (input.race ?? '').trim(), (input.fleet ?? '').trim(), (input.status ?? '').trim(), (input.note ?? '').trim(), t, t);
  return id;
}

export function updateScheduleItem(db: DB, id: string, input: ScheduleInput) {
  const cur = db.prepare('SELECT * FROM schedule_items WHERE id = ?').get(id) as any;
  if (!cur) throw notFound('Schedule item');
  if (input.date !== undefined) assertDate(input.date);
  const v = Object.fromEntries(SCHEDULE_FIELDS.map((k) => [k, input[k] !== undefined ? String(input[k]).trim() : cur[k]]));
  db.prepare('UPDATE schedule_items SET date = ?, time = ?, race = ?, fleet = ?, status = ?, note = ?, updated_at = ? WHERE id = ?')
    .run(v.date, v.time, v.race, v.fleet, v.status, v.note, nowIso(), id);
}

export function deleteScheduleItem(db: DB, id: string) {
  if (!db.prepare('DELETE FROM schedule_items WHERE id = ?').run(id).changes) throw notFound('Schedule item');
}

// ---------- people (lowerthirds) ----------
/** Jan-erik → Jan-Erik: a capital at the start of each part of the name, the rest small. */
export const titleCase = (v: string) => v.trim().toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
/** How a person's name is shown: Name in title case, SURNAME in capitals (lt_comm_photo). */
export const personName = (p: { name: string; surname?: string }) => [titleCase(p.name), (p.surname ?? '').trim().toUpperCase()].filter(Boolean).join(' ');
export const PERSON_ROLES = ['Host commentator', 'Guest commentator', 'On-water commentator', 'Guest', 'Other'];
const PERSON_FIELDS = ['name', 'surname', 'role', 'language', 'title'] as const;
type PersonInput = Partial<Record<(typeof PERSON_FIELDS)[number], string>>;

export function listPeople(ctx: AssetCtx, eventId: string) {
  const rows = ctx.db.prepare('SELECT * FROM people WHERE event_id = ? ORDER BY sort, created_at').all(eventId) as any[];
  return rows.map((r) => ({ id: r.id, name: r.name, surname: r.surname ?? '', role: r.role, language: r.language, title: r.title, photo: listAssets(ctx, 'person', r.id).photo ?? null }));
}

export function createPerson(db: DB, eventId: string, input: PersonInput) {
  const id = newId(); const t = nowIso();
  const sort = (db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM people WHERE event_id = ?').get(eventId) as { n: number }).n;
  db.prepare('INSERT INTO people (id, event_id, name, surname, role, language, title, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, eventId, (input.name ?? '').trim(), (input.surname ?? '').trim(), (input.role ?? '').trim(), (input.language ?? '').trim(), (input.title ?? '').trim(), sort, t, t);
  return id;
}

export function updatePerson(db: DB, id: string, input: PersonInput) {
  const cur = db.prepare('SELECT * FROM people WHERE id = ?').get(id) as any;
  if (!cur) throw notFound('Person');
  const v = Object.fromEntries(PERSON_FIELDS.map((k) => [k, input[k] !== undefined ? String(input[k]).trim() : cur[k]]));
  db.prepare('UPDATE people SET name = ?, surname = ?, role = ?, language = ?, title = ?, updated_at = ? WHERE id = ?').run(v.name, v.surname, v.role, v.language, v.title, nowIso(), id);
}

export function deletePerson(ctx: AssetCtx, id: string) {
  if (!ctx.db.prepare('DELETE FROM people WHERE id = ?').run(id).changes) throw notFound('Person');
  removeAllForOwner(ctx, 'person', id);
}

/** Adds the three commentator roles for one language, skipping roles that already exist for it. */
export function addCommentatorSet(db: DB, eventId: string, language: string) {
  const roles = PERSON_ROLES.slice(0, 3);
  let added = 0;
  for (const role of roles) {
    if (db.prepare('SELECT 1 FROM people WHERE event_id = ? AND role = ? AND language = ?').get(eventId, role, language)) continue;
    createPerson(db, eventId, { role, language }); added++;
  }
  return { added };
}
