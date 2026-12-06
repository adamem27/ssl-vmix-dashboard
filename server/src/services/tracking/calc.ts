/**
 * TRACKING GFX calculations. Pure functions only (no I/O, no clock): every input comes in as an argument,
 * so the same code runs on the live API, on a recording, on an archive replay and on synthetic races, and is tested.
 */
import { GrActor, GrLiveFrame, GrRank, GrRawPos, GrSplitMark } from './parse.js';
import { LatLng, bearing, distance, headingDelta } from './geo.js';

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

/** Distance gap in metres: "+124 m", under 10 m "+<10 m", over 9.5 km "+9.6 km". */
export function fmtGapMeters(m: number): string {
  if (!Number.isFinite(m) || m < 0) return '';
  if (m < 10) return '+<10 m';
  if (m >= 9950) return `+${(m / 1000).toFixed(1)} km`;
  return `+${Math.round(m)} m`;
}

// ---------- leaderboard (distance to leader) ----------

export interface BoardRow {
  actorId: string; nationality: string; name: string; startNumber: string;
  position: number; distance: number; gapMeters: number; apiGap: number | null;
  speedKn: number; finished: boolean; finishTime: string; raceTimeS: number | null; gapToWinnerS: number | null;
  secondsSinceData: number | null; stale: boolean;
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
  if (inp.ranks?.length) {
    rows = inp.ranks.map((r) => ({
      actorId: r.id, nationality: r.nationality || actors.get(r.id)?.nationality || '', name: r.name || actors.get(r.id)?.name || '',
      startNumber: r.startNumber, position: r.rank, distance: r.distance, gapMeters: 0, apiGap: r.gap, speedKn: r.speedKn || r.speedMs * MS_TO_KN,
      finished: !!r.finishTime, finishTime: r.finishTime, raceTimeS: null, gapToWinnerS: null,
      secondsSinceData: Number.isFinite(r.gapLastData) ? r.gapLastData : null, stale: false,
    }));
  } else if (inp.live) {
    const frameTime = Date.parse(inp.live.time);
    rows = inp.live.positions.filter((p) => p.type === 1).map((p) => {
      const a = actors.get(p.id);
      const last = Date.parse(p.lastDataTime);
      return {
        actorId: p.id, nationality: a?.nationality ?? '', name: a?.name ?? p.id, startNumber: a?.startNumber ?? '',
        position: p.rank, distance: p.distance, gapMeters: 0, apiGap: p.gapDistance || null, speedKn: p.speed * MS_TO_KN,
        finished: !!p.finishTime, finishTime: p.finishTime, raceTimeS: null, gapToWinnerS: null,
        secondsSinceData: Number.isFinite(last) ? Math.max(0, ((Number.isFinite(frameTime) ? frameTime : now) - last) / 1000) : null, stale: false,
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

// ---------- projected points ----------

export interface StandingIn { teamId: string; points: number }
export interface ProjectedRow { teamId: string; points: number; racePoints: number; projected: number; position: number; previousPosition: number; move: number }

/**
 * Group standing if the race finished in the current order. `liveOrder` = team ids in race order,
 * `pointsByPlace[i]` = points for place i+1. Higher total = better (as in the Results tab); ties keep
 * the order of the current standing.
 */
export function projectedStanding(standing0: StandingIn[], liveOrder: string[], pointsByPlace: number[]): ProjectedRow[] {
  // a boat of the race with no row in the Results tab yet counts with 0 points, after the teams there
  const known = new Set(standing0.map((s) => s.teamId));
  const standing = [...standing0, ...liveOrder.filter((id) => !known.has(id)).map((teamId) => ({ teamId, points: 0 }))];
  const prev = new Map(standing.map((s, i) => [s.teamId, i]));
  const rows = standing.map((s) => {
    const place = liveOrder.indexOf(s.teamId);
    const racePoints = place >= 0 ? pointsByPlace[place] ?? 0 : 0;
    return { teamId: s.teamId, points: s.points, racePoints, projected: Math.round((s.points + racePoints) * 100) / 100, position: 0, previousPosition: (prev.get(s.teamId) ?? 0) + 1, move: 0 };
  });
  rows.sort((a, b) => b.projected - a.projected || a.previousPosition - b.previousPosition);
  rows.forEach((r, i) => { r.position = i + 1; r.move = r.previousPosition - r.position; });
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
 * Distance sailed along the course: full legs already completed plus the progress on the current leg,
 * measured as how much closer the boat is to the next mark than the previous mark was (never below 0
 * nor above the leg). `passed` = how many course marks the boat has passed (1 = crossed the start).
 */
export function courseDistance(marks: CourseMark[], passed: number, pos: LatLng): number {
  const { cum, total } = courseLegs(marks);
  if (passed <= 0) return 0;
  if (passed >= marks.length) return total;
  const legLen = cum[passed] - cum[passed - 1];
  const toNext = distance(pos, marks[passed].pos);
  return cum[passed - 1] + Math.min(legLen, Math.max(0, legLen - toNext));
}
