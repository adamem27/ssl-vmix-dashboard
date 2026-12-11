import { describe, expect, it } from 'vitest';
import { seedTeam, setup } from './helpers.js';
import { createSet, createFleet, placeTeam } from '../src/services/fleets.js';
import { setTrackingConfig, TrackingEngine } from '../src/services/tracking/engine.js';

describe('the 2D tracking map (Adam, 11 Dec)', () => {
  it('gives the course, the boats with their tails, the wind and the angles, from a synthetic race', async () => {
    const s = setup();
    const teams = ['CAN', 'SWE', 'LTU', 'HUN'].map((c) => seedTeam(s.db, c, []).teamId);
    const setId = createSet(s.db, s.eventId, '1/8 Finals', 0, 4);
    const fleetId = createFleet(s.db, setId, 'Group C', 4);
    teams.forEach((teamId, i) => placeTeam(s.db, setId, { teamId, fleetId, position: i + 1 }));
    setTrackingConfig(s.db, { enabled: true, fleetId, windMode: 'manual', windDir: 150, tackUp: 45, tackDown: 30 });
    const engine = new TrackingEngine(s.ctx, { trackingLayer: 7, pushTracking: async (_id: string, f: Map<string, string>) => f.size });
    engine.replay({ kind: 'synthetic', startInS: 0 });
    for (let i = 0; i < 20; i++) { engine.control({ fromStartS: 120 + i * 5 }); await engine.tick({ push: false }); }
    const m = engine.mapView(60);
    expect(m.wind).toMatchObject({ dir: 150, mode: 'manual' });
    expect(m.tack).toEqual({ up: 45, down: 30 });
    expect(m.marks.length).toBeGreaterThanOrEqual(3);
    expect(m.marks.every((k) => k.points.length >= 1)).toBe(true);
    expect(m.marks.some((k) => k.approach === 'up')).toBe(true);
    expect(m.boats.length).toBe(4);
    expect(m.boats.map((b) => b.position)).toEqual([...m.boats.map((b) => b.position)].sort((a, b) => a - b));
    for (const b of m.boats) {
      expect(b.track.length).toBeGreaterThan(1);
      expect(b.track.every(([, , age]) => age <= 61)).toBe(true);
    }
    expect(m.leaderNext).toBeGreaterThanOrEqual(1);
    // the tracked marks' positions are kept (a rounded mark stays where it was rounded)
    expect(engine.feed.snapshot().history.marks?.get('9003')?.length).toBeGreaterThan(0);
  });
});
