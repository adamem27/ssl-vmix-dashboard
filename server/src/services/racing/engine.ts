// Live race engine: feed it position fixes in time order, ask it for the ranking.
// Detects start line crossing (and OCS), mark roundings (going round inside the mark circle), gates and the finish line,
// in the order of the active course. Positions are the only input, so a race can be recomputed at any time.
import { type LatLon, type XY, project, dist, side, crossing, segPointDist } from './geo.js';

export type WaypointKind = 'start_line' | 'mark' | 'gate' | 'finish_line';

export interface Waypoint {
  seq: number;
  kind: WaypointKind;
  label: string | null;
  circleM?: number | null; // geofence radius override for this mark
  direction?: 'auto' | 'any' | null; // gates/finish: 'any' accepts either crossing direction, otherwise the boat must come from the side of the previous point
  rounding?: 'port' | 'starboard' | null; // marks only: leave the mark on this side; null/undefined = any
  a: (t?: number) => LatLon | null; // position of the element at time t (ms; undefined = latest): fixed, or from its tracker's history
  b?: (t?: number) => LatLon | null; // other end of a line or gate
}

export interface RaceConfig {
  startAt: number | null; // gun time, ms
  held?: boolean; // postponed or recalled: nobody has started, whatever line is crossed on the way back
  circleM: number; // mark circle radius
  waypoints: Waypoint[];
  windFrom?: () => number | null; // direction the wind blows FROM, degrees; enables wind-relative distance to go, TWA and tack
  overrides?: Map<string, Map<number, number>>; // boat id -> waypoint index -> forced passing time (ms), set by the committee
}

export interface Fix {
  t: number; // ms
  lat: number;
  lon: number;
  speedKn?: number | null;
  course?: number | null;
}

export interface Passing {
  index: number; // index in course
  t: number;
  est?: boolean; // no time measured: the committee gave a later mark a time, so the boat has been here too
}

interface Track {
  recent?: Fix[]; // the last half minute, to look at every boat at the same moment
  passed: Passing[];
  prev?: Fix;
  last?: Fix;
  gunChecked: boolean;
  ocs: boolean;
  closest?: { d: number; t: number; at: XY; sign: number; swept: number }; // closest approach to the current mark while inside its circle, and how far round the mark the boat has gone (radians, signed)
  near?: boolean; // it has been inside the circle on this approach: a turn somewhat wider than the circle still counts
}

export interface RankRow {
  id: string;
  rank: number | null; // null until the boat has started
  status: 'pre_start' | 'ocs' | 'racing' | 'finished';
  passedCount: number;
  nextIndex: number | null;
  nextLabel: string | null;
  distToNextM: number | null;
  gapS: number | null; // time behind the leader at the last waypoint both have passed
  elapsedS: number | null;
  finishedAt: number | null;
  last: Fix | null; // where the boat was at the moment of the ranking
  heardAt: number | null; // its newest position, whatever moment is shown
  passings: Passing[];
  dtgM: number | null; // distance to go used for ranking: along the wind on upwind/downwind legs, straight line on reaches
  legType: 'upwind' | 'downwind' | 'reach' | null;
  twa: number | null; // true wind angle 0..180
  tack: 'port' | 'starboard' | null;
  vmgKn: number | null; // speed made good towards the mark (along the wind on upwind/downwind legs)
}

const angDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const rad = (d: number) => (d * Math.PI) / 180;

/** The place that lies to the line a-b as p lay to the line a0-b0. */
function carried(p: XY, a0: XY | null, b0: XY | null, a: XY, b: XY): XY {
  if (!a0 || !b0) return p;
  const ux = b0.x - a0.x, uy = b0.y - a0.y, l2 = ux * ux + uy * uy, vx = b.x - a.x, vy = b.y - a.y, len = Math.hypot(vx, vy);
  if (l2 === 0 || len === 0) return p;
  const dx = p.x - a0.x, dy = p.y - a0.y, along = (dx * ux + dy * uy) / l2, off = (ux * dy - uy * dx) / Math.sqrt(l2);
  return { x: a.x + vx * along - (vy / len) * off, y: a.y + vy * along + (vx / len) * off };
}

/** The angle a boat goes round a mark between two positions, radians, signed. */
const turnRound = (p: XY, q: XY, m: XY) => { const ax = p.x - m.x, ay = p.y - m.y, bx = q.x - m.x, by = q.y - m.y; return Math.atan2(ax * by - ay * bx, ax * bx + ay * by); };
const IN_LINE = Math.sin(Math.PI / 18); // 10 degrees
const MIN_SWEEP = Math.PI / 6; // sailing past at the very edge of the circle is still more than this
const unit = (p: XY, q: XY): XY | null => { const x = q.x - p.x, y = q.y - p.y, l = Math.hypot(x, y); return l > 0 ? { x: x / l, y: y / l } : null; };

/**
 * The far side of a mark: the direction from it in which a boat that rounds it has to pass, halfway round from where it
 * comes (the point before) to where it goes (the next one). Upwind of a windward mark, outside the corner of a triangle.
 */
function farSide(into: XY, out: XY, port: boolean): XY {
  const from = Math.atan2(-into.y, -into.x), to = Math.atan2(out.y, out.x), turn = Math.PI * 2;
  let sweep = (((port ? to - from : from - to) % turn) + turn) % turn;
  if (sweep < Math.PI / 3) sweep += turn; // back the way it came: all the way round, not a graze
  const m = from + ((port ? 1 : -1) * sweep) / 2;
  return { x: Math.cos(m), y: Math.sin(m) };
}

/** Where on the way from p to q (0..1) a boat passes the far side of a mark (at 0,0), going round it the right way, and how far from it. */
function passesFar(p: XY, q: XY, far: XY, port: boolean): { k: number; d: number } | null {
  const s = port ? 1 : -1, s1 = s * (far.x * p.y - far.y * p.x), s2 = s * (far.x * q.y - far.y * q.x);
  if (!(s1 < 0 && s2 >= 0)) return null;
  const k = s1 / (s1 - s2), d = (p.x + (q.x - p.x) * k) * far.x + (p.y + (q.y - p.y) * k) * far.y;
  return d > 0 ? { k, d } : null;
}

const heading = (deg: number): XY => ({ x: Math.sin(rad(deg)), y: Math.cos(rad(deg)) });
const MIN_HOLE_S = 4, MAX_HOLE_S = 60;
/**
 * When a boat went round a mark that no position shows it rounding, or null. It came towards the mark, comes out sailing for
 * the next one, and at its speed it had just the time to go by the mark, too much for the straight way between the two
 * positions. (A boat that only tacked meanwhile does not head for the next mark.) The race office sees such a time as uncertain.
 */
function unseen(p: Fix, q: Fix, from: XY, to: XY, m: XY, into: XY | null, out: XY | null, circle: number): number | null {
  const s = (q.t - p.t) / 1000;
  if (s < MIN_HOLE_S || s > MAX_HOLE_S || !into || !out || p.course == null || q.course == null || !p.speedKn || !q.speedKn) return null;
  const h1 = heading(p.course), h2 = heading(q.course), way = ((p.speedKn + q.speedKn) / 2) * 0.514444 * s, d1 = dist(from, m), d2 = dist(to, m), round = d1 + d2;
  const towards = unit(from, m), away = unit(m, to);
  if (h1.x * into.x + h1.y * into.y < 0.5 || h2.x * out.x + h2.y * out.y < 0.7) return null;
  if (d1 > circle && towards && h1.x * towards.x + h1.y * towards.y < 0.8) return null; // it was not going for the mark
  if (d2 > circle && away && h2.x * away.x + h2.y * away.y < 0.8) return null; // and does not come from it
  if (way < round * 0.8 || way > round * 1.6 + 2 * circle || way < dist(from, to) * 1.2) return null;
  return p.t + (d1 / round) * (q.t - p.t);
}

export class RaceEngine {
  tracks = new Map<string, Track>();
  /** the moment being evaluated: marks are taken where they were then (marks on RIBs move during a race) */
  now: number | undefined = undefined;
  constructor(public cfg: RaceConfig) {}

  private ref(): LatLon | null {
    for (const w of this.cfg.waypoints) {
      const p = w.a(this.now);
      if (p) return p;
    }
    return null;
  }

  private xy(p: LatLon | null, ref: LatLon): XY | null {
    return p ? project(p, ref) : null;
  }

  private track(id: string): Track {
    let t = this.tracks.get(id);
    if (!t) this.tracks.set(id, (t = { passed: [], gunChecked: false, ocs: false }));
    return t;
  }

  /** Which side of the start line is the course: the side where the next waypoint lies. */
  private courseSide(ref: LatLon, a: XY, b: XY): number {
    const nxt = this.cfg.waypoints[1];
    const np = nxt && this.xy(nxt.a(this.now), ref);
    return np ? Math.sign(side(a, b, np)) : 0;
  }

  ingest(id: string, fix: Fix) {
    const tr = this.track(id);
    if (tr.last && fix.t <= tr.last.t) return; // late or duplicate fix
    this.now = fix.t;
    const ref = this.ref();
    const wps = this.cfg.waypoints;
    const ov = this.cfg.overrides?.get(id);
    if (ov) {
      // committee corrections win over detection: once the boat's data reaches the forced time, the passing is recorded
      this.force(tr, ov, fix.t);
    }
    const idx = tr.passed.length;
    const forced = !!ov?.has(idx);
    const prev = tr.last;
    if (ref && idx < wps.length && !forced && !this.cfg.held) {
      const wp = wps[idx];
      const a = this.xy(wp.a(this.now), ref);
      const b = wp.b ? this.xy(wp.b(this.now), ref) : null;
      const p2 = project(fix, ref);
      const was = prev ? project(prev, ref) : null;
      // lines and gates: where the boat was as seen from the line at that moment. Buoys swing (and their GPS with them): with
      // only the line of now, one that moves a hand's breadth towards a boat just short of it would swallow the crossing
      const p1 = was && a && b ? carried(was, this.xy(wp.a(prev!.t), ref), this.xy(wp.b!(prev!.t), ref), a, b) : was;
      if (wp.kind === 'start_line' && a && b) {
        const cs = this.courseSide(ref, a, b);
        const gun = this.cfg.startAt;
        if (gun !== null && !tr.gunChecked && fix.t >= gun) {
          tr.gunChecked = true;
          tr.ocs = cs !== 0 && Math.sign(side(a, b, p2)) === cs; // on the course side when the gun goes
        }
        if (p1) {
          const c = crossing(p1, p2, a, b);
          const toCourse = cs !== 0 && Math.sign(side(a, b, p1)) !== cs && Math.sign(side(a, b, p2)) === cs;
          if (c !== null && toCourse) {
            const tc = prev!.t + c * (fix.t - prev!.t);
            if (gun === null || tc >= gun) {
              tr.passed.push({ index: idx, t: tc });
              tr.ocs = false;
            }
          }
        }
      } else if (wp.kind === 'mark' && a) {
        const near = p1 ? segPointDist(p1, p2, a) : dist(p2, a);
        const circle = wp.circleM ?? this.cfg.circleM;
        if (!wp.rounding) {
          if (near <= circle) tr.passed.push({ index: idx, t: fix.t });
        } else if (p1) {
          const port = wp.rounding === 'port', before = this.target(idx - 1, ref), after = this.target(idx + 1, ref);
          const into = before && unit(before, a), out = after && unit(a, after), a0 = this.xy(wp.a(prev!.t), ref) ?? a;
          // rounded at the moment it passes the far side of the mark: a boat that has turned for the next mark must not
          // wait for the edge of the circle, seconds later, while the ones still coming to the mark are shown ahead of it
          const far = into && out && passesFar({ x: p1.x - a0.x, y: p1.y - a0.y }, { x: p2.x - a.x, y: p2.y - a.y }, farSide(into, out, port), port);
          if (near <= circle) tr.near = true;
          if (far && far.d <= (tr.near ? circle * 2 : circle)) {
            tr.passed.push({ index: idx, t: prev!.t + far.k * (fix.t - prev!.t) });
            tr.closest = undefined; tr.near = false;
          } else if (near <= circle) {
            // a tight turn between two positions may not show on the far side: remember the closest approach and which side
            // the mark was on, and decide when the boat leaves the circle
            const d = dist(p2, a), swept = (tr.closest?.swept ?? 0) + turnRound(p1, p2, a);
            if (tr.closest) tr.closest.swept = swept;
            if (!tr.closest || d < tr.closest.d) {
              const cross = (p2.x - p1.x) * (a.y - p2.y) - (p2.y - p1.y) * (a.x - p2.x); // > 0: mark on the left = port side
              tr.closest = { d, t: fix.t, at: p2, sign: Math.sign(cross), swept };
            }
          } else if (tr.closest) {
            const c = tr.closest, way = unit(c.at, p2);
            // a boat that stops short of the mark and drifts out of the circle where it came in has not rounded it, nor has
            // one that crosses in front of the mark and sails on up the leg
            const round = Math.abs(c.swept + turnRound(p1, p2, a)) > MIN_SWEEP;
            const on = !out || !way || way.x * out.x + way.y * out.y > -0.4;
            if (round && on && c.sign === (port ? 1 : -1)) { tr.passed.push({ index: idx, t: c.t }); tr.near = false; }
            tr.closest = undefined; // wrong side or in front of the mark: the boat has still to go round
          }
        }
      } else if ((wp.kind === 'gate' || wp.kind === 'finish_line') && a && b && p1) {
        const c = crossing(p1, p2, a, b);
        if (c !== null && this.rightSide(wp, idx, ref, a, b, p1, p2)) tr.passed.push({ index: idx, t: prev!.t + c * (fix.t - prev!.t) });
      }
      // nothing heard while it went round (a hole in the network, a tracker that sends rarely): seen from what came before and after
      if (tr.passed.length === idx && prev && was && (wp.kind === 'mark' || wp.kind === 'gate')) {
        const m = this.target(idx, ref), before = this.target(idx - 1, ref), after = this.target(idx + 1, ref);
        const t = m && before && after && unseen(prev, fix, was, p2, m, unit(before, m), unit(m, after), wp.circleM ?? this.cfg.circleM);
        if (t) { tr.passed.push({ index: idx, t }); tr.closest = undefined; tr.near = false; }
      }
    }
    tr.prev = prev;
    tr.last = fix;
    (tr.recent ??= []).push(fix);
    if (tr.recent.length > 80 || fix.t - tr.recent[0].t > 60_000) tr.recent = tr.recent.filter((f) => fix.t - f.t <= 30_000);
  }

  /** The passings the committee gave a time for, up to time t. Marks before them that nobody saw the boat pass (its tracker was dead) count as passed. */
  private force(tr: Track, ov: Map<number, number>, t: number) {
    const from = tr.passed.length;
    let k = -1;
    for (const [i, at] of ov) if (i >= from && i < this.cfg.waypoints.length && at <= t) k = Math.max(k, i);
    if (k < 0) return;
    const end = ov.get(k)!, t0 = Math.min(end, tr.passed.at(-1)?.t ?? this.cfg.startAt ?? end);
    for (let j = from; j <= k; j++) {
      const at = ov.get(j);
      tr.passed.push(at !== undefined ? { index: j, t: at } : { index: j, t: t0 + ((end - t0) * (j - from + 1)) / (k - from + 1), est: true });
    }
    tr.ocs = false;
    tr.closest = undefined; tr.near = false;
  }

  /** The boat must cross a gate or finish line from the side where the previous course point lies, unless the point allows any direction. */
  private rightSide(wp: Waypoint, idx: number, ref: LatLon, a: XY, b: XY, from: XY, to: XY): boolean {
    if (wp.direction === 'any' || idx === 0) return true;
    const prev = this.target(idx - 1, ref);
    if (!prev) return true;
    // the point before lies in line with the gate (a wing mark level with it): boats come to it from the end and may round it either way
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, off = side(a, b, prev);
    if (Math.abs(off) <= dist(a, b) * dist(prev, mid) * IN_LINE) return true;
    const want = Math.sign(off), was = Math.sign(side(a, b, from));
    return was !== 0 ? was === want : Math.sign(side(a, b, to)) === -want; // a fix exactly on the line: judge by where the boat goes next
  }

  private target(index: number, ref: LatLon): XY | null {
    const w = this.cfg.waypoints[index];
    if (!w) return null; // no course set yet
    const a = this.xy(w.a(this.now), ref);
    const b = w.b ? this.xy(w.b(this.now), ref) : null;
    if (a && b) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return a;
  }

  /** The boat's track as it was known at time `at`: its place between two positions, and only the marks passed by then. */
  private asOf(tr: Track, at: number): Track {
    if (!tr.last || tr.last.t <= at) return tr;
    const rec = tr.recent ?? [], i = rec.findIndex((f) => f.t > at), b = rec[i], a = rec[i - 1];
    if (!a) return tr; // the boat's first positions
    const k = (at - a.t) / (b.t - a.t), near = k < 0.5 ? a : b;
    const passed = tr.passed.filter((p) => p.t <= at);
    return { ...tr, passed, ocs: tr.ocs && at >= (this.cfg.startAt ?? 0), last: { ...near, t: at, lat: a.lat + (b.lat - a.lat) * k, lon: a.lon + (b.lon - a.lon) * k } };
  }

  /** The order now, or as it was at `at`: trackers send every few seconds, each at its own moment, and boats compared at different moments change places when nobody passed anybody. */
  ranking(now: number, at = Infinity): RankRow[] {
    this.now = now;
    const wps = this.cfg.waypoints;
    const ref = this.ref();
    const last = wps.length - 1;
    const rows: RankRow[] = [];
    // a boat with no positions any more (or none at all) still gets the times written down for it
    for (const [id, ov] of this.cfg.overrides ?? []) this.force(this.track(id), ov, Math.min(now, at));
    for (const [id, full] of this.tracks) {
      const tr = this.asOf(full, at);
      const done = wps.length > 0 && tr.passed.length === wps.length;
      const started = tr.passed.length > 0;
      const next = done ? null : tr.passed.length;
      const tp = ref && next !== null && tr.last ? this.target(next, ref) : null;
      const wind = this.cfg.windFrom?.() ?? null;
      let dtgM: number | null = null, legType: RankRow['legType'] = null, twa: number | null = null, tack: RankRow['tack'] = null, vmgKn: number | null = null;
      if (tp && ref && tr.last) {
        const pos = project(tr.last, ref);
        const straight = dist(pos, tp);
        dtgM = straight;
        const from = next! > 0 ? this.target(next! - 1, ref) : null; // previous waypoint: gives the direction of the leg
        const leg = from ?? pos;
        const bearing = ((Math.atan2(tp.x - leg.x, tp.y - leg.y) * 180) / Math.PI + 360) % 360;
        const speed = tr.last.speedKn ?? 0;
        if (wind !== null) {
          const a = angDiff(bearing, wind);
          legType = a <= 60 ? 'upwind' : a >= 120 ? 'downwind' : 'reach';
          const uw = { x: Math.sin(rad(wind)), y: Math.cos(rad(wind)) }; // unit vector pointing into the wind
          const along = (tp.x - pos.x) * uw.x + (tp.y - pos.y) * uw.y;
          if (legType === 'upwind') dtgM = Math.max(0, along);
          else if (legType === 'downwind') dtgM = Math.max(0, -along);
          if (tr.last.course != null) {
            const rel = ((wind - tr.last.course + 540) % 360) - 180; // > 0: wind comes from the right of the bow
            twa = Math.round(Math.abs(rel));
            tack = rel > 0 ? 'starboard' : 'port';
            if (legType === 'upwind') vmgKn = speed * Math.cos(rad(Math.abs(rel)));
            else if (legType === 'downwind') vmgKn = -speed * Math.cos(rad(Math.abs(rel)));
          }
        }
        if (vmgKn === null && tr.last.course != null) {
          const toT = ((Math.atan2(tp.x - pos.x, tp.y - pos.y) * 180) / Math.PI + 360) % 360;
          vmgKn = speed * Math.cos(rad(angDiff(tr.last.course, toT)));
        }
      }
      rows.push({
        id,
        rank: null,
        status: done ? 'finished' : started ? 'racing' : tr.ocs ? 'ocs' : 'pre_start',
        passedCount: tr.passed.length,
        nextIndex: next,
        nextLabel: next !== null && wps[next] ? wps[next].label ?? wps[next].kind : null,
        distToNextM: tp && ref ? dist(project(tr.last!, ref), tp) : null,
        gapS: null,
        // fleet race: from the gun (a late starter loses that time); no gun known (time trial): from the boat's own start
        elapsedS: started ? ((done ? tr.passed[last].t : now) - (this.cfg.startAt ?? tr.passed[0].t)) / 1000 : null,
        finishedAt: done ? tr.passed[last].t : null,
        last: tr.last ?? null,
        heardAt: full.last?.t ?? null,
        passings: tr.passed,
        dtgM, legType, twa, tack, vmgKn,
      });
    }
    const startedRows = rows.filter((r) => r.passedCount > 0);
    startedRows.sort((x, y) => {
      if (x.finishedAt !== null || y.finishedAt !== null) {
        if (x.finishedAt === null) return 1;
        if (y.finishedAt === null) return -1;
        return x.finishedAt - y.finishedAt;
      }
      if (x.passedCount !== y.passedCount) return y.passedCount - x.passedCount;
      return (x.dtgM ?? x.distToNextM ?? Infinity) - (y.dtgM ?? y.distToNextM ?? Infinity) || (x.distToNextM ?? Infinity) - (y.distToNextM ?? Infinity); // level with the mark: the one nearer to it
    });
    startedRows.forEach((r, i) => (r.rank = i + 1));
    const leader = startedRows[0];
    if (leader) {
      for (const r of startedRows) {
        const common = Math.min(r.passedCount, leader.passedCount) - 1;
        if (common >= 0) r.gapS = Math.max(0, (r.passings[common].t - leader.passings[common].t) / 1000);
      }
    }
    return [...startedRows, ...rows.filter((r) => r.passedCount === 0)];
  }
}
