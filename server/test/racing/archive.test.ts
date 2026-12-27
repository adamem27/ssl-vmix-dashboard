// Races out of an archive: the files of a Georacing export, the course and the gun read from the tracks, and what they
// become in the dashboard. Also the simulated race, which has to sail its own course to the end.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { zipSync } from 'fflate';
import { setup } from '../helpers.js';
import { detectCourse, roleOf } from '../../src/services/racing/analytics/courseDetect.js';
import { importGeoracing, raceOfName } from '../../src/services/racing/importGeoracing.js';
import { expand, groupRaces, parseGpx, parseXls, stageOf, type ExportFile } from '../../src/services/racing/importers/georacingExport.js';
import { nationCode } from '../../src/services/racing/importers/nations.js';
import { LiveRaces } from '../../src/services/racing/live.js';
import { SimRun } from '../../src/services/racing/simulate.js';
import { RaceEngine } from '../../src/services/racing/engine.js';
import { ELEMENTS, PLACES, placer, sailWay, wayRound, type P } from './sailing.js';
import { closeWorlds, raceWorld } from './raceWorld.js';

const T0 = Date.UTC(2026, 11, 13, 17, 0), RIO = { lat: -22.915, lon: -43.155 }, at = placer(RIO, 20), enc = (s: string) => new TextEncoder().encode(s);
const cleanup: (() => void)[] = [];
afterEach(async () => { cleanup.splice(0).forEach((f) => f()); await closeWorlds(); });

const NAMES: Record<number, string> = { 1: 'Start Pin', 2: 'Committee Boat', 3: 'Buoy M1', 6: 'Gate Left', 7: 'Gate Right', 9: 'Finish Pin', 10: 'Finish Boat', 11: 'Spare' };
/** the finish is its own line, beside the start, as it usually is on these courses */
const WHERE: Record<number, P> = { ...PLACES, 9: [200, 30], 10: [300, 30], 11: [-400, -200] };
function tracks(laps = 2, boats = ['Spain', 'France', 'Italy', 'Brazil']) {
  const way = wayRound({ template: 'windward_leeward', laps, rounding: 'port', elements: ELEMENTS }).slice(0, -1);
  way.push([200, 200], [250, 100], [250, -40]);
  const elements = new Map(Object.entries(NAMES).map(([id, n]) => [n, Array.from({ length: 200 }, (_, i) => ({ t: T0 - 300_000 + i * 10_000, ...at(WHERE[Number(id)]) }))]));
  return { elements, boats: new Map(boats.map((b, i) => [b, sailWay(way, at, 5 - i * 0.1, T0 - 8000 + i * 700)])) };
}
const gpx = (name: string, pts: { t: number; lat: number; lon: number }[]) => `<trk>\n<name>${name}</name><trkseg>${pts.map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>1</ele><time>${new Date(p.t).toISOString()}</time></trkpt>`).join('')}</trkseg></trk>`;
const doc = (x: string) => enc(`<?xml version="1.0"?><gpx>${x}</gpx>`);
function files(name = 'Race 2 - Group D', dir = '1_32 Finals/Day 1/D2/', t = tracks()): ExportFile[] {
  return [{ name: `${dir}${name}_elements.gpx`, data: doc([...t.elements].map(([n, p]) => gpx(n, p)).join('')) }, ...[...t.boats].map(([n, p]) => ({ name: `${dir}${name} - ${n}.gpx`, data: doc(gpx(n, p)) }))];
}

describe('what an element is, by its name', () => {
  it.each([['Start Pin', 'start_pin'], ['PIN START', 'start_pin'], ['Committee Boat', 'committee'], ['RC', 'committee'], ['Signal boat', 'committee'], ['Finish Boat', 'finish_boat'], ['Finish RC', 'finish_boat'], ['Finish Pin', 'finish_pin'], ['Gate L', 'gate'], ['Buoy M1', 'mark'], ['Spare gate', 'spare'], ['', 'mark']])('%s', (n, r) => { expect(roleOf(n)).toBe(r); });
});

describe('the course and the gun out of the tracks', () => {
  it.each([1, 2, 3])('%s laps', (laps) => {
    const t = tracks(laps), d = detectCourse(t.elements, t.boats);
    expect(d.startAt).toBe(T0);
    expect(d.waypoints.filter((w) => w.kind !== 'extra_mark').map((w) => w.kind)).toEqual(['start_line', ...Array.from({ length: laps }, (_, i) => (i < laps - 1 ? ['mark', 'gate'] : ['mark'])).flat(), 'finish_line']);
  });
  it('one boat that went home does not change it', () => { const t = tracks(); t.boats.set('Lost', t.boats.get('Spain')!.slice(0, 200)); expect(detectCourse(t.elements, t.boats).waypoints.filter((w) => w.kind === 'mark')).toHaveLength(2); });
  it('without boats, without elements, without anything', () => { const t = tracks(); expect(detectCourse(t.elements, new Map()).notes).toEqual(['no boat data']); expect(detectCourse(new Map(), t.boats)).toMatchObject({ startAt: null, waypoints: [] }); expect(detectCourse(new Map(), new Map([['A', []]]))).toMatchObject({ startAt: null }); });
  it('a mark nobody rounded is on the map only', () => { const t = tracks(1); expect(detectCourse(t.elements, t.boats).waypoints.filter((w) => w.kind === 'extra_mark').map((w) => w.a).sort()).toEqual(['Gate Left', 'Gate Right']); });
});

describe('names of races, stages and countries', () => {
  it.each([['Race 2 - Group D', 2, 'D', 'Group D'], ['Group B - Race 11', 11, 'B', 'Group B'], ['Grand Final', 1, null, 'Grand Final'], ['Semi Final A', 1, 'A', 'Semi Final A'], ['Petite Final Race 3', 3, null, 'Petite Final'], ['race 1 group c', 1, 'C', 'Group C'], ['Race 4', 4, null, 'Race 4']])('%s', (n, raceNo, letter, group) => { expect(raceOfName(n)).toEqual({ raceNo, letter, group }); });
  it.each([['SSL/1_32 Finals/Day 1', '1/32 Finals'], ['Final day/Grand Final', 'Final day'], ['Day 1/A', null], ['', null], ['Qualifying Series', 'Qualifying Series']])('stage of "%s"', (k, s) => { expect(stageOf(k)).toBe(s); });
  it.each([['Spain', 'ESP'], ['Great Britain', 'GBR'], ['Switzerland', 'SUI'], ['Poland', 'POL'], ['Netherlands', 'NED']])('%s is %s', (n, c) => { expect(nationCode(n)).toBe(c); });
  it('an unknown country has no code', () => { expect(nationCode('Atlantis')).toBeNull(); });
});

describe('broken files', () => {
  const head = '<table><thead><tr><th>time_provider</th><th>lt</th><th>lg</th><th>speed (m/s)</th></tr></thead>';
  it('a table cut off in the middle of a row keeps the rows before', () => { expect(parseXls(`${head}<tr><td>2026-12-13 16:50:00.000</td><td>-22.9</td><td>-43.1</td><td>3</td></tr><tr><td>2026-12-13 16:5`)).toHaveLength(1); });
  it('empty places are not 0°, 0°', () => { expect(parseXls(`${head}<tr><td>2026-12-13 16:50:00.000</td><td></td><td></td><td></td></tr>`)).toEqual([]); });
  it.each(['', '<html>', '<table></table>', head, '\u0000'])('no table: %j', (t) => { expect(parseXls(t)).toEqual([]); expect(parseGpx(t).size).toBe(0); });
  it('a point without a real time is left out', () => { expect(parseGpx('<trk><name>A</name><trkpt lat="1" lon="2"><time>soon</time></trkpt><trkpt lat="1" lon="2"><time>2026-12-13T16:50:00Z</time></trkpt></trk>').get('A')).toHaveLength(1); });
  it('signs in names', () => { expect([...parseGpx('<trk><name>A &amp; B</name></trk>').keys()]).toEqual(['A & B']); });
});

describe('an export folder', () => {
  it('zips in zips, without what a Mac adds', () => { const inner = zipSync({ 'a/b.gpx': enc('x'), '__MACOSX/a/b.gpx': enc('y'), 'a/._b.gpx': enc('z') }), all = expand([{ name: 'all.zip', data: zipSync({ 'in.zip': inner, 'c.xls': enc('c') }) }]); expect(all.map((f) => f.name).sort()).toEqual(['all/c.xls', 'all/in/a/b.gpx']); });
  it('the same race twice is one, two of the same name are two', () => { const a = files(), later = tracks(); for (const m of [later.boats, later.elements]) for (const [k, v] of m) m.set(k, v.map((p) => ({ ...p, t: p.t + 3600_000 }))); expect(groupRaces([...a, ...files('Race 2 - Group D', '1_32 Finals/Day 1/D2 copy/')])).toHaveLength(1); expect(groupRaces([...a, ...files('Race 2 - Group D', '1_32 Finals/Day 2/D2/', later)]).map((r) => r.name)).toEqual(['Race 2 - Group D', 'Race 2 - Group D (D2)']); });
  it('in the order they were sailed', () => { const later = tracks(); for (const m of [later.boats, later.elements]) for (const [k, v] of m) m.set(k, v.map((p) => ({ ...p, t: p.t + 3600_000 }))); expect(groupRaces([...files('Race 2 - Group A', 'x/', later), ...files('Race 1 - Group A', 'y/')]).map((r) => r.name)).toEqual(['Race 1 - Group A', 'Race 2 - Group A']); });
});

describe('into the dashboard', () => {
  const world = () => { const s = setup(), live = new LiveRaces(s.db); cleanup.push(() => { live.stop(); s.db.close(); }); return { ...s, live, go: (f = files()) => importGeoracing(s.db, groupRaces(f)) }; };
  it('the race is in its stage and group, with its teams, and is played to the end', () => {
    const w = world(), r = w.go(); expect(r.races[0]).toMatchObject({ raceNo: 2, boats: 4, startAt: new Date(T0).toISOString(), stage: '1/32 Finals' }); expect(r.races[0].group).toMatch(/D$/); expect(r.teamsCreated.sort()).toEqual(['BRA', 'ESP', 'FRA', 'ITA']);
    const s = w.live.snapshot(r.races[0].id)!; expect(s.race.state).toBe('replay'); expect(s.actors.map((a) => [a.sail, a.status, a.rank])).toEqual([['ESP', 'finished', 1], ['FRA', 'finished', 2], ['ITA', 'finished', 3], ['BRA', 'finished', 4]]);
  });
  it('a second time changes nothing', () => { const w = world(), n = (t: string) => (w.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as any).n, all = () => ['trk_races', 'teams', 'fleets', 'fleet_sets', 'trk_marks', 'trk_positions', 'trk_trackers', 'fleet_slots'].map(n); w.go(); const a = all(); const r = w.go(); expect(all()).toEqual(a); expect(r).toMatchObject({ teamsCreated: [], groupsCreated: [] }); });
  it('teams that are there are found by code, name or alias', () => { const w = world(); w.db.prepare("INSERT INTO teams (id, name, code, aliases, created_at, updated_at) VALUES ('t1', 'Los Toros', 'TOR', '[\"Spain\"]', '', '')").run(); const r = w.go(); expect(r.teamsCreated).not.toContain('TOR'); });
  it('files without a single position make an empty race, not a broken one', () => { const w = world(), r = w.go([{ name: 'X/Race 1 - Group A_elements.gpx', data: doc('<trk><name>Start Pin</name></trk>') }]); expect(w.live.snapshot(r.races[0].id)).toBeTruthy(); expect(w.db.prepare('SELECT available_from AS a, ends_at AS e FROM trk_races').get()).toEqual({ a: null, e: null }); });
  it('over HTTP: a zip is read, anything else is refused with a sentence', async () => {
    const w = await raceWorld(), post = (b: Uint8Array, name = 'e.zip') => w.app.inject({ method: 'POST', url: `/api/racing/import?name=${name}`, payload: Buffer.from(b), headers: { 'content-type': 'application/octet-stream' } });
    const ok = await post(zipSync(Object.fromEntries(files().map((f) => [f.name, f.data])))); expect(ok.statusCode).toBe(200); expect(ok.json().races).toHaveLength(1);
    for (const b of [enc('not a zip'), zipSync({ 'a.txt': enc('x') }), new Uint8Array()]) { const r = await post(b); expect(r.statusCode).toBe(400); expect(r.json().error.length).toBeGreaterThan(10); }
  });
});

describe('the simulated race', () => {
  it.each([[1, 4], [2, 8], [3, 16]])('%s laps with %s boats: everybody finishes, in the time it takes', (laps, n) => {
    const start = T0, run = new SimRun(RIO, 175, start, laps, Array.from({ length: n }, (_, i) => i + 1)), p = (u: number, c: number) => () => run.toLatLon(u, c);
    const e = new RaceEngine({ startAt: start, circleM: 45, waypoints: [{ seq: 1, kind: 'start_line', label: 'S', a: p(0, -60), b: p(0, 60) }, ...Array.from({ length: laps }, (_, i) => [...(i ? [{ seq: 0, kind: 'gate' as const, label: 'G', a: p(90, -25), b: p(90, 25) }] : []), { seq: 0, kind: 'mark' as const, label: 'M1', a: p(600, 0) }]).flat(), { seq: 9, kind: 'finish_line', label: 'F', a: p(0, -60), b: p(0, 60) }] });
    let t = start - 60_000; for (; t < start + 3600_000 && !run.over(t); t += 1000) for (const x of run.step(t)) e.ingest(String(x.trackerId), x.fix);
    const r = e.ranking(t); expect(r).toHaveLength(n); expect(r.every((x) => x.status === 'finished')).toBe(true); expect(r[0].elapsedS! / 60).toBeGreaterThan(3 * laps); expect(r[n - 1].elapsedS! / 60).toBeLessThan(12 * laps);
  });
  it('a rehearsal over HTTP: two at most, needs a group, ends when it is deleted', async () => {
    const w = await raceWorld(['ESP', 'FRA', 'CAN']), go = () => w.api('POST', '/api/racing/rehearsal', { fleetId: w.fleetId, startInS: 30 }); const a = await go(); expect(a.status).toBe(200); expect((await go()).status).toBe(200); expect((await go()).status).toBe(400);
    expect((await w.api('GET', '/api/racing/overview')).body.simulating).toHaveLength(2); await w.api('DELETE', `/api/racing/races/${a.body.id}`); expect((await w.api('GET', '/api/racing/overview')).body.simulating).toHaveLength(1);
  });
  it('is refused without teams', async () => { const w = await raceWorld([]); expect((await w.api('POST', '/api/racing/rehearsal', {})).status).toBe(400); });
});
void vi;
