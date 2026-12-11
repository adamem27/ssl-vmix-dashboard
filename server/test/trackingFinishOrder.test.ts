import { describe, expect, it } from 'vitest';
import { seedTeam, setup } from './helpers.js';
import { createSet, createFleet, placeTeam } from '../src/services/fleets.js';
import { setTrackingConfig, TrackingEngine } from '../src/services/tracking/engine.js';
import { marksTiming } from '../src/services/tracking/calc.js';

describe('the finish reordered BY HAND (Adam, 11 Dec: a photo finish put right did not reach TIMING AT MARK)', () => {
  it('moves the boats on the finish line\'s split times too, which GeoRacing keys by start number only', async () => {
    const s = setup();
    const teams = ['CAN', 'SWE', 'LTU', 'HUN'].map((c) => seedTeam(s.db, c, []).teamId);
    const setId = createSet(s.db, s.eventId, '1/8 Finals', 0, 4);
    const fleetId = createFleet(s.db, setId, 'Group C', 4);
    teams.forEach((teamId, i) => placeTeam(s.db, setId, { teamId, fleetId, position: i + 1 }));
    setTrackingConfig(s.db, { enabled: true, fleetId });
    const e = new TrackingEngine(s.ctx, { trackingLayer: 7, pushTracking: async (_id: string, f: Map<string, string>) => f.size });
    e.replay({ kind: 'synthetic', scenario: 'photo-finish', startInS: 0 } as any);
    for (let t = 60; t < 2600; t += 20) { e.control({ fromStartS: t }); await e.tick({ push: false }); }
    const atFinish = () => { const sn = e.feed.snapshot(); return marksTiming(sn.splits, { markId: sn.splits.find((m) => m.role === 'finish')!.id })!.rows.map((r) => r.nationality); };
    const card = () => e.correctionsView().marks[0].rows;
    const before = card().map((r) => r.code);
    expect(atFinish()).toEqual(before);
    e.correct({ action: 'manual', mark: 'finish' });
    e.correct({ action: 'up', mark: 'finish', boat: card()[1].key });
    const after = [before[1], before[0], ...before.slice(2)];
    expect(card().map((r) => r.code)).toEqual(after);
    expect(atFinish()).toEqual(after);
    // back to AUTO: GeoRacing's order again
    e.correct({ action: 'auto', mark: 'finish' });
    expect(atFinish()).toEqual(before);
  });
});
