// Setting up an event, whichever is current: who takes part and their settings, stages and groups, trackers, buoys and the
// usual course. Races that have not started yet follow every change; races under way or over keep what they were sailed with.
import { nowIso, type DB } from '../../db/db.js';
import { badRequest, notFound } from '../errors.js';
import { createFleet, createSet, firstFreePosition, isExtraGroup, MAX_FLEET_SIZE, placeTeam, setEvent, setFleetSize } from '../fleets.js';
import { nationColours } from '../nationColours.js';
import { createTeam } from '../teams.js';
import { PALETTE } from './formats.js';
import { buildCourse, TEMPLATES, type BuildInput } from './courses.js';
import { raceState, type RaceRow } from './live.js';
import { addGroupBoats, courseFromTemplate, listMarks, listTrackers, racesAhead, saveMark, setTeamTracker } from './manage.js';

export function checkEvent(db: DB, id: string): string {
  if (!db.prepare('SELECT 1 FROM events WHERE id = ?').get(id)) throw notFound('Event');
  return id;
}

// ---------- participants ----------

/** Everyone in the event: added by hand, in one of its groups, or with a tracker in it. By code. */
export const participants = (db: DB, eventId: string) => db.prepare(`SELECT id, code FROM teams WHERE id IN (SELECT team_id FROM event_teams WHERE event_id = @e)
  OR id IN (SELECT x.team_id FROM fleet_slots x JOIN fleet_sets s ON s.id = x.fleet_set_id WHERE s.event_id = @e) OR id IN (SELECT team_id FROM trk_team_trackers WHERE event_id = @e) ORDER BY code`).all({ e: eventId }) as { id: string; code: string }[];

/** Teams from the database, or typed ones (code and name): a code that is known is that team, a new one is added to the database. */
export function addParticipants(db: DB, eventId: string, v: { teamIds?: unknown; teams?: unknown }) {
  const ids = Array.isArray(v.teamIds) ? v.teamIds.map(String) : [], typed = Array.isArray(v.teams) ? (v.teams as { code?: unknown; name?: unknown }[]) : [];
  if (!ids.length && !typed.length) throw badRequest('Choose the teams.');
  if (ids.length + typed.length > 300) throw badRequest('At most 300 teams at a time.');
  return db.transaction(() => {
    let created = 0;
    for (const t of typed) {
      const code = String(t?.code ?? '').trim(), name = String(t?.name ?? '').trim();
      if (!code || code.length > 20 || name.length > 120) throw badRequest(`“${code || name}”: a code of up to 20 characters, then the name.`);
      const known = db.prepare('SELECT id FROM teams WHERE code = ? COLLATE NOCASE').get(code) as { id: string } | undefined;
      if (!known) created++;
      ids.push(known?.id ?? createTeam(db, { code: code.toUpperCase(), name: name || code.toUpperCase() }));
    }
    const before = new Set(participants(db, eventId).map((t) => t.id)), ins = db.prepare('INSERT OR IGNORE INTO event_teams (event_id, team_id) VALUES (?, ?)');
    for (const t of ids) { if (!db.prepare('SELECT 1 FROM teams WHERE id = ?').get(t)) throw notFound('Team'); ins.run(eventId, t); }
    ownColours(db, eventId, ids.filter((t) => !before.has(t)));
    syncFleet(db, eventId);
    return { added: new Set(ids.filter((t) => !before.has(t))).size, created };
  })();
}

/** Teams that are not a country get a colour of their own: the first of the palette nobody has yet. */
function ownColours(db: DB, eventId: string, ids: string[]) {
  const used = new Set((db.prepare('SELECT color FROM event_teams WHERE event_id = ? AND color IS NOT NULL').all(eventId) as { color: string }[]).map((x) => x.color));
  for (const id of ids) {
    const { code } = db.prepare('SELECT code FROM teams WHERE id = ?').get(id) as { code: string }, free = PALETTE.find((c) => !used.has(c));
    if (!free || nationColours(db, code).length) continue;
    used.add(free); db.prepare('UPDATE event_teams SET color = ? WHERE event_id = ? AND team_id = ? AND color IS NULL').run(free, eventId, id);
  }
}

/**
 * An event raced as one fleet: everybody is in its only group, which grows with the entry. With more stages or groups made
 * by hand nothing is changed.
 */
export function syncFleet(db: DB, eventId: string) {
  if ((db.prepare('SELECT format FROM events WHERE id = ?').get(eventId) as { format: string }).format !== 'fleet') return;
  const groups = () => db.prepare('SELECT f.id, f.size, f.fleet_set_id AS setId FROM fleets f JOIN fleet_sets s ON s.id = f.fleet_set_id WHERE s.event_id = ?').all(eventId) as { id: string; size: number; setId: string }[];
  followGroups(db, eventId, () => {
    const stages = (db.prepare('SELECT COUNT(*) AS n FROM fleet_sets WHERE event_id = ?').get(eventId) as { n: number }).n;
    if (!stages) createFleet(db, createSet(db, eventId, 'Series'), 'Fleet', 1);
    const g = groups();
    if (stages > 1 || g.length !== 1) return;
    const inside = new Set((db.prepare('SELECT team_id FROM fleet_slots WHERE fleet_id = ?').all(g[0].id) as { team_id: string }[]).map((x) => x.team_id));
    const outs = new Set((db.prepare('SELECT team_id FROM event_teams WHERE event_id = ? AND out = 1').all(eventId) as { team_id: string }[]).map((x) => x.team_id));
    const add = participants(db, eventId).filter((t) => !inside.has(t.id) && !outs.has(t.id)), need = inside.size + add.length;
    if (need > MAX_FLEET_SIZE) throw badRequest(`One fleet has at most ${MAX_FLEET_SIZE} boats. Use groups for more.`);
    if (need > g[0].size) setFleetSize(db, g[0].id, need);
    for (const t of add) placeTeam(db, g[0].setId, { teamId: t.id, fleetId: g[0].id, position: firstFreePosition(db, g[0].id)! });
  });
}

/** Settings of a team in this event only: boat, colour on the map, a note, and whether it is out of the event. */
export function updateParticipant(db: DB, eventId: string, teamId: string, v: { boat?: unknown; color?: unknown; note?: unknown; out?: unknown; country?: unknown }) {
  if (!participants(db, eventId).some((t) => t.id === teamId)) throw notFound('Participant');
  if (v.color && !/^#[0-9a-f]{6}$/i.test(String(v.color))) throw badRequest('Colour: #rrggbb.');
  const country = v.country === undefined ? undefined : String(v.country ?? '').trim().toUpperCase();
  if (country && !/^[A-Z]{3}$/.test(country)) throw badRequest('Country: 3 letters, such as GER.');
  db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO event_teams (event_id, team_id) VALUES (?, ?)').run(eventId, teamId);
    const set = (col: string, x: unknown) => db.prepare(`UPDATE event_teams SET ${col} = ? WHERE event_id = ? AND team_id = ?`).run(x, eventId, teamId);
    if (v.boat !== undefined) set('boat', String(v.boat ?? '').trim().slice(0, 40));
    if (country !== undefined) set('country', country);
    if (v.note !== undefined) set('note', String(v.note ?? '').trim().slice(0, 500));
    if (v.color !== undefined) set('color', v.color ? String(v.color).toLowerCase() : null);
    if (v.out !== undefined) {
      set('out', v.out ? 1 : 0);
      for (const r of racesAhead(db, eventId)) db.prepare('UPDATE trk_race_boats SET active = ? WHERE race_id = ? AND team_id = ?').run(v.out ? 0 : 1, r.id, teamId);
    }
  })();
}

/** Out of the event altogether, as if never added. A team that has raced stays, so its results and replays do too. */
export function removeParticipant(db: DB, eventId: string, teamId: string) {
  const raced = (db.prepare('SELECT r.* FROM trk_races r JOIN trk_race_boats b ON b.race_id = r.id WHERE r.event_id = ? AND b.team_id = ?').all(eventId, teamId) as RaceRow[]).some((r) => ['live', 'replay'].includes(raceState(r)));
  if (raced) throw badRequest('This team has already raced here. Set it to “Out of the event” instead: its results and replays stay.');
  db.transaction(() => {
    followGroups(db, eventId, () => db.prepare('DELETE FROM fleet_slots WHERE team_id = ? AND fleet_set_id IN (SELECT id FROM fleet_sets WHERE event_id = ?)').run(teamId, eventId));
    for (const r of racesAhead(db, eventId)) db.prepare('DELETE FROM trk_race_boats WHERE race_id = ? AND team_id = ?').run(r.id, teamId);
    for (const t of ['trk_team_trackers', 'event_teams']) db.prepare(`DELETE FROM ${t} WHERE event_id = ? AND team_id = ?`).run(eventId, teamId);
  })();
}

// ---------- stages and groups ----------

/**
 * Runs a change of the groups and takes it over into their races that have not started: a team that came into a group is in
 * its races, one that left it is not. Boats added to a race by hand stay.
 */
export function followGroups<T>(db: DB, eventId: string, change: () => T): T {
  const inGroups = () => new Set((db.prepare('SELECT x.fleet_id, x.team_id FROM fleet_slots x JOIN fleet_sets s ON s.id = x.fleet_set_id WHERE s.event_id = ?').all(eventId) as { fleet_id: string; team_id: string }[]).map((x) => `${x.fleet_id} ${x.team_id}`));
  return db.transaction(() => {
    const before = inGroups(), out = change(), after = inGroups(), races = racesAhead(db, eventId).filter((r) => r.fleet_id);
    const left = [...before].filter((x) => !after.has(x)).map((x) => x.split(' ')), changed = new Set([...after].filter((x) => !before.has(x)).map((x) => x.split(' ')[0]));
    for (const r of races) {
      for (const [fleet, team] of left) if (fleet === r.fleet_id) db.prepare('DELETE FROM trk_race_boats WHERE race_id = ? AND team_id = ?').run(r.id, team);
      if (changed.has(r.fleet_id!)) addGroupBoats(db, r.id);
    }
    return out;
  })();
}

type Fill = 'code' | 'draw' | 'none';
const whole = (v: unknown, min: number, max: number, what: string) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`${what}: ${min} to ${max}.`); return n; };

/** A stage with its groups A, B, C…, with the participants in them when asked for. */
export function createStage(db: DB, eventId: string, v: { name?: unknown; groups?: unknown; size?: unknown; fill?: unknown }): string {
  const name = String(v.name ?? '').trim().slice(0, 120), groups = whole(v.groups ?? 1, 0, 26, 'Groups'), size = whole(v.size ?? 4, 1, MAX_FLEET_SIZE, 'Teams in a group');
  if (!name) throw badRequest('Name the stage.');
  return db.transaction(() => {
    const id = createSet(db, eventId, name);
    for (let i = 0; i < groups; i++) createFleet(db, id, groupName(i), size);
    if (v.fill === 'code' || v.fill === 'draw') fillStage(db, eventId, id, { size, order: v.fill });
    return id;
  })();
}
const groupName = (i: number) => `Group ${String.fromCharCode(65 + i)}`;

/** Puts the participants without a group into the free places, one group after another, and adds groups when there are too few. */
export function fillStage(db: DB, eventId: string, setId: string, v: { size?: unknown; order?: unknown }): number {
  if (setEvent(db, setId) !== eventId) throw badRequest('This stage belongs to another event.');
  const size = whole(v.size ?? 4, 1, MAX_FLEET_SIZE, 'Teams in a group'), order: Fill = v.order === 'draw' ? 'draw' : 'code';
  const outs = new Set((db.prepare('SELECT team_id FROM event_teams WHERE event_id = ? AND out = 1').all(eventId) as { team_id: string }[]).map((x) => x.team_id));
  return followGroups(db, eventId, () => {
    const placed = new Set((db.prepare('SELECT team_id FROM fleet_slots WHERE fleet_set_id = ?').all(setId) as { team_id: string }[]).map((x) => x.team_id));
    const free = participants(db, eventId).map((t) => t.id).filter((t) => !placed.has(t) && !outs.has(t));
    if (order === 'draw') for (let i = free.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [free[i], free[j]] = [free[j], free[i]]; }
    const all = db.prepare('SELECT id, name FROM fleets WHERE fleet_set_id = ? ORDER BY sort, created_at').all(setId) as { id: string; name: string }[];
    const groups = all.filter((f) => !isExtraGroup(f.name)).map((f) => f.id), names = new Set(all.map((f) => f.name));
    let g = 0, letter = 0;
    for (const teamId of free) {
      while (g < groups.length && firstFreePosition(db, groups[g]) == null) g++;
      if (g === groups.length) {
        while (names.has(groupName(letter))) letter++;
        if (letter > 25) throw badRequest('More than 26 groups. Choose larger ones.');
        names.add(groupName(letter)); groups.push(createFleet(db, setId, groupName(letter), size));
      }
      placeTeam(db, setId, { teamId, fleetId: groups[g], position: firstFreePosition(db, groups[g])! });
    }
    return free.length;
  });
}

// ---------- trackers ----------

/** Free trackers onto the teams still without one, both in order: the first on the first. */
export function fillTrackers(db: DB, eventId: string): number {
  const has = new Set((db.prepare('SELECT team_id FROM trk_team_trackers WHERE event_id = ?').all(eventId) as { team_id: string }[]).map((x) => x.team_id));
  const outs = new Set((db.prepare('SELECT team_id FROM event_teams WHERE event_id = ? AND out = 1').all(eventId) as { team_id: string }[]).map((x) => x.team_id));
  const free = listTrackers(db, eventId).filter((t) => t.kind !== 'archive' && t.kind !== 'sim' && t.state === 'ok' && !t.team && !t.mark).sort((a, b) => (a.label || a.key).localeCompare(b.label || b.key, 'en', { numeric: true }));
  const teams = participants(db, eventId).filter((t) => !has.has(t.id) && !outs.has(t.id)).slice(0, free.length);
  db.transaction(() => teams.forEach((t, i) => setTeamTracker(db, eventId, t.id, 1, free[i].id)))();
  return teams.length;
}
/** Every tracker off the boats, for a new morning. The teams stay participants; past races keep theirs. */
export function clearTrackers(db: DB, eventId: string) {
  const own = db.prepare('SELECT team_id, slot FROM trk_team_trackers WHERE event_id = ?').all(eventId) as { team_id: string; slot: number }[];
  db.transaction(() => own.forEach((x) => { db.prepare('INSERT OR IGNORE INTO event_teams (event_id, team_id) VALUES (?, ?)').run(eventId, x.team_id); setTeamTracker(db, eventId, x.team_id, x.slot, null); }))();
}

// ---------- buoys ----------

const STANDARD: [string, string][] = [['Committee boat', 'committee'], ['Pin', 'pin'], ['M1', 'mark'], ['Gate left', 'gate'], ['Gate right', 'gate']];
/** What a windward-leeward course needs; names already there are left alone. */
export function standardMarks(db: DB, eventId: string): number {
  const have = new Set(listMarks(db, eventId).map((m) => m.name.toLowerCase())), add = STANDARD.filter(([n]) => !have.has(n.toLowerCase()));
  db.transaction(() => add.forEach(([name, role]) => saveMark(db, eventId, { name, role })))();
  return add.length;
}

// ---------- the usual course ----------

const markIds = (c: BuildInput) => Object.values(c.elements ?? {}).flat();
/** The course new races of the event get; none when it was never set or one of its buoys is gone. */
export function eventCourse(db: DB, eventId: string): BuildInput | null {
  const row = db.prepare('SELECT course FROM events WHERE id = ?').get(eventId) as { course: string | null } | undefined;
  if (!row?.course) return null;
  const c = JSON.parse(row.course) as BuildInput, own = new Set(listMarks(db, eventId).map((m) => m.id));
  return markIds(c).every((id) => own.has(id)) ? c : null;
}
/** Sets it and, when asked, gives it to races ahead: all of them or those without a course. Returns how many races got it. */
export function setEventCourse(db: DB, eventId: string, v: BuildInput | null, apply?: unknown): number {
  if (!v) { db.prepare('UPDATE events SET course = NULL WHERE id = ?').run(eventId); return 0; }
  const roles = TEMPLATES.find((t) => t.id === v.template)?.roles ?? [];
  const c: BuildInput = {
    template: String(v.template), laps: whole(v.laps, 1, 20, 'Laps'), finishAfterGate: !!v.finishAfterGate, rounding: v.rounding === 'port' || v.rounding === 'starboard' ? v.rounding : null,
    elements: Object.fromEntries(roles.filter((r) => v.elements?.[r.key]).map((r) => [r.key, v.elements[r.key]])),
  };
  try { buildCourse(c); } catch (e) { throw badRequest((e as Error).message); }
  const own = new Set(listMarks(db, eventId).map((m) => m.id));
  if (!markIds(c).every((id) => own.has(id))) throw badRequest('Choose buoys of this event.');
  return db.transaction(() => {
    db.prepare('UPDATE events SET course = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(c), nowIso(), eventId);
    const has = (id: number) => !!db.prepare('SELECT 1 FROM trk_course_points WHERE race_id = ? LIMIT 1').get(id);
    const races = apply === 'all' ? racesAhead(db, eventId) : apply === 'missing' ? racesAhead(db, eventId).filter((r) => !has(r.id)) : [];
    races.forEach((r) => courseFromTemplate(db, r.id, c));
    return races.length;
  })();
}

// ---------- from another event ----------

/** Takes parts of another event's setup over. What is already here stays; trackers and races are never copied. */
export function copySetup(db: DB, from: string, to: string, what: { participants?: unknown; groups?: unknown; buoys?: unknown; course?: unknown }) {
  checkEvent(db, from);
  if (from === to) throw badRequest('Choose another event.');
  const n = { participants: 0, stages: 0, buoys: 0, course: false };
  db.transaction(() => {
    if (what.participants) {
      const own = new Set(participants(db, to).map((t) => t.id));
      for (const t of participants(db, from)) {
        if (!own.has(t.id)) n.participants++;
        db.prepare('INSERT OR IGNORE INTO event_teams (event_id, team_id) VALUES (?, ?)').run(to, t.id);
        // out of the other event does not mean out of this one
        if (!own.has(t.id)) db.prepare('UPDATE event_teams SET (boat, color, note, country) = (SELECT boat, color, note, country FROM event_teams WHERE event_id = ? AND team_id = ?) WHERE event_id = ? AND team_id = ? AND EXISTS (SELECT 1 FROM event_teams WHERE event_id = ? AND team_id = ?)').run(from, t.id, to, t.id, from, t.id);
      }
    }
    if (what.groups) {
      const have = new Set((db.prepare('SELECT name FROM fleet_sets WHERE event_id = ?').all(to) as { name: string }[]).map((s) => s.name));
      for (const s of db.prepare('SELECT id, name FROM fleet_sets WHERE event_id = ? ORDER BY sort, created_at').all(from) as { id: string; name: string }[]) {
        if (have.has(s.name)) continue;
        const id = createSet(db, to, s.name); n.stages++;
        for (const f of db.prepare('SELECT name, size FROM fleets WHERE fleet_set_id = ? ORDER BY sort, created_at').all(s.id) as { name: string; size: number }[]) createFleet(db, id, f.name, f.size || undefined);
      }
    }
    if (what.buoys || what.course) {
      const mine = new Map(listMarks(db, to).map((m) => [m.name.toLowerCase(), m.id as number])), old = listMarks(db, from).filter((m) => !m.name.startsWith('SIM '));
      if (what.buoys) for (const m of old) if (!mine.has(m.name.toLowerCase())) { mine.set(m.name.toLowerCase(), saveMark(db, to, { name: m.name, role: m.role })); n.buoys++; }
      const c = what.course ? eventCourse(db, from) : null, here = (id: number) => mine.get(old.find((m) => m.id === id)?.name.toLowerCase() ?? '');
      if (c && markIds(c).every(here)) {
        setEventCourse(db, to, { ...c, elements: Object.fromEntries(Object.entries(c.elements).map(([k, v]) => [k, Array.isArray(v) ? [here(v[0])!, here(v[1])!] : here(v)!])) }, 'missing');
        n.course = true;
      }
    }
    syncFleet(db, to);
  })();
  return n;
}
