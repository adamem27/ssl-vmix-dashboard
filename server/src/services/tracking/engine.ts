/**
 * TRACKING GFX engine: once a second (on the whole second) it reads the feed, builds the fields of every
 * ssl_trk_* title and writes them into vMix through Show control (diff only: just the fields that changed).
 * It runs beside Show control's own 2 s sync and never touches the other titles.
 * Settings live in `tracking.config`; the GeoRacing token is kept apart in `tracking.token` and never sent back.
 */
import { scoringOf } from '../racing/formats.js';
import { correct, SET, CorrectionAction, correctionMarks } from './corrections.js';
import path from 'node:path';
import { z } from 'zod';
import { AssetCtx } from '../assets.js';
import { activeEvent, getSetting, setSetting } from '../../db/db.js';
import { listTeams } from '../teams.js';
import { getSetDetail, listSets } from '../fleets.js';
import { currentStage } from '../workbookSheets.js';
import { getResults, pointsOf } from '../results.js';
import { groupLabel } from '../groups.js';
import { trackingSheets, type LiveSheet } from './sheets.js';
import { MAX_DELAY_S, TrackingFeed, FeedSnapshot } from './feed.js';
import { stations } from '../racing/stations.js';
import { isOwnBase, liveSource, ownRaces, ownSource, recordingSource, ReplayClock, simSource, TrackingSource } from './source.js';
import { syntheticRace, Scenario, SCENARIOS } from './synthetic.js';
import { trackingMap } from './map.js';
import { loadArchiveRace, listArchiveRaces } from './archive.js';
import { loadRecording, listRecordings } from './recording.js';
import { mapActors, pickFleet, FleetRef } from './mapping.js';
import { sponsorBarPath } from './sponsors.js';
import { rowGradientPath } from './rowGradients.js';
import { autoMark, board, FieldContext, fieldsFor, GROW_ROWS, markChoices, projectedRace, projectedCols, rawBoard, windFromBoats, knockoutTitle, TeamInfo, TRACKING_GRAPHICS, TRACKING_TEXTS } from './fields.js';
import { BOAT_STATUS, BoardRow, BoardSmoother } from './calc.js';
import { headingDelta } from './geo.js';
import { countdownGoPath, knockoutPiecePath, marksPiecePath, positionChartPath, progressBarPath } from './images.js';

export const trackingConfigSchema = z.object({
  /** off: nothing is polled and nothing is written to vMix */
  enabled: z.boolean().default(false),
  base: z.string().default('https://apiv3.georacing.com/'),
  event: z.string().default('102239'),
  /** a race picked by hand (GeoRacing race id); '' = the race of the moment */
  raceId: z.string().default(''),
  /** overlay channel of the tracking titles (free in the show's vMix: 2, 7, 8) */
  layer: z.number().int().min(1).max(8).default(7),
  /** overlay channel of the race clock (bottom right), which stays on under the boards */
  clockLayer: z.number().int().min(1).max(8).default(8),
  /** overlay channel of the head-to-head lower third */
  h2hLayer: z.number().int().min(1).max(8).default(2),
  /** rows in their teams' gradients: on the large boards (results, stats, chart, finish), on the small ones (leaderboards, projected, timing at mark) */
  gradLarge: z.boolean().default(true),
  gradSmall: z.boolean().default(true),
  /** each graphic on its own (Adam, 8 Dec): its overlay channel (graphic id → 1–8; none = layer / clockLayer / h2hLayer)
   * and its rows in the teams' gradients or not (none = gradSmall / gradLarge) */
  overlays: z.record(z.string(), z.number().int().min(1).max(8)).default({}),
  bars: z.record(z.string(), z.boolean()).default({}),
  /** timing at mark: the mark shown (course object id); '' = by itself, the mark the leader sails to */
  marksMark: z.string().max(80).default(''),
  /** the two boats of the head to head, by place in the race (1 = leader) */
  h2h: z.tuple([z.number().int().min(1).max(8), z.number().int().min(1).max(8)]).default([1, 2]),
  staleAfterS: z.number().int().min(5).max(600).default(30),
  /** everything shown this many seconds late, to match the pictures from the water (0 = as it comes); the 3D picture follows it */
  delayS: z.number().min(0).max(MAX_DELAY_S).default(0),
  /** the boards' distances refresh this often (s); a change of places shows once it has held this long too */
  boardRefreshS: z.number().min(1).max(10).default(2),
  /** how the boards measure progress on a leg: course = along the line mark to mark; auto = along the wind axis, the wind
   * worked out from the boats' courses (tackUp either side of it upwind, tackDown off dead downwind); manual = along `windDir` */
  windMode: z.enum(['course', 'auto', 'manual']).default('auto'),
  /** the wind by hand: where it blows from, degrees (manual) */
  windDir: z.number().min(0).max(360).default(0),
  /** the boats' angle off the wind on a beat and off dead downwind on a run, degrees (AUTO wind and the distance to the
   * mark on the tacks / gybes): 42 and 35 (145° to the wind) unless set in the tab (Adam, 11 Dec) */
  tackUp: z.number().min(25).max(60).default(42),
  tackDown: z.number().min(15).max(60).default(35),
  /** points for 1st, 2nd… place in a race (projected points); empty = no race points */
  pointsByPlace: z.array(z.number()).default([4, 3, 2, 1]),
  /** double points races (e.g. 10 December): every place's points ×2 in the projection */
  doublePoints: z.boolean().default(false),
  /** GeoRacing actor id or country code → dashboard team code */
  overrides: z.record(z.string(), z.string()).default({}),
  /** group (fleet id) by hand; '' = found from the race's teams */
  fleetId: z.string().default(''),
  /** the race (of the group) the projected results board is for, by hand; 0 = the group's next race (fields.ts groupRaceNow) */
  projRace: z.number().int().min(0).max(12).default(0),
  /** the titles' fixed words changed in the tab (fields.ts TRACKING_TEXTS key → text); missing = the default */
  texts: z.record(z.string(), z.string().max(80)).default({}),
  /** split and finish times put right by hand (corrections.ts): race id → mark ("finish" or split mark id) → boat → ms */
  corrections: z.record(z.string(), z.record(z.string(), z.record(z.string(), z.number()))).default({}),
  /** boats out of a race, set by hand (calc.ts BOAT_STATUS): race id → actor id → DNF, RET, OCS… */
  status: z.record(z.string(), z.record(z.string(), z.string().max(4))).default({}),
  /** points off a boat's score in a race (a late declaration: −1), race id → actor id → points (negative) */
  penalty: z.record(z.string(), z.record(z.string(), z.number().min(-10).max(0))).default({}),
  /** the long sponsor bar of the large boards: uploaded logos (sponsors.ts file names), left to right */
  sponsors: z.array(z.string().regex(/^[a-z0-9_-]+\.png$/i)).max(12).default([]),
  /** a logo's size on the bar by hand, % of its automatic size (file name → %; none = 100) */
  sponsorScale: z.record(z.string().regex(/^[a-z0-9_-]+\.png$/i), z.number().min(50).max(200)).default({}),
  // knockout races (semifinals, Adam 12 Dec): the header without RACE n (fields.ts knockoutFields), the title ('' = from
  // the group: SF A → SEMIFINAL A), the cut line under a place on the boards (0 = none) and the FINALIST tabs
  knockout: z.boolean().default(false),
  koTitle: z.string().max(40).default(''),
  cutAfter: z.number().int().min(0).max(3).default(0),
  finalist: z.boolean().default(false),
  // the finals (Adam, 13 Dec): the result without GRAND / PETIT FINAL, medals for the first three home
  koLabels: z.boolean().default(true),
  medals: z.boolean().default(false),
});
export type TrackingConfig = z.infer<typeof trackingConfigSchema>;
const CFG = 'tracking.config';
const TOKEN = 'tracking.token';

export function getTrackingConfig(db: AssetCtx['db']): TrackingConfig {
  try { return trackingConfigSchema.parse(JSON.parse(getSetting(db, CFG) || '{}')); } catch { return trackingConfigSchema.parse({}); }
}
export function setTrackingConfig(db: AssetCtx['db'], patch: Partial<TrackingConfig>) {
  const next = trackingConfigSchema.parse({ ...getTrackingConfig(db), ...patch });
  setSetting(db, CFG, JSON.stringify(next));
  return next;
}
export const hasTrackingToken = (db: AssetCtx['db']) => !!getSetting(db, TOKEN);
export const setTrackingToken = (db: AssetCtx['db'], token: string) => setSetting(db, TOKEN, token.trim());

/** What Show control needs from the engine. */
export interface TrackingShowPort {
  pushTracking(id: string, fields: Map<string, string>): Promise<number>;
  /** the same, at once: on what vMix held at its last read, without reading it first (the race clock, on its second) */
  pushTrackingNow?: (id: string, fields: Map<string, string>) => Promise<number>;
  trackingLayer: number;
  trackingFields?: (id: string) => Map<string, string> | null;
  /** the projected board's race columns now (1–4): Show picks the title as wide as them */
  trackingProjectedCols?: () => number;
  /** a tracking title is on air in vMix now */
  trackingOnAir?: (id?: string) => Promise<boolean>;
  /** a boat rounded: the split times board on air grows to `rows` rows with its animation (false = push as usual) */
  trackingGrow?: (rows: number, fields: Map<string, string>, id?: 'trk_marks' | 'trk_marks_points') => Promise<boolean>;
  /** places changed on the leaderboard: its rows swap on air with their animation (false = not on air, push as usual) */
  trackingSwap?: (moved: number[], fields: Map<string, string>, id?: 'trk_leader' | 'trk_names' | 'trk_points', rose?: number[]) => Promise<boolean>;
}

/** the graphics whose rows can be in the teams' gradients: the small boards (top left) and the large ones */
export const SMALL_BOARDS = ['trk_leader', 'trk_names', 'trk_points', 'trk_projected', 'trk_marks', 'trk_marks_points', 'trk_points_q'];
export const LARGE_BOARDS = ['trk_finish', 'trk_results', 'trk_stats', 'trk_chart'];
/** a graphic's rows in the teams' gradients: as set for it, else as for its kind of board */
export const barsOn = (c: Pick<TrackingConfig, 'bars' | 'gradSmall' | 'gradLarge'>, id: string) => c.bars[id] ?? (SMALL_BOARDS.includes(id) ? c.gradSmall : c.gradLarge);

/** a graphic's overlay channel: its own, else its group's (show.ts trackingOverlay reads the same) */
export const overlayOf = (c: Pick<TrackingConfig, 'overlays' | 'layer' | 'clockLayer' | 'h2hLayer'>, id: string) =>
  c.overlays[id] ?? (id === 'trk_clock' ? c.clockLayer : id === 'trk_h2h' ? c.h2hLayer : c.layer);

/** the titles that count seconds: written by their own timer (TrackingEngine.start), not by the tick */
const CLOCK_TITLES = ['trk_clock', 'trk_countdown'];

export type ReplayRequest =
  | { kind: 'synthetic'; scenario?: Scenario; startInS?: number; seed?: number }
  | { kind: 'archive'; dir: string; startAt?: 'start' | 'prestart' | 'first' }
  | { kind: 'recording'; dir: string };

export class TrackingEngine {
  readonly feed: TrackingFeed;
  private timer: NodeJS.Timeout | null = null;
  private clock: ReplayClock | null = null;
  private replayInfo: { kind: string; name: string } | null = null;
  private lastFields = new Map<string, Map<string, string>>();
  private lastPush = { at: 0, sent: 0, error: '' };
  private dataRoot: string;

  constructor(readonly ctx: AssetCtx, private show: TrackingShowPort, opts: { dataDir?: string } = {}) {
    this.dataRoot = path.join(opts.dataDir ?? path.dirname(ctx.assetsDir), 'tracking');
    this.feed = new TrackingFeed(this.liveSource());
    this.feed.corrections = (raceId) => this.config.corrections[raceId];
    this.feed.out = (raceId) => (isOwnBase(this.config.base) && ownRaces ? ownRaces.status(raceId) : this.config.status[raceId] ?? null);
    show.trackingFields = (id) => this.fields(id);
    show.trackingProjectedCols = () => {
      const s = this.feed.snapshot();
      return projectedCols(projectedRace(this.fieldContext(s)));
    };
  }

  /** What the headers say while nobody has typed anything: the SSL texts, or the name of an event raced in other boats. */
  private eventTexts(): Record<string, string> {
    const e = activeEvent(this.ctx.db) as { name: string; class_id?: string | null } | undefined;
    return !e || (e.class_id ?? 'ssl47') === 'ssl47' ? {} : { header: e.name.toUpperCase().slice(0, 40), headerBig: '', location: '' };
  }

  get config() { return getTrackingConfig(this.ctx.db); }

  private liveSource(): TrackingSource {
    const c = this.config;
    if (isOwnBase(c.base)) return ownSource(c.event);
    return liveSource({ base: c.base, token: getSetting(this.ctx.db, TOKEN), event: c.event });
  }

  /** Back to the real API (after a replay, or after the token / event / address changed). */
  useLive() {
    this.clock = null;
    this.replayInfo = null;
    this.feed.setSource(this.liveSource());
  }

  replay(req: ReplayRequest) {
    if (req.kind === 'synthetic') {
      const start = Date.now() + (req.startInS ?? 120) * 1000;
      const scenario = SCENARIOS.includes(req.scenario as Scenario) ? req.scenario! : 'normal';
      // the race's teams: those of the group picked in Show control or here, so flags and points are real
      const teams = this.groupTeams().map((t) => ({ nationality: t.code, name: t.name }));
      const race = syntheticRace({ startTime: start, scenario, seed: req.seed, teams: teams.length >= 2 ? teams : undefined });
      this.clock = new ReplayClock(race.firstTime, race.lastTime, Date.now(), { alignTo: Date.now() });
      this.feed.setSource(simSource('synthetic', race, this.clock));
      this.replayInfo = { kind: 'synthetic', name: race.meta.race.name };
    } else if (req.kind === 'archive') {
      const dir = this.safeDir(req.dir, 'archive');
      const race = loadArchiveRace(dir);
      const start = Date.parse(race.meta.race.startTime);
      const at = req.startAt === 'first' ? race.firstTime : req.startAt === 'start' ? start : Math.max(race.firstTime, start - 120_000);
      this.clock = new ReplayClock(race.firstTime, race.lastTime, at);
      this.feed.setSource(simSource('archive', race, this.clock));
      this.replayInfo = { kind: 'archive', name: race.meta.race.name };
    } else {
      const dir = this.safeDir(req.dir, 'rec');
      const rec = loadRecording(dir);
      this.clock = new ReplayClock(rec.firstTime, rec.lastTime, rec.firstTime);
      this.feed.setSource(recordingSource(rec, this.clock));
      this.replayInfo = { kind: 'recording', name: path.basename(dir) };
    }
    this.lastFields.clear();
  }

  /** Replay controls: play, pause, speed, seek (ms of race time, or seconds relative to the start with `fromStartS`). */
  control(c: { play?: boolean; speed?: number; seek?: number; fromStartS?: number }) {
    if (!this.clock) return null;
    if (c.speed) this.clock.setSpeed(c.speed);
    if (c.fromStartS !== undefined) {
      const s = this.feed.snapshot().race;
      const start = s ? Date.parse(s.startTime) - this.clock.offset : NaN;
      if (Number.isFinite(start)) this.clock.seek(start + c.fromStartS * 1000);
    } else if (c.seek !== undefined) this.clock.seek(c.seek);
    if (c.play === true) this.clock.play();
    if (c.play === false) this.clock.pause();
    return this.clock.state();
  }

  /** Files a replay can be made from (under data/tracking). */
  replays() {
    return { archive: listArchiveRaces(path.join(this.dataRoot, 'archive')), recordings: listRecordings(path.join(this.dataRoot, 'rec')), scenarios: SCENARIOS };
  }
  private safeDir(dir: string, sub: string) {
    const root = path.resolve(this.dataRoot, sub);
    const p = path.resolve(root, dir);
    if (!p.startsWith(root + path.sep)) throw new Error('Pick a folder under data/tracking.');
    return p;
  }

  private run = 0;
  start() {
    if (this.timer) return;
    const run = ++this.run; // a tick that is still waiting for its data when stop() comes must not start the next one
    const loop = async () => {
      // ON: read and write to vMix. OFF: read only while the TRACKING GFX tab is open (its preview), write nothing
      // a tracking title on air (brought in from Show control or the Stream Deck) is kept current even with the switch OFF
      const enabled = this.config.enabled || (await this.show.trackingOnAir?.().catch(() => false)) === true;
      if (enabled || Date.now() - this.viewedAt < 10_000) await this.tick({ push: enabled }).catch((e) => { this.lastPush.error = String(e?.message ?? e); });
      // next run on the next whole second (+30 ms), so clocks on air change in step with the wall clock
      if (run !== this.run) return;
      const wait = 1030 - (Date.now() % 1000);
      this.timer = setTimeout(loop, wait);
    };
    this.timer = setTimeout(loop, 1030 - (Date.now() % 1000));
    const clockLoop = async () => {
      if (this.clockOn && this.last) await this.pushClock().catch(() => { /* vMix away: the tick reports it */ });
      if (run !== this.run) return;
      this.clockTimer = setTimeout(clockLoop, this.clockWait());
    };
    this.clockTimer = setTimeout(clockLoop, this.clockWait());
  }
  /** The tracking module is switched off. */
  pause() { this.stop(); }

  stop() {
    this.run++;
    if (this.timer) clearTimeout(this.timer);
    if (this.clockTimer) clearTimeout(this.clockTimer);
    this.timer = this.clockTimer = null;
  }

  /**
   * The race clock and the start counter go out on a timer of their own, the moment their second changes (the start's
   * time + whole seconds, + 20 ms), from the data of the last tick: the tick waits for GeoRacing (0.1–2 s, never the
   * same), so clocks written by it stood still a second and then jumped two (Adam, 8 Dec).
   */
  private clockTimer: NodeJS.Timeout | null = null;
  /** the last tick's data and whether it was written to vMix (the clock goes out only then) */
  private last: { s: FeedSnapshot; ctx: FieldContext } | null = null;
  private clockOn = false;
  /** the race's time now, as the tick's data has it (data delay included) */
  private clockNow() { return this.feed.now() - this.config.delayS * 1000; }
  /** ms until the race clock's next second, + 20 ms */
  private clockWait() {
    const start = Date.parse(this.last?.s.race?.startTime ?? '');
    const into = (((this.clockNow() - (Number.isFinite(start) ? start : 0)) % 1000) + 1000) % 1000;
    return 1000 - into + 20;
  }
  private async pushClock() {
    const { s, ctx } = this.last!;
    const now = { ...s, now: this.clockNow() };
    for (const id of CLOCK_TITLES) {
      const f = fieldsFor(id, now, ctx);
      if (!f) continue;
      this.lastFields.set(id, f);
      await (this.show.pushTrackingNow ? this.show.pushTrackingNow(id, f) : this.show.pushTracking(id, f));
    }
  }

  /** timing at mark: the mark the board shows now (markChoices key) */
  private marksKey = '';
  /**
   * The mark of the timing board: the one picked in the panel, else the leader's (autoMark). While the board is on
   * air it stays on its mark (the leader rounding the next one does not change the board under the viewers).
   */
  private async markFor(s: FeedSnapshot, ctx: FieldContext): Promise<FieldContext> {
    const picked = markChoices(s).some((c) => c.key === this.config.marksMark) ? this.config.marksMark : '';
    let key = picked || autoMark(s, board(s, ctx));
    if (!picked && this.marksKey && key !== this.marksKey && markChoices(s).some((c) => c.key === this.marksKey)
      && ((await this.show.trackingOnAir?.('trk_marks').catch(() => false)) === true
        || (await this.show.trackingOnAir?.('trk_marks_points').catch(() => false)) === true)) key = this.marksKey;
    this.marksKey = key;
    return { ...ctx, marksMark: key };
  }

  /** the split times board's rows last sent, for its mark (a new mark starts again without the animation) */
  private marksShown: Record<string, { mark: string; rows: number }> = {};
  /** the row count the board grows to now, or 0 (no new row, another mark); each split times board on its own */
  private marksGrow(f: Map<string, string>, id = 'trk_marks') {
    const mark = f.get('MARK.Text') ?? '';
    let rows = 0;
    while (rows < GROW_ROWS && f.get(`CODE ${rows + 1}.Text`)) rows++;
    const was = this.marksShown[id] ?? { mark: '', rows: 0 };
    this.marksShown[id] = { mark, rows };
    return mark && mark === was.mark && rows > was.rows ? rows : 0;
  }

  private smoother = new BoardSmoother();
  /** the board as shown (BoardSmoother), worked out once per tick */
  private shownBoard: { rows: BoardRow[]; moved: number[]; rose: number[] } = { rows: [], moved: [], rose: [] };
  private settle(s: FeedSnapshot, ctx: FieldContext): FieldContext {
    this.smoother.refreshMs = this.smoother.settleMs = this.config.boardRefreshS * 1000;
    const wind = this.windFor(s);
    this.shownBoard = this.smoother.update(rawBoard(s, { ...ctx, wind }), s.now, `${s.source}|${s.race?.id ?? ''}`);
    return { ...ctx, wind, boardRows: this.shownBoard.rows };
  }

  /** the wind worked out from the boats (auto), smoothed: a race of its own starts again */
  private windKept = 0;
  private autoWind: { key: string; dir: number | null; at: number } = { key: '', dir: null, at: 0 };
  /** the wind the boards measure on now (where it blows from, degrees); null = mark to mark */
  private windFor(s: FeedSnapshot): number | null {
    const c = this.config;
    // new angles read the wind afresh (the old reading was fitted to the old ones)
    const key = `${s.source}|${s.race?.id ?? ''}|${c.tackUp}|${c.tackDown}`;
    if (this.autoWind.key !== key) {
      this.autoWind = { key, dir: null, at: 0 };
      // the dashboard was restarted during the race: go on from the last reading, the boats may all be on one tack for minutes
      try { const o = JSON.parse(getSetting(this.ctx.db, 'tracking.wind') || 'null'); if (o?.key === key && s.phase === 'racing' && s.now - o.at < 20 * 60_000 && s.now >= o.at) this.autoWind = o; } catch { /* no reading kept */ }
    }
    // the boats' wind is read every tick whatever the mode, so the panel shows it beside the one set by hand (Adam, 9 Dec)
    const w = this.autoWind;
    const est = windFromBoats(s, w.dir, c.staleAfterS, { up: c.tackUp, down: c.tackDown });
    if (est != null) {
      // a tenth of the way to each new reading (a tick a second): a shift shows over ~10 s, one odd reading hardly at all
      w.dir = w.dir == null ? est : (w.dir + 0.1 * headingDelta(w.dir, est) + 360) % 360;
      w.at = s.now;
      if (s.source === 'live' && s.now - this.windKept > 15_000) { this.windKept = s.now; setSetting(this.ctx.db, 'tracking.wind', JSON.stringify(w)); }
    }
    if (c.windMode === 'course') return null;
    if (c.windMode === 'manual') return c.windDir % 360;
    return w.dir;
  }

  async tick(opts: { push?: boolean } = {}) {
    const push = opts.push ?? true;
    this.feed.manualRaceId = this.config.raceId || null;
    this.feed.delayMs = this.config.delayS * 1000;
    await this.feed.tick();
    const s = this.feed.snapshot();
    const ctx = await this.markFor(s, this.settle(s, this.fieldContext(s)));
    this.last = { s, ctx };
    this.clockOn = push;
    let sent = 0;
    const errors: string[] = [];
    let vmixDown = false;
    for (const g of TRACKING_GRAPHICS) {
      const f = fieldsFor(g.id, s, ctx);
      if (!f) continue;
      this.lastFields.set(g.id, f);
      if (!push || vmixDown) continue; // preview only, or vMix away: the preview still updates, nothing is sent until it answers again
      if (this.clockTimer && CLOCK_TITLES.includes(g.id)) continue; // written on their second by the clock timer (start())
      try {
        // places changed: a leaderboard on air moves the rows whose boat changed and writes them itself (titles with
        // the swap copies, SWAP3, or the older out/in pages, SWAP2; others get the rows written straight)
        if ((g.id === 'trk_leader' || g.id === 'trk_names' || g.id === 'trk_points') && this.shownBoard.moved.length && this.show.trackingSwap
          && await this.show.trackingSwap(this.shownBoard.moved, f, g.id, this.shownBoard.rose)) continue;
        // a boat rounded the mark: the split times board grows a row on air
        if (g.id === 'trk_marks' || g.id === 'trk_marks_points') {
          const grow = this.marksGrow(f, g.id);
          if (grow && this.show.trackingGrow && await this.show.trackingGrow(grow, f, g.id)) continue;
        }
        sent += await this.show.pushTracking(g.id, f);
      } catch (e: any) {
        const msg = String(e?.message ?? e);
        errors.push(`${g.input}: ${msg}`);
        if (/vMix|ECONNREFUSED|abort|timeout/i.test(msg)) vmixDown = true;
      }
    }
    if (push) this.lastPush = { at: Date.now(), sent, error: errors.join(' · ') };
  }

  /** The finish and the marks passed in the race now, each boat's time with the corrections (the tab's card). */
  correctionsView() {
    const s = this.feed.snapshot();
    const raceId = s.race?.id ?? '';
    const marks = raceId ? correctionMarks(s, this.config.corrections[raceId]) : [], own = this.own;
    if (own) for (const m of marks) { const by = own.forced(raceId, m.key); m.manual ||= by.size > 0; for (const r of m.rows) r.set = by.has(r.key); }
    return { raceId, raceName: s.race?.name ?? '', marks };
  }

  /** One click on the corrections card: stored for the race; the next tick (within a second) writes every graphic. */
  correct(a: CorrectionAction) {
    const v = this.correctionsView();
    if (!v.raceId) throw new Error('No race picked.');
    const all = this.config.corrections;
    if (a.action === 'set' && a.how === 'now') {
      // the race clock as the graphics have it (the delayed feed's now)
      const s = this.feed.snapshot();
      const start = Date.parse(s.race?.startTime ?? '');
      if (!Number.isFinite(start)) throw new Error('The race has no start time.');
      a = { ...a, seconds: Math.max(0, (s.now - start) / 1000) };
    }
    let next = correct(this.own ? Object.fromEntries(v.marks.filter((m) => m.manual).map((m) => [m.key, {}])) : all[v.raceId] ?? {}, v.marks, a);
    if (this.own) { // our own race: the time goes to the race itself, here stays only that the mark is by hand
      const start = Date.parse(this.feed.snapshot().race?.startTime ?? ''), off = next[a.mark] ?? {}, rows = v.marks.find((m) => m.key === a.mark)?.rows ?? [];
      if (a.action === 'auto') this.own.setTime(v.raceId, a.mark, null, null);
      if (a.action === 'clear') this.own.setTime(v.raceId, a.mark, a.boat, null);
      for (const k of new Set(Object.keys(off).map((x) => (x.startsWith(SET) ? x.slice(SET.length) : x)))) {
        const race = off[SET + k] ?? (rows.find((r) => r.key === k)?.raceS ?? NaN) * 1000;
        if (Number.isFinite(start + race)) this.own.setTime(v.raceId, a.mark, k, Math.round(start + race + (off[k] ?? 0)));
      }
      next = Object.fromEntries(Object.keys(next).map((k) => [k, {}]));
    }
    const rest = Object.fromEntries(Object.entries(all).filter(([k]) => k !== v.raceId));
    setTrackingConfig(this.ctx.db, { corrections: Object.keys(next).length ? { ...rest, [v.raceId]: next } : rest });
    // the boards show the new order at the next tick, not after the usual wait for a change of places to hold
    this.smoother.reset();
    return this.correctionsView();
  }

  /** this dashboard's own races, when the graphics show them */
  private get own() { return isOwnBase(this.config.base) && this.feed.snapshot().source === 'live' ? ownRaces : null; }
  /** the boats out of a race: from the race itself when it is our own, else as set here */
  private statusOf(raceId: string | undefined): Record<string, string> | null {
    if (!raceId) return null;
    return this.own ? this.own.status(raceId) : this.config.status[raceId] ?? null;
  }

  /** The boats of the race now and which of them are out of it (DNF, RET, OCS…): the tab's card. */
  statusView() {
    const s = this.feed.snapshot();
    const raceId = s.race?.id ?? '';
    const ctx = this.fieldContext(s);
    const set = this.statusOf(raceId) ?? {};
    return {
      raceId, raceName: s.race?.name ?? '', codes: BOAT_STATUS, own: !!this.own,
      boats: s.actors.map((a) => ({ actorId: a.id, name: a.name, code: ctx.teams.get(a.id)?.code || a.nationality, status: set[a.id] ?? '', penalty: (raceId && this.config.penalty[raceId]?.[a.id]) || 0 })),
    };
  }

  /** A boat put out of the race now, or back in (''): the boards show it at the next tick. */
  setStatus(actorId: string, code: string) {
    const s = this.feed.snapshot();
    const raceId = s.race?.id;
    if (!raceId) throw new Error('No race picked.');
    if (!s.actors.some((a) => a.id === actorId)) throw new Error('No such boat in this race.');
    if (code && !BOAT_STATUS.some((x) => x.code === code)) throw new Error(`Status: one of ${BOAT_STATUS.map((x) => x.code).join(', ')}, or none.`);
    if (this.own) { this.own.setStatus(raceId, actorId, code); this.smoother.reset(); return this.statusView(); }
    const all = this.config.status;
    const { [actorId]: _, ...others } = all[raceId] ?? {};
    const next = code ? { ...others, [actorId]: code } : others;
    const rest = Object.fromEntries(Object.entries(all).filter(([k]) => k !== raceId));
    setTrackingConfig(this.ctx.db, { status: Object.keys(next).length ? { ...rest, [raceId]: next } : rest });
    this.smoother.reset();
    return this.statusView();
  }

  /** Points off a boat's score in the race now (a late declaration: −1), or none (0): in the projections at once. */
  setPenalty(actorId: string, points: number) {
    const s = this.feed.snapshot();
    const raceId = s.race?.id;
    if (!raceId) throw new Error('No race picked.');
    if (!s.actors.some((a) => a.id === actorId)) throw new Error('No such boat in this race.');
    if (!Number.isFinite(points) || points > 0 || points < -10) throw new Error('Penalty: 0 to −10 points.');
    const all = this.config.penalty;
    const { [actorId]: _, ...others } = all[raceId] ?? {};
    const next = points ? { ...others, [actorId]: points } : others;
    const rest = Object.fromEntries(Object.entries(all).filter(([k]) => k !== raceId));
    setTrackingConfig(this.ctx.db, { penalty: Object.keys(next).length ? { ...rest, [raceId]: next } : rest });
    this.own?.penalty(raceId);
    return this.statusView();
  }

  /** The fields of a tracking title now (Show control sets them right before the title comes in). */
  fields(id: string) {
    const s = this.feed.snapshot();
    const ctx = { ...this.fieldContext(s), ...(this.marksKey ? { marksMark: this.marksKey } : {}) };
    return fieldsFor(id, s, this.shownBoard.rows.length ? { ...ctx, boardRows: this.shownBoard.rows } : ctx);
  }

  /** A title's fields for the HTML graphics; asking keeps the engine reading. */
  titleFields(id: string) { this.viewedAt = Date.now(); return this.fields(id); }
  private lag = NaN;
  /** The race as sheets for the HTML graphics (sheets.ts). Asking keeps the engine reading, with the switch OFF too. */
  sheets(): LiveSheet[] {
    this.viewedAt = Date.now();
    const s = this.feed.snapshot();
    const lag = Date.now() - this.clockNow();
    // held while it only trembles: a clock on air must not be set again every second
    if (!(Math.abs(lag - this.lag) < 300)) this.lag = lag;
    const ctx = this.last && this.last.s.race?.id === s.race?.id ? { ...this.fieldContext(s), wind: this.last.ctx.wind, boardRows: this.shownBoard.rows } : this.fieldContext(s);
    return trackingSheets(s, ctx, this.lag);
  }

  // ---------- dashboard data ----------

  private stageFleets(): (FleetRef & { setId: string })[] {
    const ev = activeEvent(this.ctx.db).id;
    const stage = currentStage(this.ctx.db, ev);
    const sets = stage ? [stage] : (listSets(this.ctx.db, ev) as { id: string }[]);
    return sets.flatMap((s) => getSetDetail(this.ctx.db, s.id).fleets.map((f) => ({ id: f.id, name: f.name, positions: f.positions, setId: s.id })));
  }
  /** every group of the event, in every stage */
  private eventFleets(): (FleetRef & { setId: string })[] {
    const sets = listSets(this.ctx.db, activeEvent(this.ctx.db).id) as { id: string }[];
    return sets.flatMap((s) => getSetDetail(this.ctx.db, s.id).fleets.map((f) => ({ id: f.id, name: f.name, positions: f.positions, setId: s.id })));
  }
  private groupTeams() {
    const fleetId = this.config.fleetId || (JSON.parse(getSetting(this.ctx.db, 'show.config') || '{}').fleetId ?? '');
    const f = this.stageFleets().find((x) => x.id === fleetId);
    const teams = new Map(listTeams(this.ctx).map((t) => [t.id, t]));
    return (f?.positions ?? []).filter((id): id is string => !!id).map((id) => teams.get(id)).filter((t): t is NonNullable<typeof t> => !!t);
  }

  private memo: { key: string; v: FieldContext } | null = null;
  fieldContext(s: FeedSnapshot): FieldContext {
    const c = this.config;
    const key = `${s.race?.id}|${s.actors.map((a) => a.id).join(',')}|${JSON.stringify(c)}|${(this.ctx.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n}`;
    if (this.memo?.key === key) return this.memo.v;
    const teams = listTeams(this.ctx);
    const flag = (t: (typeof teams)[number]) => { const a = (t.assets as any).flag_small ?? (t.assets as any).flag_big; return a ? a.vmixPath ?? a.storedPath ?? a.enteredPath ?? '' : ''; };
    const byActor = mapActors(s.actors, teams.map((t) => ({ id: t.id, code: t.code, name: t.name })), c.overrides);
    const info = new Map<string, TeamInfo>();
    for (const [actorId, teamId] of byActor) {
      const t = teams.find((x) => x.id === teamId)!;
      info.set(actorId, { teamId, code: t.code, name: t.name, flag: flag(t), ranking: (t as any).ranking ?? '' });
    }
    const fleets = this.stageFleets();
    // the group: picked here, else the one whose teams sail this race (in any stage of the event, this stage's groups
    // first: a race of an earlier stage played again is that stage's group, not the group of this stage that shares
    // the most teams with it), else the one picked in Show control
    const showFleet: string = JSON.parse(getSetting(this.ctx.db, 'show.config') || '{}').fleetId ?? '';
    const anyStage = [...fleets, ...this.eventFleets().filter((f) => !fleets.some((x) => x.id === f.id))];
    const fleet = (c.fleetId && anyStage.find((f) => f.id === c.fleetId))
      || (s.race && byActor.size ? pickFleet(s.race, [...byActor.values()], anyStage, (n) => groupLabel(n).replace(/^group\s+/i, '')) : null)
      || (showFleet && fleets.find((f) => f.id === showFleet)) || null;
    // its teams in the group's order: on the boards while GeoRacing has no boats
    const roster: TeamInfo[] = (fleet?.positions ?? []).filter((id): id is string => !!id).map((id) => teams.find((t) => t.id === id)).filter((t): t is NonNullable<typeof t> => !!t)
      .map((t) => ({ teamId: t.id, code: t.code, name: t.name, flag: flag(t), ranking: (t as any).ranking ?? '' }));
    let standing: FieldContext['standing'] = [];
    const low = fleet ? scoringOf(this.ctx.db, fleet.id) : 'places';
    if (fleet) {
      try { standing = getResults(this.ctx.db, fleet.id).rows.map((r) => ({ teamId: r.teamId, points: Number(String(pointsOf(r)).replace(',', '.')) || 0, races: r.races })); } catch { /* no results yet */ }
    }
    const raceNo = isOwnBase(c.base) && fleet && s.race ? (this.ctx.db.prepare('SELECT race_no FROM trk_races WHERE id = ? AND fleet_id = ?').get(Number(s.race.id), fleet.id) as { race_no: number } | undefined)?.race_no : undefined;
    const v: FieldContext = { raceNo, chartPath: (lines, marks) => positionChartPath(this.ctx, lines, marks), h2h: c.h2h, barPath: (code, pct) => progressBarPath(this.ctx, code, pct), piecePath: (name) => marksPiecePath(this.ctx, name), goPath: () => countdownGoPath(this.ctx), sponsorBar: (kind) => sponsorBarPath(this.ctx, kind, c.sponsors, c.sponsorScale), rowBg: (kind, code, last, solid) => rowGradientPath(this.ctx, kind, code, last, solid), barsOn: (id) => barsOn(c, id), roster, eventTitle: activeEvent(this.ctx.db).name, texts: { ...this.eventTexts(), ...c.texts }, teams: info, standing, pointsByPlace: c.doublePoints ? c.pointsByPlace.map((p) => p * 2) : c.pointsByPlace, low: low === 'places' ? undefined : low, groupLabel: fleet ? groupLabel(fleet.name) : '', staleAfterS: c.staleAfterS, projRace: c.projRace || undefined, status: this.statusOf(s.race?.id) ?? undefined, tackAngles: { up: c.tackUp, down: c.tackDown },
      knockout: { on: c.knockout, title: c.koTitle || knockoutTitle(fleet?.name), cut: c.cutAfter, finalist: c.finalist, labels: c.koLabels, medals: c.medals }, koPiece: (name) => knockoutPiecePath(this.ctx, name),
      penalty: new Map(Object.entries((s.race?.id && c.penalty[s.race.id]) || {}).map(([actor, p]) => [info.get(actor)?.teamId ?? '', p] as [string, number]).filter(([id, p]) => id && p)) };
    this.memo = { key, v };
    return v;
  }

  /** The 2D map of the race now (map.ts): the course, the boats and their tails, the wind used and the boats' angles. */
  mapView(tailS?: number) {
    // the map open counts as the tab open: the engine keeps reading GeoRacing (tick) while it is
    this.viewedAt = Date.now();
    const s = this.feed.snapshot();
    const c = this.config;
    const ctx = this.fieldContext(s);
    const wind = c.windMode === 'course' ? null : c.windMode === 'manual' ? c.windDir % 360 : this.autoWind.dir;
    const rows = this.shownBoard.rows.length ? this.shownBoard.rows : board(s, ctx);
    return trackingMap(s, rows, {
      wind, mode: c.windMode, auto: this.autoWind.dir == null ? null : Math.round(this.autoWind.dir), manual: c.windDir, tack: { up: c.tackUp, down: c.tackDown }, tailS,
      codeOf: (id, nat) => ctx.teams.get(id)?.code || nat,
    });
  }

  private viewedAt = 0;
  view() {
    this.viewedAt = Date.now();
    const s = this.feed.snapshot();
    const c = this.config;
    const ctx = this.fieldContext(s);
    return {
      config: c, hasToken: hasTrackingToken(this.ctx.db), stations: stations(),
      source: s.source, replay: this.replayInfo, clock: this.clock?.state() ?? null,
      now: s.now, clockOffsetS: Math.round(this.feed.clockOffset / 1000), phase: s.phase, race: s.race, races: s.races, dataAgeS: s.dataAgeS, lastError: s.lastError, requests: s.requests,
      // timing at mark: the course's marks to pick from, the one the board shows now and the one it would by itself
      marks: { choices: markChoices(s), shown: this.marksKey || autoMark(s, board(s, ctx)), auto: autoMark(s, board(s, this.shownBoard.rows.length ? { ...ctx, boardRows: this.shownBoard.rows } : ctx)) },
      // the wind the boards measure on: the mode, the one set by hand, the one the boats show (auto) and when it was last read
      wind: { mode: c.windMode, manual: c.windDir, auto: this.autoWind.dir == null ? null : Math.round(this.autoWind.dir), autoAgeS: this.autoWind.dir == null ? null : Math.round((s.now - this.autoWind.at) / 1000) },
      // the race the projected board is for: picked by hand, or the group's next race by its results (auto)
      projRace: { shown: projectedRace(ctx), auto: projectedRace({ ...ctx, projRace: 0 }) },
      group: ctx.groupLabel, koTitle: (ctx.knockout?.title || ctx.groupLabel).toUpperCase(), mapped: s.actors.map((a) => ({ actorId: a.id, name: a.name, nationality: a.nationality, team: ctx.teams.get(a.id)?.code ?? '' })),
      texts: Object.entries(TRACKING_TEXTS).map(([key, [dflt, label]]) => ({ key, dflt: this.eventTexts()[key] ?? dflt, label })),
      // each graphic's overlay channel and whether its rows are in the teams' gradients (null: a graphic without rows)
      graphics: TRACKING_GRAPHICS.map((g) => ({ ...g, overlay: overlayOf(c, g.id), bars: SMALL_BOARDS.includes(g.id) || LARGE_BOARDS.includes(g.id) ? barsOn(c, g.id) : null, fields: Object.fromEntries(this.lastFields.get(g.id) ?? fieldsFor(g.id, s, ctx) ?? []) })),
      push: this.lastPush,
      // for the TRACKING GFX tab: the groups of the stage and the teams (mapping by hand)
      groups: this.stageFleets().map((f) => ({ id: f.id, label: groupLabel(f.name) })),
      teams: listTeams(this.ctx).map((t) => ({ code: t.code, name: t.name })).filter((t) => t.code),
    };
  }
}
