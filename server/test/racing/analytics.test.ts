import { test } from 'vitest';
import assert from 'node:assert/strict';
import { PositionHistory } from '../../src/services/racing/history.js';
import { kinematics, angDiff, type RawPt } from '../../src/services/racing/analytics/kinematics.js';
import { estimateWind, windAt } from '../../src/services/racing/analytics/wind.js';
import { detectManeuvers } from '../../src/services/racing/analytics/maneuvers.js';
import { analyseRace, legType } from '../../src/services/racing/analytics/race.js';
import { roleOf } from '../../src/services/racing/analytics/courseDetect.js';
import { parseXls, parseGpx, groupRaces, stageOf } from '../../src/services/racing/importers/georacingExport.js';
import { nationCode } from '../../src/services/racing/importers/nations.js';

const ORIGIN = { lat: -22.92, lon: -43.16 };
const M_PER_DEG_LAT = 111_320;
const toLL = (x: number, y: number) => ({ lat: ORIGIN.lat + y / M_PER_DEG_LAT, lon: ORIGIN.lon + x / (M_PER_DEG_LAT * Math.cos((ORIGIN.lat * Math.PI) / 180)) });

/** A boat sailing at `kn` along a list of [heading, seconds] legs, 1 fix per second. Turns take 6 s. */
function sail(t0: number, start: { x: number; y: number }, legs: [number, number][], kn = 7): RawPt[] {
  const out: RawPt[] = [];
  let { x, y } = start, t = t0, hdg = legs[0][0];
  const v = kn / 1.943844;
  for (const [target, secs] of legs) {
    const turn = ((target - hdg + 540) % 360) - 180;
    for (let s = 0; s < secs; s++) {
      if (s < 6) hdg += turn / 6;
      const speed = s < 6 && Math.abs(turn) > 30 ? v * 0.75 : v;
      x += Math.sin((hdg * Math.PI) / 180) * speed;
      y += Math.cos((hdg * Math.PI) / 180) * speed;
      out.push({ t, ...toLL(x, y) });
      t += 1000;
    }
  }
  return out;
}

// wind from 180 (south), boats sail upwind at 40 degrees TWA: headings 140 and 220
const T0 = Date.UTC(2026, 11, 13, 16, 50);
const upwind = (start: { x: number; y: number }, firstHdg: number) => {
  const legs: [number, number][] = [];
  let h = firstHdg;
  for (let i = 0; i < 8; i++) { legs.push([h, 70]); h = h === 140 ? 220 : 140; }
  return sail(T0, start, legs);
};

test('position history interpolates and falls back to a fresher tracker', () => {
  const h = new PositionHistory();
  h.add('a', { t: 0, lat: 0, lon: 0 });
  h.add('a', { t: 10_000, lat: 1, lon: 1 });
  h.add('a', { t: 5_000, lat: 0.5, lon: 0.5 }); // late fix is inserted in order
  assert.deepEqual(h.at('a', 2_500), { t: 2_500, lat: 0.25, lon: 0.25, age: 0 });
  assert.equal(h.at('a', -100)?.lat, 0); // before the first fix: the first one
  assert.equal(h.at('a')?.lat, 1); // newest
  h.add('a', { t: 100_000, lat: 2, lon: 2 });
  assert.equal(h.at('a', 50_000)?.lat, 1); // gap over 30 s: no interpolation
  h.add('b', { t: 60_000, lat: 9, lon: 9 });
  assert.equal(h.pick(['a', 'b'], 70_000, 30_000)?.lat, 9); // a is 60 s old, b is fresher
  assert.equal(h.pick(['a', 'b'], 20_000, 30_000)?.lat, 1);
  assert.equal(h.range('a', 4_000, 11_000).length, 2);
});

test('kinematics gives speed in knots and course over ground', () => {
  const k = kinematics(sail(T0, { x: 0, y: 0 }, [[90, 60]]), ORIGIN);
  const mid = k[30];
  assert.ok(Math.abs(mid.sog - 7) < 0.1, `sog ${mid.sog}`);
  assert.ok(angDiff(mid.cog, 90) < 1, `cog ${mid.cog}`);
});

test('wind is estimated from the headings of boats sailing upwind', () => {
  const tracks = [upwind({ x: 0, y: 0 }, 140), upwind({ x: 50, y: 0 }, 220), upwind({ x: -50, y: 0 }, 140)].map((p) => kinematics(p, ORIGIN));
  const w = estimateWind(tracks, T0, T0 + 560_000, () => 170); // prior 10 degrees off
  assert.ok(w.median != null && angDiff(w.median, 180) <= 3, `median ${w.median}`);
  assert.ok(w.upwindTwa != null && Math.abs(w.upwindTwa - 40) <= 3, `twa ${w.upwindTwa}`);
  const mid = windAt(w.series, T0 + 300_000);
  assert.ok(mid != null && angDiff(mid, 180) <= 4, `at mid ${mid}`);
});

test('tacks are detected with their distance loss', () => {
  const k = kinematics(upwind({ x: 0, y: 0 }, 140), ORIGIN);
  const m = detectManeuvers(k, () => 180);
  const tacks = m.filter((x) => x.kind === 'tack');
  assert.equal(tacks.length, 7);
  for (const t of tacks) assert.ok(t.lossM != null && t.lossM > 0 && t.lossM < 40, `loss ${t.lossM}`);
  // a bear away from upwind to downwind is not a tack
  const bear = detectManeuvers(kinematics(sail(T0, { x: 0, y: 0 }, [[140, 40], [20, 40]]), ORIGIN), () => 180);
  assert.equal(bear.filter((x) => x.kind === 'tack').length, 0);
});

test('a 360 penalty turn is recognised', () => {
  const pts = sail(T0, { x: 0, y: 0 }, [[90, 30], [180, 4], [270, 4], [0, 4], [90, 30]]);
  const m = detectManeuvers(kinematics(pts, ORIGIN), () => 0);
  assert.ok(m.some((x) => x.kind === 'penalty'), JSON.stringify(m.map((x) => [x.kind, x.turn])));
});

test('leg types follow the wind', () => {
  assert.equal(legType(180, 180), 'upwind');
  assert.equal(legType(0, 180), 'downwind');
  assert.equal(legType(90, 180), 'reach');
  assert.equal(legType(null, 180), null);
});

test('race analysis: start line bias, legs and per-boat totals', () => {
  // start line across the wind, pin to the west; windward mark 600 m to the south (wind from 180)
  const pin = toLL(-60, 0), rc = toLL(60, 0), m1 = toLL(0, -600);
  const fixed = (p: { lat: number; lon: number }) => () => p;
  const boats = [0, 1].map((i) => {
    const track = upwind({ x: -20 + 40 * i, y: 20 }, i ? 220 : 140); // headings 140 and 220: southwards, into the wind
    return { id: String(i + 1), name: 'Boat ' + (i + 1), track, passings: [{ index: 0, t: T0 + 3_000 }] };
  });
  const a = analyseRace({
    startAt: T0, from: T0, to: T0 + 560_000,
    course: [{ kind: 'start_line', label: 'Start', a: fixed(pin), b: fixed(rc) }, { kind: 'mark', label: 'M1', a: fixed(m1) }],
    boats,
    windReports: [{ t: T0 - 60_000, dir: 180 }],
  });
  assert.equal(a.wind.median, 180);
  assert.ok(a.start && Math.abs((a.start.lineLengthM ?? 0) - 120) < 2, `line ${a.start?.lineLengthM}`);
  assert.ok(Math.abs(a.start!.biasDeg ?? 99) < 2, `bias ${a.start!.biasDeg}`);
  assert.equal(a.legs[0].type, 'upwind');
  assert.equal(a.boats.length, 2);
  assert.ok(a.boats.every((b) => b.totals.tacks >= 5), JSON.stringify(a.boats.map((b) => b.totals)));
});

test('course element names map to roles', () => {
  assert.equal(roleOf('Start Pin'), 'start_pin');
  assert.equal(roleOf('Race committee'), 'committee');
  assert.equal(roleOf('Finish Pin'), 'finish_pin');
  assert.equal(roleOf('Gate A'), 'gate');
  assert.equal(roleOf('Buoy M1'), 'mark');
  assert.equal(roleOf('Spare 1'), 'spare');
});

test('Georacing export: XLS table, GPX elements, race grouping', () => {
  const xls = '<table><thead><tr><th>time</th><th>time_provider</th><th>lt</th><th>lg</th><th>speed (m/s)</th><th>heading</th><th>bat</th></tr></thead><tbody>' +
    '<tr><td>2026-12-13 16:50:00.400</td><td>2026-12-13 16:50:00.000</td><td>-22.91</td><td>-43.16</td><td>3.6011</td><td>180</td><td>87</td></tr>' +
    '<tr><td>2026-12-13 16:50:01.400</td><td>2026-12-13 16:50:01.000</td><td>-22.9101</td><td>-43.16</td><td>3.7</td><td>181</td><td>87</td></tr></tbody></table>';
  const fx = parseXls(xls);
  assert.equal(fx.length, 2);
  assert.equal(fx[0].t, Date.UTC(2026, 11, 13, 16, 50, 0));
  assert.ok(Math.abs((fx[0].sogKn ?? 0) - 7) < 0.01);
  const gpx = (name: string) => `<?xml version="1.0"?><gpx><trk><name>${name}</name><trkseg><trkpt lat="-22.9" lon="-43.1"><time>2026-12-13T16:50:00Z</time></trkpt><trkpt lat="-22.91" lon="-43.11"><time>2026-12-13T16:50:01Z</time></trkpt></trkseg></trk></gpx>`;
  const els = parseGpx(gpx('Buoy M1') + '');
  assert.equal(els.get('Buoy M1')?.length, 2);
  const enc = (s: string) => new TextEncoder().encode(s);
  const races = groupRaces([
    { name: 'Final day/Grand Final_elements (1).gpx', data: enc(gpx('Start Pin')) },
    { name: 'Final day/Grand Final - Spain.gpx', data: enc(gpx('Spain')) },
    { name: 'Final day/Grand Final - Spain.xls', data: enc(xls) },
  ]);
  assert.equal(races.length, 1);
  assert.equal(races[0].name, 'Grand Final');
  assert.deepEqual([...races[0].boats.keys()], ['Spain']);
  assert.equal(stageOf('SSL/1_8 Finals Day 2/Race 2.zip'), '1/8 Finals Day 2');
  assert.equal(nationCode('Lithuania'), 'LTU');
});
