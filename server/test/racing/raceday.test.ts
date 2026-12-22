import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { createTeam } from '../../src/services/teams.js';
import * as fleets from '../../src/services/fleets.js';
import { getResults } from '../../src/services/results.js';
import * as m from '../../src/services/racing/manage.js';
import { LiveRaces, raceState } from '../../src/services/racing/live.js';
import { raceDayTick, setAutoResults } from '../../src/services/racing/raceday.js';
import { SimRun, Simulator } from '../../src/services/racing/simulate.js';
import { startIngest } from '../../src/services/racing/ingest.js';
import { tile } from '../../src/services/racing/tiles.js';

const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach((f) => f()); });

function world() {
  const s = setup();
  const codes = ['ESP', 'FRA', 'CAN', 'LTU'];
  const teams = codes.map((c) => createTeam(s.db, { name: `Team ${c}`, code: c }));
  const setId = fleets.createSet(s.db, s.eventId, '1/32 Finals');
  const fleetId = fleets.createFleet(s.db, setId, 'R1 A');
  teams.forEach((t, i) => fleets.placeTeam(s.db, setId, { teamId: t, fleetId, position: i + 1 }));
  const live = new LiveRaces(s.db);
  cleanup.push(() => live.stop());
  return { ...s, codes, teams, setId, fleetId, live };
}

/** A whole race sailed by the simulator's boats, written at once. Gun at `start`. */
function sail(w: ReturnType<typeof world>, raceId: number, start: number) {
  const trackers = w.codes.map((c) => m.ensureTracker(w.db, `t-${c}`));
  const run = new SimRun({ lat: 40, lon: 3 }, 200, start, 2, trackers);
  const mark = (name: string, u: number, c: number) => { const p = run.toLatLon(u, c); return m.saveMark(w.db, w.eventId, { name, lat: p.lat, lon: p.lon }); };
  const pin = mark('Pin', 0, -60), boat = mark('Boat', 0, 60), m1 = mark('M1', 600, 0), gl = mark('GL', 90, -25), gr = mark('GR', 90, 25);
  m.setCourse(w.db, raceId, [
    { kind: 'start_line', mark_a_id: pin, mark_b_id: boat, label: 'Start' }, { kind: 'mark', mark_a_id: m1, label: 'M1' },
    { kind: 'gate', mark_a_id: gl, mark_b_id: gr, label: 'Gate' }, { kind: 'mark', mark_a_id: m1, label: 'M1' },
    { kind: 'finish_line', mark_a_id: pin, mark_b_id: boat, label: 'Finish' },
  ]);
  w.teams.forEach((t, i) => m.setBoat(w.db, raceId, t, { tracker1_id: trackers[i] }));
  const fixes = new Map<number, m.FixIn[]>(trackers.map((t) => [t, []]));
  let t = start - 60_000;
  for (; !run.over(t) && t < start + 3600_000; t += 1000) for (const x of run.step(t)) fixes.get(x.trackerId)!.push(x.fix);
  for (const [id, f] of fixes) m.insertFixes(w.db, id, f);
  return t;
}

describe('race day', () => {
  it('starts a scheduled race at its time, and finishes it with results when every boat is in', () => {
    const w = world();
    const raceId = m.createRace(w.db, { fleetId: w.fleetId });
    const start = Date.now() - 40 * 60_000;
    const end = sail(w, raceId, start);
    expect(end).toBeLessThan(start + 25 * 60_000);
    m.updateRace(w.db, raceId, { scheduled_start: start });
    setAutoResults(w.db, true);

    expect(raceDayTick(w.db, w.live, start - 1000)).toEqual([]);
    expect(raceDayTick(w.db, w.live, start + 1000)).toEqual([raceId]);
    expect(m.getRace(w.db, raceId)).toMatchObject({ status: 'started', actual_start: start });

    const snap = w.live.snapshot(raceId)!;
    expect(snap.actors.map((a) => [a.status, a.passed])).toEqual(Array(4).fill(['finished', 5]));
    expect(raceDayTick(w.db, w.live)).toEqual([raceId]);
    expect(m.getRace(w.db, raceId).status).toBe('finished');
    const pts = getResults(w.db, w.fleetId).rows.map((r) => r.races[0]).sort();
    expect(pts).toEqual(['1', '2', '3', '4']);

    // nobody leads for longer than the race lasted
    const an = w.live.analysis(raceId)!;
    const winner = snap.actors[0].elapsedS!;
    expect(an.boats.reduce((s, b) => s + b.totals.leadMs, 0) / 1000).toBeLessThanOrEqual(winner + 5);
  });

  it('leaves results alone unless switched on, and drops the old start after a recall', () => {
    const w = world();
    const raceId = m.createRace(w.db, { fleetId: w.fleetId });
    const start = Date.now() - 40 * 60_000;
    sail(w, raceId, start);
    m.updateRace(w.db, raceId, { actual_start: start, scheduled_start: start, status: 'started' });
    raceDayTick(w.db, w.live);
    expect(m.getRace(w.db, raceId)).toMatchObject({ status: 'finished', results_sent_at: null });

    const r2 = m.createRace(w.db, { fleetId: w.fleetId, scheduledStart: Date.now() - 1000 });
    m.updateRace(w.db, r2, { status: 'general_recall' });
    expect(m.getRace(w.db, r2)).toMatchObject({ actual_start: null, scheduled_start: null });
    expect(raceDayTick(w.db, w.live)).toEqual([]);
    expect(raceState(m.getRace(w.db, r2))).toBe('upcoming');
  });

  it('a race without a start time is upcoming, not live', () => {
    const w = world();
    expect(raceState(m.getRace(w.db, m.createRace(w.db, { fleetId: w.fleetId })))).toBe('upcoming');
  });

  it("a team's new tracker reaches its races that have not started, and no others", () => {
    const w = world();
    const over = m.createRace(w.db, { fleetId: w.fleetId });
    m.updateRace(w.db, over, { actual_start: Date.now() - 1000, status: 'started' });
    const next = m.createRace(w.db, { fleetId: w.fleetId });
    const tr = m.ensureTracker(w.db, 'imei-1');
    m.setTeamTracker(w.db, w.eventId, w.teams[0], 1, tr);
    const of = (race: number, team: string) => m.raceBoats(w.db, race).find((b) => b.team_id === team).tracker1_id;
    expect([of(next, w.teams[0]), of(over, w.teams[0])]).toEqual([tr, null]);
    // given to another team: it leaves the first one
    m.setTeamTracker(w.db, w.eventId, w.teams[1], 1, tr);
    expect([of(next, w.teams[0]), of(next, w.teams[1])]).toEqual([null, tr]);
  });

  it('a rehearsal is a live race of its own that never becomes the course of a real one', () => {
    const w = world();
    const sim = new Simulator(w.db);
    cleanup.push(() => sim.stop());
    const id = sim.start({ fleetId: w.fleetId, startInS: 60 });
    expect(m.getRace(w.db, id)).toMatchObject({ fleet_id: null, status: 'scheduled' });
    const snap = w.live.snapshot(id)!;
    expect(snap.actors.map((a) => a.sail).sort()).toEqual([...w.codes].sort());
    expect(snap.actors.every((a) => a.lat != null)).toBe(true);
    expect(m.coursePoints(w.db, m.createRace(w.db, { fleetId: w.fleetId }))).toEqual([]);
    expect(() => m.sendResults(w.db, w.live, id)).toThrow();
  });

  it('says when the tracker port is taken', async () => {
    const other = net.createServer();
    const port = await new Promise<number>((ok) => other.listen(0, '127.0.0.1', () => ok((other.address() as net.AddressInfo).port)));
    cleanup.push(() => other.close());
    const err = await new Promise<string>((ok) => {
      const ing = startIngest({ port, host: '127.0.0.1', sendSack: true, log: () => {}, onError: ok, onMessage: async () => {} });
      cleanup.push(() => ing.stop());
    });
    expect(err).toContain(String(port));
  });

  it('fetches a map tile once and refuses addresses that are no tile', async () => {
    let n = 0;
    const get = (async () => { n++; return new Response(new Uint8Array([1, 2, 3])); }) as unknown as typeof fetch;
    expect((await tile('light', 3, 1, 2, get))?.length).toBe(3);
    await tile('light', 3, 1, 2, get);
    expect(n).toBe(1);
    expect(await tile('light', 3, 9, 2, get)).toBeNull();
    expect(await tile('../x', 3, 1, 2, get)).toBeNull();
  });
});
