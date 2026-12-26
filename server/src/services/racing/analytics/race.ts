// Whole-race analysis from positions only: wind (estimated, or reported by the committee), start, legs, maneuvers and
// a time line of ranks and distances. Pure function of its input, so a live race and a replay give the same numbers,
// and the same numbers feed the 2D player, the broadcast graphics and the 3D feed.
import { project, type LatLon } from '../geo.js';
import { angDiff, angSigned, bearingXY, circMean, indexAt, kinematics, norm360, rad, stateAt, type KPt, type RawPt } from './kinematics.js';
import { detectManeuvers, type Maneuver } from './maneuvers.js';
import { estimateWind, windAt, type WindAnalysis, type WindPoint } from './wind.js';

export interface CoursePoint { kind: 'start_line' | 'mark' | 'gate' | 'finish_line'; label: string | null; a: (t?: number) => LatLon | null; b?: (t?: number) => LatLon | null }
export interface BoatInput { id: string; name: string; track: RawPt[]; passings: { index: number; t: number }[]; /** out of the race: DNF, OCS…, or still on the water when the race was finished */ out?: boolean }
export interface RaceInput {
  startAt: number | null;
  from: number;
  to: number;
  course: CoursePoint[];
  boats: BoatInput[];
  windReports?: { t: number; dir: number; kn?: number | null }[];
  timelineStepMs?: number;
}

export type LegType = 'upwind' | 'downwind' | 'reach';
export interface LegStat {
  leg: number; // 1 = start to first mark
  type: LegType | null;
  startT: number;
  endT: number;
  timeS: number;
  sailedM: number;
  rhumbM: number;
  avgSogKn: number;
  maxSogKn: number;
  avgVmgKn: number | null;
  tacks: number;
  gybes: number;
  starboardPct: number | null;
  rankAtEnd: number | null;
  legRank: number | null; // rank on this leg by leg time
  gained: number | null; // places gained on this leg (> 0 better)
}
export interface StartStat {
  id: string;
  distToLineM: number | null; // at the gun, > 0 = behind the line (pre-start side)
  sogAtGunKn: number | null;
  linePos: number | null; // 0 = end A (pin side), 1 = end B
  crossedAfterS: number | null;
  sogAtCrossKn: number | null;
  ocs: boolean;
  rankAtFirstMark: number | null;
}
export interface RaceAnalysis {
  generatedAt: number;
  wind: WindAnalysis & { reported: boolean };
  start: { at: number | null; lineLengthM: number | null; biasDeg: number | null; favoured: 'A' | 'B' | null; advantageM: number | null; endA: string | null; endB: string | null; boats: StartStat[] };
  legs: { leg: number; from: string; to: string; type: LegType | null; lengthM: number | null; bearing: number | null }[];
  boats: { id: string; name: string; maneuvers: Maneuver[]; legs: LegStat[]; totals: { sailedM: number; avgSogKn: number; maxSogKn: number; tacks: number; gybes: number; penalties: number; avgTackLossM: number | null; avgGybeLossM: number | null; leadMs: number } }[];
  timeline: { t: number[]; boats: Record<string, { rank: (number | null)[]; dtgM: (number | null)[]; dblM: (number | null)[]; sogKn: (number | null)[]; vmgKn: (number | null)[] }> ; leadChanges: number };
}

const r1 = (x: number) => Math.round(x * 10) / 10;

export function analyseRace(input: RaceInput): RaceAnalysis {
  const ref = refPoint(input);
  const tracks = new Map(input.boats.map((b) => [b.id, kinematics(b.track, ref ?? { lat: b.track[0]?.lat ?? 0, lon: b.track[0]?.lon ?? 0 })]));
  const xy = (p: LatLon | null) => (p && ref ? project(p, ref) : null);
  const target = (i: number, t?: number) => {
    const w = input.course[i];
    if (!w) return null;
    const a = xy(w.a(t)), b = w.b ? xy(w.b(t)) : null;
    return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a;
  };

  // ---- wind: committee reports win; otherwise estimated from the boats, seeded with the first leg's axis
  const reports = (input.windReports ?? []).filter((r) => Number.isFinite(r.dir)).sort((a, b) => a.t - b.t);
  const tMid = input.startAt ?? (input.from + input.to) / 2;
  const axis = (() => { const a = target(0, tMid), b = target(1, tMid); return a && b ? bearingXY(b.x - a.x, b.y - a.y) : null; })();
  const prior = (t: number) => {
    if (reports.length) { const i = indexAt(reports, t); return reports[Math.max(0, i)].dir; }
    return axis;
  };
  // before the gun boats reach up and down behind the line and point anywhere: the estimate begins with the race
  const wFrom = input.startAt ? Math.min(input.startAt, input.to) : input.from;
  // a boat that is home sails anywhere it likes and says nothing about the wind; the estimate ends with the last finish
  const last = input.course.length - 1;
  const home = new Map(input.boats.map((b) => [b.id, last > 0 ? b.passings.find((p) => p.index === last)?.t ?? null : null]));
  const fins = [...home.values()].filter((t): t is number => t != null);
  const allHome = fins.length > 0 && input.boats.every((b) => b.out || home.get(b.id) != null);
  const wTo = allHome ? Math.max(wFrom, Math.min(input.to, Math.max(...fins))) : input.to;
  const est = estimateWind([...tracks].map(([id, k]) => k.filter((p) => p.t >= wFrom && p.t <= Math.min(wTo, home.get(id) ?? wTo))), wFrom, wTo, prior);
  const reported = reports.length > 0;
  const series: WindPoint[] = reported ? reports.map((r) => ({ t: r.t, twd: r.dir, conf: 1, n: 1, source: 'reported' as const })) : est.series;
  const wind = { ...est, series: reported ? series : est.series, reported };
  const twd = (t: number) => windAt(series, t);

  // ---- course legs (geometry at the start, or at the middle of the race)
  const legs = input.course.slice(1).map((w, k) => {
    const t = input.startAt ?? tMid;
    const a = target(k, t), b = target(k + 1, t);
    const bearing = a && b ? bearingXY(b.x - a.x, b.y - a.y) : null;
    const w0 = bearing != null ? twd(t) : null;
    return {
      leg: k + 1, from: input.course[k].label ?? input.course[k].kind, to: w.label ?? w.kind,
      type: legType(bearing, w0), lengthM: a && b ? Math.round(Math.hypot(b.x - a.x, b.y - a.y)) : null, bearing: bearing != null ? Math.round(bearing) : null,
    };
  });

  // ---- boats: maneuvers and legs
  const boats = input.boats.map((b) => {
    const k = tracks.get(b.id)!;
    const man = detectManeuvers(k.filter((p) => p.t >= wFrom && p.t <= input.to), twd);
    return { b, k, man };
  });
  const legStats = new Map<string, LegStat[]>();
  for (const { b, k, man } of boats) {
    const out: LegStat[] = [];
    const ps = [...b.passings].sort((x, y) => x.index - y.index);
    for (let n = 0; n + 1 < ps.length; n++) {
      if (ps[n + 1].index !== ps[n].index + 1) break;
      const t0 = ps[n].t, t1 = ps[n + 1].t;
      const seg = k.slice(Math.max(0, indexAt(k, t0)), indexAt(k, t1) + 1);
      if (seg.length < 2) continue;
      let sailed = 0;
      for (let i = 1; i < seg.length; i++) sailed += Math.hypot(seg[i].x - seg[i - 1].x, seg[i].y - seg[i - 1].y);
      const a = target(ps[n].index, t0), c = target(ps[n + 1].index, t1);
      const rhumb = a && c ? Math.hypot(c.x - a.x, c.y - a.y) : 0;
      const w = twd((t0 + t1) / 2);
      const type = legType(a && c ? bearingXY(c.x - a.x, c.y - a.y) : null, w);
      let progress: number | null = null;
      if (a && c) {
        if ((type === 'upwind' || type === 'downwind') && w != null) {
          const ux = Math.sin(rad(w)), uy = Math.cos(rad(w));
          progress = Math.abs((seg[seg.length - 1].x - seg[0].x) * ux + (seg[seg.length - 1].y - seg[0].y) * uy);
        } else progress = rhumb;
      }
      const timeS = (t1 - t0) / 1000;
      const lm = man.filter((m) => m.t >= t0 && m.t <= t1);
      let stb = 0, cnt = 0;
      if (w != null) for (const p of seg) { if (p.sog < 2) continue; cnt++; if (angSigned(p.cog, w) > 0) stb++; }
      out.push({
        leg: ps[n].index + 1, type, startT: t0, endT: t1, timeS: Math.round(timeS), sailedM: Math.round(sailed), rhumbM: Math.round(rhumb),
        avgSogKn: r1((sailed / timeS) * 1.943844), maxSogKn: r1(maxSmoothed(seg)), avgVmgKn: progress != null ? r1((progress / timeS) * 1.943844) : null,
        tacks: lm.filter((m) => m.kind === 'tack').length, gybes: lm.filter((m) => m.kind === 'gybe').length,
        starboardPct: cnt ? Math.round((stb / cnt) * 100) : null, rankAtEnd: null, legRank: null, gained: null,
      });
    }
    legStats.set(b.id, out);
  }
  // ranks at each course point and on each leg
  const nPts = input.course.length;
  for (let idx = 0; idx < nPts; idx++) {
    const at = input.boats.map((b) => ({ id: b.id, t: b.passings.find((p) => p.index === idx)?.t })).filter((x) => x.t != null).sort((x, y) => x.t! - y.t!);
    at.forEach((x, r) => { const l = legStats.get(x.id)?.find((s) => s.leg === idx); if (l) l.rankAtEnd = r + 1; });
  }
  for (let leg = 1; leg < nPts; leg++) {
    const rows = [...legStats.values()].map((ls) => ls.find((s) => s.leg === leg)).filter(Boolean) as LegStat[];
    [...rows].sort((x, y) => x.timeS - y.timeS).forEach((s, i) => (s.legRank = i + 1));
    for (const [id, ls] of legStats) {
      const s = ls.find((x) => x.leg === leg), prev = ls.find((x) => x.leg === leg - 1);
      const startRank = leg === 1 ? rankAtPassing(input.boats, 0, id) : prev?.rankAtEnd ?? null;
      if (s && s.rankAtEnd != null && startRank != null) s.gained = startRank - s.rankAtEnd;
    }
  }

  // ---- time line: rank, distance to go, distance behind the leader, every few seconds of the race
  const step = input.timelineStepMs ?? 5000;
  const t0 = input.startAt ?? input.from;
  const tl: RaceAnalysis['timeline'] = { t: [], boats: Object.fromEntries(input.boats.map((b) => [b.id, { rank: [], dtgM: [], dblM: [], sogKn: [], vmgKn: [] }])), leadChanges: 0 };
  const leadMs = new Map<string, number>();
  const finishAt = new Map(input.boats.map((b) => [b.id, nPts > 0 ? b.passings.find((p) => p.index === nPts - 1)?.t ?? null : null]));
  const legLen = (i: number, t: number) => { const a = target(i, t), b = target(i + 1, t); return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0; };
  let leader: string | null = null;
  if (ref && nPts >= 2) {
    for (let t = t0; t <= input.to; t += step) {
      const rows: { id: string; done: number; dtg: number | null; fin: number | null; s: KPt | null }[] = [];
      const w = twd(t);
      for (const b of input.boats) {
        const s = stateAt(tracks.get(b.id)!, t);
        const done = b.passings.filter((p) => p.t <= t).length;
        const fin = finishAt.get(b.id) ?? null;
        let dtg: number | null = null;
        if (fin != null && fin <= t) dtg = 0;
        else if (s && done > 0 && done < nPts) {
          const tp = target(done, t), pp = target(done - 1, t);
          if (tp) {
            const lt = pp && w != null ? legType(bearingXY(tp.x - pp.x, tp.y - pp.y), w) : null;
            let d = Math.hypot(tp.x - s.x, tp.y - s.y);
            if ((lt === 'upwind' || lt === 'downwind') && w != null) d = Math.abs((tp.x - s.x) * Math.sin(rad(w)) + (tp.y - s.y) * Math.cos(rad(w)));
            for (let i = done; i < nPts - 1; i++) d += legLen(i, t);
            dtg = d;
          }
        }
        rows.push({ id: b.id, done, dtg, fin: fin != null && fin <= t ? fin : null, s });
      }
      const ranked = rows.filter((r) => r.done > 0).sort((x, y) => {
        if (x.fin != null || y.fin != null) return x.fin == null ? 1 : y.fin == null ? -1 : x.fin - y.fin;
        if (x.done !== y.done) return y.done - x.done;
        return (x.dtg ?? Infinity) - (y.dtg ?? Infinity);
      });
      const rank = new Map(ranked.map((r, i) => [r.id, i + 1]));
      const lead = ranked[0];
      if (lead) {
        if (leader && leader !== lead.id && !lead.fin) tl.leadChanges++;
        leader = lead.id;
        if (lead.fin == null) leadMs.set(lead.id, (leadMs.get(lead.id) ?? 0) + step); // not after the winner is in
      }
      tl.t.push(t);
      for (const r of rows) {
        const o = tl.boats[r.id];
        o.rank.push(rank.get(r.id) ?? null);
        o.dtgM.push(r.dtg != null ? Math.round(r.dtg) : null);
        o.dblM.push(r.dtg != null && lead?.dtg != null ? Math.max(0, Math.round(r.dtg - lead.dtg)) : null);
        o.sogKn.push(r.s ? r1(r.s.sog) : null);
        o.vmgKn.push(r.s && w != null ? r1(Math.abs(r.s.sog * Math.cos(rad(angSigned(w, r.s.cog))))) : null);
      }
    }
  }

  // ---- start
  const start = startAnalysis(input, tracks, xy, twd, ref);

  return {
    generatedAt: Date.now(),
    wind, start, legs,
    boats: boats.map(({ b, k, man }) => {
      const race = k.filter((p) => (input.startAt ? p.t >= input.startAt : true) && p.t <= (finishAt.get(b.id) ?? input.to));
      let sailed = 0;
      for (let i = 1; i < race.length; i++) if (race[i].t - race[i - 1].t < 15_000) sailed += Math.hypot(race[i].x - race[i - 1].x, race[i].y - race[i - 1].y);
      const inRace = man.filter((m) => !input.startAt || m.t >= input.startAt);
      const lossAvg = (kind: string) => { const l = inRace.filter((m) => m.kind === kind && m.lossM != null).map((m) => m.lossM!); return l.length ? Math.round(l.reduce((s, x) => s + x, 0) / l.length) : null; };
      const dur = race.length > 1 ? (race[race.length - 1].t - race[0].t) / 1000 : 0;
      return {
        id: b.id, name: b.name, maneuvers: man, legs: legStats.get(b.id) ?? [],
        totals: {
          sailedM: Math.round(sailed), avgSogKn: dur ? r1((sailed / dur) * 1.943844) : 0, maxSogKn: r1(maxSmoothed(race)),
          tacks: inRace.filter((m) => m.kind === 'tack').length, gybes: inRace.filter((m) => m.kind === 'gybe').length, penalties: inRace.filter((m) => m.kind === 'penalty').length,
          avgTackLossM: lossAvg('tack'), avgGybeLossM: lossAvg('gybe'), leadMs: leadMs.get(b.id) ?? 0,
        },
      };
    }),
    timeline: tl,
  };
}

function rankAtPassing(boats: BoatInput[], idx: number, id: string): number | null {
  const at = boats.map((b) => ({ id: b.id, t: b.passings.find((p) => p.index === idx)?.t })).filter((x) => x.t != null).sort((x, y) => x.t! - y.t!);
  const i = at.findIndex((x) => x.id === id);
  return i >= 0 ? i + 1 : null;
}

export function legType(bearing: number | null, twd: number | null): LegType | null {
  if (bearing == null || twd == null) return null;
  const a = angDiff(bearing, twd);
  return a <= 60 ? 'upwind' : a >= 120 ? 'downwind' : 'reach';
}

/** max SOG over 5 s averages: a single GPS spike is not a speed record */
function maxSmoothed(seg: KPt[]) {
  let best = 0;
  for (let i = 4; i < seg.length; i++) {
    if (seg[i].t - seg[i - 4].t > 6000) continue;
    best = Math.max(best, (seg[i].sog + seg[i - 1].sog + seg[i - 2].sog + seg[i - 3].sog + seg[i - 4].sog) / 5);
  }
  return best;
}

function refPoint(input: RaceInput): LatLon | null {
  const t = input.startAt ?? undefined;
  for (const w of input.course) { const p = w.a(t); if (p) return p; }
  const b = input.boats.find((x) => x.track.length);
  return b ? { lat: b.track[0].lat, lon: b.track[0].lon } : null;
}

function startAnalysis(input: RaceInput, tracks: Map<string, KPt[]>, xy: (p: LatLon | null) => { x: number; y: number } | null, twd: (t: number) => number | null, ref: LatLon | null): RaceAnalysis['start'] {
  const g = input.startAt;
  const line = input.course[0];
  const empty = { at: g, lineLengthM: null, biasDeg: null, favoured: null, advantageM: null, endA: null, endB: null, boats: [] };
  if (g == null || !line || line.kind !== 'start_line' || !line.b || !ref) return empty;
  const A = xy(line.a(g)), B = xy(line.b(g));
  const next = input.course[1];
  const N = next ? xy(next.a(g)) : null;
  if (!A || !B) return empty;
  const len = Math.hypot(B.x - A.x, B.y - A.y);
  const w = twd(g);
  let biasDeg: number | null = null, favoured: 'A' | 'B' | null = null, adv: number | null = null;
  if (w != null) {
    const ux = Math.sin(rad(w)), uy = Math.cos(rad(w));
    const da = A.x * ux + A.y * uy, db = B.x * ux + B.y * uy; // how far upwind each end is
    adv = Math.round(Math.abs(da - db));
    favoured = Math.abs(da - db) < 1 ? null : da > db ? 'A' : 'B';
    biasDeg = Math.round(Math.asin(Math.max(-1, Math.min(1, (da - db) / len))) * 180 / Math.PI);
  }
  // pre-start side = opposite to the first mark
  const sideOf = (p: { x: number; y: number }) => (B.x - A.x) * (p.y - A.y) - (B.y - A.y) * (p.x - A.x);
  const courseSign = N ? Math.sign(sideOf(N)) : 1;
  const firstMark = new Map<string, number>();
  input.boats.map((b) => ({ id: b.id, t: b.passings.find((p) => p.index === 1)?.t })).filter((x) => x.t != null).sort((x, y) => x.t! - y.t!).forEach((x, i) => firstMark.set(x.id, i + 1));
  const boats: StartStat[] = input.boats.map((b) => {
    const k = tracks.get(b.id)!;
    const s = stateAt(k, g);
    const crossed = b.passings.find((p) => p.index === 0)?.t ?? null;
    const sc = crossed != null ? stateAt(k, crossed) : null;
    let dist: number | null = null, pos: number | null = null, ocs = false;
    if (s) {
      const signed = sideOf(s) / len; // perpendicular distance, signed
      dist = Math.round(-signed * courseSign * 10) / 10;
      ocs = dist < 0;
      pos = Math.round(Math.max(0, Math.min(1, ((s.x - A.x) * (B.x - A.x) + (s.y - A.y) * (B.y - A.y)) / (len * len))) * 100) / 100;
    }
    return { id: b.id, distToLineM: dist, sogAtGunKn: s ? r1(s.sog) : null, linePos: pos, crossedAfterS: crossed != null ? Math.round((crossed - g) / 100) / 10 : null, sogAtCrossKn: sc ? r1(sc.sog) : null, ocs, rankAtFirstMark: firstMark.get(b.id) ?? null };
  });
  return { at: g, lineLengthM: Math.round(len), biasDeg, favoured, advantageM: adv, endA: line.label, endB: null, boats };
}

export { circMean, norm360 };
