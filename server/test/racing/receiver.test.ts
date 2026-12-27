// The trackers' receiver over real sockets, and every shape of message and mistake it can get.
import net from 'node:net';
import dgram from 'node:dgram';
import { afterEach, describe, expect, it } from 'vitest';
import { parseMessage, splitFrames, type TrackMessage } from '../../src/services/racing/parser.js';
import { startIngest, type IngestOptions } from '../../src/services/racing/ingest.js';
import { Racing } from '../../src/services/racing/service.js';
import { setup } from '../helpers.js';

const IMEI = '860201068142036';
const stamp = (t: number) => new Date(t).toISOString().replace(/\D/g, '').slice(0, 14);
const NOW = Date.now(), SENT = stamp(NOW);
/** a position report as a GL320M sends it */
const fri = (o: Partial<{ imei: string; name: string; t: string; lat: string; lon: string; kmh: string; cog: string; hdop: string; bat: string; n: string; kind: string }> = {}) => {
  const v = { imei: IMEI, name: '', t: SENT, lat: '46.811111', lon: '6.611111', kmh: '18.5', cog: '270', hdop: '1', bat: '88', n: '0A1B', kind: 'RESP', ...o };
  return `+${v.kind}:GTFRI,C30303,${v.imei},${v.name},,,10,1,${v.hdop},${v.kmh},${v.cog},430.1,${v.lon},${v.lat},${v.t},0228,0001,1234,ABCD,,${v.bat},${SENT},${v.n}$`;
};
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

describe('one message', () => {
  it('takes everything out of a report', () => {
    const m = parseMessage(fri())!;
    expect(m).toMatchObject({ kind: 'RESP', type: 'GTFRI', imei: IMEI, deviceType: 'GL320M', batteryPercent: 88, count: '0A1B', reply: '+SACK:0A1B$' });
    expect(m.fixes).toEqual([{ time: new Date(Date.parse(new Date(NOW).toISOString().slice(0, 19) + 'Z')), lat: 46.811111, lon: 6.611111, altitude: 430.1, course: 270, speedKmh: 18.5, hdop: 1 }]);
  });
  it('knows a stored one', () => { expect(parseMessage(fri({ kind: 'BUFF' }))!.kind).toBe('BUFF'); });
  it('takes southern and western places', () => { expect(parseMessage(fri({ lat: '-22.913', lon: '-43.171' }))!.fixes[0]).toMatchObject({ lat: -22.913, lon: -43.171 }); });
  it.each([['no fix yet (empty)', { lat: '', lon: '' }], ['zero, zero', { lat: '0.000000', lon: '0.000000' }], ['a latitude over 90', { lat: '91.2' }], ['a longitude over 180', { lon: '-181' }], ['letters', { lat: '46.8N' }], ['month 13', { t: '20261301120000' }], ['31 February', { t: '20260231120000' }], ['25 o’clock', { t: '20261227250000' }], ['a time cut short', { t: '2026122712' }]])('has no position with %s', (_n, o) => { expect(parseMessage(fri(o))!.fixes).toEqual([]); });
  it.each(['', '$', 'hello', 'GET / HTTP/1.1', '+RESP:', '+RESP:GTFRI', '+RESP:gtfri,1,2$', '+NACK:GTFRI,1,2,3$', '\u0000\u0001$', '{"lat":1}$'])('is not one: %j', (raw) => { expect(parseMessage(raw)).toBeNull(); });
  it.each(['+RESP:GTFRI,$', '+RESP:GTFRI,,,,$', '+ACK:GTHBD,$', '+RESP:GTINF,C30303,1$', '+ACK:GTFRI,C30303$'])('is one with hardly anything in it: %s', (raw) => { expect(parseMessage(raw)!.fixes).toEqual([]); });
  it('empty speed and course stay unknown, they do not become 0', () => { expect(parseMessage(fri({ kmh: '', cog: '' }))!.fixes[0]).toMatchObject({ speedKmh: null, course: null }); });
  it.each([['0', 0], ['100', 100], ['101', null], ['-1', null], ['', null], ['55.5', null]])('battery %s', (bat, v) => { expect(parseMessage(fri({ bat }))!.batteryPercent).toBe(v); });
  it('a whole message after one that was cut off is read, not mixed with it', () => {
    const m = parseMessage(fri({ imei: '111111111111111' }).slice(0, 70) + fri())!;
    expect(m.imei).toBe(IMEI); expect(m.fixes).toHaveLength(1);
  });
  it('noise in front does not matter', () => { expect(parseMessage('\r\n\u0000xx' + fri())!.imei).toBe(IMEI); });
  it('a hostile message of many commas is read at once', () => { const t = Date.now(); parseMessage('+RESP:GTFRI,' + '1,'.repeat(200_000) + '$'); expect(Date.now() - t).toBeLessThan(500); });
});

describe('a stream of bytes', () => {
  it.each([1, 2, 7, 50, 1000])('in pieces of %s', (n) => {
    const all = [fri({ n: '1' }), fri({ n: '2' }), fri({ n: '3' })].join('\r\n'); let rest = ''; const got: string[] = [];
    for (let i = 0; i < all.length; i += n) { const r = splitFrames(rest + all.slice(i, i + n)); got.push(...r.frames); rest = r.rest; }
    expect(got.map((f) => parseMessage(f)!.count)).toEqual(['1', '2', '3']); expect(rest).toBe('');
  });
  it('keeps what is not whole yet', () => { expect(splitFrames('a$b$c')).toEqual({ frames: ['a$', 'b$'], rest: 'c' }); });
  it('nothing in, nothing out', () => { expect(splitFrames('')).toEqual({ frames: [], rest: '' }); });
});

const freePort = () => new Promise<number>((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); }); });
const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('waited in vain'); await new Promise((r) => setTimeout(r, 5)); } };
async function receiver(o: Partial<IngestOptions> = {}) {
  const port = await freePort(), got: [TrackMessage | null, string, string][] = []; let error: string | null = null;
  const r = startIngest({ port, host: '127.0.0.1', sendSack: true, log: () => {}, onError: (m) => { error = m; }, onMessage: async (m, raw, via) => { got.push([m, raw, via]); }, ...o });
  cleanup.push(() => r.stop());
  await until(() => r.tcp.listening);
  const connect = async () => { const s = net.connect(port, '127.0.0.1'), back: string[] = []; s.on('data', (d) => back.push(d.toString())); s.on('error', () => {}); await new Promise((ok) => s.once('connect', ok)); cleanup.push(() => { s.destroy(); }); return { s, back }; };
  return { port, got, r, connect, error: () => error };
}

describe('over the network', () => {
  it('answers each message over TCP and keeps their order', async () => {
    const w = await receiver(), { s, back } = await w.connect();
    for (let i = 0; i < 50; i++) s.write(fri({ n: String(i) }));
    await until(() => w.got.length === 50 && back.join('').split('$').length === 51);
    expect(w.got.map(([m]) => m!.count)).toEqual(Array.from({ length: 50 }, (_, i) => String(i)));
    expect(back.join('')).toBe(Array.from({ length: 50 }, (_, i) => `+SACK:${i}$`).join(''));
  });
  it('a message in two packets', async () => { const w = await receiver(), { s } = await w.connect(), t = fri(); s.write(t.slice(0, 40)); await new Promise((r) => setTimeout(r, 30)); expect(w.got).toHaveLength(0); s.write(t.slice(40)); await until(() => w.got.length === 1); });
  it('over UDP, several in one packet', async () => {
    const w = await receiver(), c = dgram.createSocket('udp4'), back: string[] = []; cleanup.push(() => { c.close(); });
    c.on('message', (d) => back.push(d.toString())); c.send(fri({ n: 'A' }) + fri({ n: 'B' }), w.port, '127.0.0.1');
    await until(() => back.length === 2); expect(back).toEqual(['+SACK:A$', '+SACK:B$']); expect(w.got[0][2]).toBe('udp');
  });
  it('over UDP without the closing $', async () => { const w = await receiver(), c = dgram.createSocket('udp4'); cleanup.push(() => { c.close(); }); c.send(fri().slice(0, -1), w.port, '127.0.0.1'); await until(() => w.got.length === 1); expect(w.got[0][0]!.imei).toBe(IMEI); });
  it('a heartbeat gets its own answer', async () => { const w = await receiver(), { s, back } = await w.connect(); s.write(`+ACK:GTHBD,C30303,${IMEI},,${SENT},0011$`); await until(() => back.length > 0); expect(back.join('')).toBe('+SACK:GTHBD,C30303,0011$'); });
  it('no answers when they are switched off', async () => { const w = await receiver({ sendSack: false }), { s, back } = await w.connect(); s.write(fri()); await until(() => w.got.length === 1); await new Promise((r) => setTimeout(r, 30)); expect(back).toEqual([]); });
  it('a browser or a port scanner does no harm, and the next tracker is heard', async () => {
    const w = await receiver(), a = await w.connect(); a.s.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n'); a.s.write(Buffer.alloc(100_000, 0x41)); a.s.destroy();
    const b = await w.connect(); b.s.write(fri()); await until(() => w.got.some(([m]) => m?.imei === IMEI));
  });
  it('one message that cannot be stored does not stop the ones after it', async () => {
    let n = 0; const seen: string[] = [], w = await receiver({ onMessage: async (m) => { if (!n++) throw new Error('disk full'); seen.push(m!.count); } }), { s } = await w.connect();
    s.write(fri({ n: '1' }) + fri({ n: '2' })); await until(() => seen.length === 1); expect(seen).toEqual(['2']);
  });
  it('a command waiting for the tracker goes out with the answer, and at once on an open connection', async () => {
    const w = await receiver({ onMessage: async () => 'AT+GTRTO=x$' }), { s, back } = await w.connect(); s.write(fri()); await until(() => back.join('').includes('AT+GTRTO'));
    w.r.connection(IMEI)!.write('AT+NOW$'); await until(() => back.join('').includes('AT+NOW$'));
    s.destroy(); await until(() => w.r.connection(IMEI) === null);
  });
  it('a tracker that connects again is reached on the new connection', async () => {
    const w = await receiver(), a = await w.connect(); a.s.write(fri()); await until(() => w.got.length === 1);
    const b = await w.connect(); b.s.write(fri({ n: '2' })); await until(() => w.got.length === 2);
    a.s.destroy(); await new Promise((r) => setTimeout(r, 30)); w.r.connection(IMEI)!.write('X$'); await until(() => b.back.join('').includes('X$'));
  });
  it('says so when another program has the port, and does not fall over', async () => {
    const port = await freePort(), other = net.createServer().listen(port, '127.0.0.1'); await new Promise((r) => other.once('listening', r)); cleanup.push(() => { other.close(); });
    let why = ''; const r = startIngest({ port, host: '127.0.0.1', sendSack: true, log: () => {}, onError: (m) => { why = m; }, onMessage: async () => {} }); cleanup.push(() => r.stop());
    await until(() => !!why); expect(why).toContain('used by another program');
  });
  it('passes every byte on to the previous server and its answers back', async () => {
    const port = await freePort(), heard: string[] = [], old = net.createServer((s) => { s.on('error', () => {}); s.on('data', (d) => { heard.push(d.toString()); s.write('+SACK:OLD$'); }); }).listen(port, '127.0.0.1'); await new Promise((r) => old.once('listening', r)); cleanup.push(() => { old.close(); });
    const w = await receiver({ upstream: { host: '127.0.0.1', port } }), { s, back } = await w.connect(); s.write(fri()); await until(() => back.length > 0 && w.got.length === 1);
    expect(heard.join('')).toBe(fri()); expect(back.join('')).toBe('+SACK:OLD$'); // the previous server answers, not we as well
  });
  it('still stores everything when the previous server is off', async () => { const w = await receiver({ upstream: { host: '127.0.0.1', port: await freePort() } }), { s } = await w.connect(); s.write(fri()); await until(() => w.got.length === 1); s.write(fri({ n: '2' })); await until(() => w.got.length === 2); });
});

describe('what is stored', () => {
  const world = () => { const s = setup(), r = new Racing(s.db, { trackPort: null }); cleanup.push(() => { r.stop(); s.db.close(); }); const put = (raw: string) => r.store(parseMessage(raw), raw); return { ...s, r, put, tracker: () => s.db.prepare('SELECT * FROM trk_trackers WHERE key = ?').get(IMEI) as any, n: () => (s.db.prepare('SELECT COUNT(*) AS n FROM trk_positions').get() as any).n }; };
  it('a new tracker appears by itself, with its name, model, place and battery', () => { const w = world(); w.put(fri({ name: 'BOAT 7' })); expect(w.tracker()).toMatchObject({ label: 'BOAT 7', model: 'GL320M', last_battery: 88, last_lat: 46.811111, last_hdop: 1 }); expect(w.n()).toBe(1); });
  it('two trackers of the same name do not get the same number', () => { const w = world(); w.put(fri({ name: '12', imei: '860000000000001' })); w.put(fri({ name: '12' })); expect(w.tracker().label).toBe(''); });
  it('the same message twice is one position', () => { const w = world(); w.put(fri()); w.put(fri()); expect(w.n()).toBe(1); expect(w.r.stats).toMatchObject({ messages: 2, fixes: 1 }); });
  it('an old stored position does not move the tracker back', () => { const w = world(); w.put(fri()); w.put(fri({ kind: 'BUFF', t: stamp(NOW - 600_000), lat: '45.1' })); expect(w.tracker().last_lat).toBe(46.811111); expect(w.n()).toBe(2); });
  it('a tracker with a wrong clock (2001, or years ahead) does not hide its later positions', () => {
    const w = world(); w.put(fri({ t: '20010101000000', lat: '10.1' })); w.put(fri({ t: '20360101000000', lat: '11.1' })); expect(w.n()).toBe(0);
    w.put(fri()); expect(w.tracker().last_lat).toBe(46.811111);
  });
  it('one some hours ahead is replaced by the next right one', () => { const w = world(); w.put(fri({ t: stamp(NOW + 5 * 3600_000), lat: '11.1' })); w.put(fri()); expect(w.tracker().last_lat).toBe(46.811111); });
  it('noise is kept for the log but makes no tracker', () => { const w = world(); w.put('GET / HTTP/1.1'); expect((w.db.prepare('SELECT COUNT(*) AS n FROM trk_trackers').get() as any).n).toBe(0); expect((w.db.prepare('SELECT message FROM trk_raw').get() as any).message).toContain('GET'); });
  it('knots, not km/h', () => { const w = world(); w.put(fri({ kmh: '18.52' })); expect((w.db.prepare('SELECT sog_kn FROM trk_positions').get() as any).sog_kn).toBeCloseTo(10, 5); });
});
