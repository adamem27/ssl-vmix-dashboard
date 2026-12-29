import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { getResults, saveResults, sortResults } from '../../src/services/results.js';
import { projectRace, type FieldContext } from '../../src/services/tracking/fields.js';
import * as ev from '../../src/services/racing/events.js';
import { lowPoints, tieLow } from '../../src/services/racing/formats.js';
import { LiveRaces } from '../../src/services/racing/live.js';
import { feedHttp } from '../../src/services/racing/feed3d.js';
import * as m from '../../src/services/racing/manage.js';
import * as st from '../../src/services/racing/setup.js';

const lives: LiveRaces[] = [];
afterEach(() => { lives.splice(0).forEach((l) => l.stop()); });
const SAILS = ['PLA', 'SLE', 'ALK', 'NWB', 'TRI', 'PAP', 'ALP', 'PRO', 'CRI', 'VAY', 'ALE', 'GLA', 'TEA', 'CAB', 'KAT', 'VUD'];

function world(kind: ev.EventIn = { classId: 'tp52', format: 'fleet', scoring: 'tp52' }) {
  const s = setup(), live = new LiveRaces(s.db); lives.push(live);
  const id = ev.createEvent(s.db, { name: 'Test Week', startsOn: '2027-06-01', ...kind });
  return { ...s, id, live, view: (e = id) => m.overview(s.db, live, e) };
}
const enter = (w: ReturnType<typeof world>, codes = SAILS) => st.addParticipants(w.db, w.id, { teams: codes.map((c) => ({ code: c, name: `Boat ${c}` })) });

describe('boat class, format and scoring of an event', () => {
  it('leaves events without a choice as they were: SSL47, groups, most points win', () => {
    const w = world({});
    for (const id of [w.eventId, w.id]) expect(w.view(id).event).toMatchObject({ boatClass: { id: 'ssl47', name: 'SSL47' }, format: 'groups', scoring: 'places' });
    enter(w, ['ARG', 'BRA']); expect(w.view().stages).toEqual([]);
    st.createStage(w.db, w.id, { name: 'Final', groups: 1, size: 4, fill: 'code' });
    const g = w.view().stages[0].groups[0].id, [a, b] = w.view().teams.map((t) => t.id);
    saveResults(w.db, g, { races: 1, rows: [{ teamId: a, races: ['1'] }, { teamId: b, races: ['4'] }] }); sortResults(w.db, g);
    expect(getResults(w.db, g)).toMatchObject({ low: false, rows: [{ teamId: b }, { teamId: a }] });
  });

  it('takes a class of its own, and refuses what it does not know', () => {
    const w = world({ classId: 'motorboat', className: 'Class 3', classLengthM: 9.5, format: 'fleet', scoring: 'rrs' });
    expect(w.view().event.boatClass).toEqual({ id: 'motorboat', name: 'Class 3', sport: 'motorboat', lengthM: 9.5 });
    ev.updateEvent(w.db, w.id, { name: 'Renamed' }); expect(w.view().event.boatClass.name).toBe('Class 3');
    ev.updateEvent(w.db, w.id, { classId: 'tp52' }); expect(w.view().event.boatClass).toMatchObject({ name: 'TP52', lengthM: 15.85 });
    for (const bad of [{ classId: 'x' }, { format: 'x' }, { scoring: 'x' }, { classId: 'other', classLengthM: 0.5 }]) expect(() => ev.updateEvent(w.db, w.id, bad)).toThrow();
  });

  it('has the dinghy, skiff and sportsboat classes, with their own length', () => {
    const w = world();
    for (const [classId, name, lengthM] of [['optimist', 'Optimist', 2.3], ['ilca6', 'ILCA 6', 4.19], ['ilca7', 'ILCA 7', 4.19], ['470', '470', 4.7], ['49er', '49er', 4.88], ['49erfx', '49erFX', 4.88], ['nacra17', 'Nacra 17', 5.25], ['j70', 'J/70', 6.91]] as const) {
      ev.updateEvent(w.db, w.id, { classId, className: 'ignored', classLengthM: 30 }); expect(w.view().event.boatClass).toEqual({ id: classId, name, sport: 'sailing', lengthM });
    }
  });

  it('puts 16 boats in one fleet by itself, and in every race ahead', () => {
    const w = world(); enter(w, SAILS.slice(0, 15));
    const fleet = () => w.view().stages[0].groups[0];
    expect(w.view().stages).toHaveLength(1); expect([fleet().name, fleet().teams.length, fleet().size]).toEqual(['Fleet', 15, 15]);
    expect(new Set(w.view().teams.map((t) => t.color)).size).toBe(15);
    const race = m.createRace(w.db, { fleetId: fleet().id, scheduledStart: Date.now() + 3600_000 });
    enter(w, ['VUD']);
    expect(m.raceBoats(w.db, race).filter((b) => b.active)).toHaveLength(16);
    expect(() => enter(w, Array.from({ length: 15 }, (_, i) => `X${String.fromCharCode(65 + i)}X`))).toThrow('at most 30');
    expect(w.view().teams).toHaveLength(16); // all or nothing
    // groups made by hand are left alone
    st.createStage(w.db, w.id, { name: 'Medal', groups: 1, size: 8 }); enter(w, ['NEW']);
    expect(w.view().stages.map((s) => s.groups.map((g) => g.teams.length))).toEqual([[16], [0]]);
  });

  it('gives the flag and the class to the 3D feed', () => {
    const w = world(); enter(w, ['SLE', 'ALK']);
    const t = w.view().teams.find((x) => x.code === 'ALK')!;
    st.updateParticipant(w.db, w.id, t.id, { country: 'ita' }); expect(() => st.updateParticipant(w.db, w.id, t.id, { country: 'IT' })).toThrow('3 letters');
    const race = m.createRace(w.db, { fleetId: w.view().stages[0].groups[0].id });
    const mark = m.saveMark(w.db, w.id, { name: 'M1', role: 'mark', lat: 41.3, lon: 2.2 }) as number; m.setCourse(w.db, race, [{ kind: 'mark', mark_a_id: mark, label: 'M1' }]);
    const loaded = w.live.get(race)!.loaded;
    expect(loaded.actors.map((a) => [a.sail, a.flag])).toEqual(expect.arrayContaining([['ALK', 'ITA'], ['SLE', 'SLE']]));
    expect((feedHttp(w.live, race, 'scene', new URLSearchParams()) as any).race).toMatchObject({ timezone: 'Europe/Warsaw', boatClass: { id: 'tp52', lengthM: 15.85 } });
    const next = ev.createEvent(w.db, { name: 'Next Week', classId: 'tp52', format: 'fleet', scoring: 'tp52' });
    st.copySetup(w.db, w.id, next, { participants: true, groups: true });
    expect(w.view(next).teams.find((x) => x.code === 'ALK')!.country).toBe('ITA');
    expect(w.view(next).stages[0].groups[0].teams).toHaveLength(2);
  });
});

describe('low points', () => {
  const boat = (id: string, rank: number | null, status: string | null = null) => ({ id, rank, finished: rank != null, status });
  const fleet = [boat('a', 1), boat('b', 2), boat('c', 3), boat('d', null, 'DNF'), boat('e', null, 'DNS'), boat('f', null, 'DSQ'), boat('g', null, 'DNC'), boat('h', null)];
  it('counts as the 52 Super Series and as the Racing Rules', () => {
    // 3 finished, 6 started, 8 entered
    expect([...lowPoints('tp52', fleet).values()]).toEqual([1, 2, 3, 5, 5, 7, 9, null]);
    expect([...lowPoints('rrs', fleet).values()]).toEqual([1, 2, 3, 9, 9, 9, 9, null]);
  });
  it('projects the standing during a race with the fewest points first', () => {
    const ctx = { low: 'tp52', pointsByPlace: [4, 3, 2, 1] } as FieldContext;
    const base = [{ teamId: 'a', points: 3, races: ['3', ''] }, { teamId: 'b', points: 1, races: ['1', ''] }, { teamId: 'c', points: 2, races: ['2', ''] }];
    // c is out while two race: 2 + 2 points
    expect(projectRace(ctx, base, 2, ['a', 'b']).map((r) => [r.teamId, r.points, r.racePoints, r.projected])).toEqual([['b', 1, 2, 3], ['a', 3, 1, 4], ['c', 2, 4, 6]]);
    expect(projectRace({ ...ctx, low: undefined }, base, 2, ['a', 'b', 'c']).map((r) => [r.teamId, r.projected])).toEqual([['a', 7], ['b', 4], ['c', 4]].sort((x, y) => Number(y[1]) - Number(x[1])));
  });
  it('breaks ties by RRS A8 and sorts the fewest points first', () => {
    expect(tieLow([1, 3], [2, 2])).toBeLessThan(0); expect(tieLow([1, 2], [2, 1])).toBeGreaterThan(0); expect(tieLow([1, 2], [1, 2])).toBe(0);
    const w = world(); enter(w, ['AAA', 'BBB', 'CCC', 'DDD']);
    const g = w.view().stages[0].groups[0].id, id = Object.fromEntries(w.view().teams.map((t) => [t.code, t.id]));
    saveResults(w.db, g, { races: 2, rows: [['AAA', '2', '2'], ['BBB', '1', '3'], ['CCC', '3', '1'], ['DDD', '', '']].map(([c, ...races]) => ({ teamId: id[c], races })) });
    sortResults(w.db, g);
    expect(getResults(w.db, g).rows.map((r) => Object.keys(id).find((c) => id[c] === r.teamId))).toEqual(['CCC', 'BBB', 'AAA', 'DDD']);
  });
});
