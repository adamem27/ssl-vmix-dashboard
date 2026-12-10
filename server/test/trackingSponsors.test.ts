import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { drawSponsorBar, sponsorSlots, SPONSOR_BARS } from '../src/services/tracking/sponsors.js';
import { normalizeLogo } from '../src/services/logo.js';
import { buildApp } from '../src/app.js';
import { setup } from './helpers.js';

/** a solid logo w × h on a white background (cleared on upload) */
function logo(w: number, h: number) {
  const p = new PNG({ width: w + 20, height: h + 20 });
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
    const o = (y * p.width + x) * 4, ink = x >= 10 && x < w + 10 && y >= 10 && y < h + 10;
    p.data[o] = ink ? 20 : 255; p.data[o + 1] = ink ? 40 : 255; p.data[o + 2] = ink ? 200 : 255; p.data[o + 3] = 255;
  }
  return normalizeLogo(PNG.sync.write(p));
}

describe('the long sponsor bar', () => {
  it('puts four logos where the design has its four SPONSOR placeholders', () => {
    expect(sponsorSlots('wide', 4).map((s) => s.cx)).toEqual([545, 765, 1155, 1375]);
  });
  it('spreads any number evenly round the emblem, the odd one on the left', () => {
    const s = sponsorSlots('wide', 5).map((x) => x.cx);
    expect(s.filter((x) => x < 960)).toHaveLength(3);
    expect(s.filter((x) => x > 960)).toHaveLength(2);
    expect(s[1] - s[0]).toBeCloseTo(s[2] - s[1]);
    expect(sponsorSlots('narrow', 0)).toEqual([]);
  });
  it('draws the logos inside the bar, the same area each, none over the emblem', () => {
    const png = drawSponsorBar('wide', [logo(300, 40), logo(100, 100), logo(60, 120), logo(200, 50)]);
    if (!png) return; // no canvas module here
    const im = PNG.sync.read(png);
    const bar = SPONSOR_BARS.wide;
    expect([im.width, im.height]).toEqual([bar.w * 2, bar.h * 2]);
    // nothing drawn round the emblem in the middle (875–1045 pt)
    let mid = 0;
    for (let y = 0; y < im.height; y++) for (let x = (875 - bar.x) * 2; x < (1045 - bar.x) * 2; x++) mid += im.data[(y * im.width + x) * 4 + 3];
    expect(mid).toBe(0);
    let ink = 0;
    for (let i = 3; i < im.data.length; i += 4) ink += im.data[i] > 128 ? 1 : 0;
    expect(ink).toBeGreaterThan(4 * 1500);
  });
});

describe('logo sizes on the sponsor bar', () => {
  /** the height (px, at 2×) of the ink in the bar between x0 and x1 (pt) */
  const inkHeight = (im: PNG, x0: number, x1: number) => {
    const bar = SPONSOR_BARS.wide;
    let top = im.height, bottom = -1;
    for (let y = 0; y < im.height; y++) for (let x = (x0 - bar.x) * 2; x < (x1 - bar.x) * 2; x++) if (im.data[(y * im.width + x) * 4 + 3] > 128) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
    return bottom - top + 1;
  };
  it('a stacked logo is not held to 36 pt tall beside the wordmarks (Adam, 10 Dec)', () => {
    const png = drawSponsorBar('wide', [logo(300, 40), logo(120, 100), logo(120, 100), logo(300, 40)]);
    if (!png) return;
    const im = PNG.sync.read(png);
    expect(inkHeight(im, 655, 875)).toBeGreaterThan(36 * 2 + 4);
  });
  it('a logo made larger or smaller by hand (%)', () => {
    const at = (pct: number) => { const png = drawSponsorBar('wide', [logo(120, 30), logo(120, 30)], [100, pct]); return png && inkHeight(PNG.sync.read(png), 960, 1500); };
    const base = at(100);
    if (base == null) return;
    expect(at(150)!).toBeGreaterThan(base * 1.3);
    expect(at(50)!).toBeLessThan(base * 0.6);
  });
});

describe('sponsor logos in the TRACKING GFX tab', () => {
  it('uploads a logo, lists it, serves it and the bar, and removes it through the config', async () => {
    const { db, ctx, sync } = setup();
    const app = await buildApp({ db, assetsDir: ctx.assetsDir, sync });
    const raw = new PNG({ width: 120, height: 40 });
    for (let i = 0; i < raw.data.length; i += 4) { raw.data[i] = 200; raw.data[i + 3] = 255; raw.data[i + 1] = i % 480 < 240 ? 0 : 255; raw.data[i + 2] = 0; }
    const body = Buffer.concat([
      Buffer.from('--XX\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n'),
      PNG.sync.write(raw), Buffer.from('\r\n--XX--\r\n'),
    ]);
    const up = await app.inject({ method: 'POST', url: '/api/tracking/sponsors', payload: body, headers: { 'content-type': 'multipart/form-data; boundary=XX' } });
    expect(up.statusCode).toBe(200);
    const list: string[] = up.json().sponsors;
    expect(list).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: `/api/tracking/sponsors/${list[0]}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/tracking/sponsors/..%2Fx.png' })).statusCode).toBe(400);
    const bar = await app.inject({ method: 'GET', url: '/api/tracking/sponsor-bar?kind=wide' });
    if (bar.statusCode !== 404) expect(bar.headers['content-type']).toBe('image/png'); // 404 only without the canvas module
    const put = await app.inject({ method: 'PUT', url: '/api/tracking/config', payload: { sponsors: [] } });
    expect(put.json().sponsors).toEqual([]);
    await app.close();
  });
});

describe('row gradients of the boards', () => {
  it('draws the element the size of the row, with the chart\'s gap for the F pill', async () => {
    const { drawRowGradient, ROW_BARS, ROW_H } = await import('../src/services/tracking/rowGradients.js');
    const g = { angle: 0, stops: [{ pos: 0, color: '#ff0000', opacity: 100 }, { pos: 100, color: '#0000ff', opacity: 100 }] };
    const im = PNG.sync.read(drawRowGradient('chart', g));
    expect([im.width, im.height]).toEqual([Math.round(ROW_BARS.chart.w), ROW_H]);
    const at = (xPt: number) => im.data[(10 * im.width + Math.round(xPt - ROW_BARS.chart.x)) * 4 + 3];
    expect(at(1449)).toBe(0);   // the F pill shows through
    expect(at(800)).toBe(255);
    const left = im.data[(10 * im.width + 2) * 4], right = im.data[(10 * im.width + im.width - 3) * 4];
    expect(left).toBeGreaterThan(200); expect(right).toBeLessThan(40);   // red on the left, blue on the right
  });

  it('the rows are the PNG generator\'s elements: its own Bar file as it is where the row is its size, drawn to the row elsewhere', async () => {
    const { rowGradientPath } = await import('../src/services/tracking/rowGradients.js');
    const { GeneratorExporter, seedGenerator, setNeutral, listTemplates, updateTemplate } = await import('../src/services/generator/generator.js');
    const { createTeam } = await import('../src/services/teams.js');
    const { setGradientsFromColors } = await import('../src/services/generator/generator.js');
    const { db, ctx } = setup();
    const team = createTeam(db, { name: 'Poland', code: 'POL' });
    seedGenerator(db);   // the starter elements (Bar small 289 × 40, Bar long 1130 × 75…)
    setNeutral(db, { enabled: false });
    setGradientsFromColors(db, team, ['#ff0000', '#ffffff']);
    updateTemplate(db, listTemplates(db).find((t) => t.fileName === 'bar')!.id, { width: 930 });   // the result board's row
    new GeneratorExporter(ctx).flush();
    const own = path.join(ctx.assetsDir, 'PNG generator', 'POL', 'POL_bar.png');
    expect(fs.existsSync(own)).toBe(true);
    expect(rowGradientPath(ctx, 'finish', 'POL')).toBe(own);
    // the small boards: drawn, the last column left clear for the panel's right edge (Adam, 9 Dec)
    const small = PNG.sync.read(fs.readFileSync(rowGradientPath(ctx, 'small', 'POL')));
    expect([small.width, small.height, small.data[(20 * 289 + 288) * 4 + 3], small.data[(20 * 289 + 287) * 4 + 3]]).toEqual([289, 40, 0, 255]);
    // a board whose rows are another size: the element drawn to it (waves and all), not stretched
    const chart = rowGradientPath(ctx, 'chart', 'POL');
    expect(chart).toContain(path.join('Tracking', 'rows'));
    const im = PNG.sync.read(fs.readFileSync(chart));
    expect([im.width, im.height]).toEqual([1130, 75]);
    // the element changed in the generator and not yet written: drawn from its new settings until the generator catches up
    const bar = listTemplates(db).find((t) => t.fileName === 'bar')!;
    updateTemplate(db, bar.id, { radius: 8 });
    const drawn = rowGradientPath(ctx, 'finish', 'POL');
    expect(drawn).not.toBe(own);
    expect(PNG.sync.read(fs.readFileSync(drawn)).data[3]).toBe(0);   // the new rounded corner
    expect(rowGradientPath(ctx, 'small', '')).toBe('');
  });
});

describe('tracking bars from the results bar of Provisional overall', () => {
  it('makes an element per row size in the PNG generator from bar_results, keeps them in step, and the boards use them', async () => {
    const { rowGradientPath, syncTrackingBars, TRACKING_BARS } = await import('../src/services/tracking/rowGradients.js');
    const { GeneratorExporter, seedGenerator, setNeutral, listTemplates, createTemplate, updateTemplate, setGradientsFromColors } = await import('../src/services/generator/generator.js');
    const { createTeam } = await import('../src/services/teams.js');
    const { db, ctx } = setup();
    const team = createTeam(db, { name: 'Poland', code: 'POL' });
    seedGenerator(db);
    setNeutral(db, { enabled: false });
    setGradientsFromColors(db, team, ['#ff0000', '#ffffff']);
    expect(syncTrackingBars(db)).toBe(false);   // no results bar: nothing made
    const base = listTemplates(db).find((t) => t.fileName === 'bar_long')!;
    const { id: _i, sort: _s, ...spec } = base;
    createTemplate(db, { ...spec, name: 'Bar results', fileName: 'bar_results', width: 1129, height: 76, radius: 10, patternScale: 76, patternOpacity: 14, variant: 2 });
    expect(syncTrackingBars(db)).toBe(true);
    const byFile = (f: string) => listTemplates(db).find((t) => t.fileName === f)!;
    const small = byFile(TRACKING_BARS.small.fileName);
    expect([small.width, small.height, small.radius, small.variant, small.patternOpacity, small.patternScale]).toEqual([289, 40, 0, 2, 14, 40]);
    expect([byFile('trk_bar_proj3').width, byFile('trk_bar_results').width, byFile('trk_bar_finish').width]).toEqual([353, 1276, 930]);
    expect(syncTrackingBars(db)).toBe(false);   // in step: nothing to do
    updateTemplate(db, listTemplates(db).find((t) => t.fileName === 'bar_results')!.id, { patternOpacity: 30 });
    expect(syncTrackingBars(db)).toBe(true);
    expect(byFile('trk_bar_small').patternOpacity).toBe(30);
    new GeneratorExporter(ctx).flush();
    const own = path.join(ctx.assetsDir, 'PNG generator', 'POL', 'POL_trk_bar_proj4.png');
    expect(fs.existsSync(own)).toBe(true);
    expect(rowGradientPath(ctx, 'proj4', 'POL')).toBe(own);
    // the last row of a small board: the panel's rounded corners, one pixel deeper (drawn from the same element)
    const last = rowGradientPath(ctx, 'small', 'POL', true);
    expect(last).toContain(path.join('Tracking', 'rows'));
    const im = PNG.sync.read(fs.readFileSync(last));
    expect([im.width, im.height]).toEqual([289, 41]);
    const a = (x: number, y: number) => im.data[(y * im.width + x) * 4 + 3];
    expect([a(0, 40), a(287, 40)]).toEqual([0, 0]);          // the corners cut round (the inside ends at 288)
    expect(a(0, 20)).toBeGreaterThan(0);                       // above the corner the bar as it is
    expect([a(288, 0), a(288, 20)]).toEqual([0, 0]);          // the panel's right edge stays clear
    expect([a(144, 40), a(144, 0)]).toEqual([255, 255]);
    // drawn solid (the bar that wipes in over another on a change of places): nothing shows through, the frame's edge
    // and the corners stay clear
    const solid = PNG.sync.read(fs.readFileSync(rowGradientPath(ctx, 'small', 'POL', true, true)));
    const sa = (x: number, y: number) => solid.data[(y * solid.width + x) * 4 + 3];
    expect([sa(0, 0), sa(144, 20), sa(287, 20), sa(288, 20), sa(0, 40)]).toEqual([255, 255, 255, 0, 0]);
    // the inside of the panel's corner as the titles have it: x 99…382 on the row's last line (y 317)
    expect([a(2, 40) > 0, a(285, 40) > 0, a(286, 40) < a(286, 0) / 2]).toEqual([true, true, true]);
  });
});

describe('tracking settings', () => {
  it('a save changes only the fields sent (the overlays, LIVE and the rest stay as set)', async () => {
    const { db, ctx, sync } = setup();
    const app = await buildApp({ db, assetsDir: ctx.assetsDir, sync });
    await app.inject({ method: 'PUT', url: '/api/tracking/config', payload: { layer: 3, enabled: true, delayS: 2 } });
    await app.inject({ method: 'PUT', url: '/api/tracking/config', payload: { clockLayer: 5 } });
    const r = await app.inject({ method: 'PUT', url: '/api/tracking/config', payload: { h2hLayer: 6 } });
    const c = r.json();
    expect([c.layer, c.clockLayer, c.h2hLayer, c.enabled, c.delayS]).toEqual([3, 5, 6, true, 2]);
    await app.close();
  });
});
