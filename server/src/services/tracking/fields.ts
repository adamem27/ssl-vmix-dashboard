/**
 * Field maps of the TRACKING GFX titles (ssl_trk_*). The names are the contract with the GT titles: Show control
 * matches them loosely (case, spaces, GT's 15-character cut), so "POS 1.Text" also fills "pos1.Text".
 * Rows are numbered from 1 in race order; rows beyond the boats in the race are sent empty.
 */
import { alongCourse, courseDistance, legAxes, fmtClock, fmtGapMeters, fmtGapTime, leaderboard, marksTiming, projectedStanding, reorderByCourse, trackStats, BoardRow, TrackStats } from './calc.js';
import { FeedSnapshot, RaceHistory } from './feed.js';
import { distance, midpoint, LatLng } from './geo.js';

export const TRACKING_GRAPHICS = [
  { id: 'trk_countdown', label: 'Tracking: start counter', input: 'ssl_trk_countdown' },
  { id: 'trk_clock', label: 'Tracking: race clock', input: 'ssl_trk_clock' },
  { id: 'trk_leader', label: 'Tracking: distance to leader', input: 'ssl_trk_leader' },
  { id: 'trk_points', label: 'Tracking: distance + projected points', input: 'ssl_trk_leader_points' },
  { id: 'trk_projected', label: 'Tracking: projected results', input: 'ssl_trk_projected' },
  { id: 'trk_progress', label: 'Tracking: race progress', input: 'ssl_trk_progress' },
  { id: 'trk_h2h', label: 'Tracking: head to head', input: 'ssl_trk_h2h' },
  { id: 'trk_stats', label: 'Tracking: race stats', input: 'ssl_trk_stats' },
  { id: 'trk_chart', label: 'Tracking: position chart', input: 'ssl_trk_chart' },
  { id: 'trk_finish', label: 'Tracking: result + points', input: 'ssl_trk_finish' },
  { id: 'trk_marks', label: 'Tracking: timing at marks', input: 'ssl_trk_marks' },
  { id: 'trk_results', label: 'Tracking: race results', input: 'ssl_trk_results' },
] as const;
export type TrackingGraphicId = (typeof TRACKING_GRAPHICS)[number]['id'];

/** What the dashboard knows about the teams of the race. */
export interface TeamInfo { teamId: string; code: string; name: string; flag: string; ranking?: string }
export interface FieldContext {
  /** actor id → team */
  teams: Map<string, TeamInfo>;
  /** group standing before this race, best first (Results tab) */
  standing: { teamId: string; points: number; races?: string[] }[];
  pointsByPlace: number[];
  groupLabel: string;
  /** the picture of a team's progress bar filled to pct (images.ts); none in tests */
  barPath?: (code: string, pct: number) => string;
  /** the position chart's picture (images.ts); none in tests */
  chartPath?: (lines: { code: string; ranks: (number | null)[] }[], marks: number) => string;
  /** head to head: the two places compared (1 = leader) */
  h2h?: [number, number];
  /** the event as the titles' top line shows it, e.g. SSL GOLD CUP RIO 2026 */
  eventTitle?: string;
  rows?: number;
  staleAfterS?: number;
  /** the board as the engine shows it (refreshed every 2 s, places settled); none = worked out from the snapshot */
  boardRows?: BoardRow[];
}

type F = Map<string, string>;
const ROWS = 8;
/** race columns of the projected results board (R1…R4) */
const RACE_COLS = 4;
/** mark columns of the race results board (START, MARK 1, GATE 2, MARK 3) */
const MARK_COLS = 4;
const LEG_SLOTS = 4;

function teamOf(ctx: FieldContext, r: { actorId?: string; nationality: string; name: string }) {
  const t = r.actorId ? ctx.teams.get(r.actorId) : undefined;
  const byCode = t ?? [...ctx.teams.values()].find((x) => x.code === r.nationality);
  return { code: byCode?.code || r.nationality, name: (byCode?.name || r.name).toUpperCase(), flag: byCode?.flag ?? '', teamId: byCode?.teamId ?? '', ranking: byCode?.ranking ?? '' };
}

export function board(s: FeedSnapshot, ctx: FieldContext): BoardRow[] {
  if (ctx.boardRows) return ctx.boardRows; // the engine's board: refreshed every 2 s, places settled (BoardSmoother)
  return rawBoard(s, ctx);
}

/** The board right now: GeoRacing's rows, then, once racing and with the course known, ordered and spaced by
 * distance along the course (alongCourse: progress on the leg's axis, not straight-line distance). */
export function rawBoard(s: FeedSnapshot, ctx: Pick<FieldContext, 'staleAfterS'>): BoardRow[] {
  const rows = leaderboard({ ranks: s.ranks, live: s.live, actors: s.actors, startTime: s.race?.startTime, staleAfterS: ctx.staleAfterS, now: s.now });
  if (s.phase !== 'racing' && s.phase !== 'finished') return rows;
  const legs = legAxes(courseMarkPositions(s).map((m) => m.pos));
  if (!legs) return rows;
  const pos = new Map((s.live?.positions ?? []).filter((p) => p.type === 1 && (p.lat || p.lng)).map((p) => [p.id, p]));
  const along = new Map<string, number>();
  for (const r of rows) {
    const p = pos.get(r.actorId);
    if (!p || r.finished || r.stale) continue;
    along.set(r.actorId, alongCourse(legs, passedBy(s, r.startNumber), { lat: p.lat, lng: p.lng }));
  }
  return reorderByCourse(rows, along);
}

/** Race number from the GeoRacing race name ("Race 2 - Group A" → 2). */
export function raceNumber(name: string | undefined): number | null {
  const m = (name ?? '').match(/\brace\s*(\d+)/i);
  return m ? Number(m[1]) : null;
}

/** Course marks in order with a position: an element's own, else its live (type 2) position; a gate's midpoint. */
export function courseMarkPositions(s: FeedSnapshot): { id: string; name: string; role: string; pos: LatLng | null }[] {
  const live = new Map((s.live?.positions ?? []).filter((p) => p.type === 2).map((p) => [p.id, p]));
  return [...(s.course?.objects ?? [])].sort((a, b) => a.order - b.order).map((o) => {
    const pts = o.elements.map((e) => (e.lat != null && e.lng != null ? { lat: e.lat, lng: e.lng } : live.has(e.id) ? { lat: live.get(e.id)!.lat, lng: live.get(e.id)!.lng } : null))
      .filter((p): p is LatLng => !!p && (p.lat !== 0 || p.lng !== 0));
    return { id: o.id, name: o.name, role: o.role, pos: pts.length ? midpoint(pts) : null };
  });
}

/** How many split marks (start included) a boat has passed, by start number. */
function passedBy(s: FeedSnapshot, startNumber: string): number {
  return s.splits.filter((m) => m.splits.some((x) => x.startNumber === startNumber)).length;
}

/** The leader's leg (1…legs) and distance to the next mark in metres (null = unknown). */
export function legInfo(s: FeedSnapshot, rows: BoardRow[]) {
  const marks = courseMarkPositions(s);
  const legs = Math.max(0, marks.length - 1);
  const lead = rows.find((r) => !r.finished) ?? rows[0];
  if (!legs) return { leg: 0, legs: 0, toMark: null as number | null };
  if (!lead) return { leg: 1, legs, toMark: null };
  const passed = passedBy(s, lead.startNumber);
  if (lead.finished || passed >= marks.length) return { leg: legs, legs, toMark: null };
  const leg = Math.min(legs, Math.max(1, passed));
  const next = marks[Math.max(1, passed)];
  const p = s.live?.positions.find((x) => x.id === lead.actorId);
  const toMark = next?.pos && p && (p.lat || p.lng) ? distance({ lat: p.lat, lng: p.lng }, next.pos) : null;
  return { leg, legs, toMark };
}

const fmtMeters = (m: number) => (m >= 9950 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

function header(f: F, s: FeedSnapshot, ctx: FieldContext, rows?: BoardRow[]) {
  f.set('RACE.Text', (s.race?.name ?? '').toUpperCase());
  f.set('GROUP.Text', ctx.groupLabel.toUpperCase());
  // the design's "GROUP A · RACE 2 · LEG 1 2 3 4": the letter, the number, the legs done / now / to come
  f.set('GROUPNO.Text', ctx.groupLabel.replace(/^group\s*/i, '').toUpperCase());
  const no = raceNumber(s.race?.name);
  f.set('RACENO.Text', String(no ?? ''));
  f.set('RACETITLE.Text', no ? `Race ${no}` : s.race?.name ?? '');
  const li = legInfo(s, rows ?? board(s, ctx));
  // four leg places: the current leg bright (LEGON n), the others dim (LEGOFF n)
  for (let n = 1; n <= LEG_SLOTS; n++) {
    f.set(`LEGON ${n}.Text`, n === li.leg ? String(n) : '');
    f.set(`LEGOFF ${n}.Text`, n !== li.leg && n <= li.legs ? String(n) : '');
  }
  f.set('DTM.Text', li.toMark != null && s.phase === 'racing' ? fmtMeters(li.toMark) : '');
}

function blankRows(f: F, from: number, n: number, names: string[]) {
  for (let i = from; i <= n; i++) for (const k of names) f.set(`${k} ${i}.${/FLAG$|^BAR$/.test(k) ? 'Source' : 'Text'}`, '');
}
/** The "[24]" after a team code (the team's ranking in the dashboard). */
const rankTag = (r?: string) => (r && r.trim() ? `[${r.trim()}]` : '');

// General Sans advance widths (em), from the font embedded in the graphics PDF: bold for the codes (24 px),
// regular for the ranking (14 px). GT titles cannot move a field, so the ranking field starts where the code
// does and is pushed right with spaces to sit one space after the code, as in the design ("BRN [24]").
const BOLD: Record<string, number> = { A: 0.73, B: 0.647, C: 0.786, D: 0.727, E: 0.601, F: 0.568, G: 0.796, H: 0.763, I: 0.299, J: 0.624, K: 0.68, L: 0.568, M: 0.928, N: 0.765, O: 0.799, P: 0.652, Q: 0.799, R: 0.685, S: 0.663, T: 0.639, U: 0.734, V: 0.7, W: 0.97, X: 0.716, Y: 0.674, Z: 0.644 };
const REGULAR: Record<string, number> = { '[': 0.306, ']': 0.306, 0: 0.582, 1: 0.306, 2: 0.511, 3: 0.572, 4: 0.561, 5: 0.541, 6: 0.545, 7: 0.486, 8: 0.593, 9: 0.545 };
const SPACE = 0.209;
const CODE_PX = 24, RANK_PX = 14;
const textW = (t: string, w: Record<string, number>, px: number, dflt: number) => [...t].reduce((a, c) => a + (w[c] ?? dflt), 0) * px;
const spaces = (px: number) => ' '.repeat(Math.max(0, Math.round(px / (SPACE * RANK_PX))));
/** The ranking for the field that starts at the code's left edge: spaces up to one space after the code. */
export function rankAfter(code: string, ranking?: string) {
  const tag = rankTag(ranking);
  return tag ? spaces(textW(code.toUpperCase(), BOLD, CODE_PX, 0.7) + SPACE * RANK_PX) + tag : '';
}
/** Head to head, right side ("[8] IND"): the ranking field starts `span` px left of the code's right edge;
 * spaces after its left edge so that it ends one space before the code. */
export function rankBefore(code: string, ranking: string | undefined, span = 150) {
  const tag = rankTag(ranking);
  if (!tag) return '';
  return spaces(span - textW(code.toUpperCase(), BOLD, CODE_PX, 0.7) - SPACE * RANK_PX - textW(tag, REGULAR, RANK_PX, 0.55)) + tag;
}

/** Start counter: time left to the official start, as -04:59 (rounded up, so -00:00 is never shown before it). */
export function countdownFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  header(f, s, ctx);
  const start = Date.parse(s.race?.startTime ?? '');
  const left = Number.isFinite(start) ? (start - s.now) / 1000 : NaN;
  f.set('COUNTDOWN.Text', !Number.isFinite(left) ? '' : left > 0 ? `-${fmtClock(Math.ceil(left))}` : '00:00');
  return f;
}

/** Race clock (bottom right): RACE TIME from the start; before it the time to the start. */
export function clockFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  header(f, s, ctx);
  const start = Date.parse(s.race?.startTime ?? '');
  if (!Number.isFinite(start)) { f.set('CLOCK.Text', ''); f.set('STATUS.Text', 'RACE TIME'); return f; }
  const left = (start - s.now) / 1000;
  // a finished race stops at the winner's time
  const winner = s.phase === 'finished' ? board(s, ctx).find((r) => r.finished && r.raceTimeS != null) : undefined;
  f.set('CLOCK.Text', left > 0 ? `-${fmtClock(Math.ceil(left))}` : fmtClock(winner?.raceTimeS ?? Math.floor(-left)));
  f.set('STATUS.Text', left > 0 ? 'START IN' : 'RACE TIME');
  return f;
}

/** Distance to leader (and, with `points`, the projected group standing). */
export function leaderFields(s: FeedSnapshot, ctx: FieldContext, withPoints = false): F {
  const f: F = new Map();
  const n = ctx.rows ?? ROWS;
  const rows = board(s, ctx);
  header(f, s, ctx, rows);
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, r);
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.position));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    f.set(`RANK ${k}.Text`, rankAfter(t.code, t.ranking));
    f.set(`FLAG ${k}.Source`, t.flag);
    let gap: string;
    if (r.finished) gap = i === 0 || r.gapToWinnerS == null ? (r.raceTimeS != null ? fmtClock(r.raceTimeS) : 'FINISHED') : fmtGapTime(r.gapToWinnerS);
    else if (r.stale) gap = 'NO DATA';
    else gap = i === 0 ? 'LEADER' : fmtGapMeters(r.gapMeters);
    f.set(`GAP ${k}.Text`, gap);
    f.set(`SPEED ${k}.Text`, r.finished || r.stale ? '' : `${r.speedKn.toFixed(1)} KN`);
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'RANK', 'FLAG', 'GAP', 'SPEED']);
  if (withPoints) {
    const order = rows.map((r) => teamOf(ctx, r).teamId).filter(Boolean);
    const proj = projectedStanding(ctx.standing, order, ctx.pointsByPlace);
    const info = new Map([...ctx.teams.values()].map((t) => [t.teamId, t]));
    const races = new Map(ctx.standing.map((x) => [x.teamId, x.races ?? []]));
    const raceNo = raceNumber(s.race?.name);
    // the side column of the distance board: each boat's projected group points, on its own row
    const projOf = new Map(proj.map((p) => [p.teamId, p.projected]));
    rows.slice(0, n).forEach((r, i) => { const id = teamOf(ctx, r).teamId; f.set(`TOT ${i + 1}.Text`, id && projOf.has(id) ? String(projOf.get(id)) : ''); });
    blankRows(f, rows.length + 1, n, ['TOT']);
    // the projected results board: group standing with this race's points counted, R1…R4 and Pts
    proj.slice(0, n).forEach((p, i) => {
      const t = info.get(p.teamId);
      const k = i + 1;
      f.set(`PPOS ${k}.Text`, String(p.position));
      f.set(`PTEAM ${k}.Text`, (t?.name ?? '').toUpperCase());
      f.set(`PCODE ${k}.Text`, t?.code ?? '');
      f.set(`PRANK ${k}.Text`, rankAfter(t?.code ?? "", t?.ranking));
      f.set(`PFLAG ${k}.Source`, t?.flag ?? '');
      f.set(`PTS ${k}.Text`, String(p.points));
      f.set(`PROJ ${k}.Text`, String(p.projected));
      f.set(`MOVE ${k}.Text`, p.move > 0 ? `▲${p.move}` : p.move < 0 ? `▼${-p.move}` : '–');
      // the last column (the light pill) is the race being sailed, the ones before it the races before
      const past = races.get(p.teamId) ?? [];
      for (let j = 1; j <= RACE_COLS; j++) {
        const race = (raceNo ?? past.length + 1) - (RACE_COLS - j);
        f.set(`R${j} ${k}.Text`, j === RACE_COLS ? String(p.projected - p.points) : race >= 1 ? String(past[race - 1] ?? '') : '');
      }
    });
    blankRows(f, proj.length + 1, n, ['PPOS', 'PTEAM', 'PCODE', 'PRANK', 'PFLAG', 'PTS', 'PROJ', 'MOVE', ...Array.from({ length: RACE_COLS }, (_, j) => `R${j + 1}`)]);
    const now = raceNo ?? (ctx.standing[0]?.races?.length ?? 0) + 1;
    for (let j = 1; j <= RACE_COLS; j++) { const race = now - (RACE_COLS - j); f.set(`RH ${j}.Text`, race >= 1 ? `R${race}` : ''); }
  }
  return f;
}

/** Timing at the last mark the leader passed. */
export function marksFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  header(f, s, ctx);
  const n = ctx.rows ?? ROWS;
  const m = marksTiming(s.splits);
  f.set('MARK.Text', m ? m.markName.toUpperCase() : '');
  f.set('SPLIT.Text', m ? `SPLIT AT ${m.markName.toUpperCase()}` : '');
  f.set('MARKNO.Text', m ? `${m.index}/${m.count}` : '');
  const rows = m?.rows ?? [];
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, { nationality: r.nationality, name: r.name });
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.rank));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    f.set(`RANK ${k}.Text`, rankAfter(t.code, t.ranking));
    f.set(`FLAG ${k}.Source`, t.flag);
    f.set(`TIME ${k}.Text`, r.label);
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'RANK', 'FLAG', 'TIME']);
  return f;
}

/** Race results with times: finished boats in finish order, race time and gap to the winner. */
export function resultsFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  header(f, s, ctx);
  const n = ctx.rows ?? ROWS;
  const rows = board(s, ctx).filter((r) => r.finished);
  // columns START, MARK 1, GATE 2, MARK 3 (every split mark but the finish), then FINISH = race time
  const cols = s.splits.filter((m) => m.role !== 'finish').slice(0, MARK_COLS);
  const start = Date.parse(s.race?.startTime ?? '');
  for (let j = 1; j <= MARK_COLS; j++) f.set(`MK${j}.Text`, (cols[j - 1]?.name ?? '').toUpperCase());
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, r);
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.position));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    f.set(`RANK ${k}.Text`, rankTag(t.ranking));
    f.set(`FLAG ${k}.Source`, t.flag);
    f.set(`TIME ${k}.Text`, r.raceTimeS != null ? fmtClock(r.raceTimeS) : '');
    f.set(`GAP ${k}.Text`, i === 0 || r.gapToWinnerS == null ? '' : fmtGapTime(r.gapToWinnerS));
    for (let j = 1; j <= MARK_COLS; j++) {
      const sp = cols[j - 1]?.splits.find((x) => x.startNumber === r.startNumber);
      const at = sp ? Date.parse(sp.time) : NaN;
      f.set(`T${j} ${k}.Text`, Number.isFinite(at) && Number.isFinite(start) ? fmtClock(Math.max(0, Math.round((at - start) / 1000))) : '');
    }
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'RANK', 'FLAG', 'TIME', 'GAP', ...Array.from({ length: MARK_COLS }, (_, j) => `T${j + 1}`)]);
  return f;
}

/**
 * How far round the course a boat is, 0–1, with every leg the same share (the bar's S · M1 · G · M2 · F are evenly
 * spaced, as in the design): legs done plus how much of the current leg is behind it (by distance to the next mark).
 */
export function progressOf(s: FeedSnapshot, r: BoardRow, marks = courseMarkPositions(s)): number {
  const legs = marks.length - 1;
  if (r.finished) return 1;
  if (legs < 1) return 0;
  const passed = passedBy(s, r.startNumber);
  if (passed <= 0) return 0;
  if (passed >= marks.length) return 1;
  const prev = marks[passed - 1].pos, next = marks[passed].pos;
  const p = s.live?.positions.find((x) => x.id === r.actorId);
  // the share of the whole course sailed, by length (a short reach weighs less than a long beat); the next mark
  // is reached only when the boat rounds it
  const all = legAxes(marks.map((m) => m.pos));
  if (all && p && (p.lat || p.lng)) {
    const total = all.at(-1)!.before + all.at(-1)!.len;
    const leg = all[passed - 1];
    if (total > 0) return Math.min(leg.before + leg.len * 0.98, alongCourse(all, passed, { lat: p.lat, lng: p.lng })) / total;
  }
  let inLeg = 0;
  if (prev && next && p && (p.lat || p.lng)) {
    // how far along the leg's axis (as on the board), not how near the mark in a straight line
    const leg = legAxes([prev, next]);
    if (leg && leg[0].len > 0) inLeg = Math.max(0, Math.min(0.98, alongCourse(leg, 1, { lat: p.lat, lng: p.lng }) / leg[0].len));
  }
  return Math.min(1, (passed - 1 + inLeg) / legs);
}

/** Race progress: the boats in race order, each with a bar filled as far as it has come round the course. */
export function progressFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  const rows = board(s, ctx);
  header(f, s, ctx, rows);
  const n = ctx.rows ?? ROWS;
  const marks = courseMarkPositions(s);
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, r);
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.position));
    f.set(`CODE ${k}.Text`, t.code);
    f.set(`RANK ${k}.Text`, rankAfter(t.code, t.ranking));
    f.set(`FLAG ${k}.Source`, t.flag);
    const pct = Math.round(progressOf(s, r, marks) * 100);
    f.set(`PCT ${k}.Text`, `${pct}%`);
    f.set(`BAR ${k}.Source`, ctx.barPath ? ctx.barPath(t.code, pct) : '');
  });
  blankRows(f, rows.length + 1, n, ['POS', 'CODE', 'RANK', 'FLAG', 'PCT', 'BAR']);
  return f;
}

/** Head to head: two boats (by place) and the distance between them; time apart once both have finished. */
export function h2hFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  const rows = board(s, ctx);
  const [pa, pb] = ctx.h2h ?? [1, 2];
  const a = rows[pa - 1], b = rows[pb - 1];
  for (const [side, r] of [['A', a], ['B', b]] as const) {
    const t = r ? teamOf(ctx, r) : null;
    f.set(`CODE ${side}.Text`, t?.code ?? '');
    f.set(`RANK ${side}.Text`, t ? (side === 'A' ? rankAfter(t.code, t.ranking) : rankBefore(t.code, t.ranking)) : '');
    f.set(`FLAG ${side}.Source`, t?.flag ?? '');
    f.set(`POS ${side}.Text`, r ? String(r.position) : '');
  }
  let gap = '';
  if (a && b) {
    if (a.finished && b.finished && a.raceTimeS != null && b.raceTimeS != null) gap = fmtGapTime(Math.abs(b.raceTimeS - a.raceTimeS)).replace(/^\+/, '');
    else if (!a.stale && !b.stale && !a.finished && !b.finished) gap = fmtMeters(Math.abs(a.distance - b.distance));
  }
  f.set('GAP.Text', gap);
  return f;
}

// the tracks are long by the end of a race: their statistics are worked out again every 5 s of race time at most
const statsCache = new WeakMap<RaceHistory, { at: number; v: Map<string, TrackStats> }>();
function boatStats(s: FeedSnapshot): Map<string, TrackStats> {
  const h = s.history;
  if (!h) return new Map();
  const c = statsCache.get(h);
  if (c && Math.abs(s.now - c.at) < 5000) return c.v;
  const from = Date.parse(s.race?.startTime ?? '');
  const v = new Map([...h.tracks].map(([id, pts]) => [id, trackStats(pts, { from: Number.isFinite(from) ? from : undefined })]));
  statsCache.set(h, { at: s.now, v });
  return v;
}

/**
 * Race stats (no speeds): manoeuvres (tacks and gybes), time in the lead, places gained since the start line, course
 * efficiency (distance made good round the course ÷ distance sailed) and distance sailed. Built from the live
 * frames the dashboard has seen since the start: with the module off for a while, those minutes are missing.
 */
export function statsFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  const rows = board(s, ctx);
  header(f, s, ctx, rows);
  const n = ctx.rows ?? ROWS;
  f.set('TITLE.Text', 'RACE STATS');
  ['MANOEUVRES', 'IN LEAD', 'GAINED', 'EFFICIENCY'].forEach((h, j) => f.set(`MK${j + 1}.Text`, h));
  f.set('H5.Text', 'SAILED');
  const stats = boatStats(s);
  const marks = courseMarkPositions(s);
  const startMark = s.splits.find((m) => m.role === 'start');
  const okMarks = marks.every((m) => m.pos) ? marks.map((m) => ({ id: m.id, name: m.name, role: m.role, pos: m.pos! })) : null;
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, r);
    const k = i + 1;
    const st = stats.get(r.actorId);
    f.set(`POS ${k}.Text`, String(r.position));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    f.set(`RANK ${k}.Text`, rankTag(t.ranking));
    f.set(`FLAG ${k}.Source`, t.flag);
    f.set(`T1 ${k}.Text`, st ? String(st.maneuvers) : '');
    const lead = s.history?.leadMs.get(r.actorId) ?? 0;
    f.set(`T2 ${k}.Text`, lead >= 1000 ? fmtClock(Math.round(lead / 1000)) : '–');
    const atStart = startMark?.splits.find((x) => x.startNumber === r.startNumber)?.rank;
    const gained = atStart ? atStart - r.position : null;
    f.set(`T3 ${k}.Text`, gained == null ? '' : gained > 0 ? `+${gained}` : String(gained));
    // distance made good round the course: legs done, plus how far along the current one
    let eff = '';
    const p = s.live?.positions.find((x) => x.id === r.actorId);
    if (st && st.distanceM > 200 && okMarks && p && (p.lat || p.lng)) {
      const passed = s.splits.filter((m) => m.splits.some((x) => x.startNumber === r.startNumber)).length;
      const good = courseDistance(okMarks, passed, { lat: p.lat, lng: p.lng });
      if (good > 0) eff = `${Math.min(100, Math.round((good / st.distanceM) * 100))}%`;
    }
    f.set(`T4 ${k}.Text`, eff);
    f.set(`TIME ${k}.Text`, st && st.distanceM > 0 ? `${(st.distanceM / 1000).toFixed(2)} km` : '');
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'RANK', 'FLAG', 'T1', 'T2', 'T3', 'T4', 'TIME']);
  // the same numbers for a lower third or the commentators: lead changes over the race
  f.set('LEADCHANGES.Text', String(s.history?.leadChanges ?? 0));
  return f;
}

/** Position chart: each boat's place at every mark it has passed (S, M1, G2, M3, F), boats in race order. */
export function chartFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  const rows = board(s, ctx);
  header(f, s, ctx, rows);
  f.set('TITLE.Text', 'POSITIONS');
  const n = Math.min(ctx.rows ?? ROWS, 4);
  const marks = s.splits.length || courseMarkPositions(s).length;
  const lines: { code: string; ranks: (number | null)[] }[] = [];
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, r);
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.position));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    f.set(`RANK ${k}.Text`, rankTag(t.ranking));
    f.set(`FLAG ${k}.Source`, t.flag);
    lines.push({ code: t.code, ranks: s.splits.map((m) => m.splits.find((x) => x.startNumber === r.startNumber)?.rank ?? null) });
  });
  blankRows(f, rows.length + 1, 4, ['POS', 'TEAM', 'CODE', 'RANK', 'FLAG']);
  f.set('CHART.Source', ctx.chartPath && lines.some((l) => l.ranks.some((x) => x)) ? ctx.chartPath(lines, marks) : '');
  return f;
}

/** Race result with the winner's time, the others' gaps and each boat's race points (double points included). */
export function finishFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  const rows = board(s, ctx).filter((r) => r.finished);
  header(f, s, ctx, rows);
  const n = ctx.rows ?? ROWS;
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, r);
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.position));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    f.set(`RANK ${k}.Text`, rankTag(t.ranking));
    f.set(`FLAG ${k}.Source`, t.flag);
    f.set(`TIME ${k}.Text`, i === 0 ? (r.raceTimeS != null ? fmtClock(r.raceTimeS) : '') : r.gapToWinnerS != null ? fmtGapTime(r.gapToWinnerS) : '');
    const pts = ctx.pointsByPlace[r.position - 1];
    f.set(`PTS ${k}.Text`, pts != null ? String(pts) : '');
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'RANK', 'FLAG', 'TIME', 'PTS']);
  return f;
}

export function fieldsFor(id: string, s: FeedSnapshot, ctx: FieldContext): F | null {
  switch (id) {
    case 'trk_countdown': return countdownFields(s, ctx);
    case 'trk_clock': return clockFields(s, ctx);
    case 'trk_leader': return leaderFields(s, ctx, true); // with TOT n: the points bar folded behind the board
    case 'trk_points': return leaderFields(s, ctx, true);
    case 'trk_projected': return leaderFields(s, ctx, true);
    case 'trk_progress': return progressFields(s, ctx);
    case 'trk_h2h': return h2hFields(s, ctx);
    case 'trk_stats': return statsFields(s, ctx);
    case 'trk_chart': return chartFields(s, ctx);
    case 'trk_finish': return finishFields(s, ctx);
    case 'trk_marks': return marksFields(s, ctx);
    case 'trk_results': return resultsFields(s, ctx);
  }
  return null;
}
