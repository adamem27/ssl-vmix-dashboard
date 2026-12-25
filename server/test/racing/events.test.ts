import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { createTeam } from '../../src/services/teams.js';
import * as fleets from '../../src/services/fleets.js';
import * as ev from '../../src/services/racing/events.js';
import { LiveRaces } from '../../src/services/racing/live.js';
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
  return { ...s, app, race, get, now, fleetId };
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
    expect(l).toHaveLength(2); expect(l[1]).toMatchObject({ active: true, races: 1, live: 1 }); expect(l[0]).toMatchObject({ id: 'ev2', name: 'Next Cup', races: 0, from: null });
    expect(await w.get('/api/racing/schedule?event=ev2')).toMatchObject({ event: { id: 'ev2', timezone: 'Europe/Zurich' }, races: [] });
    expect((await w.app.inject({ url: '/api/racing/events' })).statusCode).toBe(401);
  });

  it('adds, changes, switches and removes events; nothing with races is lost', async () => {
    const w = await world(); const race = w.race(w.now - 60_000);
    expect(() => ev.createEvent(w.db, { name: ' ' })).toThrow('Name'); expect(() => ev.createEvent(w.db, { name: 'x', startsOn: '2027-02-31' })).toThrow('date'); expect(() => ev.createEvent(w.db, { name: 'x', days: 0 })).toThrow('Days');
    const id = ev.createEvent(w.db, { name: 'Next Cup', timezone: 'America/Sao_Paulo', startsOn: '2027-03-01', days: 5 });
    expect(ev.eventList(w.db)[0]).toMatchObject({ id, year: 2027, startsOn: '2027-03-01', days: 5, active: false, empty: true });
    ev.updateEvent(w.db, id, { days: 6 }); expect(ev.eventList(w.db)[0]).toMatchObject({ name: 'Next Cup', days: 6 });
    m.updateRace(w.db, race, { status: 'started', actual_start: w.now - 60_000 }); expect(() => ev.setCurrentEvent(w.db, id)).toThrow('under way');
    m.updateRace(w.db, race, { status: 'finished' }); ev.setCurrentEvent(w.db, id);
    expect(ev.eventList(w.db).filter((e) => e.active).map((e) => e.id)).toEqual([id]);
    expect(() => ev.deleteEvent(w.db, id)).toThrow('current'); expect(() => ev.deleteEvent(w.db, w.eventId)).toThrow('races');
    // a race planned for a group goes to the group's event, not to the current one
    const [a, b] = m.planRaces(w.db, [{ fleetId: w.fleetId, scheduledStart: w.now + HOUR }, { fleetId: w.fleetId, scheduledStart: w.now + 2 * HOUR }]);
    expect([m.getRace(w.db, a).event_id, m.getRace(w.db, b).race_no - m.getRace(w.db, a).race_no]).toEqual([w.eventId, 1]);
    const n = ev.eventList(w.db).find((e) => e.id === w.eventId)!.races; expect(() => m.planRaces(w.db, [{ fleetId: w.fleetId, scheduledStart: null }, { fleetId: 'none', scheduledStart: null }])).toThrow(); expect(ev.eventList(w.db).find((e) => e.id === w.eventId)!.races).toBe(n);
  });

  it('a buoy with another tracker the next morning stays where it was in the races before', async () => {
    const w = await world(), yesterday = w.now - 24 * HOUR, old = w.race(yesterday, 'boat', yesterday), today = w.race(w.now + 60_000);
    const [t1, t2] = ['buoy1', 'buoy2'].map((k) => m.ensureTracker(w.db, k));
    m.insertFixes(w.db, t1, [{ t: yesterday, lat: -22.9, lon: -43.1 }]); m.insertFixes(w.db, t2, [{ t: yesterday, lat: 10, lon: 10 }, { t: w.now, lat: -22.95, lon: -43.15 }]);
    const buoy = m.saveMark(w.db, w.eventId, { name: 'M1', tracker1_id: t1 }), bare = m.saveMark(w.db, w.eventId, { name: 'M2' });
    for (const r of [old, today]) m.setCourse(w.db, r, [{ kind: 'mark', mark_a_id: buoy, label: 'M1' }, { kind: 'mark', mark_a_id: bare, label: 'M2' }]);
    m.saveMark(w.db, w.eventId, { id: buoy, tracker1_id: t2 }); m.saveMark(w.db, w.eventId, { id: bare, lat: 1, lon: 2 });
    const kept = w.db.prepare('SELECT race_id, mark_id, tracker1_id FROM trk_race_marks').all(); expect(kept).toEqual([{ race_id: old, mark_id: buoy, tracker1_id: t1 }]); // a buoy that had nothing gets the late answer
    const course = (id: number) => new LiveRaces(w.db).snapshot(id)!.course.map((c: any) => [c.a?.lat, c.a?.lon].map((x) => Math.round(x * 100) / 100));
    expect(course(old)).toEqual([[-22.9, -43.1], [1, 2]]); expect(course(today)[0]).toEqual([-22.95, -43.15]);
  });
});
