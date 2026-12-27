// Whole races on every kind of course: nobody may miss a mark, and the order has to be the order on the water.
import { describe, expect, it } from 'vitest';
import { TEMPLATES, type BuildInput } from '../../src/services/racing/courses.js';
import { buildCourse } from '../../src/services/racing/courses.js';
import { RaceEngine, type Fix, type RaceConfig } from '../../src/services/racing/engine.js';
import { ELEMENTS, lengthOf, placer, sailWay, wayRound, waypointsOf, type P } from './sailing.js';

const T0 = Date.UTC(2026, 9, 6, 11), LAGO = { lat: 46.8, lon: 6.6 };
const feed = (e: RaceEngine, boats: Record<string, Fix[]>) => { for (const x of Object.entries(boats).flatMap(([id, f]) => f.map((fix) => ({ id, fix }))).sort((a, b) => a.fix.t - b.fix.t)) e.ingest(x.id, x.fix); };
const cfg = (input: BuildInput, at: (p: P) => { lat: number; lon: number }): RaceConfig => ({ startAt: T0, circleM: 45, waypoints: waypointsOf(buildCourse(input), at) });

/** Four boats, the first the fastest; returns the ranking and when each really finished. */
function race(input: BuildInput, ref = LAGO, turn = 0, every = 1) {
  const at = placer(ref, turn), way = wayRound(input), e = new RaceEngine(cfg(input, at)), boats: Record<string, Fix[]> = {}, home: Record<string, number> = {};
  ['A', 'B', 'C', 'D'].forEach((id, i) => {
    const speed = 6 - i * 0.4, t0 = T0 - 5000 + i * 500; // over the line within seconds of the gun
    boats[id] = sailWay(way, at, speed, t0, every, (i * every) / 4);
    home[id] = t0 + ((lengthOf(way) - 80) / speed) * 1000;
  });
  feed(e, boats);
  return { e, home, rank: e.ranking(T0 + 7200_000) };
}

describe('every course is sailed to the end', () => {
  const cases = TEMPLATES.flatMap((t) => (['port', 'starboard', null] as const).flatMap((rounding) => [1, 2, 3].map((laps) => ({ t: t.id, rounding, laps }))));
  it.each(cases)('$t, marks to $rounding, $laps laps', ({ t, rounding, laps }) => {
    const { rank, home } = race({ template: t, laps, rounding, elements: ELEMENTS }, LAGO, laps * 70);
    expect(rank.map((r) => [r.id, r.status])).toEqual(['A', 'B', 'C', 'D'].map((x) => [x, 'finished']));
    for (const r of rank) {
      expect(Math.abs(r.finishedAt! - home[r.id])).toBeLessThan(300); // the finish to a third of a second, also between two positions
      expect(r.passings.every((p, i) => p.index === i && (!i || p.t > r.passings[i - 1].t))).toBe(true);
    }
  });
});

describe('trackers of any pace', () => {
  it.each([1, 2, 5, 10].flatMap((every) => ['windward_leeward', 'trapezoid', 'triangle'].map((t) => ({ every, t }))))('$t with a position every $every s', ({ every, t }) => {
    const { rank, home } = race({ template: t, laps: 2, rounding: 'port', elements: ELEMENTS }, LAGO, 30, every);
    expect(rank.map((r) => [r.id, r.passedCount, r.rank])).toEqual(['A', 'B', 'C', 'D'].map((x, i) => [x, rank[0].passedCount, i + 1]));
    for (const r of rank) expect(Math.abs(r.finishedAt! - home[r.id])).toBeLessThan(500);
  });
});

describe('anywhere on Earth', () => {
  it.each([['Rio de Janeiro', -22.9, -43.17], ['Sydney', -33.85, 151.2], ['the equator', 0, 9], ['Greenwich', 51.48, 0], ['Helsinki', 60.15, 24.9], ['Fiji, on the date line', -17, 179.999]])('%s', (_n, lat, lon) => {
    for (const turn of [0, 90, 200]) {
      const { rank } = race({ template: 'trapezoid', laps: 2, rounding: 'port', elements: ELEMENTS }, { lat: lat as number, lon: lon as number }, turn);
      expect(rank.map((r) => [r.id, r.status])).toEqual(['A', 'B', 'C', 'D'].map((x) => [x, 'finished']));
    }
  });
});

describe('what a boat does wrong', () => {
  const at = placer(LAGO), input: BuildInput = { template: 'windward_leeward', laps: 1, rounding: 'port', elements: ELEMENTS };
  const go = (way: P[], over: Partial<RaceConfig> = {}, t0 = T0 - 5000) => { const e = new RaceEngine({ ...cfg(input, at), ...over }); feed(e, { X: sailWay(way, at, 5, t0) }); return e.ranking(T0 + 7200_000)[0]; };
  it('rounding a mark to the wrong side does not count', () => { expect(go(wayRound({ ...input, rounding: 'starboard' })).passedCount).toBe(1); });
  it('leaving a mark out does not count, whatever comes after', () => { expect(go([[0, -60], [0, 500], [0, -80]]).passedCount).toBe(1); });
  it('passing a mark far outside its circle does not count', () => { expect(go(wayRound(input, 150)).passedCount).toBe(1); });
  it('a circle made wider for the race takes it in', () => { expect(go(wayRound(input, 150), { circleM: 160 }).passedCount).toBe(3); });
  it('starting beside the line does not count', () => { expect(go([[200, -60], [200, 50], [0, 500]]).passedCount).toBe(0); });
  it('sailing back through the start line is not a start', () => { expect(go([[0, 60], [0, -60]]).passedCount).toBe(0); });
  it('a boat over early that only dips back counts from its second crossing', () => {
    const r = go([[0, -10], [0, 30], [0, -30], [0, 400]], {}, T0 - 5000);
    expect(r.status).toBe('racing');
    expect((r.passings[0].t - T0) / 1000).toBeGreaterThan(10);
  });
  it('a boat over early that never comes back stays OCS to the end', () => { expect(go(wayRound(input), {}, T0 - 60_000)).toMatchObject({ status: 'ocs', rank: null, passedCount: 0 }); });
  it('crossing the finish line from the wrong side does not finish', () => {
    const w = wayRound(input).slice(0, -1);
    expect(go([...w, [300, 0], [300, -50], [0, -50], [0, 60]] as P[]).passedCount).toBe(2);
  });
  it('nobody starts while the race is postponed', () => { expect(go(wayRound(input), { held: true, startAt: null }).passedCount).toBe(0); });
  it('without a gun time (time trial) the start is the crossing itself', () => {
    const r = go(wayRound(input), { startAt: null });
    expect(r.status).toBe('finished');
    expect(Math.abs(r.elapsedS! - (lengthOf(wayRound(input)) - 60 - 80) / 5)).toBeLessThan(1);
  });
  it('a boat going round the same mark twice moves on only once', () => {
    const w = wayRound(input), ring = w.slice(2, 9);
    expect(go([...w.slice(0, 9), ...ring, ...w.slice(9)]).passings.map((p) => p.index)).toEqual([0, 1, 2]);
  });
});

describe('positions as they really come', () => {
  const at = placer(LAGO), input: BuildInput = { template: 'windward_leeward', laps: 2, rounding: 'port', elements: ELEMENTS };
  const track = () => sailWay(wayRound(input), at, 5, T0 - 5000);
  const passed = (f: Fix[]) => { const e = new RaceEngine(cfg(input, at)); for (const x of f) e.ingest('X', x); return e.ranking(T0 + 7200_000)[0]; };
  const whole = passed(track()).passedCount;
  it('repeats change nothing', () => { expect(passed(track().flatMap((f) => [f, f])).passedCount).toBe(whole); });
  it('older positions in between change nothing', () => { const f = track(); expect(passed(f.flatMap((x, i) => [x, f[Math.max(0, i - 7)]])).passedCount).toBe(whole); });
  it.each([2, 5])('GPS noise of %s m', (n) => {
    let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
    const k = 1 / 111_195;
    expect(passed(track().map((f) => ({ ...f, lat: f.lat + rnd() * n * k, lon: f.lon + rnd() * n * k * 1.4 }))).passedCount).toBe(whole);
  });
  it('a minute of silence on a leg', () => { const f = track(); expect(passed(f.filter((x) => x.t < T0 + 60_000 || x.t > T0 + 120_000)).passedCount).toBe(whole); });
  it('a boat without speed and course is still ranked', () => { const r = passed(track().slice(0, 100).map(({ speedKn: _s, ...f }) => f)); expect(r.rank).toBe(1); expect(r.dtgM).toBeGreaterThan(0); });
});

describe('the committee writes times down', () => {
  const at = placer(LAGO), input: BuildInput = { template: 'windward_leeward', laps: 2, rounding: 'port', elements: ELEMENTS };
  const withTimes = (o: [number, number][], f: Fix[], now = T0 + 7200_000) => { const e = new RaceEngine({ ...cfg(input, at), overrides: new Map([['X', new Map(o)]]) }); for (const x of f) e.ingest('X', x); return e.ranking(now)[0]; };
  const f = sailWay(wayRound(input), at, 5, T0 - 5000);
  it('a boat with no tracker at all gets its finish', () => { const r = withTimes([[4, T0 + 900_000]], []); expect(r).toMatchObject({ status: 'finished', finishedAt: T0 + 900_000, rank: 1 }); expect(r.passings.map((p) => !!p.est)).toEqual([true, true, true, true, false]); });
  it('a time in the future is not used yet', () => { expect(withTimes([[4, T0 + 900_000]], [], T0 + 800_000).status).toBe('pre_start'); });
  it('one time given leaves the others as measured', () => { const free = withTimes([], f), r = withTimes([[1, T0 + 230_000]], f); expect(r.passings[1].t).toBe(T0 + 230_000); expect(r.passings[0].t).toBe(free.passings[0].t); expect(r.finishedAt).toBe(free.finishedAt); });
  it('a start written down clears OCS', () => { expect(withTimes([[0, T0 + 1000]], f.map((x) => ({ ...x, t: x.t - 60_000 }))).status).toBe('finished'); });
  it('a point the course does not have is ignored', () => { expect(withTimes([[40, T0 + 1000]], f).status).toBe('finished'); });
});

describe('nothing to work with', () => {
  it('no course: no order, no crash', () => { const e = new RaceEngine({ startAt: T0, circleM: 45, waypoints: [] }); e.ingest('X', { t: T0, ...LAGO }); expect(e.ranking(T0)[0]).toMatchObject({ rank: null, status: 'pre_start', nextLabel: null }); });
  it('marks not placed yet', () => { const e = new RaceEngine({ startAt: T0, circleM: 45, waypoints: [{ seq: 1, kind: 'start_line', label: 'Start', a: () => null, b: () => null }] }); e.ingest('X', { t: T0, ...LAGO }); expect(e.ranking(T0)[0].distToNextM).toBeNull(); });
  it('a line with both ends in one place', () => { const e = new RaceEngine({ startAt: T0, circleM: 45, waypoints: [{ seq: 1, kind: 'start_line', label: 'Start', a: () => LAGO, b: () => LAGO }, { seq: 2, kind: 'mark', label: 'M', a: () => LAGO }] }); for (let i = 0; i < 5; i++) e.ingest('X', { t: T0 + i * 1000, lat: LAGO.lat + (i - 2) * 1e-5, lon: LAGO.lon }); expect(e.ranking(T0 + 9000)[0].passedCount).toBe(0); });
});

describe('holes in the network at any moment', () => {
  const at = placer(LAGO), input: BuildInput = { template: 'windward_leeward', laps: 2, rounding: 'port', elements: ELEMENTS };
  let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  /** a beat tacks at 42° to the wind (from the north), a run gybes at 145° */
  function tacking(): { way: P[]; round: number[] } {
    const w = wayRound(input), way: P[] = [w[0]], round: number[] = []; let len = 0;
    const add = (p: P) => { const a = way.at(-1)!; len += Math.hypot(p[0] - a[0], p[1] - a[1]); way.push(p); };
    w.slice(1).forEach((to, i) => {
      const from = way.at(-1)!, dy = to[1] - from[1], n = 2 + Math.floor(rnd() * 3), k = Math.tan(((dy > 0 ? 42 : 35) * Math.PI) / 180);
      if (Math.abs(dy) > 200) for (let j = 0; j < n; j++) { const y0 = from[1] + (dy * j) / n, h = Math.abs(dy) / n / 2, side = j % 2 ? -1 : 1, x0 = from[0] + ((to[0] - from[0]) * (j + 0.5)) / n; add([x0 + side * h * k, y0 + (Math.sign(dy) * h)]); }
      add(to);
      if ([1, 4, 10, 13, 20].includes(i + 1)) round.push(len);
    });
    return { way, round };
  }
  it.each([10, 20, 40, 60])('holes of up to %s s: no mark counted before the boat was there, hardly any missed', (hole) => {
    let missed = 0;
    for (let n = 0; n < 40; n++) {
      const { way } = tacking(), all = sailWay(way, at, 5, T0 - 10_000), cut: Fix[] = [];
      const e0 = new RaceEngine(cfg(input, at)); for (const f of all) e0.ingest('X', f);
      const real = e0.ranking(T0 + 1e8)[0].passings; expect(real.length).toBe(5);
      for (let i = 0; i < all.length; i++) { cut.push(all[i]); if (rnd() < 0.03) i += Math.floor(rnd() * hole); }
      const e = new RaceEngine(cfg(input, at)); for (const f of cut) e.ingest('X', f);
      const got = e.ranking(T0 + 1e8)[0].passings;
      for (const p of got) expect(real[p.index].t - p.t).toBeLessThan(hole * 1000);
      if (got.length < 5 || got.some((p) => p.t - real[p.index].t > 60_000)) missed++; // counted a lap later: missed as well
    }
    expect(missed).toBeLessThanOrEqual(8);
  });
});
