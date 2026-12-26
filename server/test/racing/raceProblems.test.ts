// What goes wrong on the water during a race: no network, a dead tracker, a tracker or buoy changed, late positions.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setup } from '../helpers.js';
import { createTeam } from '../../src/services/teams.js';
import * as fleets from '../../src/services/fleets.js';
import { getResults } from '../../src/services/results.js';
import { setTrackingConfig, TrackingEngine } from '../../src/services/tracking/engine.js';
import { Racing } from '../../src/services/racing/service.js';
import * as m from '../../src/services/racing/manage.js';
import { georacingCompat } from '../../src/services/racing/compat.js';
import { LiveRaces } from '../../src/services/racing/live.js';
import { listCourses, shortenCourse, useCourse } from '../../src/services/racing/raceCourses.js';
import { resendResults, setAutoResults } from '../../src/services/racing/raceday.js';
import { RaceEngine, type Waypoint } from '../../src/services/racing/engine.js';

const T0 = Date.parse('2026-12-25T14:00:00Z'), M = 1 / 111_195;
const ll = (x: number, y: number) => ({ lat: y * M, lon: x * M });
const cleanup: (() => void)[] = [];
afterEach(() => { vi.useRealTimers(); cleanup.splice(0).forEach((f) => f()); });

/** A race north and back at 5 m/s: line at 0, M1 500 m up, finish on the line. Trackers of ESP: 1 main, 2 backup. */
function world() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0 - 60_000);
  const s = setup(), teams = ['ESP', 'FRA'].map((c) => createTeam(s.db, { name: c, code: c }));
  const setId = fleets.createSet(s.db, s.eventId, 'Final'), fleetId = fleets.createFleet(s.db, setId, 'Final');
  teams.forEach((t, i) => fleets.placeTeam(s.db, setId, { teamId: t, fleetId, position: i + 1 }));
  const mark = (name: string, x: number, y: number) => m.saveMark(s.db, s.eventId, { name, lat: y * M, lon: x * M });
  const pin = mark('Pin', -100, 0), boat = mark('Boat', 100, 0), m1 = mark('M1', 0, 500);
  const tr = ['main', 'backup', 'spare', 'other'].map((k) => m.ensureTracker(s.db, k));
  const raceId = m.createRace(s.db, { fleetId, scheduledStart: T0 });
  m.setCourse(s.db, raceId, [{ kind: 'start_line', mark_a_id: pin, mark_b_id: boat, label: 'Start' }, { kind: 'mark', mark_a_id: m1, label: 'M1', circle_m: 30 }, { kind: 'finish_line', mark_a_id: pin, mark_b_id: boat, label: 'Finish' }]);
  m.setBoat(s.db, raceId, teams[0], { tracker1_id: tr[0], tracker2_id: tr[1] });
  m.setBoat(s.db, raceId, teams[1], { tracker1_id: tr[3] });
  const live = new LiveRaces(s.db);
  cleanup.push(() => live.stop());
  const y = (sec: number) => (sec < 104 ? -20 + 5 * sec : 500 - 5 * (sec - 104)); // rounds M1 at 104 s, home at 204 s
  /** positions of a tracker for the seconds a to b, arriving now */
  const send = (k: number, a: number, b: number, x = 0) => m.insertFixes(s.db, tr[k], Array.from({ length: b - a + 1 }, (_, i) => ({ t: T0 + (a + i) * 1000, lat: y(a + i) * M, lon: x * M, sogKn: 9.7, cog: 0 })), Date.now());
  const at = (sec: number) => { vi.setSystemTime(T0 + sec * 1000); live.invalidate(); return live.snapshot(raceId)!.actors.find((a) => a.sail === 'ESP')!; };
  return { ...s, teams, tr, raceId, live, send, at, m1, y };
}

describe('during a race', () => {
  it('counts a mark rounded while the tracker had no network, once its stored positions come', () => {
    const w = world();
    w.send(0, -30, 80); expect(w.at(80).passed).toBe(1);
    vi.setSystemTime(T0 + 130_000); w.send(0, 126, 130); // the network is back: the newest first
    expect(w.at(130).passed).toBe(1);
    vi.setSystemTime(T0 + 132_000); w.send(0, 81, 125);
    w.at(132); const a = w.at(137);
    expect(a.passed).toBe(2);
    expect(Math.abs(Date.parse(a.passings[1].at) - T0 - 98_000)).toBeLessThan(8000);
  });

  it('a backup that takes over brings the seconds since the main tracker fell silent', () => {
    const w = world();
    w.send(0, -30, 92); w.send(1, -30, 92, 2); w.at(92);
    for (let t = 97; t <= 122; t += 5) { vi.setSystemTime(T0 + t * 1000); w.send(1, t - 4, t, 2); w.at(t); }
    const a = w.at(123);
    expect(a.onBackup).toBe(true);
    expect(a.passed).toBe(2); // M1 was rounded in those 20 seconds
    const pts = w.live.tracks(w.raceId, 0)!.actors[w.teams[0]];
    expect(Math.max(...pts.slice(1).map((p, i) => p[0] - pts[i][0]))).toBeLessThan(4000);
  });

  it('a tracker changed on the water keeps what the old one saw, and what the new one did ashore does not count', () => {
    const w = world();
    w.send(0, -30, 110); w.send(2, -30, 109, 5000); expect(w.at(110).passed).toBe(2);
    m.setBoat(w.db, w.raceId, w.teams[0], { tracker1_id: w.tr[2], from: 'now' });
    vi.setSystemTime(T0 + 150_000); w.send(2, 111, 150);
    const a = w.at(150);
    expect(a.passed).toBe(2); expect(a.trackerInfo[0].label).toBe('spare');
    expect(a.lon! * 111_195).toBeLessThan(10);
    expect(w.live.tracks(w.raceId, 0)!.actors[w.teams[0]].every((p) => p[2] < 100 * M)).toBe(true);
    // the graphics' own history reads the same
    const minute = georacingCompat(w.db, w.live, { event: w.eventId, race: String(w.raceId), data: 'positions/2026_12_25__14_01__positions' })[1] as { positions: { id: string; lg: number }[] }[];
    expect(minute.length).toBeGreaterThan(57); expect(minute.every((f) => f.positions.filter((p) => p.id === w.teams[0]).every((p) => p.lg < 100 * M))).toBe(true);
    // it was set wrong from the start: then the new one speaks for the whole race
    m.setBoat(w.db, w.raceId, w.teams[0], { tracker1_id: w.tr[0], from: 'start' });
    expect(w.at(151).passed).toBe(2);
    expect(w.db.prepare('SELECT COUNT(*) AS n FROM trk_swaps').get()).toEqual({ n: 0 });
  });

  it('a tracker given to another boat during the race: each boat keeps its part', () => {
    const w = world();
    w.send(0, -30, 60); w.send(3, -30, 60, 40); w.at(60);
    m.setBoat(w.db, w.raceId, w.teams[1], { tracker1_id: w.tr[0], from: 'now' });
    const snap = (w.at(61), w.live.snapshot(w.raceId)!);
    expect(snap.actors.map((a) => a.passed)).toEqual([1, 1]);
    expect(snap.actors.find((a) => a.sail === 'ESP')!.trackerInfo.map((t) => t.label)).toEqual(['backup']);
  });

  it('a buoy without a tracker laid somewhere else during the race does not undo the roundings', () => {
    const w = world();
    w.send(0, -30, 110); expect(w.at(110).passed).toBe(2);
    m.saveMark(w.db, w.eventId, { id: w.m1, lat: 700 * M });
    expect(w.at(111).passed).toBe(2);
    expect(w.live.snapshot(w.raceId)!.course[1].a!.lat).toBeCloseTo(700 * M, 6);
    m.saveMark(w.db, w.eventId, { id: w.m1, lat: 701 * M, from: 'start' }); // it was there all the time
    expect(w.at(112).passed).toBe(1);
  });
});

describe('general recall', () => {
  it('nobody has started until the new gun, whatever line is crossed on the way back', () => {
    const w = world();
    w.send(0, -30, 10); expect(w.at(10).passed).toBe(1);
    m.updateRace(w.db, w.raceId, { status: 'general_recall', actual_start: null });
    expect(w.at(12)).toMatchObject({ passed: 0, status: 'pre_start', rank: null });
    m.updateRace(w.db, w.raceId, { status: 'scheduled', scheduled_start: T0 + 300_000 });
    expect(w.at(20)).toMatchObject({ passed: 0, status: 'pre_start' });
  });
});

describe('trackers that send at different moments', () => {
  const run = (ids: string[], wp: Waypoint[], at?: number) => {
    const e = new RaceEngine({ startAt: 0, circleM: 30, waypoints: wp } as any);
    // both sail the same way at 5 m/s, A two metres ahead; B's last message is four seconds older
    const pos = (id: string, t: number) => ll(0, -20 + 5 * t + (id === 'A' ? 2 : 0));
    for (let t = 1; t <= 24; t++) for (const id of ids) if (id !== 'A' || t <= 20) e.ingest(id, { t: t * 1000, ...pos(id, t), speedKn: 9.7, course: 0 } as any);
    return e.ranking(24_000, at).map((r) => `${r.rank}${r.id}:${r.passedCount}`);
  };
  const line = (y: number, kind: Waypoint['kind']): Waypoint => ({ kind, a: () => ll(-50, y), b: () => ll(50, y), direction: 'any' } as any);
  it('are compared at the same moment', () => {
    const wp = [line(0, 'start_line'), line(500, 'finish_line')];
    expect(run(['A', 'B'], wp)).toEqual(['1B:1', '2A:1']); // the newest positions: wrong
    expect(run(['A', 'B'], wp, 20_000)).toEqual(['1A:1', '2B:1']);
  });
  it('a finish seen before another boat was heard waits for it', () => {
    const wp = [line(0, 'start_line'), line(90, 'finish_line')];
    expect(run(['A', 'B'], wp)[0]).toBe('1B:2'); expect(run(['A', 'B'], wp, 20_000)).toEqual(['1A:1', '2B:1']);
  });
});

describe('a boat whose trackers died', () => {
  it('finishes at the time the committee wrote down, though nobody saw it at the marks', () => {
    const w = world();
    w.send(0, -30, 60); w.at(60); // silent before M1
    m.setPassing(w.db, w.raceId, w.teams[0], 3, T0 + 240_000);
    expect(w.at(230)).toMatchObject({ passed: 1, status: 'racing' }); // not before that time
    const a = w.at(250);
    expect(a).toMatchObject({ passed: 3, status: 'finished', finishedAt: new Date(T0 + 240_000).toISOString() });
    expect(a.passings.map((p) => p.est ?? false)).toEqual([false, true, false]);
    const marks = georacingCompat(w.db, w.live, { data: 'splittimes', race: String(w.raceId) } as any)[1] as any[];
    expect(marks.map((x) => x.splittimes.length)).toEqual([1, 0, 1]); // no made-up time at M1 on the graphics
    m.setPassing(w.db, w.raceId, w.teams[0], 3, null); expect(w.at(251)).toMatchObject({ passed: 1, status: 'racing' });
  });
});

describe('results', () => {
  it('put the best team first by themselves', () => {
    const w = world();
    m.setPassing(w.db, w.raceId, w.teams[1], 3, T0 + 200_000); m.setPassing(w.db, w.raceId, w.teams[0], 3, T0 + 210_000); w.at(220);
    m.sendResults(w.db, w.live, w.raceId);
    const g = getResults(w.db, m.getRace(w.db, w.raceId).fleet_id!);
    expect(g.rows.map((r) => [r.teamId === w.teams[1] ? 'FRA' : 'ESP', r.races[0]])).toEqual([['FRA', '4'], ['ESP', '3']]);
  });
});

describe('TRACKING GFX of our own races', () => {
  it('a DNF, a finish time and the order put right there count for the race and its results', async () => {
    const w = world(), svc = new Racing(w.db); cleanup.push(() => svc.live.stop());
    m.setPassing(w.db, w.raceId, w.teams[0], 3, T0 + 200_000); m.setPassing(w.db, w.raceId, w.teams[1], 3, T0 + 203_000);
    m.updateRace(w.db, w.raceId, { status: 'started', actual_start: T0 }); w.at(210);
    setTrackingConfig(w.db, { base: 'own', raceId: String(w.raceId) });
    const e = new TrackingEngine(w.ctx, { trackingLayer: 7, pushTracking: async () => 0 } as any);
    const tick = async () => { for (let i = 0; i < 6; i++) await e.tick({ push: false }); };
    const order = () => { svc.live.invalidate(); return svc.live.snapshot(w.raceId)!.actors.map((a) => `${a.sail}${a.committeeStatus ? ' ' + a.committeeStatus : ''}`); };
    await tick(); expect(order()).toEqual(['ESP', 'FRA']);
    e.correct({ action: 'down', mark: 'finish', boat: w.teams[0] }); await tick();
    expect(order()).toEqual(['FRA', 'ESP']);
    expect(e.correctionsView().marks[0]).toMatchObject({ manual: true, rows: [{ code: 'FRA', raceS: 200 }, { code: 'ESP', raceS: 203 }] }); // moved once, not twice
    e.setStatus(w.teams[1], 'DNF'); expect(order()).toEqual(['ESP', 'FRA DNF']); expect(e.statusView().boats.find((b) => b.actorId === w.teams[1])!.status).toBe('DNF');
    m.sendResults(w.db, svc.live, w.raceId);
    expect(getResults(w.db, m.getRace(w.db, w.raceId).fleet_id!).rows.map((r) => r.races[0])).toEqual(['4', '0']);
    e.setStatus(w.teams[1], ''); e.correct({ action: 'set', mark: 'finish', boat: w.teams[1], how: 'time', seconds: 190 }); await tick();
    expect(e.correctionsView().marks[0].rows.map((r) => [r.code, r.raceS, r.set])).toEqual([['FRA', 190, true], ['ESP', 203, true]]);
  });

  it('a race finished by hand sends its results when the last boat still out gets a status', () => {
    const w = world(); setAutoResults(w.db, true);
    w.send(0, -30, 210); w.send(3, -30, 100, 5); w.at(211);
    const sent = () => (w.db.prepare('SELECT results_sent_at AS at FROM trk_races WHERE id = ?').get(w.raceId) as { at: string | null }).at;
    m.updateRace(w.db, w.raceId, { status: 'finished' }); resendResults(w.db, w.live, w.raceId);
    expect(sent()).toBeNull(); // FRA has no result yet
    m.setBoat(w.db, w.raceId, w.teams[1], { committee_status: 'DNF' }); resendResults(w.db, w.live, w.raceId);
    expect(sent()).not.toBeNull();
  });

  it('the course is shortened during the race: finish at the mark by the committee boat, and the full course can come back', () => {
    const w = world();
    w.send(0, -30, 90); expect(w.at(90).passed).toBe(1);
    expect(() => shortenCourse(w.db, w.raceId, 2, 'here')).toThrow(/between the start and the finish/);
    const full = listCourses(w.db, w.raceId).find((c) => c.active)!;
    shortenCourse(w.db, w.raceId, 1, 'here'); w.live.invalidate();
    const pts = m.coursePoints(w.db, w.raceId) as { kind: string; mark_a_id: number }[];
    expect(pts.map((p) => p.kind)).toEqual(['start_line', 'finish_line']); expect(pts[1].mark_a_id).toBe(w.m1);
    expect(w.at(91).passed).toBe(1);
    useCourse(w.db, w.raceId, listCourses(w.db, w.raceId).find((c) => c.name === full.name)!.id); w.live.invalidate();
    expect((m.coursePoints(w.db, w.raceId) as unknown[]).length).toBe(3);
  });
});
