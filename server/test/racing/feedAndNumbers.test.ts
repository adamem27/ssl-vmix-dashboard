// The live feed the 3D reads (HTTP and WebSocket) and the numbers under the analysis: speed, course, tacks, wind.
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeWorlds, raceWorld, sail, still, T0 } from './raceWorld.js';
import { angDiff, angSigned, bearingXY, circMean, indexAt, kinematics, norm360, stateAt } from '../../src/services/racing/analytics/kinematics.js';
import { detectManeuvers } from '../../src/services/racing/analytics/maneuvers.js';
import { crossing, dist, project, segPointDist, side } from '../../src/services/racing/geo.js';
import { SpikeFilter } from '../../src/services/racing/filter.js';
import { legType } from '../../src/services/racing/analytics/race.js';
import { hiddenLayers, LAYERS, packLayers } from '../../src/services/racing/layers.js';
import { networkView } from '../../src/services/racing/network.js';
import { leaveStation, reportStation, stations } from '../../src/services/racing/stations.js';
import { placer } from './sailing.js';

const cleanup: (() => void)[] = [];
afterEach(async () => { cleanup.splice(0).forEach((f) => f()); await closeWorlds(); });
async function sailed(over = 240) {
  const w = await raceWorld(['ESP', 'FRA']);
  for (const [i, t] of w.teams.entries()) { await w.api('PUT', `/api/racing/races/${w.race}/boats/${t}`, { tracker1_id: w.tr(`T${i}`) }); w.send(`T${i}`, -120, over, (s) => (s < -20 ? [i * 4, -120] : sail(i * 4)(s - i * 5))); }
  w.clock(over + 5); return w;
}
const F = (w: Awaited<ReturnType<typeof sailed>>, q = '') => w.api('GET', `/api/racing/races/${w.race}/feed/frames${q}`);

describe('frames over HTTP', () => {
  it('metres, metres per second and degrees agree with each other', async () => {
    const w = await sailed(), { body } = await F(w, '?hz=1'), f = body.frames.find((x: any) => x.t === T0 + 50_000).boats.find((b: any) => b.id === 'bESP');
    expect(f).toMatchObject({ visible: true, leg: 1, rank: 1 }); expect(f.sog).toBeCloseTo(5, 1); expect(f.sogKn).toBeCloseTo(9.7, 1); expect(Math.min(f.cog, 360 - f.cog)).toBeLessThan(1);
    const n = body.frames.find((x: any) => x.t === T0 + 60_000).boats.find((b: any) => b.id === 'bESP'); expect(n.y - f.y).toBeCloseTo(50, 0);
  });
  it('start, rounding and finish of each boat come once, in order', async () => { const w = await sailed(), ev = (await F(w)).body.events.filter((e: any) => ['start', 'rounding', 'finish'].includes(e.kind)); for (const b of ['bESP', 'bFRA']) expect(ev.filter((e: any) => e.boat === b).map((e: any) => e.kind)).toEqual(['start', 'rounding', 'finish']); expect(ev.map((e: any) => e.t)).toEqual([...ev.map((e: any) => e.t)].sort((a: number, b: number) => a - b)); });
  it.each([['?hz=10&from=0&to=9999999999999', 36_002], ['?hz=0.1', 60], ['?hz=-5', 300], ['?hz=x&from=soon', 300], [`?from=${T0 + 900_000_000}`, 0]])('%s: never more than %s frames', async (q, n) => { const w = await sailed(), r = await F(w, q as string); expect(r.status).toBe(200); expect(r.body.frames.length).toBeLessThanOrEqual(n as number); });
  it('a time as ms or as a date is the same', async () => { const w = await sailed(), a = await F(w, `?from=${T0}&to=${T0 + 5000}`), b = await F(w, `?from=${new Date(T0).toISOString()}&to=${new Date(T0 + 5000).toISOString()}`); expect(a.body).toEqual(b.body); expect(a.body.frames).toHaveLength(6); });
  it('a race without positions: a scene from its buoys, no crash', async () => { const w = await raceWorld(); expect((await w.api('GET', `/api/racing/races/${w.race}/feed/scene`)).status).toBe(200); expect([200, 404]).toContain((await F(w)).status); });
  it('a boat out of reach for a while is not drawn moving by itself', async () => { const w = await raceWorld(['ESP']); await w.api('PUT', `/api/racing/races/${w.race}/boats/${w.teams[0]}`, { tracker1_id: w.tr('A') }); w.send('A', -20, 30, sail()); w.send('A', 80, 90, sail()); w.clock(95); const fr = (await F(w, `?from=${T0}`)).body.frames; expect(fr.find((x: any) => x.t === T0 + 60_000).boats[0].visible).toBe(false); expect(fr.find((x: any) => x.t === T0 + 85_000).boats[0].visible).toBe(true); });
});

describe('over a WebSocket', () => {
  async function socket(w: Awaited<ReturnType<typeof sailed>>, q: string) {
    if (!w.app.server.listening) await w.app.listen({ port: 0, host: '127.0.0.1' });
    const s = new WebSocket(`ws://127.0.0.1:${(w.app.server.address() as AddressInfo).port}/feed/v1${q}`), got: any[] = []; s.on('message', (d) => got.push(JSON.parse(String(d)))); s.on('error', () => {}); cleanup.push(() => s.terminate());
    const until = async (f: () => boolean) => { for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); expect(f()).toBe(true); };
    return { s, got, until, frames: () => got.filter((m) => m.type === 'frame') };
  }
  it('the scene first, then frames in order', async () => { const w = await sailed(), x = await socket(w, `?race=${w.race}&mode=replay&hz=30`); await x.until(() => x.frames().length > 3); expect(x.got[0]).toMatchObject({ type: 'scene', mode: 'replay', hz: 30 }); expect(x.frames().map((f) => f.seq)).toEqual(x.frames().map((_, i) => i)); });
  it('jumps, waits and plays on', async () => {
    const w = await sailed(), x = await socket(w, `?race=${w.race}&mode=replay&hz=30`); await x.until(() => x.got.length > 0);
    x.s.send(JSON.stringify({ type: 'pause' })); x.s.send(JSON.stringify({ type: 'seek', t: T0 + 100_000 })); await x.until(() => x.frames().at(-1)?.t === T0 + 100_000); const n = x.got.length; await x.until(() => x.got.length > n + 4); expect(x.frames().at(-1).t).toBe(T0 + 100_000);
  });
  it('nonsense from the other side does not stop it', async () => { const w = await sailed(), x = await socket(w, `?race=${w.race}&mode=replay&hz=30`); await x.until(() => x.got.length > 0); for (const m of ['', '{', 'null', '[]', '{"type":"seek","t":"now"}', '{"type":"speed","value":-3}', '{"type":"shown"}']) x.s.send(m); const n = x.frames().length; await x.until(() => x.frames().length > n + 4); expect(x.s.readyState).toBe(1); });
  it.each(['?race=999', '', '?race=x'])('no such race (%s): says so and closes', async (q) => { const w = await sailed(), x = await socket(w, q); await x.until(() => x.s.readyState === 3); expect(x.got).toEqual([{ type: 'error', message: 'race not found or no data' }]); });
  it('a live race: a few seconds behind, and a new start time goes out at once', async () => { const w = await sailed(60); const x = await socket(w, `?race=${w.race}&hz=20`); await x.until(() => x.frames().length > 1); expect(x.got[0].mode).toBe('live'); expect(x.frames()[0].t).toBeLessThan(Date.now() - 1500); expect(x.frames()[0]).toHaveProperty('late'); });
});

describe('the stations that show it', () => {
  it('are known while they report, and forgotten when they leave or go quiet', () => { const a = {}, b = {}, s = { from: '10.0.0.5', raceId: 1, behindMs: 3000, replay: false, needMs: 3000 }; reportStation(a, s, 1000); reportStation(b, s, 5000); expect(stations(5500)).toHaveLength(2); expect(stations(6500)).toHaveLength(1); leaveStation(b); expect(stations(6500)).toHaveLength(0); leaveStation(a); });
});

describe('angles', () => {
  it.each([[0, 0, 0], [350, 10, 20], [10, 350, -20], [0, 180, -180], [90, 271, -179], [720, 5, 5]])('from %s to %s: %s', (a, b, v) => { expect(angSigned(a, b)).toBe(v); });
  it.each([[-10, 350], [360, 0], [725, 5], [0, 0]])('%s is %s', (a, b) => { expect(norm360(a)).toBe(b); });
  it('the mean goes round north', () => { expect(Math.min(circMean([350, 10])!, 360 - circMean([350, 10])!)).toBeLessThan(1e-9); expect(circMean([0, 180])).toBeNull(); expect(circMean([])).toBeNull(); expect(circMean([0, 90], [0, 1])).toBeCloseTo(90); });
  it.each([[0, 1, 0], [1, 0, 90], [0, -1, 180], [-1, 0, 270]])('bearing of (%s, %s) is %s', (x, y, v) => { expect(bearingXY(x, y)).toBeCloseTo(v); expect(angDiff(v, 0)).toBeLessThanOrEqual(180); });
  it.each([[0, 0, 'upwind'], [180, 0, 'downwind'], [90, 0, 'reach'], [350, 20, 'upwind'], [null, 0, null], [10, null, null]])('a leg to %s with wind from %s is %s', (b, w, v) => { expect(legType(b, w)).toBe(v); });
});

describe('places on the water', () => {
  const o = { lat: 46, lon: 6 };
  it('a degree north is 111 km, a degree east less', () => { expect(project({ lat: 47, lon: 6 }, o).y).toBeCloseTo(111_195, 0); expect(project({ lat: 46, lon: 7 }, o).x).toBeCloseTo(111_195 * Math.cos((46 * Math.PI) / 180), 0); });
  it('across the date line it is a step, not a trip round the world', () => { expect(project({ lat: 0, lon: -179.999 }, { lat: 0, lon: 179.999 }).x).toBeCloseTo(222.4, 0); expect(project({ lat: 0, lon: 179.999 }, { lat: 0, lon: -179.999 }).x).toBeCloseTo(-222.4, 0); });
  it('lines: crossed, touched, missed, along', () => { const a = { x: 0, y: 0 }, b = { x: 10, y: 0 }; expect(crossing({ x: 5, y: -1 }, { x: 5, y: 1 }, a, b)).toBe(0.5); expect(crossing({ x: 10, y: -1 }, { x: 10, y: 1 }, a, b)).toBe(0.5); expect(crossing({ x: 11, y: -1 }, { x: 11, y: 1 }, a, b)).toBeNull(); expect(crossing({ x: 0, y: 1 }, { x: 9, y: 1 }, a, b)).toBeNull(); expect(side(a, b, { x: 5, y: 1 })).toBeGreaterThan(0); });
  it('the distance to a way sailed', () => { expect(segPointDist({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 3 })).toBe(3); expect(segPointDist({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 13, y: 4 })).toBe(5); expect(segPointDist({ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 4, y: 5 })).toBe(dist({ x: 1, y: 1 }, { x: 4, y: 5 })); });
});

describe('speed and course', () => {
  const at = placer({ lat: 46, lon: 6 }), go = (n: number, f: (i: number) => [number, number], every = 1) => Array.from({ length: n }, (_, i) => ({ t: i * every * 1000, ...at(f(i * every)) }));
  it.each([1, 3, 5, 10])('the same for a position every %s s', (every) => { const k = kinematics(go(30, (s) => [s * 5, 0], every), { lat: 46, lon: 6 }); expect(k[10].sog).toBeCloseTo(5 * 1.943844, 1); expect(k[10].cog).toBeCloseTo(90, 0); });
  it('one position, none, all at one moment: nothing', () => { expect(kinematics([], { lat: 0, lon: 0 })).toEqual([]); expect(kinematics(go(1, () => [0, 0]), { lat: 46, lon: 6 })).toEqual([]); expect(kinematics([{ t: 5, lat: 1, lon: 1 }, { t: 5, lat: 2, lon: 1 }], { lat: 1, lon: 1 })).toEqual([]); });
  it('a hole is a hole', () => { const p = go(100, (s) => [s * 5, 0]).filter((x) => x.t < 20_000 || x.t > 60_000), k = kinematics(p, { lat: 46, lon: 6 }); expect(k.some((x) => x.t > 21_000 && x.t < 60_000)).toBe(false); expect(k.every((x) => x.sog < 11)).toBe(true); expect(stateAt(k, 50_000)).toBeNull(); expect(stateAt(k, 25_000)).toBeTruthy(); });
  it('between two moments, before the first and long after the last', () => { const k = kinematics(go(20, (s) => [s * 5, 0]), { lat: 46, lon: 6 }); expect(stateAt(k, 5500)!.x).toBeCloseTo(27.5, 0); expect(stateAt(k, -1)).toBeNull(); expect(stateAt(k, 60_000)).toBeNull(); expect(indexAt(k, -5)).toBe(-1); expect(indexAt([], 5)).toBe(-1); });
  it('course turning through north goes the short way', () => { const k = [{ t: 0, cog: 350 }, { t: 1000, cog: 10 }].map((p) => ({ ...p, lat: 0, lon: 0, x: 0, y: 0, sog: 5 })); expect(stateAt(k, 500)!.cog).toBeCloseTo(0, 5); });
  it('tacks and gybes are told apart', () => {
    const zig = (deg: number) => { const a = (deg * Math.PI) / 180; return go(120, (s) => { const u = Math.min(s, 60), v = Math.max(0, s - 60); return [5 * Math.sin(a) * (u - v), 5 * Math.cos(a) * s]; }); };
    expect(detectManeuvers(kinematics(zig(42), { lat: 46, lon: 6 }), () => 0).map((m) => m.kind)).toEqual(['tack']); expect(detectManeuvers(kinematics(zig(145), { lat: 46, lon: 6 }), () => 0).map((m) => m.kind)).toEqual(['gybe']);
  });
  it('sailing straight on is no manoeuvre, nor is lying still in the waves', () => { expect(detectManeuvers(kinematics(go(120, (s) => [s * 3, s * 4]), { lat: 46, lon: 6 }), () => 0)).toEqual([]); expect(detectManeuvers(kinematics(go(120, (s) => [Math.sin(s), Math.cos(s * 1.3)]), { lat: 46, lon: 6 }), () => 0).filter((m) => m.kind === 'tack')).toEqual([]); });
});

describe('impossible positions', () => {
  it.each([[NaN, 1, false], [91, 1, false], [1, 181, false], [0, 0, false], [0, 0.001, true], [-90, -180, true]])('%s, %s: %s', (lat, lon, ok) => { expect(SpikeFilter.valid({ t: 0, lat, lon })).toBe(ok); });
  it.each([[-1, false], [0, true], [120, true], [121, false]])('a speed of %s kn: %s', (speedKn, ok) => { expect(SpikeFilter.valid({ t: 0, lat: 1, lon: 1, speedKn })).toBe(ok); });
  it('a wrong first position is given up after three good ones', () => { const f = new SpikeFilter(); f.accept({ t: 0, lat: 10, lon: 10 }); expect([1, 2, 3, 4].map((i) => f.accept({ t: i * 1000, lat: 46, lon: 6 }))).toEqual([false, false, true, true]); });
  it('spikes that jump about are never believed', () => { const f = new SpikeFilter(); f.accept({ t: 0, lat: 46, lon: 6 }); expect([47, 48, 49, 50].map((lat, i) => f.accept({ t: (i + 1) * 1000, lat, lon: 6 }))).toEqual([false, false, false, false]); expect(f.accept({ t: 6000, lat: 46.0001, lon: 6 })).toBe(true); });
});

describe('small things', () => {
  it('layers: only those that exist, in their order', () => { expect(hiddenLayers('wind,ranking,nonsense')).toEqual(['ranking', 'wind']); expect(hiddenLayers(null)).toEqual([]); expect(packLayers([])).toBe(''); expect(hiddenLayers(packLayers([...LAYERS]))).toEqual([...LAYERS]); expect(() => packLayers(['nonsense'])).toThrow(); });
  it('the addresses for the other computers: none while only this one can open it', () => { expect(networkView(null).addresses ?? []).toEqual([]); expect(networkView({ address: '127.0.0.1', family: 'IPv4', port: 4310 }, {}).addresses ?? []).toEqual([]); });
});
void vi; void still;
