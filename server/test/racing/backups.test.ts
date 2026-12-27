// Backup trackers on boats and buoys: when they take over, what the map and the panel say, and the time set for it.
import { afterEach, describe, expect, it } from 'vitest';
import { closeWorlds, M, raceWorld, sail, still, T0 } from './raceWorld.js';
import { Failover, failoverS, setFailoverS } from '../../src/services/racing/failover.js';
import { PositionHistory } from '../../src/services/racing/history.js';

afterEach(closeWorlds);
type W = Awaited<ReturnType<typeof raceWorld>>;
const buoy = (w: W, a: string, b?: string) => w.api('PATCH', `/api/racing/marks/${w.m1}`, { tracker1_id: w.tr(a), tracker2_id: b ? w.tr(b) : null, from: 'start' });
const boat = (w: W, i: number, ...keys: string[]) => w.api('PUT', `/api/racing/races/${w.race}/boats/${w.teams[i]}`, { tracker1_id: keys[0] ? w.tr(keys[0]) : null, tracker2_id: keys[1] ? w.tr(keys[1]) : null, tracker3_id: keys[2] ? w.tr(keys[2]) : null });
const m1At = (w: W, sec: number) => { const s = w.snap(sec), p = s.course[1].a!, sig = s.markSignals.find((x) => x.id === w.m1)!; return { y: Math.round(p.lat / M), sig }; };

describe('a buoy with two trackers', () => {
  it('stays on its first one while both are heard', async () => { const w = await raceWorld(); await buoy(w, 'A', 'B'); w.send('A', 0, 60, still(0, 500)); w.send('B', 0, 60, still(0, 510)); expect(m1At(w, 60)).toMatchObject({ y: 500, sig: { tracker: 1, onBackup: false } }); });
  it('goes over to the backup after 20 s without the first, on the map and in the signals', async () => {
    const w = await raceWorld(); await buoy(w, 'A', 'B'); w.send('A', 0, 60, still(0, 500)); w.send('B', 0, 75, still(0, 510));
    expect(m1At(w, 75)).toMatchObject({ y: 500, sig: { tracker: 1 } }); w.send('B', 76, 85, still(0, 510)); expect(m1At(w, 85)).toMatchObject({ y: 510, sig: { tracker: 2, onBackup: true } });
  });
  it('comes back to the first as soon as it is heard again', async () => {
    const w = await raceWorld(); await buoy(w, 'A', 'B'); w.send('A', 0, 10, still(0, 500)); w.send('B', 0, 60, still(0, 510)); expect(m1At(w, 60).y).toBe(510);
    w.send('A', 61, 62, still(0, 505)); expect(m1At(w, 62)).toMatchObject({ y: 505, sig: { onBackup: false } });
  });
  it('uses the backup when the first was never switched on', async () => { const w = await raceWorld(); await buoy(w, 'A', 'B'); w.send('B', 0, 10, still(0, 510)); expect(m1At(w, 10)).toMatchObject({ y: 510, sig: { tracker: 2, onBackup: true } }); });
  it('both silent: the place it was last heard at, by whichever was heard last', async () => { const w = await raceWorld(); await buoy(w, 'A', 'B'); w.send('A', 0, 10, still(0, 500)); w.send('B', 0, 90, still(0, 510)); expect(m1At(w, 900)).toMatchObject({ y: 510, sig: { tracker: 2, ageS: 810 } }); });
  it('nothing heard at all: the place typed in', async () => { const w = await raceWorld(); await buoy(w, 'A', 'B'); expect(m1At(w, 10)).toMatchObject({ y: 500, sig: { tracker: null, onBackup: false, ageS: null } }); });
  it('boats round it where the backup says it is', async () => {
    const w = await raceWorld(); await buoy(w, 'A', 'B'); await boat(w, 0, 'E');
    w.send('A', -30, 10, still(0, 900)); w.send('B', -30, 204, still(0, 500)); w.send('E', -30, 210, sail()); // the first one said 900 m and died: nobody goes there
    expect(w.of(212, 'ESP')).toMatchObject({ passed: 3, status: 'finished' });
  });
  it('the replay draws its way without jumping between the two', async () => {
    const w = await raceWorld(); await buoy(w, 'A', 'B'); await boat(w, 0, 'E'); w.send('E', -30, 210, sail()); w.send('A', 0, 60, still(0, 500)); w.send('B', 0, 200, still(0, 510)); w.send('A', 150, 200, still(0, 500));
    w.clock(205); const tr = (await w.api('GET', `/api/racing/races/${w.race}/tracks`)).body.marks[w.m1] as number[][];
    const ys = tr.map((p) => Math.round(p[1] / M)), turns = ys.slice(1).filter((y, i) => y !== ys[i]).length;
    expect(turns).toBe(2); // to the backup and back
  });
  it('a pin end with a backup moves the line for the starters too', async () => {
    const w = await raceWorld(); await w.api('PATCH', `/api/racing/marks/${w.pin}`, { tracker1_id: w.tr('A'), tracker2_id: w.tr('B'), from: 'start' });
    w.send('A', -100, -60, still(-100, 0)); w.send('B', -100, 30, still(-100, 40)); expect(Math.round(w.snap(30).course[0].a!.lat / M)).toBe(40);
  });
});

describe('a boat with three trackers', () => {
  it('1 → 2 → 3 as they fall silent, and back to 1', async () => {
    const w = await raceWorld(); await boat(w, 0, 'E1', 'E2', 'E3');
    w.send('E1', -30, 10, sail(0)); w.send('E2', -30, 40, sail(2)); w.send('E3', -30, 80, sail(4));
    expect(w.of(10, 'ESP').trackerInfo.find((x) => x.active)!.n).toBe(1);
    expect(w.of(39, 'ESP')).toMatchObject({ onBackup: true }); expect(w.of(80, 'ESP').trackerInfo.find((x) => x.active)!.n).toBe(3);
    w.send('E1', 78, 82, sail(0)); expect(w.of(82, 'ESP')).toMatchObject({ onBackup: false });
  });
  it('the race goes on without a hole: the same start and marks as with one good tracker', async () => {
    const w = await raceWorld(); await boat(w, 0, 'E1', 'E2'); await boat(w, 1, 'F1');
    w.send('E1', -30, 60, sail(0)); w.send('E2', -30, 210, sail(1)); w.send('F1', -30, 210, sail(1));
    const s = w.snap(215), [e, f] = ['ESP', 'FRA'].map((c) => s.actors.find((a) => a.sail === c)!);
    expect(e.passed).toBe(3); e.passings.forEach((p, i) => expect(Math.abs(Date.parse(p.at) - Date.parse(f.passings[i].at))).toBeLessThan(1500));
  });
  it('a backup left ashore by mistake does not pull the boat home', async () => { const w = await raceWorld(); await boat(w, 0, 'E1', 'E2'); w.send('E1', -30, 100, sail(0)); w.send('E2', -30, 100, still(5000, -3000)); expect(w.of(100, 'ESP')).toMatchObject({ passed: 2, onBackup: false }); });
  it('the panel may swap the main tracker with a backup', async () => {
    const w = await raceWorld(); await w.api('PUT', `/api/racing/teams/${w.teams[0]}/trackers/1`, { trackerId: w.tr('A') }); await w.api('PUT', `/api/racing/teams/${w.teams[0]}/trackers/3`, { trackerId: w.tr('C') });
    expect((await w.api('POST', `/api/racing/teams/${w.teams[0]}/main-tracker`, { slot: 3 })).status).toBe(200);
    expect((await w.api('GET', '/api/racing/overview')).body.teams.find((t: any) => t.id === w.teams[0]).trackers).toEqual([w.tr('C'), null, w.tr('A')]);
    expect((await w.api('POST', `/api/racing/teams/${w.teams[0]}/main-tracker`, { slot: 2 })).status).toBe(400);
  });
  it('a tracker given to another team leaves the first one', async () => {
    const w = await raceWorld(); await w.api('PUT', `/api/racing/teams/${w.teams[0]}/trackers/1`, { trackerId: w.tr('A') }); await w.api('PUT', `/api/racing/teams/${w.teams[1]}/trackers/2`, { trackerId: w.tr('A') });
    const t = (await w.api('GET', '/api/racing/overview')).body.teams; expect(t.map((x: any) => x.trackers)).toEqual([[null, null, null], [null, w.tr('A'), null]]);
  });
});

describe('the time set by the race office', () => {
  it.each([[5, 6], [40, 41], [120, 121], [300, 301]])('%s s: not before, but after', async (s, after) => {
    const w = await raceWorld(); expect((await w.api('PUT', '/api/racing/failover', { seconds: s })).body).toEqual({ seconds: s });
    await buoy(w, 'A', 'B'); await boat(w, 0, 'E1', 'E2');
    w.send('A', -30, 0, still(0, 500)); w.send('E1', -30, 0, still(0, -20)); w.send('B', -30, s - 1, still(0, 510)); w.send('E2', -30, s - 1, still(3, -20));
    expect(m1At(w, s - 1).y).toBe(500); expect(w.of(s - 1, 'ESP').onBackup).toBe(false);
    w.send('B', s, after, still(0, 510)); w.send('E2', s, after, still(3, -20)); expect(m1At(w, after).y).toBe(510); expect(w.of(after, 'ESP').onBackup).toBe(true);
  });
  it('a change works at once, in a race under way', async () => {
    const w = await raceWorld(); await buoy(w, 'A', 'B'); w.send('A', 0, 30, still(0, 500)); w.send('B', 0, 42, still(0, 510)); expect(m1At(w, 42).y).toBe(500);
    await w.api('PUT', '/api/racing/failover', { seconds: 10 }); expect(m1At(w, 42).y).toBe(510);
    await w.api('PUT', '/api/racing/failover', { seconds: 'auto' }); expect(m1At(w, 42).y).toBe(500);
  });
  it.each([4, 301, 0, -5, 7.5, 'soon', true, {}, []])('refuses %j and keeps what was set', async (v) => {
    const w = await raceWorld(); await w.api('PUT', '/api/racing/failover', { seconds: 60 }); expect((await w.api('PUT', '/api/racing/failover', { seconds: v })).status).toBe(400); expect((await w.api('GET', '/api/racing/overview')).body.failoverS).toBe(60);
  });
  it.each([null, '', 'auto'])('%j goes back to by itself', async (v) => { const w = await raceWorld(); setFailoverS(w.db, 30); setFailoverS(w.db, v); expect(failoverS(w.db)).toBeNull(); });
  it('a spoilt setting counts as by itself', async () => { const w = await raceWorld(); w.db.prepare("INSERT INTO settings (key, value) VALUES ('racing.failoverS', 'xx')").run(); expect(failoverS(w.db)).toBeNull(); });
});

describe('by itself: as fast as the trackers send', () => {
  it.each([[1, 10], [5, 14]])('a position every %s s, sent at once: over within %s s', async (every, limit) => {
    const w = await raceWorld(); await boat(w, 0, 'E1', 'E2'); await boat(w, 1, 'F1');
    for (let t = -30; t <= 40; t += every) { w.clock(t); if (t <= 20) w.send('E1', t, t, sail(0)); w.send('E2', t, t, sail(2)); w.send('F1', t, t, sail(9)); w.racing.live.snapshot(w.race); }
    const over = [...Array(20)].map((_, i) => 20 + i).find((t) => { w.clock(t); return new Failover(['a', 'b'], 0) && w.racing.live.get(w.race)!.failover.get(w.teams[0])!.active(T0 + t * 1000) === 1; });
    expect(over! - 20).toBeLessThanOrEqual(limit);
  });
});

describe('positions of an element over time', () => {
  const h = () => { const x = new PositionHistory(); for (let t = 0; t <= 100; t += 10) x.add('a', { t: t * 1000, lat: 1 + t / 1000, lon: 0 }); for (let t = 0; t <= 300; t += 10) x.add('b', { t: t * 1000, lat: 2, lon: 0 }); return x; };
  it('between two positions', () => { expect(h().at('a', 15_000)!.lat).toBeCloseTo(1.015, 9); });
  it('out of order and twice', () => { const x = new PositionHistory(); for (const t of [5, 1, 3, 3, 9, 1]) x.add('a', { t, lat: t, lon: 0 }); expect(x.range('a', 0, 10).map((p) => p.t)).toEqual([1, 3, 5, 9]); });
  it('a hole of half a minute or more is not bridged by a straight line', () => { const x = new PositionHistory(); x.add('a', { t: 0, lat: 0, lon: 0 }); x.add('a', { t: 60_000, lat: 6, lon: 0 }); expect(x.at('a', 30_000)).toMatchObject({ lat: 0, age: 30_000 }); });
  it.each([[50, 1], [115, 1], [121, 2], [300, 2]])('the first tracker at %s s, unless silent for more than 20: %s', (t, k) => { expect(Math.floor(h().pick(['a', 'b'], t * 1000, 20_000)!.lat)).toBe(k); });
  it('nobody was heard', () => { const x = new PositionHistory(); expect(x.pick(['a'], 5, 1)).toBeNull(); expect(x.pick([], undefined, 1)).toBeNull(); expect(x.newestOf(['a'], 1)).toBeNull(); expect(x.rangeOf([], 0, 9, 1)).toEqual([]); });
  it('the range is in order and never holds two trackers for one moment', () => { const r = h().rangeOf(['a', 'b'], 0, 300_000, 20_000); expect(r.every((p, i) => !i || p.t > r[i - 1].t)).toBe(true); expect(r.filter((p) => p.lat >= 2)[0].t).toBe(130_000); });
});
