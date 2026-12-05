import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import { setup } from './helpers.js';
import { applyGoldCup2026 } from '../src/services/presets.js';
import { applyTeamGraphics } from '../src/services/teamGraphics.js';
import { seedGenerator, createTemplate, listTemplates } from '../src/services/generator/generator.js';
import * as mb from '../src/services/matchboard/matchboard.js';
import { sectionStrip } from '../src/services/matchboard/draw.js';
import { createSet } from '../src/services/fleets.js';
import { setCurrentStage } from '../src/services/workbookSheets.js';
import { zipStore } from '../src/services/xlsx.js';

function board() {
  const s = setup();
  applyGoldCup2026(s.db);
  applyTeamGraphics(s.ctx);
  seedGenerator(s.db);
  mb.seedHighlightTemplate(s.db, (t) => createTemplate(s.db, t));
  return s;
}
const px = (png: PNG, x: number, y: number) => { const o = (y * png.width + x) * 4; return [...png.data.subarray(o, o + 4)]; };

describe('matchboard', () => {
  it('starts as the artwork: teams resolved by code, its highlights on, every text', () => {
    const { db } = board();
    const st = mb.getState(db);
    const layout = mb.loadLayout();
    expect(layout.slots).toHaveLength(112);
    const code = (id: string) => (db.prepare('SELECT code FROM teams WHERE id = ?').get(st.slots[id].teamId) as { code: string } | undefined)?.code;
    expect(code('qs-a-2')).toBe('MYA');
    expect(st.slots['qs-a-2'].highlight).toBe(true);
    expect(st.slots['qs-a-1'].highlight).toBe(false);
    expect(st.slots['r1-a-2']).toEqual({ teamId: null, text: 'DRAW 1', highlight: false });
    expect(st.texts['stage-1-32-finals-name']).toBe('1/32 Finals');
    expect(st.highlightTemplateId).toBe(listTemplates(db).find((t) => t.fileName === 'matchboard_team')!.id);
  });

  it('saves edits, rejects unknown rows and keeps defaults for the rest', () => {
    const { db } = board();
    const pol = (db.prepare("SELECT id FROM teams WHERE code = 'POL'").get() as { id: string }).id;
    mb.saveState(db, { slots: { 'r1-a-2': { teamId: pol, text: '', highlight: true } }, texts: { 'region-asia-name': 'Asia 2026' } });
    const st = mb.getState(db);
    expect(st.slots['r1-a-2']).toEqual({ teamId: pol, text: '', highlight: true });
    expect(st.texts['region-asia-name']).toBe('Asia 2026');
    expect(st.texts['region-europe-name']).toBe('Europe');
    expect(() => mb.saveState(db, { slots: { nope: { teamId: null, text: 'x', highlight: false } } })).toThrow(/Unknown/);
    expect(mb.resetState(db).texts['region-asia-name']).toBe('Asia');
  });

  it('sends a starred team on to the row that waits for its place', () => {
    const { db } = board();
    const layout = mb.loadLayout();
    const id = (c: string) => (db.prepare('SELECT id FROM teams WHERE code = ?').get(c) as { id: string }).id;
    const T = (c: string, highlight = false) => ({ teamId: id(c), text: '', highlight });
    // R1 C: MAS 1st and starred, POL 2nd not starred
    mb.saveState(db, { slots: { 'r1-c-1': T('MAS', true), 'r1-c-2': T('POL'), 'r1-c-4': { teamId: null, text: 'DRAW 8', highlight: false } } });
    let r = mb.resolveTeams(layout, mb.getState(db));
    expect(r.get('r2-a-3')).toMatchObject({ teamId: id('MAS') }); // “R1 C1”
    expect(r.get('r2-b-4')).toBeUndefined(); // “R1 C2”: POL has no star
    // starred again in R2 A (moved to 1st): goes on to EF C 2nd row (“R2 A1”)
    mb.saveState(db, { slots: { 'r2-a-1': { teamId: null, text: 'R1 C1', highlight: true }, 'r2-a-3': T('HUN') } });
    r = mb.resolveTeams(layout, mb.getState(db));
    expect(r.get('r2-a-1')?.teamId).toBe(id('MAS'));
    expect(r.get('ef-c-2')?.teamId).toBe(id('MAS'));
    // semifinal: 1st and 2nd starred go to the final, 3rd and 4th to the petit final
    mb.saveState(db, { slots: { 'sf-a-1': T('GBR', true), 'sf-a-2': T('ESP', true), 'sf-a-3': T('USA'), 'sf-a-4': T('ITA') } });
    r = mb.resolveTeams(layout, mb.getState(db));
    expect(['final-1', 'final-2', 'petit-f-1', 'petit-f-2'].map((s) => r.get(s)?.teamId)).toEqual(['GBR', 'ESP', 'USA', 'ITA'].map(id));
  });

  it('draws the 1920×1080 board with flags and team-coloured highlights', async () => {
    const { db, ctx } = board();
    const ex = new mb.MatchboardExporter(ctx);
    const status = await ex.render();
    expect(status.exists).toBe(true);
    const png = PNG.sync.read(fs.readFileSync(ex.file));
    expect([png.width, png.height]).toEqual([1920, 1080]);
    expect(px(png, 10, 10)[3]).toBe(0); // transparent outside the card
    // MYA row is highlighted with its gradient (red → blue), PHI row above is not
    const mya = px(png, 452, 290), phi = px(png, 452, 262);
    expect(mya[0] + mya[2]).toBeGreaterThan(phi[0] + phi[2] - 200);
    expect(Math.abs(mya[0] - phi[0]) + Math.abs(mya[1] - phi[1]) + Math.abs(mya[2] - phi[2])).toBeGreaterThan(60);
    // a flag is drawn in the PHI row (the flag spot is not the plain row colour any more)
    const flag = px(png, 395, 262);
    expect(Math.abs(flag[0] - phi[0]) + Math.abs(flag[1] - phi[1]) + Math.abs(flag[2] - phi[2])).toBeGreaterThan(60);
  });

  it('also draws the Final Series only board, from the same rows, with bigger boxes', async () => {
    const { db, ctx } = board();
    const full = mb.loadLayout(), fin = mb.loadLayout('final');
    const ids = new Set(full.slots.map((s) => s.id));
    expect(fin.slots.length).toBe(full.slots.filter((s) => !s.id.startsWith('qs-')).length);
    expect(fin.slots.every((s) => ids.has(s.id))).toBe(true);
    expect(fin.texts.every((t) => full.texts.some((x) => x.id === t.id))).toBe(true);
    expect(fin.texts.some((t) => t.section.startsWith('region-'))).toBe(false);
    const row = (l: typeof full, id: string) => l.slots.find((s) => s.id === id)!;
    expect(row(fin, 'r1-a-1').h).toBeGreaterThan(row(full, 'r1-a-1').h * 1.2);
    // a team starred in the shared state shows on both boards
    const hun = (db.prepare("SELECT id FROM teams WHERE code = 'HUN'").get() as { id: string }).id;
    mb.saveState(db, { slots: { 'r2-a-1': { teamId: hun, text: '', highlight: true } } });
    expect(mb.resolveTeams(fin, mb.getState(db)).get('r2-a-1')?.teamId).toBe(hun);
    const ex = new mb.MatchboardExporter(ctx);
    await ex.render();
    const png = PNG.sync.read(fs.readFileSync(ex.finalFile));
    expect([png.width, png.height]).toEqual([1920, 1080]);
    expect(px(png, 10, 10)[3]).toBe(0);
    expect(ex.status().finalFile).toBe(ex.finalFile);
  });

  it('lights the column of the round racing now on the Final Series board, wide enough for the 1st and 2nd tags', async () => {
    const { db, ctx, eventId } = board();
    const fin = mb.loadLayout('final');
    const ex = new mb.MatchboardExporter(ctx);
    await ex.render();
    const before = PNG.sync.read(fs.readFileSync(ex.finalFile));
    expect(mb.currentSectionOf(db, fin)).toBe(null);
    const setId = createSet(db, eventId, '1/8 Finals', 0);
    setCurrentStage(db, eventId, setId);
    expect(mb.currentSectionOf(db, fin)).toBe('stage-1-8-finals');
    // the whole board lights the same round in its own column
    const fr = sectionStrip(mb.loadLayout(), 'stage-1-8-finals')!;
    const efFull = mb.loadLayout().slots.filter((x) => x.id.startsWith('ef-'));
    expect(fr.x).toBeLessThan(Math.min(...efFull.map((x) => x.x)));
    expect(fr.x + fr.w).toBeGreaterThan(Math.max(...efFull.map((x) => x.x + x.w)) + 20);
    expect(mb.currentRound(db)).toEqual({ stage: '1/8 Finals', section: 'stage-1-8-finals', title: '1/8 Finals' });
    const r = sectionStrip(fin, 'stage-1-8-finals')!;
    const boxes = fin.slots.filter((x) => x.id.startsWith('ef-'));
    expect(r.x + r.w).toBeGreaterThanOrEqual(Math.max(...boxes.map((x) => x.x + x.w)) + 34); // past the tags
    expect(Math.min(...boxes.map((x) => x.x)) - r.x).toBeCloseTo(r.x + r.w - Math.max(...boxes.map((x) => x.x + x.w)), 0);
    await ex.render();
    const after = PNG.sync.read(fs.readFileSync(ex.finalFile));
    const lum = (p: PNG, x: number, y: number) => px(p, x, y).slice(0, 3).reduce((a, b) => a + b, 0);
    expect(lum(after, Math.round(r.x + 6), 600)).toBeGreaterThan(lum(before, Math.round(r.x + 6), 600) + 15);
    expect(lum(after, 435, 600)).toBe(lum(before, 435, 600)); // other rounds as they were
    // switched off on the Matchboard tab: the board as before; Reset leaves the switch as it is
    mb.saveState(db, { roundLight: false });
    mb.resetState(db);
    expect(mb.getState(db).roundLight).toBe(false);
    await ex.render();
    const off = PNG.sync.read(fs.readFileSync(ex.finalFile));
    expect(lum(off, Math.round(r.x + 6), 600)).toBe(lum(before, Math.round(r.x + 6), 600));
  });

  it('accepts General Sans as OTF or as Fontshare’s uncompressed EOT', () => {
    const otf = Buffer.concat([Buffer.from('OTTO'), Buffer.alloc(60)]);
    expect(mb.fontFromUpload(otf, 'GeneralSans-Medium.otf')).toMatchObject({ ext: 'otf', weight: 500 });
    const head = Buffer.alloc(16);
    head.writeUInt32LE(16 + otf.length, 0); head.writeUInt32LE(otf.length, 4); head.writeUInt32LE(0x20001, 8); head.writeUInt32LE(0, 12);
    const eot = Buffer.concat([head, otf]);
    expect(mb.fontFromUpload(eot, 'GeneralSans-Bold.eot')).toEqual({ data: otf, ext: 'otf', weight: 700 });
    expect(() => mb.fontFromUpload(Buffer.from('hello world, not a font'), 'x.txt')).toThrow(/font file/);
    // a zip (stored entries) with two weights, an italic and a licence: only the upright weights
    const zip = zipStore([['GeneralSans/OTF/GeneralSans-Medium.otf', otf], ['GeneralSans/OTF/GeneralSans-MediumItalic.otf', otf], ['GeneralSans/OTF/GeneralSans-Semibold.otf', otf], ['License/FFL.txt', Buffer.from('x')]]);
    expect(mb.sansFontsFromUpload(zip, 'GeneralSans.zip').map((f) => f.weight).sort()).toEqual([500, 600]);
  });
});
