import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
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
    expect(first).toMatchObject({ layer: 20, state: 'in', rev: 1, name: 'Name strap' });
    expect(first.values).toMatchObject({ name: 'Anna KOWALSKA', role: 'Helm' }); // defaults fill the rest

    st = (await post('/api/gfx/live/take', { ref: { templateId: 'starter-lower-third', values: { name: 'Jan NOWAK' } } })).json();
    expect(st.program).toHaveLength(1);
    expect(st.program[0].token).not.toBe(first.token);

    st = (await post('/api/gfx/live/take', { ref: { templateId: 'starter-ticker' } })).json();
    expect(st.program.map((l: any) => l.layer)).toEqual([20, 40]);

    const tok = st.program[0].token;
    st = (await post('/api/gfx/live/update', { layer: 20, values: { role: 'Tactician' } })).json();
    expect(st.program[0]).toMatchObject({ token: tok, rev: 2 });
    expect(st.program[0].values.role).toBe('Tactician');

    st = (await post('/api/gfx/live/out', { layer: 20 })).json();
    expect(st.program.find((l: any) => l.layer === 20).state).toBe('out');
    st = (await post('/api/gfx/live/clear')).json();
    expect(st.program.every((l: any) => l.state === 'out')).toBe(true);
    expect((await post('/api/gfx/live/update', { layer: 40, values: {} })).statusCode).toBe(400);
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
    expect(got[1].layers[0]).toMatchObject({ layer: 30, state: 'in' });
    expect(got[1].layers[0].template.elements.length).toBeGreaterThan(0);
  });

  it('Companion keys by action name', async () => {
    const { app } = await make();
    const doIt = (a: string) => app.inject(`/api/gfx/do?a=${encodeURIComponent(a)}`);
    expect((await doIt('playlist:show')).statusCode).toBe(200);
    expect((await doIt('take')).statusCode).toBe(200);
    expect((await doIt('in:3')).statusCode).toBe(200); // third item of the playlist
    let st = (await app.inject('/api/gfx/live')).json();
    expect(st.program.map((l: any) => l.itemId)).toEqual(['i1', 'i3']);
    expect((await doIt('out:40')).statusCode).toBe(200);
    expect((await doIt('toggle:Clock')).statusCode).toBe(200);
    st = (await app.inject('/api/gfx/live')).json();
    expect(st.program.find((l: any) => l.itemId === 'i4').state).toBe('in');
    expect((await doIt('clear')).statusCode).toBe(200);
    expect((await doIt('nope')).statusCode).toBe(400);
    expect((await doIt('in:missing')).statusCode).toBe(404);
  });

  it('goes out by itself, and an automatic playlist goes on by itself', async () => {
    let t = 1_000_000;
    const { gfx } = await make({ now: () => t });
    const pl = { id: 'auto', name: 'Rotation', mode: 'auto', loop: true, items: [
      { id: 'a', templateId: 'starter-clock', name: 'A', values: {}, layer: 30, duration: 5 },
      { id: 'b', templateId: 'starter-countdown', name: 'B', values: {}, layer: 30, duration: 5 },
    ] };
    gfx.store.save('playlist', pl);
    await gfx.live.take({ playlistId: 'auto', itemId: 'a' });
    t += 5_700; await (gfx.live as any).tick(); await new Promise((r) => setTimeout(r, 20));
    expect(gfx.live.status().program.map((l) => [l.itemId, l.state])).toEqual([['b', 'in']]);
    t += 5_800; await (gfx.live as any).tick(); await new Promise((r) => setTimeout(r, 20));
    expect(gfx.live.status().program.map((l) => [l.itemId, l.state])).toEqual([['a', 'in']]); // round again

    await gfx.live.take({ templateId: 'starter-lower-third', duration: 3 });
    t += 3_900; await (gfx.live as any).tick();
    expect(gfx.live.status().program.find((l) => l.layer === 20)?.state).toBe('out');
    t += 5_000; await (gfx.live as any).tick();
    expect(gfx.live.status().program.find((l) => l.layer === 20)).toBeUndefined(); // forgotten after its Out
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
    expect(ok).toMatchObject({ id: 't1', name: 'Mine', layer: 20 }); // a broken number gets its default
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
