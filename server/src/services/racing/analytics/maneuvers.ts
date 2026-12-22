// Maneuver detection: tacks, gybes, penalty turns and other big course changes (roundings, luffing), with the
// distance each one cost. The loss is measured along the wind: how far the boat would have got at its VMG before
// the maneuver, minus how far it really got, over the maneuver and the acceleration after it.
import { angSigned, indexAt, MS_TO_KN, norm360, rad, type KPt } from './kinematics.js';

export type ManeuverKind = 'tack' | 'gybe' | 'penalty' | 'head_up' | 'bear_away' | 'turn';

export interface Maneuver {
  t: number; // middle of the turn
  t0: number;
  t1: number;
  kind: ManeuverKind;
  turn: number; // total heading change, signed (> 0 clockwise)
  headingIn: number;
  headingOut: number;
  speedInKn: number;
  speedOutKn: number;
  minSpeedKn: number;
  durationS: number;
  lossM: number | null; // distance lost along the wind (positive = lost)
  lat: number;
  lon: number;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);

/** Unwrapped heading: no jumps at 0/360, so turns can be summed. */
function unwrap(track: KPt[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < track.length; i++) out.push(i ? out[i - 1] + angSigned(track[i - 1].cog, track[i].cog) : track[i].cog);
  return out;
}

export function detectManeuvers(track: KPt[], windAt: (t: number) => number | null, opts: { minTurn?: number; minKn?: number } = {}): Maneuver[] {
  const minTurn = opts.minTurn ?? 50, minKn = opts.minKn ?? 1.5;
  if (track.length < 20) return [];
  const h = unwrap(track);
  // turn rate over ±2 s, deg/s
  const rate = track.map((p, i) => {
    const a = Math.max(0, i - 2), b = Math.min(track.length - 1, i + 2);
    const dt = (track[b].t - track[a].t) / 1000;
    return dt > 0 && dt < 8 ? (h[b] - h[a]) / dt : 0;
  });
  const out: Maneuver[] = [];
  let i = 0;
  while (i < track.length) {
    if (Math.abs(rate[i]) < 4 || track[i].sog < minKn * 0.5) { i++; continue; }
    const sign = Math.sign(rate[i]);
    let j = i, last = i;
    // extend while turning the same way; allow 3 quiet seconds inside one maneuver (a tack in two steps)
    while (j + 1 < track.length && track[j + 1].t - track[j].t <= 3000 && j + 1 - last <= 3) {
      j++;
      if (Math.sign(rate[j]) === sign && Math.abs(rate[j]) >= 2) last = j;
    }
    j = last;
    const turn = h[j] - h[i];
    if (Math.abs(turn) >= minTurn) {
      const m = build(track, h, i, j, turn, windAt, minKn);
      if (m) out.push(m);
    }
    i = j + 1;
  }
  return out;
}

function build(track: KPt[], h: number[], i0: number, i1: number, turn: number, windAt: (t: number) => number | null, minKn: number): Maneuver | null {
  const t0 = track[i0].t, t1 = track[i1].t;
  const win = (from: number, to: number) => track.slice(Math.max(0, indexAt(track, from)), indexAt(track, to) + 1);
  const before = win(t0 - 10_000, t0 - 2000), after = win(t1 + 3000, t1 + 10_000);
  if (before.length < 3 || after.length < 3) return null;
  const speedIn = avg(before.map((p) => p.sog)), speedOut = avg(after.map((p) => p.sog));
  if (speedIn < minKn && speedOut < minKn) return null;
  const headingIn = norm360(avg(before.map((p) => h[indexAt(track, p.t)])));
  const headingOut = norm360(avg(after.map((p) => h[indexAt(track, p.t)])));
  const mid = track[(i0 + i1) >> 1];
  const span = track.slice(i0, i1 + 1);
  const minSpeed = Math.min(...span.map((p) => p.sog));
  const w = windAt(mid.t);
  let kind: ManeuverKind = 'turn';
  if (Math.abs(turn) >= 300) kind = 'penalty';
  else if (w != null) {
    const relIn = angSigned(w, headingIn), relOut = angSigned(w, headingOut); // heading relative to the wind direction
    const throughWind = Math.sign(relIn) !== Math.sign(relOut);
    if (throughWind && Math.abs(relIn) < 90 && Math.abs(relOut) < 90) kind = 'tack';
    else if (throughWind && Math.abs(relIn) > 90 && Math.abs(relOut) > 90) kind = 'gybe';
    else kind = Math.abs(relOut) < Math.abs(relIn) ? 'head_up' : 'bear_away';
  }
  return {
    t: mid.t, t0, t1, kind, turn: Math.round(turn), headingIn: Math.round(headingIn), headingOut: Math.round(headingOut),
    speedInKn: round1(speedIn), speedOutKn: round1(speedOut), minSpeedKn: round1(minSpeed), durationS: Math.round((t1 - t0) / 1000),
    lossM: kind === 'tack' || kind === 'gybe' ? loss(track, t0, t1, w!, kind === 'tack') : null,
    lat: round6(mid.lat), lon: round6(mid.lon),
  };
}

/** Distance lost along the wind over [t0 - 2 s, t1 + 12 s] against the VMG of the 10 s before the turn. */
function loss(track: KPt[], t0: number, t1: number, twd: number, upwind: boolean): number | null {
  const ux = Math.sin(rad(twd)), uy = Math.cos(rad(twd)); // unit vector towards where the wind comes from
  const sgn = upwind ? 1 : -1;
  const at = (t: number) => { const i = indexAt(track, t); return i >= 0 ? track[i] : null; };
  const a = at(t0 - 12_000), b = at(t0 - 2000), c = at(t1 + 12_000);
  if (!a || !b || !c || b.t - a.t < 5000 || c.t <= b.t) return null;
  const along = (p: KPt, q: KPt) => sgn * ((q.x - p.x) * ux + (q.y - p.y) * uy);
  const vmgIn = along(a, b) / ((b.t - a.t) / 1000); // m/s
  if (vmgIn <= 0.3) return null;
  const expected = vmgIn * ((c.t - b.t) / 1000);
  return Math.round(expected - along(b, c));
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** VMG (knots) along the wind for a point: > 0 upwind progress. */
export function vmgUpwind(p: KPt, twd: number) {
  return p.sog * Math.cos(rad(angSigned(twd, p.cog)));
}
export { MS_TO_KN };
