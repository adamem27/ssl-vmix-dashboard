import { describe, expect, it } from 'vitest';
import { fieldsFor, knockoutTitle } from '../src/services/tracking/fields.js';
import { parseRanks } from '../src/services/tracking/parse.js';

// knockout races (Adam, 12 Dec): one semifinal race per group, the top two to the grand final, no points
const t0 = Date.parse('2026-12-12T18:00:00Z');
const codes = ['FRA', 'ITA', 'GBR', 'ESP'];
const teams = new Map(codes.map((c, i) => [String(i + 1), { teamId: `t${c}`, code: c, name: c, flag: '', ranking: '' }]));
const snap = (finished: boolean, n = 4): any => ({
  splits: [], race: { id: 'r', name: 'Race 1', startTime: new Date(t0).toISOString() }, live: null, actors: [], course: null,
  phase: finished ? 'finished' : 'racing', now: t0 + (finished ? 900_000 : 300_000), races: [],
  ranks: parseRanks(JSON.stringify(codes.slice(0, n).map((c, i) => ({ id: String(i + 1), name: c, nationality: c, start_number: String(i + 1), rank: i + 1, distance: 3000 - i * 100, gap_last_data: '0',
    finish_time: finished ? new Date(t0 + 600_000 + i * 10_000).toISOString() : '' })))),
  history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: t0 },
});
const ctx = (knockout?: object): any => ({ teams, standing: [], pointsByPlace: [4, 3, 2, 1], groupLabel: 'Group A', koPiece: (n: string) => `/k/${n}.png`, ...(knockout ? { knockout: { on: true, title: 'SEMIFINAL A', cut: 2, finalist: false, ...knockout } } : {}) });

describe('knockout races', () => {
  it('the title from the group: SF A → SEMIFINAL A, QF B → QUARTERFINAL B, others as named', () => {
    expect(knockoutTitle('SF A')).toBe('SEMIFINAL A');
    expect(knockoutTitle('qf-b')).toBe('QUARTERFINAL B');
    expect(knockoutTitle('Final')).toBe('FINAL');
    expect(knockoutTitle('Petit Final')).toBe('PETIT FINAL');
    expect(knockoutTitle('')).toBe('');
  });
  it('the small boards: the title alone in the header, no GROUP A · RACE 1', () => {
    const f = fieldsFor('trk_leader', snap(false), ctx({}))!;
    expect(['KTITLE', 'LGROUP', 'GROUPNO', 'LRACE', 'RACENO'].map((k) => f.get(`${k}.Text`))).toEqual(['SEMIFINAL A', '', '', '', '']);
    // a group race: no title, the header as before
    const g = fieldsFor('trk_leader', snap(false), ctx())!;
    expect(['KTITLE', 'LGROUP', 'GROUPNO', 'RACENO'].map((k) => g.get(`${k}.Text`))).toEqual(['', 'GROUP', 'A', '1']);
  });
  it('the cut line under the place set, once a boat is below it', () => {
    const f = fieldsFor('trk_leader', snap(false), ctx({ cut: 2 }))!;
    expect([1, 2, 3].map((k) => f.get(`CUT ${k}.Source`))).toEqual(['', '/k/cutsmall.png', '']);
    // the flash only while an animation plays it (Show control cutFlash): at rest the title has none
    expect([f.get('CUTGLOW 2.Source'), f.get('~GLOW 2')]).toEqual(['', '/k/glowsmall.png']);
    // two boats only: nothing below the line yet
    expect(fieldsFor('trk_leader', snap(false, 2), ctx({ cut: 2 }))!.get('CUT 2.Source')).toBe('');
    // the large boards have their own widths; the line works in group races too
    expect(fieldsFor('trk_results', snap(true), { ...ctx(), knockout: { on: false, title: '', cut: 1, finalist: false } })!.get('CUT 1.Source')).toBe('/k/cutresults.png');
    expect(fieldsFor('trk_leader', snap(false), ctx())!.get('CUT 2.Source')).toBe('');
  });
  it('FINALIST beside the places above the line, only while it is on', () => {
    const off = fieldsFor('trk_marks', snap(false), ctx({}))!;
    expect([1, 2, 3].map((k) => off.get(`FINT ${k}.Text`))).toEqual(['', '', '']);
    const on = fieldsFor('trk_leader', snap(false), ctx({ finalist: true }))!;
    expect([1, 2, 3].map((k) => [on.get(`FINT ${k}.Text`), on.get(`FINBG ${k}.Source`)])).toEqual([['FINALIST', '/k/finalist.png'], ['FINALIST', '/k/finalist.png'], ['', '']]);
    expect(fieldsFor('trk_leader', snap(false), ctx({ finalist: true, cut: 3 }))!.get('FINT 3.Text')).toBe('FINALIST');
  });
  it('the race result: times, GRAND FINAL for 1–2 and PETIT FINAL for 3–4, no points; the title alone, centred', () => {
    const f = fieldsFor('trk_finish', snap(true), ctx({}))!;
    expect([1, 2, 3, 4].map((k) => [f.get(`PTS ${k}.Text`), f.get(`KOD ${k}.Text`), f.get(`KOL ${k}.Text`), f.get(`KOBG ${k}.Source`)])).toEqual([
      ['', 'GRAND FINAL', '', '/k/kogrand.png'], ['', 'GRAND FINAL', '', '/k/kogrand.png'], ['', '', 'PETIT FINAL', '/k/kopetit.png'], ['', '', 'PETIT FINAL', '/k/kopetit.png']]);
    expect(f.get('LPTS.Text')).toBe('');
    expect(f.get('TIME 1.Text')).toMatch(/^\d+:\d\d/);
    // the times left of the pills (KTIME k), the header with them
    expect([f.get('KTIME 2.Text'), f.get('LKTIME.Text')]).toEqual([f.get('TIME 2.Text'), 'Time']);
    expect(f.get('GROUP.Text')!.trim()).toBe('SEMIFINAL A');
    expect(f.get('RACETITLE.Text')!.trim()).toBe('');
    // centred alone: pushed further right than when it shares the line with "Race 1"
    const g = fieldsFor('trk_finish', snap(true), ctx())!;
    expect(f.get('GROUP.Text')!.length - f.get('GROUP.Text')!.trimStart().length).toBeGreaterThan(g.get('GROUP.Text')!.length - g.get('GROUP.Text')!.trimStart().length);
    // a group race: points, no pills
    expect([g.get('PTS 1.Text'), g.get('KOD 1.Text'), g.get('KOBG 1.Source'), g.get('KTIME 1.Text')]).toEqual(['4', '', '', '']);
  });
  it('an own title wins over the group\'s', () => {
    expect(fieldsFor('trk_countdown', snap(false), ctx({ title: 'Semi-final 1' }))!.get('KTITLE.Text')).toBe('SEMI-FINAL 1');
  });
  it('the finals: medals for the first three home, no GRAND / PETIT FINAL labels (Adam, 13 Dec)', () => {
    const f = fieldsFor('trk_finish', snap(true), ctx({ cut: 0, labels: false, medals: true, title: 'GRAND FINAL' }))!;
    expect([1, 2, 3].map((k) => f.get(`MEDAL ${k}.Source`))).toEqual(['/k/medal1b.png', '/k/medal2b.png', '/k/medal3b.png']);
    expect([f.get('KOD 1.Text'), f.get('KOBG 1.Source'), f.get('KTIME 1.Text'), f.get('PTS 1.Text')]).toEqual(['', '', '', '']);
    expect(f.get('POS 1.Text')).toBe('1');
    // the small boards: only boats home
    expect(fieldsFor('trk_leader', snap(false), ctx({ medals: true }))!.get('MEDAL 1.Source')).toBe('');
    expect(fieldsFor('trk_leader', snap(true), ctx({ medals: true }))!.get('MEDAL 3.Source')).toBe('/k/medal3s.png');
    // off: none
    expect(fieldsFor('trk_finish', snap(true), ctx({}))!.get('MEDAL 1.Source')).toBe('');
  });
});
