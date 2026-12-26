/**
 * Field maps of the TRACKING GFX titles (ssl_trk_*). The names are the contract with the GT titles: Show control
 * matches them loosely (case, spaces, GT's 15-character cut), so "POS 1.Text" also fills "pos1.Text".
 * Rows are numbered from 1 in race order; rows beyond the boats in the race are sent empty.
 */
import { alongCourse, courseDistance, estimateWind, legAxes, legBearing, recentCog, sailingDistance, windLegs, fmtClock, fmtGapMeters, fmtGapTime, leaderboard, marksTiming, projectedStanding, reorderByCourse, trackStats, withStatus, BoardRow, ProjectedRow, TackAngles, TrackStats } from './calc.js';
import { FeedSnapshot, RaceHistory } from './feed.js';
import { distance, midpoint, LatLng } from './geo.js';
import type { GrCourseObject } from './parse.js';

export const TRACKING_GRAPHICS = [
  { id: 'trk_countdown', label: 'Tracking: start counter', input: 'ssl_trk_countdown' },
  { id: 'trk_clock', label: 'Tracking: race clock', input: 'ssl_trk_clock' },
  { id: 'trk_leader', label: 'Tracking: distance to leader', input: 'ssl_trk_leader' },
  { id: 'trk_names', label: 'Tracking: names → distance', input: 'ssl_trk_leader_names' },
  { id: 'trk_points', label: 'Tracking: distance + projected points', input: 'ssl_trk_leader_points' },
  { id: 'trk_projected', label: 'Tracking: group projected', input: 'ssl_trk_projected' },
  { id: 'trk_progress', label: 'Tracking: race progress', input: 'ssl_trk_progress' },
  { id: 'trk_h2h', label: 'Tracking: head to head', input: 'ssl_trk_h2h' },
  { id: 'trk_stats', label: 'Tracking: race stats', input: 'ssl_trk_stats' },
  { id: 'trk_chart', label: 'Tracking: position chart', input: 'ssl_trk_chart' },
  { id: 'trk_finish', label: 'Tracking: result + points', input: 'ssl_trk_finish' },
  { id: 'trk_marks', label: 'Tracking: timing at marks', input: 'ssl_trk_marks' },
  { id: 'trk_marks_points', label: 'Tracking: timing at mark + projected points', input: 'ssl_trk_marks_points' },
  { id: 'trk_points_q', label: 'Tracking: points + qualified (SF)', input: 'ssl_trk_points_qualified' },
  { id: 'trk_results', label: 'Tracking: detailed results', input: 'ssl_trk_results' },
] as const;
export type TrackingGraphicId = (typeof TRACKING_GRAPHICS)[number]['id'];

/**
 * The fixed words of the titles (headers, labels, column heads), editable in the TRACKING GFX tab: key → default,
 * where it shows. The dashboard writes them into every title that has the field, so one change reaches every board.
 */
export const TRACKING_TEXTS = {
  header: ['SSL GOLD CUP RIO 2026', 'Header: the top line of the boards, start counter and chart'],
  headerBig: ['SSL GOLD CUP 2026', 'Header of the large boards (result, results, stats, chart small line): empty = the header above'],
  location: ['RIO DE JANEIRO, BRAZIL', 'Place, after the header on the large boards'],
  group: ['GROUP', 'GROUP (boards, start counter)'],
  race: ['RACE', 'RACE (boards, start counter; "Race 2" on the large boards)'],
  leg: ['LEG', 'LEG (boards)'],
  start: ['START', 'START (start counter)'],
  startIn: ['START IN', 'START IN (race clock before the start)'],
  raceTime: ['RACE TIME', 'RACE TIME (race clock)'],
  distanceToMark: ['DISTANCE TO MARK', 'DISTANCE TO MARK (distance board)'],
  projected: ['PROJECTED RESULTS', 'PROJECTED RESULTS (projected board)'],
  pts: ['Pts', 'Pts (projected board)'],
  splitAt: ['SPLIT AT', 'SPLIT AT (timing at marks)'],
  progress: ['RACE PROGRESS', 'RACE PROGRESS (progress panel)'],
  time: ['Time', 'Time (result + points)'],
  points: ['Points', 'Points (result + points)'],
  finish: ['FINISH', 'FINISH (race results)'],
  stats: ['RACE STATS', 'RACE STATS (race stats title)'],
  manoeuvres: ['MANOEUVRES', 'MANOEUVRES (race stats column)'],
  inLead: ['IN LEAD', 'IN LEAD (race stats column)'],
  gained: ['GAINED', 'GAINED (race stats column)'],
  efficiency: ['EFFICIENCY', 'EFFICIENCY (race stats column)'],
  sailed: ['SAILED', 'SAILED (race stats column)'],
  finalist: ['FINALIST', 'FINALIST (label beside the top places of a knockout race)'],
  grandFinal: ['GRAND FINAL', 'GRAND FINAL (race result of a knockout race: the places that go on)'],
  petitFinal: ['PETIT FINAL', 'PETIT FINAL (race result of a knockout race: the other places)'],
} as const satisfies Record<string, readonly [string, string]>;
export type TextKey = keyof typeof TRACKING_TEXTS;
/** A text of the titles: as set in the tab, else its default. */
export const txt = (ctx: Pick<FieldContext, 'texts'>, k: TextKey): string => ctx.texts?.[k] ?? TRACKING_TEXTS[k][0];
const bigHeader = (ctx: FieldContext) => txt(ctx, 'headerBig') || txt(ctx, 'header');

/** What the dashboard knows about the teams of the race. */
export interface TeamInfo { teamId: string; code: string; name: string; flag: string; ranking?: string }
export interface FieldContext {
  /** actor id → team */
  teams: Map<string, TeamInfo>;
  /** group standing before this race, best first (Results tab) */
  standing: { teamId: string; points: number; races?: string[] }[];
  pointsByPlace: number[];
  /** the event counts low points (racing/formats.ts): the place is the score, the fewest win */
  low?: 'rrs' | 'tp52';
  groupLabel: string;
  /** the picture of a team's progress bar filled to pct (images.ts); none in tests */
  barPath?: (code: string, pct: number) => string;
  /** the group's teams from the dashboard, in its order: the boards show them while GeoRacing has no boats */
  roster?: TeamInfo[];
  /** a row of a large board in the team's gradient (rowGradients.ts); none in tests */
  rowBg?: (kind: 'finish' | 'results' | 'chart' | 'small' | 'proj1' | 'proj2' | 'proj3' | 'proj4', code: string, last?: boolean, solid?: boolean) => string;
  /** whether a graphic has its rows in the teams' gradients (TRACKING GFX: per graphic); none = all of them */
  barsOn?: (id: string) => boolean;
  /** the long sponsor bar's picture with the logos set in the tab (sponsors.ts); none in tests */
  sponsorBar?: (kind: 'wide' | 'narrow' | 'full') => string;
  /** a piece of the split times board's background (images.ts marksPiecePath: strip1–4, cap); none in tests */
  piecePath?: (name: string) => string;
  /** the start counter's green time pill, shown from the start (images.ts countdownGoPath); none in tests */
  goPath?: () => string;
  /** timing at mark: the mark shown (markChoices key); none = the leader's mark now (autoMark) */
  marksMark?: string;
  /** the position chart's picture (images.ts); none in tests */
  chartPath?: (lines: { code: string; ranks: (number | null)[] }[], marks: number) => string;
  /** head to head: the two places compared (1 = leader) */
  h2h?: [number, number];
  /** the event as the titles' top line shows it, e.g. SSL GOLD CUP RIO 2026 */
  eventTitle?: string;
  /** the fixed words of the titles as set in the TRACKING GFX tab (TRACKING_TEXTS keys); missing = the default */
  texts?: Partial<Record<TextKey, string>>;
  rows?: number;
  /** the race the projected board is for (the panel's pick); none = the group's next race (groupRaceNow) */
  projRace?: number;
  /** the number of the race on the graphics in its group, when it is this dashboard's own race: known, not guessed from the results */
  raceNo?: number;
  /** boats out of this race, set by hand: actor id → DNF, RET, OCS… (calc.ts BOAT_STATUS) */
  status?: Record<string, string>;
  /** the boats' angles off the wind (upwind) and off dead downwind, degrees, as set in the tab; none = 42 / 35 */
  tackAngles?: TackAngles;
  /** points off in this race by team id (late declaration…), counted once the race is under way */
  penalty?: Map<string, number>;
  staleAfterS?: number;
  /** where the wind blows from (degrees): the board measures beats and runs on the wind axis (windLegs); none = mark to mark */
  wind?: number | null;
  /** the board as the engine shows it (refreshed every 2 s, places settled); none = worked out from the snapshot */
  boardRows?: BoardRow[];
  /** a knockout race (semifinals…) and the cut line between places (knockoutFields); none = a group race, no line */
  knockout?: Knockout;
  /** a piece of the knockout additions (images.ts knockoutPiecePath: cut and glow lines, FINALIST tab, final pills) */
  koPiece?: (name: string) => string;
}

/**
 * A knockout race (Adam, 12 Dec: one semifinal race per group, the top two go to the grand final, no points).
 * `on`: the header shows the race's title alone (SEMIFINAL A, no RACE n), the result has GRAND FINAL / PETIT FINAL
 * in place of points; `title` as shown ('' = from the group's name, knockoutTitle); `cut`: a white line under that
 * place on the boards (0 = none, also in group races); `finalist`: the FINALIST tab beside the places above the line
 * (the top two without one), set by Show control's FINALIST key.
 */
export interface Knockout {
  on: boolean; title: string; cut: number; finalist: boolean;
  /** the result's GRAND FINAL / PETIT FINAL pills (none in the finals themselves); missing = shown */
  labels?: boolean;
  /** gold, silver and bronze under the place numbers of the first three home (the grand final, Adam 13 Dec) */
  medals?: boolean;
}

const KO_NAME = /^(SF|QF|EF|F)\s*[-_.]?\s*([A-Z]{1,2}\d?)?$/i;
const KO_WORD: Record<string, string> = { SF: 'SEMIFINAL', QF: 'QUARTERFINAL', EF: 'ELIMINATION FINAL', F: 'FINAL' };
/** The title of a knockout race from its group's name: SF A → SEMIFINAL A, QF B → QUARTERFINAL B; others as named. */
export function knockoutTitle(name: string | null | undefined): string {
  const n = (name ?? '').trim();
  const m = KO_NAME.exec(n);
  return m ? [KO_WORD[m[1].toUpperCase()], (m[2] ?? '').toUpperCase()].filter(Boolean).join(' ') : n.toUpperCase();
}

type F = Map<string, string>;
const ROWS = 8;
/** race columns of the projected results board (R1…R4) */
const RACE_COLS = 4;
/** the group's places that go to the semifinals (POINTS + QUALIFIED: SF beside their points) */
const SF_PLACES = 2;

/** The projected board's race columns for the race being sailed: 1–4 (from race 5 on the last four). */
/** the projected board's race columns: the races so far, 2 at least (no 1-race title: Adam, 8 Dec), 4 at most */
export const projectedCols = (raceNo: number) => Math.min(RACE_COLS, Math.max(2, Math.round(raceNo) || 1));
/**
 * The race the group is sailing now, counted in the group's own races (Adam, 9 Dec: the projected board follows the
 * races this group has finished, not GeoRacing's race name, which counts the event's races): one after the last race
 * with any result in the group's results (their columns run on empty to the number of races set up).
 */
export function groupRaceNow(standing: { races?: string[] }[]): number {
  let done = 0;
  for (const t of standing) (t.races ?? []).forEach((v, i) => { if (String(v ?? '').trim()) done = Math.max(done, i + 1); });
  return done + 1;
}

/** The race the projected board is for: the one picked in the panel, else the race itself (once its result is stored it must not count again as the next one), else the group's next race (groupRaceNow). */
export function projectedRace(ctx: Pick<FieldContext, 'standing' | 'projRace' | 'raceNo'>): number {
  return ctx.projRace && ctx.projRace >= 1 ? Math.round(ctx.projRace) : ctx.raceNo || groupRaceNow(ctx.standing);
}

/**
 * The group standing before race `race`: the points of races 1…race-1 from the group's results, best first (the
 * results' order on a tie). While no later race has a result it is the group's points as the Results tab has them
 * (points typed there by hand count); a race shown again after later results were entered counts only those before it.
 */
export function standingBefore<T extends { teamId: string; points: number; races?: string[] }>(standing: T[], race: number): (T & { scores: number[] })[] {
  const later = standing.some((t) => (t.races ?? []).some((v, i) => i >= race - 1 && String(v ?? '').trim() !== ''));
  const num = (v: string) => { const x = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? x : 0; };
  // each team's scores of the races before this one (ties: RRS A8, calc.ts tieA8)
  const withScores = standing.map((t) => ({ ...t, scores: (t.races ?? []).slice(0, Math.max(0, race - 1)).map(num) }));
  const rows = later ? withScores.map((t) => ({ ...t, points: Math.round(t.scores.reduce((a, v) => a + v, 0) * 100) / 100 })) : withScores;
  return rows.map((t, i) => ({ t, i })).sort((a, b) => b.t.points - a.t.points || a.i - b.i).map((x) => x.t);
}

type Base = { teamId: string; points: number; races?: string[] }[];
/** Low points of a boat out of the race while it is on: as DNF (racing/formats.ts lowPoints). */
const lowOut = (kind: 'rrs' | 'tp52', racing: number, entries: number) => (kind === 'tp52' ? racing + 2 : entries + 1);
/**
 * The standing if race `race` ended in this order. Low points are counted with the sign turned, so the same rules (and the
 * same tie break) put the fewest points first.
 */
export function projectRace(ctx: FieldContext, base: Base, race: number, order: string[]): ReturnType<typeof projectedStanding> {
  if (!ctx.low) return projectedStanding(standingBefore(base, race), order, ctx.pointsByPlace, ctx.penalty);
  const turn = (v: string) => { const x = Number(String(v ?? '').replace(',', '.')); return String(v ?? '').trim() && Number.isFinite(x) ? String(-x) : ''; };
  const entries = new Set([...base.map((t) => t.teamId), ...order]).size, extra = new Map(ctx.penalty);
  for (const t of base) if (!order.includes(t.teamId)) extra.set(t.teamId, (extra.get(t.teamId) ?? 0) - lowOut(ctx.low, order.length, entries));
  const rows = projectedStanding(standingBefore(base.map((t) => ({ ...t, points: -t.points, races: t.races?.map(turn) })), race), order, order.map((_, i) => -(i + 1)), extra);
  return rows.map((r) => ({ ...r, points: 0 - r.points, racePoints: 0 - r.racePoints, projected: 0 - r.projected }));
}

/** the fields that belong to the projected results board (written again for each title width) */
const PROJ_KEY = /^(?:(?:PPOS|PTEAM|PCODE|PRANKH?|PFLAG|PROWBG|PTS|PROJ|MOVE|R\d|RH) \d+\.|~PROWBG4 |PCOLS\.)/;

/**
 * The fields for the projected board title with `k` race columns (ssl_trk_projected_k): the board for its own race
 * (race k: k-1 sailed before it; Adam, 9 Dec), from the ~V<k> keys; without them the board as it is.
 */
export function projectedVersion(f: Map<string, string>, k: number): Map<string, string> {
  const pre = `~V${k} `;
  const own = [...f].filter(([key]) => key.startsWith(pre));
  if (!own.length) return f;
  const out = new Map([...f].filter(([key]) => !key.startsWith('~V') && !PROJ_KEY.test(key)));
  for (const [key, v] of own) out.set(key.slice(pre.length), v);
  return out;
}

/**
 * The projected board's fields for the 4-race title (ssl_trk_projected) while fewer races were sailed: the columns
 * moved right, so the race being sailed stays on its light pill (R4) and the ones before it come before it.
 */
export function projectedAs4(f: Map<string, string>): Map<string, string> {
  const cols = Number(f.get('PCOLS.Text') ?? RACE_COLS);
  // the rows' bars as wide as the 4-column title (~PROWBG4 k: the same team's bar for it, never sent itself)
  const wide = /^~PROWBG4 (\d)\.Source$/;
  const bars = [...f].filter(([k]) => wide.test(k)).map(([k, v]) => [`PROWBG ${wide.exec(k)![1]}.Source`, v] as [string, string]);
  f = new Map([...[...f].filter(([k]) => !k.startsWith('~')), ...(cols >= 1 && cols < RACE_COLS ? bars : [])]);
  if (!(cols >= 1 && cols < RACE_COLS)) return f;
  const d = RACE_COLS - cols;
  const cell = /^R(\d) (\d+)\.(Text|Colour)$/, head = /^RH (\d)\.Text$/;
  const out = new Map([...f].filter(([k]) => !cell.test(k) && !head.test(k)));
  for (const [k, v] of f) {
    const m = cell.exec(k), h = head.exec(k);
    if (m && Number(m[1]) <= cols) out.set(`R${Number(m[1]) + d} ${m[2]}.${m[3]}`, v);
    else if (h && Number(h[1]) <= cols) out.set(`RH ${Number(h[1]) + d}.Text`, v);
  }
  const rows = [...f.keys()].map((k) => cell.exec(k)).filter((m) => m && m[3] === 'Text').map((m) => m![2]);
  for (let j = 1; j <= d; j++) {
    out.set(`RH ${j}.Text`, '');
    for (const k of new Set(rows)) out.set(`R${j} ${k}.Text`, '');
  }
  return out;
}
/** mark columns of the race results board (START, MARK 1, GATE 2, MARK 3) */
const MARK_COLS = 4;
const LEG_SLOTS = 4;

function teamOf(ctx: FieldContext, r: { actorId?: string; nationality: string; name: string }) {
  const t = r.actorId ? ctx.teams.get(r.actorId) ?? ctx.roster?.find((x) => `team:${x.teamId}` === r.actorId) : undefined;
  const byCode = t ?? [...ctx.teams.values()].find((x) => x.code === r.nationality);
  return { code: byCode?.code || r.nationality, name: (byCode?.name || r.name).toUpperCase(), flag: byCode?.flag ?? '', teamId: byCode?.teamId ?? '', ranking: byCode?.ranking ?? '' };
}

export function board(s: FeedSnapshot, ctx: FieldContext): BoardRow[] {
  // the engine's board: refreshed every 2 s, places settled (BoardSmoother)
  const rows = ctx.boardRows?.length ? ctx.boardRows : rawBoard(s, ctx);
  return rows.length ? rows : rosterRows(ctx);
}

/** No boats from GeoRacing yet (no race, or its boats not published): the teams of the dashboard's group instead,
 * in the group's order, with names, codes, flags and rankings and nothing measured. */
export function rosterRows(ctx: Pick<FieldContext, 'roster'>): BoardRow[] {
  return (ctx.roster ?? []).map((t, i) => ({
    actorId: `team:${t.teamId}`, nationality: t.code, name: t.name, startNumber: '', position: i + 1, distance: 0, gapMeters: 0,
    apiGap: null, speedKn: 0, finished: false, finishTime: '', raceTimeS: null, gapToWinnerS: null, secondsSinceData: null, stale: false, roster: true,
  }));
}
/** The finished boats, or the group's teams while there are no boats at all (the board is never empty). */
const finishedOrRoster = (rows: BoardRow[]) => (rows.length && rows.every((r) => r.roster) ? rows : rows.filter((r) => r.finished || r.status));
/** ROWBG k: the row in its team's gradient on the large boards */
type RowKind = 'finish' | 'results' | 'chart' | 'small' | 'proj1' | 'proj2' | 'proj3' | 'proj4';
function rowBg(f: F, ctx: FieldContext, kind: RowKind, k: number, code: string, prefix = '', suffix = '') {
  // row 4 of a small board: its bar's bottom corners rounded like the panel's (rowGradients LAST_ROW)
  if (!ctx.rowBg) return;
  f.set(`${prefix}ROWBG${suffix} ${k}.Source`, code ? ctx.rowBg(kind, code, k === 4) : '');
  // the leaderboards: the bar drawn solid as well, for the copy that wipes in on a change of places (show.ts swapRows);
  // no field of the title has this name
  if (kind === 'small' && !prefix && !suffix) f.set(`~ROWBG ${k}.Solid`, code ? ctx.rowBg(kind, code, k === 4, true) : '');
}

/** The board right now: GeoRacing's rows, then, once racing and with the course known, ordered and spaced by
 * distance along the course (alongCourse: progress on the leg's axis, not straight-line distance). */
export function rawBoard(s: FeedSnapshot, ctx: Pick<FieldContext, 'staleAfterS' | 'wind' | 'status'>): BoardRow[] {
  return withStatus(courseBoard(s, ctx), ctx.status);
}
function courseBoard(s: FeedSnapshot, ctx: Pick<FieldContext, 'staleAfterS' | 'wind'>): BoardRow[] {
  const rows = leaderboard({ ranks: s.ranks, live: s.live, actors: s.actors, startTime: s.race?.startTime, staleAfterS: ctx.staleAfterS, now: s.now });
  if (s.phase !== 'racing' && s.phase !== 'finished') return rows;
  const axes = legAxes(courseMarkPositions(s).map((m) => m.pos));
  if (!axes) return rows;
  const legs = windLegs(axes, ctx.wind);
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
  return courseMarks(s).map(({ o, points }) => ({ id: o.id, name: o.name, role: o.role, pos: points.length ? midpoint(points) : null }));
}

/**
 * The course's objects in order, each with its elements' positions: an element's own, else its tracker's (live, type
 * 2). A mark already rounded stays where it was when the first boat rounded it (Adam, 11 Dec: the change mark's buoy
 * was taken back to port right after the boats passed it and every board went wrong with it, the legs measured from
 * a mark on its way home); a mark still to come follows its tracker (moved for a course change, it counts where it is).
 */
export function courseMarks(s: FeedSnapshot): { o: GrCourseObject; points: LatLng[] }[] {
  const live = new Map((s.live?.positions ?? []).filter((p) => p.type === 2).map((p) => [p.id, p]));
  const hist = s.history?.marks;
  const key = (n: string) => n.trim().toUpperCase();
  return [...(s.course?.objects ?? [])].sort((a, b) => a.order - b.order).map((o) => {
    // when the first boat rounded it (its split times; by id, else by name and role)
    const sm = s.splits.find((m) => m.id === o.id) ?? s.splits.find((m) => m.role === o.role && key(m.name) === key(o.name));
    const times = (sm?.splits ?? []).map((x) => Date.parse(x.time)).filter(Number.isFinite);
    const rounded = times.length ? Math.min(...times) : NaN;
    const points = o.elements.map((e): LatLng | null => {
      if (e.lat != null && e.lng != null) return { lat: e.lat, lng: e.lng };
      const tr = hist?.get(e.id);
      if (Number.isFinite(rounded) && tr?.length) {
        // its last position at the rounding (or its first one kept, when the history starts later)
        let at = tr[0];
        for (const p of tr) { if (Date.parse(p.time) <= rounded) at = p; else break; }
        return { lat: at.lat, lng: at.lng };
      }
      const p = live.get(e.id);
      return p ? { lat: p.lat, lng: p.lng } : null;
    }).filter((p): p is LatLng => !!p && (p.lat !== 0 || p.lng !== 0));
    return { o, points };
  });
}

/** The wind as the boats sailing show it (estimateWind on their courses over ground, by leg); null = can't tell
 * (before the start, no course, all on a reach). `prev`: the wind found before. */
export function windFromBoats(s: FeedSnapshot, prev: number | null, staleAfterS?: number, tack?: TackAngles): number | null {
  if (s.phase !== 'racing') return null;
  const legs = legAxes(courseMarkPositions(s).map((m) => m.pos));
  if (!legs) return null;
  const rows = leaderboard({ ranks: s.ranks, live: s.live, actors: s.actors, startTime: s.race?.startTime, staleAfterS, now: s.now });
  const boats: { leg: number; cog: number }[] = [];
  for (const r of rows) {
    if (r.finished || r.stale) continue;
    const passed = passedBy(s, r.startNumber);
    if (passed < 1 || passed > legs.length) continue;
    const cog = recentCog(s.history.tracks.get(r.actorId) ?? [], s.now);
    if (cog != null) boats.push({ leg: passed - 1, cog });
  }
  return estimateWind(legs, boats, prev, tack);
}

/** How many split marks (start included) a boat has passed, by start number. */
export function passedBy(s: FeedSnapshot, startNumber: string): number {
  // the furthest one counts: a mark in between without a time (signal lost there) was rounded too
  return s.splits.reduce((n, m, i) => (m.splits.some((x) => x.startNumber === startNumber) ? i + 1 : n), 0);
}

/** The leader's leg (1…legs), the mark it sails to (its name in the course: MARK 1, GATE 2, FINISH; '' = none or
 * unknown) and the distance it still has to sail to it in metres (sailingDistance: on its tacks upwind, its gybes
 * downwind, as GeoRacing measures it; null = unknown). `wind`: where it blows from; none = the course laid square to
 * it (the first leg straight upwind). */
export function legInfo(s: FeedSnapshot, rows: BoardRow[], wind?: number | null, tack?: TackAngles) {
  const marks = courseMarkPositions(s);
  const legs = Math.max(0, marks.length - 1);
  const lead = rows.find((r) => !r.finished) ?? rows[0];
  if (!legs) return { leg: 0, legs: 0, toMark: null as number | null, nextName: '' };
  if (!lead) return { leg: 1, legs, toMark: null, nextName: marks[1]?.name ?? '' };
  const passed = passedBy(s, lead.startNumber);
  if (lead.finished || passed >= marks.length) return { leg: legs, legs, toMark: null, nextName: '' };
  const leg = Math.min(legs, Math.max(1, passed));
  const next = marks[Math.max(1, passed)];
  const p = s.live?.positions.find((x) => x.id === lead.actorId);
  const first = marks[0]?.pos && marks[1]?.pos ? legBearing({ from: marks[0].pos, to: marks[1].pos }) : null;
  const toMark = next?.pos && p && (p.lat || p.lng) ? sailingDistance({ lat: p.lat, lng: p.lng }, next.pos, wind ?? first, tack) : null;
  return { leg, legs, toMark, nextName: next?.name ?? '' };
}

/** "DISTANCE TO MARK" with the leader's next mark (Adam, 7 Dec): DISTANCE TO MARK 1, … GATE 2, … FINISH. The word MARK
 * at the end of the label (TRACKING_TEXTS, set in the tab) gives way to the mark's name; a bare number is a mark. */
export function distanceLabel(label: string, next: string) {
  const name = next.trim().toUpperCase();
  if (!name || !/\bMARK\s*$/i.test(label)) return label;
  return label.replace(/\bMARK\s*$/i, /^\d+$/.test(name) ? `MARK ${name}` : name);
}

const fmtMeters = (m: number) => (m >= 9950 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

function header(f: F, s: FeedSnapshot, ctx: FieldContext, rows?: BoardRow[]) {
  f.set('RACE.Text', (s.race?.name ?? '').toUpperCase());
  f.set('GROUP.Text', ctx.groupLabel.toUpperCase());
  // the design's "GROUP A · RACE 2 · LEG 1 2 3 4": the letter, the number, the legs done / now / to come
  f.set('GROUPNO.Text', ctx.groupLabel.replace(/^group\s*/i, '').toUpperCase());
  const no = raceNumber(s.race?.name);
  f.set('RACENO.Text', String(no ?? ''));
  const raceWord = txt(ctx, 'race');
  f.set('RACETITLE.Text', no ? `${raceWord.charAt(0).toUpperCase()}${raceWord.slice(1).toLowerCase()} ${no}` : s.race?.name ?? '');
  const li = legInfo(s, rows ?? board(s, ctx), ctx.wind, ctx.tackAngles);
  // four leg places: the current leg bright (LEGON n), the others dim (LEGOFF n)
  for (let n = 1; n <= LEG_SLOTS; n++) {
    f.set(`LEGON ${n}.Text`, n === li.leg ? String(n) : '');
    f.set(`LEGOFF ${n}.Text`, n !== li.leg && n <= li.legs ? String(n) : '');
  }
  const dtm = li.toMark != null && s.phase === 'racing' ? fmtMeters(li.toMark) : '';
  f.set('DTM.Text', dtm);
  f.set('LDTM.Text', distanceLabel(txt(ctx, 'distanceToMark'), li.nextName));
  // as designed: the number bold, its unit smaller (two fields: DTMN "126", DTMU "m")
  const u = UNIT.exec(dtm);
  f.set('DTMN.Text', u ? u[1] : dtm);
  f.set('DTMU.Text', u ? u[2] : '');
}

const UNIT = /^(.*\d) (m|km)$/;
/**
 * The distance board's value as designed, in four fields so each part has its own size: a distance as its number
 * (GAPN, 24 px) and unit (GAPU, 19 px), a word such as LEADER or NO DATA smaller (GAPW, 16 px), a time whole
 * (GAPT, 24 px). The dashboard fills one kind and blanks the others.
 */
function splitGap(f: F, k: number, gap: string) {
  const u = UNIT.exec(gap);
  const word = !u && !/\d/.test(gap) ? gap : '';
  f.set(`GAPN ${k}.Text`, u ? u[1] : '');
  f.set(`GAPU ${k}.Text`, u ? u[2] : '');
  f.set(`GAPW ${k}.Text`, word);
  f.set(`GAPT ${k}.Text`, !u && !word ? gap : '');
}

function blankRows(f: F, from: number, n: number, names: string[]) {
  for (let i = from; i <= n; i++) for (const k of names) f.set(`${k} ${i}.${/FLAG$|^BAR$/.test(k) ? 'Source' : 'Text'}`, '');
}
/** The "[24]" after a team code (the team's ranking in the dashboard). */
const rankTag = (r?: string) => (r && r.trim() ? `[${r.trim()}]` : '');

// General Sans advance widths (em), from the font embedded in the graphics PDF: bold for codes and team names,
// regular for the ranking. GT titles cannot move a field, so the ranking field starts where the code (or the name)
// does and is pushed right with spaces to sit one space after it, as in the design ("BRN [24]", "INDIA [8]").
const BOLD: Record<string, number> = { "A": 0.73, "B": 0.647, "C": 0.786, "D": 0.727, "E": 0.601, "F": 0.568, "G": 0.796, "H": 0.763, "I": 0.299, "J": 0.624, "K": 0.68, "L": 0.568, "M": 0.928, "N": 0.765, "O": 0.799, "P": 0.652, "Q": 0.799, "R": 0.685, "S": 0.663, "T": 0.639, "U": 0.734, "V": 0.7, "W": 0.97, "X": 0.716, "Y": 0.674, "Z": 0.644, "0": 0.614, "1": 0.359, "2": 0.558, "3": 0.577, "4": 0.595, "5": 0.571, "6": 0.577, "7": 0.514, "8": 0.592, "9": 0.577, " ": 0.209, ".": 0.263, ",": 0.263, "'": 0.256, "-": 0.36, "&": 0.693, "(": 0.318, ")": 0.318, "/": 0.505, "+": 0.66, ":": 0.263, "À": 0.73, "Á": 0.73, "Â": 0.73, "Ã": 0.73, "Ä": 0.73, "Å": 0.73, "Æ": 0.925, "Ç": 0.786, "È": 0.601, "É": 0.601, "Ê": 0.601, "Ë": 0.601, "Ì": 0.299, "Í": 0.299, "Î": 0.299, "Ï": 0.299, "Ñ": 0.765, "Ò": 0.799, "Ó": 0.799, "Ô": 0.799, "Õ": 0.799, "Ö": 0.799, "Ø": 0.799, "Ù": 0.734, "Ú": 0.734, "Û": 0.734, "Ü": 0.734, "Ý": 0.674, "Š": 0.663, "Ž": 0.644, "a": 0.551, "b": 0.622, "c": 0.573, "d": 0.622, "e": 0.579, "f": 0.399, "g": 0.606, "h": 0.593, "i": 0.263, "j": 0.262, "k": 0.584, "l": 0.265, "m": 0.92, "n": 0.593, "o": 0.596, "p": 0.622, "q": 0.622, "r": 0.408, "s": 0.546, "t": 0.422, "u": 0.588, "v": 0.542, "w": 0.799, "x": 0.573, "y": 0.542, "z": 0.529 };
const REGULAR: Record<string, number> = { "[": 0.299, "]": 0.299, "0": 0.571, "1": 0.288, "2": 0.495, "3": 0.57, "4": 0.549, "5": 0.531, "6": 0.534, "7": 0.477, "8": 0.594, "9": 0.534, " ": 0.209, "+": 0.66, "-": 0.362, ".": 0.257, ":": 0.257, "m": 0.904, "A": 0.68, "B": 0.616, "C": 0.766, "D": 0.667, "E": 0.56, "F": 0.508, "G": 0.798, "H": 0.706, "I": 0.216, "J": 0.559, "K": 0.595, "L": 0.505, "M": 0.876, "N": 0.719, "O": 0.806, "P": 0.583, "Q": 0.806, "R": 0.621, "S": 0.637, "T": 0.582, "U": 0.665, "V": 0.65, "W": 0.91, "X": 0.615, "Y": 0.6, "Z": 0.586, "a": 0.525, "b": 0.587, "c": 0.532, "d": 0.587, "e": 0.547, "f": 0.336, "g": 0.569, "h": 0.558, "i": 0.207, "j": 0.207, "k": 0.479, "l": 0.208, "n": 0.558, "o": 0.568, "p": 0.587, "q": 0.587, "r": 0.333, "s": 0.506, "t": 0.368, "u": 0.548, "v": 0.468, "w": 0.74, "x": 0.474, "y": 0.468, "z": 0.461 };
const SPACE = 0.209;
const CODE_PX = 24, RANK_PX = 14;
const textW = (t: string, w: Record<string, number>, px: number, dflt: number) => [...t].reduce((a, c) => a + (w[c] ?? dflt), 0) * px;
const spaces = (px: number, rankPx = RANK_PX) => ' '.repeat(Math.max(0, Math.round(px / (SPACE * rankPx))));
/** The ranking for the field that starts at the code's left edge: spaces up to one space after the code. */
export function rankAfter(code: string, ranking?: string) {
  const tag = rankTag(ranking);
  return tag ? spaces(textW(code.toUpperCase(), BOLD, CODE_PX, 0.7) + SPACE * RANK_PX) + tag : '';
}
/** The same after a team's full name (results, finish, stats, chart: name 40 px bold, ranking 25 px). `maxW` = the
 * name field's width: a longer name is shrunk to it by GT, so the ranking follows the field's edge. */
export function rankAfterName(name: string, ranking: string | undefined, maxW: number, namePx = 40, rankPx = 25) {
  const tag = rankTag(ranking);
  return tag ? spaces(Math.min(maxW, textW(name.toUpperCase(), BOLD, namePx, 0.7)) + SPACE * rankPx, rankPx) + tag : '';
}
/** Head to head, right side ("[8] IND"): the ranking field starts `span` px left of the code's right edge;
 * spaces after its left edge so that it ends one space before the code. */
export function rankBefore(code: string, ranking: string | undefined, span = 150) {
  const tag = rankTag(ranking);
  if (!tag) return '';
  return spaces(span - textW(code.toUpperCase(), BOLD, CODE_PX, 0.7) - SPACE * RANK_PX - textW(tag, REGULAR, RANK_PX, 0.55)) + tag;
}

/**
 * Writes a ranking that sits `offsetPx` right of where its field starts, padded with spaces. A space is 0.209 em
 * (2.9 px at 14 px), too coarse for the eye, so every ranking has a twin field half a space further right
 * (RANKH n, PRANKH n…): the one whose spaces land nearer is filled, the other blanked. Off by 0.7 px at most.
 */
function setRank(f: F, field: string, ranking: string | undefined, offsetPx: number, rankPx = RANK_PX) {
  setPadded(f, field, rankTag(ranking), offsetPx, rankPx);
}
/** `text` `offsetPx` right of where its field starts (spaces), in the field or its twin half a space further right
 * ("RANK 1" → "RANKH 1", "LOCATION" → "LOCATIONH"), whichever lands nearer. */
function setPadded(f: F, field: string, text: string, offsetPx: number, px: number) {
  const q = SPACE * px, n = Math.max(0, offsetPx / q);
  const full = Math.round(n), half = Math.max(0, Math.round(n - 0.5));
  const useHalf = !!text && Math.abs(half + 0.5 - n) < Math.abs(full - n);
  const twin = field.includes(' ') ? field.replace(/^(\S+) /, '$1H ') : `${field}H`;
  f.set(`${field}.Text`, text && !useHalf ? ' '.repeat(full) + text : '');
  f.set(`${twin}.Text`, useHalf ? ' '.repeat(half) + text : '');
}
const afterCode = (code: string) => textW(code.toUpperCase(), BOLD, CODE_PX, 0.7) + SPACE * RANK_PX;
const afterName = (name: string, maxW: number) => Math.min(maxW, textW(name.toUpperCase(), BOLD, 40, 0.7)) + SPACE * 25;
const beforeCode = (code: string, ranking?: string, span = 150) => span - afterCode(code) - textW(rankTag(ranking), REGULAR, RANK_PX, 0.55);

/** The race has started (its start time passed); unknown start = started, as before. */
function raceStarted(s: FeedSnapshot): boolean {
  const start = Date.parse(s.race?.startTime ?? '');
  return !Number.isFinite(start) || s.now >= start;
}

/**
 * Start counter: time left to the official start on red, as -04:59 (rounded up, so -00:00 is never shown before
 * it); from the start the time since it on green (GO, the green pill over the red one): 00:00, 00:01, …
 */
export function countdownFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  header(f, s, ctx);
  const start = Date.parse(s.race?.startTime ?? '');
  const left = Number.isFinite(start) ? (start - s.now) / 1000 : NaN;
  const go = Number.isFinite(left) && left <= 0;
  f.set('COUNTDOWN.Text', !Number.isFinite(left) ? '' : go ? fmtClock(Math.floor(-left)) : `-${fmtClock(Math.ceil(left))}`);
  f.set('GO.Source', go ? (ctx.goPath ? ctx.goPath() : 'go') : '');
  return f;
}

/** Race clock (bottom right): RACE TIME from the start; before it the time to the start. */
export function clockFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  header(f, s, ctx);
  const start = Date.parse(s.race?.startTime ?? '');
  if (!Number.isFinite(start)) { f.set('CLOCK.Text', ''); f.set('STATUS.Text', txt(ctx, 'raceTime')); return f; }
  const left = (start - s.now) / 1000;
  // the clock runs until the race is over (Adam, 8 Dec: not stopped by the first boat home), then stands at the last
  // boat's time (the race's end when no boat finished)
  let stop: number | null = null;
  if (s.phase === 'finished') {
    const times = board(s, ctx).filter((r) => r.finished && r.raceTimeS != null).map((r) => r.raceTimeS!);
    const end = Date.parse(s.race?.endTime ?? '');
    stop = times.length ? Math.max(...times) : Number.isFinite(end) && end > start ? (end - start) / 1000 : null;
  }
  f.set('CLOCK.Text', left > 0 ? `-${fmtClock(Math.ceil(left))}` : fmtClock(stop ?? Math.floor(-left)));
  f.set('STATUS.Text', txt(ctx, left > 0 ? 'startIn' : 'raceTime'));
  return f;
}

/**
 * The projected results board for race `race`: group standing with the race's points counted, R1…Rn (n = the race,
 * on the light pill; the last 4 from race 5 on) and Pts. The titles are as wide as their columns
 * (ssl_trk_projected_2…_4: PCOLS tells Show which one); projectedAs4 fits a 4-race title.
 */
function projectedBoard(f: F, ctx: FieldContext, proj: ProjectedRow[], info: Map<string, TeamInfo>, n: number, race = projectedRace(ctx)) {
  const races = new Map(ctx.standing.map((x) => [x.teamId, x.races ?? []]));
  const cols = projectedCols(race);
  const first = race - cols + 1;
  f.set('PCOLS.Text', String(cols));
  proj.slice(0, n).forEach((p, i) => {
    const t = info.get(p.teamId);
    const k = i + 1;
    f.set(`PPOS ${k}.Text`, String(p.position));
    f.set(`PTEAM ${k}.Text`, (t?.name ?? '').toUpperCase());
    f.set(`PCODE ${k}.Text`, t?.code ?? '');
    setRank(f, `PRANK ${k}`, t?.ranking, afterCode(t?.code ?? ""));
    f.set(`PFLAG ${k}.Source`, t?.flag ?? '');
    rowBg(f, ctx, `proj${cols}` as RowKind, k, t?.code ?? '', 'P');
    if (cols < RACE_COLS) rowBg(f, ctx, 'proj4', k, t?.code ?? '', '~P', '4');
    f.set(`PTS ${k}.Text`, String(p.points));
    f.set(`PROJ ${k}.Text`, String(p.projected));
    f.set(`MOVE ${k}.Text`, p.move > 0 ? `▲${p.move}` : p.move < 0 ? `▼${-p.move}` : '–');
    const past = races.get(p.teamId) ?? [];
    for (let j = 1; j <= RACE_COLS; j++) {
      const r = first + j - 1;
      f.set(`R${j} ${k}.Text`, j === cols ? String(p.racePoints) : j < cols && r >= 1 ? String(past[r - 1] ?? '') : '');
    }
    // the race being sailed: dark on the light pill, which sits above the team's bar
    f.set(`R${cols} ${k}.Colour`, '#131823');
  });
  for (let k = proj.length + 1; k <= 4; k++) { rowBg(f, ctx, `proj${cols}` as RowKind, k, '', 'P'); if (cols < RACE_COLS) rowBg(f, ctx, 'proj4', k, '', '~P', '4'); }
  blankRows(f, proj.length + 1, n, ['PPOS', 'PTEAM', 'PCODE', 'PRANK', 'PRANKH', 'PFLAG', 'PTS', 'PROJ', 'MOVE', ...Array.from({ length: RACE_COLS }, (_, j) => `R${j + 1}`)]);
  for (let j = 1; j <= RACE_COLS; j++) { const r = first + j - 1; f.set(`RH ${j}.Text`, j <= cols && r >= 1 ? `R${r}` : ''); }
}

/** Distance to leader (and, with `points`, the projected group standing). */
export function leaderFields(s: FeedSnapshot, ctx: FieldContext, withPoints = false, variants = false, qualified = false): F {
  const f: F = new Map();
  const n = ctx.rows ?? ROWS;
  const rows = board(s, ctx);
  header(f, s, ctx, rows);
  const started = raceStarted(s);
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, r);
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.position));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    setRank(f, `RANK ${k}`, t.ranking, afterCode(t.code));
    f.set(`FLAG ${k}.Source`, t.flag);
    rowBg(f, ctx, 'small', k, t.code);
    let gap: string;
    if (r.roster) gap = '';
    else if (r.status) gap = r.status; // out of the race (DNF, RET, OCS…), set by hand
    else if (r.finished) gap = i === 0 || r.gapToWinnerS == null ? (r.raceTimeS != null ? fmtClock(r.raceTimeS) : 'FINISHED') : fmtGapTime(r.gapToWinnerS);
    else if (!started) gap = ''; // boats in the start box: nothing measured yet (no "+0 m")
    else if (r.stale) gap = 'NO DATA';
    else gap = i === 0 ? 'LEADER' : fmtGapMeters(r.gapMeters);
    f.set(`GAP ${k}.Text`, gap); // titles before the split: the whole text in one field
    f.set(`~DONE ${k}`, r.finished && !r.status && !r.roster ? '1' : ''); // finished: a medal may go on its place
    splitGap(f, k, gap);
    f.set(`SPEED ${k}.Text`, r.finished || r.stale || r.roster || r.status || !started ? '' : `${r.speedKn.toFixed(1)} KN`);
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'RANK', 'RANKH', 'FLAG', 'GAP', 'GAPN', 'GAPU', 'GAPW', 'GAPT', 'SPEED']);
  for (let k = rows.length + 1; k <= 4; k++) rowBg(f, ctx, 'small', k, '');
  if (withPoints) {
    // the race's order counts only once boats are racing (the group's own order and the pre-start order are no result)
    // a boat out of the race (DNF, RET…) takes no place: no points, the boats behind it move up
    const order = started ? rows.filter((r) => !r.roster && !r.status).map((r) => teamOf(ctx, r).teamId).filter(Boolean) : [];
    // every team of the group, those with no results yet at 0
    const base = [...ctx.standing, ...(ctx.roster ?? []).filter((t) => !ctx.standing.some((x) => x.teamId === t.teamId)).map((t) => ({ teamId: t.teamId, points: 0 }))];
    // a boat out of the race takes no place in the order, yet stays on the board (with its points so far)
    for (const r of rows) { const id = r.status ? teamOf(ctx, r).teamId : ''; if (id && !base.some((x) => x.teamId === id)) base.push({ teamId: id, points: 0 }); }
    const proj = projectRace(ctx, base, projectedRace(ctx), order);
    const info = new Map([...(ctx.roster ?? []), ...ctx.teams.values()].map((t) => [t.teamId, t]));
    // the side column of the distance board: each boat's projected group points, on its own row
    const projOf = new Map(proj.map((p) => [p.teamId, p.projected]));
    rows.slice(0, n).forEach((r, i) => { const id = teamOf(ctx, r).teamId; f.set(`TOT ${i + 1}.Text`, id && projOf.has(id) ? String(projOf.get(id)) : ''); });
    blankRows(f, rows.length + 1, n, ['TOT']);
    if (qualified) {
      // POINTS + QUALIFIED (the last day): the group's top two in the projection (ties by RRS A8) go to the semifinals,
      // a light pill with SF sticking out of the points bar beside their points
      const sf = new Set(proj.slice(0, SF_PLACES).map((p) => p.teamId));
      const pill = ctx.piecePath ? ctx.piecePath('sfpill') : 'sfpill';
      rows.slice(0, n).forEach((r, i) => { const on = !r.roster && sf.has(teamOf(ctx, r).teamId); f.set(`SF ${i + 1}.Text`, on ? 'SF' : ''); f.set(`SFBG ${i + 1}.Source`, on ? pill : ''); });
      blankRows(f, rows.length + 1, n, ['SF']);
      for (let k = rows.length + 1; k <= n; k++) f.set(`SFBG ${k}.Source`, '');
    }
    // the projected results board (Adam, 9 Dec): the race shown (the group's next race, or the one picked in the
    // panel) with the group's results of the races before it; every title width (ssl_trk_projected_2…_4) gets its
    // own race too, ~V<k> keys (projectedVersion), so each of the three inputs is right whichever is put on air
    projectedBoard(f, ctx, proj, info, n);
    if (variants) for (let k = 2; k <= RACE_COLS; k++) {
      const v: F = new Map();
      // race k; before any result the 2-race title is race 1's, from race 5 on the 4-race title the race now
      const now = projectedRace(ctx);
      const race = k === 2 && now === 1 ? 1 : k === RACE_COLS && now > RACE_COLS ? now : k;
      projectedBoard(v, ctx, projectRace(ctx, base, race, order), info, n, race);
      for (const [key, val] of v) f.set(`~V${k} ${key}`, val);
    }
  }
  return f;
}

/** A mark of the course the timing board can show (the start left out): its key, name and number (1 = MARK 1). */
export interface MarkChoice { key: string; name: string; no: number }

/** The course's marks after the start, in order; from the split times when the course is not known. */
export function markChoices(s: FeedSnapshot): MarkChoice[] {
  const course = [...(s.course?.objects ?? [])].sort((a, b) => a.order - b.order).filter((o) => o.role !== 'start');
  const list = course.length ? course : s.splits.filter((m) => m.role !== 'start');
  return list.map((o, i) => ({ key: o.id, name: o.name, no: i + 1 }));
}

/** The split times of a mark of the course: by id, else by name, else by its place in the list. */
function splitsOf(s: FeedSnapshot, c: MarkChoice) {
  const marks = s.splits.filter((m) => m.role !== 'start');
  return marks.find((m) => m.id === c.key) ?? marks.find((m) => m.name.trim().toUpperCase() === c.name.trim().toUpperCase()) ?? marks[c.no - 1] ?? null;
}

/** how long after the leader rounds a mark the board stays on it while the others are still rounding */
const MARK_HOLD_MS = 3 * 60_000;

/**
 * The mark the timing board shows by itself: the one the leader sails to, so the board is ready (SPLIT AT MARK 1,
 * no rows yet) before the boats get there. Right after the leader rounds a mark the board stays on it while the
 * others round it (up to 3 min). No leader known: the last mark with times.
 */
export function autoMark(s: FeedSnapshot, rows: BoardRow[]): string {
  const choices = markChoices(s);
  if (!choices.length) return '';
  const racing = rows.filter((r) => !r.roster);
  const lead = racing.find((r) => !r.finished) ?? racing[0];
  if (!lead) {
    const last = s.splits.filter((m) => m.role !== 'start' && m.splits.length).at(-1);
    return (last && choices.find((c) => c.key === last.id || c.name.toUpperCase() === last.name.toUpperCase())?.key) ?? choices[0].key;
  }
  if (lead.finished) return choices.at(-1)!.key;
  const hasStart = s.splits.some((m) => m.role === 'start');
  const rounded = Math.max(0, passedBy(s, lead.startNumber) - (hasStart ? 1 : 0));
  const last = rounded >= 1 ? choices[Math.min(rounded, choices.length) - 1] : null;
  if (last) {
    const sm = splitsOf(s, last);
    const at = Date.parse(sm?.splits.find((x) => x.startNumber === lead.startNumber)?.time ?? '');
    const waiting = racing.some((r) => !r.finished && !sm?.splits.some((x) => x.startNumber === r.startNumber));
    if (waiting && Number.isFinite(at) && s.now - at < MARK_HOLD_MS) return last.key;
  }
  return choices[Math.min(rounded, choices.length - 1)].key;
}

/** Timing at a mark: the one picked in the panel, else the leader's (autoMark); its boats in the order they rounded. */
/**
 * Timing at mark. `withPoints` (ssl_trk_marks_points, Adam 9 Dec): beside each boat its projected group points if the
 * race ended in the order of the mark (TOT k: its points before this race and the points of its place at the mark),
 * on the points bar that grows with the board (its own pieces, pstrip k / pcap).
 */
export function marksFields(s: FeedSnapshot, ctx: FieldContext, withPoints = false): F {
  const f: F = new Map();
  header(f, s, ctx);
  const n = ctx.rows ?? ROWS;
  const choices = markChoices(s);
  // a mark picked for another race (its course objects have other ids): the board goes by itself again
  const key = ctx.marksMark && choices.some((c) => c.key === ctx.marksMark) ? ctx.marksMark : autoMark(s, board(s, ctx));
  const choice = choices.find((c) => c.key === key) ?? null;
  const sm = choice ? splitsOf(s, choice) : null;
  const m = choice ? (sm ? marksTiming(s.splits, { markId: sm.id }) : null) : marksTiming(s.splits);
  const name = (choice?.name ?? m?.markName ?? '').toUpperCase();
  f.set('MARK.Text', name);
  f.set('SPLIT.Text', name ? `SPLIT AT ${name}` : '');
  // of how many: the course's marks (GeoRacing's split times list only the marks passed so far)
  f.set('MARKNO.Text', choice ? `${choice.no}/${choices.length}` : m ? `${m.index}/${Math.max(m.count, choices.length)}` : '');
  const rows = m?.rows ?? [];
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, { nationality: r.nationality, name: r.name });
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.rank));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    setRank(f, `RANK ${k}`, t.ranking, afterCode(t.code));
    f.set(`FLAG ${k}.Source`, t.flag);
    f.set(`TIME ${k}.Text`, r.label);
    // the finish shown: the places are the race's (medals)
    f.set(`~DONE ${k}`, choice && choice.no === choices.length ? '1' : '');
    rowBg(f, ctx, 'small', k, t.code);
  });
  for (let k = Math.min(rows.length, n) + 1; k <= 4; k++) rowBg(f, ctx, 'small', k, '');
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'RANK', 'RANKH', 'FLAG', 'TIME']);
  if (withPoints) {
    // the boats out of the race (DNF, RET…) take no place at the mark either
    const out = new Set(board(s, ctx).filter((r) => r.status).map((r) => teamOf(ctx, r).teamId));
    const ids = rows.map((r) => teamOf(ctx, { nationality: r.nationality, name: r.name }).teamId);
    const base = [...ctx.standing, ...(ctx.roster ?? []).filter((t) => !ctx.standing.some((x) => x.teamId === t.teamId)).map((t) => ({ teamId: t.teamId, points: 0 }))];
    const proj = new Map(projectRace(ctx, base, projectedRace(ctx), ids.filter((id) => id && !out.has(id))).map((p) => [p.teamId, p.projected]));
    rows.slice(0, n).forEach((_, i) => f.set(`TOT ${i + 1}.Text`, ids[i] && proj.has(ids[i]) ? String(proj.get(ids[i])) : ''));
    blankRows(f, rows.length + 1, n, ['TOT']);
  }
  // the board as tall as its rows (titles with GROWS): a strip per row shown, the rounded bottom under the last one
  const shown = Math.min(GROW_ROWS, rows.length);
  const piece = (name: string) => (ctx.piecePath ? ctx.piecePath(name) : name);
  const pre = withPoints ? 'p' : '';
  for (let k = 1; k <= GROW_ROWS; k++) f.set(`SB ${k}.Source`, k <= shown ? piece(`${pre}strip${k}`) : '');
  for (let k = 0; k <= GROW_ROWS; k++) f.set(`CAP ${k}.Source`, k === shown ? piece(`${pre}cap`) : '');
  return f;
}
/** rows of the split times board that grows (ssl_trk_marks) */
export const GROW_ROWS = 4;

/** Race results with times: finished boats in finish order, race time and gap to the winner. */
export function resultsFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  header(f, s, ctx);
  const n = ctx.rows ?? ROWS;
  const rows = finishedOrRoster(board(s, ctx));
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
    setRank(f, `RANK ${k}`, t.ranking, afterName(t.name, 420), 25);
    f.set(`FLAG ${k}.Source`, t.flag);
    rowBg(f, ctx, 'results', k, t.code);
    f.set(`TIME ${k}.Text`, r.status ? r.status : r.raceTimeS != null ? fmtClock(r.raceTimeS) : '');
    f.set(`GAP ${k}.Text`, r.status || i === 0 || r.gapToWinnerS == null ? '' : fmtGapTime(r.gapToWinnerS));
    for (let j = 1; j <= MARK_COLS; j++) {
      const sp = cols[j - 1]?.splits.find((x) => x.startNumber === r.startNumber);
      const at = sp ? Date.parse(sp.time) : NaN;
      f.set(`T${j} ${k}.Text`, Number.isFinite(at) && Number.isFinite(start) ? fmtClock(Math.max(0, Math.round((at - start) / 1000))) : '');
    }
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'RANK', 'RANKH', 'FLAG', 'TIME', 'GAP', ...Array.from({ length: MARK_COLS }, (_, j) => `T${j + 1}`)]);
  for (let k = rows.length + 1; k <= 4; k++) rowBg(f, ctx, 'results', k, '');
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
    setRank(f, `RANK ${k}`, t.ranking, afterCode(t.code));
    f.set(`FLAG ${k}.Source`, t.flag);
    const pct = Math.round(progressOf(s, r, marks) * 100);
    f.set(`PCT ${k}.Text`, r.roster ? '' : `${pct}%`);
    f.set(`BAR ${k}.Source`, ctx.barPath && !r.roster ? ctx.barPath(t.code, pct) : '');
  });
  blankRows(f, rows.length + 1, n, ['POS', 'CODE', 'RANK', 'RANKH', 'FLAG', 'PCT', 'BAR']);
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
    setRank(f, `RANK ${side}`, t?.ranking, t ? (side === 'A' ? afterCode(t.code) : beforeCode(t.code, t.ranking)) : 0);
    f.set(`FLAG ${side}.Source`, t?.flag ?? '');
    f.set(`POS ${side}.Text`, r ? String(r.position) : '');
  }
  let gap = '';
  if (a && b) {
    if (a.finished && b.finished && a.raceTimeS != null && b.raceTimeS != null) gap = fmtGapTime(Math.abs(b.raceTimeS - a.raceTimeS)).replace(/^\+/, '');
    else if (!a.stale && !b.stale && !a.finished && !b.finished && !a.roster && !b.roster) gap = fmtMeters(Math.abs(a.distance - b.distance));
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
  // each boat's track ends at its finish: sailing back to the dock after the line is not part of the race
  const finish = new Map<string, number>();
  for (const r of s.ranks ?? []) if (r.finishTime) finish.set(r.id, Date.parse(r.finishTime));
  for (const p of s.live?.positions ?? []) if (p.finishTime && !finish.has(p.id)) finish.set(p.id, Date.parse(p.finishTime));
  const v = new Map([...h.tracks].map(([id, pts]) => {
    const to = finish.get(id);
    return [id, trackStats(pts, { from: Number.isFinite(from) ? from : undefined, to: to != null && Number.isFinite(to) ? to : undefined })];
  }));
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
  f.set('TITLE.Text', txt(ctx, 'stats'));
  (['manoeuvres', 'inLead', 'gained', 'efficiency'] as const).forEach((h, j) => f.set(`MK${j + 1}.Text`, txt(ctx, h)));
  f.set('H5.Text', txt(ctx, 'sailed'));
  // tracks still missing the minutes before the dashboard started: no numbers rather than wrong ones
  const started = raceStarted(s);
  const stats = !started || (s.history && !s.history.complete) ? new Map<string, TrackStats>() : boatStats(s);
  const startT = Date.parse(s.race?.startTime ?? '');
  const leadFrom = s.history?.leadFrom ?? NaN;
  const leadKnown = !Number.isFinite(leadFrom) || !Number.isFinite(startT) || leadFrom <= startT + 20_000;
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
    setRank(f, `RANK ${k}`, t.ranking, afterName(t.name, 420), 25);
    f.set(`FLAG ${k}.Source`, t.flag);
    rowBg(f, ctx, 'results', k, t.code);
    f.set(`T1 ${k}.Text`, st ? String(st.maneuvers) : '');
    const lead = s.history?.leadMs.get(r.actorId) ?? 0;
    f.set(`T2 ${k}.Text`, r.roster || !leadKnown || !started ? '' : lead >= 1000 ? fmtClock(Math.round(lead / 1000)) : '–');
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
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'RANK', 'RANKH', 'FLAG', 'T1', 'T2', 'T3', 'T4', 'TIME']);
  for (let k = rows.length + 1; k <= 4; k++) rowBg(f, ctx, 'results', k, '');
  // the same numbers for a lower third or the commentators: lead changes over the race
  f.set('LEADCHANGES.Text', leadKnown ? String(s.history?.leadChanges ?? 0) : '');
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
    setRank(f, `RANK ${k}`, t.ranking, afterName(t.name, 400), 25);
    f.set(`FLAG ${k}.Source`, t.flag);
    rowBg(f, ctx, 'chart', k, t.code);
    lines.push({ code: t.code, ranks: s.splits.map((m) => m.splits.find((x) => x.startNumber === r.startNumber)?.rank ?? null) });
  });
  blankRows(f, rows.length + 1, 4, ['POS', 'TEAM', 'CODE', 'RANK', 'RANKH', 'FLAG']);
  for (let k = rows.length + 1; k <= 4; k++) rowBg(f, ctx, 'chart', k, '');
  f.set('CHART.Source', ctx.chartPath && lines.some((l) => l.ranks.some((x) => x)) ? ctx.chartPath(lines, marks) : '');
  return f;
}

/** Race result with the winner's time, the others' gaps and each boat's race points (double points included). */
export function finishFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  const rows = finishedOrRoster(board(s, ctx));
  header(f, s, ctx, rows);
  const n = ctx.rows ?? ROWS;
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, r);
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.position));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    setRank(f, `RANK ${k}`, t.ranking, afterName(t.name, 400), 25);
    f.set(`FLAG ${k}.Source`, t.flag);
    rowBg(f, ctx, 'finish', k, t.code);
    f.set(`~DONE ${k}`, r.finished && !r.status && !r.roster ? '1' : '');
    f.set(`TIME ${k}.Text`, r.roster ? '' : r.status ? r.status : i === 0 ? (r.raceTimeS != null ? fmtClock(r.raceTimeS) : '') : r.gapToWinnerS != null ? fmtGapTime(r.gapToWinnerS) : '');
    // the race's points less any penalty in it (late declaration −1…): the points the team takes from the race
    const pen = ctx.penalty?.get(t.teamId) ?? 0;
    const pts = ctx.low ? (r.status ? lowOut(ctx.low, rows.filter((x) => !x.status && !x.roster).length, rows.length) : r.position) : r.status ? 0 : ctx.pointsByPlace[r.position - 1];
    f.set(`PTS ${k}.Text`, pts != null && !r.roster ? String(Math.round((pts + (ctx.low ? -pen : pen)) * 100) / 100) : '');
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'RANK', 'RANKH', 'FLAG', 'TIME', 'PTS']);
  for (let k = rows.length + 1; k <= 4; k++) rowBg(f, ctx, 'finish', k, '');
  return f;
}

/** The gap between the header and the place on the large boards as designed (791.9 − 535.0 pt less the header). */
const PLACE_GAP = 9.7;
/**
 * The fixed words of a title (TRACKING_TEXTS) as set in the tab. On the large boards the place follows the header,
 * one field from the header's left edge pushed right with spaces (the header's length changes with its text).
 */
export function textFields(id: string, ctx: FieldContext): F {
  const f: F = new Map();
  const big = ['trk_finish', 'trk_results', 'trk_stats', 'trk_chart'].includes(id);
  const line = big ? bigHeader(ctx) : txt(ctx, 'header');
  f.set('EVENT.Text', id === 'trk_chart' ? txt(ctx, 'header') : line);
  if (id === 'trk_chart') f.set('LEVENT.Text', line);
  if (big) setPadded(f, 'LOCATION', txt(ctx, 'location'), (line ? textW(line.toUpperCase(), BOLD, 25, 0.7) : 0) + PLACE_GAP, 25);
  const labels: [string, TextKey][] = [['LGROUP', 'group'], ['LRACE', 'race'], ['LLEG', 'leg'], ['LSTART', 'start'], ['LDTM', 'distanceToMark'],
    ['LPROJ', 'projected'], ['LSPLIT', 'splitAt'], ['LPROGRESS', 'progress'], ['LTIME', 'time'], ['LFINISH', 'finish']];
  for (const [field, k] of labels) f.set(`${field}.Text`, txt(ctx, k));
  f.set('LPTS.Text', txt(ctx, id === 'trk_finish' ? 'points' : 'pts'));
  // the long sponsor bar: the logos spread evenly round the emblem (result + points has the narrower bar)
  if (big && ctx.sponsorBar) f.set('SPONSORS.Source', ctx.sponsorBar(id === 'trk_finish' ? 'narrow' : id === 'trk_chart' ? 'wide' : 'full'));
  return f;
}

/**
 * The large boards' title line: two texts, the first bold ("SSL GOLD CUP RIO 2026" / "GROUP A"), the second regular
 * ("GROUP A" / "Race 2" / "RACE STATS"), one space apart, centred together on the panel (Adam, 9 Dec: they stayed where
 * the design's sample texts put them). Both fields start at the panel's left edge and are pushed right with spaces,
 * each with a twin half a space further right (setPadded). Panels from finals-broadcast_ssl26_v2.pdf p27, p28, p54.
 */
export const HEADER_LINE: Record<string, { fields: [string, string]; x: number; w: number }> = {
  trk_finish: { fields: ['GROUP', 'RACETITLE'], x: 495, w: 930.25 },
  trk_results: { fields: ['GROUP', 'RACETITLE'], x: 322.25, w: 1275.75 },
  trk_stats: { fields: ['GROUP', 'TITLE'], x: 322.25, w: 1275.75 },
  trk_chart: { fields: ['EVENT', 'GROUP'], x: 395, w: 1130.25 },
};
const HEADER_PX = 45, HEADER_GAP = 9.4;   // as designed: "SSL GOLD CUP RIO 2026" ends at 1141.6, "GROUP A" starts at 1151.0
export function centreHeader(f: F, id: string) {
  const h = HEADER_LINE[id];
  if (!h) return;
  const [a, b] = h.fields.map((n) => (f.get(`${n}.Text`) ?? '').trim());
  const wa = textW(a, BOLD, HEADER_PX, 0.7), wb = textW(b, REGULAR, HEADER_PX, 0.6);
  const start = h.x + h.w / 2 - (wa + (a && b ? HEADER_GAP : 0) + wb) / 2 - h.x;
  setPadded(f, h.fields[0], a, start, HEADER_PX);
  setPadded(f, h.fields[1], b, start + wa + (a ? HEADER_GAP : 0), HEADER_PX);
}

/** the cut line's kind of picture by title: the large boards' own widths, the small boards' */
const CUT_KIND: Record<string, string> = { trk_finish: 'finish', trk_results: 'results' };
const CUT_ROWS = 3;
/**
 * The knockout additions of the titles (v10, from 12 Dec): fields the older titles lack are not sent to them.
 * KTITLE: the header's title in place of GROUP A · RACE 2 (the small boards); GROUP on the large ones, centred alone.
 * CUT k / CUTGLOW k: the white line under place k and its flash (~GLOW k: written by Show control only while the
 *   title's in, out or grow animation plays it). KTIME k / LKTIME: the result's times left of the pills.
 * FINBG k / FINT k: the FINALIST tab beside place k (Show control's FINALIST key slides them in and out).
 * MEDAL k: gold, silver, bronze under the place numbers of the first three home (v12; Show control's MEDALS key).
 * KOBG k / KOD k / KOL k: the race result's pill, GRAND FINAL (light, dark text) or PETIT FINAL (outline, light text).
 */
export function knockoutFields(f: F, id: string, ctx: FieldContext) {
  const ko = ctx.knockout;
  const on = !!ko?.on;
  const title = on ? (ko!.title.trim() || ctx.groupLabel).toUpperCase() : '';
  const piece = (name: string) => (ctx.koPiece ? ctx.koPiece(name) : name);
  const has = (k: number) => !!(f.get(`POS ${k}.Text`) ?? '').trim();
  f.set('KTITLE.Text', title);
  if (on) {
    for (const k of ['LGROUP', 'GROUPNO', 'LRACE', 'RACENO']) f.set(`${k}.Text`, '');
    if (f.has('GROUP.Text')) f.set('GROUP.Text', title);
    if (f.has('RACETITLE.Text')) f.set('RACETITLE.Text', '');
  }
  // the line under place `cut`, once there is a boat below it (timing at mark: as the board grows to it)
  const cut = Math.max(0, Math.min(CUT_ROWS, Math.round(ko?.cut ?? 0)));
  const kind = CUT_KIND[id] ?? 'small';
  for (let k = 1; k <= CUT_ROWS; k++) {
    const show = k === cut && has(k) && has(k + 1);
    f.set(`CUT ${k}.Source`, show ? piece(`cut${kind}`) : '');
    // the flash round the line: in the title only while it comes in, goes out or grows to the row below the line
    // (Show control cutFlash writes it from ~GLOW k and blanks it again: a title at rest shows every element whole)
    f.set(`CUTGLOW ${k}.Source`, '');
    f.set(`~GLOW ${k}`, show ? piece(`glow${kind}`) : '');
  }
  // the places that go on: those above the line (the top two without one)
  const places = cut || 2;
  const fin = !!ko?.finalist;
  for (let k = 1; k <= CUT_ROWS; k++) {
    const show = fin && k <= places && has(k);
    f.set(`FINBG ${k}.Source`, show ? piece('finalist') : '');
    f.set(`FINT ${k}.Text`, show ? txt(ctx, 'finalist') : '');
  }
  // medals: the first three home (leaderboard, names board, timing at the finish, the result)
  const big = id === 'trk_finish';
  for (let k = 1; k <= 3; k++) {
    const show = !!ko?.medals && has(k) && f.get(`~DONE ${k}`) === '1';
    f.set(`MEDAL ${k}.Source`, show ? piece(`medal${k}${big ? 'b' : 's'}`) : '');
  }
  // the race result: no points, the final each place goes to (boats with a time or out of the race)
  if (id === 'trk_finish') {
    const labels = on && ko?.labels !== false;
    if (on) f.set('LPTS.Text', '');
    f.set('LKTIME.Text', labels ? f.get('LTIME.Text') ?? '' : '');
    for (let k = 1; k <= ROWS; k++) {
      const done = labels && !!(f.get(`TIME ${k}.Text`) ?? '').trim();
      const grand = k <= places;
      if (on) f.set(`PTS ${k}.Text`, '');
      // the time moved left of the pill (KTIME k of the v11 result title; Show control blanks TIME k where it is there)
      f.set(`KTIME ${k}.Text`, labels ? f.get(`TIME ${k}.Text`) ?? '' : '');
      if (k > 4) continue;
      f.set(`KOBG ${k}.Source`, done ? piece(grand ? 'kogrand' : 'kopetit') : '');
      f.set(`KOD ${k}.Text`, done && grand ? txt(ctx, 'grandFinal') : '');
      f.set(`KOL ${k}.Text`, done && !grand ? txt(ctx, 'petitFinal') : '');
    }
  }
}

export function fieldsFor(id: string, s: FeedSnapshot, ctx: FieldContext): F | null {
  // the graphic's bars switched off in the tab: its rows dark (the fields emptied, not left as they were)
  if (ctx.rowBg && ctx.barsOn && !ctx.barsOn(id)) ctx = { ...ctx, rowBg: () => '' };
  const f = graphicFields(id, s, ctx);
  if (!f) return null;
  const all = new Map([...textFields(id, ctx), ...f]);
  knockoutFields(all, id, ctx);
  centreHeader(all, id);
  return all;
}

function graphicFields(id: string, s: FeedSnapshot, ctx: FieldContext): F | null {
  switch (id) {
    case 'trk_countdown': return countdownFields(s, ctx);
    case 'trk_clock': return clockFields(s, ctx);
    case 'trk_leader': return leaderFields(s, ctx, true); // with TOT n: the points bar folded behind the board
    case 'trk_points': return leaderFields(s, ctx, true);
    case 'trk_points_q': return leaderFields(s, ctx, true, false, true);
    // the leaderboard that opens with the full names (TEAM n); Show control writes the fields of the state on air
    case 'trk_names': return leaderFields(s, ctx);
    case 'trk_projected': return leaderFields(s, ctx, true, true);
    case 'trk_progress': return progressFields(s, ctx);
    case 'trk_h2h': return h2hFields(s, ctx);
    case 'trk_stats': return statsFields(s, ctx);
    case 'trk_chart': return chartFields(s, ctx);
    case 'trk_finish': return finishFields(s, ctx);
    case 'trk_marks': return marksFields(s, ctx);
    case 'trk_marks_points': return marksFields(s, ctx, true);
    case 'trk_results': return resultsFields(s, ctx);
  }
  return null;
}
