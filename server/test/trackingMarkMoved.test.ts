import { describe, expect, it } from 'vitest';
import { destination } from '../src/services/tracking/geo.js';
import { courseMarkPositions, rawBoard } from '../src/services/tracking/fields.js';
import { parseRanks } from '../src/services/tracking/parse.js';

// a 1 km beat north to a tracked mark (e1), then back to a finish at the start; both boats rounded it and run home
const START = { lat: -22.92, lng: -43.16 };
const M1 = destination(START, 0, 1000);
const GONE = destination(M1, 90, 3000); // the buoy on its way back to port
const t0 = Date.parse('2026-12-11T18:00:00Z'), t1 = t0 + 400_000, now = t1 + 300_000;
const iso = (t: number) => new Date(t).toISOString();
const A = destination(M1, 180, 600); // ahead: 600 m down the run
const B = destination(destination(M1, 180, 300), 270, 250); // behind: 300 m down, off to the west

function snap(marksHistory: boolean): any {
  const sp = (id: string, rank: number, t: number) => ({ name: id, startNumber: id, nationality: id, actorId: '', rank, gap: 0, gapFormatted: '', time: iso(t) });
  const el = (id: string, p: { lat: number; lng: number } | null) => ({ id, name: id, lat: p ? p.lat : null, lng: p ? p.lng : null });
  return {
    race: { id: 'r', name: 'Race 1', startTime: iso(t0) }, phase: 'racing', now, races: [], actors: [{ id: 'A', name: 'A', nationality: 'AAA', startNumber: 'A' }, { id: 'B', name: 'B', nationality: 'BBB', startNumber: 'B' }],
    course: { objects: [
      { id: 's', name: 'START', order: 1, type: 'line', role: 'start', lap: 0, elements: [el('s1', START)] },
      { id: 'm1', name: 'MARK 1', order: 2, type: 'mark', role: 'none', lap: 1, elements: [el('e1', null)] },
      { id: 'f', name: 'FINISH', order: 3, type: 'line', role: 'finish', lap: 1, elements: [el('f1', START)] },
    ] },
    splits: [
      { id: 's', name: 'START', role: 'start', lap: 0, splits: [sp('A', 1, t0), sp('B', 2, t0)] },
      { id: 'm1', name: 'MARK 1', role: 'none', lap: 1, splits: [sp('A', 1, t1), sp('B', 2, t1 + 5000)] },
    ],
    ranks: parseRanks(JSON.stringify([{ id: 'A', name: 'A', nationality: 'AAA', start_number: 'A', rank: 1, distance: 0 }, { id: 'B', name: 'B', nationality: 'BBB', start_number: 'B', rank: 2, distance: 0 }])),
    live: { time: iso(now), positions: [
      { id: 'A', type: 1, rank: 1, distance: 0, lat: A.lat, lng: A.lng, speed: 5, heading: 180, gap: 0, gapDistance: 0, gapTime: 0, finishTime: '', lastDataTime: iso(now), quality: '' },
      { id: 'B', type: 1, rank: 2, distance: 0, lat: B.lat, lng: B.lng, speed: 5, heading: 180, gap: 0, gapDistance: 0, gapTime: 0, finishTime: '', lastDataTime: iso(now), quality: '' },
      { id: 'e1', type: 2, rank: 0, distance: 0, lat: GONE.lat, lng: GONE.lng, speed: 3, heading: 90, gap: 0, gapDistance: 0, gapTime: 0, finishTime: '', lastDataTime: iso(now), quality: '' },
    ] },
    history: { tracks: new Map(), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: t0,
      marks: marksHistory ? new Map([['e1', [{ id: 'e1', type: 2, time: iso(t0 - 60_000), lat: M1.lat, lng: M1.lng, speed: 0, heading: 0 }, { id: 'e1', type: 2, time: iso(t1 + 60_000), lat: GONE.lat, lng: GONE.lng, speed: 3, heading: 90 }]]]) : new Map() },
  };
}

describe('a mark taken away after the boats rounded it (Adam, 11 Dec: the change mark\'s buoy went back to port)', () => {
  it('stays where it was when the first boat rounded it, so the board keeps the right order', () => {
    const m = courseMarkPositions(snap(true))[1].pos!;
    expect(Math.abs(m.lat - M1.lat) + Math.abs(m.lng - M1.lng)).toBeLessThan(1e-6);
    expect(rawBoard(snap(true), { wind: null } as any).map((r) => r.actorId)).toEqual(['A', 'B']);
  });
  it('(without its history it follows the tracker, and the run measured from the buoy on its way home puts B ahead)', () => {
    expect(rawBoard(snap(false), { wind: null } as any).map((r) => r.actorId)).toEqual(['B', 'A']);
  });
  it('a boat whose start time is missing (no signal on the line) is not measured a leg behind', () => {
    const s = snap(true);
    s.splits[0].splits = s.splits[0].splits.filter((x: any) => x.startNumber !== 'A');
    expect(rawBoard(s, { wind: null } as any).map((r) => r.actorId)).toEqual(['A', 'B']);
  });
});
