import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { createTeam } from '../../src/services/teams.js';
import * as fleets from '../../src/services/fleets.js';
import * as ev from '../../src/services/racing/events.js';
import { LiveRaces } from '../../src/services/racing/live.js';
import * as m from '../../src/services/racing/manage.js';
import { addTracker } from '../../src/services/racing/trackerInfo.js';
import * as st from '../../src/services/racing/setup.js';

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); });
const HOUR = 3600_000, CODES = ['ARG', 'BRA', 'CHI', 'ESP', 'FRA', 'GER'];

/** An event that is not the current one, with six teams in the database. */
async function world() {
  const s = setup(), next = ev.createEvent(s.db, { name: 'Next Cup', startsOn: '2027-05-10' });
  const team = Object.fromEntries(CODES.map((c) => [c, createTeam(s.db, { name: `Team ${c}`, code: c })]));
  const app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync });
  cleanup.push(() => app.close());
  const call = async (method: string, url: string, payload?: object) => { const r = await app.inject({ method: method as 'POST', url: `/api/racing/events/${next}/${url}`, payload }); return { status: r.statusCode, body: r.json() }; };
  const view = (id = next) => m.overview(s.db, new LiveRaces(s.db), id);
  const boats = (race: number) => m.raceBoats(s.db, race).filter((b) => b.active).map((b) => b.code);
  return { ...s, next, team, app, call, view, boats };
}

describe('setting up an event that is not the current one', () => {
  it('goes from teams to races without touching the current event', async () => {
    const w = await world(), before = JSON.stringify(w.view(w.eventId));
    expect((await w.call('POST', 'participants', { teamIds: [w.team.ARG, w.team.BRA, w.team.CHI, w.team.ESP], teams: [{ code: 'fra', name: 'ignored' }, { code: 'xyz', name: 'New Team' }] })).body).toEqual({ added: 6, created: 1 });
    expect(w.view().teams.map((t) => [t.code, t.name])).toEqual([['ARG', 'Team ARG'], ['BRA', 'Team BRA'], ['CHI', 'Team CHI'], ['ESP', 'Team ESP'], ['FRA', 'Team FRA'], ['XYZ', 'New Team']]);
    await w.call('POST', 'stages', { name: 'Qualifying', groups: 1, size: 4, fill: 'code' });
    expect(w.view().stages[0].groups.map((g) => [g.name, g.teams.map((t) => t.code)])).toEqual([['Group A', ['ARG', 'BRA', 'CHI', 'ESP']], ['Group B', ['FRA', 'XYZ']]]);
    for (const k of ['T10', 'T2', 'T1']) addTracker(w.db, { key: `imei-${k}`, label: k });
    expect((await w.call('POST', 'trackers/fill')).body).toEqual({ placed: 3 });
    const label = (id: number | null) => w.view().trackers.find((t) => t.id === id)?.label;
    expect(w.view().teams.slice(0, 3).map((t) => label(t.trackers[0]))).toEqual(['T1', 'T2', 'T10']);
    expect((await w.call('POST', 'marks/standard')).body).toEqual({ added: 5 }); expect((await w.call('POST', 'marks/standard')).body).toEqual({ added: 0 });
    const id = Object.fromEntries(w.view().marks.map((x) => [x.name, x.id])), line = [id.Pin, id['Committee boat']];
    const race = m.createRace(w.db, { fleetId: w.view().stages[0].groups[0].id, scheduledStart: Date.now() + 48 * HOUR });
    const course = { template: 'windward_leeward', laps: 2, elements: { start: line, finish: line, m1: id.M1, gate: [id['Gate left'], id['Gate right']] } };
    expect((await w.call('PUT', 'course', { course, apply: 'missing' })).body).toEqual({ races: 1 });
    expect(m.coursePoints(w.db, race).map((p) => p.short_name)).toEqual(['S', 'M1', 'G', 'M1', 'F']);
    // a race added later gets it too, and one changed by hand does not pass its own course on
    m.courseFromTemplate(w.db, race, { ...course, laps: 1 } as any);
    expect(m.coursePoints(w.db, m.createRace(w.db, { fleetId: w.view().stages[0].groups[1].id, scheduledStart: Date.now() + 49 * HOUR }))).toHaveLength(5);
    expect(JSON.stringify(w.view(w.eventId)).replace(/"trackers":\[.*?\],"marks"/, '')).toBe(before.replace(/"trackers":\[.*?\],"marks"/, ''));
  });

  it('keeps races ahead in step with the groups and leaves sailed ones alone', async () => {
    const w = await world(); st.addParticipants(w.db, w.next, { teamIds: CODES.map((c) => w.team[c]) });
    const set = st.createStage(w.db, w.next, { name: 'Final', groups: 2, size: 4 }), [a, b] = w.view().stages[0].groups.map((g) => g.id);
    const past = m.createRace(w.db, { fleetId: a, scheduledStart: Date.now() - 48 * HOUR }), ahead = m.createRace(w.db, { fleetId: a, scheduledStart: Date.now() + HOUR }), other = m.createRace(w.db, { fleetId: b, scheduledStart: Date.now() + HOUR });
    const place = (c: string, fleetId: string) => w.app.inject({ method: 'POST', url: `/api/fleet-sets/${set}/place`, payload: { teamId: w.team[c], fleetId } });
    await place('ARG', a); await place('BRA', a);
    expect([w.boats(past), w.boats(ahead), w.boats(other)]).toEqual([[], ['ARG', 'BRA'], []]);
    m.setBoat(w.db, ahead, w.team.GER, {}); // by hand
    await place('BRA', b);
    expect([w.boats(ahead), w.boats(other)]).toEqual([['ARG', 'GER'], ['BRA']]);
    await w.app.inject({ method: 'POST', url: `/api/fleet-sets/${set}/unassign`, payload: { teamId: w.team.ARG } });
    expect(w.boats(ahead)).toEqual(['GER']);
  });

  it('has settings of a team for this event only, and takes a team out', async () => {
    const w = await world(); st.addParticipants(w.db, w.next, { teamIds: [w.team.ARG, w.team.BRA] });
    const set = st.createStage(w.db, w.next, { name: 'Final', groups: 1, size: 4, fill: 'code' }), group = w.view().stages[0].groups[0].id;
    fleets.placeTeam(w.db, fleets.createSet(w.db, w.eventId, 'Old'), { teamId: w.team.ARG, fleetId: fleets.createFleet(w.db, (fleets.listSets(w.db, w.eventId) as any[])[0].id, 'A'), position: 1 });
    const ahead = m.createRace(w.db, { fleetId: group, scheduledStart: Date.now() + HOUR });
    await w.call('PATCH', `participants/${w.team.ARG}`, { boat: 'SSL47 #3', color: '#FF0088', note: 'late' });
    expect(w.view().teams[0]).toMatchObject({ code: 'ARG', boat: 'SSL47 #3', color: '#ff0088', ownColor: '#ff0088', note: 'late', out: false });
    expect(w.view(w.eventId).teams[0]).toMatchObject({ code: 'ARG', boat: '', ownColor: null });
    expect(new LiveRaces(w.db).snapshot(ahead)!.actors.find((x) => x.sail === 'ARG')!.color).toBe('#ff0088');
    expect((await w.call('PATCH', `participants/${w.team.ARG}`, { color: 'red' })).status).toBe(400);
    await w.call('PATCH', `participants/${w.team.ARG}`, { out: true });
    expect(w.boats(ahead)).toEqual(['BRA']); expect(w.boats(m.createRace(w.db, { fleetId: group }))).toEqual(['BRA']);
    await w.call('PATCH', `participants/${w.team.ARG}`, { out: false }); expect(w.boats(ahead)).toEqual(['ARG', 'BRA']);
    expect((await w.call('DELETE', `participants/${w.team.BRA}`)).status).toBe(200);
    expect(w.view().teams.map((t) => t.code)).toEqual(['ARG']); expect(w.boats(ahead)).toEqual(['ARG']);
    m.createRace(w.db, { fleetId: group, scheduledStart: Date.now() - 48 * HOUR });
    expect((await w.call('DELETE', `participants/${w.team.ARG}`)).status).toBe(400);
    expect(st.fillStage(w.db, w.next, set, { size: 4 })).toBe(0);
  });

  it('clears the trackers for a new morning, not those of races sailed', async () => {
    const w = await world(); st.addParticipants(w.db, w.next, { teamIds: [w.team.ARG] }); st.createStage(w.db, w.next, { name: 'Final', groups: 1, size: 4, fill: 'draw' });
    const t = addTracker(w.db, { key: 'imei-1' }), group = w.view().stages[0].groups[0].id; m.setTeamTracker(w.db, w.next, w.team.ARG, 1, t);
    const past = m.createRace(w.db, { fleetId: group, scheduledStart: Date.now() - 30 * HOUR }), ahead = m.createRace(w.db, { fleetId: group, scheduledStart: Date.now() + HOUR });
    await w.call('POST', 'trackers/clear');
    expect([past, ahead].map((r) => m.raceBoats(w.db, r)[0].tracker1_id)).toEqual([t, null]); expect(w.view().teams).toHaveLength(1);
  });

  it('copies teams, empty groups, buoys and the course from another event', async () => {
    const w = await world(); st.addParticipants(w.db, w.next, { teamIds: [w.team.ARG, w.team.BRA] }); st.updateParticipant(w.db, w.next, w.team.ARG, { boat: '7', out: true });
    st.createStage(w.db, w.next, { name: 'Final', groups: 2, size: 5, fill: 'code' }); st.standardMarks(w.db, w.next);
    const id = Object.fromEntries(w.view().marks.map((x) => [x.name, x.id])), line: [number, number] = [id.Pin, id['Committee boat']];
    st.setEventCourse(w.db, w.next, { template: 'windward_leeward', laps: 3, elements: { start: line, finish: line, m1: id.M1, gate: [id['Gate left'], id['Gate right']] } });
    const third = ev.createEvent(w.db, { name: 'Third' });
    const copy = () => w.app.inject({ method: 'POST', url: `/api/racing/events/${third}/copy`, payload: { from: w.next, participants: true, groups: true, buoys: true, course: true } });
    expect((await copy()).json()).toEqual({ participants: 2, stages: 1, buoys: 5, course: true });
    const v = w.view(third);
    expect(v.teams.map((t) => [t.code, t.boat, t.out])).toEqual([['ARG', '7', false], ['BRA', '', false]]);
    expect(v.stages[0].groups.map((g) => [g.name, g.size, g.teams.length])).toEqual([['Group A', 5, 0], ['Group B', 5, 0]]);
    expect(v.event.course).toMatchObject({ laps: 3 }); expect(v.marks.some((x) => x.id === v.event.course!.elements.m1)).toBe(true);
    expect((await copy()).json()).toEqual({ participants: 0, stages: 0, buoys: 0, course: true });
    m.deleteMark(w.db, third, v.event.course!.elements.m1 as number); expect(w.view(third).event.course).toBeNull();
    expect(() => ev.deleteEvent(w.db, third)).toThrow();
  });
});
