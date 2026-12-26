import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { fillTrackers, addParticipants } from '../../src/services/racing/setup.js';
import { createTeam } from '../../src/services/teams.js';
import { parseMessage } from '../../src/services/racing/parser.js';
import { Racing } from '../../src/services/racing/service.js';
import * as m from '../../src/services/racing/manage.js';
import * as ti from '../../src/services/racing/trackerInfo.js';
import { imeiProblem, readTrackers, writeTrackers } from '../../../web/src/pages/racing/trackerList.js';

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); });
const SIM = '89480000000000000017', A = '490154203237518', B = '860201067023286';

describe('what is known about a tracker', () => {
  it('is saved, checked and kept out of everything but its own page', async () => {
    const s = setup(), app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync }); cleanup.push(() => app.close());
    const call = async (method: string, url: string, payload?: object) => { const r = await app.inject({ method: method as 'POST', url: `/api/racing/${url}`, payload }); return { status: r.statusCode, body: r.json() }; };
    const { id } = (await call('POST', 'trackers', { key: A, label: 'T07', phone: '+48 600 100 200', iccid: '8948 0000 0000 0000 0017', operator: 'Plus', pin: '0123', validUntil: '2027-05-31', serial: 'SN-1', state: 'ok', notes: 'weak battery' })).body;
    expect((await call('GET', 'tracker-details')).body).toEqual([{ id, key: A, label: 'T07', model: null, phone: '+48600100200', iccid: SIM, iccidSeen: null, operator: 'Plus', pin: '0123', validUntil: '2027-05-31', serial: 'SN-1', state: 'ok', notes: 'weak battery', heard: false,
      cmdPassword: '', collectS: null, sendS: null, profileState: '', profileSentAt: null, limits: null, command: null, measured: null }]);
    for (const url of ['overview', 'trackers', 'signals', 'schedule']) expect(JSON.stringify((await call('GET', url)).body)).not.toMatch(/600100200|894800|0123"/);
    for (const bad of [{ phone: 'abc' }, { iccid: '8.948E+19' }, { pin: '12' }, { validUntil: '2027-02-31' }, { state: 'gone' }]) expect((await call('PATCH', `trackers/${id}`, bad)).status).toBe(400);
    await call('PATCH', `trackers/${id}`, { phone: '', validUntil: '' }); expect(ti.trackerDetails(s.db)[0]).toMatchObject({ phone: '', validUntil: null, pin: '0123' });
    const two = (await call('POST', 'trackers', { key: B })).body.id;
    expect((await call('PATCH', `trackers/${two}`, { label: 't07' })).status).toBe(409); expect((await call('PATCH', `trackers/${two}`, { key: A })).status).toBe(409);
    expect((await call('PATCH', `trackers/${id}`, { label: 't07' })).status).toBe(200);
    expect((await call('DELETE', `trackers/${two}`)).status).toBe(200); expect(ti.trackerDetails(s.db)).toHaveLength(1);
  });

  it('comes partly from the tracker itself, and one that has sent data stays', () => {
    const s = setup(), racing = new Racing(s.db); cleanup.push(() => racing.stop());
    const inf = (imei: string, name: string, sim: string) => { const r = `+RESP:GTINF,C30302,${imei},${name},41,${sim},14,99,0,0.0,,3.77,0,1,2,,,20260908143011,30,,25.9,,,20260909020028,46B4$`; racing.store(parseMessage(r), r, 'x'); };
    inf(A, 'T01', SIM); inf(B, 'T01', ''); inf('860201067023294', 'GL320M', 'junk');
    expect(ti.trackerDetails(s.db).map((t) => [t.key, t.label, t.iccidSeen])).toEqual([[A, 'T01', SIM], [B, '', null], ['860201067023294', '', null]]);
    inf(A, 'T01', ''); const [t] = ti.trackerDetails(s.db); expect(t).toMatchObject({ iccidSeen: SIM, heard: true });
    expect(() => ti.deleteTracker(s.db, t.id)).toThrow(/stays/); expect(() => ti.updateTracker(s.db, t.id, { key: '123456' })).toThrow(/already sent/);
    ti.addTracker(s.db, { key: A, phone: '600100200' }); expect(ti.trackerDetails(s.db)[0]).toMatchObject({ label: 'T01', phone: '600100200' });
  });

  it('a broken or lost one is not given to a boat', () => {
    const s = setup(); addParticipants(s.db, s.eventId, { teamIds: ['ARG', 'BRA'].map((c) => createTeam(s.db, { name: c, code: c })) });
    ti.addTracker(s.db, { key: 'aaa', label: 'T1', state: 'lost' }); const ok = ti.addTracker(s.db, { key: 'bbb', label: 'T2' }); ti.addTracker(s.db, { key: 'ccc', label: 'T3', state: 'repair' });
    expect(fillTrackers(s.db, s.eventId)).toBe(1);
    expect(m.listTrackers(s.db, s.eventId).filter((t) => t.team).map((t) => [t.id, t.state])).toEqual([[ok, 'ok']]);
  });

  it('is read from a pasted list, all rows or none', () => {
    const s = setup(); ti.addTracker(s.db, { key: A, label: 'T01', pin: '1111' }); ti.addTracker(s.db, { key: B, label: 'T02' });
    const rows = readTrackers(`Nr\tIMEI\tNumer telefonu karty SIM\tKarta SIM\tWażność\tNumer seryjny\tStan\nT02\t${A}\t600 100 200\t${SIM}\t31.05.2027\tS1\tw naprawie\nT01\t${B}\t\t\t\t\t\nT03\t356938035643809\t\t\t\t\tsprawny\n`);
    expect(ti.importTrackers(s.db, rows)).toEqual({ added: 1, updated: 2 });
    const all = ti.trackerDetails(s.db); expect(all.map((t) => [t.label, t.key])).toEqual([['T01', B], ['T02', A], ['T03', '356938035643809']]);
    expect(all[1]).toMatchObject({ phone: '600100200', iccid: SIM, validUntil: '2027-05-31', serial: 'S1', state: 'repair', pin: '1111' });
    expect(readTrackers(writeTrackers(all as any))[1]).toMatchObject({ key: A, label: 'T02', iccid: SIM, pin: '1111', state: 'repair' });
    expect(readTrackers(`T09;${A};+48600100200;${SIM}`)).toEqual([{ label: 'T09', key: A, phone: '+48600100200', iccid: SIM }]);
    expect(() => ti.importTrackers(s.db, [{ key: 'new-1', label: 'T10' }, { key: 'new-2', label: 'T03' }])).toThrow(/Line 2: T03 is already/);
    expect(() => ti.importTrackers(s.db, [{ key: 'new-1' }, { key: 'new-1' }])).toThrow(/twice/); expect(ti.trackerDetails(s.db)).toHaveLength(3);
    expect([imeiProblem(A), imeiProblem('490154203237519'), imeiProblem('123')]).toEqual([null, 'One of the digits looks wrong.', 'An IMEI has 15 digits.']);
  });
});
