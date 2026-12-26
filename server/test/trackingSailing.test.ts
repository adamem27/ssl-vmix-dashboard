import { describe, expect, it } from 'vitest';
import { alongCourse, BoardRow, BoardSmoother, estimateWind, legAxes, recentCog, reorderByCourse, sailingDistance, windLegs } from '../src/services/tracking/calc.js';
import { destination } from '../src/services/tracking/geo.js';
import { fieldsFor, marksFields, windFromBoats, projectedAs4, projectedCols, projectedVersion, standingBefore, groupRaceNow, projectedRace, rankAfter, rankAfterName, rankBefore, statsFields } from '../src/services/tracking/fields.js';
import { parseRanks } from '../src/services/tracking/parse.js';
import { syntheticRace } from '../src/services/tracking/synthetic.js';
import { ReplayClock, simSource } from '../src/services/tracking/source.js';
import { TrackingFeed } from '../src/services/tracking/feed.js';

const START = { lat: -22.92, lng: -43.16 };
const M1 = destination(START, 0, 1000); // a 1 km beat to the north
const M2 = destination(M1, 180, 1000); // and back

const row = (id: string, distance: number, o: Partial<BoardRow> = {}): BoardRow => ({
  actorId: id, nationality: id, name: id, startNumber: id, position: 0, distance, gapMeters: 0, apiGap: null, speedKn: 0,
  finished: false, finishTime: '', raceTimeS: null, gapToWinnerS: null, secondsSinceData: 0, stale: false, ...o,
});

describe('distance along the course, the sailing way', () => {
  const legs = legAxes([START, M1, M2])!;
  it('counts progress on the leg axis: a boat out on a layline is level with one on the rhumb line', () => {
    const onLine = destination(START, 0, 400);
    const outLeft = destination(onLine, 270, 300); // 300 m to the side, same height up the beat
    expect(alongCourse(legs, 1, onLine)).toBeCloseTo(400, 0);
    expect(alongCourse(legs, 1, outLeft)).toBeCloseTo(400, 0);
    // a straight line to the mark would have put it 400 m further back than it is (√(600²+300²) vs 600)
  });
  it('adds the legs done, and stops at the mark when a boat has overstood it', () => {
    expect(alongCourse(legs, 2, destination(M1, 180, 250))).toBeCloseTo(1250, 0);
    expect(alongCourse(legs, 1, destination(M1, 0, 80))).toBeCloseTo(1000, 0);
    expect(alongCourse(legs, 3, START)).toBeCloseTo(2000, 0); // finished: the whole course
  });
  it('orders and spaces the boats still racing by it, finished boats first', () => {
    const rows = [row('A', 0, { position: 1 }), row('B', 0, { position: 2 }), row('C', 0, { position: 3, finished: true, finishTime: '2026-12-07T15:00:00Z' })];
    const out = reorderByCourse(rows, new Map([['A', 900], ['B', 1250]]));
    expect(out.map((r) => r.actorId)).toEqual(['C', 'B', 'A']);
    expect(out.map((r) => r.position)).toEqual([1, 2, 3]);
    expect(out[2].gapMeters).toBeCloseTo(350, 0);
  });
  it('puts a boat with no position after the measured ones, never comparing its GeoRacing distance', () => {
    // D has no position: its GeoRacing distance (metres sailed, 5000) must not put it first
    const rows = [row('D', 5000, { position: 1, stale: true, apiGap: 40 }), row('A', 0, { position: 2 }), row('B', 0, { position: 3 })];
    const out = reorderByCourse(rows, new Map([['A', 900], ['B', 1250]]));
    expect(out.map((r) => r.actorId)).toEqual(['B', 'A', 'D']);
    expect(out[2].gapMeters).toBe(40);
  });
});

describe('the wind', () => {
  const legs = legAxes([START, M1, M2])!; // a beat to the north, a run back
  it('measures beats and runs on the wind axis: after a shift the boat on the lifted side leads', () => {
    const left = destination(destination(START, 0, 500), 270, 200);
    const right = destination(destination(START, 0, 500), 90, 200);
    // marks square to a northerly: level
    expect(alongCourse(legs, 1, left)).toBeCloseTo(alongCourse(legs, 1, right), 0);
    // the wind veers to 20°: the boat out right is nearer the wind, ahead by 2·200·sin 20° ≈ 137 m
    const w = windLegs(legs, 20);
    expect(alongCourse(w, 1, right) - alongCourse(w, 1, left)).toBeCloseTo(400 * Math.sin((20 * Math.PI) / 180), 0);
    // the mark is still the end of the leg, at its distance along the wind; the run after it goes on from there
    expect(w[0].len).toBeCloseTo(1000 * Math.cos((20 * Math.PI) / 180), 0);
    expect(alongCourse(w, 1, M1)).toBeCloseTo(w[0].len, 0);
    expect(alongCourse(w, 2, M1)).toBeCloseTo(w[1].before, 0);
    expect(alongCourse(w, 3, START)).toBeCloseTo(w[1].before + w[1].len, 0);
    // a leg across the wind is a reach: mark to mark
    expect(windLegs(legs, 90)).toEqual(legs.map((l) => ({ ...l })));
    expect(windLegs(legs, null)).toBe(legs);
  });
  it('distance to the mark as sailed: on the tacks up a beat, on the gybes down a run, straight on a reach or the layline', () => {
    const cos = (d: number) => Math.cos((d * Math.PI) / 180);
    const below = destination(M1, 180, 1500); // 1500 m straight downwind of the mark, wind from the north
    expect(sailingDistance(below, M1, 0)).toBeCloseTo(1500 / cos(42), 0); // ≈ 2018 m, 518 m more than the line
    const onLayline = destination(M1, 180 + 42, 1000); // on the starboard layline: it can lay the mark
    expect(sailingDistance(onLayline, M1, 0)).toBeCloseTo(1000, 0);
    const between = destination(M1, 180 + 20, 1000);
    expect(sailingDistance(between, M1, 0)).toBeCloseTo((1000 * cos(20)) / cos(42), 0);
    // downwind: 1000 m straight down to the gate, gybes 35° off the run
    expect(sailingDistance(M1, destination(M1, 180, 1000), 0)).toBeCloseTo(1000 / cos(35), 0);
    // a reach and no wind: the straight line
    expect(sailingDistance(START, destination(START, 90, 800), 0)).toBeCloseTo(800, 0);
    expect(sailingDistance(below, M1, null)).toBeCloseTo(1500, 0);
  });
  it('reads the wind from the boats: tacks 42° either side of it upwind, 145° to it downwind', () => {
    const W = 12;
    const boats = [
      { leg: 0, cog: W + 42 }, { leg: 0, cog: W - 42 + 2 }, { leg: 0, cog: W + 42 - 1 }, { leg: 0, cog: 200 }, // one rounding
      { leg: 1, cog: W + 180 + 35 }, { leg: 1, cog: W + 180 - 35 },
    ];
    expect(estimateWind(legs, boats)).toBeCloseTo(W, 0);
    // one tack only: either side, unless the wind found before tells
    const port = [{ leg: 0, cog: W + 42 }, { leg: 0, cog: W + 43 }];
    expect(estimateWind(legs, port)).toBeNull();
    expect(estimateWind(legs, port, 5)).toBeCloseTo(W + 0.5, 0);
    expect(estimateWind(legs, [])).toBeNull();
  });
  it('takes a boat\'s course over ground from its track, not while it turns', () => {
    const t0 = Date.parse('2026-12-08T15:00:00Z');
    const track = (headings: number[]) => {
      let p = START;
      return headings.map((h, i) => { p = destination(p, h, 4); return { id: 'A', type: 1, time: new Date(t0 + i * 1000).toISOString(), lat: p.lat, lng: p.lng, speed: 4, heading: null }; });
    };
    const now = t0 + 20_000;
    expect(recentCog(track(Array(20).fill(54)), now)).toBeCloseTo(54, 0);
    expect(recentCog(track([...Array(12).fill(54), ...Array(8).fill(330)]), now)).toBeNull(); // a tack
    expect(recentCog(track(Array(20).fill(54)), now + 60_000)).toBeNull(); // no data lately
    expect(recentCog(track(Array(5).fill(54)), t0 + 5000)).toBeNull(); // too short
  });
  it('the synthetic race (wind 150°): the boats show it', async () => {
    const T0 = Date.parse('2026-12-08T15:00:00Z');
    const race = syntheticRace({ startTime: T0, windFrom: 150 });
    const clock = new ReplayClock(race.firstTime, race.lastTime, T0 + 60_000, { playing: false });
    const feed = new TrackingFeed(simSource('synthetic', race, clock));
    let wind: number | null = null;
    const seen: number[] = [];
    for (let i = 0; i < 600; i++) {
      clock.seek(T0 + 60_000 + i * 1000);
      await feed.tick();
      const est = windFromBoats(feed.snapshot(), wind);
      if (est != null) { wind = est; seen.push(est); }
    }
    expect(seen.length).toBeGreaterThan(100);
    const off = seen.map((w) => Math.abs(((w - 150 + 540) % 360) - 180));
    expect(Math.max(...off)).toBeLessThan(8);
  });
});

describe('the board on air', () => {
  it('refreshes the distances every 2 s and swaps places only when the change has held', () => {
    const sm = new BoardSmoother(2000, 2000);
    const AB = (a: number, b: number) => [row('A', a), row('B', b)].sort((x, y) => y.distance - x.distance).map((r, i) => ({ ...r, position: i + 1, gapMeters: 0 }));
    expect(sm.update(AB(500, 480), 0, 'r').rows.map((r) => r.actorId)).toEqual(['A', 'B']);
    expect(sm.update(AB(510, 490), 1000, 'r').rows[1].distance).toBe(480); // 1 s later: unchanged
    // B passes A at 2 s: not shown yet, A still first, B shows no gap
    let u = sm.update(AB(520, 530), 2000, 'r');
    expect(u.rows.map((r) => r.actorId)).toEqual(['A', 'B']);
    expect(u.rows[1].gapMeters).toBe(0);
    // A back in front at 4 s: nothing ever jumped
    u = sm.update(AB(560, 550), 4000, 'r');
    expect(u.moved).toEqual([]);
    // B passes again and stays ahead for 2 s: the swap shows, places 1 and 2 moved
    sm.update(AB(600, 610), 6000, 'r');
    u = sm.update(AB(640, 655), 8000, 'r');
    expect(u.rows.map((r) => r.actorId)).toEqual(['B', 'A']);
    expect(u.moved).toEqual([1, 2]);
    expect(u.rose).toEqual([1]);   // B came up into 1 (the board brings it in from below), A went down into 2
  });
  it('two boats swapping every refresh do not keep the rest of a big fleet out of order', () => {
    const sm = new BoardSmoother(2000, 2000), ids = 'ABCDEFGH'.split('');
    const board = (dist: Record<string, number>) => ids.map((x) => row(x, dist[x])).sort((x, y) => y.distance - x.distance).map((r, i, all) => ({ ...r, position: i + 1, gapMeters: all[0].distance - r.distance }));
    const start = Object.fromEntries(ids.map((x, i) => [x, 100 - i])), then = Object.fromEntries(ids.map((x, i) => [x, 200 + i * 10])); // the whole order turns round
    sm.update(board(start), 0, 'r');
    let u = sm.update(board(then), 2000, 'r');
    for (let t = 4000; t <= 10_000; t += 2000) u = sm.update(board({ ...then, G: 260 + (t % 4000 ? 15 : 0) }), t, 'r'); // G and H swap back and forth
    expect(u.rows.slice(2).map((r) => r.actorId)).toEqual(['F', 'E', 'D', 'C', 'B', 'A']);
  });

  it('while a pass is not shown yet, the boat that got ahead shows the gap of the one above it, never a smaller one', () => {
    const sm = new BoardSmoother(2000, 2000);
    const ABC = (a: number, b: number, c: number) => [row('A', a), row('B', b), row('C', c)].sort((x, y) => y.distance - x.distance).map((r, i, all) => ({ ...r, position: i + 1, gapMeters: all[0].distance - r.distance }));
    sm.update(ABC(500, 480, 470), 0, 'r');
    // C passes B at 2 s: still shown 3rd, at B's +12 m (it is at +8 m), not +8 m under +12 m
    const u = sm.update(ABC(600, 588, 592), 2000, 'r');
    expect(u.rows.map((r) => r.actorId)).toEqual(['A', 'B', 'C']);
    expect(u.rows.map((r) => r.gapMeters)).toEqual([0, 12, 12]);
    // the pass holds: it shows, with each boat's own gap
    const v = sm.update(ABC(640, 628, 632), 4000, 'r');
    expect(v.rows.map((r) => [r.actorId, r.gapMeters])).toEqual([['A', 0], ['C', 8], ['B', 12]]);
  });
  it('shows a finish at once', () => {
    const sm = new BoardSmoother();
    sm.update([row('A', 900, { position: 1 }), row('B', 890, { position: 2 })], 0, 'r');
    const u = sm.update([row('B', 1000, { position: 1, finished: true, finishTime: 'x' }), row('A', 990, { position: 2 })], 2000, 'r');
    expect(u.rows[0].actorId).toBe('B');
  });
});

describe('the ranking after the code', () => {
  it('sits one space after the code, however wide the code is', () => {
    const n = (s: string) => s.length - s.trimStart().length;
    expect(rankAfter('IND', '8')).toMatch(/^ +\[8\]$/);
    expect(n(rankAfter('OMN', '50'))).toBeGreaterThan(n(rankAfter('IND', '8')));
    // IND is 43 px wide at 24 px bold: about 15 spaces of 2.9 px, then the tag
    expect(n(rankAfter('IND', '8'))).toBe(16);
    expect(rankAfter('IND', '')).toBe('');
    expect(rankBefore('IND', '8')).toMatch(/^ +\[8\]$/);
  });
});

describe('the ranking after a full name', () => {
  it('sits one space (25 px) after the name, and never past a name GT shrinks to its field', () => {
    const n = (t: string) => t.length - t.trimStart().length;
    // INDIA in General Sans Bold 40 px ≈ 112.6 px, + 5.2 px space → 22.7 spaces of 5.2 px
    expect(n(rankAfterName('INDIA', '8', 400))).toBe(23);
    expect(n(rankAfterName('UNITED STATES VIRGIN ISLANDS', '8', 400))).toBe(Math.round((400 + 5.225) / 5.225));
  });
});

describe('the split times board grows a row per boat', () => {
  it('shows a strip per row and the rounded bottom under the last one only', () => {
    const snap: any = { splits: [], race: null, live: null, ranks: [], actors: [], course: null, phase: 'racing', now: 0, races: [], history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0 } };
    const f = marksFields(snap, { teams: new Map(), standing: [], pointsByPlace: [], groupLabel: '' });
    expect(f.get('SB 1.Source')).toBe('');
    expect(f.get('CAP 0.Source')).toBe('cap'); // no boat yet: the bottom right under the band
    expect(f.get('CAP 1.Source')).toBe('');
  });
  it('counts the marks of the course, not only the ones passed so far', () => {
    const sp = (rank: number) => ({ name: 'X', startNumber: String(rank), nationality: 'FRA', actorId: String(rank), rank, gap: 10, gapFormatted: '', time: '' });
    const splits = [{ id: 's', name: 'START', role: 'start', lap: 0, splits: [sp(1)] }, { id: 'm1', name: 'MARK 1', role: 'none', lap: 1, splits: [sp(1)] }, { id: 'g2', name: 'GATE 2', role: 'none', lap: 1, splits: [sp(1)] }];
    const obj = (id: string, role: string, order: number) => ({ id, name: id, order, type: '', role, lap: 1, elements: [] });
    const course = { objects: [obj('s', 'start', 1), obj('m1', 'none', 2), obj('g2', 'none', 3), obj('m3', 'none', 4), obj('f', 'finish', 5)] };
    const snap: any = { splits, race: null, live: null, ranks: [], actors: [], course, phase: 'racing', now: 0, races: [], history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0 } };
    expect(marksFields(snap, { teams: new Map(), standing: [], pointsByPlace: [], groupLabel: '' }).get('MARKNO.Text')).toBe('2/4');
  });
});

describe('race stats', () => {
  it('end each boat\'s track at its finish', () => {
    const t0 = Date.parse('2026-12-07T18:00:00Z');
    // 5 m/s due north for 200 s, finished after 100 s, then sailing on to the dock
    const track = Array.from({ length: 201 }, (_, i) => ({ id: '1', type: 1, time: new Date(t0 + i * 1000).toISOString(), lat: -22.9 + (i * 5) / 111_195, lng: -43.15, speed: 5, heading: 0 }));
    const ranks = parseRanks(JSON.stringify([{ id: '1', name: 'FRANCE', nationality: 'FRA', rank: 1, distance: 500, finish_time: new Date(t0 + 100_000).toISOString(), gap_last_data: '0' }]));
    const snap: any = { splits: [], race: { id: 'r', name: 'Race 1', startTime: new Date(t0).toISOString() }, live: null, ranks, actors: [], course: null, phase: 'finished', now: t0 + 200_000, races: [],
      history: { tracks: new Map([['1', track]]), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: t0 } };
    const f = statsFields(snap, { teams: new Map(), standing: [], pointsByPlace: [], groupLabel: '' });
    expect(f.get('TIME 1.Text')).toBe('0.50 km');
  });
});

describe('before the start and at the finish', () => {
  const t0 = Date.parse('2026-12-07T18:00:00Z');
  const ctx = { teams: new Map(), standing: [], pointsByPlace: [4, 3, 2, 1], groupLabel: '' };
  const snap = (now: number, phase: string, ranks: any[]): any => ({ splits: [], race: { id: 'r', name: 'Race 1 - Group C', startTime: new Date(t0).toISOString(), availableTime: '', endTime: '' }, live: null,
    ranks: parseRanks(JSON.stringify(ranks)), actors: [], course: null, phase, now, races: [], history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: NaN } });
  it('shows no gaps, speeds or stats while the boats wait in the start box', () => {
    const s = snap(t0 - 60_000, 'prestart', [
      { id: '1', name: 'FRANCE', nationality: 'FRA', rank: 1, distance: 0, speed_kn: 4, gap_last_data: '0', finish_time: '' },
      { id: '2', name: 'ITALY', nationality: 'ITA', rank: 2, distance: 0, speed_kn: 5, gap_last_data: '0', finish_time: '' },
    ]);
    const f = fieldsFor('trk_leader', s, ctx)!;
    expect([f.get('GAP 1.Text'), f.get('GAP 2.Text'), f.get('SPEED 2.Text')]).toEqual(['', '', '']);
    const st = statsFields(s, ctx);
    expect([st.get('T1 1.Text'), st.get('T2 1.Text'), st.get('TIME 1.Text')]).toEqual(['', '', '']);
  });
  it('keeps the race clock running after the first boat finishes, and stops it at the last boat\'s time', () => {
    const fra = { id: '1', name: 'FRANCE', nationality: 'FRA', rank: 1, distance: 8800, gap_last_data: '0', finish_time: new Date(t0 + 2113_000).toISOString() };
    const ita = { id: '2', name: 'ITALY', nationality: 'ITA', rank: 2, distance: 8600, gap_last_data: '0', finish_time: '' };
    expect(fieldsFor('trk_clock', snap(t0 + 2200_000, 'finishing', [fra, ita]), ctx)!.get('CLOCK.Text')).toBe('36:40');
    const done = { ...ita, finish_time: new Date(t0 + 2245_000).toISOString() };
    expect(fieldsFor('trk_clock', snap(t0 + 2400_000, 'finished', [fra, done]), ctx)!.get('CLOCK.Text')).toBe('37:25');
  });
  it('start counter: counts down on red, at the start turns green and counts up', () => {
    const at = (ms: number) => fieldsFor('trk_countdown', snap(t0 + ms, ms < 0 ? 'prestart' : 'racing', []), ctx)!;
    expect([at(-61_500).get('COUNTDOWN.Text'), at(-61_500).get('GO.Source')]).toEqual(['-01:02', '']);
    expect([at(-200).get('COUNTDOWN.Text'), at(-200).get('GO.Source')]).toEqual(['-00:01', '']);
    expect([at(0).get('COUNTDOWN.Text'), at(0).get('GO.Source')]).toEqual(['00:00', 'go']);
    expect([at(1_400).get('COUNTDOWN.Text'), at(65_000).get('COUNTDOWN.Text')]).toEqual(['00:01', '01:05']);
    expect(at(65_000).get('GO.Source')).toBe('go');
  });
});

describe('data delay', () => {
  it('shows the race as it was a few seconds ago, clock included', async () => {
    const T0 = Date.parse('2026-12-07T15:05:00Z');
    const race = syntheticRace({ startTime: T0 });
    const clock = new ReplayClock(race.firstTime, race.lastTime, T0 + 300_000, { playing: false });
    const feed = new TrackingFeed(simSource('synthetic', race, clock));
    feed.delayMs = 3000;
    for (let i = 0; i <= 5; i++) { clock.seek(T0 + 300_000 + i * 1000); await feed.tick(); }
    const late = feed.snapshot();
    feed.delayMs = 0;
    const now = feed.snapshot();
    expect(now.now - late.now).toBe(3000);
    expect(Date.parse(now.live!.time) - Date.parse(late.live!.time)).toBe(3000);
  });

  it('own tracking: the order shown is the one of the very moment on the clock', async () => {
    const T0 = Date.parse('2026-12-07T15:05:00Z');
    let now = T0 + 60_000;
    // the trackers send every 5 s: the order is always of a moment 5.3 s ago, and says so
    const frame = () => [{ time: new Date(now).toISOString(), shown: new Date(now - 5300).toISOString(), positions: [{ id: '1', type: 1, r: 1, d: (now - 5300 - T0) / 1000, lt: 1, lg: 1 }] }];
    const race = [{ id: '7', name: 'R', available_time: new Date(T0 - 600_000).toISOString(), start_time: new Date(T0).toISOString(), end_time: new Date(T0 + 3600_000).toISOString() }];
    const feed = new TrackingFeed({ kind: 'live', local: true, now: () => now, get: async (q) => ({ status: 200, ms: 0, text: JSON.stringify(q.data === 'races' ? race : q.data === 'live' ? frame() : []) }) });
    for (let i = 0; i < 40; i++) { now += 1000; await feed.tick(); }
    for (const [delay, off] of [[7000, 0.3], [12_000, 0.3], [30_000, 0.3], [2000, -3.3]]) { // too short a delay: the newest there is
      feed.delayMs = delay;
      const s = feed.snapshot();
      expect(s.now).toBe(now - delay);
      expect((s.now - Date.parse(s.live!.shown!)) / 1000).toBeCloseTo(off < 0 ? -off : off, 1);
    }
  });
});

describe('the texts on the graphics', () => {
  const ctx = (texts = {}) => ({ teams: new Map(), standing: [], pointsByPlace: [], groupLabel: '', texts });
  const snap: any = { splits: [], race: null, live: null, ranks: [], actors: [], course: null, phase: 'racing', now: 0, races: [], history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0 } };
  it('writes the header set in the tab into every title, and the place after it on the large boards', () => {
    for (const id of ['trk_leader', 'trk_countdown', 'trk_marks', 'trk_finish', 'trk_results', 'trk_chart']) {
      const g = fieldsFor(id, snap, ctx({ header: 'QUARTERFINALS', headerBig: '' }))!;
      expect((g.get('EVENT.Text') || g.get('EVENTH.Text'))!.trim()).toBe('QUARTERFINALS');
    }
    const f = fieldsFor('trk_finish', snap, ctx({ header: 'QUARTERFINALS', headerBig: '' }))!;
    const place = (f.get('LOCATION.Text') || f.get('LOCATIONH.Text'))!;
    expect(place.trim()).toBe('RIO DE JANEIRO, BRAZIL');
    // the place moved left by the difference of the headers' widths (QUARTERFINALS is narrower than SSL GOLD CUP 2026)
    const d = fieldsFor('trk_finish', snap, ctx())!;
    expect(d.get('EVENT.Text')).toBe('SSL GOLD CUP 2026');
    const pad = (m: Map<string, string>) => (m.get('LOCATION.Text') ? 0 : 0.5) + ((m.get('LOCATION.Text') || m.get('LOCATIONH.Text'))!.length - 'RIO DE JANEIRO, BRAZIL'.length);
    expect(pad(f)).toBeLessThan(pad(d));
  });
  it('keeps the defaults, takes a separate header for the large boards, and blanks a label cleared on purpose', () => {
    expect(fieldsFor('trk_leader', snap, ctx())!.get('EVENT.Text')).toBe('SSL GOLD CUP RIO 2026');
    const f = fieldsFor('trk_chart', snap, ctx({ header: 'QUARTERFINALS', headerBig: 'SSL GOLD CUP 2026', location: '' }))!;
    expect((f.get('EVENT.Text') || f.get('EVENTH.Text'))!.trim()).toBe('QUARTERFINALS');
    expect(f.get('LEVENT.Text')).toBe('SSL GOLD CUP 2026');
    expect(f.get('LOCATION.Text')).toBe('');
    expect(fieldsFor('trk_clock', snap, ctx({ raceTime: 'CZAS' }))!.get('STATUS.Text')).toMatch(/CZAS|START IN/);
    expect(fieldsFor('trk_finish', snap, ctx())!.get('LPTS.Text')).toBe('Points');
    expect(fieldsFor('trk_projected', snap, ctx())!.get('LPTS.Text')).toBe('Pts');
  });
  it('centres the large boards\' title line (bold text, a space, regular text) on the panel, whatever the texts', () => {
    // spaces before each text, a half one for its twin field (…H)
    const pad = (f: Map<string, string>, n: string) => { const v = f.get(`${n}.Text`) || f.get(`${n}H.Text`) || ''; return v.length - v.trimStart().length + (f.get(`${n}.Text`) ? 0 : 0.5); };
    const at = (group: string, race: string) => fieldsFor('trk_results', { ...snap, race: { id: 'r', name: race, startTime: '' } }, { ...ctx(), groupLabel: group } as any)!;
    const a = at('Group A', 'Race 2'), b = at('Group A', 'Race 12');
    expect((a.get('GROUP.Text') || a.get('GROUPH.Text'))!.trim()).toBe('GROUP A');
    expect((a.get('RACETITLE.Text') || a.get('RACETITLEH.Text'))!.trim()).toBe('Race 2');
    // a longer race title moves the whole line left by half its extra width (the "1" is 13 px: 0.7 space either way)
    expect(pad(a, 'GROUP') - pad(b, 'GROUP')).toBeGreaterThanOrEqual(0.5);
    expect(pad(a, 'GROUP') - pad(b, 'GROUP')).toBeLessThanOrEqual(1);
    // the race title one space after "GROUP A" (bold, 45 px: 50.4 spaces wide with the gap) on every board
    expect(pad(a, 'RACETITLE') - pad(a, 'GROUP')).toBeCloseTo(pad(b, 'RACETITLE') - pad(b, 'GROUP'), 0);
    // the line on the panel's middle: 960 px, from the field's left edge 322.25 px (spaces of 9.4 px)
    const q = 0.209 * 45, left = 322.25 + pad(a, 'GROUP') * q, right = 322.25 + pad(a, 'RACETITLE') * q + (0.621 + 0.525 + 0.506 + 0.547 + 0.209 + 0.495) * 45;
    expect(Math.abs((left + right) / 2 - 960)).toBeLessThan(5);
    // the chart: the event, then the group
    const c = fieldsFor('trk_chart', snap, { ...ctx(), groupLabel: 'Group B' } as any)!;
    expect(pad(c, 'GROUP')).toBeGreaterThan(pad(c, 'EVENT') + 30);
  });
  it('fills the sponsor bar of the large boards only, as wide as each board (results and stats the widest)', () => {
    const c = { ...ctx(), sponsorBar: (k: string) => `bar_${k}.png` };
    expect(fieldsFor('trk_results', snap, c)!.get('SPONSORS.Source')).toBe('bar_full.png');
    expect(fieldsFor('trk_stats', snap, c)!.get('SPONSORS.Source')).toBe('bar_full.png');
    expect(fieldsFor('trk_chart', snap, c)!.get('SPONSORS.Source')).toBe('bar_wide.png');
    expect(fieldsFor('trk_finish', snap, c)!.get('SPONSORS.Source')).toBe('bar_narrow.png');
    expect(fieldsFor('trk_leader', snap, c)!.has('SPONSORS.Source')).toBe(false);
  });
});

describe('the boards before GeoRacing has boats', () => {
  const snap: any = { splits: [], race: null, live: null, ranks: [], actors: [], course: null, phase: 'before', now: 0, races: [], history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0 } };
  const roster = [
    { teamId: 't1', code: 'BRN', name: 'Bahrain', flag: 'brn.png', ranking: '24' },
    { teamId: 't2', code: 'IND', name: 'India', flag: 'ind.png', ranking: '8' },
  ];
  const ctx: any = { teams: new Map(), standing: [{ teamId: 't2', points: 5 }, { teamId: 't1', points: 3 }], pointsByPlace: [4, 3], groupLabel: 'Group A', roster, rowBg: (kind: string, code: string) => `${kind}_${code}.png` };
  it('shows the group\'s teams from the dashboard, with nothing measured', () => {
    const f = fieldsFor('trk_leader', snap, ctx)!;
    expect(f.get('CODE 1.Text')).toBe('BRN');
    expect(f.get('FLAG 2.Source')).toBe('ind.png');
    expect(f.get('GAP 1.Text')).toBe('');
    expect(f.get('SPEED 1.Text')).toBe('');
    // projected points: the standing as it is, no race points for the group's own order
    expect(f.get('PTEAM 1.Text')).toBe('INDIA');
    expect(f.get('PROJ 1.Text')).toBe('5');
    expect(fieldsFor('trk_leader', snap, { ...ctx, standing: [] })!.get('PTEAM 2.Text')).toBe('INDIA'); // no results yet: the group at 0
    const fin = fieldsFor('trk_finish', snap, ctx)!;
    expect(fin.get('TEAM 2.Text')).toBe('INDIA');
    expect(fin.get('PTS 1.Text')).toBe('');
    expect(fieldsFor('trk_h2h', snap, ctx)!.get('GAP.Text')).toBe('');
  });
  it('colours every row of the large boards in its team\'s gradient, and clears the empty ones', () => {
    const f = fieldsFor('trk_results', snap, ctx)!;
    expect(f.get('ROWBG 1.Source')).toBe('results_BRN.png');
    expect(f.get('ROWBG 3.Source')).toBe('');
    expect(fieldsFor('trk_chart', snap, ctx)!.get('ROWBG 2.Source')).toBe('chart_IND.png');
    expect(fieldsFor('trk_finish', snap, ctx)!.get('ROWBG 1.Source')).toBe('finish_BRN.png');
    expect(fieldsFor('trk_leader', snap, ctx)!.get('ROWBG 1.Source')).toBe('small_BRN.png'); // the small boards too (rowGradients ROW_BARS small)
  });
});

describe('timing at mark: which mark', () => {
  const t0 = Date.parse('2026-12-07T18:00:00Z');
  const ctx = { teams: new Map(), standing: [], pointsByPlace: [], groupLabel: '' };
  const obj = (id: string, name: string, role: string, order: number) => ({ id, name, order, type: '', role, lap: 1, elements: [] });
  const course = { id: 'c', name: 'c', active: true, objects: [obj('s', 'START', 'start', 1), obj('m1', 'MARK 1', 'none', 2), obj('g2', 'GATE 2', 'none', 3), obj('f', 'FINISH', 'finish', 4)] };
  const sp = (no: string, rank: number, at: number) => ({ name: no, startNumber: no, nationality: no === '1' ? 'FRA' : 'ITA', actorId: no, rank, gap: rank * 10, gapFormatted: '', time: new Date(at).toISOString() });
  const ranks = parseRanks(JSON.stringify([
    { id: '1', name: 'FRANCE', nationality: 'FRA', start_number: '1', rank: 1, distance: 3000, gap_last_data: '0', finish_time: '' },
    { id: '2', name: 'ITALY', nationality: 'ITA', start_number: '2', rank: 2, distance: 2900, gap_last_data: '0', finish_time: '' },
  ]));
  const snap = (now: number, splits: any[]): any => ({ splits, race: { id: 'r', name: 'Race 1', startTime: new Date(t0).toISOString() }, live: null, ranks, actors: [], course, phase: 'racing', now, races: [],
    history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: t0 } });
  const start = { id: 's', name: 'START', role: 'start', lap: 0, splits: [sp('1', 1, t0), sp('2', 2, t0)] };
  const m1 = (who: string[], at: number) => ({ id: 'm1', name: 'MARK 1', role: 'none', lap: 1, splits: who.map((w, i) => sp(w, i + 1, at + i * 10_000)) });
  it('before the first mark: the board is on MARK 1, no rows yet', () => {
    const f = marksFields(snap(t0 + 300_000, [start]), ctx);
    expect([f.get('SPLIT.Text'), f.get('MARKNO.Text'), f.get('CODE 1.Text'), f.get('CAP 0.Source')]).toEqual(['SPLIT AT MARK 1', '1/3', '', 'cap']);
  });
  it('stays on the mark while the others round it, then moves to the next one', () => {
    const at = t0 + 400_000;
    expect(marksFields(snap(at + 30_000, [start, m1(['1'], at)]), ctx).get('MARK.Text')).toBe('MARK 1');
    expect(marksFields(snap(at + 240_000, [start, m1(['1'], at)]), ctx).get('MARK.Text')).toBe('GATE 2');
    expect(marksFields(snap(at + 30_000, [start, m1(['1', '2'], at)]), ctx).get('MARK.Text')).toBe('GATE 2');
  });
  it('timing at mark + projected points: each boat\'s group points if the race ended in the order of the mark, its own pieces', () => {
    const teams = new Map([['FRA', { teamId: 'tf', code: 'FRA', name: 'FRANCE', flag: '', ranking: '' }], ['ITA', { teamId: 'ti', code: 'ITA', name: 'ITALY', flag: '', ranking: '' }]]);
    const pctx: any = { teams, standing: [{ teamId: 'ti', points: 7, races: ['4', '3'] }, { teamId: 'tf', points: 6, races: ['3', '3'] }], pointsByPlace: [4, 3], groupLabel: '' };
    const at = t0 + 400_000;
    // ITA first at the mark (4) on 7, FRA second (3) on 6
    const f = fieldsFor('trk_marks_points', snap(at + 30_000, [start, m1(['2', '1'], at)]), { ...pctx, marksMark: 'm1' })!;
    expect([f.get('CODE 1.Text'), f.get('TOT 1.Text'), f.get('CODE 2.Text'), f.get('TOT 2.Text'), f.get('TOT 3.Text')]).toEqual(['ITA', '11', 'FRA', '9', '']);
    expect([f.get('SB 2.Source'), f.get('CAP 2.Source'), f.get('SB 3.Source')]).toEqual(['pstrip2', 'pcap', '']);
    // the plain board has no points
    expect(fieldsFor('trk_marks', snap(at + 30_000, [start, m1(['2', '1'], at)]), { ...pctx, marksMark: 'm1' })!.has('TOT 1.Text')).toBe(false);
  });
  it('shows any mark picked in the panel', () => {
    const f = marksFields(snap(t0 + 900_000, [start, m1(['1', '2'], t0 + 400_000)]), { ...ctx, marksMark: 'm1' });
    expect([f.get('SPLIT.Text'), f.get('MARKNO.Text'), f.get('CODE 2.Text')]).toEqual(['SPLIT AT MARK 1', '1/3', 'ITA']);
  });
});

describe('team gradients on the small boards', () => {
  it('every row of the leaderboards, projected results and timing at mark gets its team\'s row picture', () => {
    const t0 = Date.parse('2026-12-07T18:00:00Z');
    const ranks = parseRanks(JSON.stringify([
      { id: '1', name: 'FRANCE', nationality: 'FRA', start_number: '1', rank: 1, distance: 3000, gap_last_data: '0', finish_time: '' },
      { id: '2', name: 'ITALY', nationality: 'ITA', start_number: '2', rank: 2, distance: 2900, gap_last_data: '0', finish_time: '' },
    ]));
    const sp = (no: string, rank: number) => ({ name: no, startNumber: no, nationality: no === '1' ? 'FRA' : 'ITA', actorId: no, rank, gap: rank * 10, gapFormatted: '', time: new Date(t0 + 400_000).toISOString() });
    const snap: any = { splits: [{ id: 'm1', name: 'MARK 1', role: 'none', lap: 1, splits: [sp('1', 1), sp('2', 2)] }], race: { id: 'r', name: 'Race 1', startTime: new Date(t0).toISOString() }, live: null, ranks, actors: [], course: null, phase: 'racing', now: t0 + 500_000, races: [],
      history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: t0 } };
    const teams = new Map([['FRA', { teamId: 'tf', code: 'FRA', name: 'FRANCE', flag: '', ranking: '' }], ['ITA', { teamId: 'ti', code: 'ITA', name: 'ITALY', flag: '', ranking: '' }]]);
    const ctx: any = { teams, standing: [{ teamId: 'ti', points: 4 }, { teamId: 'tf', points: 2 }], pointsByPlace: [4, 3], groupLabel: '', rowBg: (kind: string, code: string, last?: boolean) => `${kind}:${code}${last ? ':last' : ''}` };
    const lead = fieldsFor('trk_points', snap, ctx)!;
    expect([lead.get('ROWBG 1.Source'), lead.get('ROWBG 2.Source'), lead.get('ROWBG 3.Source')]).toEqual(['small:FRA', 'small:ITA', '']);
    expect([lead.get('PROWBG 1.Source'), lead.get('PROWBG 2.Source')]).toEqual(['proj2:ITA', 'proj2:FRA']);
    // the same teams' bars for a 4-column title (projectedAs4 puts them in), never sent themselves
    expect(lead.get('~PROWBG4 1.Source')).toBe('proj4:ITA');
    expect(projectedAs4(lead).get('PROWBG 1.Source')).toBe('proj4:ITA');
    expect([...projectedAs4(lead).keys()].some((k) => k.startsWith('~'))).toBe(false);
    // race 1: the 2-column board (no 1-race title), the race being sailed in the second, white on the gradient
    expect([lead.get('PCOLS.Text'), lead.get('RH 1.Text'), lead.get('RH 2.Text'), lead.get('R2 1.Colour')]).toEqual(['2', '', 'R1', '#131823']);
    // the bars off for this graphic in the tab: its rows emptied
    const off = fieldsFor('trk_points', snap, { ...ctx, barsOn: (id: string) => id !== 'trk_points' })!;
    expect([off.get('ROWBG 1.Source'), off.get('PROWBG 1.Source')]).toEqual(['', '']);
    expect(fieldsFor('trk_marks', snap, { ...ctx, barsOn: (id: string) => id !== 'trk_points' })!.get('ROWBG 1.Source')).toBe('small:FRA');
    const m = marksFields(snap, ctx);
    expect([m.get('ROWBG 1.Source'), m.get('ROWBG 2.Source'), m.get('ROWBG 4.Source')]).toEqual(['small:FRA', 'small:ITA', '']);
    // the leaderboards' bars drawn solid as well (for the copy that wipes in on a change of places), never sent
    const solidCtx = { ...ctx, rowBg: (kind: string, code: string, last?: boolean, solid?: boolean) => `${kind}:${code}${solid ? ':solid' : ''}` };
    expect(fieldsFor('trk_leader', snap, solidCtx)!.get('~ROWBG 1.Solid')).toBe('small:FRA:solid');
  });
});

describe('projected results follow the races the group has sailed', () => {
  const t0 = Date.parse('2026-12-07T18:00:00Z');
  const ranks = parseRanks(JSON.stringify([
    { id: '1', name: 'FRANCE', nationality: 'FRA', start_number: '1', rank: 1, distance: 3000, gap_last_data: '0', finish_time: '' },
    { id: '2', name: 'ITALY', nationality: 'ITA', start_number: '2', rank: 2, distance: 2900, gap_last_data: '0', finish_time: '' },
  ]));
  // GeoRacing counts the event's races: its name says nothing about this group's
  const snap: any = { splits: [], race: { id: 'r', name: 'Race 7', startTime: new Date(t0).toISOString() }, live: null, ranks, actors: [], course: null, phase: 'racing', now: t0 + 500_000, races: [],
    history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: t0 } };
  const teams = new Map([['FRA', { teamId: 'tf', code: 'FRA', name: 'FRANCE', flag: '', ranking: '' }], ['ITA', { teamId: 'ti', code: 'ITA', name: 'ITALY', flag: '', ranking: '' }]]);
  const pad = (r: string[]) => [...r, ...Array(6 - r.length).fill('')];   // the results' columns run on empty
  const fields = (fra: string[], ita: string[]) => fieldsFor('trk_points', snap, { teams, pointsByPlace: [4, 3], groupLabel: '',
    standing: [{ teamId: 'ti', points: ita.reduce((a, v) => a + Number(v), 0), races: pad(ita) }, { teamId: 'tf', points: fra.reduce((a, v) => a + Number(v), 0), races: pad(fra) }] } as any)!;
  it('one race sailed: the 2-race board, race 2 on the pill with the points of the boats\' places now', () => {
    const f = fields(['3'], ['4']);
    expect([groupRaceNow([{ races: pad(['3']) }]), f.get('PCOLS.Text'), f.get('RH 1.Text'), f.get('RH 2.Text')]).toEqual([2, '2', 'R1', 'R2']);
    const row = (code: string) => [1, 2].find((k) => f.get(`PCODE ${k}.Text`) === code)!;
    expect([f.get(`R1 ${row('FRA')}.Text`), f.get(`R2 ${row('FRA')}.Text`), f.get(`R2 ${row('ITA')}.Text`)]).toEqual(['3', '4', '3']);
  });
  it('three races sailed: the 4-race board, race 4 on the pill', () => {
    const f = fields(['3', '4', '3'], ['4', '3', '4']);
    expect([f.get('PCOLS.Text'), f.get('RH 1.Text'), f.get('RH 4.Text')]).toEqual(['4', 'R1', 'R4']);
    const row = [1, 2].find((k) => f.get(`PCODE ${k}.Text`) === 'FRA')!;
    expect([f.get(`R3 ${row}.Text`), f.get(`R4 ${row}.Text`)]).toEqual(['3', '4']);
  });
});

describe('projected results: a title for race 2, 3 and 4, each with the races before it (Adam, 9 Dec)', () => {
  const t0 = Date.parse('2026-12-07T18:00:00Z');
  // ITA leads the race, FRA second
  const ranks = parseRanks(JSON.stringify([
    { id: '2', name: 'ITALY', nationality: 'ITA', start_number: '2', rank: 1, distance: 3000, gap_last_data: '0', finish_time: '' },
    { id: '1', name: 'FRANCE', nationality: 'FRA', start_number: '1', rank: 2, distance: 2900, gap_last_data: '0', finish_time: '' },
  ]));
  const snap: any = { splits: [], race: { id: 'r', name: 'Race 7', startTime: new Date(t0).toISOString() }, live: null, ranks, actors: [], course: null, phase: 'racing', now: t0 + 500_000, races: [],
    history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: t0 } };
  const teams = new Map([['FRA', { teamId: 'tf', code: 'FRA', name: 'FRANCE', flag: '', ranking: '' }], ['ITA', { teamId: 'ti', code: 'ITA', name: 'ITALY', flag: '', ranking: '' }]]);
  const pad = (r: string[]) => [...r, ...Array(6 - r.length).fill('')];
  // three races already in the results (a race played again afterwards): FRA 4, 4, 4 · ITA 3, 3, 3
  const standing = [{ teamId: 'tf', points: 12, races: pad(['4', '4', '4']) }, { teamId: 'ti', points: 9, races: pad(['3', '3', '3']) }];
  const ctx = (extra = {}) => ({ teams, pointsByPlace: [4, 3], groupLabel: '', standing, ...extra }) as any;
  const row = (f: Map<string, string>, code: string) => [1, 2].find((k) => f.get(`PCODE ${k}.Text`) === code)!;
  const cells = (f: Map<string, string>, code: string) => { const k = row(f, code); return [f.get(`PTS ${k}.Text`), f.get(`R1 ${k}.Text`), f.get(`R2 ${k}.Text`), f.get(`R3 ${k}.Text`), f.get(`R4 ${k}.Text`), f.get(`PROJ ${k}.Text`)]; };

  it('the race-2 title: race 1 from the results, race 2 live, the points of race 1 only', () => {
    const f = projectedVersion(fieldsFor('trk_projected', snap, ctx())!, 2);
    expect([f.get('PCOLS.Text'), f.get('RH 1.Text'), f.get('RH 2.Text')]).toEqual(['2', 'R1', 'R2']);
    expect(cells(f, 'FRA')).toEqual(['4', '4', '3', '', '', '7']);
    expect(cells(f, 'ITA')).toEqual(['3', '3', '4', '', '', '7']);
  });
  it('the race-3 title: races 1–2 from the results, race 3 live', () => {
    const f = projectedVersion(fieldsFor('trk_projected', snap, ctx())!, 3);
    expect([f.get('PCOLS.Text'), f.get('RH 3.Text')]).toEqual(['3', 'R3']);
    expect(cells(f, 'FRA')).toEqual(['8', '4', '4', '3', '', '11']);
    expect(cells(f, 'ITA')).toEqual(['6', '3', '3', '4', '', '10']);
  });
  it('the race-4 title: races 1–3 from the results, race 4 live', () => {
    const f = projectedVersion(fieldsFor('trk_projected', snap, ctx())!, 4);
    expect([f.get('PCOLS.Text'), f.get('RH 1.Text'), f.get('RH 4.Text')]).toEqual(['4', 'R1', 'R4']);
    expect(cells(f, 'FRA')).toEqual(['12', '4', '4', '4', '3', '15']);
    expect(cells(f, 'ITA')).toEqual(['9', '3', '3', '3', '4', '13']);
    expect([...f.keys()].some((k) => k.startsWith('~V'))).toBe(false);
  });
  it('the race picked in the panel decides the plain title and the points beside the distance board', () => {
    const f = fieldsFor('trk_projected', snap, ctx({ projRace: 2 }))!;
    expect([f.get('PCOLS.Text'), cells(f, 'FRA')]).toEqual(['2', ['4', '4', '3', '', '', '7']]);
    const d = fieldsFor('trk_points', snap, ctx({ projRace: 3 }))!;
    expect([d.get('TOT 1.Text'), d.get('TOT 2.Text')]).toEqual(['10', '11']);
  });
  it('the standing before a race: its own results only once later races are in, best first', () => {
    expect(standingBefore(standing, 2).map((t) => [t.teamId, t.points])).toEqual([['tf', 4], ['ti', 3]]);
    // the next race: the Results tab's points as they are (typed by hand too)
    const typed = [{ teamId: 'ti', points: 20, races: pad(['3']) }, { teamId: 'tf', points: 4, races: pad(['4']) }];
    expect(standingBefore(typed, 2).map((t) => [t.teamId, t.points])).toEqual([['ti', 20], ['tf', 4]]);
  });
});

describe('projected results as wide as the races so far', () => {
  it('race 2: R1 and R2 (the one being sailed) in their own columns; the 4-race title gets them moved to R3, R4', () => {
    const f = new Map([['PCOLS.Text', '2'], ['RH 1.Text', 'R1'], ['RH 2.Text', 'R2'], ['RH 3.Text', ''], ['RH 4.Text', ''],
      ['R1 1.Text', '4'], ['R2 1.Text', '3'], ['R3 1.Text', ''], ['R4 1.Text', ''], ['R2 1.Colour', '#131823'], ['PTS 1.Text', '4']]);
    const g = projectedAs4(f);
    expect([g.get('RH 1.Text'), g.get('RH 2.Text'), g.get('RH 3.Text'), g.get('RH 4.Text')]).toEqual(['', '', 'R1', 'R2']);
    expect([g.get('R1 1.Text'), g.get('R2 1.Text'), g.get('R3 1.Text'), g.get('R4 1.Text'), g.get('R4 1.Colour')]).toEqual(['', '', '4', '3', '#131823']);
    expect(g.get('PTS 1.Text')).toBe('4');
    expect(projectedCols(2)).toBe(2);
    expect(projectedCols(6)).toBe(4);
  });

  it('a race of this dashboard keeps its number after its result is stored', () => {
    const standing = [{ races: ['4', '', ''] }, { races: ['3', '', ''] }];
    expect(projectedRace({ standing: standing as any, raceNo: 1 })).toBe(1); // not counted twice as race 2
    expect(projectedRace({ standing: standing as any, raceNo: 1, projRace: 3 })).toBe(3); expect(projectedRace({ standing: standing as any })).toBe(2);
  });
});
