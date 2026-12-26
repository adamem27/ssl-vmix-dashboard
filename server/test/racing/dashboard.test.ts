import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { createTeam } from '../../src/services/teams.js';
import * as fleets from '../../src/services/fleets.js';
import { getResults } from '../../src/services/results.js';
import { updateEvent } from '../../src/services/racing/events.js';
import * as m from '../../src/services/racing/manage.js';
import { LiveRaces } from '../../src/services/racing/live.js';
import { georacingCompat } from '../../src/services/racing/compat.js';
import { raceOfName } from '../../src/services/racing/importGeoracing.js';

const lives: LiveRaces[] = [];
afterEach(() => { lives.splice(0).forEach((l) => l.stop()); });

/** An event with one stage, group "R1 A" with four teams, a tracker on each team, start/finish line and a windward mark. */
function world() {
  const s = setup();
  const codes = ['ESP', 'FRA', 'CAN', 'LTU'];
  const teams = codes.map((c) => createTeam(s.db, { name: `Team ${c}`, code: c }));
  const setId = fleets.createSet(s.db, s.eventId, '1/32 Finals');
  const fleetId = fleets.createFleet(s.db, setId, 'R1 A');
  teams.forEach((t, i) => fleets.placeTeam(s.db, setId, { teamId: t, fleetId, position: i + 1 }));
  const trackers = codes.map((c) => m.ensureTracker(s.db, `imei-${c}`, { label: c }));
  teams.forEach((t, i) => m.setTeamTracker(s.db, s.eventId, t, 1, trackers[i]));
  const mark = (name: string, lat: number, lon: number) => m.saveMark(s.db, s.eventId, { name, role: 'mark', lat, lon }) as number;
  const marks = { pin: mark('Pin', 0, -0.001), boat: mark('Committee', 0, 0.001), m1: mark('M1', 0.01, 0) };
  const live = new LiveRaces(s.db);
  lives.push(live);
  return { ...s, teams, codes, setId, fleetId, trackers, marks, live };
}

describe('racing in the dashboard', () => {
  it('a new race of a group takes its teams, their trackers and the next race number', () => {
    const w = world();
    const r1 = m.createRace(w.db, { fleetId: w.fleetId });
    const r2 = m.createRace(w.db, { fleetId: w.fleetId });
    expect(m.getRace(w.db, r1).race_no).toBe(1);
    expect(m.getRace(w.db, r2).race_no).toBe(2);
    const boats = m.raceBoats(w.db, r1);
    expect(boats.map((b) => b.code).sort()).toEqual([...w.codes].sort());
    expect(boats.every((b) => b.tracker1_id != null)).toBe(true);

    // the course of the previous race comes along to the next one
    m.setCourse(w.db, r1, [
      { kind: 'start_line', mark_a_id: w.marks.pin, mark_b_id: w.marks.boat, label: 'Start' },
      { kind: 'mark', mark_a_id: w.marks.m1, label: 'M1' },
      { kind: 'finish_line', mark_a_id: w.marks.pin, mark_b_id: w.marks.boat, label: 'Finish' },
    ]);
    const r3 = m.createRace(w.db, { fleetId: w.fleetId });
    expect(m.coursePoints(w.db, r3).map((p) => p.label)).toEqual(['Start', 'M1', 'Finish']);

    const ov = m.overview(w.db, w.live);
    const g = ov.stages[0].groups[0];
    expect(g.name).toBe('R1 A');
    expect(g.races.map((r) => r.raceNo)).toEqual([1, 2, 3]);
  });

  it('ranks the boats from their positions, sends the points to the group results and answers like Georacing', () => {
    const w = world();
    const raceId = m.createRace(w.db, { fleetId: w.fleetId });
    m.setCourse(w.db, raceId, [
      { kind: 'start_line', mark_a_id: w.marks.pin, mark_b_id: w.marks.boat, label: 'Start' },
      { kind: 'mark', mark_a_id: w.marks.m1, label: 'M1' },
      { kind: 'finish_line', mark_a_id: w.marks.pin, mark_b_id: w.marks.boat, label: 'Finish' },
    ]);
    const start = Date.now() - 30 * 60_000;
    m.updateRace(w.db, raceId, { actual_start: start, status: 'started' });

    // up to the mark and back through the line; boat i a little slower than boat i-1
    w.trackers.forEach((tid, i) => {
      const speed = 0.00005 * (1 - i * 0.05); // degrees of latitude a second (≈ 5.5 m/s for the fastest)
      const fixes = [];
      let lat = -0.0005, t = start - 20_000, up = true;
      while (t < start + 900_000) {
        fixes.push({ t, lat, lon: up ? 0.0003 : -0.0003, sogKn: 10, cog: up ? 0 : 180 });
        t += 2000;
        if (t < start) continue;
        if (up) { lat += speed * 2; if (lat > 0.0101) up = false; } else { lat -= speed * 2; if (lat < -0.001) break; }
      }
      m.insertFixes(w.db, tid, fixes);
    });

    const snap = w.live.snapshot(raceId)!;
    expect(snap.race.group).toBe('R1 A');
    const order = snap.actors.map((a) => a.sail);
    expect(order).toEqual(['ESP', 'FRA', 'CAN', 'LTU']);
    expect(snap.actors.every((a) => a.status === 'finished')).toBe(true);

    // a DSQ after the race: out of the ranking, 0 points
    m.setBoat(w.db, raceId, w.teams[1], { committee_status: 'DSQ' });
    w.live.invalidate(raceId);
    m.sendResults(w.db, w.live, raceId);
    const res = getResults(w.db, w.fleetId);
    const pts = Object.fromEntries(res.rows.map((r) => [r.teamId, r.races[0]]));
    expect(pts[w.teams[0]]).toBe('4');
    expect(pts[w.teams[1]]).toBe('0');
    expect(pts[w.teams[2]]).toBe('3');
    expect(pts[w.teams[3]]).toBe('2');
    expect(m.getRace(w.db, raceId).results_sent_at).toBeTruthy();
    // the same race in an event scored as the 52 Super Series: places, DSQ = starters + 1
    updateEvent(w.db, w.eventId, { scoring: 'tp52' });
    m.sendResults(w.db, w.live, raceId);
    expect(w.teams.map((t) => getResults(w.db, w.fleetId).rows.find((r) => r.teamId === t)!.races[0])).toEqual(['1', '5', '2', '3']);

    // Georacing-shaped API for TRACKING GFX and other tools
    const [, races] = georacingCompat(w.db, w.live, { event: 'own', data: 'races' }) as [number, any[]];
    expect(races.some((r) => String(r.id) === String(raceId))).toBe(true);
    const [, actors] = georacingCompat(w.db, w.live, { event: 'own', race: String(raceId), data: 'actors' }) as [number, any[]];
    expect(actors.map((a) => a.nationality).sort()).toEqual([...w.codes].sort());
  });

  it('reads the race and group from a Georacing race name', () => {
    expect(raceOfName('Race 2 - Group D')).toMatchObject({ raceNo: 2, letter: 'D' });
    expect(raceOfName('Race 1 - Group D (D2___)')).toMatchObject({ raceNo: 1, letter: 'D' });
    expect(raceOfName('Grand Final')).toMatchObject({ raceNo: 1 });
  });
});
