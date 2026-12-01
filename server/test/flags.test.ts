import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { seedTeam, setup } from './helpers.js';
import { listAssets, saveUpload } from '../src/services/assets.js';
import { hasRing, isRounded, ringFlag, roundFlag, shapeFlag, thinRingFlag } from '../src/services/flagShape.js';
import { roundStoredFlagsOnStart } from '../src/services/flags.js';
import { setSetting } from '../src/db/db.js';

const square = (w: number, h: number) => { const p = new PNG({ width: w, height: h }); p.data.fill(255); return PNG.sync.write(p); };
const alpha = (buf: Buffer, x: number, y: number) => { const p = PNG.sync.read(buf); return p.data[(y * p.width + x) * 4 + 3]; };

describe('rounded flags', () => {
  it('ships every bundled flag rounded and ringed', () => {
    const dir = 'fixtures/graphics/flags';
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png'));
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => !isRounded(fs.readFileSync(`${dir}/${f}`)))).toEqual([]);
    expect(files.filter((f) => !hasRing(fs.readFileSync(`${dir}/${f}`)))).toEqual([]);
  });

  it('cuts the corners at 18 % of the height, smoothly, once', () => {
    const r = roundFlag(square(300, 200)); // radius 36
    expect(isRounded(r)).toBe(true);
    expect([alpha(r, 0, 0), alpha(r, 299, 199), alpha(r, 5, 5)]).toEqual([0, 0, 0]);
    expect([alpha(r, 150, 0), alpha(r, 0, 100), alpha(r, 36, 36), alpha(r, 150, 100)]).toEqual([255, 255, 255, 255]);
    const edge = alpha(r, 10, 10); // on the arc: partly covered
    expect(edge).toBeGreaterThan(0); expect(edge).toBeLessThan(255);
    expect(roundFlag(r)).toBe(r); // already rounded: unchanged
  });

  it('rounds every flag upload and the flags stored before', () => {
    const { db, ctx } = setup();
    const { teamId } = seedTeam(db, 'ANT', []);
    const a = saveUpload(ctx, 'team', teamId, 'flag_small', square(300, 200), 'ANT.png');
    expect(isRounded(fs.readFileSync(a.storedPath!))).toBe(true);
    // a square flag left from an older version
    fs.writeFileSync(a.storedPath!, square(300, 200));
    setSetting(db, 'flags.rounded', '');
    expect(roundStoredFlagsOnStart(ctx)).toBe(1);
    expect(isRounded(fs.readFileSync(listAssets(ctx, 'team', teamId).flag_small!.storedPath!))).toBe(true);
    expect(hasRing(fs.readFileSync(listAssets(ctx, 'team', teamId).flag_small!.storedPath!))).toBe(true);
    expect(roundStoredFlagsOnStart(ctx)).toBe(0); // once
    // other slots stay as they are
    const e = saveUpload(ctx, 'team', teamId, 'emblem_dark', square(64, 64), 'e.png');
    expect(isRounded(fs.readFileSync(e.storedPath!))).toBe(false);
  });

  it('rings every flag with a thin light line inside its rounded edge, 2 px on an 80 px flag, once', () => {
    const red = (w: number, h: number) => { const p = new PNG({ width: w, height: h }); for (let i = 0; i < w * h; i++) p.data.set([200, 0, 0, 255], i * 4); return PNG.sync.write(p); };
    const f = shapeFlag(red(120, 80));
    const px = (b: Buffer, x: number, y: number) => { const p = PNG.sync.read(b); const o = (y * p.width + x) * 4; return [...p.data.subarray(o, o + 4)]; };
    expect(isRounded(f)).toBe(true);
    expect(hasRing(f)).toBe(true);
    // the ring: the two outer rows and columns, the flag inside, the corners still clear
    expect(px(f, 60, 0)).toEqual([0xd8, 0xe1, 0xef, 255]);
    expect(px(f, 60, 1)).toEqual([0xd8, 0xe1, 0xef, 255]);
    expect(px(f, 0, 40)).toEqual([0xd8, 0xe1, 0xef, 255]);
    expect(px(f, 60, 3)).toEqual([200, 0, 0, 255]);
    expect(px(f, 60, 40)).toEqual([200, 0, 0, 255]);
    expect(px(f, 0, 0)[3]).toBe(0);
    // on the rounded corner too (anti-aliased), not a square ring
    const corner = px(f, 5, 5);
    expect(corner[2]).toBeGreaterThan(100);
    expect(ringFlag(f)).toBe(f);
    // a small flag: at least 1 px
    expect(px(shapeFlag(red(48, 32)), 24, 0)).toEqual([0xd8, 0xe1, 0xef, 255]);
  });

  it('a thinner ring for the big flags: the stored ring painted over with the flag colours, a thin one drawn', () => {
    const red = (w: number, h: number) => { const p = new PNG({ width: w, height: h }); for (let i = 0; i < w * h; i++) p.data.set([200, 0, 0, 255], i * 4); return PNG.sync.write(p); };
    const px = (b: Buffer, x: number, y: number) => { const p = PNG.sync.read(b); const o = (y * p.width + x) * 4; return [...p.data.subarray(o, o + 4)]; };
    const f = shapeFlag(red(900, 600)); // stored ring: 15 px
    expect(px(f, 450, 10)).toEqual([0xd8, 0xe1, 0xef, 255]);
    const t = thinRingFlag(f, 1.5 / 133); // about 7 px at 600 high
    expect(px(t, 450, 2)).toEqual([0xd8, 0xe1, 0xef, 255]);
    expect(px(t, 450, 10)).toEqual([200, 0, 0, 255]);
    expect(px(t, 2, 300)).toEqual([0xd8, 0xe1, 0xef, 255]);
    expect(px(t, 12, 300)).toEqual([200, 0, 0, 255]);
    // on the corner too: the old ring gone, the shape kept
    expect(px(t, 0, 0)[3]).toBe(0);
    expect(px(t, 60, 60)).toEqual([200, 0, 0, 255]);
  });

  it('the big flag rings 1 px as the lower third shows it (80 px high), the stored ones drawn again once', () => {
    const { db, ctx } = setup();
    const { teamId } = seedTeam(db, 'ANU', []);
    const red = (w: number, h: number) => { const p = new PNG({ width: w, height: h }); for (let i = 0; i < w * h; i++) p.data.set([200, 0, 0, 255], i * 4); return PNG.sync.write(p); };
    const px = (b: Buffer, x: number, y: number) => { const p = PNG.sync.read(b); const o = (y * p.width + x) * 4; return [...p.data.subarray(o, o + 4)]; };
    const a = saveUpload(ctx, 'team', teamId, 'flag_big', red(900, 600), 'b.png');
    const b = fs.readFileSync(a.storedPath!);
    expect(px(b, 450, 6)).toEqual([0xd8, 0xe1, 0xef, 255]); // 7.5 px at 600 high
    expect(px(b, 450, 9)).toEqual([200, 0, 0, 255]);
    // one stored with the first, wider ring: drawn again thinner on the next start
    fs.writeFileSync(a.storedPath!, shapeFlag(red(900, 600)));
    expect(px(fs.readFileSync(a.storedPath!), 450, 12)).toEqual([0xd8, 0xe1, 0xef, 255]);
    setSetting(db, 'flags.rounded', 'ringed-1');
    expect(roundStoredFlagsOnStart(ctx)).toBe(1);
    const again = fs.readFileSync(listAssets(ctx, 'team', teamId).flag_big!.storedPath!);
    expect(px(again, 450, 12)).toEqual([200, 0, 0, 255]);
    expect(px(again, 450, 3)).toEqual([0xd8, 0xe1, 0xef, 255]);
    expect(roundStoredFlagsOnStart(ctx)).toBe(0);
  });
});
