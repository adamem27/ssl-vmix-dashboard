// Events: the list of all, adding and changing them, which one is current, and an event's races for programs that play
// them (SSL 3D). The current event is the one the whole dashboard works on: groups, line-ups, vMix graphics, trackers.
import { newId, nowIso, type DB } from '../../db/db.js';
import { badRequest, notFound } from '../errors.js';
import { areaOf, cleanArea } from './area.js';
import { cleanKind, DEFAULT_KIND, kindOf, type KindIn, type KindRow } from './formats.js';
import { syncFleet } from './setup.js';
import { raceStartMs, raceState, type LiveRaces, type RaceRow } from './live.js';
import { overview } from './manage.js';

interface Row extends KindRow { id: string; name: string; timezone: string; year: number; is_active: number; starts_on: string | null; days: number; area: string | null }

/** Every event, the latest first. */
export function eventList(db: DB, now = Date.now()) {
  const events = db.prepare('SELECT * FROM events').all() as Row[];
  const races = db.prepare('SELECT * FROM trk_races').all() as RaceRow[];
  const groups = new Map((db.prepare('SELECT event_id, COUNT(*) AS n FROM fleet_sets GROUP BY event_id').all() as { event_id: string; n: number }[]).map((x) => [x.event_id, x.n]));
  const joined = new Set((db.prepare('SELECT DISTINCT event_id FROM event_teams').all() as { event_id: string }[]).map((x) => x.event_id));
  return events.map((e) => {
    const own = races.filter((r) => r.event_id === e.id), starts = own.map(raceStartMs).filter((t): t is number => t != null), is = (s: string) => own.filter((r) => raceState(r, now) === s).length;
    return {
      id: e.id, name: e.name, timezone: e.timezone, year: e.year, active: !!e.is_active, startsOn: e.starts_on, days: e.days, area: areaOf(e), ...kindOf(e),
      races: own.length, live: is('live'), upcoming: is('upcoming'), over: is('replay'), empty: !own.length && !groups.get(e.id) && !joined.has(e.id),
      from: starts.length ? Math.min(...starts) : null, to: starts.length ? Math.max(...starts) : null,
    };
  }).sort((a, b) => when(b) - when(a) || a.name.localeCompare(b.name));
}
const when = (e: { startsOn: string | null; from: number | null; year: number }) => (e.startsOn ? Date.parse(e.startsOn) : e.from ?? Date.UTC(e.year, 0, 1));

export interface EventIn extends KindIn { name?: unknown; timezone?: unknown; startsOn?: unknown; days?: unknown; /** { w, s, e, n } where the boats sail; null = not marked */ area?: unknown }
function clean(v: EventIn, cur: { name: string; timezone: string; starts_on: string | null; days: number; year: number; area: string | null }) {
  const name = v.name === undefined ? cur.name : String(v.name ?? '').trim().slice(0, 200), timezone = v.timezone === undefined ? cur.timezone : String(v.timezone);
  if (!name) throw badRequest('Name the event.');
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); } catch { throw badRequest(`Unknown time zone: ${timezone}`); }
  const starts_on = v.startsOn === undefined ? cur.starts_on : v.startsOn ? String(v.startsOn) : null;
  if (starts_on && (!/^20\d\d-\d\d-\d\d$/.test(starts_on) || !Number.isFinite(Date.parse(starts_on)) || new Date(starts_on).toISOString().slice(0, 10) !== starts_on)) throw badRequest('First day: a date.');
  const days = v.days === undefined ? cur.days : Number(v.days);
  if (!Number.isInteger(days) || days < 1 || days > 60) throw badRequest('Days: 1 to 60.');
  const area = v.area === undefined ? cur.area : v.area ? JSON.stringify(cleanArea(v.area)) : null;
  return { name, timezone, starts_on, days, area, year: starts_on ? Number(starts_on.slice(0, 4)) : cur.year };
}
const find = (db: DB, id: string) => { const e = db.prepare('SELECT * FROM events WHERE id = ?').get(id) as Row | undefined; if (!e) throw notFound('Event'); return e; };

export function createEvent(db: DB, v: EventIn): string {
  const n = clean(v, { name: '', timezone: 'Europe/Warsaw', starts_on: null, days: 5, year: new Date().getFullYear(), area: null }), k = cleanKind(v, DEFAULT_KIND), id = newId();
  db.prepare('INSERT INTO events (id, name, timezone, year, starts_on, days, area, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)').run(id, n.name, n.timezone, n.year, n.starts_on, n.days, n.area, nowIso(), nowIso());
  setKind(db, id, k);
  return id;
}
const setKind = (db: DB, id: string, k: KindRow) => db.prepare('UPDATE events SET class_id = ?, class_name = ?, class_length = ?, format = ?, scoring = ? WHERE id = ?').run(k.class_id, k.class_name, k.class_length, k.format, k.scoring, id);
export function updateEvent(db: DB, id: string, v: EventIn) {
  const cur = find(db, id), n = clean(v, cur), k = cleanKind(v, cur);
  db.prepare('UPDATE events SET name = ?, timezone = ?, year = ?, starts_on = ?, days = ?, area = ?, updated_at = ? WHERE id = ?').run(n.name, n.timezone, n.year, n.starts_on, n.days, n.area, nowIso(), id);
  setKind(db, id, k);
  syncFleet(db, id);
}
/** The whole dashboard goes over to this event. Not in the middle of a race. */
export function setCurrentEvent(db: DB, id: string) {
  if (find(db, id).is_active) return;
  const cur = db.prepare('SELECT id FROM events WHERE is_active = 1').get() as { id: string } | undefined;
  if (cur && db.prepare(`SELECT 1 FROM trk_races WHERE event_id = ? AND status = 'started' AND actual_start > ? AND (ends_at IS NULL OR ends_at > ?) LIMIT 1`).get(cur.id, Date.now() - 6 * 3600_000, Date.now())) throw badRequest('A race of the current event is under way. Finish it first.');
  db.transaction(() => { db.prepare('UPDATE events SET is_active = 0 WHERE is_active = 1').run(); db.prepare('UPDATE events SET is_active = 1, updated_at = ? WHERE id = ?').run(nowIso(), id); })();
}
/** Only one added by mistake: an event with races or groups is never deleted. */
export function deleteEvent(db: DB, id: string) {
  if (find(db, id).is_active) throw badRequest('This is the current event. Make another one current first.');
  if (!eventList(db).find((e) => e.id === id)!.empty) throw badRequest('This event has races, groups or participants, so it stays.');
  db.prepare('DELETE FROM events WHERE id = ?').run(id);
}

/** An event's races in order of start, with the states of the Races page and who sails. */
export function schedule(db: DB, live: LiveRaces, eventId?: string) {
  const o = overview(db, live, eventId);
  const boats = db.prepare('SELECT b.race_id, t.code, t.name FROM trk_race_boats b JOIN teams t ON t.id = b.team_id JOIN trk_races r ON r.id = b.race_id WHERE r.event_id = ? AND b.active = 1 ORDER BY t.code').all(o.event.id) as { race_id: number; code: string; name: string }[];
  const rows = [...o.stages.flatMap((s) => s.groups.flatMap((g) => g.races.map((r) => ({ r, group: g.name as string | null, teams: g.teams })))), ...o.otherRaces.map((r) => ({ r, group: null, teams: [] }))];
  return {
    now: Date.now(), event: o.event,
    races: rows.map(({ r, group, teams }) => {
      const own = boats.filter((b) => b.race_id === r.id);
      return {
        id: r.id, name: r.name, stage: r.stage, group, raceNo: r.raceNo, startAt: r.startAt, status: r.status, state: r.state, rehearsal: r.rehearsal, hasCourse: r.hasCourse,
        boats: (own.length ? own : teams).map((b) => ({ code: b.code, name: b.name })), /** heard in the last minute */ online: r.online, /** positions are stored */ hasData: r.hasData,
      };
    }).sort((a, b) => (a.startAt ?? Infinity) - (b.startAt ?? Infinity) || a.id - b.id),
  };
}
