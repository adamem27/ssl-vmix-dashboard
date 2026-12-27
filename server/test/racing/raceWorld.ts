// A race on the water with a stopped clock: boats and buoys with main and backup trackers, everything through the HTTP API
// the panel uses. Seconds count from the gun.
import { vi } from 'vitest';
import fs from 'node:fs';
import { setup } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { createTeam } from '../../src/services/teams.js';
import * as fleets from '../../src/services/fleets.js';
import * as m from '../../src/services/racing/manage.js';
import { Racing } from '../../src/services/racing/service.js';

export const T0 = Date.parse('2026-12-25T14:00:00Z'), M = 1 / 111_195;
/** North 500 m at 5 m/s and back: over the line at 4 s, round M1 at 104 s, home at 204 s. */
export const northAndBack = (sec: number) => (sec < 104 ? -20 + 5 * sec : 500 - 5 * (sec - 104));
const open: (() => Promise<void>)[] = [];
export async function closeWorlds() { for (const f of open.splice(0)) await f(); vi.useRealTimers(); }

export async function raceWorld(codes = ['ESP', 'FRA']) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0 - 60_000);
  const s = setup(async () => { throw new Error('no network'); }), teams = codes.map((c) => createTeam(s.db, { name: `Team ${c}`, code: c }));
  const setId = fleets.createSet(s.db, s.eventId, 'Final'), fleetId = fleets.createFleet(s.db, setId, 'Final');
  teams.forEach((t, i) => fleets.placeTeam(s.db, setId, { teamId: t, fleetId, position: i + 1 }));
  const mark = (name: string, x: number, y: number) => m.saveMark(s.db, s.eventId, { name, lat: y * M, lon: x * M }) as number;
  const pin = mark('Pin', -100, 0), boat = mark('Boat', 100, 0), m1 = mark('M1', 0, 500);
  const race = m.createRace(s.db, { fleetId, scheduledStart: T0 });
  m.setCourse(s.db, race, [{ kind: 'start_line', mark_a_id: pin, mark_b_id: boat, label: 'Start' }, { kind: 'mark', mark_a_id: m1, label: 'M1', circle_m: 30 }, { kind: 'finish_line', mark_a_id: pin, mark_b_id: boat, label: 'Finish' }]);
  const racing = new Racing(s.db, { trackPort: null, assetsDir: s.ctx.assetsDir }), app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync, racing } as never);
  await app.ready();
  const trackers = new Map<string, number>(), tr = (key: string) => { if (!trackers.has(key)) trackers.set(key, m.ensureTracker(s.db, key, { label: key })); return trackers.get(key)!; };
  open.push(async () => { racing.stop(); await app.close(); s.db.close(); fs.rmSync(s.dir, { recursive: true, force: true }); });
  /** the clock moves; the race is worked out from what has come in */
  const clock = (sec: number) => { vi.setSystemTime(T0 + sec * 1000); racing.live.invalidate(); };
  const api = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown) => { const r = await app.inject({ method, url, ...(body === undefined ? {} : { payload: body as object }) }); let b: any = r.body; try { b = JSON.parse(r.body); } catch { /* text */ } return { status: r.statusCode, body: b }; };
  return {
    ...s, teams, setId, fleetId, pin, boat, m1, race, racing, app, tr, clock, api,
    /** a tracker's positions for the seconds a to b, arriving now */
    send: (key: string, a: number, b: number, at: (sec: number) => [number, number], every = 1) => { const f = []; for (let t = a; t <= b; t += every) { const [x, y] = at(t); f.push({ t: T0 + t * 1000, lat: y * M, lon: x * M, sogKn: 9.7, cog: t < 104 ? 0 : 180 }); } return m.insertFixes(s.db, tr(key), f); },
    /** what the map shows at a second of the race */
    snap: (sec: number) => { clock(sec); return racing.live.snapshot(race)!; },
    of: (sec: number, code: string) => { clock(sec); return racing.live.snapshot(race)!.actors.find((a) => a.sail === code)!; },
  };
}
export const sail = (x = 0) => (t: number): [number, number] => [x, northAndBack(t)];
export const still = (x: number, y: number) => (): [number, number] => [x, y];
