import net from 'node:net';
import dgram from 'node:dgram';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { insertFixes } from '../../src/services/racing/manage.js';
import { dueCommand, forgetProfile, setProfile } from '../../src/services/racing/profile.js';
import { Racing } from '../../src/services/racing/service.js';
import { parseMessage } from '../../src/services/racing/parser.js';
import * as ti from '../../src/services/racing/trackerInfo.js';
import { batteryHours, differs, short } from '../../../web/src/pages/racing/profiles.js';

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); });
const A = '860201067023286', B = '860201067023294', C = '490154203237518';
const beat = (imei: string, v = 'C30302') => `+ACK:GTHBD,${v},${imei},,20261226100000,11F0$`;
const ack = (imei: string, serial: string) => `+ACK:GTFRI,C30302,${imei},,${serial},20261226100001,006F$`;
const until = async (f: () => unknown) => { for (let i = 0; i < 100; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error('timeout'); };
const freePort = () => new Promise<number>((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)); }); });

describe('profile of a tracker', () => {
  const one = (imei: string, version: string) => { const s = setup(), racing = new Racing(s.db); cleanup.push(() => racing.stop()); const say = (r: string) => racing.store(parseMessage(r), r); say(beat(imei, version)); return { ...s, say, t: () => ti.trackerDetails(s.db)[0] }; };

  it('is written in the layout of each model', () => {
    const cmd = (v: string, collectS: number, sendS: number) => { const s = one(A, v), r = setProfile(s.db, { ids: [s.t().id], collectS, sendS }); return s.t().command?.replace(/[0-9A-F]{4}\$$/, 'SER$') ?? r.skipped[0].reason; };
    expect(cmd('C30302', 1, 8)).toBe('AT+GTFRI=gl320m,1,1,,,0000,0000,1,8,1,8,,1000,1000,0,5,50,5,0,00,SER$'); // 21 fields
    expect(cmd('301303', 30, 30)).toBe('AT+GTFRI=gl300,1,1,,,0000,0000,30,30,30,30,001F,1000,1000,0,5,50,5,0,0,0,SER$'); // 22 fields
    expect(cmd('1A0800', 8, 8)).toBe('AT+GTFRI=gl300,1,1,,,0000,0000,8,8,8,8,001F,1000,1000,0,5,50,5,0,,SER$'); // 21 fields
    expect(cmd('1A0800', 1, 1)).toMatch(/every 5 s/); expect(cmd('2C0204', 1, 1)).toMatch(/not known/); expect(cmd('C20101', 1, 1)).toMatch(/not known/);
  });

  it('is refused when a tracker would refuse it', () => {
    const s = one(A, 'C30302'), id = s.t().id;
    for (const bad of [{ collectS: 1, sendS: 16 }, { collectS: 8, sendS: 1 }, { collectS: 3, sendS: 8 }, { collectS: 0, sendS: 1 }, { collectS: 1.5, sendS: 3 }]) expect(() => setProfile(s.db, { ids: [id], ...bad })).toThrow();
    expect(() => setProfile(s.db, { ids: [], collectS: 1, sendS: 1 })).toThrow(); expect(s.t().profileState).toBe('');
    const mute = ti.addTracker(s.db, { key: C }); expect(setProfile(s.db, { ids: [mute], collectS: 1, sendS: 1 }).skipped[0].reason).toMatch(/not sent anything/);
  });

  it('goes out a few times, until its own number is confirmed', () => {
    const s = one(A, 'C30302'), id = s.t().id, t0 = Date.now();
    ti.updateTracker(s.db, id, { cmdPassword: 'regata26' }); setProfile(s.db, { ids: [id], collectS: 1, sendS: 5 });
    const c = dueCommand(s.db, A, t0)!; expect(c).toMatch(/^AT\+GTFRI=regata26,/); expect(dueCommand(s.db, A, t0 + 5000)).toBeNull(); expect(dueCommand(s.db, A, t0 + 31_000)).toBe(c);
    const serial = c.slice(-5, -1);
    s.say(ack(A, serial === '0001' ? '0002' : '0001')); expect(s.t().profileState).toBe('waiting');
    for (let i = 2; i < 5; i++) expect(dueCommand(s.db, A, t0 + i * 31_000)).toBe(c);
    expect(dueCommand(s.db, A, t0 + 155_000)).toBeNull(); expect(s.t().profileState).toBe('failed');
    s.say(ack(A, serial)); expect(s.t().profileState).toBe('set'); expect(dueCommand(s.db, A, t0 + 999_000)).toBeNull();
    s.say(ack(A, 'ABCD')); expect(s.t().profileState).toBe('changed');
    forgetProfile(s.db, id); expect(s.t()).toMatchObject({ profileState: '', collectS: null, command: null });
  });

  it('reaches a connected tracker at once and a UDP one with its next message', async () => {
    const s = setup(), port = await freePort(), racing = new Racing(s.db, { trackPort: port, trackHost: '127.0.0.1', log: () => {} }); racing.start(); cleanup.push(() => racing.stop());
    const state = (k: string) => ti.trackerDetails(s.db).find((t) => t.key === k)?.profileState, idOf = (k: string) => ti.trackerDetails(s.db).find((t) => t.key === k)!.id;
    await until(() => !racing.stats.error); await new Promise((r) => setTimeout(r, 50));
    const tcp = net.connect(port, '127.0.0.1'), udp = dgram.createSocket('udp4'); cleanup.push(() => tcp.destroy(), () => udp.close());
    let gotT = '', gotU = ''; tcp.on('data', (d) => { gotT += d; }); udp.on('message', (d) => { gotU += d; });
    tcp.write(beat(A)); udp.send(beat(B), port, '127.0.0.1'); await until(() => state(A) === '' && state(B) === '' && gotT && gotU);
    const r = setProfile(s.db, { ids: [idOf(A), idOf(B)], collectS: 1, sendS: 1 }); expect(racing.sendProfiles(r.set)).toBe(1);
    await until(() => gotT.includes('AT+GTFRI=')); expect(gotU).not.toContain('AT+');
    udp.send(beat(B), port, '127.0.0.1'); await until(() => gotU.includes('AT+GTFRI='));
    tcp.write(ack(A, gotT.slice(-5, -1))); udp.send(ack(B, gotU.slice(-5, -1)), port, '127.0.0.1'); await until(() => state(A) === 'set' && state(B) === 'set');
  });

  it('is measured from what arrives', () => {
    const s = one(A, 'C30302'), id = s.t().id, t0 = Date.now() - 200_000;
    for (let k = 1; k <= 10; k++) insertFixes(s.db, id, Array.from({ length: 8 }, (_, i) => ({ t: t0 + (k * 8 - 7 + i) * 1000, lat: 1, lon: 1, sogKn: null, cog: null, battery: null })), t0 + k * 8000 + 300);
    expect(s.t().measured).toEqual({ collectS: 1, sendS: 8 }); expect(short(s.t().measured!)).toBe('1x8');
    expect([differs({ collectS: 1, sendS: 8 }, { collectS: 1, sendS: 9 }), differs({ collectS: 1, sendS: 1 }, { collectS: 1, sendS: 8 })]).toEqual([false, true]);
    expect([[1, 1], [1, 8], [30, 30], [60, 60], [61, 61], [300, 300]].map(([c, x]) => batteryHours({ collectS: c, sendS: x }, 'GL320'))).toEqual(['under 13 h', '13 to 19 h', 'about 35 h', '35 to 60 h', '60 to 70 h', 'over 70 h']);
  });
});
