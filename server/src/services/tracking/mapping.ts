/**
 * Links GeoRacing to the dashboard's own data: each actor to a team (by its country code, with manual
 * overrides), each race to a group of the stage (by the teams in it, the race name as a tie-break).
 */
import { GrActor, GrRace } from './parse.js';

export interface TeamRef { id: string; code: string; name: string }
export interface FleetRef { id: string; name: string; positions: (string | null)[] }

/** actor id → team id. `overrides` maps an actor id or a GeoRacing country code to a team code. */
export function mapActors(actors: GrActor[], teams: TeamRef[], overrides: Record<string, string> = {}): Map<string, string> {
  const byCode = new Map(teams.map((t) => [t.code.toUpperCase(), t.id]));
  const byName = new Map(teams.map((t) => [t.name.toUpperCase(), t.id]));
  const out = new Map<string, string>();
  for (const a of actors) {
    const forced = overrides[a.id] ?? overrides[a.nationality];
    const id = (forced && byCode.get(forced.toUpperCase())) || byCode.get(a.nationality) || byCode.get(a.shortName.toUpperCase()) || byName.get(a.name.toUpperCase());
    if (id) out.set(a.id, id);
  }
  return out;
}

/** "Race 1 - Group B" → "B"; "Last Chance Race" → "LCR"; null when the name says nothing. */
export function groupKeyOfRaceName(name: string): string | null {
  const g = name.match(/group\s+([A-Z0-9]+)/i);
  if (g) return g[1].toUpperCase();
  if (/last\s+chance/i.test(name)) return 'LCR';
  if (/qualif/i.test(name)) return 'QR';
  if (/final/i.test(name) && !/semi|quarter|1\/\d/i.test(name)) return 'FINAL';
  return null;
}

/** The group whose teams are the race's teams (most in common); the race name decides a tie. */
export function pickFleet(race: Pick<GrRace, 'name'>, raceTeamIds: string[], fleets: FleetRef[], keyOf: (fleetName: string) => string): FleetRef | null {
  const key = groupKeyOfRaceName(race.name);
  let best: FleetRef | null = null;
  let bestScore = -1;
  for (const f of fleets) {
    const common = raceTeamIds.filter((id) => f.positions.includes(id)).length;
    const score = common * 10 + (key && keyOf(f.name).toUpperCase() === key ? 5 : 0);
    if (score > bestScore) { best = f; bestScore = score; }
  }
  return bestScore > 0 ? best : null;
}

/** The race to follow now: the one live (available → end) whose start is nearest; else the next to come; else the last. */
export function pickRace(races: GrRace[], now: number): GrRace | null {
  if (!races.length) return null;
  const t = (s: string) => Date.parse(s);
  const live = races.filter((r) => now >= t(r.availableTime) && now <= t(r.endTime));
  // several live windows overlap (end_time is often the end of the day): the latest race that has started, else the earliest to start
  const started = live.filter((r) => now >= t(r.startTime)).sort((a, b) => t(b.startTime) - t(a.startTime));
  const coming = races.filter((r) => t(r.startTime) > now).sort((a, b) => t(a.startTime) - t(b.startTime));
  if (started.length && coming.length && t(coming[0].availableTime) <= now && t(coming[0].startTime) - now < 10 * 60_000) return coming[0];
  if (started.length) return started[0];
  if (coming.length) return coming[0];
  return [...races].sort((a, b) => t(b.startTime) - t(a.startTime))[0];
}
