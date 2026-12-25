// What a program that plays races (SSL 3D) needs to offer them: every event, and an event's races with their state, who
// sails and whether there is anything to show. Read only; the states are the ones of the Races page.
import type { DB } from '../../db/db.js';
import { raceStartMs, raceState, type LiveRaces, type RaceRow } from './live.js';
import { overview } from './manage.js';

const BEFORE_START_MS = 30 * 60_000; // the same half hour before the gun as in the live service
const LOOK_MS = 2 * 3600_000; // trackers stay on all day: only positions near the start speak for this race

export function eventList(db: DB, now = Date.now()) {
  const events = db.prepare('SELECT id, name, timezone, year, is_active FROM events ORDER BY created_at').all() as { id: string; name: string; timezone: string; year: number; is_active: number }[];
  const races = db.prepare('SELECT * FROM trk_races').all() as RaceRow[];
  return events.map((e) => {
    const own = races.filter((r) => r.event_id === e.id), starts = own.map(raceStartMs).filter((t): t is number => t != null);
    return {
      id: e.id, name: e.name, timezone: e.timezone, year: e.year, active: !!e.is_active, races: own.length,
      live: own.filter((r) => raceState(r, now) === 'live').length, from: starts.length ? Math.min(...starts) : null, to: starts.length ? Math.max(...starts) : null,
    };
  });
}

export function schedule(db: DB, live: LiveRaces, eventId?: string) {
  const o = overview(db, live, eventId);
  const boats = db.prepare('SELECT b.race_id, t.code, t.name, b.tracker1_id AS a, b.tracker2_id AS b, b.tracker3_id AS c FROM trk_race_boats b JOIN teams t ON t.id = b.team_id JOIN trk_races r ON r.id = b.race_id WHERE r.event_id = ? AND b.active = 1 ORDER BY t.code')
    .all(o.event.id) as { race_id: number; code: string; name: string; a: number | null; b: number | null; c: number | null }[];
  const windows = new Map((db.prepare('SELECT * FROM trk_races WHERE event_id = ?').all(o.event.id) as RaceRow[]).map((r) => {
    const start = raceStartMs(r), from = r.available_from ?? (start != null ? start - BEFORE_START_MS : null);
    return [r.id, from == null ? null : { from, to: Math.min(r.ends_at ?? Infinity, (start ?? from) + LOOK_MS) }];
  }));
  const heard = db.prepare('SELECT 1 FROM trk_positions WHERE tracker_id = ? AND t BETWEEN ? AND ? LIMIT 1');
  const groups = o.stages.flatMap((s) => s.groups.map((g) => ({ g, stage: s.name })));
  const rows = [...groups.flatMap(({ g, stage }) => g.races.map((r) => ({ r, group: g.name as string | null, stage: stage as string | null, teams: g.teams }))), ...o.otherRaces.map((r) => ({ r, group: null, stage: null, teams: [] }))];
  return {
    now: Date.now(), event: o.event,
    races: rows.map(({ r, group, stage, teams }) => {
      const own = boats.filter((b) => b.race_id === r.id), w = windows.get(r.id);
      return {
        id: r.id, name: r.name, stage, group, raceNo: r.raceNo, startAt: r.startAt, status: r.status, state: r.state, rehearsal: r.rehearsal, hasCourse: r.hasCourse,
        boats: (own.length ? own : teams).map((b) => ({ code: b.code, name: b.name })),
        /** boats heard in the last minute */ online: r.online,
        /** positions of its boats are stored */ hasData: !!w && own.some((b) => [b.a, b.b, b.c].some((t) => t != null && !!heard.get(t, w.from, w.to))),
      };
    }).sort((a, b) => (a.startAt ?? Infinity) - (b.startAt ?? Infinity) || a.id - b.id),
  };
}
