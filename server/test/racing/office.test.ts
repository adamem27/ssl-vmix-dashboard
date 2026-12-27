// The race office through the API of the panel: planning, the start, statuses, times by hand, courses, results, exports.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fleets from '../../src/services/fleets.js';
import { getResults } from '../../src/services/results.js';
import { raceDayTick } from '../../src/services/racing/raceday.js';
import { raceState } from '../../src/services/racing/live.js';
import { closeWorlds, M, raceWorld, sail, still, T0 } from './raceWorld.js';

afterEach(closeWorlds);
type W = Awaited<ReturnType<typeof raceWorld>>;
const R = (w: W, x = '') => `/api/racing/races/${w.race}${x}`;
/** each boat with one tracker, one behind the other by `late` seconds */
async function sailed(codes = ['ESP', 'FRA', 'CAN', 'LTU'], late = 5) {
  const w = await raceWorld(codes);
  for (const [i, t] of w.teams.entries()) { await w.api('PUT', R(w, `/boats/${t}`), { tracker1_id: w.tr(`T${i}`) }); w.send(`T${i}`, -30, 240, (s) => sail(i * 4)(s - i * late)); }
  w.clock(245);
  return w;
}
const order = (w: W, sec = 245) => w.snap(sec).actors.map((a) => a.committeeStatus ?? a.sail);

describe('planning', () => {
  it('a race of a group gets its boats, the next number and the course of the last one', async () => { const w = await raceWorld(); const { body } = await w.api('POST', '/api/racing/races', { fleetId: w.fleetId }); const r = (await w.api('GET', `/api/racing/races/${body.id}`)).body; expect(r).toMatchObject({ race_no: 2, title: 'Final · Race 2' }); expect(r.boats).toHaveLength(2); expect(r.course.map((c: any) => c.label)).toEqual(['Start', 'M1', 'Finish']); });
  it('two races of a group never share a number: the second would write over the results of the first', async () => {
    const w = await raceWorld(); expect((await w.api('POST', '/api/racing/races', { fleetId: w.fleetId, raceNo: 1 })).status).toBe(400);
    const two = (await w.api('POST', '/api/racing/races', { fleetId: w.fleetId })).body.id; expect((await w.api('PATCH', `/api/racing/races/${two}`, { race_no: 1 })).status).toBe(400);
    expect((await w.api('PATCH', `/api/racing/races/${two}`, { race_no: 2, name: 'same number as before' })).status).toBe(200);
  });
  it('but the race sailed again may take the number of the abandoned one', async () => { const w = await raceWorld(); await w.api('PATCH', R(w), { status: 'abandoned' }); expect((await w.api('POST', '/api/racing/races', { fleetId: w.fleetId, raceNo: 1 })).status).toBe(200); });
  it('a day at once: all or nothing', async () => {
    const w = await raceWorld(), n = () => (w.db.prepare('SELECT COUNT(*) AS n FROM trk_races').get() as any).n, at = (m: number) => new Date(T0 + m * 60_000).toISOString();
    expect((await w.api('POST', '/api/racing/plan', { races: [{ fleetId: w.fleetId, scheduledStart: at(60) }, { fleetId: 'nobody', scheduledStart: at(90) }] })).status).toBe(404); expect(n()).toBe(1);
    expect((await w.api('POST', '/api/racing/plan', { races: [60, 90, 120].map((m) => ({ fleetId: w.fleetId, scheduledStart: at(m) })) })).body.ids).toHaveLength(3);
  });
  it.each([[0], [61]])('%s races at a time are refused', async (n) => { const w = await raceWorld(); expect((await w.api('POST', '/api/racing/plan', { races: Array(n).fill({ fleetId: w.fleetId }) })).status).toBe(400); });
  it('a stage at once: a race for each group, a quarter of an hour apart', async () => {
    const w = await raceWorld(); const b = fleets.createFleet(w.db, w.setId, 'Petite'); const ids = (await w.api('POST', `/api/racing/stages/${w.setId}/races`, { firstStart: new Date(T0 + 3600_000).toISOString() })).body.ids;
    const starts = ids.map((i: number) => w.db.prepare('SELECT fleet_id, scheduled_start FROM trk_races WHERE id = ?').get(i)); expect(starts).toEqual([{ fleet_id: w.fleetId, scheduled_start: T0 + 3600_000 }, { fleet_id: b, scheduled_start: T0 + 4500_000 }]);
  });
  it('a copy of a race has its course, not its times', async () => { const w = await sailed(); const { body } = await w.api('POST', R(w, '/duplicate')); const r = (await w.api('GET', `/api/racing/races/${body.id}`)).body; expect(r).toMatchObject({ race_no: 2, scheduled_start: null, actual_start: null, status: 'scheduled' }); expect(r.course).toHaveLength(3); });
  it('a deleted race is gone everywhere, also from the 3D feed that had it open', async () => {
    const w = await sailed(); expect((await w.api('GET', R(w, '/feed/scene'))).status).toBe(200); await w.api('DELETE', R(w));
    for (const x of ['', '/live', '/tracks', '/analytics', '/feed/scene', '/feed/frames', '/results.csv', '/tracks.gpx', '/checks']) expect([x, (await w.api('GET', R(w, x))).status]).toEqual([x, 404]);
  });
  it.each([['race_no', 0], ['race_no', 1.5], ['circle_m', -5], ['circle_m', 'wide'], ['upwind_angle', 120], ['downwind_angle', 20], ['scheduled_start', 'tomorrow'], ['actual_start', {}], ['status', 'sailing']])('refuses %s = %j and changes nothing', async (k, v) => { const w = await raceWorld(), was = (await w.api('GET', R(w))).body; const r = await w.api('PATCH', R(w), { name: 'X', [k]: v }); expect(r.status).toBe(400); expect(r.body.error.length).toBeGreaterThan(5); expect((await w.api('GET', R(w))).body).toEqual(was); });
});

describe('the state of a race', () => {
  const r = (o: object) => ({ actual_start: null, scheduled_start: T0, available_from: null, ends_at: null, status: 'scheduled', ...o });
  it.each<[string, object, number, string]>([
    ['an hour before', {}, -60, 'upcoming'], ['half an hour before', {}, -30, 'live'], ['during', { status: 'started' }, 20, 'live'], ['six hours after', { status: 'started' }, 361, 'replay'], ['finished', { status: 'finished' }, 60, 'replay'],
    ['finished, the last boats sail home', { status: 'finished', ends_at: T0 + 65 * 60_000 }, 60, 'live'], ['abandoned', { status: 'abandoned' }, 10, 'cancelled'], ['postponed', { status: 'postponed' }, 10, 'upcoming'], ['recalled', { status: 'general_recall', actual_start: T0 }, 10, 'upcoming'], ['no time', { scheduled_start: null }, 0, 'upcoming'], ['shown earlier', { available_from: T0 - 7200_000 }, -90, 'live'],
  ])('%s', (_n, o, min, s) => { expect(raceState(r(o), T0 + (min as number) * 60_000)).toBe(s); });
});

describe('the race day by itself', () => {
  it('starts at the minute and finishes when all are in', async () => { const w = await sailed(); raceDayTick(w.db, w.racing.live, T0 + 1000); expect((await w.api('GET', R(w))).body).toMatchObject({ status: 'started', actual_start: T0 }); w.clock(245); raceDayTick(w.db, w.racing.live, T0 + 245_000); expect((await w.api('GET', R(w))).body.status).toBe('finished'); });
  it('does not start a postponed race, and does start it at its new time', async () => { const w = await raceWorld(); await w.api('PATCH', R(w), { status: 'postponed' }); raceDayTick(w.db, w.racing.live, T0 + 1000); expect((await w.api('GET', R(w))).body).toMatchObject({ status: 'postponed', scheduled_start: null }); await w.api('PATCH', R(w), { status: 'scheduled', scheduled_start: new Date(T0 + 600_000).toISOString() }); raceDayTick(w.db, w.racing.live, T0 + 601_000); expect((await w.api('GET', R(w))).body.status).toBe('started'); });
  it('waits for a boat still out, until it has a status', async () => {
    const w = await raceWorld(); await w.api('PUT', R(w, `/boats/${w.teams[0]}`), { tracker1_id: w.tr('A') }); w.send('A', -30, 230, sail()); w.db.prepare("UPDATE trk_races SET status = 'started', actual_start = ?").run(T0);
    w.clock(240); raceDayTick(w.db, w.racing.live, T0 + 240_000); expect((await w.api('GET', R(w))).body.status).toBe('started');
    await w.api('PUT', R(w, `/boats/${w.teams[1]}`), { committee_status: 'DNS' }); raceDayTick(w.db, w.racing.live, T0 + 241_000); expect((await w.api('GET', R(w))).body.status).toBe('finished');
  });
  it('a race nobody touched since yesterday is left alone', async () => { const w = await raceWorld(); expect(raceDayTick(w.db, w.racing.live, T0 + 26 * 3600_000)).toEqual([]); });
});

describe('decisions of the committee', () => {
  it('the order on the water', async () => { expect(order(await sailed())).toEqual(['ESP', 'FRA', 'CAN', 'LTU']); });
  it.each(['DNF', 'DNS', 'DSQ', 'RET', 'DNC'])('%s leaves the order, the others move up', async (s) => { const w = await sailed(); await w.api('PUT', R(w, `/boats/${w.teams[0]}`), { committee_status: s }); expect(order(w)).toEqual(['FRA', 'CAN', 'LTU', s]); expect(w.snap(245).actors.map((a) => a.rank)).toEqual([1, 2, 3, null]); await w.api('PUT', R(w, `/boats/${w.teams[0]}`), { committee_status: null }); expect(order(w)[0]).toBe('ESP'); });
  it.each([[3, 0], [7, 1], [12, 2], [60, 3]])('a time penalty of %s s costs %s places', async (s, places) => { const w = await sailed(); await w.api('PUT', R(w, `/boats/${w.teams[0]}`), { penalty_s: s }); expect(order(w).indexOf('ESP')).toBe(places); });
  it('refuses a status that does not exist', async () => { const w = await sailed(); expect((await w.api('PUT', R(w, `/boats/${w.teams[0]}`), { committee_status: 'LATE' })).status).toBe(400); });
  it('a finish time by hand', async () => { const w = await sailed(); await w.api('PUT', R(w, '/passings'), { teamId: w.teams[3], waypointNo: 3, at: new Date(T0 + 150_000).toISOString() }); expect(order(w)[0]).toBe('LTU'); await w.api('PUT', R(w, '/passings'), { teamId: w.teams[3], waypointNo: 3, at: null }); expect(order(w)[3]).toBe('LTU'); });
  it('OCS: over at the gun, unless the committee says it was fine', async () => {
    const w = await raceWorld(); await w.api('PUT', R(w, `/boats/${w.teams[0]}`), { tracker1_id: w.tr('A') }); w.send('A', -30, 210, (s) => sail()(s + 6));
    expect(w.of(215, 'ESP').status).toBe('ocs'); await w.api('POST', R(w, `/boats/${w.teams[0]}/started-fine`)); expect(w.of(216, 'ESP')).toMatchObject({ status: 'finished', rank: 1 });
  });
  it('a general recall throws the start away; the new gun counts', async () => {
    const w = await raceWorld(); await w.api('PUT', R(w, `/boats/${w.teams[0]}`), { tracker1_id: w.tr('A') }); w.send('A', -30, 60, sail()); await w.api('PATCH', R(w), { status: 'general_recall' });
    expect(w.of(60, 'ESP').passed).toBe(0); await w.api('PATCH', R(w), { status: 'scheduled', scheduled_start: new Date(T0 + 600_000).toISOString() }); w.send('A', 570, 810, (s) => sail()(s - 600)); expect(w.of(815, 'ESP')).toMatchObject({ status: 'finished' }); expect(w.of(815, 'ESP').elapsedS).toBeGreaterThan(200);
  });
  it('the gun a minute later than planned', async () => { const w = await sailed(); const e = w.of(245, 'ESP').elapsedS!; await w.api('PATCH', R(w), { actual_start: new Date(T0 + 2000).toISOString() }); expect(w.of(245, 'ESP').elapsedS).toBe(e - 2); });
});

describe('courses', () => {
  const gate = async (w: W) => { const id = async (name: string, x: number) => (await w.api('POST', '/api/racing/marks', { name, lat: 100 * M, lon: x * M })).body.id; return [await id('GL', -20), await id('GR', 20)]; };
  it('from a template, with elements of the event', async () => { const w = await raceWorld(), g = await gate(w); const r = await w.api('POST', R(w, '/course/template'), { template: 'windward_leeward', laps: 3, rounding: 'port', elements: { start: [w.pin, w.boat], finish: [w.pin, w.boat], m1: w.m1, gate: g } }); expect(r.body.map((p: any) => p.label)).toEqual(['Start', 'Mark 1', 'Gate', 'Mark 1 (2)', 'Gate (2)', 'Mark 1 (3)', 'Finish']); });
  it('a template without its buoys says which one is missing', async () => { const w = await raceWorld(); const r = await w.api('POST', R(w, '/course/template'), { template: 'windward_leeward', laps: 2, elements: { start: [w.pin, w.boat], finish: [w.pin, w.boat], m1: w.m1 } }); expect(r.status).toBe(400); expect(r.body.error).toContain('gate'); expect((await w.api('GET', R(w))).body.course).toHaveLength(3); });
  it.each([[[{ kind: 'mark' }]], [[{ kind: 'loop', mark_a_id: 1 }]], [[{ kind: 'gate', mark_a_id: 1 }]], [[{ kind: 'start_line', mark_a_id: 1, mark_b_id: 1 }]], [[null]], [[{ kind: 'mark', mark_a_id: 99999 }]]])('refuses %j and keeps the course', async (points) => { const w = await raceWorld(); expect((await w.api('PUT', R(w, '/course'), { points })).status).toBeGreaterThanOrEqual(400); expect((await w.api('GET', R(w))).body.course).toHaveLength(3); });
  it('a buoy taken out of the event while it is on a course', async () => { const w = await sailed(); await w.api('DELETE', `/api/racing/marks/${w.m1}`); const s = await w.api('GET', R(w, '/live')); expect(s.status).toBe(200); expect((await w.api('GET', R(w, '/feed/scene'))).status).toBe(200); expect((await w.api('GET', R(w, '/analytics'))).status).toBe(200); });
  it('shortened: finish at M1 by the committee boat; the long one comes back', async () => {
    const w = await sailed(); expect((await w.api('POST', R(w, '/shorten'), { at: 1, how: 'here' })).status).toBe(200); expect(w.snap(245).course.map((c) => c.kind)).toEqual(['start_line', 'finish_line']);
    const long = (await w.api('GET', R(w))).body.courses.find((c: any) => !c.active).id; await w.api('POST', R(w, `/courses/${long}/use`)); expect(w.snap(245).course).toHaveLength(3); expect(order(w)).toEqual(['ESP', 'FRA', 'CAN', 'LTU']);
  });
  it.each([0, 2, 9, -1, 0.5, 'x'])('cannot be shortened at %j', async (at) => { const w = await raceWorld(); expect((await w.api('POST', R(w, '/shorten'), { at })).status).toBe(400); });
});

describe('results', () => {
  const pts = (w: W) => Object.fromEntries(getResults(w.db, w.fleetId).rows.map((r) => [(w.db.prepare('SELECT code FROM teams WHERE id = ?').get(r.teamId) as any).code, r.races.slice(0, (r.races as string[]).findLastIndex((x) => x !== '') + 1)]));
  it('go into the column of the race', async () => { const w = await sailed(); await w.api('POST', R(w, '/results')); expect(pts(w)).toMatchObject({ ESP: ['4'], FRA: ['3'], CAN: ['2'], LTU: ['1'] }); });
  it('sent twice are the same', async () => { const w = await sailed(); await w.api('POST', R(w, '/results')); const a = pts(w); await w.api('POST', R(w, '/results')); expect(pts(w)).toEqual(a); });
  it('of race 2 leave race 1 alone', async () => { const w = await sailed(); await w.api('POST', R(w, '/results')); w.db.prepare('UPDATE trk_races SET race_no = 2').run(); w.clock(250); await w.api('POST', R(w, '/results')); expect(pts(w).ESP.slice(0, 2)).toEqual(['4', '4']); });
  it('a disqualified boat has none, and a race without a group no table', async () => { const w = await sailed(); await w.api('PUT', R(w, `/boats/${w.teams[0]}`), { committee_status: 'DSQ' }); await w.api('POST', R(w, '/results')); expect(pts(w)).toMatchObject({ ESP: ['0'], FRA: ['4'] }); const own = (await w.api('POST', '/api/racing/races', { name: 'Training' })).body.id; expect((await w.api('POST', `/api/racing/races/${own}/results`)).status).toBe(400); });
  it('low points: RRS gives a disqualified boat one more than the entry', async () => { const w = await sailed(); w.db.prepare("UPDATE events SET scoring = 'rrs' WHERE id = ?").run(w.eventId); await w.api('PUT', R(w, `/boats/${w.teams[0]}`), { committee_status: 'DSQ' }); await w.api('POST', R(w, '/results')); expect(pts(w)).toMatchObject({ FRA: ['1'], CAN: ['2'], LTU: ['3'], ESP: ['5'] }); });
  it('as CSV: quotes in a name survive', async () => { const w = await sailed(['ESP']); w.db.prepare("UPDATE teams SET name = 'Los \"Toros\", Spain'").run(); w.clock(250); const { body } = await w.api('GET', R(w, '/results.csv')); expect(body.split('\n')[1]).toContain('1,ESP,"Los ""Toros"", Spain",finished'); });
  it('the tracks as GPX: signs in a name do not break the file', async () => { const w = await sailed(['ESP']); w.db.prepare("UPDATE teams SET name = 'A & <B>'").run(); w.clock(262); const { body } = await w.api('GET', R(w, '/tracks.gpx')); expect(body).toContain('ESP A &amp; &lt;B&gt;'); expect(body.match(/<trkpt/g).length).toBeGreaterThan(100); });
});

describe('wind and messages', () => {
  it.each([[0, 0], [359.6, 0], [-10, 350], [725, 5]])('a direction of %s is %s', async (d, v) => { const w = await raceWorld(); await w.api('POST', R(w, '/wind'), { direction: d, speedKn: 12 }); expect(w.snap(5).wind[0].dir).toBe(v); });
  it.each([[{}], [{ direction: 'N' }], [{ direction: 10, speedKn: 500 }], [{ direction: 10, gustKn: -1 }]])('refuses %j', async (b) => { const w = await raceWorld(); expect((await w.api('POST', R(w, '/wind'), b)).status).toBe(400); });
  it('a report during the race turns the wind-relative numbers', async () => { const w = await sailed(['ESP']); await w.api('POST', R(w, '/wind'), { direction: 90, at: new Date(T0).toISOString() }); w.send('T0', 246, 247, still(0, -250)); const a = w.of(60, 'ESP'); expect(a).toBeTruthy(); expect((await w.api('GET', R(w, '/analytics'))).body.wind.reported).toBe(true); });
  it('messages: the newest first, cut to 300 signs, gone when deleted', async () => { const w = await raceWorld(); await w.api('POST', R(w, '/messages'), { body: 'one' }); w.clock(5); const { body } = await w.api('POST', R(w, '/messages'), { body: 'x'.repeat(400) }); let m = w.snap(9).messages; expect([m[0].body.length, m[1].body]).toEqual([300, 'one']); await w.api('DELETE', `/api/racing/messages/${body.id}`); m = w.snap(14).messages; expect(m).toHaveLength(1); expect((await w.api('POST', R(w, '/messages'), { body: '   ' })).status).toBe(400); });
});

describe('read like Georacing', () => {
  const gr = (w: W, q: string) => w.api('GET', `/gr/?${q}`);
  it.each(['event', 'races'])('%s', async (d) => { const w = await sailed(); const r = await w.app.inject({ url: `/gr?data=${d}` }); expect(r.statusCode).toBe(200); expect(r.headers['access-control-allow-origin']).toBe('*'); });
  it.each(['race', 'actors', 'courses', 'live', 'ranks', 'splittimes'])('%s of a race', async (d) => { const w = await sailed(); const r = await w.app.inject({ url: `/gr?race=${w.race}&data=${d}` }); expect(r.statusCode).toBe(200); expect(r.json()).toBeTruthy(); });
  it('the order, the splits and the gaps agree with the player', async () => {
    const w = await sailed(), g = async (d: string) => (await w.app.inject({ url: `/gr?race=${w.race}&data=${d}` })).json(); expect((await g('ranks')).map((x: any) => x.start_number)).toEqual(['ESP', 'FRA', 'CAN', 'LTU']);
    const s = await g('splittimes'); expect(s.map((x: any) => x.splittimes.length)).toEqual([4, 4, 4]); expect(s[2].splittimes.map((x: any) => Math.round(x.gap))).toEqual([204, 5, 10, 15]);
  });
  it.each([['race=99999&data=live', 404], ['data=live', 404], ['race=x&data=live', 400], ['race=1&data=nonsense', 404], ['event=nobody&data=races', 404]])('%s → %s', async (q, s) => { const w = await sailed(['ESP']); const r = await w.app.inject({ url: `/gr?${q}` }); expect(r.statusCode).toBe(s); });
  it('an abandoned race is not on its list', async () => { const w = await raceWorld(); await w.api('PATCH', R(w), { status: 'abandoned' }); expect((await w.app.inject({ url: '/gr?data=races' })).json()).toEqual([]); expect((await gr(w, 'data=races')).status).toBe(302); });
});
void vi;
