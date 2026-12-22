import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { createTeam } from '../../src/services/teams.js';
import * as fleets from '../../src/services/fleets.js';
import * as m from '../../src/services/racing/manage.js';
import { isPublicPath } from '../../src/services/racing/publicSite.js';
import { raceMapColour, raceMapTile } from '../../src/services/racing/raceMap.js';

const auth = { authorization: 'Basic ' + Buffer.from('x:regatta').toString('base64') };

async function world() {
  const s = setup();
  const teams = ['ESP', 'FRA'].map((c) => createTeam(s.db, { name: `Team ${c}`, code: c }));
  const setId = fleets.createSet(s.db, s.eventId, 'Final');
  const fleetId = fleets.createFleet(s.db, setId, 'Final');
  teams.forEach((t, i) => fleets.placeTeam(s.db, setId, { teamId: t, fleetId, position: i + 1 }));
  const raceId = m.createRace(s.db, { fleetId });
  const tracker = m.ensureTracker(s.db, 'imei-secret-1');
  m.setBoat(s.db, raceId, teams[0], { tracker1_id: tracker });
  m.insertFixes(s.db, tracker, [{ t: Date.now() - 1000, lat: -22.9, lon: -43.17 }] as m.FixIn[]);
  m.updateRace(s.db, raceId, { actual_start: Date.now() - 60_000, status: 'started' });
  const rehearsal = m.createRace(s.db, { fleetId });
  s.db.prepare('UPDATE trk_races SET notes = ? WHERE id = ?').run(m.REHEARSAL, rehearsal);
  const app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync, password: 'regatta' });
  const open = (on: boolean) => app.inject({ method: 'PUT', url: '/api/racing/public-site', headers: auth, payload: { on } });
  return { app, open, raceId, rehearsal };
}

describe('the fans’ site', () => {
  it('is closed until the operator opens it, and closes again', async () => {
    const { app, open } = await world();
    const site = async () => (await app.inject({ url: '/api/public/site' })).statusCode;
    expect(await site()).toBe(401);
    expect((await app.inject({ url: '/live' })).headers.location).toBe('/login');
    expect((await open(true)).json()).toEqual({ on: true });
    expect(await site()).toBe(200);
    await open(false);
    expect(await site()).toBe(401);
    await app.close();
  });

  it('opens nothing else: the dashboard stays behind the password, and a visitor changes nothing', async () => {
    const { app, open, raceId } = await world();
    await open(true);
    for (const url of ['/api/teams', '/api/racing/races', `/api/racing/races/${raceId}/live`, '/api/racing/public-site', '/api/settings', '/json/all', '/api/public/../teams', '/live/../api/teams', '/api/public/%2e%2e/teams']) {
      expect((await app.inject({ url })).statusCode, url).not.toBe(200);
    }
    expect((await app.inject({ method: 'PUT', url: '/api/racing/public-site', payload: { on: false } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/teams', headers: auth })).statusCode).toBe(200);
    expect(isPublicPath('POST', '/api/public/site')).toBe(false);
    await app.close();
  });

  it('shows a race without its trackers, and hides rehearsals from visitors', async () => {
    const { app, open, raceId, rehearsal } = await world();
    await open(true);
    const live = await app.inject({ url: `/api/public/races/${raceId}/live` });
    expect(live.statusCode, live.body).toBe(200);
    expect(live.json().actors.map((a: { sail: string }) => a.sail).sort()).toEqual(['ESP', 'FRA']);
    expect(live.body).not.toMatch(/imei-secret|battery|tracker/i);
    expect((await app.inject({ url: '/api/public/site' })).body).not.toMatch(/imei-secret|battery/i);
    expect((await app.inject({ url: `/api/public/races/${raceId}/tracks` })).statusCode).toBe(200);
    for (const part of ['live', 'tracks', 'analytics']) expect((await app.inject({ url: `/api/public/races/${rehearsal}/${part}` })).statusCode).toBe(404);
    expect((await app.inject({ url: `/api/public/races/${rehearsal}/live`, headers: auth })).statusCode).toBe(200);
    await app.close();
  });
});

describe('the event map', () => {
  it('turns OpenStreetMap water blue and land navy', () => {
    expect(raceMapColour([170, 211, 223])).toEqual([16, 72, 158]);
    const land = raceMapColour([242, 239, 233]);
    expect(land[2]).toBeLessThan(90);
  });

  it('rewrites only the palette of a tile, with a valid checksum', () => {
    const chunk = (type: string, data: Buffer) => {
      const b = Buffer.alloc(12 + data.length);
      b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
      b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
      return b;
    };
    const sig = Buffer.from('89504e470d0a1a0a', 'hex'), idat = chunk('IDAT', Buffer.from([1, 2, 3]));
    const out = raceMapTile(Buffer.concat([sig, chunk('PLTE', Buffer.from([170, 211, 223])), idat]));
    expect(out).toEqual(Buffer.concat([sig, chunk('PLTE', Buffer.from([16, 72, 158])), idat]));
    const plain = Buffer.concat([sig, idat]);
    expect(raceMapTile(plain)).toBe(plain);
  });
});
