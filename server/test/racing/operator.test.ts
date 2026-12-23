import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { createTeam } from '../../src/services/teams.js';
import * as fleets from '../../src/services/fleets.js';
import * as m from '../../src/services/racing/manage.js';
import * as courses from '../../src/services/racing/raceCourses.js';
import { checkPassings, type CheckInput } from '../../src/services/racing/passingCheck.js';
import { signals, trackerMessages } from '../../src/services/racing/signals.js';
import { parseMessage } from '../../src/services/racing/parser.js';
import { Racing } from '../../src/services/racing/service.js';

const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach((f) => f()); });
const auth = { authorization: 'Basic ' + Buffer.from('x:regatta').toString('base64') };

function world() {
  const s = setup();
  const teams = ['ESP', 'FRA', 'CAN'].map((c) => createTeam(s.db, { name: `Team ${c}`, code: c }));
  const setId = fleets.createSet(s.db, s.eventId, 'Final');
  const fleetId = fleets.createFleet(s.db, setId, 'Final');
  teams.forEach((t, i) => fleets.placeTeam(s.db, setId, { teamId: t, fleetId, position: i + 1 }));
  const mark = (name: string, lat: number, lon: number) => m.saveMark(s.db, s.eventId, { name, lat, lon });
  const pin = mark('Pin', 40, 3), boat = mark('Boat', 40, 3.001), m1 = mark('M1', 40.01, 3), m2 = mark('M2', 40.005, 3);
  const raceId = m.createRace(s.db, { fleetId });
  const line = (kind: 'start_line' | 'finish_line', label: string) => ({ kind, mark_a_id: pin, mark_b_id: boat, label });
  const mk = (id: number, label: string) => ({ kind: 'mark' as const, mark_a_id: id, label });
  const two = [line('start_line', 'Start'), mk(m1, 'M1'), mk(m2, 'M2'), mk(m1, 'M1'), line('finish_line', 'Finish')];
  return { ...s, teams, fleetId, raceId, marks: { pin, boat, m1, m2 }, two, one: [two[0], two[1], two[4]] };
}

describe('tracker signals', () => {
  const imei = '860201067023286';
  const inf = `+RESP:GTINF,C30302,${imei},,41,89880000000000000000,14,99,0,0.0,,3.77,0,1,2,,,20260908143011,30,,25.9,,,20260909020028,46B4$`;

  it('reads the mobile signal and the battery from a status message', () => {
    expect(parseMessage(inf)).toMatchObject({ csq: 14, batteryPercent: 30 });
    expect(parseMessage(inf.replace(',14,99,', ',99,99,'))!.csq).toBeNull();
    // another family lays its fields out differently: nothing is guessed
    expect(parseMessage(inf.replace('C30302', '060228'))).toMatchObject({ csq: null, batteryPercent: null });
  });

  it('lists every boat and buoy with each tracker, and new trackers nobody has yet', () => {
    const w = world();
    const racing = new Racing(w.db);
    cleanup.push(() => racing.stop());
    racing.store(parseMessage(inf), inf, 'tcp x');
    expect(signals(w.db, w.eventId).at(-1)).toMatchObject({ type: 'free', code: imei, trackers: [{ battery: 30, csq: 14, msgAgeS: 0, msgType: 'GTINF', fixAgeS: null, model: 'GL320M' }] });

    const main = m.ensureTracker(w.db, imei), spare = m.ensureTracker(w.db, 'spare-1', { label: 'T02' });
    m.setTeamTracker(w.db, w.eventId, w.teams[0], 1, main);
    m.setTeamTracker(w.db, w.eventId, w.teams[0], 2, spare);
    m.saveMark(w.db, w.eventId, { id: w.marks.m1, tracker1_id: m.ensureTracker(w.db, 'buoy-1') });
    const t = Date.now();
    m.insertFixes(w.db, spare, [{ t: t - 12_000, lat: 40, lon: 3, sogKn: 5 }, { t: t - 4000, lat: 40, lon: 3, sogKn: 7.5, battery: 88 }], t - 1000);
    const rows = signals(w.db, w.eventId);
    expect(rows.some((r) => r.type === 'free')).toBe(false);
    const esp = rows.find((r) => r.code === 'ESP')!;
    expect(esp.trackers.map((x) => [x.slot, x.key])).toEqual([[1, imei], [2, 'spare-1']]);
    expect(esp.trackers[1]).toMatchObject({ fixAgeS: 4, delayS: 3, perMin: 2, sogKn: 7.5, battery: 88 });
    expect(rows.find((r) => r.code === 'M1')!.trackers).toHaveLength(1);
    expect(rows.find((r) => r.code === 'FRA')!.trackers).toEqual([]);
    expect(trackerMessages(w.db, main)).toMatchObject([{ message: inf }]);

    m.makeMainTracker(w.db, w.eventId, w.teams[0], 2);
    expect(signals(w.db, w.eventId).find((r) => r.code === 'ESP')!.trackers.map((x) => x.key)).toEqual(['spare-1', imei]);
    expect(() => m.makeMainTracker(w.db, w.eventId, w.teams[0], 3)).toThrow();
  });
});

describe('spare courses', () => {
  const labels = (w: ReturnType<typeof world>) => m.coursePoints(w.db, w.raceId).map((p) => p.label);

  it('puts a spare in use and back, and keeps the times corrected by hand with their course', () => {
    const w = world();
    m.setCourse(w.db, w.raceId, w.two);
    const id = courses.addCourse(w.db, w.raceId, 'Short', { points: w.one });
    const [main, short] = courses.listCourses(w.db, w.raceId);
    expect([main.active, short.active, short.id]).toEqual([true, false, id]);
    const at = (n: number) => (w.db.prepare('SELECT at FROM trk_passing_overrides WHERE race_id = ? AND waypoint_no = ?').get(w.raceId, n) as { at: number } | undefined)?.at;
    m.setPassing(w.db, w.raceId, w.teams[0], 2, 1000); // M1: the same on both
    m.setPassing(w.db, w.raceId, w.teams[0], 3, 2000); // M2 here, the finish on the short one

    courses.useCourse(w.db, w.raceId, id);
    expect(labels(w)).toEqual(['Start', 'M1', 'Finish']);
    expect([at(2), at(3)]).toEqual([1000, undefined]);
    courses.useCourse(w.db, w.raceId, main.id);
    expect(labels(w)).toEqual(['Start', 'M1', 'M2', 'M1', 'Finish']);
    expect([at(2), at(3)]).toEqual([1000, 2000]);
    expect(courses.listCourses(w.db, w.raceId)[1].points).toHaveLength(3);
  });

  it('does not delete the course in use, and gives the next race the same list', () => {
    const w = world();
    m.setCourse(w.db, w.raceId, w.two);
    expect(courses.listCourses(w.db, w.raceId)).toMatchObject([{ id: 0, active: true }]);
    const id = courses.addCourse(w.db, w.raceId, 'Copy');
    const main = courses.listCourses(w.db, w.raceId).find((c) => c.active)!;
    expect(() => courses.deleteCourse(w.db, w.raceId, main.id)).toThrow(/in use/);
    expect(() => courses.useCourse(w.db, w.raceId, 999)).toThrow();
    const next = m.createRace(w.db, { fleetId: w.fleetId });
    expect(courses.listCourses(w.db, next).map((c) => [c.name, c.active, c.points.length])).toEqual([['Main course', true, 5], ['Copy', false, 5]]);
    courses.deleteCourse(w.db, w.raceId, id);
    expect(courses.listCourses(w.db, next)).toHaveLength(2);
  });
});

describe('how sure a rounding is', () => {
  // a boat sails north along 3° E, past a mark; 1e-5° of latitude is 1.11 m
  const LAT = 1 / 111_195, north = (from: number, to: number, everyS = 1, off = 0) => Array.from({ length: Math.floor((to - from) / (5 * everyS)) + 1 }, (_, i) => ({ t: i * everyS * 1000, lat: (from + i * 5 * everyS) * LAT, lon: off * LAT }));
  const at = (lat: number, lon = 0) => () => ({ lat: lat * LAT, lon: lon * LAT });
  const cfg = { circleM: 40, waypoints: [{ seq: 1, kind: 'start_line' as const, label: 'S', a: at(0, -50), b: at(0, 50) }, { seq: 2, kind: 'mark' as const, label: 'M', a: at(500) }] };
  const run = (b: Partial<CheckInput['boats'][number]>, o: Partial<CheckInput> = {}) =>
    checkPassings({ cfg, boats: [{ id: 'a', track: north(-100, 1000), passings: [{ index: 0, t: 20_000 }, { index: 1, t: 115_000 }], out: false, ...b }], markAgeS: () => null, ...o }).a;

  it('is sure of a clean one, and says what is wrong with the others', () => {
    expect(run({}).map((c) => c.grade)).toEqual(['ok', 'ok']);
    expect(run({ track: north(-100, 1000, 1, 36) })[1]).toMatchObject({ grade: 'uncertain', reason: expect.stringContaining('36 m from the mark') });
    expect(run({ track: north(-100, 1000, 1, 47) })[0]).toMatchObject({ grade: 'uncertain', reason: expect.stringContaining('end of the line') });
    expect(run({ track: north(-100, 1000, 40), passings: [{ index: 0, t: 20_000 }] })[0].grade).toBe('error');
    expect(run({ passings: [{ index: 0, t: 20_000 }, { index: 1, t: 24_000 }] })[1]).toMatchObject({ grade: 'error', reason: expect.stringContaining('too soon') });
    expect(run({}, { markAgeS: (i) => (i ? 300 : null) })[1]).toMatchObject({ grade: 'uncertain' });
    expect(run({}, { cfg: { ...cfg, overrides: new Map([['a', new Map([[1, 115_000]])]]) } })[1].grade).toBe('manual');
  });

  it('proposes a time for a mark the boat went by too far out, unless it is out of the race', () => {
    const by = { track: north(-100, 1000, 1, 70), passings: [{ index: 0, t: 20_000 }] };
    const c = run(by);
    expect(c[1]).toMatchObject({ index: 1, grade: 'missed', reason: expect.stringContaining('70 m') });
    expect(Math.abs(c[1].at! - 120_000)).toBeLessThanOrEqual(1000);
    expect(run({ ...by, out: true })).toHaveLength(1);
    // still on its way there
    expect(run({ ...by, track: north(-100, 480, 1, 70) })).toHaveLength(1);
  });
});

describe('what viewers see', () => {
  it('takes the ranking off the public player, for one race or all, and refuses unknown layers', async () => {
    const w = world();
    const other = m.createRace(w.db, { fleetId: w.fleetId });
    m.setCourse(w.db, w.raceId, w.two);
    const app = await buildApp({ db: w.db, assetsDir: w.ctx.assetsDir, sync: w.sync, password: 'regatta' });
    cleanup.push(() => void app.close());
    const put = (payload: object) => app.inject({ method: 'PUT', url: `/api/racing/races/${w.raceId}/hidden`, headers: auth, payload });
    expect((await put({ layers: ['nonsense'] })).statusCode).toBe(400);
    expect((await put({ layers: ['trails', 'ranking'] })).statusCode).toBe(200);
    const live = (await app.inject({ url: `/api/public/races/${w.raceId}/live`, headers: auth })).json();
    expect(live.race.hidden).toEqual(['ranking', 'trails']);
    expect(live.actors.every((a: { rank: number | null; gapS: number | null }) => a.rank === null && a.gapS === null)).toBe(true);
    expect(m.getRace(w.db, other).hidden).toBe('');
    await put({ layers: ['wind'], all: true });
    expect(m.getRace(w.db, other).hidden).toBe('wind');

    for (const url of [`/api/racing/signals`, `/api/racing/signals?race=${w.raceId}`, `/api/racing/races/${w.raceId}/checks`]) {
      expect((await app.inject({ url, headers: auth })).statusCode, url).toBe(200);
      expect((await app.inject({ url })).statusCode, url).toBe(401);
    }
    const made = await app.inject({ method: 'POST', url: `/api/racing/races/${w.raceId}/courses`, headers: auth, payload: { name: 'Spare' } });
    expect((await app.inject({ method: 'POST', url: `/api/racing/races/${w.raceId}/courses/${made.json().id}/use`, headers: auth })).statusCode).toBe(200);
    expect((await app.inject({ url: `/api/racing/races/${w.raceId}`, headers: auth })).json().courses.map((c: { active: boolean }) => c.active)).toEqual([false, true]);
  });
});
