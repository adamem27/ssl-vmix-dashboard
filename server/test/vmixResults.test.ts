import { describe, expect, it } from 'vitest';
import { seedTeam, setup } from './helpers.js';
import * as rs from '../src/services/results.js';
import { createSet, createFleet } from '../src/services/fleets.js';
import { findInput, lineCalls, parseVmixXml, pushLine, pushResults, setVmixUrl } from '../src/services/vmixResults.js';

const fields = (rows: number) => ['TITLE', 'SUBTITLE', 'H1', 'H2', 'HPOINTS', ...Array.from({ length: rows }, (_, i) => [`POS ${i + 1}`, `TEAM ${i + 1}`, `R1 ${i + 1}`, `R2 ${i + 1}`, `POINTS ${i + 1}`]).flat()]
  .map((n, i) => `<text index="${i}" name="${n}.Text">x</text>`).join('') + Array.from({ length: rows }, (_, i) => `<image index="${i}" name="FLAG ${i + 1}.Source"></image>`).join('');
const XML = `<vmix><version>27</version><inputs>
  <input key="k-cam" number="1" type="Capture" title="Camera 1" state="Running"></input>
  <input key="k-res" number="2" type="GT" title="Group_overall_results_3_teams_v4.gtzip" state="Paused">${fields(3)}</input>
</inputs><overlays/></vmix>`;

describe('results to vMix', () => {
  it('finds the input and sets only its fields, in standing order, emptying spare rows', async () => {
    const { db, ctx, eventId } = setup();
    const a = seedTeam(db, 'BRN', ['Ali Hassan']);
    const b = seedTeam(db, 'IND', ['Ravi Kumar']);
    const setId = createSet(db, eventId, 'Panam', 0);
    const fleetId = createFleet(db, setId, 'Group A');
    [a, b].forEach((t, i) => db.prepare('INSERT INTO fleet_slots (fleet_id, fleet_set_id, position, team_id) VALUES (?, ?, ?, ?)').run(fleetId, setId, i + 1, t.teamId));
    rs.saveResults(db, fleetId, { races: 2, rows: [{ teamId: a.teamId, races: ['3', '4'] }, { teamId: b.teamId, races: ['4', '4'] }], order: [b.teamId, a.teamId], vmixInput: 'Group_overall_results_3_teams_v4' });
    rs.clearResults(db, fleetId); // the input survives a clear
    expect(rs.getResults(db, fleetId).vmixInput).toBe('Group_overall_results_3_teams_v4');
    rs.saveResults(db, fleetId, { races: 2, rows: [{ teamId: a.teamId, races: ['3', '4'] }, { teamId: b.teamId, races: ['4', '4'] }], order: [b.teamId, a.teamId] });

    expect(parseVmixXml(XML).map((i) => i.number)).toEqual(['1', '2']);
    expect(findInput(parseVmixXml(XML), '2')?.key).toBe('k-res');
    setVmixUrl(db, 'http://10.0.0.5:8088/api/');
    const calls: string[] = [];
    const fake = async (url: string) => { calls.push(url); return { ok: true, status: 200, text: async () => (url.endsWith('/api/') ? XML : '') }; };
    const r = await pushResults(ctx, fleetId, rs.getResults(db, fleetId).vmixInput, fake);
    expect(calls[0]).toBe('http://10.0.0.5:8088/api/');
    const set = new Map(calls.slice(1).map((u) => { const q = new URL(u).searchParams; expect(q.get('Input')).toBe('k-res'); return [q.get('SelectedName')!, q.get('Value')!]; }));
    expect(set.get('SUBTITLE.Text')).toBe('Group A');
    expect(set.has('TITLE.Text')).toBe(false); // the event name stays as designed
    expect([set.get('TEAM 1.Text'), set.get('POINTS 1.Text'), set.get('TEAM 2.Text'), set.get('R1 2.Text')]).toEqual(['TEAM IND', '8', 'TEAM BRN', '3']);
    expect([set.get('POS 3.Text'), set.get('TEAM 3.Text'), set.get('POINTS 3.Text')]).toEqual(['', '', '']);
    expect(set.has('FLAG 1.Source')).toBe(true);
    expect(set.get('H2.Text')).toBe('R2');
    expect(r).toMatchObject({ number: '2', rowsInTitle: 3, teams: 2, tooMany: false });
    expect(calls.some((u) => u.includes('Function=SetImage') && u.includes('FLAG%201.Source'))).toBe(true);

    // race columns fill from the right: one race sits in the last column, next to Points
    const again = async () => { calls.length = 0; const res = await pushResults(ctx, fleetId, '2', fake); return { res, m: new Map(calls.slice(1).map((u) => { const q = new URL(u).searchParams; return [q.get('SelectedName')!, q.get('Value')!]; })) }; };
    rs.saveResults(db, fleetId, { races: 1 });
    let x = await again();
    expect([x.m.get('H1.Text'), x.m.get('H2.Text'), x.m.get('R1 1.Text'), x.m.get('R2 1.Text')]).toEqual(['', 'R1', '', '4']);
    // more races than columns: the last ones are shown
    rs.saveResults(db, fleetId, { races: 3, rows: [{ teamId: b.teamId, races: ['4', '4', '1'] }] });
    x = await again();
    expect([x.m.get('H1.Text'), x.m.get('H2.Text'), x.m.get('R1 1.Text'), x.m.get('R2 1.Text')]).toEqual(['R2', 'R3', '4', '1']);
    expect(x.res).toMatchObject({ cols: 2, races: 3, racesHidden: 1 });

    await expect(pushResults(ctx, fleetId, 'Nope', fake)).rejects.toThrow(/no input/);
    await expect(pushResults(ctx, fleetId, '2', async () => { throw new Error('ECONNREFUSED'); })).rejects.toThrow(/Web Controller/);
    expect(() => setVmixUrl(db, 'not a url')).toThrow();
  });

  it('switches the line of the overall title for each group on its own', async () => {
    const { db, ctx, eventId } = setup();
    const a = seedTeam(db, 'BRN', ['Ali Hassan']);
    const setId = createSet(db, eventId, 'Panam', 0);
    const g1 = createFleet(db, setId, 'Group A');
    const g2 = createFleet(db, setId, 'Group B');
    db.prepare('INSERT INTO fleet_slots (fleet_id, fleet_set_id, position, team_id) VALUES (?, ?, ?, ?)').run(g1, setId, 1, a.teamId);
    expect(rs.getResults(db, g1).line).toBe(true);
    rs.saveResults(db, g1, { line: false, vmixInput: 'overall_results_animation' });
    rs.clearResults(db, g1); // the line belongs to the graphic: it survives a clear
    expect([rs.getResults(db, g1).line, rs.getResults(db, g2).line]).toEqual([false, true]);
    const overall = { key: 'k-ov', number: '3', title: 'overall_results_animation.gtzip', fields: ['COUNTRY1.Text', 'Total1.Text'], type: 'GT' };
    const hide = lineCalls(db, g1, overall).map((q) => new URLSearchParams(q.slice(1)));
    expect(hide.map((q) => [q.get('Function'), q.get('SelectedName'), q.get('Value')])).toEqual([['SetImageVisibleOff', 'Rectangle1', null], ['SetColor', 'Rectangle1.Fill.Color', '#00000000'], ['SetColor', 'Rectangle1.Stroke.Color', '#00000000']]);
    const show = lineCalls(db, g2, overall).map((q) => new URLSearchParams(q.slice(1)));
    expect([show[0].get('Function'), show[1].get('Value')]).toEqual(['SetImageVisibleOn', '#D8E1EF']);
    // the line made a picture layer: only its visibility, by its field
    const pic = { ...overall, fields: ['Rectangle1.Source', 'COUNTRY1.Text'] };
    expect(lineCalls(db, g1, pic).map((q) => new URLSearchParams(q.slice(1))).map((q) => [q.get('Function'), q.get('SelectedName')])).toEqual([['SetImageVisibleOff', 'Rectangle1.Source']]);
    expect(lineCalls(db, g1, { ...overall, fields: ['TEAM 1.Text'] })).toEqual([]); // other titles have no line
    const xml = `<vmix><inputs><input key="k-ov" number="3" type="GT" title="overall_results_animation.gtzip"><text index="0" name="COUNTRY1.Text">x</text></input>`
      + `<input key="k-ov2" number="4" type="GT" title="overall_results_animation.gtzip 2"><text index="0" name="COUNTRY1.Text">x</text></input></inputs></vmix>`;
    const calls: string[] = [];
    const n = await pushLine(ctx, g1, 'overall_results_animation', async (url: string) => { calls.push(url); return { ok: true, status: 200, text: async () => (url.endsWith('/api/') ? xml : '') }; });
    expect(n).toBe(6); // the title and its copy: the layer switch and its colour
    expect(calls.filter((u) => u.includes('Input=k-ov2')).length).toBe(3);
  });
});
