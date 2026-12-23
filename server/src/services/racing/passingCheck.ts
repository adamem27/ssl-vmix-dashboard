// How sure each detected mark rounding is. The engine only says when a boat passed a mark; here every time gets a
// grade and the reason for it, and a boat that sailed by a mark without being counted gets a proposed time.
import { project, dist, segPointDist, type LatLon } from './geo.js';
import type { Passing, RaceConfig } from './engine.js';

export type Grade = 'ok' | 'manual' | 'uncertain' | 'error' | 'missed';
export interface PassingCheck { index: number; at: number | null; grade: Grade; reason: string | null }
interface Pt extends LatLon { t: number }

const KN = 0.514444;
/** positions further apart than this around a passing make its time a guess */
const GAP_S = 10, BAD_GAP_S = 30;
const MAX_KN = 35;
const EDGE_M = 5;

export interface CheckInput {
  cfg: Pick<RaceConfig, 'circleM' | 'waypoints' | 'overrides'>;
  boats: { id: string; track: Pt[]; passings: Passing[]; out: boolean }[];
  /** seconds since the buoy's last own position at that time; null = fixed position or no data */
  markAgeS: (waypoint: number, t: number) => number | null;
}

export function checkPassings(input: CheckInput): Record<string, PassingCheck[]> {
  const { cfg } = input, out: Record<string, PassingCheck[]> = {};
  const wps = cfg.waypoints;
  for (const b of input.boats) {
    const list: PassingCheck[] = [];
    for (const p of b.passings) {
      if (cfg.overrides?.get(b.id)?.has(p.index)) { list.push({ index: p.index, at: p.t, grade: 'manual', reason: 'Set by hand' }); continue; }
      const bad: string[] = [], soft: string[] = [];
      const i = after(b.track, p.t), a = b.track[i - 1], n = b.track[i];
      const gap = a && n ? (n.t - a.t) / 1000 : null;
      if (gap != null && gap > GAP_S) (gap > BAD_GAP_S ? bad : soft).push(`no position for ${Math.round(gap)} s around it`);
      const wp = wps[p.index], ma = wp?.a(p.t) ?? null, mb = wp?.b?.(p.t) ?? null;
      const here = a && n ? between(a, n, p.t) : a ?? n;
      if (wp?.kind === 'mark' && ma && here) {
        const circle = wp.circleM ?? cfg.circleM, near = closest(b.track, ma, p.t - 60_000, p.t + 60_000);
        if (near && near.d > circle * 0.75) soft.push(`${Math.round(near.d)} m from the mark, the circle is ${Math.round(circle)} m`);
      } else if (ma && mb && here) {
        const edge = Math.min(dist(project(here, ma), { x: 0, y: 0 }), dist(project(here, mb), { x: 0, y: 0 }));
        if (edge < EDGE_M) soft.push(edge < 1 ? 'right at the end of the line' : `${Math.round(edge)} m from the end of the line`);
      }
      const age = input.markAgeS(p.index, p.t);
      if (age != null && age > 60) soft.push(`the buoy had not sent its position for ${Math.round(age / 60)} min`);
      const prev = b.passings[p.index - 1], from = prev && centre(wps[prev.index], prev.t), to = wp && centre(wp, p.t);
      if (prev && from && to) {
        const s = (p.t - prev.t) / 1000, kn = s > 0 ? dist(project(to, from), { x: 0, y: 0 }) / s / KN : Infinity;
        if (kn > MAX_KN) bad.push('too soon after the mark before');
      }
      const why = [...bad, ...soft];
      list.push({ index: p.index, at: p.t, grade: bad.length ? 'error' : soft.length ? 'uncertain' : 'ok', reason: why.length ? why.join('; ') : null });
    }
    const idx = b.passings.length, wp = wps[idx];
    if (!b.out && idx > 0 && wp) {
      const since = b.passings[idx - 1].t, end = b.track.at(-1)?.t ?? 0;
      const ahead = input.boats.filter((x) => x.id !== b.id && x.passings.length > idx + 1).length;
      const mark = wp.kind === 'mark' ? wp.a() : null;
      const circle = wp.circleM ?? cfg.circleM;
      const near = mark ? closest(b.track, (t) => wp.a(t), since, end) : null;
      // it came near, sailed on for a while and the mark was not counted
      const pos = b.track.at(-1), mNow = mark ?? null;
      const gone = !!pos && !!mNow && dist(project(pos, mNow), { x: 0, y: 0 }) > circle * 3;
      if (near && gone && near.d < circle * 3 && end - near.t > 60_000) list.push({ index: idx, at: near.t, grade: 'missed', reason: near.d <= circle ? 'rounded the wrong way' : `went by at ${Math.round(near.d)} m, the circle is ${Math.round(circle)} m` });
      else if (ahead >= Math.max(1, Math.ceil((input.boats.length - 1) / 2)) && end - since > 20 * 60_000) list.push({ index: idx, at: null, grade: 'missed', reason: 'most boats are two marks further' });
    }
    out[b.id] = list;
  }
  return out;
}

/** first index with t > time */
function after(a: Pt[], t: number) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].t <= t) lo = m + 1; else hi = m; } return lo; }
function between(a: Pt, b: Pt, t: number): LatLon { const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0; return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f }; }
function centre(w: RaceConfig['waypoints'][number], t: number): LatLon | null { const a = w.a(t), b = w.b?.(t); return a && b ? { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 } : a; }

function closest(track: Pt[], mark: LatLon | ((t: number) => LatLon | null), from: number, to: number): { d: number; t: number } | null {
  let best: { d: number; t: number } | null = null;
  for (let i = Math.max(1, after(track, from)); i < track.length && track[i].t <= to; i++) {
    const m = typeof mark === 'function' ? mark(track[i].t) : mark;
    if (!m) continue;
    const d = segPointDist(project(track[i - 1], m), project(track[i], m), { x: 0, y: 0 });
    if (!best || d < best.d) best = { d, t: track[i].t };
  }
  return best;
}
