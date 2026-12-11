import { describe, expect, it } from 'vitest';
import { applyCorrections, correct, correctionMarks, FINISH } from '../src/services/tracking/corrections.js';
import { board } from '../src/services/tracking/fields.js';

const T0 = Date.parse('2026-12-09T18:00:00Z');
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const rank = (id: string, nat: string, finishS: number | null, r: number) => ({ id, name: nat, startNumber: id, nationality: nat, flagUrl: '', rank: r, distance: 0, speedMs: 0, speedKn: 0, heading: 0, lat: 0, lng: 0, finishTime: finishS == null ? '' : iso(finishS), gap: 0, gapLastData: 0 });
const split = (id: string, nat: string, r: number, gap: number, at: number) => ({ name: nat, startNumber: id, nationality: nat, actorId: id, rank: r, gap, gapFormatted: '', time: iso(at) });
// GeoRacing saw BRN finish 0.4 s before IND, and BRN round mark 1 just ahead of IND too; OMN still racing
const snap = (): any => ({
  now: T0 + 2000_000, races: [], race: { id: 'r1', name: 'Race 2', startTime: iso(0) }, phase: 'racing', actors: [], course: null, live: null,
  ranks: [rank('a', 'BRN', 1500, 1), rank('b', 'IND', 1500.4, 2), rank('c', 'OMN', null, 3)],
  splits: [
    { id: 'm1', name: 'MARK 1', role: 'none', lap: 1, splits: [split('a', 'BRN', 1, 400, 400), split('b', 'IND', 2, 1, 401), split('c', 'OMN', 3, 30, 430)] },
    { id: 'f', name: 'FINISH', role: 'finish', lap: 1, splits: [split('a', 'BRN', 1, 1500, 1500), split('b', 'IND', 2, 0.4, 1500.4)] },
  ],
  dataAgeS: 0, lastError: '', requests: 0, history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0 },
});
const order = (s: any) => board(s, { staleAfterS: 30 } as any).filter((r) => r.finished).map((r) => r.nationality);

describe('split and finish times put right by hand', () => {
  it('AUTO: GeoRacing as it is; the card lists the finish first, then the marks passed', () => {
    const s = snap();
    expect(applyCorrections(s, undefined)).toBe(s);
    const marks = correctionMarks(s, undefined);
    expect(marks.map((m) => [m.key, m.manual, m.rows.map((r) => r.code).join(' ')])).toEqual([[FINISH, false, 'BRN IND'], ['m1', false, 'BRN IND OMN']]);
    expect(marks[0].rows.map((r) => [r.raceS, r.gapS])).toEqual([[1500, null], [1500.4, expect.closeTo(0.4, 5)]]);
  });

  it('▲ on the finish swaps the two boats\' times: the order on every board put right, the gap kept', () => {
    const s = snap();
    let c = correct({}, correctionMarks(s, {}), { action: 'manual', mark: FINISH });
    expect(c).toEqual({ [FINISH]: {} });
    c = correct(c, correctionMarks(applyCorrections(s, c), c), { action: 'up', mark: FINISH, boat: 'b' });
    const fixed = applyCorrections(s, c);
    expect(order(fixed)).toEqual(['IND', 'BRN']);
    const fin = correctionMarks(fixed, c)[0];
    expect(fin.rows.map((r) => [r.code, r.raceS])).toEqual([['IND', 1500], ['BRN', 1500.4]]);
    expect(fin.manual).toBe(true);
    // the finish split mark follows the same offsets
    expect(fixed.splits[1].splits.map((x: any) => [x.nationality, x.rank, Math.round(x.gap * 10) / 10])).toEqual([['IND', 1, 1500], ['BRN', 2, 0.4]]);
    // the boat still racing and the other marks untouched
    expect(fixed.splits[0]).toBe(s.splits[0]);
    // ▼ on IND swaps them back: no offsets left
    c = correct(c, correctionMarks(fixed, c), { action: 'down', mark: FINISH, boat: 'b' });
    expect(c).toEqual({ [FINISH]: {} });
    expect(order(applyCorrections(s, c))).toEqual(['BRN', 'IND']);
  });

  it('±1 s moves one boat\'s time; at a mark the ranks and gaps follow', () => {
    const s = snap();
    let c = correct({}, correctionMarks(s, {}), { action: 'nudge', mark: 'm1', boat: 'a', seconds: 1 });
    c = correct(c, correctionMarks(applyCorrections(s, c), c), { action: 'nudge', mark: 'm1', boat: 'a', seconds: 1 });
    expect(c).toEqual({ m1: { a: 2000 } });
    const m1 = applyCorrections(s, c).splits[0];
    expect(m1.splits.map((x: any) => [x.nationality, x.rank, x.gap])).toEqual([['IND', 1, 401], ['BRN', 2, 1], ['OMN', 3, 29]]);
    expect(m1.splits[1].time).toBe(iso(402));
    // AUTO again: the offsets of that mark gone
    expect(correct(c, [], { action: 'auto', mark: 'm1' })).toEqual({});
  });

  it('a boat that crosses later still comes in from GeoRacing by itself', () => {
    const s = snap();
    const c = { [FINISH]: { b: -800 } };
    s.ranks[2] = rank('c', 'OMN', 1530, 3);
    expect(order(applyCorrections(s, c))).toEqual(['IND', 'BRN', 'OMN']);
  });
});

describe('split and finish times set by hand (Adam, 11 Dec: a tracker missed the mark)', () => {
  const actor = (id: string, nat: string) => ({ id, name: nat, shortName: nat, startNumber: id, nationality: nat, color: '', active: true });
  const withActors = () => { const s = snap(); s.actors = [actor('a', 'BRN'), actor('b', 'IND'), actor('c', 'OMN'), actor('d', 'KUW')]; return s; };
  it('only on a mark BY HAND', () => {
    const s = withActors();
    expect(() => correct({}, correctionMarks(s, {}), { action: 'set', mark: 'm1', boat: 'd', how: 'last' })).toThrow(/BY HAND/);
  });
  it('the card lists the boats with no time there; last / first / a typed time put one in, in its place', () => {
    const s = withActors();
    const m1 = () => correctionMarks(applyCorrections(s, c), c).find((m) => m.key === 'm1')!;
    let c = correct({}, correctionMarks(s, {}), { action: 'manual', mark: 'm1' });
    expect(m1().missing.map((b) => b.code)).toEqual(['KUW']);
    c = correct(c, correctionMarks(applyCorrections(s, c), c), { action: 'set', mark: 'm1', boat: 'd', how: 'last' });
    expect(m1().rows.map((r) => [r.code, r.raceS, r.set])).toEqual([['BRN', 400, false], ['IND', 401, false], ['OMN', 430, false], ['KUW', 430, true]]);
    expect(m1().missing).toEqual([]);
    const k = applyCorrections(s, c).splits[0].splits.find((x: any) => x.nationality === 'KUW')!;
    expect([k.rank, k.time, k.actorId]).toEqual([4, iso(430), 'd']);
    c = correct(c, correctionMarks(applyCorrections(s, c), c), { action: 'set', mark: 'm1', boat: 'd', how: 'time', seconds: 405.5 });
    expect(m1().rows.map((r) => r.code)).toEqual(['BRN', 'IND', 'KUW', 'OMN']);
    // a boat GeoRacing has a time for: the one set by hand stands instead
    c = correct(c, correctionMarks(applyCorrections(s, c), c), { action: 'set', mark: 'm1', boat: 'c', how: 'first' });
    expect(m1().rows.map((r) => [r.code, r.raceS])).toEqual([['BRN', 400], ['OMN', 400], ['IND', 401], ['KUW', 405.5]]);
    // cleared: GeoRacing's again, and KUW back among the missing
    c = correct(c, correctionMarks(applyCorrections(s, c), c), { action: 'clear', mark: 'm1', boat: 'c' });
    c = correct(c, correctionMarks(applyCorrections(s, c), c), { action: 'clear', mark: 'm1', boat: 'd' });
    expect(c).toEqual({ m1: {} });
    expect(m1().missing.map((b) => b.code)).toEqual(['KUW']);
  });
  it('a finish set by hand finishes the boat on every board', () => {
    const s = withActors();
    let c = correct({}, correctionMarks(s, {}), { action: 'manual', mark: FINISH });
    expect(correctionMarks(s, c)[0].missing.map((b) => b.code)).toEqual(['OMN', 'KUW']);
    c = correct(c, correctionMarks(applyCorrections(s, c), c), { action: 'set', mark: FINISH, boat: 'c', how: 'time', seconds: 1520 });
    expect(order(applyCorrections(s, c))).toEqual(['BRN', 'IND', 'OMN']);
  });
});

describe('split times shown by their own time when the graphics run late (delay)', async () => {
  const { splitsUntil } = await import('../src/services/tracking/feed.js');
  it('a split that has come shows once the delayed clock reaches its time, not a delay after it came', () => {
    const newest = snap().splits;   // MARK 1: BRN at 400 s, IND 401 s, OMN 430 s
    const then = [{ ...newest[0], splits: [] }];   // nothing had come by the delayed time
    const at = (s: number) => splitsUntil(newest, then, T0 + s * 1000)[0].splits.map((x: any) => x.nationality);
    expect(at(399)).toEqual([]);
    expect(at(400)).toEqual(['BRN']);
    expect(at(429)).toEqual(['BRN', 'IND']);
    expect(at(431)).toEqual(['BRN', 'IND', 'OMN']);
    // all there: the mark as it is
    expect(splitsUntil(newest, then, T0 + 2000_000)[0]).toBe(newest[0]);
    // no readable time: as it was at the delayed time
    const odd = [{ ...newest[0], splits: [{ ...newest[0].splits[0], time: '' }] }];
    expect(splitsUntil(odd, then, T0)[0].splits).toEqual([]);
    expect(splitsUntil(odd, odd, T0)[0].splits.length).toBe(1);
  });
});
