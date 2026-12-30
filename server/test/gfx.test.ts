import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PNG } from 'pngjs';
import { WebSocket } from 'ws';
import { buildApp } from '../src/app.js';
import { saveUpload } from '../src/services/assets.js';
import { createGfx } from '../src/services/gfx/routes.js';
import { graphicsOn } from '../src/services/modules.js';
import { seedTeam, setup } from './helpers.js';

const undo: (() => unknown)[] = [];
afterEach(async () => { for (const f of undo.splice(0).reverse()) await f(); });

async function make(opts: { password?: string; now?: () => number } = {}) {
  const s = setup();
  const gfx = createGfx(s.ctx, { stateFile: path.join(s.dir, 'gfx-live.json'), enabled: () => graphicsOn(s.db), now: opts.now });
  const app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync, gfx, password: opts.password });
  undo.push(() => app.close());
  const post = (url: string, payload?: unknown) => app.inject({ method: 'POST', url, payload: payload as any });
  return { ...s, app, gfx, post };
}

describe('HTML graphics', () => {
  it('starts with the starter graphics and a playlist', async () => {
    const { app } = await make();
    const g = (await app.inject('/api/gfx')).json();
    expect(g.templates.map((t: any) => t.id)).toEqual(expect.arrayContaining(['starter-lower-third', 'starter-results', 'starter-ticker', 'starter-clock']));
    expect(g.playlists[0].items.length).toBeGreaterThan(3);
    expect(g.enabled).toBe(true);
  });

  it('takes, replaces on the same layer, updates and takes out', async () => {
    const { app, post } = await make();
    let st = (await post('/api/gfx/live/take', { ref: { templateId: 'starter-lower-third', values: { name: 'Anna KOWALSKA' } } })).json();
    expect(st.program).toHaveLength(1);
    const first = st.program[0];
    expect(first).toMatchObject({ layer: 6, state: 'in', rev: 1, name: 'Name strap' });
    expect(first.values).toMatchObject({ name: 'Anna KOWALSKA', role: 'Helm' }); // defaults fill the rest

    st = (await post('/api/gfx/live/take', { ref: { templateId: 'starter-lower-third', values: { name: 'Jan NOWAK' } } })).json();
    expect(st.program).toHaveLength(1);
    expect(st.program[0].token).not.toBe(first.token);

    st = (await post('/api/gfx/live/take', { ref: { templateId: 'starter-ticker' } })).json();
    expect(st.program.map((l: any) => l.layer)).toEqual([6, 9]);

    const tok = st.program[0].token;
    st = (await post('/api/gfx/live/update', { layer: 6, values: { role: 'Tactician' } })).json();
    expect(st.program[0]).toMatchObject({ token: tok, rev: 2 });
    expect(st.program[0].values.role).toBe('Tactician');

    st = (await post('/api/gfx/live/out', { layer: 6 })).json();
    expect(st.program.find((l: any) => l.layer === 6).state).toBe('out');
    const names = async () => (await app.inject('/api/gfx/live/names')).json().map((n: any) => `${n.layer}:${n.name}`);
    expect(await names()).toEqual(['9:Ticker']); // the strip on top of every page: not the one that went out
    st = (await post('/api/gfx/live/clear')).json();
    expect(await names()).toEqual([]);
    expect(st.program.every((l: any) => l.state === 'out')).toBe(true);
    expect((await post('/api/gfx/live/update', { layer: 9, values: {} })).statusCode).toBe(400);
  });

  it('cues from a playlist, moves on after a take and shows the cue on the preview', async () => {
    const { app, post } = await make();
    expect((await post('/api/gfx/live/take')).statusCode).toBe(400); // nothing cued
    let st = (await post('/api/gfx/live/cue', { playlistId: 'starter-show', itemId: 'i1' })).json();
    expect(st.cue).toEqual({ playlistId: 'starter-show', itemId: 'i1' });
    const pv = (await app.inject('/gfx/api/view?ch=preview')).json();
    expect(pv.layers.map((l: any) => l.itemId)).toEqual(['i1']);
    expect((await app.inject('/gfx/api/view?ch=program')).json().layers).toEqual([]);

    st = (await post('/api/gfx/live/take')).json();
    expect(st.program[0].itemId).toBe('i1');
    expect(st.cue.itemId).toBe('i2'); // the next one is ready
    st = (await post('/api/gfx/live/next', { step: -1 })).json();
    expect(st.cue.itemId).toBe('i1');

    // a key that brings an item in and takes it out
    st = (await post('/api/gfx/live/toggle', { playlistId: 'starter-show', itemId: 'i3' })).json();
    expect(st.program.find((l: any) => l.itemId === 'i3').state).toBe('in');
    st = (await post('/api/gfx/live/toggle', { playlistId: 'starter-show', itemId: 'i3' })).json();
    expect(st.program.find((l: any) => l.itemId === 'i3').state).toBe('out');
  });

  it('finds the rows of the dashboard, with pictures the page can load', async () => {
    const { app, db, ctx, post } = await make();
    const { teamId } = seedTeam(db, 'POL', ['Anna Kowalska']);
    const png = new PNG({ width: 4, height: 3 }); png.data.fill(200);
    saveUpload(ctx, 'team', teamId, 'flag_big', PNG.sync.write(png), 'flag.png');
    const d = (await post('/api/gfx/resolve', { sources: [{ key: 'team', kind: 'sheet', sheet: 'Teams', column: 'Code', value: '{{team}}' }], values: { team: 'pol' } })).json();
    expect(d.team.Name).toBe('Team POL');
    expect(d.team['Flag big']).toMatch(/^\/gfx\/asset\/Teams\/POL%20-%20Team%20POL\/.+\.png$/);
    const pic = await app.inject(d.team['Flag big']);
    expect(pic.statusCode).toBe(200);
    expect(pic.headers['content-type']).toBe('image/png');
    expect((await app.inject('/gfx/asset/../test.sqlite')).statusCode).toBe(404);
    expect((await app.inject('/gfx/asset/ssl-vmix.xlsx')).statusCode).toBe(404); // pictures and videos only
    const cat = (await app.inject('/api/gfx/data')).json();
    expect(cat.teams).toContainEqual({ code: 'POL', name: 'Team POL' });
  });

  it('moves on air by itself when the data changes', async () => {
    const { app, db, gfx, post } = await make();
    const { teamId } = seedTeam(db, 'POL', ['Anna Kowalska']);
    await post('/api/gfx/live/take', { ref: { templateId: 'starter-lower-third', values: { name: 'Anna', team: 'POL' } } });
    let l = gfx.live.status().program[0];
    expect(l.data.team).toMatchObject({ Name: 'Team POL' });
    await gfx.live.refresh();
    expect(gfx.live.status().program[0].rev).toBe(1); // nothing changed: nothing sent
    await app.inject({ method: 'PATCH', url: `/api/teams/${teamId}`, payload: { name: 'Poland' } });
    await gfx.live.refresh();
    l = gfx.live.status().program[0];
    expect(l.rev).toBe(2);
    expect(l.data.team).toMatchObject({ Name: 'Poland' });
  });

  it('keeps files, never over one in use, and serves them without a login', async () => {
    const { app } = await make({ password: 'secret' });
    const boundary = 'x1';
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="logo.png"\r\nContent-Type: image/png\r\n\r\nPNGDATA\r\n--${boundary}--\r\n`;
    const up = (auth = true) => app.inject({ method: 'POST', url: '/api/gfx/files', payload: body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, ...(auth ? { authorization: 'Basic ' + Buffer.from('x:secret').toString('base64') } : {}) } });
    expect((await up(false)).statusCode).toBe(401);
    expect((await up()).json().name).toBe('logo.png');
    expect((await up()).json().name).toBe('logo 2.png');
    const f = await app.inject('/gfx/files/logo.png');
    expect(f.statusCode).toBe(200);
    expect(f.headers['content-security-policy']).toContain("script-src 'none'");
    expect((await app.inject('/gfx/api/view?ch=program')).statusCode).toBe(200); // the output page needs no login
    expect((await app.inject('/api/gfx/live')).statusCode).toBe(401); // its controls do
  });

  it('tells which outputs are open, without the monitors of the dashboard', async () => {
    const { app } = await make();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const at = `ws://127.0.0.1:${(app.server.address() as any).port}/gfx/api/ws?ch=program`;
    const open = async () => (await app.inject('/api/gfx')).json().open;
    const join = async (u: string) => { const w = new WebSocket(u); undo.push(() => w.terminate()); await new Promise((r) => w.once('message', r)); return w; };
    await join(`${at}&test=1`);
    expect(await open()).toEqual({});
    const w = await join(at);
    expect(await open()).toEqual({ program: 1 });
    w.close();
    await vi.waitFor(async () => expect(await open()).toEqual({}));
  });

  it('streams the output: the state at once, then every change', async () => {
    const { app, post } = await make();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const got: any[] = [];
    const req = http.get(`http://127.0.0.1:${port}/gfx/api/stream?ch=program`, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n\n')) >= 0) { const msg = buf.slice(0, i); buf = buf.slice(i + 2); const d = /event: view\ndata: (.*)/.exec(msg); if (d) got.push(JSON.parse(d[1])); } });
    });
    undo.push(() => req.destroy());
    const until = async (f: () => boolean) => { for (let i = 0; i < 60 && !f(); i++) await new Promise((r) => setTimeout(r, 25)); return f(); };
    expect(await until(() => got.length === 1)).toBe(true);
    expect(got[0]).toMatchObject({ channel: 'program', layers: [] });
    await post('/api/gfx/live/take', { ref: { templateId: 'starter-clock' } });
    expect(await until(() => got.length === 2)).toBe(true);
    expect(got[1].layers[0]).toMatchObject({ layer: 10, state: 'in' });
    expect(got[1].layers[0].template.elements.length).toBeGreaterThan(0);
  });

  it('sends an output over a WebSocket too, without a login', async () => {
    const { app, gfx } = await make({ password: 'secret' });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const got: any[] = [], ws = new WebSocket(`ws://127.0.0.1:${(app.server.address() as { port: number }).port}/gfx/api/ws?ch=program`);
    ws.on('message', (m) => got.push(JSON.parse(String(m))));
    const until = async (f: () => boolean) => { for (let i = 0; i < 60 && !f(); i++) await new Promise((r) => setTimeout(r, 25)); return f(); };
    expect(await until(() => got.length === 1)).toBe(true);
    await gfx.live.take({ templateId: 'starter-clock' });
    expect(await until(() => got.length === 2)).toBe(true);
    expect(got[1].layers[0]).toMatchObject({ layer: 10, state: 'in' });
  });

  it('Companion keys by action name', async () => {
    const { app } = await make();
    const doIt = (a: string) => app.inject(`/api/gfx/do?a=${encodeURIComponent(a)}`);
    expect((await doIt('playlist:show')).statusCode).toBe(200);
    expect((await doIt('take')).statusCode).toBe(200);
    expect((await doIt('in:3')).statusCode).toBe(200); // third item of the playlist
    let st = (await app.inject('/api/gfx/live')).json();
    expect(st.program.map((l: any) => l.itemId)).toEqual(['i1', 'i3']);
    expect((await doIt('out:9')).statusCode).toBe(200);
    expect((await doIt('toggle:Clock')).statusCode).toBe(200);
    st = (await app.inject('/api/gfx/live')).json();
    expect(st.program.find((l: any) => l.itemId === 'i4').state).toBe('in');
    expect((await doIt('clear')).statusCode).toBe(200);
    expect((await doIt('nope')).statusCode).toBe(400);
    expect((await doIt('in:missing')).statusCode).toBe(404);
  });

  it('keeps the shortcuts of the operator with the settings', async () => {
    const { app } = await make();
    const put = (payload: any) => app.inject({ method: 'PUT', url: '/api/gfx/config', payload });
    expect((await put({ keys: { 'live.take': 'S+KeyR', 'live.out': '' } })).json().keys).toEqual({ 'live.take': 'S+KeyR', 'live.out': '' });
    expect((await put({ autoNext: false })).json().keys['live.take']).toBe('S+KeyR'); // other settings leave them
    expect((await put({ keys: { 'live.take': 'Ctrl+R' } })).statusCode).toBe(400);
    expect((await put({ keys: {} })).json().keys).toEqual({});
  });

  it('goes out by itself, and an automatic playlist goes on by itself', async () => {
    let t = 1_000_000;
    const { gfx } = await make({ now: () => t });
    const pl = { id: 'auto', name: 'Rotation', mode: 'auto', loop: true, items: [
      { id: 'a', templateId: 'starter-clock', name: 'A', values: {}, layer: 10, duration: 5 },
      { id: 'b', templateId: 'starter-countdown', name: 'B', values: {}, layer: 10, duration: 5 },
    ] };
    gfx.store.save('playlist', pl);
    await gfx.live.take({ playlistId: 'auto', itemId: 'a' });
    t += 5_700; await (gfx.live as any).tick(); await new Promise((r) => setTimeout(r, 20));
    expect(gfx.live.status().program.map((l) => [l.itemId, l.state])).toEqual([['b', 'in']]);
    t += 5_800; await (gfx.live as any).tick(); await new Promise((r) => setTimeout(r, 20));
    expect(gfx.live.status().program.map((l) => [l.itemId, l.state])).toEqual([['a', 'in']]); // round again

    await gfx.live.take({ templateId: 'starter-lower-third', duration: 3 });
    t += 3_900; await (gfx.live as any).tick();
    expect(gfx.live.status().program.find((l) => l.layer === 6)?.state).toBe('out');
    t += 5_000; await (gfx.live as any).tick();
    expect(gfx.live.status().program.find((l) => l.layer === 6)).toBeUndefined(); // forgotten after its Out
  });

  it('keeps what is on air through a restart', async () => {
    const s = setup();
    const file = path.join(s.dir, 'gfx-live.json');
    const a = createGfx(s.ctx, { stateFile: file, enabled: () => true });
    const air = await a.live.take({ templateId: 'starter-clock' });
    a.live.stop();
    const b = createGfx(s.ctx, { stateFile: file, enabled: () => true });
    expect(b.live.view('program').layers.map((l) => l.token)).toEqual([air.token]);
  });

  it('does nothing on air with the module off', async () => {
    const { app, post } = await make();
    await post('/api/gfx/live/take', { ref: { templateId: 'starter-clock' } });
    expect((await app.inject({ method: 'PUT', url: '/api/modules', payload: { graphics: false } })).json()).toMatchObject({ graphics: false });
    expect((await app.inject('/gfx/api/view')).json()).toMatchObject({ off: true, layers: [] });
    expect((await post('/api/gfx/live/take', { ref: { templateId: 'starter-clock' } })).statusCode).toBe(400);
    expect((await app.inject('/api/meta')).json().modules.graphics).toBe(false);
    await app.inject({ method: 'PUT', url: '/api/modules', payload: { graphics: true } });
    expect((await app.inject('/gfx/api/view')).json().layers).toHaveLength(1); // back as it was
  });

  it('checks a graphic when it is saved, and keeps one in a playlist', async () => {
    const { app } = await make();
    const put = (id: string, body: unknown) => app.inject({ method: 'PUT', url: `/api/gfx/templates/${id}`, payload: body as any });
    expect((await put('bad id!', { name: 'x', elements: [] })).statusCode).toBe(400);
    expect((await put('t1', { name: '', elements: [] })).statusCode).toBe(400);
    const ok = (await put('t1', { name: 'Mine', elements: [], layer: 'x', width: 1920, height: 1080 })).json();
    expect(ok).toMatchObject({ id: 't1', name: 'Mine', layer: 6 }); // a broken number gets its default
    expect((await app.inject({ method: 'DELETE', url: '/api/gfx/templates/starter-clock' })).statusCode).toBe(400);
    const dup = (await app.inject({ method: 'POST', url: '/api/gfx/templates/starter-clock/duplicate' })).json();
    expect(dup.name).toBe('Clock bug copy');
    expect((await app.inject({ method: 'DELETE', url: `/api/gfx/templates/${dup.id}` })).statusCode).toBe(200);
    const pack = (await app.inject('/api/gfx/export')).json();
    const imp = (await app.inject({ method: 'POST', url: '/api/gfx/import', payload: { templates: pack.templates.slice(0, 1), playlists: [] } })).json();
    expect(imp).toEqual({ templates: 1, playlists: 0 });
    expect((await app.inject('/api/gfx')).json().templates.length).toBe(pack.templates.length + 1); // a copy, not over the one there
  });
});

describe('HTML graphics in many languages', () => {
  const ch = (id: string, lang = id) => ({ id, name: id.toUpperCase(), lang, width: 1920, height: 1080 });
  async function world(layers?: any[]) {
    const w = await make();
    const cfg = { channels: [ch('program', ''), ch('esp'), ch('pol')], ...(layers ? { layers } : {}) };
    expect((await w.app.inject({ method: 'PUT', url: '/api/gfx/config', payload: cfg })).statusCode).toBe(200);
    const see = async (c: string) => (await w.app.inject(`/gfx/api/view?ch=${c}`)).json().layers.filter((l: any) => l.state === 'in');
    const names = async (c: string) => (await see(c)).map((l: any) => `${l.layer}:${l.data.name ?? l.data.name1 ?? l.data.label ?? l.data.title}`);
    const doIt = (a: string) => w.app.inject(`/api/gfx/do?a=${encodeURIComponent(a)}`);
    const strap = (name: string, more = {}) => w.post('/api/gfx/live/take', { ref: { templateId: 'starter-lower-third', values: { name }, ...more } });
    return { ...w, see, names, doIt, strap };
  }

  it('one take, each output with its own texts', async () => {
    const { see, names, strap, post } = await world();
    await strap('John', { lang: { esp: { name: 'Juan' } } });
    expect(await names('program')).toEqual(['6:John']);
    expect(await names('esp')).toEqual(['6:Juan']);
    expect(await names('pol')).toEqual(['6:John']); // nothing of its own: the main text
    expect((await see('esp'))[0].langData).toBeUndefined(); // an output gets only its own texts
    await post('/api/gfx/live/take', { ref: { templateId: 'starter-results' } });
    expect((await see('pol')).find((l: any) => l.layer === 3).data.title).toBe('Wyniki'); // the translation in the graphic
    await post('/api/gfx/live/take', { ref: { templateId: 'starter-results', values: { title: 'Final' } } });
    expect((await see('pol')).find((l: any) => l.layer === 3).data.title).toBe('Final'); // not over a title typed in
  });

  it('the next key to one language only, then all again', async () => {
    const { names, doIt, strap, gfx } = await world();
    await strap('A');
    await doIt('to:esp'); await strap('B');
    expect([await names('program'), await names('esp'), await names('pol')]).toEqual([['6:A'], ['6:B'], ['6:A']]);
    expect(gfx.live.status().to).toBeNull();
    await doIt('to:program+pol'); await doIt('out:6');
    expect([await names('program'), await names('esp'), await names('pol')]).toEqual([[], ['6:B'], []]);
    await strap('C');
    expect([await names('program'), await names('esp'), await names('pol')]).toEqual([['6:C'], ['6:C'], ['6:C']]);
    await doIt('clear:pol');
    expect([await names('program'), await names('pol')]).toEqual([['6:C'], []]);
    // held: it stays picked
    gfx.live.sendTo(['pol'], true); await strap('D'); await strap('E');
    expect([await names('program'), await names('pol'), gfx.live.status().to]).toEqual([['6:C'], ['6:E'], ['pol']]);
    expect((await doIt('to:xyz')).statusCode).toBe(404);
  });

  it('a graphic for one language is refused for another, and the choice is kept', async () => {
    const { doIt, strap, gfx } = await world();
    await doIt('to:pol');
    expect((await strap('B', { outputs: ['esp'] })).statusCode).toBe(400);
    expect(gfx.live.status().to).toEqual(['pol']);
  });

  it('hides a language, or all but one, and brings back what is on air', async () => {
    const { names, doIt, strap } = await world();
    await strap('A'); await doIt('hide:esp');
    expect([await names('program'), await names('esp')]).toEqual([['6:A'], []]);
    await strap('B'); await doIt('show:esp');
    expect(await names('esp')).toEqual(['6:B']);
    await doIt('only:program');
    expect([await names('program'), await names('esp'), await names('pol')]).toEqual([['6:B'], [], []]);
    await doIt('show:all');
    expect(await names('pol')).toEqual(['6:B']);
  });

  it('a graphic on air is moved between languages, and can need a text of its own', async () => {
    const { names, strap, post, gfx } = await world();
    await strap('A', { lang: { esp: { name: 'Á' } }, ownOnly: true });
    expect([await names('program'), await names('esp'), await names('pol')]).toEqual([['6:A'], ['6:Á'], []]);
    const token = gfx.live.status().program[0].token;
    await post('/api/gfx/live/update', { token, values: {}, lang: { esp: { name: 'Á' }, pol: { name: 'Ą' } } });
    expect(await names('pol')).toEqual(['6:Ą']); // written on air: it comes in
    await post('/api/gfx/live/route', { token, outputs: ['esp'] });
    expect([await names('program'), await names('esp'), await names('pol')]).toEqual([[], ['6:Á'], []]);
    await post('/api/gfx/live/route', { token, outputs: [] });
    expect(await names('esp')).toEqual([]);
  });

  it('many layers at once, each with its settings', async () => {
    const layers = Array.from({ length: 15 }, (_, i) => ({ id: i + 1, name: `L${i + 1}` })) as any[];
    Object.assign(layers[1], { takesOut: [6] }); Object.assign(layers[9], { keep: true, x: 20, scale: 80 }); Object.assign(layers[6], { outputs: ['esp'] }); Object.assign(layers[12], { duration: 4 });
    const { app, see, names, strap, doIt, gfx } = await world(layers);
    for (let i = 1; i <= 15; i++) await strap(`n${i}`, { layer: i });
    expect((await see('esp')).length).toBe(15);
    expect((await see('program')).length).toBe(14); // layer 7 is for esp only
    expect((await app.inject('/gfx/api/view')).json().look).toEqual({ 10: { x: 20, y: 0, scale: 80, opacity: 100 } });
    expect(gfx.live.status().program.find((l) => l.layer === 13)!.autoOutAt).toBeGreaterThan(0);
    await doIt('to:pol'); await strap('full', { layer: 2 });
    expect((await names('pol')).some((n: string) => n.startsWith('6:'))).toBe(false); // the full screen took it out, there only
    expect((await names('esp')).some((n: string) => n.startsWith('6:'))).toBe(true);
    await doIt('clear');
    expect(await names('program')).toEqual(['10:n10']);
    await doIt('clear:all');
    expect(await names('program')).toEqual([]);
    expect((await app.inject({ method: 'PUT', url: '/api/gfx/config', payload: { layers: [layers[0], layers[0]] } })).statusCode).toBe(400);
  });

  it('items that go together: one take, one cue, one out', async () => {
    const { app, post, gfx, names, doIt } = await world();
    const it = (id: string, templateId: string, more = {}) => ({ id, templateId, name: id, values: {}, layer: null, duration: null, ...more });
    await app.inject({ method: 'PUT', url: '/api/gfx/playlists/p', payload: { name: 'P', mode: 'manual', loop: false, items: [it('a', 'starter-lower-third'), it('b', 'starter-ticker', { together: true }), it('c', 'starter-clock'), it('d', 'starter-results', { together: true })] } });
    await post('/api/gfx/live/cue', { playlistId: 'p', itemId: 'a' });
    expect((await names('preview-esp')).length).toBe(2);
    await doIt('take');
    expect(gfx.live.status().program.map((l) => l.itemId)).toEqual(['a', 'b']);
    expect(gfx.live.status().cue!.itemId).toBe('c');
    await doIt('prev'); expect(gfx.live.status().cue!.itemId).toBe('a');
    await doIt('next'); await doIt('next'); expect(gfx.live.status().cue!.itemId).toBe('c'); // the end of the list
    await doIt('toggle:a');
    expect(gfx.live.status().program.every((l) => l.state === 'out')).toBe(true);
  });

  it('a language switched off for today shows nothing and keeps its texts', async () => {
    const { app, names, strap, doIt, gfx } = await world();
    const put = (channels: any[]) => app.inject({ method: 'PUT', url: '/api/gfx/config', payload: { channels } });
    await strap('A', { lang: { esp: { name: 'Á' } } });
    await doIt('to:esp');
    await put([ch('program', ''), { ...ch('esp'), off: true }, ch('pol')]);
    expect([await names('esp'), await names('pol'), gfx.live.status().to]).toEqual([[], ['6:A'], null]);
    expect((await doIt('to:esp')).statusCode).toBe(404);
    await put([ch('program', ''), ch('esp'), ch('pol')]);
    expect(await names('esp')).toEqual(['6:Á']);
    expect((await put([{ ...ch('program', ''), off: true }])).statusCode).toBe(400);
  });

  it('puts a language into its own vMix', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => { calls.push(String(u)); return new Response('<vmix><inputs></inputs></vmix>'); });
    undo.push(() => vi.unstubAllGlobals());
    const { app, post } = await make();
    await app.inject({ method: 'PUT', url: '/api/gfx/config', payload: { channels: [ch('program', ''), { ...ch('esp'), vmix: 'http://10.0.0.9:8088/' }] } });
    await post('/api/gfx/vmix', { channel: 'esp', base: 'http://10.0.0.1:4310' });
    expect(calls.every((c) => c.startsWith('http://10.0.0.9:8088/api/'))).toBe(true);
    expect(decodeURIComponent(calls[1])).toContain('Browser|http://10.0.0.1:4310/gfx/output?ch=esp');
  });
});
