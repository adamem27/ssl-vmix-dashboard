// Trackers through the cloud: two dashboards, one receives the trackers, the other takes the messages from it.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { attachRelay, relayUrl } from '../../src/services/racing/relay.js';
import { Racing } from '../../src/services/racing/service.js';
import { networkView } from '../../src/services/racing/network.js';
import { parseMessage } from '../../src/services/racing/parser.js';
import { LiveRaces } from '../../src/services/racing/live.js';
import * as m from '../../src/services/racing/manage.js';
import { createTeam } from '../../src/services/teams.js';
import * as fleets from '../../src/services/fleets.js';

const undo: (() => unknown)[] = [];
afterEach(async () => { for (const f of undo.splice(0).reverse()) await f(); });
const until = async (ok: () => boolean, ms = 4000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 15)); } };

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:T]|\.\d+Z/g, '');
const fri = (imei: string, t: number, lat = -22.9) => `+RESP:GTFRI,300200,${imei},GL300,0,0,1,1,1,10.0,90,5.0,-43.150000,${lat.toFixed(6)},${stamp(t)},0724,0011,1234,ABCD,,90,${stamp(t)},0001$`;
const IMEI = '862000000000011';

const cloudSide = async (password = 'secret', copy: (() => void) | null = null) => {
  const { db, ctx } = setup(), racing = new Racing(db), sent: string[] = [];
  let port = 0, server: http.Server;
  const up = async () => {
    server = http.createServer();
    const wss = attachRelay(server, ctx, { password, command: (imei, text) => sent.push(`${imei} ${text}`), copy, everyMs: 20 });
    await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
    const down = async () => { wss.clients.forEach((c) => c.terminate()); await new Promise((r) => server.close(r)); };
    undo.push(async () => { if (server.listening) await down(); });
    return down;
  };
  let down = await up();
  undo.push(() => racing.stop());
  return { db, sent, url: () => `http://127.0.0.1:${port}`, down: () => down(), up: async () => { down = await up(); }, hear: (raw: string) => racing.store(parseMessage(raw), raw, 'tcp 1.2.3.4:5') };
};
const studioSide = () => {
  const { db } = setup(), racing = new Racing(db, { log: () => {} });
  (racing.relay as any).o.retryMs = 50;
  racing.start(); undo.push(() => racing.stop());
  const fixes = () => (db.prepare('SELECT COUNT(*) AS n FROM trk_positions').get() as { n: number }).n;
  return { db, racing, relay: racing.relay, fixes };
};

describe('trackers through the cloud', () => {
  it('takes every message once, also those of a break in the connection', async () => {
    const cloud = await cloudSide(), studio = studioSide(), t0 = Date.now() - 60_000;
    expect(parseMessage(fri(IMEI, t0))?.fixes).toHaveLength(1);
    cloud.hear(fri(IMEI, t0));
    studio.relay.set({ url: cloud.url(), password: 'secret' });
    await until(() => studio.fixes() === 1);
    expect(studio.relay.status()).toMatchObject({ on: true, state: 'connected', messages: 1, hasPassword: true });
    expect(JSON.stringify(studio.relay.status())).not.toContain('secret');

    await cloud.down();
    await until(() => studio.relay.status().state === 'error');
    for (let i = 1; i <= 1200; i++) cloud.hear(fri(IMEI, t0 + i * 1000)); // more than one batch
    await cloud.up();
    await until(() => studio.fixes() === 1201);
    expect(studio.relay.status().messages).toBe(1201);

    // the studio started again goes on from where it was
    const again = new Racing(studio.db, { log: () => {} });
    studio.racing.stop(); again.start(); undo.push(() => again.stop());
    cloud.hear(fri(IMEI, t0 + 2_000_000));
    await until(() => again.relay.status().messages === 1);
    expect(studio.fixes()).toBe(1202);
  });

  it('does not pass on what came from a cloud itself, and starts afresh with another database', async () => {
    const cloud = await cloudSide(), studio = studioSide();
    cloud.db.prepare('INSERT INTO trk_raw (received_at, tracker_key, remote, message) VALUES (?, ?, ?, ?)').run(Date.now(), IMEI, 'cloud tcp 9.9.9.9:1', fri(IMEI, Date.now()));
    cloud.hear(fri(IMEI, Date.now() - 5000));
    studio.db.prepare(`INSERT INTO settings (key, value) VALUES ('racing.relayPlace', ?)`).run(JSON.stringify({ url: cloud.url(), log: 'another', seq: 999 }));
    studio.relay.set({ url: cloud.url(), password: 'secret' });
    await until(() => studio.fixes() === 1);
    await new Promise((r) => setTimeout(r, 80));
    expect(studio.relay.status().messages).toBe(1);
  });

  it('says why it cannot connect', async () => {
    const cloud = await cloudSide(), open = await cloudSide(''), studio = studioSide();
    studio.relay.set({ url: cloud.url(), password: 'wrong' });
    await until(() => studio.relay.status().error === 'the password is wrong');
    studio.relay.set({ url: open.url(), password: 'x' });
    await until(() => /has no password/.test(studio.relay.status().error));
    expect(() => studio.relay.set({ url: 'http://other:4310' })).toThrow(/password/); // the saved one is not sent elsewhere
    expect(studio.relay.set({ on: false })).toMatchObject({ on: false, state: 'off', error: '' });
  });

  it('passes a tracker profile set in the studio, and nothing else', async () => {
    const cloud = await cloudSide(), studio = studioSide();
    studio.relay.set({ url: cloud.url(), password: 'secret' });
    cloud.hear(fri(IMEI, Date.now() - 9000));
    await until(() => studio.fixes() === 1);
    studio.db.prepare(`UPDATE trk_trackers SET model = 'GL320M', collect_s = 1, send_s = 5, profile_state = 'waiting', profile_serial = '0A01' WHERE key = ?`).run(IMEI);
    cloud.hear(fri(IMEI, Date.now()));
    await until(() => cloud.sent.length === 1);
    expect(cloud.sent[0]).toMatch(new RegExp(`^${IMEI} AT\\+GTFRI=gl300,.*,0A01\\$$`));
    (studio.relay as any).ws.send(JSON.stringify({ type: 'command', imei: IMEI, text: 'AT+GTRTO=gl320m,4,,,,,,0A02$' }));
    (studio.relay as any).ws.send(JSON.stringify({ type: 'command', imei: IMEI, text: 'AT+GTFRI=gl320m,1$AT+GTRTO=gl320m,4$' }));
    await new Promise((r) => setTimeout(r, 80));
    expect(cloud.sent).toHaveLength(1);
  });

  it('reads the address as people type it', () => {
    expect(relayUrl('tracks.example.com/racing')).toBe('https://tracks.example.com');
    expect(relayUrl('203.0.113.7:4310')).toBe('http://203.0.113.7:4310');
    expect(() => relayUrl('')).toThrow(); expect(() => relayUrl('ftp://x')).toThrow();
  });
});

describe('the addresses for the other computers', () => {
  const nets = { lo: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }], docker: [{ family: 'IPv4', internal: false, address: '172.17.0.1' }], en0: [{ family: 'IPv4', internal: false, address: '192.168.1.11' }, { family: 'IPv6', internal: false, address: 'fe80::1' }] } as any;
  it('lists them when the dashboard is open to the network, the studio one first', () => {
    expect(networkView({ address: '0.0.0.0', port: 4310, family: 'IPv4' }, nets)).toEqual({ open: true, port: 4310, addresses: ['http://192.168.1.11:4310', 'http://172.17.0.1:4310'] });
    expect(networkView({ address: '127.0.0.1', port: 4310, family: 'IPv4' }, nets)).toMatchObject({ open: false, addresses: [] });
  });
});

describe('the copy of the studio in the cloud', () => {
  const studio = async () => {
    const s = studioSide(); (s.relay as any).o.copyMs = 20;
    const ev = (s.db.prepare('SELECT id FROM events WHERE is_active = 1').get() as { id: string }).id;
    const teams = ['ESP', 'FRA'].map((code) => createTeam(s.db, { name: `Team ${code}`, code }));
    const set = fleets.createSet(s.db, ev, 'Finals'), fleetId = fleets.createFleet(s.db, set, 'R1 A');
    teams.forEach((teamId, i) => fleets.placeTeam(s.db, set, { teamId, fleetId, position: i + 1 }));
    m.ensureTracker(s.db, 'only-here'); // so the numbers differ between the two databases
    const tracker = m.ensureTracker(s.db, IMEI, { label: 'ESP' });
    m.setTeamTracker(s.db, ev, teams[0], 1, tracker);
    s.db.prepare(`UPDATE trk_trackers SET phone = '+48600100200', pin = '9753' WHERE id = ?`).run(tracker);
    const mark = (name: string, lat: number, lon: number) => m.saveMark(s.db, ev, { name, role: 'mark', lat, lon }) as number;
    const a = mark('Pin', -22.9, -43.151), b = mark('Boat', -22.9, -43.149);
    const raceId = m.createRace(s.db, { fleetId });
    m.setCourse(s.db, raceId, [{ kind: 'start_line', mark_a_id: a, mark_b_id: b, label: 'Start' }, { kind: 'finish_line', mark_a_id: a, mark_b_id: b, label: 'Finish' }]);
    return { ...s, ev, teams, raceId, a, b };
  };

  it('works the race out from the studio settings and its own positions; a change goes there at once', async () => {
    let changes = 0;
    const cloud = await cloudSide('secret', () => { changes++; }), s = await studio();
    createTeam(cloud.db, { name: 'Left over', code: 'ESP' }); // replaced, though it has the same code
    cloud.hear(fri(IMEI, Date.now() - 3000));
    s.relay.set({ url: cloud.url(), password: 'secret' });
    await until(() => s.relay.status().copy?.at != null);
    const live = new LiveRaces(cloud.db); undo.push(() => live.stop());
    const esp = live.snapshot(s.raceId)!.actors.find((x) => x.sail === 'ESP')!;
    expect(esp.lat).toBeCloseTo(-22.9, 3);
    expect((cloud.db.prepare('SELECT code, name FROM teams ORDER BY code').all() as any[]).map((t) => t.name)).toEqual(['Team ESP', 'Team FRA']);
    expect(JSON.stringify(cloud.db.prepare('SELECT * FROM trk_trackers').all())).not.toMatch(/600100200|9753/);

    // two buoys swap names, a boat is out
    const n = changes;
    s.db.prepare(`UPDATE trk_marks SET name = 'x' WHERE id = ?`).run(s.a); s.db.prepare(`UPDATE trk_marks SET name = 'Pin' WHERE id = ?`).run(s.b); s.db.prepare(`UPDATE trk_marks SET name = 'Boat' WHERE id = ?`).run(s.a);
    m.setBoat(s.db, s.raceId, s.teams[1], { committee_status: 'DNF' });
    await until(() => changes > n && (cloud.db.prepare('SELECT committee_status AS c FROM trk_race_boats WHERE team_id = ?').get(s.teams[1]) as any).c === 'DNF');
    expect(cloud.db.prepare('SELECT name FROM trk_marks WHERE id = ?').get(s.b)).toEqual({ name: 'Pin' });
    expect(cloud.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    s.db.prepare('DELETE FROM trk_races WHERE id = ?').run(s.raceId);
    await until(() => (cloud.db.prepare('SELECT COUNT(*) AS n FROM trk_races').get() as any).n === 0);
  });

  it('leaves a dashboard with its own races alone, and lets only one studio feed the copy', async () => {
    const own = await cloudSide(), s = await studio();
    s.relay.set({ url: own.url(), password: 'secret' });
    await until(() => s.relay.status().state === 'connected');
    await new Promise((r) => setTimeout(r, 80));
    expect(s.relay.status().copy).toBeNull();
    expect((own.db.prepare('SELECT COUNT(*) AS n FROM trk_races').get() as any).n).toBe(0);

    const cloud = await cloudSide('secret', () => {}), spare = await studio();
    s.relay.set({ url: cloud.url(), password: 'secret' });
    await until(() => s.relay.status().copy?.at != null);
    spare.relay.set({ url: cloud.url(), password: 'secret' });
    await until(() => /another dashboard/.test(spare.relay.status().copy?.error ?? ''));
    expect((cloud.db.prepare('SELECT id FROM teams').all() as any[]).map((t) => t.id).sort()).toEqual([...s.teams].sort());
  });
});
