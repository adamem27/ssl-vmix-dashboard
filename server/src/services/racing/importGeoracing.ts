// Writes a Georacing export (see importers/georacingExport.ts) into the dashboard's event: each race goes into its
// stage (fleet set) and group (fleet) – found by name, created when missing – as that group's race N; boats are the
// event's teams (found by country code, name or alias; created when missing); buoys become marks; positions are stored
// under archive trackers; the course and the gun come from the tracks. Importing again updates the same races.
import { activeEvent, newId, nowIso, type DB } from '../../db/db.js';
import { notFound } from '../errors.js';
import { groupLetter } from '../groupNames.js';
import { FINAL_SERIES_STAGES } from '../stages.js';
import { detectCourse } from './analytics/courseDetect.js';
import { nationCode } from './importers/nations.js';
import type { ParsedRace } from './importers/georacingExport.js';
import { ensureTracker, insertFixes, setCourse } from './manage.js';

export interface ImportedRace { id: number; name: string; stage: string; group: string; raceNo: number; boats: number; positions: number; startAt: string | null; course: string; notes: string[] }
export interface ImportResult { eventId: string; races: ImportedRace[]; teamsCreated: string[]; groupsCreated: string[] }

/** Stage names of the Georacing archive that the dashboard calls otherwise (1/4 → Quarterfinals, 1/2 → Semifinals …). */
const STAGE_ALIASES: { match: RegExp; same?: RegExp; name: string; prefix: string | null }[] = [
  { match: /^1\s*\/\s*4\b/, same: /^quarter/i, name: 'Quarterfinals', prefix: 'QF' },
  { match: /^1\s*\/\s*2\b|^semi/i, same: /^semi/i, name: 'Semifinals', prefix: 'SF' },
  { match: /^final(\s*day)?\b|^finals?$/i, same: /^final\b/i, name: 'Final', prefix: null },
];
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s&-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

/** "Race 2 - Group D" -> race 2 of group D; "Grand Final" -> race 1 of "Grand Final". */
export function raceOfName(name: string): { raceNo: number; letter: string | null; group: string } {
  const m = /race\s*(\d+)\s*[-–]?\s*group\s*([A-Z])\b/i.exec(name) ?? /group\s*([A-Z])\b.*race\s*(\d+)/i.exec(name);
  if (m) {
    const [no, letter] = /^\d+$/.test(m[1]) ? [Number(m[1]), m[2]] : [Number(m[2]), m[1]];
    return { raceNo: no, letter: letter.toUpperCase(), group: `Group ${letter.toUpperCase()}` };
  }
  const r = /\brace\s*(\d+)\b/i.exec(name);
  const base = name.replace(/\(.*?\)/g, '').replace(/\s*[-–]?\s*\brace\s*\d+\b/i, '').trim() || name.trim();
  const g = /\bgroup\s*([A-Z])\b|\b(?:semi\s*final|semifinal)\s*([A-Z])\b/i.exec(base);
  return { raceNo: r ? Number(r[1]) : 1, letter: g ? (g[1] ?? g[2]).toUpperCase() : null, group: base };
}

export function importGeoracing(db: DB, parsed: ParsedRace[], opts: { eventId?: string; log?: (s: string) => void; onlyKeys?: string[] } = {}): ImportResult {
  const ev = opts.eventId ? (db.prepare('SELECT * FROM events WHERE id = ?').get(opts.eventId) as { id: string } | undefined) : activeEvent(db);
  if (!ev) throw notFound('Event');
  const eventId = ev.id;
  const log = opts.log ?? (() => {});
  const tag = eventId.slice(0, 8);
  const result: ImportResult = { eventId, races: [], teamsCreated: [], groupsCreated: [] };

  const findSet = (stage: string) => {
    const sets = db.prepare('SELECT id, name FROM fleet_sets WHERE event_id = ? ORDER BY sort, created_at').all(eventId) as { id: string; name: string }[];
    const def: { match: RegExp; same?: RegExp; name: string; prefix: string | null } | undefined = FINAL_SERIES_STAGES.find((d) => d.match.test(stage.trim())) ?? STAGE_ALIASES.find((d) => d.match.test(stage.trim()));
    let s = sets.find((x) => norm(x.name) === norm(stage)) ?? (def ? sets.find((x) => def.match.test(x.name.trim()) || (def.same?.test(x.name.trim()) ?? false)) : undefined)
      ?? sets.find((x) => norm(x.name).startsWith(norm(stage)) || norm(stage).startsWith(norm(x.name)));
    if (!s) {
      const sort = (db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM fleet_sets WHERE event_id = ?').get(eventId) as { n: number }).n;
      s = { id: newId(), name: def?.name ?? stage };
      db.prepare('INSERT INTO fleet_sets (id, event_id, name, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(s.id, eventId, s.name, sort, nowIso(), nowIso());
      result.groupsCreated.push(s.name);
    }
    return { ...s, prefix: def?.prefix ?? null };
  };
  const findFleet = (set: { id: string; name: string; prefix: string | null }, g: { letter: string | null; group: string }) => {
    const fleets = db.prepare('SELECT id, name FROM fleets WHERE fleet_set_id = ? ORDER BY sort, created_at').all(set.id) as { id: string; name: string }[];
    const plain = (n: string) => norm(n).replace(/^GRAND/, '');
    let f = (g.letter ? fleets.find((x) => groupLetter(x.name) === g.letter) : undefined) ?? fleets.find((x) => norm(x.name) === norm(g.group)) ?? fleets.find((x) => plain(x.name) === plain(g.group));
    if (!f) {
      const name = g.letter && set.prefix ? `${set.prefix} ${g.letter}` : g.group;
      const sort = (db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM fleets WHERE fleet_set_id = ?').get(set.id) as { n: number }).n;
      f = { id: newId(), name };
      db.prepare('INSERT INTO fleets (id, fleet_set_id, name, sort, size, created_at, updated_at) VALUES (?, ?, ?, ?, 4, ?, ?)').run(f.id, set.id, name, sort, nowIso(), nowIso());
      result.groupsCreated.push(`${set.name} · ${name}`);
    }
    return f;
  };
  const findTeam = (raw: string) => {
    // file names sometimes keep the race ("Race 1 - Group D - Argentina") or a download counter ("Lithuania (1)")
    const actor = raw.replace(/\s*\(\d+\)\s*$/, '').replace(/^.*\bgroup\s+[A-Z]\s*-\s*/i, '').trim() || raw;
    const code = nationCode(actor) ?? actor.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
    let t = db.prepare('SELECT id, code FROM teams WHERE code = ? COLLATE NOCASE').get(code) as { id: string; code: string } | undefined;
    if (!t) {
      const all = db.prepare('SELECT id, code, name, nickname, aliases FROM teams').all() as any[];
      t = all.find((x) => norm(x.name) === norm(actor) || norm(x.nickname ?? '') === norm(actor) || (JSON.parse(x.aliases || '[]') as string[]).some((a) => norm(a) === norm(actor)));
    }
    if (!t) {
      t = { id: newId(), code };
      db.prepare('INSERT INTO teams (id, name, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(t.id, titleCase(actor), code, nowIso(), nowIso());
      result.teamsCreated.push(code);
    }
    return t;
  };
  const placeInFleet = (fleetId: string, setId: string, teamId: string) => {
    if (db.prepare('SELECT 1 FROM fleet_slots WHERE fleet_id = ? AND team_id = ?').get(fleetId, teamId)) return;
    const used = new Set((db.prepare('SELECT position FROM fleet_slots WHERE fleet_id = ?').all(fleetId) as { position: number }[]).map((r) => r.position));
    let pos = 1; while (used.has(pos) && pos <= 16) pos++;
    if (pos > 16) return;
    db.prepare('INSERT INTO fleet_slots (fleet_id, fleet_set_id, position, team_id) VALUES (?, ?, ?, ?)').run(fleetId, setId, pos, teamId);
    db.prepare('UPDATE fleets SET size = MAX(size, ?) WHERE id = ?').run(pos, fleetId);
  };

  for (const r of parsed) {
    if (opts.onlyKeys && !opts.onlyKeys.includes(r.key)) continue;
    const stage = r.stage ?? 'Imported races';
    const g = raceOfName(r.name);
    const det = detectCourse(r.elements, r.boats);
    let from = Infinity, to = -Infinity;
    for (const pts of [...r.boats.values(), ...r.elements.values()]) for (const p of pts) { if (p.t < from) from = p.t; if (p.t > to) to = p.t; }
    const out = db.transaction(() => {
      const set = findSet(stage);
      const fleet = findFleet(set, g);
      const existing = db.prepare('SELECT id FROM trk_races WHERE fleet_id = ? AND race_no = ?').get(fleet.id, g.raceNo) as { id: number } | undefined;
      const raceId = existing?.id ?? Number(db.prepare('INSERT INTO trk_races (event_id, fleet_id, race_no, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(eventId, fleet.id, g.raceNo, nowIso(), nowIso()).lastInsertRowid);
      db.prepare(`UPDATE trk_races SET scheduled_start = ?, actual_start = ?, available_from = ?, ends_at = ?, status = 'finished', updated_at = ? WHERE id = ?`)
        .run(det.startAt, det.startAt, Number.isFinite(from) ? from : null, Number.isFinite(to) ? to : null, nowIso(), raceId);

      const markId = new Map<string, number>();
      for (const [name, fixes] of r.elements) {
        const tr = ensureTracker(db, `import:${tag}:${name}`, { label: name, kind: 'archive' });
        const role = det.roles[name] ?? 'mark';
        const m = db.prepare('SELECT id FROM trk_marks WHERE event_id = ? AND name = ?').get(eventId, name) as { id: number } | undefined;
        const id = m?.id ?? Number(db.prepare('INSERT INTO trk_marks (event_id, name, role, tracker1_id, sort, created_at, updated_at) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM trk_marks WHERE event_id = ?), ?, ?)')
          .run(eventId, name, role, tr, eventId, nowIso(), nowIso()).lastInsertRowid);
        if (m) db.prepare('UPDATE trk_marks SET tracker1_id = COALESCE(tracker1_id, ?) WHERE id = ?').run(tr, id);
        markId.set(name, id);
        insertFixes(db, tr, fixes);
      }

      let boats = 0, positions = 0;
      for (const [actor, fixes] of r.boats) {
        const team = findTeam(actor);
        placeInFleet(fleet.id, set.id, team.id);
        const tr = ensureTracker(db, `import:${tag}:${team.code}`, { label: `${team.code} (archive)`, kind: 'archive' });
        db.prepare(`INSERT INTO trk_race_boats (race_id, team_id, tracker1_id) VALUES (?, ?, ?) ON CONFLICT (race_id, team_id) DO UPDATE SET tracker1_id = excluded.tracker1_id`).run(raceId, team.id, tr);
        positions += insertFixes(db, tr, fixes);
        boats++;
      }
      setCourse(db, raceId, det.waypoints.filter((w) => markId.has(w.a) && (!w.b || markId.has(w.b))).map((w) => ({
        kind: w.kind, label: w.label, short_name: w.label.slice(0, 6), mark_a_id: markId.get(w.a)!, mark_b_id: w.b ? markId.get(w.b)! : null, rounding: w.rounding ?? null,
      })));
      return { id: raceId, name: r.name, stage: set.name, group: fleet.name, raceNo: g.raceNo, boats, positions, startAt: det.startAt ? new Date(det.startAt).toISOString() : null, course: det.waypoints.filter((w) => w.kind !== 'extra_mark').map((w) => w.label).join(' > '), notes: det.notes };
    })();
    log(`${stage} · ${r.name}: ${out.boats} boats, ${out.positions} positions, ${out.course || 'no course'}`);
    result.races.push(out);
  }
  return result;
}
