// Pictures: every slot of every owner takes a good PNG or JPG through the upload form and refuses the rest in words;
// the PNG generator draws every shape within its size; the paths and names work on Windows.
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { fullWorld } from '../sweep/world.js';
import { cleanName, listAssets, organizeAssets, readableBase, saveUpload, tidyAssetsFolder } from '../../src/services/assets.js';
import { inspectImage } from '../../src/services/images.js';
import { encodePng } from '../../src/services/png.js';
import { slotsFor, type OwnerType } from '../../src/services/slots.js';
import { createPerson } from '../../src/services/general.js';
import { updateTeam } from '../../src/services/teams.js';
import { normalizeLogo, LOGO_CANVAS } from '../../src/services/logo.js';
import { hasRing, isRounded, shapeFlag } from '../../src/services/flagShape.js';
import { renderElement, gradientVersions, parseHex, toHex, cutPolygon } from '../../src/services/generator/render.js';
import { readable } from '../broadcast/studio.js';

const w = await fullWorld();
afterAll(() => w.close());
const person = createPerson(w.db, w.eventId, { name: 'Ada', surname: 'Voice' });
const OWN: [OwnerType, string][] = [['team', w.teams[0]], ['sailor', w.crews[0].sailorIds[0]], ['person', person]];
const png = encodePng(90, 60, (x, y) => [x * 2, y * 4, 80, 255]);
// the smallest baseline JPEG header with a size in it (8 × 6)
const jpg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0000b080006000801011100ffd9', 'hex');
const send = (owner: string, id: string, slot: string, name: string, buf: Buffer, type = 'image/png') => {
  const b = 'XXBOUNDARYXX';
  return w.app.inject({ method: 'POST', url: `/api/${({ team: 'teams', sailor: 'sailors', person: 'people' } as Record<string, string>)[owner] ?? owner}/${id}/assets/${slot}/upload`, headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), buf, Buffer.from(`\r\n--${b}--\r\n`)]) });
};
const slots = OWN.flatMap(([o, id]) => slotsFor(o).map((s) => [o, s.key, id] as const));

describe.each(slots)('%s %s', (owner, slot, id) => {
  it('takes a PNG, shows it, gives a new name to the next one and lets it be removed', async () => {
    const r = await send(owner, id, slot, 'my pic.png', png);
    expect(r.statusCode, r.body).toBe(200);
    const a = listAssets(w.ctx, owner, id)[slot]!;
    const first = path.join(w.ctx.assetsDir, (w.db.prepare('SELECT stored_rel_path p FROM assets WHERE id = ?').get(a.id) as { p: string }).p);
    expect(fs.existsSync(first)).toBe(true);
    expect((await w.app.inject(a.previewUrl!)).statusCode).toBe(200);
    expect((await send(owner, id, slot, 'other.png', png)).statusCode).toBe(200);
    const b = (w.db.prepare('SELECT stored_rel_path p FROM assets WHERE id = ?').get(a.id) as { p: string }).p;
    expect(path.join(w.ctx.assetsDir, b)).not.toBe(first); // vMix keeps a picture by its path
    expect(fs.existsSync(first)).toBe(false);
  });
  it.each([['empty', Buffer.alloc(0)], ['a text file', Buffer.from('hello')], ['a PNG cut off after its header', png.subarray(0, 24)], ['a PNG with its picture data missing', png.subarray(0, 60)], ['a GIF', Buffer.from('GIF89a')], ['only the PNG signature', png.subarray(0, 8)], ['only the JPG signature', jpg.subarray(0, 3)]])('%s: refused in words, the old picture stays', async (what, buf) => {
    const was = JSON.stringify(listAssets(w.ctx, owner, id)[slot]);
    const r = await send(owner, id, slot, 'x.png', buf);
    expect(r.statusCode, `${what}: ${r.body}`).toBe(400);
    expect(readable(r.json().error ?? r.json().message)).toBe(true);
    expect(JSON.stringify(listAssets(w.ctx, owner, id)[slot])).toBe(was);
  });
});

describe('uploads', () => {
  it('without a file, for nobody, for no such place', async () => {
    expect((await w.app.inject({ method: 'POST', url: `/api/teams/${w.teams[0]}/assets/flag_big/upload` })).statusCode).toBeLessThan(500);
    expect((await send('team', 'nobody', 'flag_big', 'x.png', png)).statusCode).toBe(404);
    expect((await send('team', w.teams[0], 'nothing', 'x.png', png)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await send('boat', w.teams[0], 'flag_big', 'x.png', png)).statusCode).toBeGreaterThanOrEqual(400);
  });
  it('a team renamed: its files follow, and a name with signs Windows refuses is cleaned', async () => {
    await send('team', w.teams[1], 'flag_big', 'x.png', png);
    updateTeam(w.db, w.teams[1], { name: 'A/B: "C" <D>|?*.' } as never);
    organizeAssets(w.ctx);
    const rel = readableBase(w.db, 'team', w.teams[1], 'flag_big');
    expect(rel).not.toMatch(/[:*?"<>|]/);
    expect(fs.existsSync(path.join(w.ctx.assetsDir, `${rel}.png`))).toBe(true);
    expect(organizeAssets(w.ctx)).toBe(0);
    tidyAssetsFolder(w.ctx);
    expect(fs.existsSync(path.join(w.ctx.assetsDir, `${rel}.png`))).toBe(true);
  });
  it.each([['a/b\\c', 'a b c'], ['  x  ', 'x'], ['...', 'x'], ['a. ', 'a'], ['', 'x'], ['Żółć É', 'Żółć É'], ['a\u0000b\nc', 'a b c'], ['x'.repeat(200), 'x'.repeat(80)]])('the name %j becomes %j', (a, b) => { expect(cleanName(a)).toBe(b); });
});

describe('reading a picture', () => {
  it('PNG and JPG sizes', () => { expect(inspectImage(png)).toMatchObject({ kind: 'png', width: 90, height: 60 }); expect(inspectImage(jpg)).toMatchObject({ kind: 'jpeg', width: 8, height: 6 }); });
  it('a JPG with a thumbnail, padding and tables in front of its size', () => { const seg = (m: number, n: number) => Buffer.concat([Buffer.from([0xff, m, (n + 2) >> 8, (n + 2) & 255]), Buffer.alloc(n, 7)]); expect(inspectImage(Buffer.concat([jpg.subarray(0, 2), seg(0xe1, 500), Buffer.from([0]), seg(0xc4, 30), seg(0xdb, 65), jpg.subarray(20)]))).toMatchObject({ width: 8, height: 6 }); });
  it.each(Array.from({ length: 30 }, (_, i) => i))('random bytes %i never hang or throw', (n) => { const b = Buffer.from(Array.from({ length: 200 }, (_, i) => (i * 37 * (n + 1) + n * n) % 256)); inspectImage(b); inspectImage(Buffer.concat([Buffer.from([0xff, 0xd8]), b])); inspectImage(Buffer.concat([png.subarray(0, 8), b])); });
});

describe('flags and logos', () => {
  it.each([[3, 2], [90, 60], [64, 64], [1, 1], [400, 100], [300, 360], [2, 200]])('a %i × %i flag gets round corners and its ring once', (x, y) => { const src = encodePng(x, y, () => [200, 0, 0, 255]); const a = shapeFlag(src); const i = inspectImage(a)!; expect([i.width > 0, i.height > 0]).toEqual([true, true]); if (Math.min(x, y) >= 60) { expect([isRounded(a), hasRing(a)]).toEqual([true, true]); expect(shapeFlag(a).equals(a)).toBe(true); } });
  it.each([['white around', [255, 255, 255, 255]], ['nothing around', [0, 0, 0, 0]]])('a logo with %s comes out on the standard canvas', (_n, bg) => { const src = encodePng(120, 50, (x, y) => (bg && !(x > 30 && x < 90 && y > 10 && y < 40 && bg[3] !== 0 || (bg[3] === 0 && bg[0] === 0 && x > 30 && x < 90)) ? bg as [number, number, number, number] : [20, 60, 200, 255])); const i = inspectImage(normalizeLogo(src))!; expect([i.width, i.height]).toEqual([LOGO_CANVAS.width, LOGO_CANVAS.height]); });
  it.each([[255], [0]])('an empty logo (one colour, alpha %i) is refused in words', (a) => { expect(() => normalizeLogo(encodePng(120, 50, () => [20, 60, 200, a]))).toThrow(/logo is empty/); });
  it('a PNG whose data does not unpack is refused', () => { const bad = Buffer.concat([png.subarray(0, 41), deflateSync(Buffer.from('nonsense')), png.subarray(-12)]); expect(() => saveUpload(w.ctx, 'team', w.teams[0], 'flag_big', bad, 'x.png')).toThrow(); });
});

describe('PNG generator shapes', () => {
  const base = { width: 200, height: 60, radius: 12, opacity: 100, flip: false, angleOffset: 0, strokeWidth: 0, strokeColor: '#ffffff', strokeGradient: false, strokeAngle: 0, strokeOpacity: 100, pattern: false, patternOpacity: 50, patternScale: 100 };
  const g = gradientVersions(['#ff0000', '#0000ff'])[0];
  const cases: [string, Partial<typeof base> & Record<string, unknown>][] = [['plain', {}], ['1 × 1', { width: 1, height: 1 }], ['4096 wide', { width: 4096, height: 4 }], ['radius over half', { radius: 2048 }], ['no radius', { radius: 0 }], ['cut corners', { corner: 'cut', cutX: 30, cutY: 30 }], ['cut to a point', { corner: 'cut', cutX: 100, cutY: 60 }], ['cut wider than it is', { corner: 'cut', cutX: 4000, cutY: 4000 }], ['cut left', { corner: 'cut', cutX: 20, cutY: 20, cutSides: 'left' }], ['cut right', { corner: 'cut', cutX: 20, cutY: 20, cutSides: 'right' }], ['a stroke', { strokeWidth: 4 }], ['a stroke thicker than it', { strokeWidth: 200 }], ['a gradient stroke', { strokeWidth: 3, strokeGradient: true, strokeAngle: 45 }], ['from the top', { gradientFrom: 'top' }], ['from the bottom', { gradientFrom: 'bottom' }], ['turned', { angleOffset: -360 }], ['flipped', { flip: true }], ['the pattern', { pattern: true }], ['a tiny pattern', { pattern: true, patternScale: 5 }], ['a huge pattern', { pattern: true, patternScale: 1000 }], ['a notch', { notch: 20 }], ['a notch over its height', { notch: 400 }], ['half see-through', { opacity: 50 }], ['not to be seen', { opacity: 0 }]];
  it.each(cases)('%s', (name, o) => {
    const e = { ...base, ...o }, r = renderElement(e as never, g, 1);
    expect([r.width, r.height, r.data.length]).toEqual([e.width, e.height, e.width * e.height * 4]);
    let on = 0, most = 0; for (let i = 3; i < r.data.length; i += 4) { if (r.data[i]) on++; most = Math.max(most, r.data[i]); }
    if (name === 'not to be seen') expect(on).toBe(0); else expect(on).toBeGreaterThan(0);
    if (name === 'half see-through') expect(Math.abs(most - 128)).toBeLessThan(3);
  });
  it('flipped is the same picture the other way round', () => { const a = renderElement(base as never, g, 1), b = renderElement({ ...base, flip: true } as never, g, 1); const px = (r: typeof a, x: number) => [...r.data.slice((30 * 200 + x) * 4, (30 * 200 + x) * 4 + 3)]; expect(px(a, 20).map((v, i) => Math.abs(v - px(b, 179)[i])).every((d) => d <= 2)).toBe(true); });
  it.each(['#ff8000', '#FFFFFF', '#000000'])('colour %s there and back', (c) => { expect(toHex(parseHex(c)).toLowerCase()).toBe(c.toLowerCase()); });
  it.each([['both', 8], ['left', 6], ['right', 6]] as const)('cut corners on %s', (s, n) => { expect(cutPolygon(100, 30, 10, 10, s).length).toBe(n); });
});
