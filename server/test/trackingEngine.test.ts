import { describe, expect, it } from 'vitest';
import { seedTeam, setup } from './helpers.js';
import { createSet, createFleet, placeTeam } from '../src/services/fleets.js';
import { saveResults } from '../src/services/results.js';
import { setTrackingConfig, TrackingEngine } from '../src/services/tracking/engine.js';
import { Show, DEFAULT_GRAPHICS } from '../src/services/show.js';
import { LowerThirds } from '../src/services/lowerthirds.js';

function stage() {
  const s = setup();
  const teams = ['CAN', 'SWE', 'LTU', 'HUN'].map((c) => seedTeam(s.db, c, []).teamId);
  const setId = createSet(s.db, s.eventId, '1/8 Finals', 0, 4);
  const fleetId = createFleet(s.db, setId, 'Group C', 4);
  teams.forEach((teamId, i) => placeTeam(s.db, setId, { teamId, fleetId, position: i + 1 }));
  saveResults(s.db, fleetId, { rows: teams.map((teamId, i) => ({ teamId, races: [String(4 - i)] })) });
  return { ...s, teams, fleetId };
}

describe('TRACKING GFX engine', () => {
  it('writes the race clock on its own second, steady even when GeoRacing answers slowly', async () => {
    const s = stage();
    const clock: { at: number; v: string }[] = [];
    const port = {
      trackingLayer: 7,
      pushTracking: async (id: string, f: Map<string, string>) => { if (id === 'trk_clock') throw new Error('the tick wrote the clock'); return f.size; },
      pushTrackingNow: async (id: string, f: Map<string, string>) => { if (id === 'trk_clock') clock.push({ at: Date.now(), v: f.get('CLOCK.Text')! }); return 1; },
    };
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId });
    const engine = new TrackingEngine(s.ctx, port);
    engine.replay({ kind: 'synthetic', startInS: 0 });
    engine.control({ fromStartS: 100 });
    // GeoRacing taking 0–900 ms, never the same
    const tick = engine.feed.tick.bind(engine.feed);
    let n = 0;
    engine.feed.tick = async () => { await new Promise((r) => setTimeout(r, [850, 50, 600, 0, 900, 300][n++ % 6])); return tick(); };
    engine.start();
    await new Promise((r) => setTimeout(r, 5600));
    engine.stop();
    const secs = clock.map((c) => c.v.split(':').reduce((a, b) => a * 60 + Number(b), 0));
    expect(clock.length).toBeGreaterThanOrEqual(3);
    // one second at a time, on the second: a second apart, whatever GeoRacing took (alone it is ±20 ms; the median,
    // as a test machine running every test file at once can hold one timer back)
    for (let i = 1; i < clock.length; i++) expect(secs[i] - secs[i - 1]).toBe(1);
    const gaps = clock.slice(1).map((c, i) => c.at - clock[i].at).sort((a, b) => a - b);
    expect(Math.abs(gaps[Math.floor(gaps.length / 2)] - 1000)).toBeLessThan(100);
  }, 10_000);

  it('reads the wind from the boats every tick and shows it in the panel; by hand and course modes too', async () => {
    const s = stage();
    const port = { trackingLayer: 7, pushTracking: async (_id: string, f: Map<string, string>) => f.size };
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId });
    const engine = new TrackingEngine(s.ctx, port);
    engine.replay({ kind: 'synthetic', startInS: 0 });
    expect(engine.view().wind).toMatchObject({ mode: 'auto', auto: null });
    for (let i = 0; i < 40; i++) { engine.control({ fromStartS: 200 + i }); await engine.tick({ push: false }); }
    const w = engine.view().wind;
    expect(Math.abs(((w.auto! - 150 + 540) % 360) - 180)).toBeLessThan(8); // the synthetic race's wind is 150°
    expect(w.autoAgeS).toBeLessThanOrEqual(2);
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId, windMode: 'manual', windDir: 200 });
    expect(engine.view().wind).toMatchObject({ mode: 'manual', manual: 200 });
    // set by hand from the start: the boats' reading still comes, to compare (Adam, 9 Dec)
    const s2 = stage();
    setTrackingConfig(s2.db, { enabled: true, fleetId: s2.fleetId, windMode: 'manual', windDir: 200 });
    const e2 = new TrackingEngine(s2.ctx, port);
    e2.replay({ kind: 'synthetic', startInS: 0 });
    for (let i = 0; i < 40; i++) { e2.control({ fromStartS: 200 + i }); await e2.tick({ push: false }); }
    const w2 = e2.view().wind;
    expect(w2.manual).toBe(200);
    expect(Math.abs(((w2.auto! - 150 + 540) % 360) - 180)).toBeLessThan(8);
    expect(w2.autoAgeS).toBeLessThanOrEqual(2);
  });

  it('a boat put out of the race in the tab (OCS) goes last with its code at the next tick, and back in', async () => {
    const s = stage();
    const port = { trackingLayer: 7, pushTracking: async (_id: string, f: Map<string, string>) => f.size };
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId });
    const engine = new TrackingEngine(s.ctx, port);
    engine.replay({ kind: 'synthetic', startInS: 0 });
    engine.control({ fromStartS: 300 });
    await engine.tick({ push: false });
    const v = engine.statusView();
    const lead = engine.fields('trk_leader')!.get('CODE 1.Text');
    const id = v.boats.find((b) => b.code === lead)!.actorId;
    expect(() => engine.setStatus(id, 'XYZ')).toThrow(/one of DNF/);
    expect(engine.setStatus(id, 'OCS').boats.find((b) => b.actorId === id)!.status).toBe('OCS');
    await engine.tick({ push: false });
    const f = engine.fields('trk_leader')!;
    const last = v.boats.length;
    expect([f.get(`CODE ${last}.Text`), f.get(`GAP ${last}.Text`)]).toEqual([lead, 'OCS']);
    engine.setStatus(id, '');
    await engine.tick({ push: false });
    expect(engine.statusView().boats.every((b) => !b.status)).toBe(true);
    expect(engine.fields('trk_leader')!.get(`GAP ${last}.Text`)).not.toBe('OCS');
  });

  it('finish order put right by hand: ▲ on the finish card reorders every board at the next tick', async () => {
    const s = stage();
    const pushed = new Map<string, Map<string, string>>();
    const port = { trackingLayer: 7, pushTracking: async (id: string, f: Map<string, string>) => { pushed.set(id, f); return f.size; } };
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId, pointsByPlace: [4, 3, 2, 1] });
    const engine = new TrackingEngine(s.ctx, port);
    engine.replay({ kind: 'synthetic', scenario: 'photo-finish', startInS: 0 } as any);
    await engine.tick();
    engine.control({ fromStartS: 3000 });
    for (let i = 0; i < 4; i++) await engine.tick();
    const codes = () => [1, 2, 3, 4].map((k) => pushed.get('trk_finish')!.get(`CODE ${k}.Text`));
    const before = codes();
    const fin = engine.correctionsView().marks[0];
    expect(fin.rows.map((r) => r.code)).toEqual(before);
    engine.correct({ action: 'manual', mark: 'finish' });
    engine.correct({ action: 'up', mark: 'finish', boat: fin.rows[2].key });
    await engine.tick();
    expect(codes()).toEqual([before[0], before[2], before[1], before[3]]);
    engine.correct({ action: 'auto', mark: 'finish' });
    await engine.tick();
    expect(codes()).toEqual(before);
  });
  it('writes every tracking title once a tick, from a synthetic race of the picked group', async () => {
    const s = stage();
    const pushed = new Map<string, Map<string, string>>();
    const port = { trackingLayer: 7, pushTracking: async (id: string, f: Map<string, string>) => { pushed.set(id, f); return f.size; } };
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId, pointsByPlace: [4, 3, 2, 1] });
    const engine = new TrackingEngine(s.ctx, port);
    engine.replay({ kind: 'synthetic', startInS: 90 });
    await engine.tick();
    expect([...pushed.keys()]).toEqual(['trk_countdown', 'trk_clock', 'trk_leader', 'trk_names', 'trk_points', 'trk_projected', 'trk_progress', 'trk_h2h', 'trk_stats', 'trk_chart', 'trk_finish', 'trk_marks', 'trk_marks_points', 'trk_points_q', 'trk_results']);
    const cd = pushed.get('trk_countdown')!;
    expect(cd.get('COUNTDOWN.Text')).toMatch(/^-01:(29|30)$/);
    const ck = pushed.get('trk_clock')!;
    expect(ck.get('STATUS.Text')).toBe('START IN');
    expect(cd.get('GROUP.Text')).toBe('GROUP C');

    engine.control({ fromStartS: 600 });
    await engine.tick();
    await engine.tick(); // split times are read every second tick
    const lead = pushed.get('trk_leader')!;
    expect(lead.get('GAP 1.Text')).toBe('LEADER');
    expect(lead.get('GAP 2.Text')).toMatch(/^\+(<10|\d+) m$/);
    // the designed split: LEADER small (GAPW), a distance as number + unit (GAPN, GAPU), no time
    expect(lead.get('GAPW 1.Text')).toBe('LEADER');
    expect(lead.get('GAPN 1.Text')).toBe('');
    expect(lead.get('GAPN 2.Text')).toMatch(/^\+\d+$/);
    expect(lead.get('GAPU 2.Text')).toBe('m');
    expect(lead.get('GAPT 2.Text')).toBe('');
    // the ranking in one of its two fields (RANK n or its half-space twin RANKH n), the other blank
    const r1 = [lead.get('RANK 1.Text'), lead.get('RANKH 1.Text')];
    expect(r1.filter((v) => v).length).toBeLessThanOrEqual(1);
    expect(['CAN', 'SWE', 'LTU', 'HUN']).toContain(lead.get('CODE 1.Text'));
    expect(lead.get('TEAM 1.Text')).toMatch(/^TEAM [A-Z]{3}$/); // the dashboard's own team name, not GeoRacing's
    expect(lead.get('POS 5.Text')).toBe(''); // rows past the boats are blank
    const pts = pushed.get('trk_points')!;
    const leaderCode = lead.get('CODE 1.Text');
    const before = { CAN: 4, SWE: 3, LTU: 2, HUN: 1 }[leaderCode!]!;
    const row = [1, 2, 3, 4].find((k) => pts.get(`PCODE ${k}.Text`) === leaderCode)!;
    expect(Number(pts.get(`PROJ ${row}.Text`))).toBe(before + 4);
    expect(pushed.get('trk_marks')!.get('MARK.Text')).toMatch(/MARK 1|GATE 2|MARK 3/);

    engine.control({ fromStartS: 4 * 3600 });
    await engine.tick();
    const res = pushed.get('trk_results')!;
    expect(res.get('TIME 1.Text')).toMatch(/^\d\d:\d\d$/);
    expect(res.get('GAP 2.Text')).toMatch(/^\+\d+:\d\d$/);
    expect(engine.view().phase).toBe('finished');
  });
  it('puts the tracking titles on their own overlay channel, from the tracking settings', () => {
    const s = setup();
    const show = new Show(s.ctx, new LowerThirds(s.ctx));
    expect(show.graphic('trk_leader').overlay).toBe(7);
    setTrackingConfig(s.db, { layer: 8 });
    expect(show.graphic('trk_leader').overlay).toBe(8);
    expect(show.graphic('ticker').overlay).toBe(1);
    expect(DEFAULT_GRAPHICS.filter((g) => g.id.startsWith('trk_')).every((g) => g.kind === 'bug')).toBe(true);
  });
  it('fills a tracking title right before it comes in, and pushes nothing to a vMix without it', async () => {
    const s = stage();
    const calls: string[] = [];
    const xml = '<vmix><inputs><input key="k1" number="5" type="GT" title="ssl_trk_leader.gtzip"><text index="0" name="GAP 1.Text"></text><text index="1" name="CODE 1.Text"></text></input></inputs><overlays><overlay number="7"></overlay></overlays></vmix>';
    const fetcher = async (url: string) => { calls.push(decodeURIComponent(url)); return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml) }; };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId });
    const engine = new TrackingEngine(s.ctx, show);
    engine.replay({ kind: 'synthetic', startInS: 0 });
    engine.control({ fromStartS: 300 });
    await engine.feed.tick();
    await show.toggle('trk_leader');
    expect(calls.some((c) => c.includes('SelectedName=GAP 1.Text&Value=LEADER'))).toBe(true);
    expect(calls.some((c) => c.includes('OverlayInput7In&Input=k1'))).toBe(true);
    expect(await show.pushTracking('trk_marks', new Map([['MARK.Text', 'X']]))).toBe(0);
  });
  it('writes each projected results title in vMix with its own race (race 2, 3, 4), whichever is on air', async () => {
    const s = stage();
    const calls: string[] = [];
    const gt = (n: number, title: string) => `<input key="p${n}" number="${n}" type="GT" title="${title}"><text index="0" name="RH 1.Text"></text><text index="1" name="PCOLS.Text"></text></input>`;
    const xml = `<vmix><inputs>${gt(11, 'ssl_trk_projected_2.gtzip')}${gt(12, 'ssl_trk_projected_3.gtzip')}${gt(13, 'ssl_trk_projected_4.gtzip')}</inputs><overlays><overlay number="7"></overlay></overlays></vmix>`;
    const fetcher = async (url: string) => { calls.push(decodeURIComponent(url)); return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml) }; };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    const f = new Map([['PCOLS.Text', '3'], ['RH 1.Text', 'R1'], ['~V2 PCOLS.Text', '2'], ['~V2 RH 1.Text', 'R1'], ['~V3 PCOLS.Text', '3'], ['~V3 RH 1.Text', 'R1'], ['~V4 PCOLS.Text', '4'], ['~V4 RH 1.Text', 'R1']]);
    await show.pushTracking('trk_projected', f);
    const set = (key: string) => calls.filter((c) => c.includes(`Input=${key}&`) && c.includes('SelectedName=PCOLS.Text')).map((c) => /Value=(\d)/.exec(c)?.[1]);
    expect([set('p11'), set('p12'), set('p13')]).toEqual([['2'], ['3'], ['4']]);
    expect(calls.some((c) => c.includes('~V'))).toBe(false);
  });
  it('TOP LEFT OFF takes out the graphics of the top left corner only (the clock and the large boards stay)', async () => {
    const s = stage();
    const calls: string[] = [];
    const gt = (n: number, title: string) => `<input key="k${n}" number="${n}" type="GT" title="${title}"><text index="0" name="X.Text"></text></input>`;
    const xml = `<vmix><inputs>${gt(5, 'ssl_trk_leader.gtzip')}${gt(6, 'ssl_trk_projected_3.gtzip')}${gt(7, 'ssl_trk_clock.gtzip')}${gt(8, 'ssl_trk_results.gtzip')}</inputs>`
      + '<overlays><overlay number="1"></overlay><overlay number="3">8</overlay><overlay number="4">6</overlay><overlay number="7">5</overlay><overlay number="8">7</overlay></overlays></vmix>';
    const fetcher = async (url: string) => { calls.push(decodeURIComponent(url)); return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml) }; };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    expect(await show.run('trktlout')).toEqual({ topLeftOut: [4, 7] });
    expect(calls.filter((c) => /OverlayInput\dOut/.test(c)).map((c) => /OverlayInput(\d)Out/.exec(c)![1])).toEqual(['4', '7']);
  });
  it('tells when a tracking title is on air, so it is kept current with the switch OFF', async () => {
    const s = stage();
    const mk = (ov: string) => `<vmix><inputs><input key="k1" number="5" type="GT" title="ssl_trk_countdown.gtzip"><text index="0" name="COUNTDOWN.Text"></text></input></inputs><overlays><overlay number="7">${ov}</overlay></overlays></vmix>`;
    let xml = mk('');
    const fetcher = async (url: string) => ({ ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml) });
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    expect(await show.trackingOnAir()).toBe(false);
    xml = mk('5');
    await new Promise((r) => setTimeout(r, 600));
    expect(await show.trackingOnAir()).toBe(true);
  });
  it('BOARD + POINTS on a leaderboard on air: the bar slides out (Page1), its points roll up from 0, and back (Page2)', async () => {
    const s = stage();
    const calls: string[] = [];
    const xml = '<vmix><inputs><input key="k1" number="5" type="GT" title="ssl_trk_leader.gtzip"><text index="0" name="GAP 1.Text"></text><text index="1" name="CODE 1.Text"></text><text index="2" name="TOT 1.Text"></text><text index="3" name="TOT 2.Text"></text></input></inputs><overlays><overlay number="7">5</overlay></overlays></vmix>';
    const fetcher = async (url: string) => { calls.push(decodeURIComponent(url)); return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml) }; };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    show.rollMs = 70;
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId });
    const engine = new TrackingEngine(s.ctx, show);
    engine.replay({ kind: 'synthetic', startInS: 0 });
    engine.control({ fromStartS: 300 });
    await engine.feed.tick();
    const want = engine.fields('trk_leader')!.get('TOT 1.Text')!;
    expect(want).toMatch(/^\d+$/);
    expect(await show.run('show:trk_points')).toMatchObject({ in: 'trk_points' });
    expect(calls.some((c) => c.includes('SelectedName=TOT 1.Text&Value=0'))).toBe(true);
    await new Promise((r) => setTimeout(r, 600));
    expect(calls.some((c) => c.includes('TitleBeginAnimation&Input=k1&Value=Page1'))).toBe(true);
    const tot1 = calls.filter((c) => c.includes('SelectedName=TOT 1.Text')).map((c) => c.split('Value=')[1]);
    expect(tot1.at(-1)).toBe(want);
    expect(tot1.length).toBeGreaterThan(2); // it rolled
    expect(calls.some((c) => c.includes('OverlayInput7'))).toBe(false); // the board stayed on air
    expect(await show.run('show:trk_points')).toMatchObject({ out: 'trk_points' });
    expect(calls.some((c) => c.includes('TitleBeginAnimation&Input=k1&Value=Page2'))).toBe(true);
  });
  it('NAMES ⇄ METRES: the names board comes in with full names, rolls them up into codes + distances (Page1) and back (Page2)', async () => {
    const s = stage();
    const calls: string[] = [];
    let onAir = false;
    // a vMix that remembers what was written (the dashboard writes only what differs from what vMix holds)
    const held: Record<string, string> = {};
    const names = ['TEAM 1.Text', 'CODE 1.Text', 'GAPN 1.Text', 'GAPW 1.Text'];
    const xml = () => `<vmix><inputs><input key="n1" number="6" type="GT" title="ssl_trk_leader_names.gtzip">${names.map((n, i) => `<text index="${i}" name="${n}">${held[n] ?? ''}</text>`).join('')}</input></inputs><overlays><overlay number="7">${onAir ? 6 : ''}</overlay></overlays></vmix>`;
    const fetcher = async (url: string) => {
      const u = decodeURIComponent(url);
      calls.push(u);
      if (url.includes('OverlayInput7In')) onAir = true;
      const m = u.match(/Function=SetText&Input=[^&]+&SelectedName=([^&]+)&Value=(.*)$/);
      if (m) held[m[1]] = m[2];
      return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml()) };
    };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    show.flipMs = 60;
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId });
    const engine = new TrackingEngine(s.ctx, show);
    engine.replay({ kind: 'synthetic', startInS: 0 });
    engine.control({ fromStartS: 300 });
    await engine.feed.tick();
    const f = engine.fields('trk_names')!;
    expect(f.get('TEAM 1.Text')).toMatch(/^[A-Z ]{3,}$/);
    const last = (name: string) => calls.filter((c) => c.includes(`SelectedName=${name}&`)).map((c) => c.split('Value=')[1]).at(-1) ?? '';
    // in: the names, no codes or distances
    await show.run('trknames:flip');
    expect(calls.some((c) => c.includes('OverlayInput7'))).toBe(true);
    expect(last('TEAM 1.Text')).toBe(f.get('TEAM 1.Text'));
    expect(last('CODE 1.Text')).toBe('');
    // flip: Page1, then the codes + distances, the names blanked once it is over
    calls.length = 0;
    expect(await show.run('trknames:flip')).toMatchObject({ names: 'codes' });
    expect(calls.findIndex((c) => c.includes('Value=Page1'))).toBeLessThan(calls.findIndex((c) => c.includes('SelectedName=CODE 1.Text')));
    await new Promise((r) => setTimeout(r, 200));
    expect(last('CODE 1.Text')).toBe(f.get('CODE 1.Text'));
    expect(last('TEAM 1.Text')).toBe('');
    // and back
    calls.length = 0;
    expect(await show.run('trknames:flip')).toMatchObject({ names: 'names' });
    expect(calls.some((c) => c.includes('Value=Page2'))).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    expect(last('TEAM 1.Text')).toBe(f.get('TEAM 1.Text'));
    expect(last('CODE 1.Text')).toBe('');
  });
  it('FINALIST: the trigger first, then the tabs; back in: the trigger, the tabs blanked once it has run (Adam, 12 Dec)', async () => {
    const s = stage();
    const calls: string[] = [];
    const held: Record<string, string> = {};
    const texts = ['FINON.Text', 'FINOFF.Text', 'FINT 1.Text', 'FINT 2.Text', 'FINT 3.Text', 'CODE 1.Text'];
    const xml = () => `<vmix><inputs><input key="k1" number="5" type="GT" title="ssl_trk_leader.gtzip">${texts.map((n, i) => `<text index="${i}" name="${n}">${held[n] ?? ''}</text>`).join('')}<image index="9" name="FINBG 1.Source">${held['FINBG 1.Source'] ?? ''}</image></input>`
      + `<input key="k2" number="6" type="GT" title="ssl_trk_marks_points.gtzip"><text index="0" name="CODE 1.Text"></text></input></inputs><overlays><overlay number="7">5</overlay></overlays></vmix>`;
    const fetcher = async (url: string) => {
      const u = decodeURIComponent(url);
      calls.push(u);
      const m = u.match(/Function=Set(?:Text|Image)&Input=[^&]+&SelectedName=([^&]+)&Value=(.*)$/);
      if (m) held[m[1]] = m[2];
      return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml()) };
    };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    show.finalistOutMs = 60;
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId, knockout: true, cutAfter: 2 });
    const engine = new TrackingEngine(s.ctx, show);
    engine.replay({ kind: 'synthetic', startInS: 0 });
    engine.control({ fromStartS: 300 });
    await engine.feed.tick();
    expect(engine.fields('trk_leader')!.get('FINT 1.Text')).toBe('');
    const at = (name: string) => calls.findIndex((c) => c.includes(`SelectedName=${name}&`));
    expect(await show.run('trkfinal:flip')).toMatchObject({ finalist: true, titles: ['trk_leader'] });
    expect(at('FINON.Text')).toBeGreaterThanOrEqual(0);
    expect(at('FINON.Text')).toBeLessThan(at('FINT 1.Text'));
    expect([held['FINT 1.Text'], held['FINT 2.Text'], held['FINT 3.Text'] ?? '']).toEqual(['FINALIST', 'FINALIST', '']);
    expect(held['FINBG 1.Source']).toMatch(/finalist\.png$/);
    expect(engine.config.finalist).toBe(true);
    calls.length = 0;
    expect(await show.run('trkfinal:flip')).toMatchObject({ finalist: false });
    expect(at('FINOFF.Text')).toBeLessThan(at('FINT 1.Text'));
    expect([held['FINT 1.Text'], held['FINBG 1.Source']]).toEqual(['', '']);
    expect(engine.config.finalist).toBe(false);
  });
  it('MEDALS: the trigger first, then the medals; out: the trigger, the medals blanked once it has run', async () => {
    const s = stage();
    const held: Record<string, string> = {};
    const calls: string[] = [];
    const xml = () => `<vmix><inputs><input key="k1" number="5" type="GT" title="ssl_trk_finish.gtzip"><text index="0" name="MEDON.Text">${held['MEDON.Text'] ?? ''}</text><text index="1" name="MEDOFF.Text"></text><text index="2" name="POS 1.Text"></text>`
      + `<image index="3" name="MEDAL 1.Source">${held['MEDAL 1.Source'] ?? ''}</image></input></inputs><overlays></overlays></vmix>`;
    const fetcher = async (url: string) => {
      const u = decodeURIComponent(url);
      calls.push(u);
      const m = u.match(/Function=Set(?:Text|Image)&Input=[^&]+&SelectedName=([^&]+)&Value=(.*)$/);
      if (m) held[m[1]] = m[2];
      return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml()) };
    };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    show.finalistOutMs = 30;
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId, knockout: true, koLabels: false });
    const engine = new TrackingEngine(s.ctx, show);
    engine.replay({ kind: 'synthetic', startInS: 0 });
    for (let t = 60; t < 2700; t += 100) { engine.control({ fromStartS: t }); await engine.feed.tick(); } // the race over: boats home
    const at = (name: string) => calls.findIndex((c) => c.includes(`SelectedName=${name}&`));
    expect(await show.run('trkmedal:flip')).toMatchObject({ medals: true, titles: ['trk_finish'] });
    expect(at('MEDON.Text')).toBeLessThan(at('MEDAL 1.Source'));
    expect(held['MEDAL 1.Source']).toMatch(/medal1b\.png$/);
    expect(await show.run('trkmedal:flip')).toMatchObject({ medals: false });
    expect(held['MEDAL 1.Source']).toBe('');
  });
  it('the cut line flashes as the board comes in: its glow written a moment after, blanked once over; the sync leaves it', async () => {
    const s = stage();
    const calls: string[] = [];
    const held: Record<string, string> = {};
    let onAir = false;
    const xml = () => `<vmix><inputs><input key="k1" number="5" type="GT" title="ssl_trk_leader.gtzip"><text index="0" name="CODE 1.Text">${held['CODE 1.Text'] ?? ''}</text>`
      + `${[1, 2, 3].map((k) => `<image index="${k}" name="CUTGLOW ${k}.Source">${held[`CUTGLOW ${k}.Source`] ?? ''}</image><image index="${k + 3}" name="CUT ${k}.Source">${held[`CUT ${k}.Source`] ?? ''}</image>`).join('')}`
      + `</input></inputs><overlays><overlay number="7">${onAir ? 5 : ''}</overlay></overlays></vmix>`;
    const fetcher = async (url: string) => {
      const u = decodeURIComponent(url);
      calls.push(u);
      if (url.includes('OverlayInput7In')) onAir = true;
      const m = u.match(/Function=Set(?:Text|Image)&Input=[^&]+&SelectedName=([^&]+)&Value=(.*)$/);
      if (m) held[m[1]] = m[2];
      return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml()) };
    };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    show.cutFlashMs = { in: [40, 80], out: [0, 80], grow: [40, 80] };
    setTrackingConfig(s.db, { enabled: true, fleetId: s.fleetId, knockout: true, cutAfter: 2 });
    const engine = new TrackingEngine(s.ctx, show);
    engine.replay({ kind: 'synthetic', startInS: 0 });
    engine.control({ fromStartS: 300 });
    await engine.feed.tick();
    await show.run('show:trk_leader');
    expect(held['CUT 2.Source']).toMatch(/cutsmall\.png$/);
    expect(held['CUTGLOW 2.Source'] ?? '').toBe('');
    await new Promise((r) => setTimeout(r, 70));
    expect(held['CUTGLOW 2.Source']).toMatch(/glowsmall\.png$/);
    expect(held['CUTGLOW 1.Source'] ?? '').toBe('');
    // the 1 s sync meanwhile does not blank it
    await show.pushTracking('trk_leader', engine.fields('trk_leader')!);
    expect(held['CUTGLOW 2.Source']).toMatch(/glowsmall\.png$/);
    await new Promise((r) => setTimeout(r, 120));
    expect(held['CUTGLOW 2.Source']).toBe('');
  });
  it('an overtake on the leaderboard on air: the rows turn out, get the new boats and turn in again (two storyboards)', async () => {
    const s = stage();
    const calls: string[] = [];
    const xml = '<vmix><inputs><input key="k1" number="5" type="GT" title="ssl_trk_leader.gtzip"><text index="0" name="CODE 1.Text"></text><text index="1" name="CODE 2.Text"></text><text index="2" name="SWAP2.Text"></text></input></inputs><overlays><overlay number="7">5</overlay></overlays></vmix>';
    const fetcher = async (url: string) => { calls.push(decodeURIComponent(url)); return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml) }; };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    show.swapAtMs = 10;
    expect(await show.trackingSwap([2, 3], new Map([['CODE 2.Text', 'IND'], ['CODE 3.Text', 'BRN']]))).toBe(true);
    const out = calls.findIndex((c) => c.includes('TitleBeginAnimation&Input=k1&Value=Page3'));
    const write = calls.findIndex((c) => c.includes('SelectedName=CODE 2.Text&Value=IND'));
    const inn = calls.findIndex((c) => c.includes('TitleBeginAnimation&Input=k1&Value=Page4'));
    expect(out).toBeGreaterThanOrEqual(0);
    expect(out).toBeLessThan(write);
    expect(write).toBeLessThan(inn);
  });
  it('places change on a leaderboard with swap copies: only the rows that changed move, the new boat from the side it came from', async () => {
    const s = stage();
    const calls: string[] = [];
    const row = (k: number, code: string) => ['', 'X', 'U', 'D'].map((p) => `<text name="${p}CODE ${k}.Text">${p ? '' : code}</text><image name="${p}FLAG ${k}.Source">${p ? '' : `${code}.png`}</image><image name="${p}ROWBG ${k}.Source">${p ? '' : `bar_${code}.png`}</image>`).join('');
    const xml = `<vmix><inputs><input key="k1" number="5" type="GT" title="ssl_trk_leader.gtzip">${row(1, 'BRN')}${row(2, 'IND')}${row(3, 'KAZ')}<text name="SWAP3.Text"></text></input></inputs><overlays><overlay number="7">5</overlay></overlays></vmix>`;
    const fetcher = async (url: string) => { calls.push(decodeURIComponent(url)); return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml) }; };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    show.swapLoadMs = 5; show.swapDoneMs = 40; show.swapSettleMs = 5;
    const now = new Map([['CODE 1.Text', 'BRN'], ['FLAG 1.Source', 'BRN.png'], ['ROWBG 1.Source', 'bar_BRN.png'], ['CODE 2.Text', 'KAZ'], ['FLAG 2.Source', 'KAZ.png'], ['ROWBG 2.Source', 'bar_KAZ.png'], ['~ROWBG 2.Solid', 'solid_KAZ.png'], ['CODE 3.Text', 'IND'], ['FLAG 3.Source', 'IND.png'], ['ROWBG 3.Source', 'bar_IND.png']]);
    show.trackingFields = () => now;
    // KAZ (3rd) passes IND: rows 2 and 3 change, KAZ came up into 2
    expect(await show.trackingSwap([2, 3], now, 'trk_leader', [2])).toBe(true);
    // the 1 s sync meanwhile leaves rows 2–3 alone
    await show.pushTracking('trk_leader', now);
    await show.swapRun;
    const at = (part: string) => calls.findIndex((c) => (part.endsWith('Value=') ? c.endsWith(part) : c.includes(part)));
    const page = at('TitleBeginAnimation&Input=k1&Value=Page3');
    expect(at('SelectedName=XCODE 2.Text&Value=IND')).toBeLessThan(page);   // the row as it was, into its OLD copy first
    expect(at('SelectedName=XCODE 3.Text&Value=KAZ')).toBeLessThan(page);
    expect(page).toBeLessThan(at('SelectedName=UCODE 2.Text&Value=KAZ'));  // KAZ came from below: UP
    expect(page).toBeLessThan(at('SelectedName=DCODE 3.Text&Value=IND'));  // IND from above: DOWN
    expect(at('SelectedName=CODE 2.Text&Value=')).toBeGreaterThan(page);   // the row under OLD blanked as the page starts
    // after the page: the rows themselves, then the copies blanked
    const rowBack = at('SelectedName=CODE 2.Text&Value=KAZ');
    expect(rowBack).toBeGreaterThan(at('SelectedName=UCODE 2.Text&Value=KAZ'));
    expect(at('SelectedName=UCODE 2.Text&Value=')).toBeGreaterThan(rowBack);
    expect(calls.some((c) => /SelectedName=[XUD]?CODE 1\.Text/.test(c))).toBe(false);   // row 1 never moved
    expect(calls.some((c) => c.includes('SelectedName=DCODE 2.Text&Value=K'))).toBe(false);
    // the bars never flicker or brighten: the row's bar is never copied or blanked; the new one wipes in over it drawn
    // solid (the old one does not shine through), and the row takes it under the copies before they go
    expect(calls.some((c) => /SelectedName=XROWBG \d\.Source&Value=./.test(c))).toBe(false);
    expect(calls.some((c) => /SelectedName=ROWBG \d\.Source&Value=$/.test(c))).toBe(false);
    expect(page).toBeLessThan(at('SelectedName=UROWBG 2.Source&Value=solid_KAZ.png'));
    expect(at('SelectedName=DROWBG 3.Source&Value=bar_IND.png')).toBeGreaterThan(page);   // no solid one known: the row's
    const barBack = at('SelectedName=ROWBG 2.Source&Value=bar_KAZ.png');
    expect(barBack).toBeGreaterThan(page);
    expect(barBack).toBeLessThan(at('SelectedName=UROWBG 2.Source&Value='));
  });
  it('a title with the old one-page swaps (SWAP only) gets the rows written straight, no storyboard', async () => {
    const s = stage();
    const xml = '<vmix><inputs><input key="k1" number="5" type="GT" title="ssl_trk_leader.gtzip"><text index="0" name="CODE 1.Text"></text><text index="2" name="SWAP.Text"></text></input></inputs><overlays><overlay number="7">5</overlay></overlays></vmix>';
    const fetcher = async (url: string) => ({ ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml) });
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    expect(await show.trackingSwap([1, 2], new Map())).toBe(false);
  });
  it('a boat rounds with the split times board on air: it grows a row (Page n), then the row and its pieces are written', async () => {
    const s = stage();
    const calls: string[] = [];
    const xml = '<vmix><inputs><input key="m1" number="6" type="GT" title="ssl_trk_marks.gtzip"><text index="0" name="CODE 1.Text"></text><text index="1" name="CODE 2.Text"></text><text index="2" name="GROWS.Text"></text><image index="3" name="SB 2.Source"></image><image index="4" name="CAP 2.Source"></image><image index="5" name="CAP 1.Source">cap</image></input></inputs><overlays><overlay number="7">6</overlay></overlays></vmix>';
    const fetcher = async (url: string) => { calls.push(decodeURIComponent(url)); return { ok: true, status: 200, text: async () => (url.includes('Function=') ? 'Function completed successfully.' : xml) }; };
    const show = new Show(s.ctx, new LowerThirds(s.ctx), fetcher as any);
    const f = new Map([['CODE 1.Text', 'BRN'], ['CODE 2.Text', 'IND'], ['SB 2.Source', 'strip2'], ['CAP 2.Source', 'cap'], ['CAP 1.Source', '']]);
    expect(await show.trackingGrow(2, f)).toBe(true);
    const page = calls.findIndex((c) => c.includes('TitleBeginAnimation&Input=m1&Value=Page2'));
    expect(page).toBeGreaterThanOrEqual(0);
    expect(page).toBeLessThan(calls.findIndex((c) => c.includes('CODE 2.Text&Value=IND')));
    // the pictures before the texts; the old bottom (CAP 1) only once the new strip has covered it
    expect(calls.findIndex((c) => c.includes('SB 2.Source&Value=strip2'))).toBeLessThan(calls.findIndex((c) => c.includes('CODE 2.Text&Value=IND')));
    expect(calls.some((c) => c.includes('CAP 1.Source'))).toBe(false);
  });
});
