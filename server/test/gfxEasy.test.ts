// The simple ways of the HTML graphics: a GT title opened as a graphic, data picked by table / row / column, layers
// dragged in the list, a text set from outside.
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bindCell, bindFixed, bindRow, bindValue, ownValues, pickField, readBound } from '../../web/src/gfx/bind.js';
import { newElement, newTemplate } from '../../web/src/gfx/model.js';
import { absBox, dropEls, freshIds, insertEl } from '../../web/src/gfx/tree.js';
import { buildApp } from '../src/app.js';
import { createGfx } from '../src/services/gfx/routes.js';
import { graphicOfTitle, titleKey } from '../src/services/gfx/fromTitle.js';
import { graphicsOn } from '../src/services/modules.js';
import { zipStore } from '../src/services/xlsx.js';
import { seedTeam, setup } from './helpers.js';

const undo: (() => unknown)[] = [];
afterEach(async () => { for (const f of undo.splice(0).reverse()) await f(); });
async function make() {
  const s = setup();
  const gfx = createGfx(s.ctx, { stateFile: path.join(s.dir, 'gfx-live.json'), enabled: () => graphicsOn(s.db) });
  const app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync, gfx });
  undo.push(() => app.close());
  const post = async (url: string, payload?: unknown) => (await app.inject({ method: 'POST', url, payload: payload as any })).json();
  return { ...s, app, gfx, post };
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PIC = 'aaaaaaaa-0000-0000-0000-000000000001\\PANEL.png', PART = 'bbbbbbbb-0000-0000-0000-000000000001';
const DOC = `<?xml version="1.0" encoding="utf-16"?>
<Composition Width="1920" Height="1080">
  <Layer Name="BOARD" Dimensions="1000,400,0" Location="100,50,0"><Layer.Composition><Composition Width="1000" Height="400">
    <Image Name="PANEL" Dimensions="1000,400,0"><Image.Bitmap><Bitmap Source="${PIC}" /></Image.Bitmap></Image>
    <TextBlock Name="RACE 1" Dimensions="300,40,0" Location="20,30,0" Text="RACE 1" FontFamily="General Sans" FontWeight="SemiBold" FontSize="25"><TextBlock.Fill><Brush Color="#FFFFCC00" /></TextBlock.Fill></TextBlock>
    <TextBlock Name="HEADLINE" Dimensions="300,40,0" Location="20,90,0" Text="TODAY" FontSize="30" />
    <Rectangle Name="MASK" Dimensions="48,32,0" Location="400,30,0" Radius="4,4" />
    <TextBlock Name="SMALL" Dimensions="60,40,0" Location="400,30,0" Text="x" FontSize="12"><TextBlock.Mask><Mask Object="MASK" /></TextBlock.Mask></TextBlock>
  </Composition></Layer.Composition></Layer>
  <Storyboard><Storyboard.Animations>
    <Fly Object="BOARD" Delay="0.2" Duration="0.5" Direction="Bottom" Interpolation="Linear" />
    <Fade Object="HEADLINE" Delay="0.5" Duration="0.4" />
  </Storyboard.Animations></Storyboard>
</Composition>`;
const gtzip = (doc = DOC) => zipStore([[PART, PNG], ['resources.xml', Buffer.from(`<resources><resource filename="${PIC}"><source guid="${PART}">${PIC}</source></resource></resources>`)], ['document.xml', Buffer.from(doc)], ['thumbnail.png', PNG],
  ['[Content_Types].xml', Buffer.from(`<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="text/xml" /><Default Extension="png" ContentType="image/png" /><Override PartName="/${PART}" ContentType="application/octet-stream" /></Types>`)]]);
async function upload(app: any, name: string) {
  const b = 'xx', payload = Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), gtzip(), Buffer.from(`\r\n--${b}--\r\n`)]);
  return (await app.inject({ method: 'POST', url: '/api/gtzip/templates', payload, headers: { 'content-type': `multipart/form-data; boundary=${b}` } })).json();
}

describe('a GT title as an HTML graphic', () => {
  it('knows its dashboard data by the name of the title', () => {
    expect(graphicOfTitle('ssl_schedule.gtzip')).toBe('schedule');
    expect(graphicOfTitle('SSL Schedule 2')).toBe('schedule');
    expect(graphicOfTitle('something')).toBeNull();
    expect(titleKey('POS 1.Text')).toBe('pos1');
  });

  it('keeps layers, colours, masks and animations, and binds the data vMix gets', async () => {
    const { app, post } = await make();
    const r = await post('/api/gfx/from-title', { template: (await upload(app, 'ssl_schedule.gtzip')).id });
    const t = r.template, board = t.elements[0], by = (n: string) => board.children.find((e: any) => e.name === n);
    expect(r.data).toBe('Day schedule');
    expect(t.sources).toEqual([{ key: 'title', kind: 'title', sheet: 'schedule' }]);
    expect(board).toMatchObject({ type: 'group', name: 'BOARD', x: 100, y: 50, w: 1000, in: { preset: 'slide', dir: 'up', delay: 200, dur: 500, ease: 'linear' } });
    expect(by('RACE 1')).toMatchObject({ type: 'text', text: '{{title.race1}}', font: 'General Sans', weight: 600, size: 25, color: '#ffcc00', x: 20, y: 30 });
    // the dashboard has no HEADLINE: the operator types it; its delay counts from its layer's
    expect(by('HEADLINE')).toMatchObject({ text: '{{HEADLINE}}', in: { preset: 'fade', delay: 300, dur: 400 } });
    expect(t.fields.find((f: any) => f.key === 'HEADLINE')).toMatchObject({ label: 'HEADLINE', default: 'TODAY' });
    expect(by('PANEL')).toMatchObject({ type: 'image', src: expect.stringMatching(/^gt .*\.png$/i) });
    expect(by('SMALL (mask)')).toMatchObject({ type: 'group', clip: true, x: 400, y: 30, w: 48, h: 32, radius: 4 });
    expect(by('MASK')).toBeUndefined();
    // opened again: the picture is not kept twice
    const n = (await app.inject('/api/gfx')).json().files.length;
    await post('/api/gfx/from-title', { template: (await upload(app, 'other.gtzip')).id });
    const g = (await app.inject('/api/gfx')).json();
    expect(g.files.length).toBe(n);
    expect(g.templates.find((x: any) => x.name === 'other').sources).toEqual([]); // no data of its own: fields only
  });

  it('serves the fonts of the titles without a login', async () => {
    const { app } = await make();
    expect((await app.inject('/api/gfx')).json().fonts.map((f: any) => f.family)).toContain('Space Grotesk');
    expect((await app.inject('/gfx/font/space-grotesk')).statusCode).toBe(200);
    expect((await app.inject('/gfx/font/..%2F..%2Fpackage.json')).statusCode).toBe(404);
  });
});

describe('a text from outside, as SetText in vMix', () => {
  it('is kept in the playlist and changed on air', async () => {
    const { app, post } = await make();
    const pl = (await app.inject('/api/gfx')).json().playlists[0], item = pl.items.find((i: any) => i.templateId === 'starter-lower-third');
    await post('/api/gfx/live/take', { ref: { playlistId: pl.id, itemId: item.id } });
    const r = (await app.inject(`/api/gfx/text?graphic=${encodeURIComponent(item.name)}&field=Name&value=${encodeURIComponent('Zoë ŻAK')}`)).json();
    expect(r).toMatchObject({ ok: true, playlist: 1, onAir: 1 });
    expect((await app.inject('/api/gfx/live')).json().program[0].values.name).toBe('Zoë ŻAK');
    expect((await app.inject('/api/gfx')).json().playlists[0].items.find((i: any) => i.id === item.id).values.name).toBe('Zoë ŻAK');
    expect((await app.inject('/api/gfx/text?graphic=nothing&field=Name&value=x')).statusCode).toBe(404);
    expect((await app.inject(`/api/gfx/text?graphic=${encodeURIComponent(item.name)}&field=nope&value=x`)).statusCode).toBe(404);
  });
});

describe('data by table, row and column', () => {
  const start = () => { const a = newElement('text', { name: 'Name' }), b = newElement('text', { name: 'Code' }); return { t: { ...newTemplate(), elements: [a, b] }, a, b }; };
  const el = (t: any, id: string) => t.elements.find((e: any) => e.id === id);

  it('writes the placeholders and shares one row between elements', async () => {
    const { t, a, b } = start();
    const p = pickField(t, 'Teams', 'Code', 'POL');
    let x = bindCell(p.t, a, 'text', { sheet: 'Teams', column: 'Name', where: 'Code', is: p.is });
    x = bindCell(x, b, 'text', { sheet: 'Teams', column: 'Code', where: 'Code', is: p.is });
    expect(x.sources).toHaveLength(1);
    expect(x.fields).toEqual([{ key: 'team', label: 'Team', type: 'team', default: 'POL' }]);
    expect(readBound(x, el(x, a.id), 'text', null)).toMatchObject({ kind: 'data', column: 'Name' });
    const s = await make(); seedTeam(s.db, 'POL', []);
    expect(((await s.gfx.data.resolve(x.sources as any, { team: 'POL' })).teams as any).Code).toBe('POL');
    // plain text again on both: the source and the team field go with them
    x = bindFixed(bindFixed(x, el(x, a.id), 'text', 'A'), el(x, b.id), 'text', 'B');
    expect([x.sources, x.fields]).toEqual([[], []]);
  });

  it('takes a row by its number', async () => {
    const { t, a } = start(), s = await make();
    seedTeam(s.db, 'BRA', []); seedTeam(s.db, 'POL', []);
    const all = (await s.gfx.data.resolve([{ key: 'k', kind: 'sheet', sheet: 'Teams', many: true }], {})).k as any[];
    const x = bindCell(t, a, 'text', { sheet: 'Teams', column: 'Code', row: 2 });
    const row = (await s.gfx.data.resolve(x.sources as any, {})).teams as any;
    expect(row.Code).toBe(all[1].Code);
    expect(await s.gfx.data.resolve([{ key: 'k', kind: 'sheet', sheet: 'Teams', row: 999 }], {})).toEqual({ k: {} });
  });

  it('makes a value named after the layer, and gives a copy its own', () => {
    const { t, a } = start();
    let x = bindValue(t, a, 'text', 'Anna');
    expect(x.fields).toEqual([{ key: 'name', label: 'Name', type: 'text', default: 'Anna' }]);
    const c = { ...freshIds(el(x, a.id)), name: 'Name copy' };
    x = ownValues({ ...x, elements: insertEl(x.elements, c, { after: a.id }) }, [c.id]);
    expect(x.fields.map((f) => f.label)).toEqual(['Name', 'Name 2']);
    expect(el(x, c.id).text).toBe('{{name_2}}');
    // a name that would hide the row or the language is not used
    expect(bindValue(t, { ...a, name: 'Row' }, 'text', '').fields[0].key).not.toBe('row');
  });

  it('reads a column of the row inside a list, and leaves mixed text alone', () => {
    const cell = newElement('text', { name: 'C' }), list = newElement('list', { source: 'r', children: [cell] });
    const t = { ...newTemplate(), elements: [list] }, x = bindRow(t, cell, 'text', 'Points');
    expect(readBound(x, x.elements[0].children![0], 'text', list)).toEqual({ kind: 'row', column: 'Points' });
    expect(readBound(t, { ...cell, text: 'P {{row.Points}}' }, 'text', list).kind).toBe('mixed');
  });
});

describe('layers dragged in the list', () => {
  const mk = () => { const a = newElement('rect', { name: 'a', x: 10, y: 10 }), b = newElement('rect', { name: 'b', x: 300, y: 200 }), c = newElement('text', { name: 'c', x: 5, y: 6 }), g = newElement('group', { name: 'g', x: 100, y: 100, children: [c] }); return { els: [a, g, b], a, b, c, g }; };
  const names = (l: any[]) => l.map((e) => e.name);
  it('reorders, goes into a group and out again without moving on screen', () => {
    const { els, a, b, c, g } = mk();
    expect(names(dropEls(els, [a.id], b.id, 'above'))).toEqual(['g', 'b', 'a']);
    expect(names(dropEls(els, [b.id], a.id, 'below'))).toEqual(['b', 'a', 'g']);
    const into = dropEls(els, [b.id], g.id, 'into');
    expect(names(into)).toEqual(['a', 'g']);
    expect(absBox(into, b.id)).toMatchObject({ x: 300, y: 200 });
    const out = dropEls(into, [c.id, b.id], a.id, 'above');
    expect(names(out)).toEqual(['a', 'c', 'b', 'g']);
    expect(absBox(out, c.id)).toMatchObject({ x: 105, y: 106 });
  });
  it('never puts a group into itself', () => {
    const { els, c, g } = mk();
    expect(dropEls(els, [g.id], c.id, 'above')).toBe(els);
  });
});
