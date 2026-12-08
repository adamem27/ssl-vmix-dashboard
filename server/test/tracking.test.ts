import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLive, parseRanks, parseSplittimes, parseActors, parseRaces, parseCourses, activeCourse } from '../src/services/tracking/parse.js';
import { fmtClock, fmtGapMeters, fmtGapTime, leaderboard, marksTiming, projectedStanding, trackStats } from '../src/services/tracking/calc.js';
import { syntheticRace } from '../src/services/tracking/synthetic.js';
import { emulate, courseLength } from '../src/services/tracking/emulate.js';
import { loadArchiveRace } from '../src/services/tracking/archive.js';
import { loadRecording } from '../src/services/tracking/recording.js';
import { ReplayClock, recordingSource, shiftTimes, simSource, minuteName } from '../src/services/tracking/source.js';
import { distance } from '../src/services/tracking/geo.js';
import { TrackingFeed, racePhase } from '../src/services/tracking/feed.js';
import { groupKeyOfRaceName, mapActors, pickFleet, pickRace } from '../src/services/tracking/mapping.js';

// Shapes copied from the real API (event 102236, race 103588 "Race 4 - Group C", 5 Dec 2026), trimmed.
const REAL_LIVE = '[{"time":"2026-12-05T17:40:01.000Z","positions":[{"id":10367636,"type":1,"r":1,"d":8516.6,"lt":-22.9183167,"lg":-43.158195,"s":0,"h":0,"cl":255,"gap":"0","gap_d":"0","gap_t":"0","quality":"5","ftime":"2026-12-05T17:32:37.685Z","last_raw_data_time":"2026-12-05T17:40:01.000Z"},{"id":10367634,"type":1,"r":2,"d":8516.6,"lt":-22.9211533,"lg":-43.1591983,"s":1.6,"h":94,"cl":255,"gap":"0","gap_d":"0","gap_t":"0","quality":"99","ftime":"2026-12-05T17:32:47.584Z","last_raw_data_time":"2026-12-05T17:40:00.000Z"},{"id":1107557,"type":2,"r":9999,"d":0,"lt":-22.917137,"lg":-43.157277,"s":0,"h":0,"cl":255,"gap":"0","gap_d":"0","gap_t":"0","quality":"","ftime":"","last_raw_data_time":""}]}]';
const REAL_RANKS = '[{"id":"10367636","first_name":"","last_name":"","name":"CANADA","start_number":"12","nationality":"CAN","members":"","flag_url":"https:\\/\\/player.georacing.com\\/resources\\/images\\/flags\\/mini_28\\/CAN.png","rank":1,"distance":8516.6,"speed_ms":0,"speed_kmh":0,"speed_kn":0,"heading":0,"lt":-22.9183167,"lg":-43.158195,"finish_time":"2026-12-05T17:32:37.685Z","gap_last_data":"0","gap":0},{"id":"10367634","name":"SWEDEN","start_number":"7","nationality":"SWE","rank":2,"distance":8516.6,"speed_ms":1.6,"speed_kn":3.1,"finish_time":"2026-12-05T17:32:47.584Z","gap_last_data":"0","gap":0}]';
const split = (id: number, name: string, role: string, rows: [string, string, string, number, string][]) => ({
  id, name, short_name: '', lap_number: 0, role,
  splittimes: rows.map(([n, num, nat, gap, time], i) => ({ id: i, first_name: '', last_name: '', name: n, start_number: num, nationality: nat, members: '', rank: i + 1, gap, time, gap_formatted: '' })),
});
const REAL_SPLITS = JSON.stringify([
  split(342066, 'Start', 'start', [['LITHUANIA', '44', 'LTU', 3.468, '2026-12-05T16:57:03.468Z'], ['SWEDEN', '7', 'SWE', 2.226, '2026-12-05T16:57:05.694Z']]),
  split(342067, 'MARK 1', 'none', [['LITHUANIA', '44', 'LTU', 529.911, '2026-12-05T17:05:49.911Z'], ['HUNGARY', '18', 'HUN', 11.973, '2026-12-05T17:06:01.884Z'], ['SWEDEN', '7', 'SWE', 14.647, '2026-12-05T17:06:04.558Z'], ['CANADA', '12', 'CAN', 25.543, '2026-12-05T17:06:15.454Z']]),
  split(342068, 'GATE 2', 'none', []),
]);

describe('GeoRacing parsers (real payload shapes)', () => {
  it('reads the calculated live file as frames with boats and marks', () => {
    const f = parseLive(REAL_LIVE)!;
    expect(f.time).toBe('2026-12-05T17:40:01.000Z');
    expect(f.positions.filter((p) => p.type === 1).map((p) => p.id)).toEqual(['10367636', '10367634']);
    expect(f.positions[0]).toMatchObject({ rank: 1, distance: 8516.6, finishTime: '2026-12-05T17:32:37.685Z' });
    expect(f.positions[2].type).toBe(2);
    expect(parseLive('')).toBeNull();
    expect(parseLive('[]')).toBeNull();
  });
  it('reads ranks with numbers sent as strings, and a single actor object', () => {
    const r = parseRanks(REAL_RANKS);
    expect(r.map((x) => [x.nationality, x.rank, x.gapLastData])).toEqual([['CAN', 1, 0], ['SWE', 2, 0]]);
    expect(parseRanks(JSON.stringify(JSON.parse(REAL_RANKS)[1]))[0].name).toBe('SWEDEN');
  });
  it('survives control characters in races and ignores extra marks of the course', () => {
    const races = parseRaces('[{"id":103592,"event_id":102239,"name":"Race 1 - Group A","analyse_uk":"<p>line\nbreak</p>","available_time":"2026-12-07T15:00:00Z","start_time":"2026-12-07T15:05:00Z","end_time":"2026-12-08T02:00:00Z"}]');
    expect(races[0]).toMatchObject({ id: '103592', name: 'Race 1 - Group A', startTime: '2026-12-07T15:05:00Z' });
    const c = activeCourse(parseCourses([{ id: 1, name: 'C', active: 1, course_objects: [{ id: 9, name: 'M2(1)', order: -1, role: 'extra_mark' }, { id: 3, name: 'MARK 1', order: 2, role: 'none' }, { id: 2, name: 'Start', order: 1, role: 'start' }] }]))!;
    expect(c.objects.map((o) => o.name)).toEqual(['Start', 'MARK 1']);
    expect(parseActors([{ id: '1', name: 'ARGENTINA', big_name: 'MALAYSIA', nationality: 'arg', type: 'competitor' }])[0]).toMatchObject({ name: 'ARGENTINA', nationality: 'ARG' });
  });
});

describe('TRACKING GFX calculations', () => {
  it('formats clocks and gaps', () => {
    expect(fmtClock(529.9)).toBe('08:50');
    expect(fmtClock(3725)).toBe('1:02:05');
    expect(fmtGapTime(11.973)).toBe('+0:12');
    expect(fmtGapMeters(4)).toBe('+4 m');
    expect(fmtGapMeters(123.6)).toBe('+124 m');
    expect(fmtGapMeters(12345)).toBe('+12345 m');
  });
  it('orders finished boats by finish time and gives race times', () => {
    const rows = leaderboard({ ranks: parseRanks(REAL_RANKS), startTime: '2026-12-05T16:57:00Z' });
    expect(rows.map((r) => r.nationality)).toEqual(['CAN', 'SWE']);
    expect(rows[0].raceTimeS).toBeCloseTo(2137.685, 2); // 35:37, as GeoRacing's own race analysis says
    expect(rows[1].gapToWinnerS).toBeCloseTo(9.899, 2);
  });
  it('gives metres behind the leader and flags boats without data', () => {
    const ranks = parseRanks(JSON.stringify([
      { id: '1', name: 'A', nationality: 'AAA', rank: 1, distance: 3000, gap_last_data: '1', finish_time: '' },
      { id: '2', name: 'B', nationality: 'BBB', rank: 2, distance: 2876.4, gap_last_data: '45', finish_time: '' },
    ]));
    const rows = leaderboard({ ranks });
    expect(rows.map((r) => Math.round(r.gapMeters))).toEqual([0, 124]);
    expect(rows.map((r) => r.stale)).toEqual([false, true]);
  });
  it('takes the data age from the live frame when it has the boat, not from ranks gap_last_data', () => {
    const ranks = parseRanks(JSON.stringify([
      { id: '1', name: 'A', nationality: 'AAA', rank: 1, distance: 3000, gap_last_data: '5000', finish_time: '' },
      { id: '2', name: 'B', nationality: 'BBB', rank: 2, distance: 2876.4, gap_last_data: '5000', finish_time: '' },
      { id: '3', name: 'C', nationality: 'CCC', rank: 3, distance: 2800, gap_last_data: '5000', finish_time: '' },
    ]));
    const live = parseLive(JSON.stringify([{ time: '2026-12-07T17:40:30.000Z', positions: [
      { id: 1, type: 1, r: 1, d: 3000, last_raw_data_time: '2026-12-07T17:40:28.000Z' },
      { id: 2, type: 1, r: 2, d: 2876.4, last_raw_data_time: '2026-12-07T17:39:00.000Z' },
    ] }]));
    const rows = leaderboard({ ranks, live });
    expect(rows.map((r) => r.secondsSinceData)).toEqual([2, 90, 5000]);
    expect(rows.map((r) => r.stale)).toEqual([false, true, true]);
  });
  it('projects the group standing from the live order (ties keep the current standing order)', () => {
    const standing = [{ teamId: 'POL', points: 10 }, { teamId: 'GER', points: 9 }, { teamId: 'ITA', points: 8 }, { teamId: 'FRA', points: 6 }];
    const rows = projectedStanding(standing, ['ITA', 'FRA', 'GER', 'POL'], [4, 3, 2, 1]);
    expect(rows.map((r) => [r.teamId, r.projected, r.move])).toEqual([['ITA', 12, 2], ['POL', 11, -1], ['GER', 11, -1], ['FRA', 9, 0]]);
  });
  it('shows no move between teams level on points before the race', () => {
    const zero = ['ITA', 'ESP', 'BRA', 'FRA'].map((teamId) => ({ teamId, points: 0 }));
    expect(projectedStanding(zero, ['FRA', 'BRA', 'ESP', 'ITA'], [4, 3, 2, 1]).map((r) => [r.teamId, r.move])).toEqual([['FRA', 0], ['BRA', 0], ['ESP', 0], ['ITA', 0]]);
    const some = [{ teamId: 'A', points: 5 }, { teamId: 'B', points: 2 }, { teamId: 'C', points: 2 }, { teamId: 'D', points: 0 }];
    expect(projectedStanding(some, ['D', 'C', 'B', 'A'], [4, 3, 2, 1]).map((r) => [r.teamId, r.move])).toEqual([['A', 0], ['C', 0], ['B', 0], ['D', 0]]);
    expect(projectedStanding(some, ['D', 'A', 'C', 'B'], [4, 3, 2, 1]).map((r) => [r.teamId, r.move])).toEqual([['A', 0], ['C', 0], ['D', 1], ['B', -1]]);
  });
  it('shows the last mark the leader passed, leader with race time, others with gaps', () => {
    const m = marksTiming(parseSplittimes(REAL_SPLITS))!;
    expect(m.markName).toBe('MARK 1');
    expect(m.rows.map((r) => [r.nationality, r.label])).toEqual([['LTU', '08:50'], ['HUN', '+0:12'], ['SWE', '+0:15'], ['CAN', '+0:26']]);
    expect(marksTiming(parseSplittimes('[]'))).toBeNull();
  });
});

const T0 = Date.parse('2026-12-07T15:05:00Z');

function runSynthetic(scenario: Parameters<typeof syntheticRace>[0]['scenario']) {
  const race = syntheticRace({ startTime: T0, scenario, seed: 7 });
  const at = (t: number, data: string, raw?: string) => JSON.stringify(emulate(race.meta, race.at(t), { data, raw }));
  return { race, at };
}

describe('synthetic race generator', () => {
  it('sails a full 2-lap race that the live/ranks/splittimes pipeline reads back consistently', () => {
    const { race, at } = runSynthetic('normal');
    expect(parseLive(at(T0 - 11 * 60_000, 'live'))).toBeNull(); // before available_time: no live file
    const len = courseLength(race.meta, race.at(T0));
    expect(len).toBeGreaterThan(2500);
    let prevLead = 0;
    for (let t = T0; t <= race.lastTime; t += 30_000) {
      const rows = leaderboard({ ranks: parseRanks(at(t, 'ranks')), startTime: race.meta.race.startTime, now: t });
      expect(rows).toHaveLength(4);
      expect(rows[0].distance).toBeGreaterThanOrEqual(prevLead - 1); // the leader never sails backwards along the course
      prevLead = rows[0].distance;
      expect(rows.every((r, i) => i === 0 || r.gapMeters >= 0)).toBe(true);
    }
    const end = leaderboard({ ranks: parseRanks(at(race.lastTime, 'ranks')), startTime: race.meta.race.startTime });
    expect(end.every((r) => r.finished)).toBe(true);
    const finish = parseSplittimes(at(race.lastTime, 'splittimes')).at(-1)!;
    expect(finish.role).toBe('finish');
    expect(finish.splits.map((s) => s.nationality)).toEqual(end.map((r) => r.nationality));
    expect(Math.round(end[0].distance)).toBe(Math.round(len));
  });
  it('covers the edge cases: lead change, a boat without data, a boat that never finishes, a postponed start', () => {
    const lc = runSynthetic('lead-change');
    const ranksAt = (r: ReturnType<typeof runSynthetic>, t: number) => leaderboard({ ranks: parseRanks(r.at(t, 'ranks')), now: t });
    const fin = parseSplittimes(lc.at(lc.race.lastTime, 'splittimes'));
    const lastLegStart = fin[3].splits[0].nationality; // leader at MARK 3
    expect(ranksAt(lc, lc.race.lastTime)[0].nationality).not.toBe(lastLegStart);

    const nd = runSynthetic('no-data');
    const rows = ranksAt(nd, T0 + 680_000);
    expect(rows.find((r) => r.nationality === 'SWE')!.stale).toBe(true);
    expect(ranksAt(nd, T0 + 720_000).find((r) => r.nationality === 'SWE')!.stale).toBe(false);

    const dnf = runSynthetic('dnf');
    expect(ranksAt(dnf, dnf.race.lastTime).filter((r) => r.finished)).toHaveLength(3);

    const pp = syntheticRace({ startTime: T0, scenario: 'postponed' });
    expect(Date.parse(pp.meta.race.startTime) - T0).toBe(5 * 60_000);
  });
  it('counts manoeuvres and distance sailed from the raw track', () => {
    const { race, at } = runSynthetic('normal');
    const pts = [];
    for (let t = T0; t <= race.lastTime; t += 1000) pts.push(...JSON.parse(at(t, 'live', '1'))[0].positions.filter((p: any) => p.type === 1 && String(p.id) === race.meta.actors[0].id).map((p: any) => ({ id: String(p.id), type: 1, time: p.time_received, lat: p.lt, lng: p.lg, speed: p.s, heading: p.h })));
    const finishT = Date.parse(parseSplittimes(at(race.lastTime, 'splittimes')).at(-1)!.splits.find((s) => s.nationality === race.meta.actors[0].nationality)!.time);
    const st = trackStats(pts, { from: T0, to: finishT });
    expect(st.maneuvers).toBeGreaterThanOrEqual(4);
    expect(st.maneuvers).toBeLessThan(40);
    expect(st.distanceM).toBeGreaterThan(courseLength(race.meta, race.at(T0)));
    expect(st.maxSpeedKn).toBeGreaterThan(7);
  });
});

describe('replay sources', () => {
  it('shifts every timestamp so a replayed race happens now', () => {
    expect(shiftTimes('{"a":"2026-12-05T17:32:37.685Z","b":"2026-12-05T17:00:00Z"}', 60_000)).toBe('{"a":"2026-12-05T17:33:37.685Z","b":"2026-12-05T17:01:00Z"}');
    // a shift with milliseconds keeps them on whole-second times (a finish time must not lose 0.88 s)
    expect(shiftTimes('{"b":"2026-12-05T17:00:00Z"}', 60_880)).toBe('{"b":"2026-12-05T17:01:00.880Z"}');
    const race = syntheticRace({ startTime: T0 });
    const now = Date.now();
    const clock = new ReplayClock(race.firstTime, race.lastTime, T0 - 60_000, { alignTo: now, playing: false });
    expect(clock.shown()).toBe(now);
    clock.setSpeed(5);
    clock.seek(T0 + 600_000);
    expect(clock.virtual()).toBe(T0 + 600_000);
  });
  it('answers like GeoRacing from a synthetic race, including minute archives', async () => {
    const race = syntheticRace({ startTime: T0 });
    const clock = new ReplayClock(race.firstTime, race.lastTime, T0 + 300_000, { playing: false });
    const src = simSource('synthetic', race, clock);
    const races = parseRaces((await src.get({ data: 'races' })).text);
    expect(Math.abs(Date.parse(races[0].startTime) - (src.now() - 300_000))).toBeLessThan(5);
    const live = parseLive((await src.get({ data: 'live' })).text)!;
    expect(Math.abs(Date.parse(live.time) - src.now())).toBeLessThan(5);
    const minute = minuteName(src.now() - 120_000);
    const raw = JSON.parse((await src.get({ data: `positions/${minute}__positions`, raw: '1' })).text);
    expect(raw.length).toBe(60);
    expect((await src.get({ data: 'nothing' })).status).toBe(404);
  });
  it('plays back a recording byte for byte, shifted in time', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));
    fs.mkdirSync(path.join(dir, 'static'));
    const line = (t: string, data: string, body: string) => JSON.stringify({ t, data, status: 200, ms: 50, body }) + '\n';
    fs.writeFileSync(path.join(dir, 'stream.ndjson'),
      line('2026-12-05T17:40:00.100Z', 'ranks', '[{"id":"1","rank":1,"finish_time":"2026-12-05T17:32:37.685Z"}]') +
      line('2026-12-05T17:40:01.100Z', 'ranks', '[{"id":"1","rank":1,"finish_time":"2026-12-05T17:32:38.000Z"}]') + '{"broken');
    fs.writeFileSync(path.join(dir, 'static', 'race-20261205T164500.json'), '{"id":1,"name":"R","start_time":"2026-12-05T16:57:00Z"}');
    const rec = loadRecording(dir);
    expect(rec.firstTime).toBe(Date.parse('2026-12-05T17:40:00.100Z'));
    const clock = new ReplayClock(rec.firstTime, rec.lastTime, Date.parse('2026-12-05T17:40:00.500Z'), { playing: false, alignTo: Date.parse('2026-12-07T15:00:00.500Z') });
    const src = recordingSource(rec, clock);
    expect(parseRanks((await src.get({ data: 'ranks' })).text)[0].finishTime).toBe('2026-12-07T14:52:37.685Z');
    expect(parseRaces((await src.get({ data: 'races' })).text)[0].startTime).toBe('2026-12-07T14:17:00Z');
  });
  it('replays an archive folder in the real download format and ends in the same order', () => {
    // write a synthetic race to disk the way fetch-archive.mjs saves a real one, then load it as an archive
    const race = syntheticRace({ startTime: T0, seed: 3 });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-'));
    const end = race.lastTime;
    const ans = (data: string, t = end) => JSON.stringify(emulate(race.meta, race.at(t), { data }));
    for (const d of ['race', 'actors', 'courses', 'splittimes', 'live', 'ranks']) fs.writeFileSync(path.join(dir, `${d}.json`), ans(d));
    fs.mkdirSync(path.join(dir, 'positions'));
    for (let m = Math.floor(T0 / 60_000) * 60_000; m <= end; m += 60_000) {
      const frames = [];
      for (let t = m; t < m + 60_000; t += 1000) frames.push(...(emulate(race.meta, race.at(t), { data: 'live', raw: '1' }) as any[]));
      fs.writeFileSync(path.join(dir, 'positions', `${minuteName(m)}.json`), JSON.stringify(frames));
    }
    const arch = loadArchiveRace(dir);
    expect(arch.meta.course.objects.map((o) => o.name)).toEqual(['Start', 'MARK 1', 'GATE 2', 'MARK 3', 'FINISH']);
    const orig = leaderboard({ ranks: parseRanks(ans('ranks', T0 + 900_000)) });
    const replay = leaderboard({ ranks: parseRanks(JSON.stringify(emulate(arch.meta, arch.at(T0 + 900_000), { data: 'ranks' }))) });
    expect(replay.map((r) => r.nationality)).toEqual(orig.map((r) => r.nationality));
    replay.forEach((r, i) => expect(Math.abs(r.distance - orig[i].distance)).toBeLessThan(15));
    const finalRows = leaderboard({ ranks: parseRanks(JSON.stringify(emulate(arch.meta, arch.at(end), { data: 'ranks' }))) });
    expect(finalRows.map((r) => r.nationality)).toEqual(leaderboard({ ranks: parseRanks(ans('ranks')) }).map((r) => r.nationality));
    expect(distance(arch.at(end).elements[0].pos, race.at(end).elements[0].pos)).toBeLessThan(1);
  });
});


describe('tracking feed and mapping', () => {
  it('follows a replayed race through its phases', async () => {
    const race = syntheticRace({ startTime: T0 });
    const clock = new ReplayClock(race.firstTime, race.lastTime, T0 - 120_000, { playing: false });
    const feed = new TrackingFeed(simSource('synthetic', race, clock));
    await feed.tick();
    let s = feed.snapshot();
    expect(s.race?.name).toContain('Group A');
    expect(s.phase).toBe('prestart');
    expect(s.course?.objects).toHaveLength(5);
    expect(s.actors).toHaveLength(4);
    clock.seek(T0 + 600_000);
    await feed.tick();
    s = feed.snapshot();
    expect(s.phase).toBe('racing');
    expect(s.ranks).toHaveLength(4);
    expect(s.dataAgeS).toBeLessThan(2);
    clock.seek(race.lastTime);
    await feed.tick(); await feed.tick();
    expect(feed.snapshot().phase).toBe('finished');
    expect(feed.snapshot().splits.at(-1)!.splits).toHaveLength(4);
  });
  it('keeps the last good data when an answer fails', async () => {
    let fail = false;
    const race = syntheticRace({ startTime: T0 });
    const clock = new ReplayClock(race.firstTime, race.lastTime, T0 + 300_000, { playing: false });
    const real = simSource('synthetic', race, clock);
    const feed = new TrackingFeed({ kind: 'live', now: real.now, get: (q) => (fail ? Promise.resolve({ status: 0, text: '', ms: 0, error: 'ETIMEDOUT' }) : real.get(q)) });
    await feed.tick();
    fail = true;
    clock.seek(T0 + 330_000);
    await feed.tick();
    const s = feed.snapshot();
    expect(s.ranks).toHaveLength(4);
    expect(s.lastError).toContain('ETIMEDOUT');
    expect(s.dataAgeS).toBeGreaterThanOrEqual(29);
  });
  it('fetches the minutes of GPS it missed when it starts mid-race, and the stats wait for them', async () => {
    const race = syntheticRace({ startTime: T0 });
    const clock = new ReplayClock(race.firstTime, race.lastTime, T0 + 600_000, { playing: false });
    const feed = new TrackingFeed(simSource('synthetic', race, clock));
    await feed.tick();
    let s = feed.snapshot();
    expect(s.history.complete).toBe(false);
    expect(statsFields(s, { teams: new Map(), standing: [], pointsByPlace: [], groupLabel: '' }).get('T1 1.Text')).toBe('');
    // a minute a tick; the minute the dashboard started in is served once it is over
    for (let i = 0; i < 12; i++) await feed.tick();
    clock.seek(T0 + 690_000);
    for (let i = 0; i < 3 && !feed.snapshot().history.complete; i++) await feed.tick();
    s = feed.snapshot();
    expect(s.history.complete).toBe(true);
    const tr = [...s.history.tracks.values()][0];
    const start = Date.parse(s.race!.startTime);
    expect(Date.parse(tr[0].time)).toBeLessThanOrEqual(start);
    // a full track from the start: kilometres, not the few metres sailed since the dashboard started
    const st = trackStats(tr, { from: start });
    expect(st.distanceM).toBeGreaterThan(1000);
    expect(statsFields(s, { teams: new Map(), standing: [], pointsByPlace: [], groupLabel: '' }).get('T1 1.Text')).not.toBe('');
    // time in the lead was not seen from the start: blank, not wrong
    expect(statsFields(s, { teams: new Map(), standing: [], pointsByPlace: [], groupLabel: '' }).get('T2 1.Text')).toBe('');
  });
  it('keeps the stats blank when GeoRacing has no GPS archive for the minutes it missed', async () => {
    const race = syntheticRace({ startTime: T0 });
    const clock = new ReplayClock(race.firstTime, race.lastTime, T0 + 600_000, { playing: false });
    const real = simSource('synthetic', race, clock);
    const feed = new TrackingFeed({ kind: 'recording', now: real.now, get: (q) => (q.data.startsWith('positions/') ? Promise.resolve({ status: 200, text: '[]', ms: 0 }) : real.get(q)) });
    for (let i = 0; i < 12; i++) await feed.tick();
    clock.seek(T0 + 700_000);
    for (let i = 0; i < 40; i++) await feed.tick();
    const s = feed.snapshot();
    expect((feed as any).backfill).toBeNull();
    expect(s.history.complete).toBe(false);
    expect(statsFields(s, { teams: new Map(), standing: [], pointsByPlace: [], groupLabel: '' }).get('TIME 1.Text')).toBe('');
  });
  it('sees a start moved in GeoRacing within 5 s, and at once on refresh', async () => {
    const race = syntheticRace({ startTime: T0 });
    const clock = new ReplayClock(race.firstTime, race.lastTime, T0 - 300_000, { playing: false });
    const real = simSource('synthetic', race, clock);
    let shiftMs = 0;
    const feed = new TrackingFeed({ kind: 'live', now: real.now, get: async (q) => {
      const r = await real.get(q);
      if (q.data !== 'races' || !shiftMs) return r;
      const list = JSON.parse(r.text).map((x: any) => ({ ...x, start_time: new Date(Date.parse(x.start_time) + shiftMs).toISOString() }));
      return { ...r, text: JSON.stringify(list) };
    } });
    await feed.tick();
    const start0 = Date.parse(feed.snapshot().race!.startTime);
    shiftMs = 60_000;
    for (let i = 0; i < 5; i++) await feed.tick();
    expect(Date.parse(feed.snapshot().race!.startTime) - start0).toBe(60_000);
    shiftMs = 120_000;
    await feed.tick();
    expect(Date.parse(feed.snapshot().race!.startTime) - start0).toBe(60_000); // between two reads
    feed.refreshRaces = true;
    await feed.tick();
    expect(Date.parse(feed.snapshot().race!.startTime) - start0).toBe(120_000);
  });
  it('picks the race of the moment and the next one shortly before its start', () => {
    const r = (id: string, start: string) => ({ id, eventId: '1', name: id, timeZone: '', availableTime: new Date(Date.parse(start) - 10 * 60_000).toISOString(), startTime: start, endTime: '2026-12-08T02:00:00Z' });
    const races = [r('A', '2026-12-07T15:05:00Z'), r('B', '2026-12-07T16:10:00Z')];
    expect(pickRace(races, Date.parse('2026-12-07T12:00:00Z'))!.id).toBe('A');
    expect(pickRace(races, Date.parse('2026-12-07T15:30:00Z'))!.id).toBe('A');
    expect(pickRace(races, Date.parse('2026-12-07T16:02:00Z'))!.id).toBe('B');
    expect(pickRace(races, Date.parse('2026-12-07T19:00:00Z'))!.id).toBe('B');
    expect(racePhase(races[0], Date.parse('2026-12-07T14:00:00Z'), null, [])).toBe('before');
  });
  it('maps actors to teams by country code and races to groups by their teams', () => {
    const teams = [{ id: 't1', code: 'ARG', name: 'Argentina' }, { id: 't2', code: 'DEN', name: 'Denmark' }, { id: 't3', code: 'POL', name: 'Poland' }];
    const actors = parseActors([{ id: '1', name: 'ARGENTINA', big_name: 'MALAYSIA', nationality: 'ARG' }, { id: '2', name: 'DENMARK', nationality: 'DEN' }, { id: '3', name: 'X', nationality: 'XXX' }]);
    const m = mapActors(actors, teams, { XXX: 'POL' });
    expect([...m.entries()]).toEqual([['1', 't1'], ['2', 't2'], ['3', 't3']]);
    expect(groupKeyOfRaceName('Race 1 - Group B')).toBe('B');
    const fleets = [{ id: 'fa', name: 'Group A', positions: ['t3', null] }, { id: 'fb', name: 'Group B', positions: ['t1', 't2'] }];
    expect(pickFleet({ name: 'Race 1 - Group A' }, ['t1', 't2'], fleets, (n) => n.replace('Group ', ''))!.id).toBe('fb');
    expect(pickFleet({ name: 'Race 1 - Group A' }, [], fleets, (n) => n.replace('Group ', ''))!.id).toBe('fa');
  });
});

import { projectedStanding as ps2 } from '../src/services/tracking/calc.js';
import { distanceLabel, legInfo, raceNumber, statsFields } from '../src/services/tracking/fields.js';
describe('tracking: design fields', () => {
  it('counts racing teams missing from the Results tab with 0 points', () => {
    const p = ps2([{ teamId: 'A', points: 5 }], ['B', 'A'], [4, 3]);
    expect(p.map((r) => [r.teamId, r.projected])).toEqual([['A', 8], ['B', 4]]);
  });
  it('reads the race number from the race name', () => {
    expect(raceNumber('Race 2 - Group A')).toBe(2);
    expect(raceNumber('Group A R3')).toBeNull();
  });
  it('gives leg 0 without a course', () => {
    expect(legInfo({ course: null, splits: [], live: null } as any, [])).toEqual({ leg: 0, legs: 0, toMark: null, nextName: '' });
  });
  it('names the leader\'s next mark on the distance board: DISTANCE TO MARK 1, GATE 2, FINISH', () => {
    const obj = (id: string, name: string, order: number, role = 'mark') => ({ id, name, order, role, elements: [{ id: `${id}e`, lat: -22.9 - order / 100, lng: -43.1 }] });
    const course = { objects: [obj('s', 'Start', 0, 'start'), obj('m1', 'Mark 1', 1), obj('g2', 'Gate 2', 2), obj('f', 'Finish', 3, 'finish')] };
    const lead = [{ actorId: 'a', startNumber: '7', finished: false } as any];
    const passed = (n: number) => ({ course, live: null, splits: ['s', 'm1', 'g2'].slice(0, n).map((id) => ({ id, name: id, role: id === 's' ? 'start' : 'mark', splits: [{ startNumber: '7', time: '' }] })) } as any);
    expect(legInfo(passed(1), lead).nextName).toBe('Mark 1');
    expect(legInfo(passed(2), lead).nextName).toBe('Gate 2');
    expect(legInfo(passed(3), lead).nextName).toBe('Finish');
    expect(distanceLabel('DISTANCE TO MARK', 'Mark 1')).toBe('DISTANCE TO MARK 1');
    expect(distanceLabel('DISTANCE TO MARK', 'Gate 2')).toBe('DISTANCE TO GATE 2');
    expect(distanceLabel('DISTANCE TO MARK', 'Finish')).toBe('DISTANCE TO FINISH');
    expect(distanceLabel('DISTANCE TO MARK', '3')).toBe('DISTANCE TO MARK 3');
    expect(distanceLabel('DISTANCE TO MARK', '')).toBe('DISTANCE TO MARK');   // finished / no course: as set
    expect(distanceLabel('DO BOI', 'Gate 2')).toBe('DO BOI');                // a label set without MARK stays as it is
  });
});

describe('tracking: GeoRacing fake live (an old race played again with its old timestamps)', () => {
  it('runs on the frames\' clock when they move on but lag by hours', async () => {
    let wall = Date.parse('2026-12-06T18:32:00Z');
    let frame = Date.parse('2026-12-05T16:53:00Z');
    const race = { id: '1', name: 'Race 4 - Group C', available_time: '2026-12-05T16:52:00Z', start_time: '2026-12-05T16:57:00Z', end_time: '2026-12-05T17:39:55Z' };
    const src = {
      kind: 'live' as const, now: () => wall,
      get: async (q: { data: string }) => {
        const body = q.data === 'races' ? [race] : q.data === 'live' ? [{ time: new Date(frame).toISOString(), positions: [{ id: 5, type: 1, r: 9999, d: 0, lt: -22.9, lg: -43.1, s: 4 }] }] : q.data === 'actors' ? [{ id: 5, name: 'SWEDEN', nationality: 'SWE', start_number: '7', type: 'competitor' }] : [];
        return { status: 200, text: JSON.stringify(body) };
      },
    };
    const feed = new TrackingFeed(src as any);
    await feed.tick();
    expect(feed.clockOffset).toBe(0); // one frame: nothing to compare yet
    wall += 1000; frame += 1000;
    await feed.tick();
    const s = feed.snapshot();
    expect(Math.round(feed.clockOffset / 1000)).toBe(-((Date.parse('2026-12-06T18:32:00Z') - Date.parse('2026-12-05T16:53:00Z')) / 1000));
    expect(s.phase).toBe('prestart');
    expect(s.dataAgeS).toBeLessThan(2);
  });
  it('keeps the wall clock for a frozen file', async () => {
    const wall = Date.parse('2026-12-06T18:32:00Z');
    const src = { kind: 'live' as const, now: () => wall, get: async (q: { data: string }) => ({ status: 200, text: JSON.stringify(q.data === 'races' ? [{ id: '1', name: 'R', available_time: '2026-12-05T16:52:00Z', start_time: '2026-12-05T16:57:00Z', end_time: '2026-12-05T17:39:55Z' }] : q.data === 'live' ? [{ time: '2026-12-05T17:39:55Z', positions: [] }] : []) }) };
    const feed = new TrackingFeed(src as any);
    await feed.tick(); await feed.tick();
    expect(feed.clockOffset).toBe(0);
    expect(feed.snapshot().phase).toBe('finished');
  });
});

import { drawProgressBar } from '../src/services/tracking/images.js';
import { progressOf } from '../src/services/tracking/fields.js';
describe('tracking: race progress', () => {
  it('draws a bar picture for a team gradient', () => {
    const png = drawProgressBar(['#ff0000', '#000000', '#00ff00'], 50);
    expect(png?.subarray(1, 4).toString()).toBe('PNG');
  });
  it('is 0 before the start, 1 at the finish', () => {
    const s: any = { course: null, splits: [], live: null };
    expect(progressOf(s, { finished: true } as any)).toBe(1);
    expect(progressOf(s, { finished: false, startNumber: '1' } as any)).toBe(0);
  });
});
