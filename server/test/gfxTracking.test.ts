import { describe, expect, it } from 'vitest';
import { createFleet, createSet, placeTeam } from '../src/services/fleets.js';
import { GfxDataSource } from '../src/services/gfx/data.js';
import { setTrackingConfig, TrackingEngine } from '../src/services/tracking/engine.js';
import { clockText } from '../../web/src/gfx/render.js';
import { seedTeam, setup } from './helpers.js';

const SOURCES = [{ key: 'race', kind: 'sheet' as const, sheet: 'Tracking race' }, { key: 'rows', kind: 'sheet' as const, sheet: 'Tracking board', many: true }, { key: 'proj', kind: 'sheet' as const, sheet: 'Tracking projected', many: true }];

describe('the race in the HTML graphics', () => {
  it('gives the places, the gaps, the leg and the start of the race of TRACKING GFX, with its delay', async () => {
    const s = setup();
    const teams = ['CAN', 'SWE', 'LTU', 'HUN'].map((c) => seedTeam(s.db, c, []).teamId);
    const setId = createSet(s.db, s.eventId, '1/8 Finals', 0, 4), fleetId = createFleet(s.db, setId, 'Group C', 4);
    teams.forEach((teamId, i) => placeTeam(s.db, setId, { teamId, fleetId, position: i + 1 }));
    setTrackingConfig(s.db, { enabled: false, fleetId, delayS: 0 });
    const engine = new TrackingEngine(s.ctx, { trackingLayer: 7, pushTracking: async () => { throw new Error('nothing goes to vMix'); } });
    const data = new GfxDataSource(s.ctx);
    data.extra = () => engine.sheets();
    engine.replay({ kind: 'synthetic', startInS: 0 });
    await engine.tick({ push: false }); // the race is known from here on
    engine.control({ fromStartS: 300 });
    await engine.tick({ push: false });
    let d: any = await data.resolve(SOURCES, {});
    expect(d.rows.map((r: any) => r.Place)).toEqual(['1', '2', '3', '4']);
    expect(d.rows.map((r: any) => r.Code).sort()).toEqual(['CAN', 'HUN', 'LTU', 'SWE']);
    expect(d.rows[0].Gap).toBe('LEADER');
    expect(d.rows[1].Gap).toMatch(/^\+\d+ m$/);
    expect(d.race).toMatchObject({ Group: 'Group C', Phase: 'racing', 'Final time': '' });
    expect(Number(d.race.Leg)).toBeGreaterThan(0);
    expect(d.proj).toHaveLength(4);
    // the clock element counts by itself from the start, on this computer's clock
    const shown = () => clockText({ clock: 'race', target: d.race.Start } as any, Date.now(), 0);
    expect(shown()).toMatch(/^05:0[0-2]$/);
    // the delay of the graphics counts for the clock too
    setTrackingConfig(s.db, { enabled: false, fleetId, delayS: 10 });
    await engine.tick({ push: false });
    d = await data.resolve(SOURCES, {});
    expect(shown()).toMatch(/^04:5[0-3]$/);
    // in the editor's list with their columns, and gone with the module
    expect(data.catalog().filter((c) => c.name.startsWith('Tracking')).map((c) => c.columns.length > 5)).toEqual([true, true, true]);
    data.extra = () => [];
    expect((await data.resolve(SOURCES, {}) as any).rows).toEqual([]);
  });

  it('race clock: to the start with a minus, then the time since it', () => {
    const at = Date.parse('2026-12-29T12:00:00Z'), c = (ms: number) => clockText({ clock: 'race', target: '2026-12-29T12:00:00Z' } as any, at + ms, 0);
    expect([c(-299_500), c(-1), c(0), c(61_900), c(3_661_000)]).toEqual(['-05:00', '-00:01', '00:00', '01:01', '1:01:01']);
    expect(clockText({ clock: 'race', target: '' } as any, at, 0)).toBe('00:00');
  });
});
