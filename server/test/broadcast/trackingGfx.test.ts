// TRACKING GFX over whole simulated races: every title, in every scenario, at the moments that matter, and what the
// boards must never show: broken numbers, a boat twice, a clock running backwards, points that do not add up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { studio, type Studio } from './studio.js';
import { BOAT_STATUS } from '../../src/services/tracking/calc.js';
import { TRACKING_GRAPHICS } from '../../src/services/tracking/fields.js';
import { setTrackingConfig } from '../../src/services/tracking/engine.js';
import { SCENARIOS } from '../../src/services/tracking/synthetic.js';

const secs = (v: string) => v.replace(/[^\d:]/g, '').split(':').reduce((a, b) => a * 60 + Number(b), 0);
const rowsOf = (f: Map<string, string>, field = 'CODE') => Array.from({ length: 9 }, (_, i) => f.get(`${field} ${i + 1}.Text`) ?? '').filter(Boolean);
async function at(s: Studio, scenario: string, t: number) {
  s.engine.replay({ kind: 'synthetic', startInS: 0, scenario: scenario as never, seed: 7 });
  await s.engine.tick({ push: false });
  s.engine.control({ fromStartS: t, play: false });
  for (let i = 0; i < 3; i++) await s.engine.tick({ push: false });
}

describe.each(SCENARIOS)('a %s race', (scenario) => {
  let s: Studio;
  beforeAll(async () => { s = studio(); });
  afterAll(async () => { await s.close(); });
  it.each([-600, -121, -60, -1, 0, 1, 59, 300, 900, 1500, 2100])('at %i s from the start every title is whole', async (t) => {
    await at(s, scenario, t);
    for (const g of TRACKING_GRAPHICS) {
      const f = s.engine.fields(g.id);
      if (!f) continue;
      for (const [k, v] of f) expect(typeof v === 'string' && !/undefined|NaN|Infinity|null|\[object/.test(v), `${g.id} ${k} = ${v}`).toBe(true);
      for (const set of [rowsOf(f), rowsOf(f, 'POS')]) expect(new Set(set).size, `${g.id}: twice in ${set}`).toBe(set.length);
    }
    const lead = s.engine.fields('trk_leader')!;
    expect(rowsOf(lead).sort()).toEqual(['BRA', 'ESP', 'GBR', 'ITA']);
    expect(rowsOf(lead, 'POS')).toEqual(['1', '2', '3', '4']);
    const prog = s.engine.fields('trk_progress')!;
    for (let n = 1; n <= 4; n++) { const p = Number(prog.get(`PCT ${n}.Text`)!.replace('%', '')); expect(p >= 0 && p <= 100, `PCT ${n} ${p}`).toBe(true); }
  });
  it('writes what the engine worked out into vMix, and nothing twice', async () => {
    await at(s, scenario, 400);
    await s.engine.tick();
    expect(s.engine.view().push.error).toBe('');
    expect(s.vmix.refused).toEqual([]);
    const code = s.engine.fields('trk_leader')!.get('CODE 1.Text');
    expect(s.vmix.value('ssl_trk_leader', 'CODE 1.Text')).toBe(code);
    s.vmix.calls.length = 0;
    await s.engine.tick();
    expect(s.vmix.calls.filter((c) => /SetText|SetImage/.test(c)).length).toBeLessThan(5);
  });
});

describe('through one race', () => {
  let s: Studio;
  beforeAll(async () => { s = studio(); });
  afterAll(async () => { await s.close(); });

  it('the start counter runs down to 00:00 and the race clock up from it, a second at a time', async () => {
    await at(s, 'normal', -65);
    let down = Infinity;
    for (let t = -65; t <= 0; t += 5) { s.engine.control({ fromStartS: t }); await s.engine.tick({ push: false }); const v = secs(s.engine.fields('trk_countdown')!.get('COUNTDOWN.Text')!); expect(v).toBeLessThanOrEqual(down); expect(Math.abs(v + t)).toBeLessThanOrEqual(1); down = v; }
    let up = -1;
    for (let t = 1; t < 200; t += 13) { s.engine.control({ fromStartS: t }); await s.engine.tick({ push: false }); const v = secs(s.engine.fields('trk_clock')!.get('CLOCK.Text')!); expect(v).toBeGreaterThan(up); expect(Math.abs(v - t)).toBeLessThanOrEqual(1); up = v; }
  });
  it('split times on the board only ever grow, with the first boat first', async () => {
    let most = 0;
    for (let t = 100; t <= 2400; t += 100) {
      s.engine.control({ fromStartS: t }); await s.engine.tick({ push: false });
      const f = s.engine.fields('trk_finish')!;
      const n = rowsOf(f).length; expect(n).toBeGreaterThanOrEqual(most); most = n;
      const times = Array.from({ length: n }, (_, i) => f.get(`TIME ${i + 1}.Text`)!).filter((x) => /^\d+:\d/.test(x)).map(secs);
      for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
    }
    expect(most).toBe(4);
  });
  it.each(BOAT_STATUS.map((x) => [x.code]))('a boat scored %s goes last on every board, and comes back', async (code) => {
    await at(s, 'normal', 700);
    s.engine.setStatus(s.engine.statusView().boats[0].actorId, ''); await s.engine.tick({ push: false }); // the board as it is now, not held
    const first = s.engine.fields('trk_leader')!.get('CODE 1.Text')!;
    const id = s.engine.statusView().boats.find((b) => b.code === first)!.actorId;
    s.engine.setStatus(id, code); await s.engine.tick({ push: false });
    for (const g of ['trk_leader', 'trk_names', 'trk_points']) { const f = s.engine.fields(g)!; expect(f.get('CODE 4.Text'), g).toBe(first); expect([...f.values()]).toContain(code); }
    s.engine.setStatus(id, ''); await s.engine.tick({ push: false });
    expect(s.engine.fields('trk_leader')!.get('CODE 1.Text')).toBe(first);
  });
  it.each([[1], [-11], [NaN], [Infinity]])('a penalty of %s points is refused', async (p) => { await at(s, 'normal', 300); const id = s.engine.statusView().boats[0].actorId; expect(() => s.engine.setPenalty(id, p)).toThrow(/Penalty/); });
  it('a status or a penalty for a boat not in the race is refused', async () => { await at(s, 'normal', 300); expect(() => s.engine.setStatus('nobody', 'DNF')).toThrow(/No such boat/); expect(() => s.engine.setPenalty('nobody', -1)).toThrow(/No such boat/); });
  it('a penalty takes its points off the projected total', async () => {
    await at(s, 'normal', 700);
    const total = () => { const f = s.engine.fields('trk_leader')!; return Number(f.get(`TOT ${rowsOf(f).indexOf('ESP') + 1}.Text`)); };
    const id = s.engine.statusView().boats.find((b) => b.code === 'ESP')!.actorId, was = total();
    s.engine.setPenalty(id, -2); await s.engine.tick({ push: false }); expect(total()).toBe(was - 2);
    s.engine.setPenalty(id, 0); await s.engine.tick({ push: false }); expect(total()).toBe(was);
  });
  it.each([[[1, 2]], [[2, 1]], [[1, 4]], [[3, 3]], [[7, 8]]])('head to head of places %j never breaks', async (pair) => { setTrackingConfig(s.db, { h2h: pair as [number, number] }); await at(s, 'normal', 500); const f = s.engine.fields('trk_h2h'); for (const v of f?.values() ?? []) expect(v).not.toMatch(/undefined|NaN/); setTrackingConfig(s.db, { h2h: [1, 2] }); });
  it.each([['windMode', 'course'], ['windMode', 'manual'], ['doublePoints', true], ['pointsByPlace', []], ['pointsByPlace', [10]], ['gradSmall', false], ['gradLarge', false], ['knockout', true], ['projRace', 5], ['boardRefreshS', 10], ['delayS', 5], ['layer', 2], ['raceId', '404'], ['fleetId', 'gone']])('with %s = %s every title is still whole', async (key, value) => {
    const before = s.engine.config;
    setTrackingConfig(s.db, { [key]: value } as never);
    await at(s, 'normal', 800);
    for (const g of TRACKING_GRAPHICS) for (const [k, v] of s.engine.fields(g.id) ?? []) expect(v, `${g.id} ${k}`).not.toMatch(/undefined|NaN|Infinity|null/);
    await s.engine.tick(); expect(s.engine.view().push.error).toBe('');
    setTrackingConfig(s.db, before);
  });
  it('vMix away: the preview goes on, the panel says it, and it writes again when vMix is back', async () => {
    await at(s, 'normal', 300); s.vmix.up = false; await s.engine.tick();
    expect(s.engine.view().push.error).toMatch(/vMix does not answer/); expect(rowsOf(s.engine.fields('trk_leader')!).length).toBe(4);
    s.vmix.up = true; await new Promise((r) => setTimeout(r, 600)); await s.engine.tick(); expect(s.engine.view().push.error).toBe('');
  });
  it.each([[{ kind: 'archive', dir: '../../etc' }], [{ kind: 'recording', dir: '..' }], [{ kind: 'archive', dir: 'no-such-race' }]])('a replay of %j is refused', (req) => { expect(() => s.engine.replay(req as never)).toThrow(); });
  it('two boats of the same country, or a country the dashboard does not have, still show', async () => {
    setTrackingConfig(s.db, { overrides: { 7000002: 'ESP', 7000003: 'XXX' } }); await at(s, 'normal', 400);
    for (const g of TRACKING_GRAPHICS) for (const [k, v] of s.engine.fields(g.id) ?? []) expect(v, `${g.id} ${k}`).not.toMatch(/undefined|NaN/);
    expect(rowsOf(s.engine.fields('trk_leader')!).length).toBe(4); setTrackingConfig(s.db, { overrides: {} });
  });
});
