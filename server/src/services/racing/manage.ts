// Race office: what the Tracking section edits. Races hang off the dashboard's groups (fleets) of a stage (fleet set);
// boats are the group's teams; trackers are given to a team for the whole event and copied into each new race.
import { activeEvent, nowIso, type DB } from '../../db/db.js';
import { badRequest, notFound } from '../errors.js';
import { getTrackingConfig } from '../tracking/engine.js';
import { areaOf, testCourseOf } from './area.js';
import { kindOf, lowPoints, scoringOf } from './formats.js';
import { saveResults, getResults, sortResults, MAX_RACES } from '../results.js';
import { BOAT_STATUS } from '../tracking/calc.js';
import { copyCourseList } from './raceCourses.js';
import { packLayers } from './layers.js';
import { idOr, num, numOr, text, timeOr } from './check.js';
import { buildCourse, type BuildInput } from './courses.js';
import { eventCourse } from './setup.js';
import { raceState, raceStartMs, raceTitle, teamColour, type LiveRaces, type PointRow, type RaceRow } from './live.js';

/** `notes` of a rehearsal race (simulated boats) */
export const REHEARSAL = 'rehearsal';

const now = () => Date.now();
const inList = (n: number) => Array(n).fill('?').join(',');

// ---------- trackers ----------

/** Id of the tracker with this key (IMEI or archive key), created when unknown. */
export function ensureTracker(db: DB, key: string, opts: { label?: string; kind?: string } = {}): number {
  const row = db.prepare('SELECT id FROM trk_trackers WHERE key = ?').get(key) as { id: number } | undefined;
  if (row) return row.id;
  const r = db.prepare('INSERT INTO trk_trackers (key, label, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(key, opts.label ?? '', opts.kind ?? 'queclink', nowIso(), nowIso());
  return Number(r.lastInsertRowid);
}

export interface FixIn { t: number; lat: number; lon: number; sogKn?: number | null; cog?: number | null; battery?: number | null }

/** Stores fixes of one tracker (repeats are ignored) and its latest state. Returns the number of new fixes. */
const OLDEST_FIX = Date.UTC(2010, 0, 1);
export function insertFixes(db: DB, trackerId: number, fixes: FixIn[], receivedAt = now()): number {
  // a tracker whose clock is days ahead or was never set: its positions have no place in a race
  fixes = fixes.filter((f) => f.t > OLDEST_FIX && f.t < receivedAt + 86400_000 && Math.abs(f.lat) <= 90 && Math.abs(f.lon) <= 180);
  if (!fixes.length) return 0;
  const ins = db.prepare('INSERT OR IGNORE INTO trk_positions (tracker_id, t, lat, lon, sog_kn, cog, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  let n = 0;
  db.transaction(() => {
    for (const f of fixes) {
      n += ins.run(trackerId, Math.round(f.t), f.lat, f.lon, f.sogKn ?? null, f.cog ?? null, receivedAt).changes;
    }
    const last = fixes.reduce((a, f) => (f.t > a.t ? f : a));
    const bat = [...fixes].reverse().find((f) => f.battery != null)?.battery ?? null;
    db.prepare(`UPDATE trk_trackers SET last_lat = ?, last_lon = ?, last_fix_at = ?, last_battery = COALESCE(?, last_battery), updated_at = ?
      WHERE id = ? AND (last_fix_at IS NULL OR last_fix_at <= ? OR last_fix_at > ?)`).run(last.lat, last.lon, last.t, bat, nowIso(), trackerId, last.t, receivedAt + 300_000); // one from the future would hide all that follow
  })();
  return n;
}

export function listTrackers(db: DB, eventId: string) {
  const rows = db.prepare('SELECT * FROM trk_trackers ORDER BY kind, label, key').all() as any[];
  const teamOf = new Map((db.prepare(`SELECT tt.tracker_id, tt.slot, t.code, t.id FROM trk_team_trackers tt JOIN teams t ON t.id = tt.team_id WHERE tt.event_id = ?`).all(eventId) as any[]).map((r) => [r.tracker_id, { teamId: r.id, code: r.code, slot: r.slot }]));
  const markOf = new Map((db.prepare('SELECT id, name, tracker1_id, tracker2_id FROM trk_marks WHERE event_id = ?').all(eventId) as any[]).flatMap((m) => [[m.tracker1_id, m.name], [m.tracker2_id, m.name]]).filter(([k]) => k != null) as [number, string][]);
  const t = now();
  return rows.map((r) => ({
    id: r.id, key: r.key, label: r.label, kind: r.kind, notes: r.notes, state: r.state as string, battery: r.last_battery,
    lastFixAt: r.last_fix_at, ageS: r.last_fix_at ? Math.round((t - r.last_fix_at) / 1000) : null, lat: r.last_lat, lon: r.last_lon,
    /** confirmed profile: silent for this long is normal */ everyS: r.profile_state === 'set' ? (r.send_s as number) : null,
    team: teamOf.get(r.id) ?? null, mark: markOf.get(r.id) ?? null,
  }));
}

/** Races of an event that have not started yet: they follow the event's setup. */
export const racesAhead = (db: DB, eventId: string) =>
  db.prepare(`SELECT id, fleet_id FROM trk_races WHERE event_id = ? AND status IN ('scheduled', 'postponed') AND actual_start IS NULL AND COALESCE(scheduled_start, 9e15) > ? AND notes <> '${REHEARSAL}'`).all(eventId, now()) as { id: number; fleet_id: string | null }[];

/** A team's own tracker for the event (slot 1–3), or none. */
export function setTeamTracker(db: DB, eventId: string, teamId: string, slot: number, trackerId: number | null) {
  if (![1, 2, 3].includes(slot)) throw badRequest('Slot 1 to 3.');
  if (!db.prepare('SELECT 1 FROM events WHERE id = ?').get(eventId)) throw notFound('Event');
  if (!db.prepare('SELECT 1 FROM teams WHERE id = ?').get(teamId)) throw notFound('Team');
  if (trackerId != null && !db.prepare('SELECT 1 FROM trk_trackers WHERE id = ?').get(trackerId)) throw notFound('Tracker');
  db.transaction(() => {
    if (trackerId != null) db.prepare('DELETE FROM trk_team_trackers WHERE event_id = ? AND tracker_id = ?').run(eventId, trackerId); // one team per tracker
    db.prepare('DELETE FROM trk_team_trackers WHERE event_id = ? AND team_id = ? AND slot = ?').run(eventId, teamId, slot);
    if (trackerId != null) db.prepare('INSERT INTO trk_team_trackers (event_id, team_id, slot, tracker_id) VALUES (?, ?, ?, ?)').run(eventId, teamId, slot, trackerId);
    // races of the event that have not started yet follow (a race under way or over keeps the trackers it was sailed with)
    for (const { id } of racesAhead(db, eventId)) {
      if (trackerId != null) for (const k of [1, 2, 3]) db.prepare(`UPDATE trk_race_boats SET tracker${k}_id = NULL WHERE race_id = ? AND tracker${k}_id = ?`).run(id, trackerId);
      db.prepare(`UPDATE trk_race_boats SET tracker${slot}_id = ? WHERE race_id = ? AND team_id = ?`).run(trackerId, id, teamId);
    }
  })();
}

/** Swaps a team's main tracker with one of its backups. */
export function makeMainTracker(db: DB, eventId: string, teamId: string, slot: number) {
  const cur = teamTrackers(db, eventId, teamId), next = cur[slot - 1];
  if (![2, 3].includes(slot) || next == null) throw badRequest('Choose one of the backups.');
  db.transaction(() => { setTeamTracker(db, eventId, teamId, 1, next); setTeamTracker(db, eventId, teamId, slot, cur[0]); })();
}

function teamTrackers(db: DB, eventId: string, teamId: string): (number | null)[] {
  const rows = db.prepare('SELECT slot, tracker_id FROM trk_team_trackers WHERE event_id = ? AND team_id = ?').all(eventId, teamId) as { slot: number; tracker_id: number }[];
  return [1, 2, 3].map((s) => rows.find((r) => r.slot === s)?.tracker_id ?? null);
}

// ---------- marks ----------

export function listMarks(db: DB, eventId: string) {
  return db.prepare('SELECT * FROM trk_marks WHERE event_id = ? ORDER BY sort, name').all(eventId) as any[];
}
/** Before a buoy gets another tracker or place: races that are over keep the one they were sailed with. */
function keepMarkForPastRaces(db: DB, mark: { id: number; tracker1_id: number | null; tracker2_id: number | null; lat: number | null; lon: number | null }) {
  if (mark.tracker1_id == null && mark.tracker2_id == null && mark.lat == null) return; // nothing to keep: what is set now is the missing answer
  const races = db.prepare('SELECT * FROM trk_races WHERE id IN (SELECT race_id FROM trk_course_points WHERE mark_a_id = ? OR mark_b_id = ?)').all(mark.id, mark.id) as RaceRow[];
  const ins = db.prepare('INSERT OR IGNORE INTO trk_race_marks (race_id, mark_id, tracker1_id, tracker2_id, lat, lon) VALUES (?, ?, ?, ?, ?, ?)');
  for (const r of races) if (raceState(r) === 'replay') ins.run(r.id, mark.id, mark.tracker1_id, mark.tracker2_id, mark.lat, mark.lon);
}
/** The gun has gone and the race is not over yet. */
export function underWay(r: RaceRow, t = now()) {
  const start = raceStartMs(r);
  return start != null && start <= t && (r.status === 'started' || r.status === 'scheduled') && raceState(r, t) === 'live';
}
/** When a change of trackers or of a buoy's place counts from: this moment of the race, or its start (it was set wrong). */
export type ChangeFrom = 'now' | 'start';
interface Carried { tracker1_id: number | null; tracker2_id: number | null; tracker3_id?: number | null; lat?: number | null; lon?: number | null }
/** Keeps what a boat or a buoy had until now in a race under way; or, set wrong from the start, forgets such earlier states. */
function keepUntilNow(db: DB, raceId: number, who: { team?: string; mark?: number }, had: Carried, from: ChangeFrom) {
  if (from === 'start') { db.prepare('DELETE FROM trk_swaps WHERE race_id = ? AND (team_id = ? OR mark_id = ?)').run(raceId, who.team ?? null, who.mark ?? null); return; }
  if ([had.tracker1_id, had.tracker2_id, had.tracker3_id, had.lat].every((x) => x == null)) return; // it had nothing: the new one is the missing answer
  db.prepare('INSERT INTO trk_swaps (race_id, team_id, mark_id, until, tracker1_id, tracker2_id, tracker3_id, lat, lon) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(raceId, who.team ?? null, who.mark ?? null, now(), had.tracker1_id, had.tracker2_id, had.tracker3_id ?? null, had.lat ?? null, had.lon ?? null);
}

function markInput<T extends Parameters<typeof saveMark>[2]>(m: T): T {
  const o = { ...m };
  if (m.name != null) o.name = text(m.name, 'Name', 80);
  if (m.role !== undefined) o.role = text(m.role, 'Type', 40) || 'mark';
  for (const k of ['tracker1_id', 'tracker2_id'] as const) if (m[k] !== undefined) o[k] = idOr(m[k], 'Tracker');
  if (m.lat !== undefined) o.lat = numOr(m.lat, 'Latitude', -90, 90);
  if (m.lon !== undefined) o.lon = numOr(m.lon, 'Longitude', -180, 180);
  return o;
}
const wholePlace = (m: { lat?: number | null; lon?: number | null }) => { if ((m.lat == null) !== (m.lon == null)) throw badRequest('Give the latitude and the longitude, for example 43.695, 7.271.'); };

export function saveMark(db: DB, eventId: string, m: { /** in a race under way: a buoy laid somewhere else or given another tracker just now (the usual case) */ from?: ChangeFrom; id?: number; name?: string; role?: string; tracker1_id?: number | null; tracker2_id?: number | null; lat?: number | null; lon?: number | null }) {
  m = markInput(m);
  if (m.id) {
    const cur = db.prepare('SELECT * FROM trk_marks WHERE id = ? AND event_id = ?').get(m.id, eventId) as any;
    if (!cur) throw notFound('Mark');
    const n = { ...cur, ...Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)) };
    wholePlace(n);
    if (['tracker1_id', 'tracker2_id', 'lat', 'lon'].some((k) => n[k] !== cur[k])) {
      keepMarkForPastRaces(db, cur);
      for (const r of db.prepare('SELECT * FROM trk_races WHERE id IN (SELECT race_id FROM trk_course_points WHERE mark_a_id = ? OR mark_b_id = ?)').all(m.id, m.id) as RaceRow[])
        if (underWay(r)) keepUntilNow(db, r.id, { mark: m.id }, cur, m.from ?? 'now');
    }
    db.prepare('UPDATE trk_marks SET name = ?, role = ?, tracker1_id = ?, tracker2_id = ?, lat = ?, lon = ?, updated_at = ? WHERE id = ?')
      .run(String(n.name).trim() || cur.name, n.role, n.tracker1_id, n.tracker2_id, n.lat, n.lon, nowIso(), m.id);
    return m.id;
  }
  const name = (m.name ?? '').trim();
  if (!name) throw badRequest('Name the mark.');
  wholePlace(m);
  const sort = (db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM trk_marks WHERE event_id = ?').get(eventId) as { n: number }).n;
  return Number(db.prepare('INSERT INTO trk_marks (event_id, name, role, tracker1_id, tracker2_id, lat, lon, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(eventId, name, m.role ?? 'mark', m.tracker1_id ?? null, m.tracker2_id ?? null, m.lat ?? null, m.lon ?? null, sort, nowIso(), nowIso()).lastInsertRowid);
}
export function markEvent(db: DB, id: number): string {
  const m = db.prepare('SELECT event_id FROM trk_marks WHERE id = ?').get(id) as { event_id: string } | undefined;
  if (!m) throw notFound('Mark');
  return m.event_id;
}
export function deleteMark(db: DB, eventId: string, id: number) {
  db.prepare('DELETE FROM trk_marks WHERE id = ? AND event_id = ?').run(id, eventId);
}

// ---------- races ----------

export function getRace(db: DB, id: number): RaceRow {
  const r = db.prepare('SELECT * FROM trk_races WHERE id = ?').get(id) as RaceRow | undefined;
  if (!r) throw notFound('Race');
  return r;
}

/** Fills a race's boats from its group (teams not in it yet), with each team's own trackers. A team that left the event is not racing. */
export function addGroupBoats(db: DB, raceId: number): number {
  const r = getRace(db, raceId);
  if (!r.fleet_id) return 0;
  const teams = db.prepare('SELECT team_id FROM fleet_slots WHERE fleet_id = ? ORDER BY position').all(r.fleet_id) as { team_id: string }[];
  const out = new Set((db.prepare('SELECT team_id FROM event_teams WHERE event_id = ? AND out = 1').all(r.event_id) as { team_id: string }[]).map((x) => x.team_id));
  const ins = db.prepare('INSERT OR IGNORE INTO trk_race_boats (race_id, team_id, active, tracker1_id, tracker2_id, tracker3_id) VALUES (?, ?, ?, ?, ?, ?)');
  let n = 0;
  for (const t of teams) n += ins.run(raceId, t.team_id, out.has(t.team_id) ? 0 : 1, ...teamTrackers(db, r.event_id, t.team_id)).changes;
  return n;
}

/** Puts each team's own trackers on its boat in this race (where the team has any). */
export function applyTeamTrackers(db: DB, raceId: number): number {
  const r = getRace(db, raceId);
  const boats = db.prepare('SELECT team_id FROM trk_race_boats WHERE race_id = ?').all(raceId) as { team_id: string }[];
  let n = 0;
  for (const b of boats) {
    const tr = teamTrackers(db, r.event_id, b.team_id);
    if (!tr.some((x) => x != null)) continue;
    n += db.prepare('UPDATE trk_race_boats SET tracker1_id = ?, tracker2_id = ?, tracker3_id = ? WHERE race_id = ? AND team_id = ?').run(...tr, raceId, b.team_id).changes;
  }
  return n;
}

export interface NewRace { eventId?: string; fleetId?: string | null; raceNo?: number; name?: string; scheduledStart?: number | null; copyCourseFrom?: number | null }

/** A new race: the group's next race number, its teams as boats, the event's usual course (without one: the course of the previous race). */
export function createRace(db: DB, input: NewRace): number {
  const fleetId = input.fleetId || null;
  const group = fleetId ? (db.prepare('SELECT s.event_id FROM fleets f JOIN fleet_sets s ON s.id = f.fleet_set_id WHERE f.id = ?').get(fleetId) as { event_id: string } | undefined) : undefined;
  if (fleetId && !group) throw notFound('Group');
  const eventId = group?.event_id ?? input.eventId ?? activeEvent(db).id; // a group's race belongs to the group's event, whichever is current
  const raceNo = input.raceNo ?? (fleetId ? ((db.prepare('SELECT COALESCE(MAX(race_no), 0) + 1 AS n FROM trk_races WHERE fleet_id = ?').get(fleetId) as { n: number }).n) : 1);
  if (!Number.isInteger(raceNo) || raceNo < 1 || raceNo > MAX_RACES) throw badRequest(`Race number 1 to ${MAX_RACES}.`);
  freeNumber(db, fleetId, raceNo);
  return db.transaction(() => {
    const id = Number(db.prepare(`INSERT INTO trk_races (event_id, fleet_id, race_no, name, scheduled_start, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(eventId, fleetId, raceNo, text(input.name, 'Name', 200), input.scheduledStart ?? null, nowIso(), nowIso()).lastInsertRowid);
    addGroupBoats(db, id);
    // the course: from the race asked for, else the event's usual one, else the latest race of the event that has one
    const usual = input.copyCourseFrom ? null : eventCourse(db, eventId);
    if (usual) { courseFromTemplate(db, id, usual); return id; }
    const from = input.copyCourseFrom ?? (db.prepare(`SELECT r.id FROM trk_races r WHERE r.event_id = ? AND r.id <> ? AND r.notes <> '${REHEARSAL}' AND EXISTS (SELECT 1 FROM trk_course_points p WHERE p.race_id = r.id)
      ORDER BY COALESCE(r.actual_start, r.scheduled_start, 0) DESC, r.id DESC LIMIT 1`).get(eventId, id) as { id: number } | undefined)?.id;
    if (from) { copyCourse(db, from, id); copyCourseList(db, from, id); }
    return id;
  })();
}

/** Results go into the column of the race number: two races with one number would write over each other. An abandoned race gives its number back. */
function freeNumber(db: DB, fleetId: string | null, raceNo: number, own = 0) {
  if (fleetId && db.prepare("SELECT 1 FROM trk_races WHERE fleet_id = ? AND race_no = ? AND id <> ? AND status <> 'abandoned'").get(fleetId, raceNo, own)) throw badRequest(`This group already has a race ${raceNo}.`);
}

/** One race for each group of a stage (the next race number of each group), starts spaced by `everyMin`. */
export function createStageRaces(db: DB, setId: string, opts: { firstStart?: number | null; everyMin?: number } = {}) {
  const fleets = db.prepare('SELECT id FROM fleets WHERE fleet_set_id = ? ORDER BY sort, created_at').all(setId) as { id: string }[];
  if (!fleets.length) throw badRequest('This stage has no groups yet (vMix graphics → Groups).');
  const ev = (db.prepare('SELECT event_id FROM fleet_sets WHERE id = ?').get(setId) as { event_id: string } | undefined)?.event_id;
  if (!ev) throw notFound('Stage');
  return fleets.map((f, i) => createRace(db, { eventId: ev, fleetId: f.id, scheduledStart: opts.firstStart ? opts.firstStart + i * (opts.everyMin ?? 15) * 60_000 : null }));
}

/** A day of racing at once: one race for each entry, all or none. */
export function planRaces(db: DB, races: { fleetId: string; scheduledStart: number | null }[]) {
  if (!races.length || races.length > 60) throw badRequest('Plan 1 to 60 races at a time.');
  return db.transaction(() => races.map((r) => createRace(db, { fleetId: r.fleetId, scheduledStart: r.scheduledStart })))();
}

export function copyCourse(db: DB, fromRace: number, toRace: number) {
  const pts = db.prepare('SELECT * FROM trk_course_points WHERE race_id = ? ORDER BY seq, id').all(fromRace) as PointRow[];
  db.prepare('DELETE FROM trk_course_points WHERE race_id = ?').run(toRace);
  const ins = db.prepare('INSERT INTO trk_course_points (race_id, seq, kind, mark_a_id, mark_b_id, label, short_name, rounding, circle_m, direction, show_layline, split_visible) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const p of pts) ins.run(toRace, p.seq, p.kind, p.mark_a_id, p.mark_b_id, p.label, p.short_name, p.rounding, p.circle_m, p.direction, p.show_layline, p.split_visible);
}

export function duplicateRace(db: DB, raceId: number): number {
  const r = getRace(db, raceId);
  return createRace(db, { eventId: r.event_id, fleetId: r.fleet_id, copyCourseFrom: raceId, name: r.fleet_id ? '' : `${r.name} (copy)` });
}

const RACE_FIELDS = ['name', 'race_no', 'fleet_id', 'scheduled_start', 'actual_start', 'status', 'available_from', 'ends_at', 'circle_m', 'upwind_angle', 'downwind_angle', 'notes'] as const;
const STATUSES = ['scheduled', 'started', 'general_recall', 'postponed', 'abandoned', 'finished'];

export function updateRace(db: DB, raceId: number, patch: Partial<Record<(typeof RACE_FIELDS)[number], unknown>>) {
  const cur = getRace(db, raceId);
  if (!patch || typeof patch !== 'object') throw badRequest('Nothing to change.');
  const sets: string[] = [], vals: unknown[] = [];
  for (const k of RACE_FIELDS) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (k === 'status' && !STATUSES.includes(String(v))) throw badRequest('Unknown status.');
    if (['scheduled_start', 'actual_start', 'available_from', 'ends_at'].includes(k)) v = timeOr(v);
    if (k === 'race_no') v = num(v, 'Race number', 1, MAX_RACES, true);
    if (k === 'circle_m') v = num(v, 'Circle round the marks, m', 1, 1000);
    if (k === 'upwind_angle') v = num(v, 'Upwind angle', 0, 90);
    if (k === 'downwind_angle') v = num(v, 'Downwind angle', 90, 180);
    if (k === 'name' || k === 'notes') v = text(v, k === 'name' ? 'Name' : 'Notes', 2000);
    if (k === 'fleet_id') v = v || null;
    sets.push(`${k} = ?`); vals.push(v);
  }
  const of = <T>(k: string, was: T) => (sets.includes(`${k} = ?`) ? (vals[sets.indexOf(`${k} = ?`)] as T) : was), next = [of('fleet_id', cur.fleet_id), of('race_no', cur.race_no)] as const;
  if (next[0] !== cur.fleet_id || next[1] !== cur.race_no || (cur.status === 'abandoned' && patch.status && patch.status !== 'abandoned')) freeNumber(db, next[0], next[1], raceId);
  // the old start time no longer counts, so a later "scheduled" does not bring it back
  if (patch.status === 'general_recall' || patch.status === 'postponed') for (const k of ['actual_start', 'scheduled_start'] as const) if (!(k in patch)) { sets.push(`${k} = ?`); vals.push(null); }
  if (!sets.length) return getRace(db, raceId);
  db.prepare(`UPDATE trk_races SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...vals, nowIso(), raceId);
  return getRace(db, raceId);
}

/** Which layers viewers do not get, for one race or for every race of its event. */
export function setHidden(db: DB, raceId: number, layers: unknown, all = false) {
  const r = getRace(db, raceId), v = packLayers(layers);
  if (all) db.prepare('UPDATE trk_races SET hidden = ?, updated_at = ? WHERE event_id = ?').run(v, nowIso(), r.event_id);
  else db.prepare('UPDATE trk_races SET hidden = ?, updated_at = ? WHERE id = ?').run(v, nowIso(), raceId);
}

export function deleteRace(db: DB, raceId: number) {
  db.prepare('DELETE FROM trk_races WHERE id = ?').run(raceId);
  // the boats of a test race, with their positions
  for (const t of db.prepare("SELECT id FROM trk_trackers WHERE kind = 'sim' AND key LIKE ?").all(`test:${raceId}:%`) as { id: number }[]) { db.prepare('DELETE FROM trk_positions WHERE tracker_id = ?').run(t.id); db.prepare('DELETE FROM trk_trackers WHERE id = ?').run(t.id); }
}

// ---------- boats ----------

export function raceBoats(db: DB, raceId: number) {
  return db.prepare(`SELECT b.*, t.name, t.code FROM trk_race_boats b JOIN teams t ON t.id = b.team_id WHERE b.race_id = ? ORDER BY t.code`).all(raceId) as any[];
}
export function setBoat(db: DB, raceId: number, teamId: string, patch: { tracker1_id?: number | null; tracker2_id?: number | null; tracker3_id?: number | null; committee_status?: string | null; penalty_s?: number; penalty_note?: string | null; active?: boolean; /** another tracker in a race under way */ from?: ChangeFrom }) {
  const cur = db.prepare('SELECT * FROM trk_race_boats WHERE race_id = ? AND team_id = ?').get(raceId, teamId) as any;
  if (!cur) {
    if (!db.prepare('SELECT 1 FROM teams WHERE id = ?').get(teamId)) throw notFound('Team');
    db.prepare('INSERT INTO trk_race_boats (race_id, team_id) VALUES (?, ?)').run(raceId, teamId);
  }
  const st = patch.committee_status;
  if (st != null && st !== '' && !BOAT_STATUS.some((x) => x.code === st)) throw badRequest('Unknown status.');
  const { from = 'start', ...set } = patch, slots = ['tracker1_id', 'tracker2_id', 'tracker3_id'] as const, race = getRace(db, raceId);
  const other = slots.some((k) => set[k] !== undefined && set[k] !== (cur?.[k] ?? null));
  if (other && cur && (from === 'start' || underWay(race))) keepUntilNow(db, raceId, { team: teamId }, cur, from);
  const giver = other ? (db.prepare('SELECT * FROM trk_race_boats WHERE race_id = ? AND team_id <> ?').all(raceId, teamId) as any[]).filter((b) => slots.some((k) => set[k] != null && slots.some((j) => b[j] === set[k]))) : [];
  if (from === 'now' && underWay(race)) for (const b of giver) keepUntilNow(db, raceId, { team: b.team_id }, b, from);
  // a tracker is on one boat of a race
  for (const v of [patch.tracker1_id, patch.tracker2_id, patch.tracker3_id]) if (v != null)
    for (const k of [1, 2, 3]) db.prepare(`UPDATE trk_race_boats SET tracker${k}_id = NULL WHERE race_id = ? AND tracker${k}_id = ? AND team_id <> ?`).run(raceId, v, teamId);
  const n = { ...(cur ?? { tracker1_id: null, tracker2_id: null, tracker3_id: null, committee_status: null, penalty_s: 0, penalty_note: null, active: 1 }) };
  for (const [k, v] of Object.entries(set)) if (v !== undefined) n[k] = k === 'active' ? (v ? 1 : 0) : k === 'committee_status' ? (v || null) : v;
  db.prepare('UPDATE trk_race_boats SET tracker1_id = ?, tracker2_id = ?, tracker3_id = ?, committee_status = ?, penalty_s = ?, penalty_note = ?, active = ? WHERE race_id = ? AND team_id = ?')
    .run(n.tracker1_id, n.tracker2_id, n.tracker3_id, n.committee_status, Number(n.penalty_s) || 0, n.penalty_note, n.active, raceId, teamId);
}
export function removeBoat(db: DB, raceId: number, teamId: string) { db.prepare('DELETE FROM trk_race_boats WHERE race_id = ? AND team_id = ?').run(raceId, teamId); }

// ---------- course ----------

export function coursePoints(db: DB, raceId: number) { return db.prepare('SELECT * FROM trk_course_points WHERE race_id = ? ORDER BY seq, id').all(raceId) as PointRow[]; }

export function setCourse(db: DB, raceId: number, points: Partial<PointRow>[]) {
  getRace(db, raceId);
  db.transaction(() => {
    db.prepare('DELETE FROM trk_course_points WHERE race_id = ?').run(raceId);
    const ins = db.prepare('INSERT INTO trk_course_points (race_id, seq, kind, mark_a_id, mark_b_id, label, short_name, rounding, circle_m, direction, show_layline, split_visible) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    points.forEach((p, i) => {
      if (!p || typeof p !== 'object') throw badRequest('Unknown course point.');
      if (!['start_line', 'mark', 'gate', 'finish_line', 'extra_mark'].includes(String(p.kind))) throw badRequest('Unknown course point.');
      if (!p.mark_a_id) throw badRequest(`Point ${i + 1}: choose a mark.`);
      if ((p.kind === 'start_line' || p.kind === 'finish_line' || p.kind === 'gate') && !p.mark_b_id) throw badRequest(`${p.label || p.kind}: a line or gate needs two marks.`);
      if (p.mark_a_id === p.mark_b_id) throw badRequest(`${p.label || p.kind}: choose two different marks.`);
      ins.run(raceId, i + 1, p.kind, p.mark_a_id, p.mark_b_id ?? null, p.label ?? '', p.short_name ?? '', p.rounding ?? null, p.circle_m ?? null, p.direction ?? (p.kind === 'gate' || p.kind === 'finish_line' ? 'any' : null), p.show_layline === 0 ? 0 : 1, p.split_visible === 0 ? 0 : 1);
    });
  })();
}

export function courseFromTemplate(db: DB, raceId: number, input: BuildInput) {
  let rows;
  try { rows = buildCourse(input); } catch (e) { throw badRequest((e as Error).message); }
  setCourse(db, raceId, rows.map((r) => ({ ...r, direction: r.kind === 'gate' || r.kind === 'finish_line' ? 'any' : null })));
}

// ---------- wind and messages ----------

export function addWind(db: DB, raceId: number, w: { at?: number; direction: number; speedKn?: number | null; gustKn?: number | null; note?: string }) {
  if (typeof w.direction !== 'number' || !Number.isFinite(w.direction)) throw badRequest('Wind direction: degrees.');
  const speed = numOr(w.speedKn, 'Wind, kn', 0, 150), gust = numOr(w.gustKn, 'Gusts, kn', 0, 150);
  const dir = ((Math.round(Number(w.direction)) % 360) + 360) % 360;
  db.prepare('INSERT INTO trk_wind (race_id, at, direction, speed_kn, gust_kn, note) VALUES (?, ?, ?, ?, ?, ?)').run(raceId, timeOr(w.at) ?? now(), dir, speed, gust, text(w.note, 'Note'));
}
export function addMessage(db: DB, raceId: number, m: { body: string; level?: string; pinned?: boolean; at?: number }) {
  getRace(db, raceId);
  const body = text(m.body, 'Message', 5000).trim().slice(0, 300);
  if (!body) throw badRequest('Write a message.');
  return Number(db.prepare('INSERT INTO trk_messages (race_id, visible_from, body, level, pinned) VALUES (?, ?, ?, ?, ?)').run(raceId, timeOr(m.at) ?? now(), body, text(m.level, 'Level', 20) || 'info', m.pinned ? 1 : 0).lastInsertRowid);
}
export function deleteMessage(db: DB, id: number) { db.prepare('DELETE FROM trk_messages WHERE id = ?').run(id); }
export function setPassing(db: DB, raceId: number, teamId: string, waypointNo: number, at: number | null) {
  getRace(db, raceId);
  num(waypointNo, 'Mark', 1, 200, true);
  if (at == null) db.prepare('DELETE FROM trk_passing_overrides WHERE race_id = ? AND team_id = ? AND waypoint_no = ?').run(raceId, teamId, waypointNo);
  else db.prepare('INSERT INTO trk_passing_overrides (race_id, team_id, waypoint_no, at) VALUES (?, ?, ?, ?) ON CONFLICT (race_id, team_id, waypoint_no) DO UPDATE SET at = excluded.at').run(raceId, teamId, waypointNo, at);
}

/** The tracker saw the boat over the line at the gun, the committee did not: it started with the others. */
export function startedFine(db: DB, raceId: number, teamId: string) {
  const r = getRace(db, raceId), gun = r.actual_start ?? r.scheduled_start;
  if (gun == null) throw badRequest('The race has no start time.');
  setPassing(db, raceId, teamId, 1, gun);
}

// ---------- results into the dashboard ----------

/**
 * Writes the race's places into the group's results (vMix graphics → Results), in the column of its race number:
 * points by place from the TRACKING GFX settings (1st = 4 … by default), 0 for a boat out of the race (its status shown);
 * in an event with low points as its rules say (formats.ts); less the points off given to the boat in TRACKING GFX.
 */
export function sendResults(db: DB, live: LiveRaces, raceId: number) {
  const r = getRace(db, raceId);
  if (!r.fleet_id) throw badRequest('This race is not in a group, so it has no results table.');
  const snap = live.snapshot(raceId);
  if (!snap) throw notFound('Race');
  const cfg = getTrackingConfig(db);
  const pts = cfg.doublePoints ? cfg.pointsByPlace.map((p) => p * 2) : cfg.pointsByPlace;
  const res = getResults(db, r.fleet_id);
  const races = Math.max(res.races, r.race_no);
  const scoring = scoringOf(db, r.fleet_id);
  const low = scoring === 'places' ? null : lowPoints(scoring, snap.actors.map((a) => ({ id: a.id, rank: a.rank, finished: a.status === 'finished', status: a.committeeStatus })), res.rows.length);
  const rows = snap.actors.map((a) => {
    const place = low ? low.get(a.id) : a.committeeStatus ? 0 : a.status === 'finished' && a.rank != null ? pts[a.rank - 1] ?? 0 : undefined;
    const off = cfg.penalty[String(raceId)]?.[a.id] ?? 0; // points off set in TRACKING GFX (a late declaration): as on its boards
    const cell = place == null ? '' : String(Math.round((low ? Number(place) - off : Number(place) + off) * 100) / 100);
    const arr = Array.from({ length: races }, (_, i) => (i === r.race_no - 1 ? cell : (res.rows.find((x) => x.teamId === a.id)?.races[i] ?? '')));
    return { teamId: a.id, races: arr };
  });
  saveResults(db, r.fleet_id, { races, rows });
  const out = sortResults(db, r.fleet_id); // the standing is a graphic: the best team first without a click
  db.prepare('UPDATE trk_races SET results_sent_at = ?, status = CASE WHEN status IN (\'started\', \'scheduled\') THEN \'finished\' ELSE status END WHERE id = ?').run(nowIso(), raceId);
  return out;
}

// ---------- overview ----------

const DATA_MS = 2 * 3600_000; // trackers stay on all day: only positions near the start speak for a race
/** Whether positions of a race's boats are stored, from half an hour before its start on. */
function dataCheck(db: DB, eventId: string) {
  const boats = new Map<number, number[]>();
  for (const b of db.prepare('SELECT b.race_id, b.tracker1_id AS a, b.tracker2_id AS b, b.tracker3_id AS c FROM trk_race_boats b JOIN trk_races r ON r.id = b.race_id WHERE r.event_id = ? AND b.active = 1').all(eventId) as { race_id: number; a: number | null; b: number | null; c: number | null }[])
    boats.set(b.race_id, [...(boats.get(b.race_id) ?? []), ...[b.a, b.b, b.c].filter((x): x is number => x != null)]);
  const heard = db.prepare('SELECT 1 FROM trk_positions WHERE tracker_id = ? AND t BETWEEN ? AND ? LIMIT 1');
  return (r: RaceRow) => {
    const start = raceStartMs(r), from = r.available_from ?? (start != null ? start - 30 * 60_000 : null);
    return from != null && (boats.get(r.id) ?? []).some((t) => !!heard.get(t, from, Math.min(r.ends_at ?? Infinity, (start ?? from) + DATA_MS)));
  };
}

/** Everything the Tracking section's sidebar and overview show: stages → groups → races, teams, trackers. */
export function overview(db: DB, live: LiveRaces, eventId?: string) {
  const ev = eventId ? (db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as any) : activeEvent(db);
  if (!ev) throw notFound('Event');
  const sets = db.prepare('SELECT id, name FROM fleet_sets WHERE event_id = ? ORDER BY sort, created_at').all(ev.id) as { id: string; name: string }[];
  const fleets = db.prepare(`SELECT f.id, f.name, f.size, f.fleet_set_id AS setId FROM fleets f JOIN fleet_sets s ON s.id = f.fleet_set_id WHERE s.event_id = ? ORDER BY s.sort, f.sort, f.created_at`).all(ev.id) as { id: string; name: string; size: number; setId: string }[];
  const slots = db.prepare(`SELECT fs.fleet_id, t.id, t.code, t.name FROM fleet_slots fs JOIN teams t ON t.id = fs.team_id JOIN fleets f ON f.id = fs.fleet_id JOIN fleet_sets s ON s.id = f.fleet_set_id WHERE s.event_id = ? ORDER BY fs.position`).all(ev.id) as any[];
  const races = db.prepare('SELECT * FROM trk_races WHERE event_id = ? ORDER BY COALESCE(actual_start, scheduled_start, 9e15), race_no, id').all(ev.id) as RaceRow[];
  const boats = db.prepare(`SELECT b.race_id, COUNT(*) AS n, SUM(CASE WHEN b.tracker1_id IS NULL AND b.tracker2_id IS NULL AND b.tracker3_id IS NULL THEN 1 ELSE 0 END) AS noTracker
    FROM trk_race_boats b JOIN trk_races r ON r.id = b.race_id WHERE r.event_id = ? AND b.active = 1 GROUP BY b.race_id`).all(ev.id) as { race_id: number; n: number; noTracker: number }[];
  // boats of each race with at least one tracker heard in the last minute
  const online = new Map((db.prepare(`SELECT b.race_id, COUNT(DISTINCT b.team_id) AS n FROM trk_race_boats b JOIN trk_races r ON r.id = b.race_id
    JOIN trk_trackers t ON t.id IN (b.tracker1_id, b.tracker2_id, b.tracker3_id) WHERE r.event_id = ? AND b.active = 1 AND t.last_fix_at > ? GROUP BY b.race_id`).all(ev.id, now() - 60_000) as { race_id: number; n: number }[]).map((x) => [x.race_id, x.n]));
  const course = new Set((db.prepare('SELECT DISTINCT p.race_id FROM trk_course_points p JOIN trk_races r ON r.id = p.race_id WHERE r.event_id = ?').all(ev.id) as { race_id: number }[]).map((x) => x.race_id));
  const bm = new Map(boats.map((b) => [b.race_id, b]));
  const fleetName = new Map(fleets.map((f) => [f.id, f]));
  const setName = new Map(sets.map((s) => [s.id, s.name]));
  const t = now();
  const stored = dataCheck(db, ev.id);
  const raceDto = (r: RaceRow) => {
    const f = r.fleet_id ? fleetName.get(r.fleet_id) : null;
    return {
      id: r.id, name: raceTitle({ name: r.name, group: f?.name ?? null, stage: null, race_no: r.race_no }), fleetId: r.fleet_id, setId: f?.setId ?? null, stage: f ? setName.get(f.setId) ?? null : null,
      raceNo: r.race_no, status: r.status, state: raceState(r, t), startAt: raceStartMs(r), scheduledStart: r.scheduled_start, actualStart: r.actual_start,
      boats: bm.get(r.id)?.n ?? 0, noTracker: bm.get(r.id)?.noTracker ?? 0, online: online.get(r.id) ?? 0, hasData: stored(r), hasCourse: course.has(r.id), resultsSentAt: r.results_sent_at, rehearsal: r.notes === REHEARSAL,
    };
  };
  const teams = db.prepare(`SELECT DISTINCT t.id, t.code, t.name, t.nickname FROM teams t
    WHERE t.id IN (SELECT fs.team_id FROM fleet_slots fs JOIN fleet_sets s ON s.id = fs.fleet_set_id WHERE s.event_id = ?) OR t.id IN (SELECT team_id FROM trk_team_trackers WHERE event_id = ?)
      OR t.id IN (SELECT team_id FROM event_teams WHERE event_id = ?)
    ORDER BY t.code`).all(ev.id, ev.id, ev.id) as any[];
  const tt = db.prepare('SELECT team_id, slot, tracker_id FROM trk_team_trackers WHERE event_id = ?').all(ev.id) as { team_id: string; slot: number; tracker_id: number }[];
  const own = new Map((db.prepare('SELECT * FROM event_teams WHERE event_id = ?').all(ev.id) as { team_id: string; boat: string; color: string | null; out: number; note: string; country: string }[]).map((x) => [x.team_id, x]));
  return {
    event: { id: ev.id, name: ev.name, timezone: ev.timezone, startsOn: ev.starts_on as string | null, days: ev.days as number, active: !!ev.is_active, course: eventCourse(db, ev.id), area: areaOf(ev), testCourse: testCourseOf(ev), ...kindOf(ev) },
    stages: sets.map((s) => ({
      id: s.id, name: s.name,
      groups: fleets.filter((f) => f.setId === s.id).map((f) => ({ id: f.id, name: f.name, size: f.size, teams: slots.filter((x) => x.fleet_id === f.id).map((x) => ({ id: x.id, code: x.code, name: x.name })), races: races.filter((r) => r.fleet_id === f.id).map(raceDto) })),
    })),
    otherRaces: races.filter((r) => !r.fleet_id || !fleetName.has(r.fleet_id)).map(raceDto),
    teams: teams.map((x) => ({
      id: x.id, code: x.code, name: x.name, color: own.get(x.id)?.color ?? teamColour(db, x.code), ownColor: own.get(x.id)?.color ?? null, boat: own.get(x.id)?.boat ?? '', country: own.get(x.id)?.country ?? '', out: !!own.get(x.id)?.out, note: own.get(x.id)?.note ?? '',
      trackers: [1, 2, 3].map((s) => tt.find((y) => y.team_id === x.id && y.slot === s)?.tracker_id ?? null) })),
    trackers: listTrackers(db, ev.id),
    marks: listMarks(db, ev.id),
    live: [...races].filter((r) => raceState(r, t) === 'live' && r.status === 'started').map((r) => r.id),
  };
}

/** Races with all their positions removed are not cleaned up here; positions of trackers are kept for re-use. */
export function trackerKeysIn(db: DB, ids: number[]) {
  return ids.length ? (db.prepare(`SELECT id, key FROM trk_trackers WHERE id IN (${inList(ids.length)})`).all(...ids) as { id: number; key: string }[]) : [];
}
