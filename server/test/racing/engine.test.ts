import { test } from 'vitest';
import assert from 'node:assert/strict';
import { RaceEngine, type Fix } from '../../src/services/racing/engine.js';
import type { LatLon } from '../../src/services/racing/geo.js';

const REF: LatLon = { lat: 39.46, lon: -0.32 };
const M = 111_194.9; // meters per degree latitude
const ll = (x: number, y: number): LatLon => ({ lat: REF.lat + y / M, lon: REF.lon + x / (M * Math.cos((REF.lat * Math.PI) / 180)) });
const T0 = Date.UTC(2026, 9, 6, 11, 0, 0); // gun

// Windward-leeward: start line y=0 (x -100..100), mark 1 at (0,1000), finish on the same line.
function config() {
  return {
    startAt: T0,
    circleM: 45,
    waypoints: [
      { seq: 1, kind: 'start_line' as const, label: 'Start', a: () => ll(-100, 0), b: () => ll(100, 0) },
      { seq: 2, kind: 'mark' as const, label: 'Mark 1', a: () => ll(0, 1000) },
      { seq: 3, kind: 'finish_line' as const, label: 'Finish', a: () => ll(-100, 0), b: () => ll(100, 0) },
    ],
  };
}

/** Sail through points (meters) at constant speed m/s starting at time t0, one fix per second. */
function sail(points: [number, number][], speed: number, t0: number): Fix[] {
  const out: Fix[] = [];
  let t = t0;
  let [x, y] = points[0];
  out.push({ t, ...ll(x, y) });
  for (const [px, py] of points.slice(1)) {
    const len = Math.hypot(px - x, py - y);
    const steps = Math.ceil(len / speed);
    const sx = x, sy = y;
    for (let i = 1; i <= steps; i++) {
      t += 1000;
      out.push({ t, ...ll(sx + ((px - sx) * i) / steps, sy + ((py - sy) * i) / steps) });
    }
    [x, y] = [px, py];
  }
  return out;
}

function run(engine: RaceEngine, boats: Record<string, Fix[]>) {
  const all = Object.entries(boats).flatMap(([id, fixes]) => fixes.map((f) => ({ id, f })));
  all.sort((a, b) => a.f.t - b.f.t);
  for (const { id, f } of all) engine.ingest(id, f);
}

test('boats start, round the mark and finish; ranking follows finish order', () => {
  const e = new RaceEngine(config());
  run(e, {
    fast: sail([[0, -40], [0, 1000], [0, -60]], 4, T0 - 10_000),
    slow: sail([[20, -35], [20, 1000], [20, -60]], 3.5, T0 - 8_000),
  });
  const r = e.ranking(T0 + 3_600_000);
  assert.deepEqual(r.map((x) => [x.id, x.rank, x.status]), [['fast', 1, 'finished'], ['slow', 2, 'finished']]);
  assert.ok(r[1].gapS! > 20, `gap ${r[1].gapS}`);
  assert.equal(r[0].passings.length, 3);
});

test('mid-race ranking uses waypoints passed then distance to next', () => {
  const e = new RaceEngine(config());
  const fast = sail([[0, -40], [0, 1000], [0, -60]], 4, T0 - 10_000);
  const slow = sail([[20, -35], [20, 1000], [20, -60]], 3.5, T0 - 8_000);
  const cut = T0 + 100_000; // both on the way up
  run(e, { fast: fast.filter((f) => f.t <= cut), slow: slow.filter((f) => f.t <= cut) });
  const r = e.ranking(cut);
  assert.equal(r[0].id, 'fast');
  assert.equal(r[0].status, 'racing');
  assert.equal(r[0].nextLabel, 'Mark 1');
  assert.ok(r[0].distToNextM! < r[1].distToNextM!);
});

test('crossing the line before the gun is OCS and does not start', () => {
  const e = new RaceEngine(config());
  run(e, { early: sail([[0, -40], [0, 300]], 4, T0 - 30_000) }); // over the line 20 s before the gun, stays north
  const r = e.ranking(T0 + 60_000);
  assert.equal(r[0].status, 'ocs');
  assert.equal(r[0].rank, null);
});

test('OCS boat that returns and restarts is ranked normally', () => {
  const e = new RaceEngine(config());
  run(e, { back: sail([[0, -40], [0, 60], [0, -50], [0, 400]], 4, T0 - 30_000) }); // over early, back, then start again
  const r = e.ranking(T0 + 200_000);
  assert.equal(r[0].status, 'racing');
  assert.equal(r[0].rank, 1);
  assert.ok(r[0].passings[0].t >= T0);
});

test('boat that has not started is listed after started boats without a rank', () => {
  const e = new RaceEngine(config());
  run(e, { a: sail([[0, -40], [0, 300]], 4, T0 - 5_000), wait: sail([[50, -300], [50, -250]], 2, T0 - 5_000) });
  const r = e.ranking(T0 + 60_000);
  assert.equal(r[0].id, 'a');
  assert.equal(r[1].rank, null);
  assert.equal(r[1].status, 'pre_start');
});

test('mark rounding direction: only the correct side counts', () => {
  const cfg = (rounding: 'port' | 'starboard') => {
    const c = config();
    (c.waypoints[1] as any).rounding = rounding;
    return c;
  };
  const eastSide = sail([[0, -40], [30, 950], [30, 1030], [-30, 1030], [-30, 800]], 4, T0 - 5_000); // mark on the left (port)
  const westSide = sail([[0, -40], [-30, 950], [-30, 1030], [30, 1030], [30, 800]], 4, T0 - 5_000); // mark on the right (starboard)
  const passed = (rounding: 'port' | 'starboard', fixes: Fix[]) => {
    const e = new RaceEngine(cfg(rounding));
    run(e, { a: fixes });
    return e.ranking(T0 + 600_000)[0].passedCount;
  };
  assert.equal(passed('port', eastSide), 2); // start + mark
  assert.equal(passed('port', westSide), 1); // start only
  assert.equal(passed('starboard', westSide), 2);
  assert.equal(passed('starboard', eastSide), 1);
});

test('a boat round the mark is ahead at once, not only when it leaves the circle', () => {
  const c = config() as any; c.waypoints[1].rounding = 'port'; c.windFrom = () => 0;
  const e = new RaceEngine(c);
  const first = sail([[0, -40], [10, 980], [10, 1010], [-10, 1010], [-15, 980]], 4, T0 - 5_000); // 25 m down the run, still inside the 45 m circle
  const end = first.at(-1)!.t;
  run(e, { first, behind: sail([[50, -40], [30, 960]], 4, end - 252_000) });
  const rows = e.ranking(end);
  assert.deepEqual(rows.map((r) => [r.id, r.passedCount]), [['first', 2], ['behind', 1]]);
  const top = first.find((f, i) => i > 0 && f.lat > ll(0, 1005).lat && f.lon <= ll(0, 0).lon)!;
  assert.ok(Math.abs(rows[0].passings[1].t - top.t) <= 1000, 'timed at the top of the mark');
});

test('crossing in front of the mark and sailing on up the leg is not a rounding; going round it later is', () => {
  const c = config() as any; c.waypoints[1].rounding = 'port';
  const e = new RaceEngine(c);
  const out = sail([[0, -40], [-60, 930], [80, 1050]], 4, T0 - 5_000); // on port tack, 30 m short of the mark (Rio 2026: counted a minute early)
  run(e, { a: out });
  assert.equal(e.ranking(out.at(-1)!.t)[0].passedCount, 1);
  run(e, { a: sail([[80, 1050], [-60, 1030], [-60, 800]], 4, out.at(-1)!.t + 1000) });
  assert.equal(e.ranking(T0 + 900_000)[0].passedCount, 2);
});

test('committee override forces a passing time once the boat has data after it', () => {
  const c = config() as any;
  c.overrides = new Map([['a', new Map([[1, T0 + 100_000]])]]); // mark 1 passed at +100 s although the boat never went near it
  const e = new RaceEngine(c);
  run(e, { a: sail([[0, -40], [0, 500]], 4, T0 - 5_000) }); // keeps going and reaches +130 s
  const r = e.ranking(T0 + 200_000)[0];
  assert.equal(r.passedCount, 2);
  assert.equal(r.passings[1].t, T0 + 100_000);
  assert.equal(r.nextLabel, 'Finish');
});

test('upwind ranking uses distance along the wind, not the straight line to the mark', () => {
  const build = (wind: number | null) => {
    const c = config() as any;
    if (wind !== null) c.windFrom = () => wind;
    const e = new RaceEngine(c);
    run(e, {
      wide: sail([[0, -40], [0, 50], [700, 800]], 5, T0 - 5_000), // far to the side but well up the course
      mid: sail([[0, -40], [0, 400]], 5, T0 - 5_000),
    });
    return e.ranking(T0 + 400_000);
  };
  assert.equal(build(null)[0].id, 'mid'); // plain distance: the boat on the centre line looks closer
  const r = build(0); // wind from north, the mark is dead upwind
  assert.equal(r[0].id, 'wide');
  assert.equal(r[0].legType, 'upwind');
  assert.ok(r[0].dtgM! < r[1].dtgM!);
});

test('TWA and tack follow the wind and the boat heading', () => {
  const c = config() as any;
  c.windFrom = () => 0;
  const e = new RaceEngine(c);
  // heading 45 deg (north-east) with wind from the north: wind over the port bow... wind comes from the left of the bow = port tack
  run(e, { a: sail([[0, -40], [0, 50], [300, 350]], 5, T0 - 5_000).map((f) => ({ ...f, course: 45, speedKn: 8 })) });
  const r = e.ranking(T0 + 200_000)[0];
  assert.equal(r.twa, 45);
  assert.equal(r.tack, 'port');
  assert.ok(Math.abs(r.vmgKn! - 8 * Math.cos(Math.PI / 4)) < 0.01);
});

test('gate and finish must be crossed from the side of the previous point, unless direction is any', () => {
  const course = (direction?: 'any') => {
    const c = config() as any;
    c.waypoints = [c.waypoints[0], { seq: 2, kind: 'gate', label: 'Gate', a: () => ll(-100, 300), b: () => ll(100, 300), direction }];
    return c;
  };
  // starts, goes round the side of the gate (x = 300), then comes back through it from above: the wrong way
  const wrongWay = sail([[0, -40], [0, 100], [300, 100], [300, 500], [0, 500], [0, 200]], 5, T0 - 5_000);
  const e1 = new RaceEngine(course());
  run(e1, { w: wrongWay });
  assert.equal(e1.ranking(T0 + 900_000)[0].passedCount, 1);
  const e2 = new RaceEngine(course('any'));
  run(e2, { w: wrongWay });
  assert.equal(e2.ranking(T0 + 900_000)[0].passedCount, 2);
  // the normal way, from below, counts
  const e3 = new RaceEngine(course());
  run(e3, { w: sail([[0, -40], [0, 500]], 5, T0 - 5_000) });
  assert.equal(e3.ranking(T0 + 900_000)[0].passedCount, 2);
});

test('per-mark circle override', () => {
  const c = config() as any;
  c.waypoints[1].circleM = 120;
  const e = new RaceEngine(c);
  run(e, { a: sail([[0, -40], [100, 900], [100, 1100]], 5, T0 - 5_000) }); // passes 100 m from the mark: outside 45 m, inside 120 m
  assert.equal(e.ranking(T0 + 900_000)[0].passedCount, 2);
  const e2 = new RaceEngine(config());
  run(e2, { a: sail([[0, -40], [100, 900], [100, 1100]], 5, T0 - 5_000) });
  assert.equal(e2.ranking(T0 + 900_000)[0].passedCount, 1);
});

test('a boat that stops short of the mark and drifts back out of its circle has not rounded it', () => {
  const c = config() as any;
  c.waypoints[1].rounding = 'port';
  const e = new RaceEngine(c);
  run(e, { a: sail([[0, -40], [20, 965], [24, 940]], 5, T0 - 5_000) }); // the mark is at 0, 1000, its circle 45 m
  assert.equal(e.ranking(T0 + 900_000)[0].passedCount, 1);
  const e2 = new RaceEngine(c);
  run(e2, { a: sail([[0, -40], [20, 965], [24, 940], [20, 1000], [0, 1020], [-20, 1000], [-20, 900]], 5, T0 - 5_000) }); // and then goes on
  assert.equal(e2.ranking(T0 + 900_000)[0].passedCount, 2);
});

test('a finish line that swings a little towards the boat between two positions does not swallow its finish', () => {
  // the line lies 0.2 m further every other second, as the GPS of its buoys does
  const c = config() as any, swing = (x: number) => (t?: number) => ll(x, 500 + (Math.floor((t ?? 0) / 1000) % 2 ? 0.2 : -0.2));
  c.waypoints = [c.waypoints[0], { kind: 'finish_line', label: 'Finish', a: swing(-100), b: swing(100) }];
  for (let k = 0; k < 40; k++) { // the same slow finish, the boat 5 cm further each time
    const e = new RaceEngine(c);
    run(e, { a: sail([[0, -40 + k * 0.05], [0, 520]], 0.25, T0 - 100_000).filter((_, i) => i % 5 === 0 || i > 2000) });
    assert.equal(e.ranking(T0 + 9_000_000)[0].passedCount, 2, `offset ${k}`);
  }
});
