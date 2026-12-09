import { describe, expect, it } from 'vitest';
import { projectedStanding, tieA8 } from '../src/services/tracking/calc.js';
import { fieldsFor, standingBefore } from '../src/services/tracking/fields.js';
import { parseRanks } from '../src/services/tracking/parse.js';

describe('ties by RRS A8 (Adam, 9 Dec)', () => {
  it('the example: A and B on 18, A ahead on its best race score (8 against 6)', () => {
    // races 1–4 in the results, race 5 (double points) the race now: A 5th race 8, B 6, C 4, D 2
    const standing = standingBefore([
      { teamId: 'A', points: 10, races: ['4', '2', '2', '2', ''] }, { teamId: 'B', points: 12, races: ['4', '3', '1', '4', ''] },
      { teamId: 'C', points: 13, races: ['3', '3', '4', '3', ''] }, { teamId: 'D', points: 5, races: ['1', '1', '2', '1', ''] },
    ], 5);
    const p = projectedStanding(standing, ['A', 'B', 'C', 'D'], [8, 6, 4, 2]);
    expect(p.map((r) => [r.teamId, r.projected])).toEqual([['A', 18], ['B', 18], ['C', 17], ['D', 7]]);
  });
  it('A8.1 first, then A8.2 the last race backwards', () => {
    expect(tieA8([4, 2, 2, 2, 8], [4, 3, 1, 4, 6])).toBeLessThan(0);   // best 8 > 6
    expect(tieA8([4, 3, 1], [3, 4, 1])).toBeGreaterThan(0);            // same scores: the last race level, then race 2: 4 > 3 for b
    expect(tieA8([2, 2], [2, 2])).toBe(0);
  });
});

describe('POINTS + QUALIFIED: SF beside the points of the group\'s top two', () => {
  const t0 = Date.parse('2026-12-07T18:00:00Z');
  const boat = (id: string, code: string, rank: number, distance: number) => ({ id, name: code, nationality: code, start_number: id, rank, distance, gap_last_data: '0', finish_time: '' });
  const codes = ['FRA', 'ITA', 'GBR', 'ESP'];
  const teams = new Map(codes.map((c, i) => [String(i + 1), { teamId: `t${c}`, code: c, name: c, flag: '', ranking: '' }]));
  const snap: any = {
    splits: [], race: { id: 'r', name: 'Race 4', startTime: new Date(t0).toISOString() }, live: null, actors: [], course: null, phase: 'racing', now: t0 + 500_000, races: [],
    ranks: parseRanks(JSON.stringify(codes.map((c, i) => boat(String(i + 1), c, i + 1, 3000 - i * 100)))),
    history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: t0 },
  };
  it('the two best in the projection get SF, whatever their place in the race', () => {
    // before the race: ESP 12, GBR 11, ITA 5, FRA 2; race now FRA, ITA, GBR, ESP (4, 3, 2, 1) → ESP 13, GBR 13, ITA 8, FRA 6
    const standing = [{ teamId: 'tESP', points: 12, races: ['4', '4', '4'] }, { teamId: 'tGBR', points: 11, races: ['3', '4', '4'] },
      { teamId: 'tITA', points: 5, races: ['2', '2', '1'] }, { teamId: 'tFRA', points: 2, races: ['1', '0', '1'] }];
    const f = fieldsFor('trk_points_q', snap, { teams, standing, pointsByPlace: [4, 3, 2, 1], groupLabel: '', piecePath: (n: string) => `/p/${n}.png` } as any)!;
    const row = (c: string) => [1, 2, 3, 4].find((k) => f.get(`CODE ${k}.Text`) === c)!;
    expect(codes.map((c) => [c, f.get(`TOT ${row(c)}.Text`), f.get(`SF ${row(c)}.Text`), f.get(`SFBG ${row(c)}.Source`)])).toEqual([
      ['FRA', '6', '', ''], ['ITA', '8', '', ''], ['GBR', '13', 'SF', '/p/sfpill.png'], ['ESP', '13', 'SF', '/p/sfpill.png']]);
    // + POINTS itself has no SF
    expect(fieldsFor('trk_points', snap, { teams, standing, pointsByPlace: [4, 3, 2, 1], groupLabel: '' } as any)!.has('SF 1.Text')).toBe(false);
  });
});
