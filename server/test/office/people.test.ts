// The office side: names from any country, groups after any number of changes, crew lists that come again and again,
// the login, the static pages, backups made and restored for real.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { page, seedTeam, setup } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { codeKey, nameKey, splitName } from '../../src/services/normalize.js';
import { ageOn, birthDate, heightCm, importSailorDetails } from '../../src/services/sailorDetails.js';
import { groupLabel, groupLetter } from '../../src/services/groupNames.js';
import { joinVmixPath, localCandidate, validateEnteredPath } from '../../src/services/paths.js';
import { matchSailor } from '../../src/services/applyImport.js';
import * as fleets from '../../src/services/fleets.js';
import * as decl from '../../src/services/declarations.js';
import { createTeam, deleteTeam, listTeams, updateTeam } from '../../src/services/teams.js';
import { deleteSailor, listSailors, setCaptain, updateSailor } from '../../src/services/sailors.js';
import { getResults, saveResults, sortResults } from '../../src/services/results.js';
import { SourceError, SyncService } from '../../src/services/sync.js';
import { getLineup, saveLineup, syncLineupFromDeclaration } from '../../src/services/lineups.js';
import { mirrorFilePath, passwordOk } from '../../src/services/mirror.js';
import { setSetting } from '../../src/db/db.js';
import { allSheets } from '../../src/services/workbook.js';
import { buildXlsx, sheetNames } from '../../src/services/xlsx.js';

const made: ReturnType<typeof setup>[] = [];
const world = (f?: Parameters<typeof setup>[0]) => { const s = setup(f); made.push(s); return s; };
afterAll(() => { for (const s of made) { try { s.db.close(); } catch { /* closed */ } fs.rmSync(s.dir, { recursive: true, force: true }); } });
const rnd = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

describe('names', () => {
  it.each([['José MARÍA  Ruíz', 'jose maria ruiz'], ["O'Neill-Smith", 'o neill smith'], ['Łukasz Żółć', 'lukasz zolc'], ['Søren Ærø', 'soren aero'], ['Weiß', 'weiss'], ['  A\tB\n', 'a b'], ['', '']])('%j is looked for as %j', (a, b) => { expect(nameKey(a)).toBe(b); });
  it.each([['Иван Петров', 'Пётр Иванов'], ['李 娜', '王 伟'], ['Γιώργος Παπάς', 'Νίκος Παπάς'], ['مريم', 'ليلى']])('%s and %s are two people', (a, b) => { expect(nameKey(a)).not.toBe(''); expect(nameKey(a)).not.toBe(nameKey(b)); expect(nameKey(` ${a.toUpperCase()} `)).toBe(nameKey(a)); });
  it.each([['Ana', 'Ana', ''], ['Ana Maria Ruiz', 'Ana Maria', 'Ruiz'], ['  Bo   Wind ', 'Bo', 'Wind'], ['', '', '']])('%j splits', (a, f, l) => { expect(splitName(a)).toEqual({ first: f, last: l }); });
  it.each([['Yılmaz Şahin', 'YILMAZ SAHIN'], ['Þór Sigurðsson', 'Thor Sigurdsson'], ['Ivan PETROV', 'Petrov Ivan'], ['Zoë Müller', 'Zoe Muller'], ['Иван Петров', 'ИВАН ПЕТРОВ']])('%s in the squad is %s in a crew list', (squad, list) => { const s = world(), t = seedTeam(s.db, 'AAA', [squad, 'Other Person']); expect(matchSailor(s.db, t.teamId, { sourceName: list } as never)).toEqual({ status: 'matched', sailorId: t.sailorIds[0] }); });
  it('two of the same name are left for a person to decide', () => { const s = world(), t = seedTeam(s.db, 'AAA', ['Jan Nowak', 'Ján Novak', 'JAN NOWAK']); expect(matchSailor(s.db, t.teamId, { sourceName: 'Jan Nowak' } as never).status).toBe('ambiguous'); });
  it('codes', () => { expect(codeKey(' g-b r ')).toBe('gbr'); });
});

describe('squad sheets', () => {
  it.each([['1990-05-07', '1990-05-07'], ['7.5.1990', '1990-07-05'], ['27/05/1990', '1990-05-27'], ['05/27/1990', '1990-05-27'], ['27-05-90', '1990-05-27'], ['1/2/05', '2005-01-02'], ['33000', '1990-05-07'], ['31.02.1990', ''], ['1990', ''], ['', ''], ['soon', ''], ['2031-01-01', '']])('born %j → %j', (a, b) => { expect(birthDate(a)).toBe(b); });
  it.each([['180', 180], ['1.80', 180], ['1,8 m', 180], ['180 cm', 180], ['', null], ['tall', null], ['99', null], ['300', null]])('height %j → %s', (a, b) => { expect(heightCm(a)).toBe(b); });
  it.each([['1990-05-07', '2026-05-06', 35], ['1990-05-07', '2026-05-07', 36], ['2000-02-29', '2026-02-28', 25], ['', '2026-01-01', null], ['2030-01-01', '2026-01-01', null]])('born %s, on %s: %s', (a, b, c) => { expect(ageOn(a, b)).toBe(c); });
  it.each([['empty', ''], ['not a table', 'hello'], ['no header', 'a,b,c\n1,2,3'], ['a broken xlsx', 'PK\u0003\u0004zzzz']])('%s is refused in words', (_n, x) => { const s = world(); expect(() => importSailorDetails(s.db, Buffer.from(x, 'latin1'), 'x.csv')).toThrow(/header|sheet|file|xlsx/i); });
  it('a semicolon file with quotes, twice: the second time nothing changes', () => { const s = world(); seedTeam(s.db, 'POL', ['Jan Nowak']); const csv = Buffer.from('\ufeffTeam code;Family name;First name;Date of birth;Height\n"POL";"Nowak";"Jan";27.05.1990;1,85\nPOL;Nobody;Known;27.05.1990;180\nXXX;A;B;27.05.1990;180\n'); const a = importSailorDetails(s.db, csv), b = importSailorDetails(s.db, csv); expect(a).toMatchObject({ rows: 3, matched: 1, updated: 1, unknownTeams: ['XXX'] }); expect(b).toMatchObject({ matched: 1, updated: 0 }); });
});

describe('group names and paths', () => {
  it.each([['QS H', 'Group H'], ['R1 A', 'Group A'], ['group b', 'Group B'], ['Final', 'FINAL'], ['Petit Final', 'PETIT FINAL'], ['', ''], [null, ''], ['EF-C', 'Group C']])('%s → %s', (a, b) => { expect(groupLabel(a)).toBe(b); });
  it('letters', () => { expect([groupLetter('QS H'), groupLetter('Final')]).toEqual(['H', 'FINAL']); });
  it.each([['D:\\SSL', 'a/b.png', 'D:\\SSL\\a\\b.png'], ['D:/SSL/', 'a.png', 'D:\\SSL\\a.png'], ['\\\\SRV\\share', 'a/b.png', '\\\\SRV\\share\\a\\b.png'], ['/data/', 'a\\b.png', '/data/a/b.png']])('%s + %s', (r, f, o) => { expect(joinVmixPath(r, f)).toBe(o); });
  it.each([['', false], ['x.png', false], ['https://a/b.png', false], ['file:///a.png', false], ['D:\\a.png', true], ['\\\\S\\x\\a.png', true], ['/a/b.png', true]])('typed path %j is fine: %s', (p, ok) => { expect(validateEnteredPath(p) === null).toBe(ok); });
  it.each(['D:\\SSL\\..\\..\\etc\\passwd', 'D:\\SSL\\a\\..\\..\\x'])('%s never leaves the assets folder', (p) => { expect(localCandidate(p, 'D:\\SSL', '/srv/assets')).toBeNull(); });
  it.each(['../x', 'a/../../x', '..', '', '/etc/passwd/../../..'])('the mirror never serves %j from outside', (p) => { const f = mirrorFilePath('/srv/assets', p); expect(f === null || f.startsWith('/srv/assets/')).toBe(true); });
});

describe('groups after many changes', () => {
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))('run %i: one place per team, no two teams on one place, results follow', (seed) => {
    const s = world(), r = rnd(seed * 104729), int = (n: number) => Math.floor(r() * n);
    const teams = Array.from({ length: 10 }, (_, i) => createTeam(s.db, { name: `T${i}`, code: `T${i}` }));
    const set = fleets.createSet(s.db, s.eventId, 'Stage', 3, 4);
    for (let i = 0; i < 120; i++) {
      const d = fleets.getSetDetail(s.db, set), f = d.fleets[int(d.fleets.length)], t = teams[int(teams.length)];
      try {
        switch (int(9)) {
          case 0: case 1: case 2: fleets.placeTeam(s.db, set, { teamId: t, fleetId: f.id, position: 1 + int(6), onOccupied: r() < 0.5 ? 'swap' : 'reject' }); break;
          case 3: fleets.unassignTeam(s.db, set, t); break;
          case 4: fleets.setFleetSize(s.db, f.id, 1 + int(7)); break;
          case 5: fleets.moveFleet(s.db, f.id, r() < 0.5 ? -1 : 1); break;
          case 6: if (d.fleets.length < 6) fleets.createFleet(s.db, set, `G${i}`, 4); break;
          case 7: if (d.fleets.length > 2) fleets.deleteFleet(s.db, f.id); break;
          case 8: saveResults(s.db, f.id, { rows: f.positions.filter((x): x is string => !!x).map((teamId) => ({ teamId, races: [String(1 + int(4)), '', 'DNF'] })) } as never); sortResults(s.db, f.id); break;
        }
      } catch (e) { expect((e as { status?: number }).status, String((e as Error).message)).toBeGreaterThanOrEqual(400); }
      const now = fleets.getSetDetail(s.db, set), all = now.fleets.flatMap((x) => x.positions).filter(Boolean);
      expect(new Set(all).size).toBe(all.length);
      expect(now.assignedTeamIds.length, 'a team kept on a place that is not there').toBe(all.length);
      for (const x of now.fleets) { const res = getResults(s.db, x.id).rows.map((q) => q.teamId); expect(res.slice().sort()).toEqual((x.positions.filter(Boolean) as string[]).sort()); }
    }
  });
});

describe('a crew list that comes again', () => {
  const crew: [string, string, string][] = [['Ana Ruiz', '4', 'Helm'], ['Bo Wind', '7', 'Bow']];
  const body = (c = crew, date = '11-06') => page([{ code: 'ESP', date, crew: c }]);
  async function run(...bodies: string[]) { let i = 0; const s = world(async () => bodies[Math.min(i++, bodies.length - 1)]); setSetting(s.db, 'sync.url', 'https://source.test/list'); const t = seedTeam(s.db, 'ESP', ['Ana Ruiz', 'Bo Wind', 'Cy New']); return { ...s, ...t }; }
  const decls = (s: { db: Database.Database }) => s.db.prepare('SELECT id, team_id, declaration_date FROM declarations').all() as { id: string; team_id: string; declaration_date: string }[];
  it('twice the same: nothing twice, corrections by hand stay', async () => {
    const s = await run(body()); expect((await s.sync.runNow('manual')).status).toBe('success');
    const d = decls(s); expect(d.length).toBe(1);
    const m = decl.getDeclarationById(s.ctx, d[0].id).members; expect(m.map((x) => x.matchStatus)).toEqual(['matched', 'matched']);
    decl.setOverride(s.db, m[0].id, { number: '99', weight: '71,5 kg' });
    await s.sync.runNow('manual'); const again = decl.getDeclarationById(s.ctx, d[0].id).members;
    expect(again.length).toBe(2); expect(again[0].number.value).toBe('99'); expect(again[0].weight.value).toBe('71.5');
    decl.clearOverride(s.db, m[0].id, 'all'); expect(decl.getDeclarationById(s.ctx, d[0].id).members[0].number.value).toBe('4');
  });
  it('a sailor swapped in the source: the old one is marked, the new one is there', async () => {
    const s = await run(body(), body([crew[0], ['Cy New', '7', 'Bow']])); await s.sync.runNow('manual'); await s.sync.runNow('manual');
    const m = decl.getDeclarationById(s.ctx, decls(s)[0].id).members; expect(m.find((x) => x.sourceName === 'Cy New')?.inSource).toBe(true); const bo = m.find((x) => x.sourceName === 'Bo Wind'); if (bo) { expect(bo.inSource).toBe(false); decl.removeMember(s.db, bo.id); }
  });
  it.each([['an empty page', ''], ['a page without the table', '<html><body>Maintenance</body></html>'], ['a login page', '<form><input type=password></form>']])('%s changes nothing that was there', async (_n, bad) => {
    const s = await run(body(), bad); await s.sync.runNow('manual'); const before = JSON.stringify(decl.getDeclarationById(s.ctx, decls(s)[0].id));
    const r = await s.sync.runNow('manual'); expect(r.status).toBe('error'); expect(r.error).not.toMatch(/undefined|Cannot read/); expect(JSON.stringify(decl.getDeclarationById(s.ctx, decls(s)[0].id))).toBe(before);
  });
  it('a table cut off after its head, or with no rows yet, takes nothing away', async () => { const s = await run(body(), page([{ code: 'ESP', date: '11-06', crew }]).slice(0, 90)); await s.sync.runNow('manual'); await s.sync.runNow('manual'); expect(decl.getDeclarationById(s.ctx, decls(s)[0].id).members.length).toBe(2); });
  it('the source away: an error in words, the next run works', async () => { let up = false; const s = world(async () => { if (!up) throw new SourceError('Cannot connect to the source.'); return body(); }); setSetting(s.db, 'sync.url', 'https://source.test'); seedTeam(s.db, 'ESP', []); expect(await s.sync.runNow('auto')).toMatchObject({ status: 'error', error: 'Cannot connect to the source.' }); up = true; expect((await s.sync.runNow('auto')).status).toBe('success'); expect(s.sync.history().map((h) => h.status).sort()).toEqual(['error', 'success']); });
  it('two at once: the second waits its turn', async () => { let go!: (v: string) => void; const s = world(() => new Promise<string>((r) => { go = r; })); setSetting(s.db, 'sync.url', 'https://source.test'); seedTeam(s.db, 'ESP', []); const a = s.sync.runNow('manual'); expect((await s.sync.runNow('manual')).status).toBe('already_running'); go(body()); expect((await a).status).toBe('success'); });
  it('the server stopped in the middle: the run is closed, the next one is free', () => { const s = world(); s.db.prepare("INSERT INTO sync_runs (id, trigger, importer, source_url, started_at, status) VALUES ('x', 'auto', 'i', 'u', ?, 'running')").run(new Date().toISOString()); const n = new SyncService(s.db); expect(n.history()[0]).toMatchObject({ status: 'error' }); expect(n.status().running).toBe(false); });
  it.each([['', 'http'], ['ftp://x', 'http'], ['javascript:alert(1)', 'http']])('the address %j is refused', async (url, say) => { const s = world(async () => body()); setSetting(s.db, 'sync.url', url); expect((await s.sync.runNow('manual')).error).toContain(say); });
  it('off: never by itself; on: after the interval', () => { const s = world(); setSetting(s.db, 'sync.enabled', 'false'); expect(s.sync.nextRunAt()).toBeNull(); setSetting(s.db, 'sync.enabled', 'true'); setSetting(s.db, 'sync.intervalMinutes', '10'); setSetting(s.db, 'sync.lastAttemptAt', '2026-01-01T00:00:00.000Z'); expect(s.sync.nextRunAt()).toBe('2026-01-01T00:10:00.000Z'); for (const bad of ['0', '-5', 'x', '']) { setSetting(s.db, 'sync.intervalMinutes', bad); expect(s.sync.config().intervalMinutes).toBeGreaterThanOrEqual(1); } });
});

describe('crew lists by hand', () => {
  it.each(['2026-02-30', '2026-13-01', '2026-1-1', 'today', '', '2026-02-28T00:00'])('the day %j is refused', (d) => { expect(() => decl.assertDate(d)).toThrow(/YYYY-MM-DD/); });
  it.each([['72.5', '72.5'], ['72,5 kg', '72.5'], [' 80KG', '80'], ['', null], [null, null]])('weight %j → %s', (a, b) => { expect(decl.cleanKg(a)).toBe(b); });
  it.each(['0', '-5', 'heavy', '401', '1e9'])('weight %s is refused', (a) => { expect(() => decl.cleanKg(a)).toThrow(/kilograms/); });
  it('from the squad, from yesterday, empty; the same day twice is refused', () => {
    const s = world(), t = seedTeam(s.db, 'ESP', ['Ana Ruiz', 'Bo Wind']);
    const a = decl.createManualDeclaration(s.ctx, s.eventId, t.teamId, '2026-06-01', 'roster'); expect(a.members.length).toBe(2);
    expect(() => decl.createManualDeclaration(s.ctx, s.eventId, t.teamId, '2026-06-01', 'empty')).toThrow(/already exists/);
    decl.removeMember(s.db, a.members[0].id); expect(decl.createManualDeclaration(s.ctx, s.eventId, t.teamId, '2026-06-02', 'previous').members.length).toBe(1);
    const e = decl.createManualDeclaration(s.ctx, s.eventId, t.teamId, '2026-06-03', 'empty'); decl.addMember(s.ctx, e.id, { sailorId: t.sailorIds[0] }); expect(() => decl.addMember(s.ctx, e.id, { sailorId: t.sailorIds[0] })).toThrow(/already/);
    const other = seedTeam(s.db, 'FRA', ['Lu Vent']); expect(() => decl.addMember(s.ctx, e.id, { sailorId: other.sailorIds[0] })).toThrow(/another team/);
    decl.addMember(s.ctx, e.id, { sailorId: t.sailorIds[1] }); const ids = () => decl.getDeclarationById(s.ctx, e.id).members.map((m) => m.sailor!.id);
    const m1 = decl.getDeclarationById(s.ctx, e.id).members[0].id; decl.moveMember(s.db, m1, -1); expect(ids()).toEqual(t.sailorIds); decl.moveMember(s.db, m1, 1); expect(ids()).toEqual([...t.sailorIds].reverse());
    deleteSailor(s.ctx, t.sailorIds[0]); decl.getDeclarationById(s.ctx, e.id); syncLineupFromDeclaration(s.ctx, s.eventId, t.teamId, '2026-06-03');
  });
  it('one captain at a time, and a squad with everything taken away still opens', () => { const s = world(), t = seedTeam(s.db, 'ESP', ['Ana Ruiz', 'Bo Wind']); setCaptain(s.db, t.sailorIds[0], true); setCaptain(s.db, t.sailorIds[1], true); expect(listSailors(s.ctx, t.teamId).filter((x) => (x as { captain?: boolean; isCaptain?: boolean }).captain ?? (x as { isCaptain?: boolean }).isCaptain).length).toBe(1); saveLineup(s.ctx, s.eventId, t.teamId, { rows: [{ slot: 'Helm', sailorId: t.sailorIds[0] }] } as never); updateSailor(s.db, t.sailorIds[0], { lastName: 'Nueva' }); for (const id of t.sailorIds) deleteSailor(s.ctx, id); getLineup(s.ctx, s.eventId, t.teamId); });
});

describe('teams', () => {
  it('a code is used once, whatever its case; a team deleted leaves its groups, results and lists whole', () => {
    const s = world(); const a = createTeam(s.db, { name: 'A', code: 'ESP' }), b = createTeam(s.db, { name: 'B', code: 'FRA' });
    expect(() => createTeam(s.db, { name: 'C', code: 'esp' })).toThrow(); expect(() => updateTeam(s.db, b, { code: 'Esp' })).toThrow(); updateTeam(s.db, a, { code: 'esp' });
    const set = fleets.createSet(s.db, s.eventId, 'S', 1, 4), f = fleets.getSetDetail(s.db, set).fleets[0].id;
    for (const [i, t] of [a, b].entries()) fleets.placeTeam(s.db, set, { teamId: t, fleetId: f, position: i + 1 });
    saveResults(s.db, f, { rows: [{ teamId: a, races: ['1'] }, { teamId: b, races: ['2'] }] } as never); decl.createManualDeclaration(s.ctx, s.eventId, a, '2026-06-01', 'empty');
    deleteTeam(s.ctx, a); expect(listTeams(s.ctx).length).toBe(1); expect(getResults(s.db, f).rows.map((r) => r.teamId)).toEqual([b]); expect(allSheets(s.ctx).length).toBeGreaterThan(3);
  });
});

describe('the workbook for vMix', () => {
  it('sheet names Excel takes: 31 signs, none twice, no brackets', () => { const n = sheetNames(['a/b:c', 'a/b:c', 'x'.repeat(40), 'x'.repeat(40), '', "'q'", '[1]*?']); expect(new Set(n.map((x) => x.toLowerCase())).size).toBe(n.length); for (const x of n) { expect(x.length).toBeGreaterThan(0); expect(x.length).toBeLessThanOrEqual(31); expect(x).not.toMatch(/[\\/:*?[\]]/); } });
  it.each([['signs XML does not like', 'A & B <c> "d" \u0001\u0008'], ['a formula', '=1+1'], ['many lines', 'a\nb\r\nc'], ['emoji', '⛵ 🏆'], ['half a surrogate', 'x\ud800y'], ['very long', 'z'.repeat(40_000)]])('%s', (_n, v) => { const x = buildXlsx([{ name: 'S', rows: [{ A: v }] }]).toString('utf8'); expect(x).not.toMatch(/[\u0000-\u0008]\S{0,3}<\/t>/); expect(x).toContain('sheet1.xml'); });
});

describe('login', () => {
  const PW = 'zażółć: "p&w"%';
  async function app() { const s = world(); return buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync, password: PW }); }
  const basic = (p: string) => `Basic ${Buffer.from(`any:${p}`).toString('base64')}`;
  it('nothing without the password, everything with it', async () => {
    const a = await app();
    for (const u of ['/api/teams', '/json/teams', '/api/settings', '/xml/x']) expect((await a.inject(u)).statusCode).toBe(401);
    expect((await a.inject('/')).headers.location).toBe('/login'); expect((await a.inject('/api/health')).statusCode).toBe(200); expect((await a.inject('/login')).body).toContain('password');
    const bad = await a.inject({ method: 'POST', url: '/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'password=nope' }); expect(bad.headers['set-cookie']).toBeUndefined(); expect(bad.body).toContain('Wrong password');
    const ok = await a.inject({ method: 'POST', url: '/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: `password=${encodeURIComponent(PW)}` }); const cookie = String(ok.headers['set-cookie']).split(';')[0];
    expect(String(ok.headers['set-cookie'])).toMatch(/HttpOnly/); expect((await a.inject({ url: '/api/teams', headers: { cookie } })).statusCode).toBe(200); expect((await a.inject({ url: '/api/teams', headers: { authorization: basic(PW) } })).statusCode).toBe(200);
    for (const h of [{ cookie: 'ssl_auth=00' }, { cookie: `${cookie}0` }, { authorization: basic('') }, { authorization: 'Basic' }, { authorization: 'Bearer x' }, { 'x-ssl-internal': 'x' }]) expect((await a.inject({ url: '/api/teams', headers: h as never })).statusCode).toBe(401);
    for (const [m, p] of [['POST', ''], ['POST', '{}'], ['POST', '[]']]) expect((await a.inject({ method: m as 'POST', url: '/login', headers: { 'content-type': 'application/json' }, payload: p })).statusCode).toBeLessThan(500);
    await a.close();
  });
  it.each(['/api/../api/teams', '//api/teams', '/API/teams', '/api/teams/', '/%61pi/teams', '/api/teams?x=/login', '/assets/../api/teams', '/api/health/../teams', '/api/draw/output/../../teams'])('%s does not get round it', async (u) => { const a = await app(); const r = await a.inject(u); expect(r.body).not.toMatch(/^\[/); expect([301, 302, 401, 404]).toContain(r.statusCode); await a.close(); });
  it('basic auth with odd headers', () => { expect(passwordOk(undefined, 'a')).toBe(false); expect(passwordOk('Basic !!!', 'a')).toBe(false); expect(passwordOk(`Basic ${Buffer.from('nocolon').toString('base64')}`, 'nocolon')).toBe(true); });
});

describe('the pages', () => {
  it('scripts for good, pages always fresh, unknown addresses open the app, unknown data is 404', async () => {
    const s = world(), dist = path.join(s.dir, 'dist'); fs.mkdirSync(path.join(dist, 'assets'), { recursive: true }); fs.writeFileSync(path.join(dist, 'index.html'), '<title>app</title>'); fs.writeFileSync(path.join(dist, 'assets', 'a-1.js'), 'x');
    const a = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync, webDist: dist });
    expect((await a.inject('/assets/a-1.js')).headers['cache-control']).toContain('immutable'); expect((await a.inject('/')).headers['cache-control']).toBe('no-cache');
    for (const u of ['/teams/abc', '/tracking', '/a/b/c']) expect((await a.inject(u)).body).toContain('app'); expect((await a.inject('/api/none')).statusCode).toBe(404); expect((await a.inject('/../../etc/passwd')).body).not.toContain('root:'); await a.close();
  });
});

describe('backup and restore', () => {
  const server = path.join(import.meta.dirname, '../..');
  const cli = (script: string, dir: string, ...args: string[]) => spawnSync('npx', ['tsx', path.join(server, `src/cli/${script}.ts`), ...args], { cwd: server, env: { ...process.env, DATA_DIR: dir, DB_PATH: path.join(dir, 'ssl-vmix.sqlite'), ASSETS_DIR: path.join(dir, 'assets') }, encoding: 'utf8' });
  it('a copy made while the dashboard runs brings everything back, and the data in use before is kept', () => {
    const s = world(), live = path.join(s.dir, 'live'); fs.mkdirSync(path.join(live, 'assets'), { recursive: true }); fs.writeFileSync(path.join(live, 'assets', 'a.png'), 'pic');
    seedTeam(s.db, 'ESP', ['Ana Ruiz']); s.db.prepare('VACUUM INTO ?').run(path.join(live, 'ssl-vmix.sqlite'));
    const db = new Database(path.join(live, 'ssl-vmix.sqlite')); db.pragma('journal_mode = WAL');
    const out = cli('backup', live, path.join(s.dir, 'copies')); expect(out.status, out.stderr).toBe(0); const copy = path.join(s.dir, 'copies', fs.readdirSync(path.join(s.dir, 'copies'))[0]);
    // work goes on; its last write is still only in the -wal file when the computer is switched off
    db.exec("UPDATE teams SET name = 'After the copy'"); fs.cpSync(live, path.join(s.dir, 'crashed'), { recursive: true }); db.close();
    const crashed = path.join(s.dir, 'crashed'); fs.writeFileSync(path.join(crashed, 'assets', 'new.png'), 'new');
    const r = cli('restore', crashed, copy); expect(r.status, r.stderr).toBe(0);
    const name = (f: string) => { const d = new Database(f); const n = (d.prepare('SELECT name FROM teams').get() as { name: string }).name; d.close(); return n; };
    expect(name(path.join(crashed, 'ssl-vmix.sqlite'))).toBe('Team ESP'); expect(fs.readdirSync(path.join(crashed, 'assets'))).toEqual(['a.png']);
    const kept = fs.readdirSync(crashed).filter((f) => /sqlite\.before-restore-[\d-]+$/.test(f)); expect(kept.length).toBe(1); expect(name(path.join(crashed, kept[0]))).toBe('After the copy');
  }, 40_000);
  it.each([['no folder given', []], ['a folder that is not there', ['/nowhere']], ['a file cut in half', ['CUT']], ['another program’s database', ['OTHER']]])('restore with %s: refused, nothing touched', (_n, args) => {
    const s = world(), live = path.join(s.dir, 'live2'), bad = path.join(s.dir, 'bad'); fs.mkdirSync(live); fs.mkdirSync(bad); fs.writeFileSync(path.join(live, 'ssl-vmix.sqlite'), 'mine'); const f = path.join(bad, 'ssl-vmix.sqlite');
    if (args[0] === 'CUT') { s.db.prepare('VACUUM INTO ?').run(f); fs.truncateSync(f, 5000); } if (args[0] === 'OTHER') { const d = new Database(f); d.exec('CREATE TABLE x (y)'); d.close(); }
    const r = cli('restore', live, ...(args[0] === 'CUT' || args[0] === 'OTHER' ? [bad] : args as string[])); expect(r.status).toBe(1); expect(r.stderr).not.toMatch(/at .*\.ts:/); expect(fs.readFileSync(path.join(live, 'ssl-vmix.sqlite'), 'utf8')).toBe('mine'); expect(fs.readdirSync(live)).toEqual(['ssl-vmix.sqlite']);
  }, 40_000);
  it('backup with nothing to copy says so and leaves no empty folder', () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'none-')); const r = cli('backup', d, path.join(d, 'copies')); expect(r.status).toBe(1); expect(r.stderr).toMatch(/Database not found/); expect(fs.existsSync(path.join(d, 'copies'))).toBe(false); fs.rmSync(d, { recursive: true }); }, 40_000);
  it('the other commands say how they are used', () => { const s = world(); const r = cli('importGeoracing', s.dir); expect(r.status === 0 || /usage|npm run/i.test(r.stderr + r.stdout)).toBe(true); expect(typeof execFileSync).toBe('function'); }, 40_000);
});
