// Every key of the Stream Decks on a simulated vMix: pressed, pressed again, taken back, and with vMix switched off.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deckActions, readable, studio } from './studio.js';

const probe = studio();
await probe.engine.tick({ push: false });
const keys = deckActions(probe.show).filter((k) => !k.action.startsWith('nav:'));
const navs = deckActions(probe.show).filter((k) => k.action.startsWith('nav:'));
// the FALLBACK page (straight to vMix, for a dashboard that is down) is only in the file for Companion
const pages = new Set([...probe.show.pages().map((p) => p.page), ...Object.keys(((await probe.show.companionPreset('http://127.0.0.1:3000', 'http://127.0.0.1:8088')) as unknown as { pages: Record<string, unknown> }).pages).map(Number)]);
await probe.close();

const s = studio();
await s.engine.tick({ push: false });
afterAll(() => s.close());
beforeEach(async () => { s.vmix.up = true; s.vmix.overlays = {}; s.vmix.refused.length = 0; s.vmix.calls.length = 0; s.show.stopRotation(); (s.show as unknown as { invalidate(): void }).invalidate(); });
const press = async (a: string) => { try { return { ok: await s.show.run(a), error: '' }; } catch (e) { return { ok: null, error: String((e as Error).message) }; } };
const overlays = () => JSON.stringify(Object.fromEntries(Object.entries(s.vmix.overlays).filter(([, v]) => v)));

describe('every key of the decks', () => {
  it.each(keys.map((k) => [k.text, k.where, k.action]))('%s (%s, %s)', async (_text, where, action) => {
    const [page, row, col] = where.split('/').map(Number);
    let first: unknown = null, error = '';
    try { first = await s.show.runKey(page, row, col); } catch (e) { error = String((e as Error).message); }
    // a refusal is a sentence that says what to do, and leaves the air as it was
    if (error) { expect(readable(error), error).toBe(true); expect(s.vmix.onAir()).toEqual([]); }
    // vMix is asked only for what it has: its inputs, their fields, and no "undefined" on air
    expect(s.vmix.refused).toEqual([]);
    if (first && typeof first === 'object' && 'in' in first) {
      const on = overlays();
      expect(s.vmix.onAir().length).toBeGreaterThan(0);
      // the way back: UNDO clears what came in
      expect((await press('undo')).error).toBe('');
      expect(overlays()).toBe('{}');
      expect(on).not.toBe('{}');
    }
  });

  it.each(keys.map((k) => [k.text, k.action]))('%s with vMix switched off (%s): a clear answer, nothing half done', async (_text, action) => {
    s.vmix.up = false;
    const t0 = Date.now();
    const r = await press(action);
    if (r.error) expect(readable(r.error), r.error).toBe(true);
    expect(Date.now() - t0).toBeLessThan(1500);
    s.vmix.up = true;
    expect(s.vmix.onAir()).toEqual([]);
  });

  it.each(navs.map((k) => [k.text, k.action]))('%s goes to a page that exists (%s)', (_t, action) => { expect(pages.has(Number(action.split(':')[1]))).toBe(true); });
});

describe('graphics on and off', () => {
  const toggles = s.show.graphics().filter((g) => g.id !== 'break' && !['trk_points', 'lineup5', 'comm', 'teamq', 'results', 'compare'].includes(g.id));
  it.each(toggles.map((g) => [g.id]))('show:%s — in, a second press takes it out, ALL GFX OUT clears the air', async (id) => {
    const a = await press(`show:${id}`);
    if (a.error) { expect(readable(a.error), a.error).toBe(true); return; }
    expect(s.vmix.onAir().length).toBe(1);
    const b = await press(`show:${id}`);
    expect(b.error).toBe('');
    expect(s.vmix.onAir()).toEqual([]);
    await press(`show:${id}`);
    expect((await press('allout')).error).toBe('');
    const left = s.vmix.onAir().filter((x) => !/ssl_trk/.test(x));
    expect(left).toEqual([]);
    expect(s.vmix.refused).toEqual([]);
  });

  it.each(toggles.filter((g) => !g.id.startsWith('trk_')).map((g) => [g.id, g.inputs[0] ?? '']))('%s without its input in vMix says which one is missing', async (id) => {
    const all = s.vmix.inputs;
    s.vmix.inputs = all.filter((x) => /^Camera/.test(x.title));
    const r = await press(`show:${id}`);
    s.vmix.inputs = all;
    expect(r.error).toBeTruthy();
    expect(readable(r.error), r.error).toBe(true);
    expect(s.vmix.onAir()).toEqual([]);
  });
});

describe('+ POINTS on the leaderboard', () => {
  it('opens the points bar with the leaderboard, and a second press closes only the bar', async () => {
    const on = () => (s.show as unknown as { trkPoints: { shown: boolean } }).trkPoints.shown;
    expect((await press('show:trk_points')).error).toBe('');
    expect([s.vmix.onAir(), on()]).toEqual([['7:ssl_trk_leader'], true]);
    expect((await press('show:trk_points')).error).toBe('');
    expect([s.vmix.onAir(), on()]).toEqual([['7:ssl_trk_leader'], false]);
    await press('trktlout');
    expect(s.vmix.onAir()).toEqual([]);
  });
});

describe('nonsense from Companion', () => {
  it.each(['', ':', 'show', 'show:', 'show:nothing', 'boat:9', 'boat:abc', 'boat:-1', 'boat:1.5', 'sailor:99', 'sailor:x', 'shirt:', 'shirt:abc', 'sailorof:', 'sailorof:XXX/Bow', 'sailorof:ESP', 'sailorof:ESP/Nowhere', 'anthem:', 'anthem:XXX', 'teamlt:XXX', 'champions:XXX', 'qualified:', 'qualified:XXX', 'lineup:', 'lineup:XXX', 'lult:XXX', 'person:0', 'person:-1', 'person:x', 'comm:99', 'bug:zz', 'bug:-1', 'ticker:0', 'ticker:zz', 'tickertop:99', 'compare:nope', 'results:nope', 'trkh2h:', 'trkh2h:XXX', 'breakticker:', 'breakticker:x', 'nav:3', 'DROP TABLE', 'show:__proto__', 'show:constructor'])('"%s" is refused in words or does something sensible', async (action) => {
    const r = await press(action);
    if (r.error) expect(readable(r.error), r.error).toBe(true);
    expect(s.vmix.refused).toEqual([]);
  });
  it.each([[0, 0, 0], [999, 0, 0], [1, 9, 9], [1, -1, 0], [NaN, 0, 0], [1, 0, 1.5]])('a key at %s/%s/%s that is not there is an empty key', async (p, r, c) => { expect(await s.show.runKey(p, r, c)).toEqual({ empty: true }); });
});
