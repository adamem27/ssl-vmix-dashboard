import { describe, expect, it } from 'vitest';
import { BOAT_STATUS, withStatus } from '../src/services/tracking/calc.js';
import { fieldsFor } from '../src/services/tracking/fields.js';
import { parseRanks } from '../src/services/tracking/parse.js';

describe('a boat out of the race (DNF, RET, OCS…), set by hand (Adam, 9 Dec)', () => {
  const t0 = Date.parse('2026-12-07T18:00:00Z');
  const boat = (id: string, code: string, rank: number, distance: number, finish = '') =>
    ({ id, name: code, nationality: code, start_number: id, rank, distance, gap_last_data: '0', finish_time: finish });
  const teams = new Map([['1', 'FRA'], ['2', 'ITA'], ['3', 'GBR']].map(([id, c]) => [id, { teamId: `t${c}`, code: c, name: c, flag: '', ranking: '' }]));
  const ctx = (status?: Record<string, string>) => ({ teams, pointsByPlace: [4, 3, 2], groupLabel: '', standing: [], status }) as any;
  const racing: any = {
    splits: [], race: { id: 'r', name: 'Race 2', startTime: new Date(t0).toISOString() }, live: null, actors: [], course: null, phase: 'racing', now: t0 + 500_000, races: [],
    ranks: parseRanks(JSON.stringify([boat('1', 'FRA', 1, 3000), boat('2', 'ITA', 2, 2900), boat('3', 'GBR', 3, 2800)])),
    history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: t0 },
  };

  it('the list of what can happen', () => {
    expect(BOAT_STATUS.map((x) => x.code)).toEqual(['DNF', 'RET', 'DNS', 'DNC', 'OCS', 'UFD', 'BFD', 'NSC', 'DSQ', 'DNE']);
  });
  it('goes last, the others move up a place', () => {
    const rows = [{ actorId: 'a', position: 1 }, { actorId: 'b', position: 2 }, { actorId: 'c', position: 3 }] as any;
    expect(withStatus(rows, { a: 'OCS' }).map((r) => [r.actorId, r.position, r.status ?? ''])).toEqual([['b', 1, ''], ['c', 2, ''], ['a', 3, 'OCS']]);
    expect(withStatus(rows, {})).toBe(rows);
  });
  it('leaderboard: its code instead of the distance, no speed; projected: no points, the boats behind it score its place', () => {
    const f = fieldsFor('trk_points', racing, ctx({ '1': 'RET' }))!;
    expect([f.get('CODE 1.Text'), f.get('GAP 1.Text'), f.get('CODE 3.Text'), f.get('GAP 3.Text'), f.get('SPEED 3.Text')]).toEqual(['ITA', 'LEADER', 'FRA', 'RET', '']);
    const p = fieldsFor('trk_projected', racing, ctx({ '1': 'RET' }))!;
    const pts = (code: string) => { const k = [1, 2, 3].find((n) => p.get(`PCODE ${n}.Text`) === code)!; return p.get(`PROJ ${k}.Text`); };
    expect([pts('ITA'), pts('GBR'), pts('FRA')]).toEqual(['4', '3', '0']);
  });
  it('result + points and detailed results: the code instead of the time, 0 points, last', () => {
    const done: any = { ...racing, phase: 'finished',
      ranks: parseRanks(JSON.stringify([boat('1', 'FRA', 1, 3000, new Date(t0 + 600_000).toISOString()), boat('2', 'ITA', 2, 3000, new Date(t0 + 610_000).toISOString()), boat('3', 'GBR', 3, 2000)])) };
    const f = fieldsFor('trk_finish', done, ctx({ '1': 'DSQ', '3': 'DNF' }))!;
    expect([1, 2, 3].map((k) => [f.get(`CODE ${k}.Text`), f.get(`TIME ${k}.Text`), f.get(`PTS ${k}.Text`)])).toEqual([['ITA', '10:10', '4'], ['FRA', 'DSQ', '0'], ['GBR', 'DNF', '0']]);
    const r = fieldsFor('trk_results', done, ctx({ '3': 'DNF' }))!;
    expect([r.get('CODE 3.Text'), r.get('TIME 3.Text'), r.get('GAP 3.Text')]).toEqual(['GBR', 'DNF', '']);
  });
});
