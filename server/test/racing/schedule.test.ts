import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { createTeam } from '../../src/services/teams.js';
import * as fleets from '../../src/services/fleets.js';
import * as m from '../../src/services/racing/manage.js';

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); });
const HOUR = 3600_000;

async function world() {
  const s = setup(), now = Date.now();
  const teams = ['ESP', 'FRA'].map((c) => createTeam(s.db, { name: `Team ${c}`, code: c }));
  const setId = fleets.createSet(s.db, s.eventId, 'Final'), fleetId = fleets.createFleet(s.db, setId, 'Group A');
  teams.forEach((t, i) => fleets.placeTeam(s.db, setId, { teamId: t, fleetId, position: i + 1 }));
  const race = (start: number | null, tracker?: string, fixAt?: number) => {
    const id = m.createRace(s.db, { fleetId, scheduledStart: start });
    if (tracker) { const t = m.ensureTracker(s.db, tracker); m.setBoat(s.db, id, teams[0], { tracker1_id: t }); if (fixAt) m.insertFixes(s.db, t, [{ t: fixAt, lat: -22.9, lon: -43.17 }] as m.FixIn[]); }
    return id;
  };
  const app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync, password: 'regatta' });
  cleanup.push(() => app.close());
  const get = async (url: string) => (await app.inject({ url, headers: { authorization: 'Basic ' + Buffer.from('x:regatta').toString('base64') } })).json();
  return { ...s, app, race, get, now };
}

describe('events and their races for a program that plays them', () => {
  it('gives each race its state and says whether there is data', async () => {
    const w = await world();
    const sailed = w.race(w.now - 24 * HOUR, 'a', w.now - 24 * HOUR + 60_000), empty = w.race(w.now - 23 * HOUR, 'b', w.now - 2 * HOUR);
    const live = w.race(w.now - 60_000, 'c', w.now - 1000), silent = w.race(w.now + 60_000, 'd'), later = w.race(w.now + 24 * HOUR, 'c'), noTime = w.race(null);
    const s = await w.get('/api/racing/schedule');
    expect(s.races.map((r: any) => r.id)).toEqual([sailed, empty, live, silent, later, noTime]);
    expect(s.races.map((r: any) => [r.state, r.hasData, r.online])).toEqual([['replay', true, 0], ['replay', false, 0], ['live', true, 1], ['live', false, 0], ['upcoming', false, 1], ['upcoming', false, 0]]);
    expect(s.races[0]).toMatchObject({ stage: 'Final', group: 'Group A' });
    expect(s.races[0].boats[0]).toEqual({ code: 'ESP', name: 'Team ESP' });
  });

  it('lists every event, and another event can be asked for', async () => {
    const w = await world(); w.race(w.now - 60_000);
    w.db.prepare("INSERT INTO events (id, name, timezone, year, is_active, created_at, updated_at) VALUES ('ev2', 'Next Cup', 'Europe/Zurich', 2027, 0, '2099', '2099')").run();
    const l = await w.get('/api/racing/events');
    expect(l).toHaveLength(2); expect(l[0]).toMatchObject({ active: true, races: 1, live: 1 }); expect(l[1]).toMatchObject({ id: 'ev2', name: 'Next Cup', races: 0, from: null });
    expect(await w.get('/api/racing/schedule?event=ev2')).toMatchObject({ event: { id: 'ev2', timezone: 'Europe/Zurich' }, races: [] });
    expect((await w.app.inject({ url: '/api/racing/events' })).statusCode).toBe(401);
  });
});
