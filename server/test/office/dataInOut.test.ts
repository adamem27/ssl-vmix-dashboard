// What comes in from other sites (crew lists, the ranking) and what goes out to vMix, the public page and the copy in the cloud.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { page, seedTeam, setup } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { setSetting } from '../../src/db/db.js';
import { applyRanking, fetchNationRanking, lastRankingResult, loadRankingSnapshot, parseNationRanking } from '../../src/services/ranking.js';
import { keyOf, ltRoles, ltTitleInfo, teamPictureFor } from '../../src/services/ltTitle.js';
import { applyPicture, applyTables, Changes, nextPicture, studioTables } from '../../src/services/racing/copy.js';
import { setPublicSite } from '../../src/services/racing/publicSite.js';
import { ensureTracker } from '../../src/services/racing/manage.js';
import { defaultFetcher, SyncService } from '../../src/services/sync.js';
import { GENERATED_DIR } from '../../src/services/generator/generator.js';
import { saveUpload } from '../../src/services/assets.js';
import { encodePng } from '../../src/services/png.js';

const made: ReturnType<typeof setup>[] = [], servers: http.Server[] = [];
const world = (f?: Parameters<typeof setup>[0]) => { const s = setup(f); made.push(s); return s; };
afterAll(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } for (const s of made) { try { s.db.close(); } catch { /* closed */ } fs.rmSync(s.dir, { recursive: true, force: true }); } });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const site = (h: http.RequestListener) => new Promise<string>((ok) => { const s = http.createServer(h); servers.push(s); s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(s.address() as { port: number }).port}/list`)); });
const png = (w = 60, h = 40, c = 90) => encodePng(w, h, (x, y) => [x % 256, y % 256, c, 255]);
const crewPage = page([{ code: 'AAA', date: '11/06', crew: [['Ana Wind', '1', 'Helm'], ['Bo Sail', '2', 'Trim']] }]);

describe('crew lists fetched from the page', () => {
  it('the page itself', async () => { const url = await site((_q, r) => r.end(crewPage)); expect(await defaultFetcher(url)).toBe(crewPage); });
  it.each([[404, /404/], [500, /500/], [403, /403/]])('the page answers %i', async (code, re) => { const url = await site((_q, r) => { r.statusCode = code; r.end('x'); }); await expect(defaultFetcher(url)).rejects.toThrow(re); });
  it('nobody there: said with what to check', async () => { await expect(defaultFetcher('http://127.0.0.1:1/x')).rejects.toThrow(/Cannot connect to the source.*Check the URL/); });
  it('the line drops in the middle of the page', async () => { const url = await site((_q, r) => { r.writeHead(200, { 'content-length': '5000' }); r.write('<table>'); setTimeout(() => r.destroy(), 20); }); await expect(defaultFetcher(url)).rejects.toThrow(/Cannot connect/); });
  it('a failed fetch keeps what was there and says why', async () => {
    let up = true; const url = await site((_q, r) => { if (!up) r.statusCode = 503; r.end(up ? crewPage : ''); });
    const s = world(defaultFetcher); seedTeam(s.db, 'AAA', ['Ana Wind', 'Bo Sail']); setSetting(s.db, 'sync.url', url);
    expect((await s.sync.runNow('manual')).status).toBe('success'); const n = s.db.prepare('SELECT COUNT(*) n FROM declarations').get(); up = false;
    const bad = await s.sync.runNow('manual'); expect(bad).toMatchObject({ status: 'error', error: expect.stringMatching(/503/) }); expect(s.db.prepare('SELECT COUNT(*) n FROM declarations').get()).toEqual(n); expect(s.sync.status().lastRun).toMatchObject({ status: 'error' }); expect(s.sync.status().lastSuccessAt).not.toBeNull();
  });
  it('two at once: the second waits its turn', async () => { let go = () => {}; const s = world(() => new Promise((ok) => { go = () => ok(crewPage); })); setSetting(s.db, 'sync.url', 'http://x/'); const a = s.sync.runNow('manual'); expect((await s.sync.runNow('auto')).status).toBe('already_running'); expect((await new SyncService(s.db, async () => crewPage).runNow('manual')).status).toBe('success'); go(); expect((await a).status).toBe('success'); });
  it.each(['', 'ftp://x/', 'javascript:1', '  '])('address %j is refused in words', async (u) => { const s = world(async () => crewPage); setSetting(s.db, 'sync.url', u); expect((await s.sync.runNow('manual')).error).toMatch(/must start with http/); });
  it.each(['', 'constructor', 'nope'])('a source kind %j that does not exist', async (k) => { const s = world(async () => crewPage); setSetting(s.db, 'sync.url', 'http://x/'); setSetting(s.db, 'sync.importer', k); expect((await s.sync.runNow('manual')).error).toMatch(/Unknown importer/); });
  it.each([[0, 30], [-5, 1], [0.2, 1], [15, 15]])('every %d minutes means %d', (given, real) => { const s = world(); setSetting(s.db, 'sync.intervalMinutes', String(given)); expect(s.sync.config().intervalMinutes).toBe(real); });
  it('a clock set back does not stop the automatic fetching', () => { const s = world(); setSetting(s.db, 'sync.enabled', 'true'); setSetting(s.db, 'sync.lastAttemptAt', new Date(Date.now() + 5 * 3600_000).toISOString()); expect(Date.parse(s.sync.nextRunAt()!)).toBeLessThanOrEqual(Date.now() + 30 * 60_000); });
  it('an unreadable time of the last fetch does not stop the program', () => { const s = world(); setSetting(s.db, 'sync.enabled', 'true'); setSetting(s.db, 'sync.lastAttemptAt', 'yesterday'); expect(() => s.sync.nextRunAt()).not.toThrow(); });
  it('runs by itself when it is time, and stops when stopped', async () => { let n = 0; const s = world(async () => { n++; return crewPage; }); setSetting(s.db, 'sync.url', 'http://x/'); setSetting(s.db, 'sync.enabled', 'true'); s.sync.start(20); s.sync.start(20); await new Promise((r) => setTimeout(r, 120)); s.sync.stop(); expect(n).toBe(1); });
});

describe('the nation ranking', () => {
  const table = (rows: string) => `<table><tr><th>Rank</th><th>Country</th><th>Pts</th></tr>${rows}</table>`;
  const many = Array.from({ length: 12 }, (_, i) => `<tr><td>${i + 1}</td><td>Land ${String.fromCharCode(65 + i)}</td><td>${(i + 1) * 100}</td></tr>`).join('');
  it.each([['1,234', 1234], ['1 234', 1234], ['1.234', 1234], ['53', 53], ['', null], ['-', null]])('points %j → %s', (t, n) => { expect(parseNationRanking(table(`<tr><td>1</td><td>Spain</td><td>${t}</td></tr>`))[0].points).toBe(n); });
  it.each([['', 0], ['<p>nothing</p>', 0], ['<table></table>', 0], [table(''), 0], [table('<tr><td></td><td></td><td></td></tr>'), 0], [table('<tr><td>x</td><td>Spain</td><td>4</td></tr>'), 0], [table('<tr><td>4</td></tr>'), 0]])('page %j', (h, n) => { expect(parseNationRanking(h)).toHaveLength(n); });
  it('as plain text of the page', () => { expect(parseNationRanking('<div><b>01</b><i>01</i><span>GREAT BRITAIN</span><u>53</u><b>02</b><i>02</i><i>3</i><span>KOREA, REPUBLIC OF</span><u>1,061</u></div>')).toEqual([{ position: 1, nation: 'GREAT BRITAIN', points: 53 }, { position: 2, nation: 'KOREA, REPUBLIC OF', points: 1061 }]); });
  it('fetched, refused, and a page made anew', async () => {
    vi.stubGlobal('fetch', async () => new Response(table(many))); expect(await fetchNationRanking()).toHaveLength(12);
    vi.stubGlobal('fetch', async () => new Response('x', { status: 502 })); await expect(fetchNationRanking()).rejects.toThrow(/502/);
    vi.stubGlobal('fetch', async () => new Response('<p>new look</p>')); await expect(fetchNationRanking()).rejects.toThrow(/not found on the page.*by hand/);
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); }); await expect(fetchNationRanking()).rejects.toThrow(/could not be reached/);
  });
  it('the kept copy fits the teams under their other names', () => { const s = world(); for (const [c, n] of [['GBR', 'Great Britain'], ['USA', 'United States'], ['TUR', 'Türkiye'], ['KOR', 'South Korea']]) { s.db.prepare("INSERT INTO teams (id, code, name, created_at, updated_at) VALUES (?, ?, ?, '', '')").run(c, c, n); } const r = applyRanking(s.db, loadRankingSnapshot(), 'snapshot'); expect(r.teamsWithoutRanking).toEqual([]); expect(lastRankingResult(s.db)!.matched).toBe(4); });
  it('a value typed by the operator stays over the new one', () => { const s = world(), { teamId } = seedTeam(s.db, 'ESP', []); s.db.prepare("UPDATE teams SET name = 'Spain', ranking_ovr = '7' WHERE id = ?").run(teamId); applyRanking(s.db, [{ position: 2, nation: 'SPAIN', points: null }], 'live'); expect(s.db.prepare('SELECT ranking_src a, ranking_ovr b FROM teams WHERE id = ?').get(teamId)).toEqual({ a: '2', b: '7' }); });
  it('no last result, or a damaged one', () => { const s = world(); expect(lastRankingResult(s.db)).toBeNull(); setSetting(s.db, 'ranking.lastResult', '{'); expect(lastRankingResult(s.db)).toBeNull(); });
});

describe('the tables vMix reads', () => {
  const urls = ['/json/all', '/json/teams', '/json/captains', '/json/sailors', '/json/weather', '/json/schedule', '/json/people', '/json/custom-graphics', '/json/graphics', '/json/lineups', '/json/results', ...['general', 'teams', 'sailors', 'lineup', 'results', 'announcements', 'people'].map((x) => `/json/sheet/${x}`)];
  const flat = (rows: any[]) => rows.flatMap((r) => Object.entries(r)).filter(([, v]) => typeof v !== 'string');
  it.each(urls.flatMap((u) => [[u, 'empty'], [u, 'full']]))('%s, %s', async (u, how) => {
    const s = world(); if (how === 'full') { const a = seedTeam(s.db, 'AAA', ['Ana "Q" Wind', 'Bo <b>']); seedTeam(s.db, 'BBB', []); s.db.prepare('UPDATE sailors SET is_captain = 1 WHERE id = ?').run(a.sailorIds[0]); s.db.prepare("INSERT INTO people (id, event_id, name, surname, role, created_at, updated_at) VALUES ('p', ?, 'Cy', 'Voice', 'Commentator', '', '')").run(s.eventId); }
    const app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync } as never); const r = await app.inject(u); await app.close();
    expect(r.statusCode, r.body.slice(0, 200)).toBe(200); const j = r.json(); if (Array.isArray(j)) expect(flat(j)).toEqual([]); expect(r.body).not.toMatch(/undefined|NaN|\[object/);
  });
  it('sailors of one team, people of one role, one date', async () => {
    const s = world(); seedTeam(s.db, 'AAA', ['Ana Wind']); seedTeam(s.db, 'BBB', ['Bo Sail']); const app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync } as never); const get = async (u: string) => (await app.inject(u)).json();
    expect((await get('/json/sailors?team=aaa')).map((x: any) => x.full_name)).toEqual(['Ana Wind']); expect(await get('/json/sailors?team=zzz')).toEqual([]); expect(await get('/json/people?role=x&language=en')).toEqual([]); expect(await get('/json/schedule?date=2026-02-20')).toEqual([]); expect((await app.inject('/json/schedule?date=2026-02-30')).statusCode).toBe(400);
    expect((await app.inject('/json/fleets/none')).statusCode).toBe(404); await app.close();
  });
});

describe('a lower third read from its title', () => {
  const none = { top: '', bottom: '', photo: '', flag: '', emblem: '', bar: '' };
  it.each([[['Name.Text', 'position/pb.Text', 'PHOTO.Source', 'Flag.Source', 'bar.Source'], { top: 'Name.Text', bottom: 'position/pb.Text', photo: 'PHOTO.Source', flag: 'Flag.Source', bar: 'bar.Source' }], [['A.Text', 'B.Text', 'C.Source'], { top: 'A.Text', bottom: 'B.Text', bar: 'C.Source' }], [[], {}], [['Name.Text'], { top: 'Name.Text' }], [['x.Source', 'y.Source'], {}], [['First name.Text', 'Role.Text', 'Logo.Source'], { top: 'First name.Text', bottom: 'Role.Text', emblem: 'Logo.Source' }]])('%j', (f, r) => { expect(ltRoles(none, f)).toEqual(r); });
  it('the names set by the operator come first, and no field is used twice', () => { expect(ltRoles({ ...none, top: 'position' }, ['Name.Text', 'position.Text'])).toEqual({ top: 'position.Text', bottom: 'Name.Text' }); const r = ltRoles({ ...none, bottom: 'Name' }, ['Name.Text', 'Other.Text']); expect(r).toEqual({ top: 'Other.Text', bottom: 'Name.Text' }); });
  it.each([['ANT_lowerthird.png', ['ANT'], 'lowerthird'], ['ANT - Flag big v2.png', ['ANT'], 'flagbigv2'], ['bar-ant.PNG', ['ANT'], 'bar'], ['ANTENNA.png', ['ANT'], 'antenna'], ['', ['ANT'], ''], ['A+B_bar.png', ['A+B'], 'bar'], ['(X_bar.png', ['(X'], 'bar'], ['x.png', ['[', '*'], 'x']])('%s with %j → %s', (f, codes, k) => { expect(keyOf(f, codes)).toBe(k); });
  it.each(['', '.gtzip', 'nothing like it', '../../etc'])('no such title: %j', (t) => { expect(ltTitleInfo(world().ctx.assetsDir, t, [])).toBeNull(); });
  it('the picture of the same name, then the same shape, then none', () => {
    const s = world(), t = { id: seedTeam(s.db, 'AAA', []).teamId, code: 'AAA' }, dir = path.join(s.ctx.assetsDir, GENERATED_DIR, 'AAA'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'AAA_wide.png'), png(800, 100)); fs.writeFileSync(path.join(dir, 'AAA_sq.png'), png(100, 100)); fs.writeFileSync(path.join(dir, 'AAA_broken.png'), 'x');
    const pick = (w: number, h: number, key = '', exact = false) => path.basename(teamPictureFor(s.ctx, t, { w, h, key, exact }) ?? 'none');
    expect(pick(100, 100, 'wide')).toBe('AAA_wide.png'); expect(pick(1600, 201)).toBe('AAA_wide.png'); expect(pick(50, 50, 'else')).toBe('AAA_sq.png'); expect(pick(300, 100)).toBe('none'); expect(pick(50, 50, 'else', true)).toBe('none'); expect(pick(0, 5)).toBe('none'); expect(teamPictureFor(s.ctx, t, undefined)).toBeNull();
  });
});

describe('the copy in the cloud', () => {
  const studio = async () => { const s = world(), a = seedTeam(s.db, 'AAA', ['Ana Wind']), b = seedTeam(s.db, 'BBB', []); saveUpload(s.ctx, 'team', a.teamId, 'flag_small', png(), 'f.png'); return { ...s, a, b }; };
  const names = (db: any) => db.prepare('SELECT code FROM teams ORDER BY code').all().map((r: any) => r.code);
  it('is the same after the first sending, and after it again', async () => { const s = await studio(), c = world(); seedTeam(c.db, 'OLD', []); const t = studioTables(s.db); applyTables(c.db, t); applyTables(c.db, t); expect(names(c.db)).toEqual(['AAA', 'BBB']); expect(c.db.prepare('SELECT COUNT(*) n FROM sailors').get()).toEqual({ n: 0 }); });
  it('sends only what changed', async () => { const s = await studio(), ch = new Changes(); expect(ch.of(s.db)).not.toBeNull(); expect(ch.of(s.db)).toBeNull(); setPublicSite(s.db, true); expect(Object.keys(ch.of(s.db)!).sort()).toEqual(['settings', 'trackers']); ch.forget(); expect(Object.keys(ch.of(s.db)!).length).toBeGreaterThan(10); });
  it('two teams that swapped codes', async () => { const s = await studio(), c = world(); applyTables(c.db, studioTables(s.db)); s.db.prepare("UPDATE teams SET code = 'TMP' WHERE id = ?").run(s.a.teamId); s.db.prepare("UPDATE teams SET code = 'AAA' WHERE id = ?").run(s.b.teamId); s.db.prepare("UPDATE teams SET code = 'BBB' WHERE id = ?").run(s.a.teamId); applyTables(c.db, studioTables(s.db)); expect(c.db.prepare('SELECT code FROM teams WHERE id = ?').get(s.a.teamId)).toEqual({ code: 'BBB' }); });
  it('trackers keep to their own numbers', async () => { const s = await studio(), c = world(); for (const k of ['9', '8', '7']) ensureTracker(c.db, `86000000000000${k}`); const id = ensureTracker(s.db, '860000000000007'); s.db.prepare("INSERT INTO trk_marks (event_id, name, tracker1_id, created_at, updated_at) VALUES (?, 'WW', ?, '', '')").run(s.eventId, id); applyTables(c.db, studioTables(s.db)); expect(c.db.prepare('SELECT t.key FROM trk_marks m JOIN trk_trackers t ON t.id = m.tracker1_id').get()).toEqual({ key: '860000000000007' }); });
  it('a newer studio with more columns, and tables that do not fit: all or nothing', async () => { const s = await studio(), c = world(), t = studioTables(s.db); t.teams = t.teams.map((r) => ({ ...r, from_the_future: 1 })); applyTables(c.db, t); expect(names(c.db)).toEqual(['AAA', 'BBB']); expect(() => applyTables(c.db, { teams: [{ id: 'q', code: null, name: null }] })).toThrow(); expect(names(c.db)).toEqual(['AAA', 'BBB']); });
  it('a flag goes once, again when changed, and a strange one is not taken', async () => {
    const s = await studio(), c = world(), have = {}; applyTables(c.db, studioTables(s.db)); const p = nextPicture(s.ctx, have)!; expect(nextPicture(s.ctx, have)).toBeNull(); applyPicture(c.ctx, p); applyPicture(c.ctx, p); const n = () => (c.db.prepare('SELECT COUNT(*) n FROM assets').get() as any).n; expect(n()).toBe(1);
    for (const bad of [{ id: '../../x' }, { slot: 'photo' }, { mime: 'text/html' }]) applyPicture(c.ctx, { ...p, ...bad }); expect(n()).toBe(1);
  });
});

describe('the public page as a visitor', () => {
  const open = async (on = true) => { const s = world(), { teamId } = seedTeam(s.db, 'AAA', []); setPublicSite(s.db, on); saveUpload(s.ctx, 'team', teamId, 'flag_big', png(600, 400), 'f.png'); const id = (s.db.prepare('SELECT id FROM assets').get() as any).id; const app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync, password: 'secret' } as never); return { s, app, id }; };
  it.each([['', 480, 240], ['?w=1', 96, 96], ['?w=300', 480, 480], ['?w=9999', 480, 480], ['?w=abc', 480, 480]])('a flag at %j', async (q, _m, _w) => { const { app, id } = await open(); const r = await app.inject(`/api/public/img/${id}${q}`); expect(r.statusCode).toBe(200); expect(r.headers['content-type']).toBe('image/webp'); expect(r.rawPayload.subarray(8, 12).toString()).toBe('WEBP'); await app.close(); });
  it('a flag file damaged on the disk is a missing picture, not a crash', async () => { const { s, app, id } = await open(); const f = path.join(s.ctx.assetsDir, (s.db.prepare('SELECT stored_rel_path p FROM assets').get() as any).p); fs.writeFileSync(f, 'broken'); expect((await app.inject(`/api/public/img/${id}`)).statusCode).toBe(404); await app.close(); });
  it('long answers are packed for those who can read it', async () => { const { s, app } = await open(); for (let i = 0; i < 40; i++) s.db.prepare('INSERT OR IGNORE INTO event_teams (event_id, team_id) VALUES (?, ?)').run(s.eventId, seedTeam(s.db, `T${i}`, []).teamId); const a = await app.inject({ url: '/api/public/site', headers: { 'accept-encoding': 'gzip' } }), b = await app.inject('/api/public/site'); expect(a.statusCode, a.body.slice(0, 300)).toBe(200); expect(a.headers['content-encoding']).toBe('gzip'); expect(a.rawPayload.length).toBeLessThan(b.rawPayload.length); expect(b.json().teams).toHaveLength(40); await app.close(); });
  it.each(['/api/public/races/0/live', '/api/public/races/x/live', '/api/public/races/9/tracks', '/api/public/races/9/analytics', '/api/public/img/none'])('%s is not found', async (u) => { const { app } = await open(); expect((await app.inject(u)).statusCode).toBe(404); await app.close(); });
});
