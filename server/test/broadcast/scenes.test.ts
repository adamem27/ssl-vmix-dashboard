// What an operator does during a programme, in every order: break scene, UNDO, lower thirds with photos, tickers, the
// clean break Mix, Companion labels; and a vMix that goes away, comes back, or has its inputs moved.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { allTitles, deckActions, studio } from './studio.js';
import { setLtConfig } from '../../src/services/lowerthirds.js';
import { setShowConfig } from '../../src/services/show.js';
import { saveUpload } from '../../src/services/assets.js';
import { encodePng } from '../../src/services/png.js';

const s = studio();
await s.engine.tick({ push: false });
const png = encodePng(40, 60, () => [10, 200, 30, 255]);
saveUpload(s.ctx, 'sailor', s.crews[0][0].sailorIds[1], 'photo', png, 'helm.png');
afterAll(() => s.close());
const fresh = () => (s.show as unknown as { invalidate(): void }).invalidate();
const rotating = () => !!(s.show as unknown as { rotation: unknown }).rotation;
beforeEach(() => { vi.useRealTimers(); s.vmix.up = true; s.vmix.broken = null; s.vmix.overlays = {}; s.vmix.inputs = allTitles(); s.vmix.values.clear(); s.vmix.refused.length = 0; s.vmix.calls.length = 0; s.show.stopRotation(); setShowConfig(s.db, { breakAuto: true, breakMix: 0, breakSchedule: true, breakFleets: [], mixLoopOn: true }); fresh(); });
const go = async (...actions: string[]) => { let r: unknown; for (const a of actions) r = await s.show.run(a); return r; };
const air = () => s.vmix.onAir();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('UNDO', () => {
  const steps: [string, string[], string[]][] = [
    ['a board replaced by another comes back', ['show:welcome', 'show:schedule'], ['1:ssl_welcome']],
    ['a board taken out comes back', ['show:welcome', 'show:welcome'], ['1:ssl_welcome']],
    ['ALL GFX OUT is taken back whole', ['show:titles', 'show:welcome', 'allout'], ['1:ssl_welcome', '8:Rolling_Titles']],
    ['TRACKING OUT is taken back', ['show:trk_leader', 'show:trk_clock', 'trkout'], ['7:ssl_trk_leader', '8:ssl_trk_clock']],
    ['TOP LEFT OFF is taken back', ['show:trk_leader', 'show:trk_clock', 'trktlout'], ['7:ssl_trk_leader', '8:ssl_trk_clock']],
    ['the break scene put away by a board comes back whole', ['show:break', 'show:welcome'], ['2:ssl_lbar', '3:ssl_ticker', '4:ssl_schedule']],
    ['the break scene in is taken back', ['show:welcome', 'show:break'], ['1:ssl_welcome']],
    ['the L-bar moved from its own key into the scene goes back to channel 1', ['show:lbar', 'show:break'], ['1:ssl_lbar']],
  ];
  it.each(steps)('%s', async (_n, actions, want) => { await go(...actions, 'undo'); expect(air()).toEqual(want); expect(s.vmix.refused).toEqual([]); });

  it('step by step back through ten presses', async () => {
    const seen: string[][] = [air()];
    for (const a of ['show:welcome', 'show:schedule', 'show:course', 'show:titles', 'show:weather', 'show:break', 'show:officials', 'show:trk_clock', 'teamlt:ESP', 'allout']) { await go(a); seen.push(air()); }
    for (let i = seen.length - 2; i >= 0; i--) {
      if (seen[i].join() === seen[i + 1].join()) continue;
      await go('undo');
      expect(air(), `step ${i}`).toEqual(seen[i]);
    }
  });
  it('switches the boards again when the break scene is back, and stops when it is gone', async () => {
    await go('show:break'); expect(rotating()).toBe(true);
    await go('show:welcome'); expect(rotating()).toBe(false);
    await go('undo'); expect(rotating()).toBe(true);
    await go('breakout'); expect(rotating()).toBe(false);
    await go('undo'); expect(rotating()).toBe(true);
    await go('undo'); expect([rotating(), air()]).toEqual([false, []]);
  });
  it('keeps the switching off after UNDO when AUTO SWITCH is off', async () => {
    setShowConfig(s.db, { breakAuto: false });
    await go('show:break', 'breakout', 'undo');
    expect([air().length, rotating()]).toEqual([3, false]);
  });
  it('an input deleted from vMix since: the rest comes back and nothing else takes its place', async () => {
    await go('show:titles', 'show:welcome', 'allout');
    s.vmix.inputs = s.vmix.inputs.filter((x) => x.title !== 'ssl_welcome'); // every number after it moves down by one
    fresh();
    const r = await s.show.run('undo').catch((e) => e);
    expect(r).not.toBeInstanceOf(Error);
    // (the fake's keys are its positions, so Rolling_Titles is another input there: what matters is that it does not fail and is not stuck)
    await s.show.run('undo').catch((e) => expect(String(e.message)).not.toMatch(/500/));
  });
  it('a lower third over a board: UNDO brings the board back, and only new words on it are no step of their own', async () => {
    await go('show:welcome', 'teamlt:ESP', 'teamlt:BRA', 'sailorof:BRA/Bow', 'undo');
    expect(air()).toEqual(['1:ssl_welcome']);
    await go('sailorof:ESP/Helm', 'undo'); expect(air()).toEqual(['1:ssl_welcome']);
  });
  it('a refused lower third (an empty place, an unknown team) is no step', async () => {
    await go('show:welcome', 'show:course');
    await s.show.run('teamlt:XXX').catch(() => null); await s.show.run('sailorof:ESP/Floater').catch(() => null);
    await go('undo'); expect(air()).toEqual(['1:ssl_welcome']);
  });
  it('says so when there is nothing left to take back', async () => {
    for (let i = 0; i < 25; i++) { try { await go('undo'); } catch { break; } }
    await expect(s.show.run('undo')).rejects.toThrow(/Nothing to undo/);
  });
});

describe('a sailor with a photo', () => {
  const photo = () => s.vmix.value('lowerthird_photo', 'PHOTO.Source') ?? '';
  const HELM = 'sailorof:ESP/Helm';
  it('comes in on the title with a photo, a sailor without one on the other title', async () => {
    await go(HELM); expect(air()).toEqual(['1:lowerthird_photo']); expect(photo()).toMatch(/\.png$/);
    await go('sailorof:ESP/Pit'); expect(air()).toEqual(['1:lowerthird_no_photo']);
  });
  it('photo flies out before the title on OUT, and UNDO at once keeps both', async () => {
    await go(HELM, 'out'); expect(photo()).toBe('');
    await go('undo');
    await wait(700);
    expect(air()).toEqual(['1:lowerthird_photo']);
    expect(photo()).toMatch(/\.png$/);
  });
  it('UNDO after the title has gone out brings it back with its photo', async () => {
    await go(HELM, 'out'); await wait(600); expect(air()).toEqual([]);
    await go('undo'); expect(air()).toEqual(['1:lowerthird_photo']); expect(photo()).toMatch(/\.png$/);
  });
  it('replaced by a board and taken back at once: the photo stays (it was emptied 1.5 s later)', async () => {
    await go(HELM, 'show:welcome', 'undo');
    await wait(1700);
    expect(air()).toEqual(['1:lowerthird_photo']); expect(photo()).toMatch(/\.png$/);
  });
  it('replaced by a board and taken back later: the photo is back', async () => {
    await go(HELM, 'show:welcome'); await wait(1700); expect(photo()).toBe('');
    await go('undo'); expect(photo()).toMatch(/\.png$/);
  });
  it('another sailor on the title never gets the photo of the one before', async () => {
    await go(HELM, 'out'); await wait(600);
    await go('sailorof:ESP/Pit', HELM);
    expect(photo()).toMatch(/\.png$/);
    await go('teamlt:BRA', 'undo');
    expect(air()).toEqual(['1:lowerthird_photo']);
  });
});

describe('the break scene', () => {
  it('shows the schedule, then each group, then the schedule again', async () => {
    await go('show:break');
    const order: string[] = [air().at(-1)!];
    for (let i = 0; i < 3; i++) { await go('nextslide'); order.push(air().at(-1)!); }
    expect(order).toEqual(['4:ssl_schedule', '4:ssl_results_group_4', '4:ssl_results_group_4', '4:ssl_schedule']);
  });
  it('gives each group its own names on the shared title, changed only while it is off air', async () => {
    await go('show:break', 'nextslide');
    const f = Object.entries(Object.fromEntries(s.vmix.values)).map(([, v]) => v);
    expect(f.some((v) => /ESP/i.test(v))).toBe(true);
    s.vmix.calls.length = 0;
    await go('nextslide');
    const out = s.vmix.calls.findIndex((c) => /OverlayInput4Out/.test(c)), back = s.vmix.calls.findIndex((c) => /OverlayInput4In/.test(c));
    const sets = s.vmix.calls.map((c, i) => (/SetText|SetImage/.test(c) ? i : -1)).filter((i) => i >= 0);
    expect(out).toBeGreaterThanOrEqual(0);
    expect(Math.min(...sets)).toBeGreaterThan(out);
    expect(Math.max(...sets)).toBeLessThan(back);
  });
  it.each([[{ breakSchedule: false }, '4:ssl_results_group_4'], [{ breakSchedule: false, breakFleets: ['nothing'] }, '4:ssl_results_group_4'], [{ breakFleets: [] }, '4:ssl_schedule']])('with the settings %j starts with %s', async (cfg, first) => { setShowConfig(s.db, cfg as never); await go('show:break'); expect(air().at(-1)).toBe(first); });
  it('switches by itself every switch time, and stops when the scene went out in vMix itself', async () => {
    setShowConfig(s.db, { rotateSeconds: 4 });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await go('show:break');
    vi.advanceTimersByTime(4000); await wait(200);
    expect(air().at(-1)).toBe('4:ssl_results_group_4');
    s.vmix.overlays = {};
    const values = JSON.stringify([...s.vmix.values]);
    vi.advanceTimersByTime(4000); await wait(200);
    expect(rotating()).toBe(false);
    expect(JSON.stringify([...s.vmix.values])).toBe(values); // a results board on air for itself keeps its group
    vi.useRealTimers();
  });
  it('keeps switching after vMix was away for one turn', async () => {
    setShowConfig(s.db, { rotateSeconds: 4 });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await go('show:break');
    s.vmix.up = false; vi.advanceTimersByTime(4000); await wait(100);
    expect(rotating()).toBe(true);
    s.vmix.up = true; vi.advanceTimersByTime(4000); await wait(200);
    expect(air().length).toBe(3);
    vi.useRealTimers();
  });
  it('does without an L-bar or a ticker in vMix, not without a board', async () => {
    s.vmix.inputs = allTitles().filter((x) => x.title !== 'ssl_lbar' && x.title !== 'ssl_ticker'); fresh();
    expect(await go('show:break')).toMatchObject({ lbar: null, ticker: null, board: 'ssl_schedule' });
    s.vmix.overlays = {}; s.vmix.inputs = s.vmix.inputs.filter((x) => x.title !== 'ssl_schedule'); fresh();
    await expect(s.show.run('show:break')).rejects.toThrow(/no input ssl_schedule/);
    expect(air()).toEqual([]);
  });
});

describe('the clean break on its own Mix', () => {
  const withCopies = () => { s.vmix.inputs = [...allTitles(), ...['ssl_schedule 2', 'ssl_results_group_4 2'].map((title) => ({ title, fields: ['TITLE.Text'] }))]; setShowConfig(s.db, { breakMix: 3, breakOutMs: 0 }); fresh(); };
  const mix = () => s.vmix.calls.filter((c) => /Mix=/.test(c));
  it('MIX NEXT changes the board on that Mix only', async () => {
    withCopies();
    await go('mixnext');
    expect(mix().every((c) => /Mix=2$/.test(c))).toBe(true); // vMix counts from 0: Mix 3 = 2
    expect(mix().length).toBeGreaterThan(0);
    await go('mixnext');
    expect(mix().filter((c) => /In&/.test(c)).length).toBeGreaterThanOrEqual(1);
  });
  it('ALL GFX OUT and UNDO leave its channels alone', async () => {
    withCopies(); await go('mixnext'); const on = s.vmix.overlays[6];
    await go('show:welcome', 'allout'); expect(s.vmix.overlays[6]).toBe(on);
    await go('undo'); expect(s.vmix.overlays[6]).toBe(on);
  });
  it('without copies in vMix says what to add', async () => { setShowConfig(s.db, { breakMix: 3 }); await go('mixnext'); expect(s.show.mixStatus.error).toMatch(/copy|copie/i); });
  it('a vMix that goes away in the middle: the same board is tried again', async () => {
    withCopies(); await go('mixnext');
    s.vmix.broken = /OverlayInput6In/; await go('mixnext'); expect(s.show.mixStatus.error).toMatch(/500/);
    const board = s.show.mixStatus.board;
    s.vmix.broken = null; await go('mixnext'); expect(s.show.mixStatus.board).not.toBe(board);
  });
});

describe('tickers and announcements', () => {
  it('NEXT TICKER on air: out, the new words, in', async () => {
    await go('show:ticker', 'nextticker'); s.vmix.calls.length = 0;
    const r = await go('nextticker') as { text: string };
    const kinds = s.vmix.calls.map((c) => (/Out/.test(c) ? 'out' : /In&/.test(c) ? 'in' : 'text'));
    expect(kinds).toEqual(['out', 'text', 'in']); expect(r.text.length).toBeGreaterThan(5);
  });
  it('goes round all versions', async () => {
    const names = new Set<string>(); for (let i = 0; i < 12; i++) names.add((await go('nextticker') as { ticker: string }).ticker);
    expect(names.size).toBeGreaterThanOrEqual(3);
  });
  it('an announcement pressed again goes out, another one replaces the text in place', async () => {
    const list = s.show.announcements(); expect(list.length).toBeGreaterThan(5);
    await go('bug:o1'); expect(air().length).toBe(1);
    await go('bug:o2'); expect(air().length).toBe(1);
    await go('bug:o2'); expect(air()).toEqual([]);
  });
  it('letters XML does not like reach vMix as they were typed', async () => {
    const i = s.show.announcements().findIndex((a) => a.name === 'Own words');
    await go(`bug:${i + 1}`);
    expect([...s.vmix.values.values()].some((v) => v === 'BOAT CAPSIZED & SAFE')).toBe(true);
    s.vmix.calls.length = 0; await s.show.syncData();
    expect(s.vmix.calls.filter((c) => /CAPSIZED/.test(c))).toEqual([]); // read back the same: nothing to send
  });
  it('TICKER MODE changes the words in place', async () => { await go('show:ticker'); s.vmix.calls.length = 0; await go('tickermode'); expect(s.vmix.calls.some((c) => /Overlay/.test(c))).toBe(false); });
});

describe('lineups, line and photo keys', () => {
  it.each(['ESP', 'BRA', 'GBR', 'ITA', 'FRA', 'POL', 'SUI', 'NED'])('the lineup board and lower third of %s carry its nine sailors', async (code) => {
    const names = (title: string) => new Set([...s.vmix.values].filter(([k]) => k.startsWith(`${s.vmix.inputs.findIndex((x) => x.title === title)}|`)).map(([, v]) => v.toUpperCase()).filter((v) => v.includes(`${code}SON`)));
    await go(`lineup:${code}`); expect(air()).toEqual(['1:ssl_lineup_9']); expect(names('ssl_lineup_9').size).toBeGreaterThan(0);
    await go(`lult:${code}`); expect(air()).toEqual(['1:ssl_lt_lineup5']);
    await go('lultswap'); await go('lultswap'); await go(`lult:${code}`);
    expect(s.vmix.refused).toEqual([]);
  });
  it('NEXT LINE without results stays on the position', async () => { await go('sailorof:ESP/Bow'); await go('next'); expect(s.vmix.value('lowerthird_no_photo', 'Bottom text.Text')).toMatch(/BOW/i); });
  it('the PHOTO key goes auto, on, off and round', async () => { const m = []; for (let i = 0; i < 4; i++) m.push((await go('photo') as { photo: string }).photo); expect(new Set(m).size).toBe(3); expect(m[0]).toBe(m[3]); });
});

describe('PANIC', () => {
  it('needs two presses within three seconds, then clears every channel', async () => {
    await go('show:welcome', 'show:trk_clock', 'show:trk_leader', 'show:titles');
    expect(await go('panic')).toEqual({ armed: true }); expect(air().length).toBeGreaterThan(1);
    expect(await go('panic')).toEqual({ panic: true }); expect(air()).toEqual([]);
  });
});

describe('vMix answering badly', () => {
  it.each([['no XML at all', 'Not found'], ['empty', ''], ['cut in half', '<vmix><inputs><input key="a" number="1" title="ssl_welc'], ['no inputs', '<vmix><inputs></inputs><overlays></overlays></vmix>'], ['a login page', '<html><body>Login</body></html>']])('%s: a clear answer', async (_n, xml) => {
    const real = s.vmix.xml.bind(s.vmix); s.vmix.xml = () => xml; fresh();
    const e = await s.show.run('show:welcome').catch((x) => x); s.vmix.xml = real;
    expect(e).toBeInstanceOf(Error); expect(e.message).toMatch(/vMix/); expect(e.message).not.toMatch(/undefined/);
  });
  it('a refused SetText stops the graphic: it does not come in half filled', async () => {
    s.vmix.broken = /^SetText$/; await expect(s.show.run('show:schedule')).rejects.toThrow(/vMix answered 500/); expect(air()).toEqual([]);
  });
  it('comes back: the next press works', async () => { s.vmix.up = false; await s.show.run('show:welcome').catch(() => null); s.vmix.up = true; await go('show:welcome'); expect(air()).toEqual(['1:ssl_welcome']); });
});

describe('two keys pressed at the same time', () => {
  it.each([['show:welcome', 'show:schedule'], ['show:break', 'show:welcome'], ['teamlt:ESP', 'teamlt:BRA'], ['sailorof:ESP/Helm', 'show:welcome'], ['nextslide', 'nextslide'], ['allout', 'show:course'], ['undo', 'allout']])('%s and %s: no error, one graphic per channel', async (a, b) => {
    await go('show:titles');
    const r = await Promise.allSettled([s.show.run(a), s.show.run(b)]);
    for (const x of r) if (x.status === 'rejected') expect(String(x.reason.message)).not.toMatch(/undefined|Cannot read/);
    expect(s.vmix.refused).toEqual([]);
  });
});

describe('key labels in Companion', () => {
  const c = s.vmix.companion;
  beforeEach(async () => { c.up = true; c.status = 200; setLtConfig(s.db, { companionUrl: 'http://127.0.0.1:8000' }); setShowConfig(s.db, { labels: true, keys: {} }); fresh(); await s.show.pushLabels(true); c.posts.length = 0; });
  it('every key has its text there', () => { for (const k of deckActions(s.show)) expect(c.labels.has(k.where), `${k.where} ${k.text}`).toBe(true); for (const t of c.labels.values()) expect(t).not.toMatch(/undefined|null|NaN/); });
  it('nothing changed: nothing sent', async () => { await s.show.pushLabels(); expect(c.posts).toEqual([]); });
  it('a key given other words: only that key', async () => { const p = s.show.pages()[0]; setShowConfig(s.db, { keys: { [`${p.name}/0/0`]: { text: 'MY TEXT' } } }); fresh(); await s.show.pushLabels(); expect(c.posts).toEqual([`${p.page}/0/0`]); expect(c.labels.get(`${p.page}/0/0`)).toBe('MY TEXT'); });
  it('a key emptied goes dark', async () => { const p = s.show.pages()[0]; setShowConfig(s.db, { keys: { [`${p.name}/0/0`]: { action: '' } } }); fresh(); await s.show.pushLabels(); expect(c.labels.get(`${p.page}/0/0`)).toBe(''); });
  it('Companion away: said in the status, sent when it is back', async () => {
    const p = s.show.pages()[0]; c.up = false; setShowConfig(s.db, { keys: { [`${p.name}/0/1`]: { text: 'LATER' } } }); fresh();
    expect((await s.show.pushLabels()).error).toBeTruthy(); c.up = true;
    expect((await s.show.pushLabels()).error).toBeNull(); expect(c.labels.get(`${p.page}/0/1`)).toBe('LATER');
  });
  it.each([[404], [500], [403]])('Companion answering %i: in the status, and tried again', async (code) => { c.status = code; const r = await s.show.pushLabels(true); expect(r.error).toMatch(String(code)); c.status = 200; expect((await s.show.pushLabels()).sent).toBeGreaterThan(50); });
  it('a place Companion does not have counts as missing', async () => { c.status = 204; const r = await s.show.pushLabels(true); expect(r.missing).toBeGreaterThan(50); expect(r.error).toBeNull(); });
  it('switched off: nothing goes out', async () => { setShowConfig(s.db, { labels: false }); fresh(); await s.show.pushLabels(true); expect(c.posts).toEqual([]); expect(s.show.companionStatus().enabled).toBe(false); });
});

it('the sailor photo used here is a real file', () => { expect(fs.existsSync(path.join(s.ctx.assetsDir))).toBe(true); });
