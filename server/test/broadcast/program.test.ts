// The program itself, started the way it is started on an event: its own process and database, a vMix on a real port,
// a tracker on the real receiver, pages and pictures over HTTP, then stopped and started again.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VMix } from './vmix.js';
import { allTitles } from './studio.js';
import { encodePng } from '../../src/services/png.js';

const server = path.join(import.meta.dirname, '../..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'program-'));
const free = () => new Promise<number>((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
let port = 0, track = 0, child: ChildProcess, out = '';
const vmix = new VMix(allTitles());
let web: Awaited<ReturnType<VMix['listen']>>;
async function start(env: Record<string, string> = {}, p = port) {
  out = '';
  // node itself with tsx's loader (npx tsx would put one more process between us and the signal)
  const c = spawn(process.execPath, ['--import', 'tsx', path.join(server, 'src/index.ts')], { cwd: server, env: { ...process.env, DATA_DIR: dir, PORT: String(p), TRACK_PORT: String(track), HOST: '127.0.0.1', NODE_ENV: 'production', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  c.stdout!.on('data', (d) => { out += d; }); c.stderr!.on('data', (d) => { out += d; });
  for (let i = 0; i < 300 && c.exitCode === null; i++) { try { if ((await fetch(`http://127.0.0.1:${p}/api/health`)).ok && out.includes('Dashboard:')) return c; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 100)); }
  return c;
}
const stop = (c: ChildProcess) => new Promise<number | null>((ok) => { if (c.exitCode !== null) return ok(c.exitCode); const late = setTimeout(() => { c.kill('SIGKILL'); ok(-9); }, 8000); c.once('exit', (code) => { clearTimeout(late); ok(code); }); c.kill('SIGTERM'); });
async function api(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const raw = body instanceof FormData;
  const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? (raw ? body as FormData : JSON.stringify(body)) : undefined, redirect: 'manual' });
  const buf = Buffer.from(await r.arrayBuffer()); let json: any = null; try { json = JSON.parse(buf.toString('utf8')); } catch { /* a page or a picture */ }
  return { status: r.status, json, buf, headers: r.headers };
}
const file = (name: string, buf: Buffer) => { const f = new FormData(); f.append('file', new Blob([new Uint8Array(buf)]), name); return f; };
const until = async (what: () => Promise<unknown>, ms = 8000) => { const t = Date.now(); for (;;) { const v = await what(); if (v || Date.now() - t > ms) return v; await new Promise((r) => setTimeout(r, 150)); } };
const png = encodePng(300, 120, (x, y) => [x % 256, y, 90, 255]);

beforeAll(async () => { port = await free(); track = await free(); web = await vmix.listen(); child = await start(); }, 60_000);
afterAll(async () => { await stop(child); await web.close(); fs.rmSync(dir, { recursive: true, force: true }); }, 20_000);

describe('a new installation', () => {
  it('starts on an empty folder and makes its database, pictures and workbook', async () => { expect((await api('GET', '/api/health')).status, out).toBe(200); expect(fs.existsSync(path.join(dir, 'ssl-vmix.sqlite'))).toBe(true); expect(await until(async () => fs.existsSync(path.join(dir, 'assets', 'ssl-vmix.xlsx')))).toBe(true); });
  it('is connected to vMix and presses a key on it', async () => {
    expect((await api('PUT', '/api/settings/vmix', { apiUrl: web.url })).status).toBe(200);
    const r = await api('GET', '/api/show/do?a=show:welcome'); expect(r.status, r.buf.toString()).toBe(200); expect(vmix.onAir()).toEqual(['1:ssl_welcome']);
    expect((await api('GET', '/api/show/do?a=allout')).status).toBe(200); expect(vmix.onAir()).toEqual([]); expect(vmix.refused).toEqual([]);
  });
  it.each([['/api/show/do?a=nothing', 400], ['/api/show/key/1/0/0', 200], ['/api/show/key/99/0/0', 200], ['/api/nothing', 404], ['/api/show', 200], ['/api/tracking', 200], ['/api/racing/races', 200], ['/json/teams', 200]])('GET %s → %i', async (u, code) => { expect((await api('GET', u)).status).toBe(code); });
});

describe('the draw on air', () => {
  it('adds its page to vMix once, then only points it to the address', async () => { const u = { url: `http://127.0.0.1:${port}/draw/output` }; expect((await api('POST', '/api/draw/vmix-input', u)).json).toMatchObject({ added: true, renamed: true }); expect((await api('POST', '/api/draw/vmix-input', u)).json).toMatchObject({ added: false }); expect((await api('POST', '/api/draw/vmix-input', { url: 'nope' })).status).toBe(400); });
  it('makes the matchboard picture and puts it in vMix once', async () => { const a = await api('POST', '/api/draw/matchboard-input', {}); expect(a.status, a.buf.toString().slice(0, 200)).toBe(200); expect(a.json.added).toBe(true); expect((await api('POST', '/api/draw/matchboard-input', {})).json).toMatchObject({ added: false, reloaded: false }); const p = await api('GET', '/api/draw/matchboard.png'); expect(p.buf.subarray(1, 4).toString()).toBe('PNG'); }, 30_000);
  it('its header picture: a PNG only, and back to the first one', async () => { expect((await api('POST', '/api/draw/header', file('h.png', png))).status).toBe(200); expect((await api('GET', '/api/draw/output/header.png')).buf.equals(png)).toBe(true); expect((await api('POST', '/api/draw/header', file('h.png', Buffer.from('no')))).status).toBe(400); expect((await api('DELETE', '/api/draw/header')).status).toBe(200); expect((await api('GET', '/api/draw/output/header.png')).buf.equals(png)).toBe(false); });
  it('a flag video is sent in pieces, as a browser asks for them', async () => {
    const team = (await api('GET', '/api/teams')).json[0]; const v = Buffer.alloc(5000, 7); expect((await api('POST', `/api/draw/video/${team.id}`, file('f.mp4', v))).status).toBe(200); expect((await api('POST', `/api/draw/video/${team.id}`, file('f.exe', v))).status).toBe(400);
    const u = `/api/draw/output/video/${team.id}`; expect((await api('GET', u)).buf.length).toBe(5000);
    for (const [range, code, n] of [['bytes=0-99', 206, 100], ['bytes=4900-', 206, 100], ['bytes=-50', 206, 50], ['bytes=0-999999', 206, 5000], ['bytes=5000-', 416, 0], ['bytes=9-3', 416, 0], ['bytes=x', 200, 5000], ['bytes=-', 200, 5000]] as const) { const r = await api('GET', u, undefined, { range }); expect([range, r.status, r.buf.length]).toEqual([range, code, n]); }
    expect((await api('DELETE', `/api/draw/video/${team.id}`)).status).toBe(200); expect((await api('GET', u)).status).toBe(404);
  });
});

describe('files sent in', () => {
  it.each([['/api/sailor-details/import', 'x.csv', 'a,b'], ['/api/matchboard/font', 'x.otf', 'not a font'], ['/api/matchboard/font', 'x.zip', 'PK\u0003\u0004zz'], ['/api/sync/upload', 'x.html', '<p>nothing</p>'], ['/api/gtzip/templates', 'x.gtzip', 'PK\u0003\u0004zz']])('%s refuses a wrong %s in words', async (u, name, text) => { const r = await api('POST', u, file(name, Buffer.from(text, 'latin1'))); expect(r.status, r.buf.toString().slice(0, 200)).toBeLessThan(500); expect(r.buf.toString()).not.toMatch(/undefined|Cannot read|Internal/); });
  it.each(['/api/sailor-details/import', '/api/matchboard/font', '/api/sync/upload', '/api/draw/header'])('%s with no file', async (u) => { const r = await api('POST', u, new FormData()); expect(r.status).toBeLessThan(500); expect(r.status).toBeGreaterThanOrEqual(400); });
  it('a font of the right name is taken', async () => { const f = fs.readFileSync(path.join(server, 'fixtures/fonts/SpaceGrotesk-Bold.ttf')); const r = await api('POST', '/api/matchboard/font', file('GeneralSans-Bold.ttf', f)); expect(r.status, r.buf.toString().slice(0, 200)).toBe(200); expect(r.json.sans.weights.length).toBe(1); expect((await api('GET', `/api/matchboard/fonts/general-sans-${r.json.sans.weights[0]}`)).status).toBeLessThan(500); });
});

describe('a tracker on the real receiver', () => {
  it('TCP and UDP both listen, and rubbish does not stop them', async () => {
    for (const junk of [Buffer.from('hello\r\n'), Buffer.alloc(3000, 255), Buffer.from('+RESP:GTFRI,'), Buffer.from('')]) await new Promise<void>((ok) => { const c = net.connect(track, '127.0.0.1', () => { c.write(junk); setTimeout(() => { c.destroy(); ok(); }, 60); }); c.on('error', () => ok()); });
    const dg = await import('node:dgram'); const u = dg.createSocket('udp4'); await new Promise<void>((ok) => u.send(Buffer.alloc(500, 1), track, '127.0.0.1', () => ok())); u.close();
    expect((await api('GET', '/api/health')).status).toBe(200); expect(child.exitCode).toBeNull();
  });
  it('a position is kept: the tracker shows up with its battery and place', async () => {
    const d = new Date(), ts = d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const msg = `+RESP:GTFRI,C30204,860000000000077,GL320M,,0,0,1,1,5.4,92,3.0,-43.172900,-22.906800,${ts},0724,0005,1A2B,0A1B2C3D,,87,${ts},0001$`;
    await new Promise<void>((ok) => { const c = net.connect(track, '127.0.0.1', () => { c.write(msg); setTimeout(() => { c.end(); ok(); }, 200); }); });
    const t = await until(async () => { const r = await api('GET', '/api/racing/trackers'); const list = Array.isArray(r.json) ? r.json : r.json?.trackers ?? []; return list.find((x: any) => JSON.stringify(x).includes('860000000000077')); });
    expect(t, out.slice(-400)).toBeTruthy(); expect(JSON.stringify(t)).toMatch(/-22\.9068/);
  });
});

describe('stopped and started again', () => {
  it('stops at once when asked, keeps the data, and starts again on them', async () => {
    const before = (await api('GET', '/api/teams')).json.length; const t0 = Date.now(); const code = await stop(child); expect(code).toBe(0); expect(Date.now() - t0).toBeLessThan(5000);
    child = await start(); expect((await api('GET', '/api/teams')).json.length).toBe(before); expect(JSON.stringify((await api('GET', '/api/racing/trackers')).json)).toContain('860000000000077');
  }, 40_000);
  it('killed in the middle of work: the next start is whole', async () => { child.kill('SIGKILL'); await new Promise((r) => child.once('exit', r)); child = await start(); expect((await api('GET', '/api/health')).status).toBe(200); expect((await api('GET', '/api/show')).status).toBe(200); }, 40_000);
  it('a second copy on the same port says so and leaves the first one running', async () => { const c = await start({ DATA_DIR: fs.mkdtempSync(path.join(dir, 'second-')), TRACK_PORT: '0' }, port); await until(async () => c.exitCode !== null, 20_000); expect(c.exitCode).not.toBe(0); expect(c.exitCode).not.toBeNull(); expect(out).toMatch(/EADDRINUSE|already/i); expect((await api('GET', '/api/health')).status).toBe(200); }, 40_000);
});
