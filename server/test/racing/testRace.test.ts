import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeWorlds, raceWorld } from './raceWorld.js';
import { findPlace } from '../../src/services/racing/findPlace.js';
import { cleanTestCourse, legsOf } from '../../src/services/racing/testRace.js';

afterEach(closeWorlds);
const at = (x: number, y: number) => ({ lat: 54.52 + y / 111_195, lon: 18.6 + x / (111_195 * Math.cos((54.52 * Math.PI) / 180)) });
const course = (o: object = {}) => ({ start: [at(-80, 0), at(80, 0)], points: [{ kind: 'mark', name: 'Mark 1', a: at(0, 700), side: 'port' }, { kind: 'gate', name: 'Gate', a: at(-35, 110), b: at(35, 110) }], finish: null, laps: 2, windFrom: 0, windKn: 14, ...o });
const AREA = { w: 18.54, s: 54.49, e: 18.66, n: 54.55 };

describe('race area of an event', () => {
  it('is stored with the event, reaches the lists and the 3D feed, and can be taken away', async () => {
    const w = await raceWorld(), save = (area: unknown) => w.api('PATCH', `/api/racing/events/${w.eventId}`, { area });
    expect((await save({ w: 18.66, s: 54.55, e: 18.54, n: 54.49 })).status).toBe(200);
    expect((await w.api('GET', '/api/racing/events')).body[0].area).toEqual(AREA); expect((await w.api('GET', '/api/racing/overview')).body.event.area).toEqual(AREA);
    w.send('a', -5, 5, () => [0, 0]); w.racing.live.invalidate();
    expect((await w.api('GET', `/api/racing/races/${w.race}/feed/scene`)).body).toMatchObject({ area: AREA, race: { test: false } });
    for (const bad of [{ w: 1 }, 'x', { w: 10, s: 50, e: 12, n: 51 }, { w: 10, s: 50, e: 10.0001, n: 50.0001 }, { w: 10, s: 85, e: 10.1, n: 85.1 }]) expect((await save(bad)).status).toBe(400);
    await w.api('PATCH', `/api/racing/events/${w.eventId}`, { days: 3 }); expect((await w.api('GET', '/api/racing/events')).body[0].area).toEqual(AREA);
    await save(null); expect((await w.api('GET', '/api/racing/events')).body[0].area).toBeNull();
    const n = await w.api('POST', '/api/racing/events', { name: 'New', startsOn: '2027-05-01', area: AREA }); expect((await w.api('GET', '/api/racing/events')).body.find((e: any) => e.id === n.body.id).area).toEqual(AREA);
  });
});

describe('a test race from marks put on the map', () => {
  it('is checked before it starts', () => {
    expect(cleanTestCourse(course()).points[1]).toMatchObject({ kind: 'gate', side: null });
    for (const [o, say] of [[{ points: [] }, /buoy/], [{ start: [at(0, 0), at(3, 0)] }, /Start line/], [{ windKn: 1 }, /Wind/], [{ laps: 9 }, /Laps/], [{ points: [{ kind: 'mark', a: at(0, 700) }, { kind: 'mark', a: at(5, 700) }] }, /too close/], [{ points: [{ kind: 'mark', a: { lat: 'x' } }] }, /latitude/], [{ points: [{ kind: 'mark', a: at(0, 30_000) }] }, /20 km/], [{ finish: [at(0, 0)] }, /Finish/]] as const) expect(() => cleanTestCourse(course(o))).toThrow(say);
  });
  it('sails the laps one after the other; the last gate only when the finish is not behind it', () => {
    const names = (o?: object) => legsOf(cleanTestCourse(course(o))).map((p) => p.name); expect(names()).toEqual(['Mark 1', 'Gate', 'Mark 1']); expect(names({ laps: 1 })).toEqual(['Mark 1']);
    expect(names({ finish: [at(-60, 500), at(60, 500)] })).toEqual(['Mark 1', 'Gate', 'Mark 1', 'Gate']);
  });
  it('sailed already: everybody is home, it plays as a replay with its course, wind and area', async () => {
    const w = await raceWorld(['ESP', 'FRA', 'CAN']); await w.api('PATCH', `/api/racing/events/${w.eventId}`, { area: AREA });
    const r = await w.api('POST', `/api/racing/events/${w.eventId}/test-race`, { course: course(), boats: 3, how: 'ready' }); expect(r.status).toBe(200); expect(r.body.minutes).toBeGreaterThan(4);
    const s = await w.api('GET', '/api/racing/schedule'), row = s.body.races.find((x: any) => x.id === r.body.id); expect(row).toMatchObject({ state: 'replay', hasData: true, rehearsal: true, group: null }); expect(row.boats).toHaveLength(3);
    const live = (await w.api('GET', `/api/racing/races/${r.body.id}/live`)).body; expect(live.ranking?.every((x: any) => x.status === 'finished') ?? live.actors.every((a: any) => a.status === 'finished')).toBe(true);
    const scene = (await w.api('GET', `/api/racing/races/${r.body.id}/feed/scene`)).body; expect(scene.race).toMatchObject({ test: true, name: 'Test race' }); expect(scene.area).toEqual(AREA); expect(scene.course.map((c: any) => c.label)).toEqual(['Start', 'Mark 1 (1)', 'Gate (1)', 'Mark 1 (2)', 'Finish']);
    // kept for the next time, and another one with the buoys elsewhere leaves this one as it was sailed
    expect((await w.api('GET', '/api/racing/overview')).body.event.testCourse).toMatchObject({ laps: 2, windKn: 14 });
    const f = async () => { const t = Date.parse(scene.race.startAt) + 60_000; return (await w.api('GET', `/api/racing/races/${r.body.id}/feed/frames?hz=1&from=${t}&to=${t + 1000}`)).body.frames[0].elements; }, was = await f();
    expect((await w.api('POST', `/api/racing/events/${w.eventId}/test-race`, { course: course({ points: [{ kind: 'mark', name: 'Far', a: at(300, 900) }] }), boats: 2, how: 'ready' })).status).toBe(200); w.racing.live.invalidate(); expect(await f()).toEqual(was);
    // the trackers and their positions go with the race
    const n = () => (w.db.prepare("SELECT COUNT(*) AS n FROM trk_trackers WHERE key LIKE ?").get(`test:${r.body.id}:%`) as any).n; expect(n()).toBe(3); await w.api('DELETE', `/api/racing/races/${r.body.id}`); expect(n()).toBe(0);
  });
  it('live: starts by itself, two at a time, each with its own buoys', async () => {
    const w = await raceWorld(), go = (o = {}) => w.api('POST', `/api/racing/events/${w.eventId}/test-race`, { course: course(), fleetId: w.fleetId, startInS: 30, ...o }), a = await go(), b = await go(); expect([a.status, b.status, (await go()).status]).toEqual([200, 200, 400]);
    expect((await go({ how: 'ready' })).status).toBe(200); const marks = (await w.api('GET', '/api/racing/marks')).body.map((m: any) => m.name); for (const x of ['SIM Pin', 'SIM 2 Pin', 'SIM 3 Pin']) expect(marks).toContain(x);
    expect((await w.api('GET', '/api/racing/overview')).body.simulating).toEqual([a.body.id, b.body.id]); expect((await go({ course: course({ windKn: 99 }) })).status).toBe(400);
  });
  it('without teams it says so; the course can be kept without sailing it', async () => {
    const w = await raceWorld([]); w.db.prepare('DELETE FROM teams').run(); expect((await w.api('POST', `/api/racing/events/${w.eventId}/test-race`, { course: course(), how: 'ready' })).body.error ?? '').toMatch(/two teams/);
    expect((await w.api('PUT', `/api/racing/events/${w.eventId}/test-course`, course({ laps: 3 }))).status).toBe(200); expect((await w.api('GET', '/api/racing/overview')).body.event.testCourse.laps).toBe(3);
  });
});

describe('finding a place by its name', () => {
  it('asks once, one question at a time, and says when there is no answer', async () => {
    const get = vi.fn(async () => new Response(JSON.stringify([{ display_name: 'Gdynia, Poland', lat: '54.5', lon: '18.53', boundingbox: ['54.4', '54.6', '18.4', '18.6'] }, { display_name: 'no place' }])));
    const r = await findPlace(' Gdynia ', get as never, 0); expect(r).toEqual([{ name: 'Gdynia, Poland', lat: 54.5, lon: 18.53, box: [18.4, 54.4, 18.6, 54.6] }]); await findPlace('gdynia', get as never, 0); expect(get).toHaveBeenCalledTimes(1);
    await expect(findPlace('x', get as never, 0)).rejects.toThrow(/name/); await expect(findPlace('Nowhere', (async () => new Response('', { status: 503 })) as never, 0)).rejects.toThrow(/does not answer/);
  });
});
