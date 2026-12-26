/**
 * TRACKING GFX calculations. Pure functions only (no I/O, no clock): every input comes in as an argument,
 * so the same code runs on the live API, on a recording, on an archive replay and on synthetic races, and is tested.
 */
import { GrActor, GrLiveFrame, GrRank, GrRawPos, GrSplitMark } from './parse.js';
import { LatLng, bearing, distance, headingDelta, toXY } from './geo.js';

export const MS_TO_KN = 1.943844;

// ---------- formatting ----------

/** 65 → "01:05", 3725 → "1:02:05". */
export function fmtClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

/** Gap in seconds as "+0:10" / "+1:05:00". */
export function fmtGapTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `+${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `+${m}:${String(sec).padStart(2, '0')}`;
}

/** Distance gap in whole metres, always: "+4 m", "+124 m", "+12345 m". */
export function fmtGapMeters(m: number): string {
  if (!Number.isFinite(m) || m < 0) return '';
  return `+${Math.round(m)} m`;
}

// ---------- leaderboard (distance to leader) ----------

export interface BoardRow {
  actorId: string; nationality: string; name: string; startNumber: string;
  position: number; distance: number; gapMeters: number; apiGap: number | null;
  speedKn: number; finished: boolean; finishTime: string; raceTimeS: number | null; gapToWinnerS: number | null;
  secondsSinceData: number | null; stale: boolean;
  /** a team of the dashboard's group shown while GeoRacing has no boats (no race yet): no position data */
  roster?: boolean;
  /** out of the race, set by hand (BOAT_STATUS: DNF, RET, OCS…): last on the boards, the code instead of its gap, no points */
  status?: string;
}

/**
 * What can take a boat out of a race (Racing Rules of Sailing, Appendix A scoring abbreviations): on the boards the
 * code instead of the boat's gap, the boat last, no race points (Adam, 9 Dec).
 */
export const BOAT_STATUS: { code: string; label: string }[] = [
  { code: 'DNF', label: 'Did not finish' },
  { code: 'RET', label: 'Retired' },
  { code: 'DNS', label: 'Did not start' },
  { code: 'DNC', label: 'Did not come to the start' },
  { code: 'OCS', label: 'On course side at the start (did not return)' },
  { code: 'UFD', label: 'U flag disqualification (start)' },
  { code: 'BFD', label: 'Black flag disqualification (start)' },
  { code: 'NSC', label: 'Did not sail the course' },
  { code: 'DSQ', label: 'Disqualified' },
  { code: 'DNE', label: 'Disqualification not excludable' },
];

/** The boats out of the race (actor id → code) last, in the order they were in, the places counted again. */
export function withStatus(rows: BoardRow[], status?: Record<string, string>): BoardRow[] {
  if (!status || !rows.some((r) => status[r.actorId])) return rows;
  const out = rows.map((r) => (status[r.actorId] ? { ...r, status: status[r.actorId] } : r));
  return [...out.filter((r) => !r.status), ...out.filter((r) => r.status)].map((r, i) => ({ ...r, position: i + 1 }));
}

export interface BoardInput {
  ranks?: GrRank[] | null; live?: GrLiveFrame | null; actors?: GrActor[]; startTime?: string;
  /** seconds without GPS data after which a boat is shown as NO DATA */
  staleAfterS?: number; now?: number;
}

/**
 * One row per boat, in race order: finished boats by finish time, then the others by GeoRacing rank
 * (falling back to distance sailed along the course). Gap = metres behind the leader along the course.
 */
export function leaderboard(inp: BoardInput): BoardRow[] {
  const staleAfter = inp.staleAfterS ?? 30;
  const actors = new Map((inp.actors ?? []).map((a) => [a.id, a]));
  const start = Date.parse(inp.startTime ?? '');
  const now = inp.now ?? Date.now();
  let rows: BoardRow[] = [];
  // age of each boat's data from the live frame (frame time − its last raw GPS time): measured on GeoRacing's own clock,
  // so it holds whatever ranks' gap_last_data means mid-race; ranks' value only when the frame lacks the boat
  const liveAge = new Map<string, number>();
  const frameT = Date.parse(inp.live?.time ?? '');
  for (const p of inp.live?.positions ?? []) {
    const last = Date.parse(p.lastDataTime);
    if (Number.isFinite(last)) liveAge.set(String(p.id), Math.max(0, ((Number.isFinite(frameT) ? frameT : now) - last) / 1000));
  }
  if (inp.ranks?.length) {
    rows = inp.ranks.map((r) => ({
      actorId: r.id, nationality: r.nationality || actors.get(r.id)?.nationality || '', name: r.name || actors.get(r.id)?.name || '',
      startNumber: r.startNumber, position: r.rank, distance: r.distance, gapMeters: 0, apiGap: r.gap, speedKn: r.speedKn || r.speedMs * MS_TO_KN,
      finished: !!r.finishTime, finishTime: r.finishTime, raceTimeS: null, gapToWinnerS: null,
      secondsSinceData: liveAge.get(String(r.id)) ?? (Number.isFinite(r.gapLastData) ? r.gapLastData : null), stale: false,
    }));
  } else if (inp.live) {
    rows = inp.live.positions.filter((p) => p.type === 1).map((p) => {
      const a = actors.get(p.id);
      return {
        actorId: p.id, nationality: a?.nationality ?? '', name: a?.name ?? p.id, startNumber: a?.startNumber ?? '',
        position: p.rank, distance: p.distance, gapMeters: 0, apiGap: p.gapDistance || null, speedKn: p.speed * MS_TO_KN,
        finished: !!p.finishTime, finishTime: p.finishTime, raceTimeS: null, gapToWinnerS: null,
        secondsSinceData: liveAge.get(String(p.id)) ?? null, stale: false,
      };
    });
  }
  if (!rows.length) return [];
  rows.sort((a, b) => {
    if (a.finished !== b.finished) return a.finished ? -1 : 1;
    if (a.finished && b.finished) return Date.parse(a.finishTime) - Date.parse(b.finishTime);
    if (a.position !== b.position) return a.position - b.position;
    return b.distance - a.distance;
  });
  const lead = rows[0];
  const winner = rows.find((r) => r.finished);
  const winnerT = winner ? Date.parse(winner.finishTime) : NaN;
  rows.forEach((r, i) => {
    r.position = i + 1;
    r.gapMeters = Math.max(0, lead.distance - r.distance);
    if (r.finished) {
      const ft = Date.parse(r.finishTime);
      r.raceTimeS = Number.isFinite(start) ? (ft - start) / 1000 : null;
      r.gapToWinnerS = Number.isFinite(winnerT) ? (ft - winnerT) / 1000 : null;
    }
    r.stale = !r.finished && r.secondsSinceData != null && r.secondsSinceData > staleAfter;
  });
  return rows;
}

// ---------- distance along the course (sailing) ----------

export interface CourseLeg {
  from: LatLng; to: LatLng; len: number; before: number;
  /** the direction progress is measured in (degrees), when it is not the line to the next mark: the wind axis on a beat
   * or a run (windLegs). `len` is then the next mark's distance along it. */
  axis?: number;
}

/** The legs between consecutive marks (a gate counts at its middle), each with the course length before it.
 * null when a mark has no position. */
export function legAxes(marks: (LatLng | null)[]): CourseLeg[] | null {
  if (marks.length < 2 || marks.some((m) => !m)) return null;
  const legs: CourseLeg[] = [];
  let before = 0;
  for (let i = 1; i < marks.length; i++) {
    const len = distance(marks[i - 1]!, marks[i]!);
    legs.push({ from: marks[i - 1]!, to: marks[i]!, len, before });
    before += len;
  }
  return legs;
}

/**
 * How far a boat has come along the course, in metres from the start, the way sailors measure it: on its
 * current leg (after `passed` marks, start included) only its progress along the leg's axis counts, i.e. the
 * boat's position projected onto the line from the last mark to the next one. Being out to one side of the
 * course (on a layline, on the other gybe) costs nothing; being nearer the next mark along the axis does. The
 * legs before it count in full. Course set to the wind: the leg axis is the wind axis on beats and runs.
 */
export function alongCourse(legs: CourseLeg[], passed: number, pos: LatLng): number {
  const total = legs.at(-1)!.before + legs.at(-1)!.len;
  if (passed > legs.length) return total;
  const leg = legs[Math.min(legs.length - 1, Math.max(0, passed - 1))];
  if (leg.len <= 0) return leg.before;
  const p = toXY(leg.from, pos);
  let along: number;
  if (leg.axis != null) {
    const t = (leg.axis * Math.PI) / 180;
    along = p.x * Math.sin(t) + p.y * Math.cos(t);
  } else {
    const a = toXY(leg.from, leg.to);
    along = (p.x * a.x + p.y * a.y) / leg.len;
  }
  return leg.before + Math.max(0, Math.min(leg.len, along));
}

// ---------- wind (sailing) ----------

/** How far off the wind the boats sail, degrees: 42° on a beat, 35° off dead downwind on a run (145° true wind angle). */
export const TACK_ANGLE = { up: 42, down: 35 };
/** The angles as set in the race control beside the tracking map (Wind & laylines, Adam 11 Dec): up = off the wind on a beat, down = off dead
 * downwind on a run. Larger = the boats sail further off the axis: the laylines open wider and the distance on the
 * tacks (gybes) grows (1 / cos angle); smaller = a narrower cone, nearer the straight line. */
export type TackAngles = { up: number; down: number };
/** A leg within this many degrees of the wind (or of dead downwind) is a beat (a run) and is measured on the wind axis. */
const WIND_LEG = 45;

/** The bearing of a leg's line, mark to mark, degrees 0–360 (in the same flat projection as alongCourse). */
export function legBearing(leg: Pick<CourseLeg, 'from' | 'to'>): number {
  const a = toXY(leg.from, leg.to);
  return ((Math.atan2(a.x, a.y) * 180) / Math.PI + 360) % 360;
}

/** The leg's offset from the wind axis: + when the wind axis is to the right of the line to the mark. Beats against
 * the wind direction `wind` (where it blows from), runs against wind + 180; null = a reach, measured mark to mark. */
export function windOffset(leg: Pick<CourseLeg, 'from' | 'to'>, wind: number): { offset: number; up: boolean } | null {
  const b = legBearing(leg);
  const up = headingDelta(b, wind);
  if (Math.abs(up) <= WIND_LEG) return { offset: up, up: true };
  const down = headingDelta(b, wind + 180);
  if (Math.abs(down) <= WIND_LEG) return { offset: down, up: false };
  return null;
}

/**
 * The legs measured the way the wind is, not the way the marks lie: on a beat progress counts towards the wind
 * (straight into where it blows from), on a run straight downwind, so a wind shift with the marks left where they were
 * puts the boat on the favoured side ahead, as on the water. Each leg's length becomes the next mark's distance along
 * that axis and the course length before it follows. Reaches stay mark to mark. `wind`: where it blows from, degrees.
 */
export function windLegs(legs: CourseLeg[], wind: number | null | undefined): CourseLeg[] {
  if (wind == null || !Number.isFinite(wind)) return legs;
  let before = 0;
  return legs.map((leg) => {
    const w = windOffset(leg, wind);
    const out: CourseLeg = w
      ? { ...leg, before, axis: (legBearing(leg) + w.offset + 360) % 360, len: leg.len * Math.cos((w.offset * Math.PI) / 180) }
      : { ...leg, before };
    before += out.len;
    return out;
  });
}

/**
 * A boat's course over ground lately, from where it went (not the heading it reports): the line from its position
 * `windowS` seconds before its latest one to that one. null when it moved less than `minM` (stopped, no data), when the
 * latest point is older than `maxAgeS` before `now`, or when it was turning (a tack, a gybe, a mark): the two halves
 * of the window more than 20° apart.
 */
export function recentCog(track: GrRawPos[], now: number, windowS = 16, minM = 25, maxAgeS = 15): number | null {
  if (track.length < 3) return null;
  const last = track.at(-1)!;
  const t1 = Date.parse(last.time);
  if (!Number.isFinite(t1) || now - t1 > maxAgeS * 1000) return null;
  const at = (t: number) => {
    let i = track.length - 1;
    while (i > 0 && Date.parse(track[i].time) > t) i--;
    return track[i];
  };
  const first = at(t1 - windowS * 1000), mid = at(t1 - (windowS * 1000) / 2);
  if (Date.parse(first.time) > t1 - windowS * 500 || mid === first || mid === last) return null;
  if (distance(first, last) < minM) return null;
  const a = bearing(first, mid), b = bearing(mid, last);
  if (Math.abs(headingDelta(a, b)) > 20) return null;
  return bearing(first, last);
}

/**
 * The distance a boat still has to sail to a mark, the way the tracking measures it: straight to it on a reach or once
 * it can lay it, but on a beat (the mark less than TACK_ANGLE.up off the wind) along its two tacks, to the layline and
 * up it, and on a run (less than TACK_ANGLE.down off dead downwind) along its two gybes. Whichever way the boat splits
 * it, the tacks add up to the same: the straight line × cos(its angle off the wind axis) / cos(tack angle). In the
 * middle of a beat that is 1.35 × the straight line; on the layline the two are equal. `wind`: where it blows from;
 * null = the straight line.
 */
export function sailingDistance(from: LatLng, to: LatLng, wind: number | null | undefined, tack: TackAngles = TACK_ANGLE): number {
  const d = distance(from, to);
  if (wind == null || !Number.isFinite(wind) || d === 0) return d;
  const b = bearing(from, to);
  const up = Math.abs(headingDelta(wind, b)), down = Math.abs(headingDelta(wind + 180, b));
  const [off, A] = up < tack.up ? [up, tack.up] : down < tack.down ? [down, tack.down] : [0, 0];
  if (!A) return d;
  const rad = Math.PI / 180;
  return (d * Math.cos(off * rad)) / Math.cos(A * rad);
}

/** Mean of directions (degrees), weighted; null when they cancel out. */
export function circularMean(dirs: { dir: number; w: number }[]): number | null {
  let x = 0, y = 0;
  for (const d of dirs) { x += Math.sin((d.dir * Math.PI) / 180) * d.w; y += Math.cos((d.dir * Math.PI) / 180) * d.w; }
  if (Math.hypot(x, y) < 1e-9) return null;
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
}

/**
 * The wind direction (where it blows from, degrees) as the boats show it: on a beat they sail TACK_ANGLE.up either side
 * of the wind, on a run TACK_ANGLE.down either side of dead downwind, so the two tacks' courses over ground lie
 * symmetric about the wind axis. For each beat and run, finds the axis the boats' courses fit best (each boat counts
 * the nearer tack, a boat far off both, turning or rounding, counts a fixed amount) and the legs' winds average by
 * the boats on them. Which legs are beats: by `prev` (the wind found before) when there is one, else the first leg
 * and the ones near its direction. Without `prev`, a leg whose boats are all on one tack says nothing (the wind
 * could be either side). null = no beat or run with boats to tell.
 */
export function estimateWind(legs: CourseLeg[], boats: { leg: number; cog: number }[], prev: number | null = null, tack: TackAngles = TACK_ANGLE): number | null {
  const found: { dir: number; w: number }[] = [];
  const first = legBearing(legs[0]);
  legs.forEach((leg, i) => {
    const cogs = boats.filter((b) => b.leg === i).map((b) => b.cog);
    if (!cogs.length) return;
    const b = legBearing(leg);
    let up: boolean;
    if (prev != null) {
      const w = windOffset(leg, prev);
      if (!w) return; // a reach
      up = w.up;
    } else up = Math.abs(headingDelta(first, b)) <= 90;
    const axis = up ? b : (b + 180) % 360; // the wind if the leg were laid square to it
    const A = up ? tack.up : tack.down;
    // the boats sail towards the mark: on a beat into the wind (axis ± A), on a run away from it (axis + 180 ± A)
    const rel = cogs.map((c) => headingDelta(up ? axis : axis + 180, c));
    const prior = prev != null ? headingDelta(axis, prev) : 0;
    const cost = (d: number) => rel.reduce((s, r) => s + Math.min(25, Math.abs(r - d - A), Math.abs(r - d + A)), 0) / rel.length + 0.02 * Math.abs(d - prior);
    let best = 0, bestCost = Infinity;
    for (let d = -WIND_LEG; d <= WIND_LEG; d += 0.5) { const c = cost(d); if (c < bestCost) { best = d; bestCost = c; } }
    const near = rel.filter((r) => Math.min(Math.abs(r - best - A), Math.abs(r - best + A)) < 15);
    if (near.length < Math.max(1, rel.length / 2)) return; // the boats fit no wind: a reach, a start, a muddle
    const plus = near.filter((r) => Math.abs(r - best - A) < Math.abs(r - best + A)).length;
    if (prev == null && (plus === 0 || plus === near.length)) return; // one tack only: the wind could be either side
    found.push({ dir: (axis + best + 360) % 360, w: near.length });
  });
  return circularMean(found);
}

/**
 * The board again with the boats still racing ordered and spaced by distance along the course (`along`, by
 * actor id; boats missing from it keep GeoRacing's distance). Finished boats stay first, by finish time.
 * Gap to the leader = how much further along the course the leader is.
 */
export function reorderByCourse(rows: BoardRow[], along: Map<string, number>): BoardRow[] {
  if (!along.size) return rows;
  const done = rows.filter((r) => r.finished);
  const measured = rows.filter((r) => !r.finished && along.has(r.actorId)).map((r) => ({ ...r, distance: along.get(r.actorId)! }));
  measured.sort((a, b) => b.distance - a.distance || a.position - b.position);
  // a boat with no position (no data, NO DATA) goes after the measured ones in its GeoRacing order: its GeoRacing
  // distance is on another scale (metres sailed), so it is never compared with the along-course ones
  const unmeasured = rows.filter((r) => !r.finished && !along.has(r.actorId)).map((r) => ({ ...r, gapMeters: r.apiGap ?? r.gapMeters }));
  const out = [...done, ...measured, ...unmeasured];
  const lead = measured[0];
  out.forEach((r, i) => { r.position = i + 1; if (lead && !r.finished && along.has(r.actorId)) r.gapMeters = Math.max(0, lead.distance - r.distance); });
  return out;
}

// ---------- the board as shown: refreshed every few seconds, places settled ----------

/**
 * Keeps the board steady on air. Distances are refreshed every `refreshMs` (not every second), and a change of
 * places is shown only once it has held for `settleMs` (two refreshes): in a close fight two boats swapping and
 * swapping back within seconds do not make the rows jump. Every pair of boats settles by itself: in a big fleet some
 * pair is always swapping, and that must not hold the others back. A boat finishing is shown at once. `key` (race id,
 * source) or the clock going back starts it again.
 */
export class BoardSmoother {
  private shown: BoardRow[] | null = null;
  private at = -Infinity;
  /** boats that have got ahead of one shown above them: 'ahead>behind' and since when */
  private pending = new Map<string, number>();
  private key = '';
  constructor(public refreshMs = 2000, public settleMs = 2000) {}
  /** the next update shows the board as it is at once (times put right by hand) */
  reset() { this.shown = null; }

  /** rows to show; `moved` = the places (1…) whose boat changed with this update (empty = none), `rose` = those of
   * them whose new boat came up from a place lower down (it gained places; the others' new boat lost places) */
  update(raw: BoardRow[], now: number, key: string): { rows: BoardRow[]; moved: number[]; rose: number[] } {
    const order = (rows: BoardRow[]) => rows.map((r) => r.actorId).join(',');
    if (key !== this.key || !this.shown || now < this.at) {
      this.key = key; this.shown = raw; this.at = now; this.pending.clear();
      return { rows: raw, moved: [], rose: [] };
    }
    if (now - this.at < this.refreshMs) return { rows: this.shown, moved: [], rose: [] };
    this.at = now;
    const prev = this.shown;
    const rawOrder = order(raw);
    const finishedNow = raw.filter((r) => r.finished).map((r) => r.actorId).join(',');
    const finishedBefore = prev.filter((r) => r.finished).map((r) => r.actorId).join(',');
    const sameBoats = raw.length === prev.length && raw.every((r) => prev.some((p) => p.actorId === r.actorId));
    let commit = rawOrder === order(prev) || finishedNow !== finishedBefore || !sameBoats;
    const settled = prev.map((r) => r.actorId);
    if (!commit) {
      const place = new Map(raw.map((r, k) => [r.actorId, k])), since = new Map<string, number>();
      prev.forEach((above, k) => { for (const below of prev.slice(k + 1)) if (place.get(below.actorId)! < place.get(above.actorId)!) { const p = `${below.actorId}>${above.actorId}`; since.set(p, this.pending.get(p) ?? now); } });
      this.pending = since;
      const held = (below: string, above: string) => { const t = since.get(`${below}>${above}`); return t != null && now - t >= this.settleMs; };
      for (let swapped = true; swapped;) {
        swapped = false;
        for (let k = 1; k < settled.length; k++) if (held(settled[k], settled[k - 1])) { [settled[k - 1], settled[k]] = [settled[k], settled[k - 1]]; swapped = true; }
      }
      commit = settled.join(',') === rawOrder;
    }
    const steps = (rows: BoardRow[]) => {
      const moved = sameBoats ? rows.map((r, i) => (prev[i]?.actorId !== r.actorId ? i + 1 : 0)).filter(Boolean) : [];
      return { rows, moved, rose: moved.filter((k) => prev.findIndex((p) => p.actorId === rows[k - 1].actorId) > k - 1) };
    };
    if (commit) {
      this.pending.clear();
      this.shown = raw;
      return steps(raw);
    }
    // places settled so far, distances of now. A boat that has got ahead of the one shown above it (the pass not
    // shown yet) shows that boat's gap, never a smaller one: +12 m over +8 m read as a mistake on air (Adam, 7 Dec)
    const byId = new Map(raw.map((r) => [r.actorId, r]));
    const rows = settled.map((id, i) => ({ ...byId.get(id)!, position: i + 1 }));
    const lead = rows.find((r) => !r.finished);
    let floor = 0;
    if (lead) for (const r of rows) if (!r.finished && r.gapMeters != null) { r.gapMeters = Math.max(floor, lead.distance - r.distance); floor = r.gapMeters; }
    this.shown = rows;
    return steps(rows);
  }
}

// ---------- projected points ----------

export interface StandingIn {
  teamId: string; points: number;
  /** its score in each race before this one, in race order (ties: RRS A8) */
  scores?: number[];
}
export interface ProjectedRow { teamId: string; points: number; racePoints: number; projected: number; position: number; previousPosition: number; move: number }

/**
 * Group standing if the race finished in the current order. `liveOrder` = team ids in race order,
 * `pointsByPlace[i]` = points for place i+1. Higher total = better (as in the Results tab); ties keep
 * the order of the current standing.
 */
/**
 * RRS A8 between two boats level on points (higher scores better): < 0 when `a` ranks ahead. A8.1: their race scores
 * listed best to worst, the first point of difference decides. A8.2: still level, the score of the last race, then
 * the one before, and so on. 0: still level.
 */
export function tieA8(a: number[], b: number[]): number {
  const sa = [...a].sort((x, y) => y - x), sb = [...b].sort((x, y) => y - x);
  for (let i = 0; i < Math.max(sa.length, sb.length); i++) { const d = (sb[i] ?? 0) - (sa[i] ?? 0); if (d) return d; }
  for (let i = Math.max(a.length, b.length) - 1; i >= 0; i--) { const d = (b[i] ?? 0) - (a[i] ?? 0); if (d) return d; }
  return 0;
}

/**
 * penalty: points off a team's score in this race (e.g. −1 for a late declaration, Adam 11 Dec), team id → points.
 * It counts only once the race is sailed: while the race has no order yet (before the start) nothing is taken off.
 */
export function projectedStanding(standing0: StandingIn[], liveOrder: string[], pointsByPlace: number[], penalty?: Map<string, number>): ProjectedRow[] {
  // a boat of the race with no row in the Results tab yet counts with 0 points, after the teams there
  const known = new Set(standing0.map((s) => s.teamId));
  const standing = [...standing0, ...liveOrder.filter((id) => !known.has(id)).map((teamId) => ({ teamId, points: 0 }))];
  const prev = new Map(standing.map((s, i) => [s.teamId, i]));
  const rows = standing.map((s) => {
    const place = liveOrder.indexOf(s.teamId);
    const racePoints = (place >= 0 ? pointsByPlace[place] ?? 0 : 0) + (liveOrder.length ? penalty?.get(s.teamId) ?? 0 : 0);
    return { teamId: s.teamId, points: s.points, racePoints, projected: Math.round((s.points + racePoints) * 100) / 100, position: 0, previousPosition: (prev.get(s.teamId) ?? 0) + 1, move: 0 };
  });
  // ties broken by RRS A8 (Adam, 9 Dec), the race now counted as the last race: A8.1 the race scores best to worst,
  // the first difference decides; A8.2 then the scores of the last race, the one before… The higher score is better.
  // Only teams whose earlier race scores are known (the results' columns) are compared so; else the standing's order.
  const scores = new Map(standing.filter((s) => (s as StandingIn).scores).map((s) => [s.teamId, [...(s as StandingIn).scores!, rows.find((r) => r.teamId === s.teamId)!.racePoints]]));
  const a8 = (a: string, b: string) => (scores.has(a) && scores.has(b) ? tieA8(scores.get(a)!, scores.get(b)!) : 0);
  rows.sort((a, b) => b.projected - a.projected || a8(a.teamId, b.teamId) || a.previousPosition - b.previousPosition);
  // teams level on points before the race share their place: moving within that block is no move (in race 1 every
  // team has 0, so the arrows would only show the race order)
  rows.forEach((r, i) => {
    r.position = i + 1;
    const lo = 1 + standing.filter((s) => s.points > r.points).length;
    const hi = standing.filter((s) => s.points >= r.points).length;
    r.move = r.position < lo ? lo - r.position : r.position > hi ? hi - r.position : 0;
  });
  return rows;
}

// ---------- timing at marks ----------

export interface MarkRow { rank: number; nationality: string; name: string; startNumber: string; time: string; seconds: number; label: string }
export interface MarkTiming { markId: string; markName: string; role: string; index: number; count: number; rows: MarkRow[] }

/**
 * The last mark the leader has passed, with every boat that passed it. For the first boat GeoRacing's `gap`
 * is the race time; for the others it is the time behind the first boat at that mark.
 */
export function marksTiming(splits: GrSplitMark[], opts: { includeStart?: boolean; markId?: string } = {}): MarkTiming | null {
  const list = splits.filter((m) => opts.includeStart || m.role !== 'start');
  const withData = list.filter((m) => m.splits.length);
  const mark = opts.markId ? list.find((m) => m.id === opts.markId) : withData.at(-1);
  if (!mark) return null;
  return {
    markId: mark.id, markName: mark.name, role: mark.role, index: list.indexOf(mark) + 1, count: list.length,
    rows: mark.splits.map((s, i) => ({
      rank: s.rank, nationality: s.nationality, name: s.name, startNumber: s.startNumber, time: s.time, seconds: s.gap,
      label: i === 0 ? fmtClock(s.gap) : fmtGapTime(s.gap),
    })),
  };
}

// ---------- track statistics (manoeuvres, distance sailed) ----------

export interface TrackStats { distanceM: number; maneuvers: number; maxSpeedKn: number; avgSpeedKn: number; points: number }

/**
 * Statistics of one boat's raw track. Points closer than 0.5 s are merged, jumps faster than `maxSpeedMs`
 * are dropped as GPS glitches. A manoeuvre (tack or gybe) = the course over ground turns by more than
 * `turnDeg` between the `windowS` seconds before and after a moment, and stays turned; turns closer than
 * `minGapS` count once. Speeds below 1 m/s give no course and are ignored (boat stopped, pre-start drifting).
 */
export function trackStats(points: GrRawPos[], o: { maxSpeedMs?: number; turnDeg?: number; windowS?: number; minGapS?: number; from?: number; to?: number } = {}): TrackStats {
  const maxSpeed = o.maxSpeedMs ?? 15, turnDeg = o.turnDeg ?? 60, win = o.windowS ?? 10, minGap = o.minGapS ?? 20;
  const pts = points
    .map((p) => ({ t: Date.parse(p.time), lat: p.lat, lng: p.lng, s: p.speed }))
    .filter((p) => Number.isFinite(p.t) && (o.from == null || p.t >= o.from) && (o.to == null || p.t <= o.to))
    .sort((a, b) => a.t - b.t);
  const clean: typeof pts = [];
  for (const p of pts) {
    const prev = clean.at(-1);
    if (prev) {
      const dt = (p.t - prev.t) / 1000;
      if (dt < 0.5) continue;
      if (distance(prev, p) / dt > maxSpeed) continue;
    }
    clean.push(p);
  }
  let dist = 0, maxSp = 0;
  const cog: { t: number; h: number }[] = [];
  for (let i = 1; i < clean.length; i++) {
    const a = clean[i - 1], b = clean[i];
    const dt = (b.t - a.t) / 1000;
    const d = distance(a, b);
    if (dt <= 10) dist += d;
    const sp = d / dt;
    if (dt <= 5) maxSp = Math.max(maxSp, sp);
    if (sp >= 1 && dt <= 5) cog.push({ t: (a.t + b.t) / 2, h: bearing(a, b) });
  }
  // circular mean of headings in [t0, t1)
  const meanH = (t0: number, t1: number) => {
    let x = 0, y = 0, n = 0;
    for (const c of cog) if (c.t >= t0 && c.t < t1) { x += Math.cos((c.h * Math.PI) / 180); y += Math.sin((c.h * Math.PI) / 180); n++; }
    return n >= 3 ? (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 : null;
  };
  let maneuvers = 0;
  let lastTurn = -Infinity;
  let best: { t: number; d: number } | null = null;
  for (const c of cog) {
    const before = meanH(c.t - (win + 5) * 1000, c.t - 3000);
    const after = meanH(c.t + 3000, c.t + (win + 5) * 1000);
    const d = before == null || after == null ? 0 : Math.abs(headingDelta(before, after));
    if (d > turnDeg) {
      if (!best || c.t - best.t > minGap * 1000) {
        if (best && best.t - lastTurn > minGap * 1000) { maneuvers++; lastTurn = best.t; }
        best = { t: c.t, d };
      } else if (d > best.d) best = { t: c.t, d };
    }
  }
  if (best && best.t - lastTurn > minGap * 1000) maneuvers++;
  const dur = clean.length > 1 ? (clean.at(-1)!.t - clean[0].t) / 1000 : 0;
  return { distanceM: dist, maneuvers, maxSpeedKn: maxSp * MS_TO_KN, avgSpeedKn: dur ? (dist / dur) * MS_TO_KN : 0, points: clean.length };
}

// ---------- distance along the course (replay and fallback calculator) ----------

export interface CourseMark { id: string; name: string; role: string; pos: LatLng }

/** Cumulative course distance at each mark (index 0 = start = 0 m). */
export function courseLegs(marks: CourseMark[]) {
  const cum = [0];
  for (let i = 1; i < marks.length; i++) cum.push(cum[i - 1] + distance(marks[i - 1].pos, marks[i].pos));
  return { cum, total: cum.at(-1) ?? 0 };
}

/**
 * Distance sailed along the course: full legs already completed plus the progress on the current leg along
 * its axis (alongCourse). `passed` = how many course marks the boat has passed (1 = crossed the start).
 */
export function courseDistance(marks: CourseMark[], passed: number, pos: LatLng): number {
  const { cum, total } = courseLegs(marks);
  if (passed <= 0) return 0;
  if (passed >= marks.length) return total;
  // progress on the leg's axis (alongCourse), not "how much closer to the mark"
  return alongCourse(legAxes(marks.map((m) => m.pos))!, passed, pos);
}
