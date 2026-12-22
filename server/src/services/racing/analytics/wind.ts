// True wind direction estimated from the boats themselves. Sailing boats sail at a fairly constant angle to the wind
// upwind and downwind, on both tacks, so the headings of the fleet on steady segments tell where the wind comes from:
// the wind is the bisector of the two upwind headings (port and starboard tack), and the reverse of the bisector of
// the two downwind headings. This is what lets us show wind shifts without any weather station on the water, and it
// works on any archive (a GPX export has no wind at all). A committee or weather-station report, when present, wins.
import { angDiff, angSigned, circMean, norm360, type KPt } from './kinematics.js';

export interface WindPoint { t: number; twd: number; conf: number; n: number; source: 'estimated' | 'reported' | 'prior' }
export interface WindShift { t: number; from: number; to: number; delta: number }
export interface WindAnalysis {
  series: WindPoint[];
  median: number | null;
  min: number | null;
  max: number | null;
  shifts: WindShift[];
  upwindTwa: number | null; // half the tacking angle seen in the data
  downwindTwa: number | null;
}

interface Sample { t: number; cog: number; sog: number }

/** Steady sailing samples (every `everyMs`): speed above `minKn` and no turn larger than 12 degrees within ±6 s. */
export function steadySamples(track: KPt[], everyMs = 5000, minKn = 3): Sample[] {
  const out: Sample[] = [];
  let lastT = -Infinity;
  for (let i = 6; i < track.length - 6; i++) {
    const p = track[i];
    if (p.t - lastT < everyMs || p.sog < minKn) continue;
    const a = track[i - 6], b = track[i + 6];
    if (b.t - a.t > 14_000) continue;
    if (angDiff(a.cog, p.cog) > 12 || angDiff(p.cog, b.cog) > 12) continue;
    out.push({ t: p.t, cog: p.cog, sog: p.sog });
    lastT = p.t;
  }
  return out;
}

/** Half tacking angle (or half gybing angle when `downwind`) over the whole race, given a first wind guess. */
function halfAngle(samples: Sample[], twd: (t: number) => number | null, downwind: boolean): number | null {
  const s: number[] = [], p: number[] = [];
  for (const x of samples) {
    const w = twd(x.t);
    if (w == null) continue;
    const ref = downwind ? norm360(w + 180) : w;
    const rel = angSigned(ref, x.cog); // heading relative to the wind axis
    if (Math.abs(rel) > 75 || Math.abs(rel) < 5) continue;
    (rel < 0 ? s : p).push(Math.abs(rel));
  }
  if (s.length < 5 || p.length < 5) return null;
  const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
  const h = (med(s) + med(p)) / 2;
  return downwind ? 180 - h : h;
}

/**
 * Wind series over [from, to] every `stepMs`. `prior(t)` is the first guess (committee report, or the axis of the
 * first leg). Two passes: the second classifies the samples with the first pass's result, so a slow 30 degree
 * shift during the race is followed.
 */
export function estimateWind(tracks: KPt[][], from: number, to: number, prior: (t: number) => number | null, opts: { stepMs?: number; windowMs?: number } = {}): WindAnalysis {
  const step = opts.stepMs ?? 15_000, win = opts.windowMs ?? 240_000;
  const samples = tracks.flatMap((tr) => steadySamples(tr)).filter((s) => s.t >= from - win && s.t <= to + win).sort((a, b) => a.t - b.t);
  let guess = prior;
  let series: WindPoint[] = [];
  let upTwa: number | null = null, downTwa: number | null = null;
  for (let pass = 0; pass < 3; pass++) {
    upTwa = halfAngle(samples, guess, false) ?? upTwa;
    downTwa = halfAngle(samples, guess, true) ?? downTwa;
    const up = upTwa ?? 42, down = downTwa ?? 145;
    series = [];
    let lo = 0;
    for (let t = from; t <= to; t += step) {
      while (lo < samples.length && samples[lo].t < t - win / 2) lo++;
      const g = guess(t);
      const est: number[] = [], wts: number[] = [];
      if (g != null) {
        for (let i = lo; i < samples.length && samples[i].t <= t + win / 2; i++) {
          const x = samples[i];
          const rel = angSigned(g, x.cog); // < 0: heading left of the wind = starboard tack upwind
          const a = Math.abs(rel);
          const w = 1 - Math.abs(x.t - t) / (win / 2) * 0.5; // closer in time counts more
          if (a < up + 25 && a > Math.max(5, up - 25)) { est.push(norm360(x.cog + (rel < 0 ? up : -up))); wts.push(w); }
          else if (a > down - 25 && a < Math.min(178, down + 25)) { est.push(norm360(x.cog + (rel < 0 ? down : -down))); wts.push(w * 0.6); }
        }
      }
      let m = est.length >= 4 ? circMean(est, wts) : null;
      if (m != null) {
        // drop outliers once (a boat reaching or luffing) and average again
        const keep = est.map((e, i) => [e, wts[i]] as const).filter(([e]) => angDiff(e, m!) < 20);
        if (keep.length >= 4) m = circMean(keep.map((k) => k[0]), keep.map((k) => k[1])) ?? m;
        series.push({ t, twd: Math.round(m * 10) / 10, conf: Math.min(1, est.length / 40), n: est.length, source: 'estimated' });
      } else if (g != null) {
        series.push({ t, twd: g, conf: 0, n: 0, source: 'prior' });
      }
    }
    series = smooth(series);
    const snap = series;
    guess = (t: number) => windAt(snap, t) ?? prior(t);
  }
  return { series, ...stats(series), upwindTwa: upTwa != null ? Math.round(upTwa) : null, downwindTwa: downTwa != null ? Math.round(downTwa) : null };
}

/** circular moving average over ±2 points, estimated points only */
function smooth(s: WindPoint[]): WindPoint[] {
  return s.map((p, i) => {
    if (p.source !== 'estimated') return p;
    const near = s.slice(Math.max(0, i - 2), i + 3).filter((q) => q.source === 'estimated');
    const m = circMean(near.map((q) => q.twd), near.map((q) => 0.2 + q.conf));
    return m == null ? p : { ...p, twd: Math.round(m * 10) / 10 };
  });
}

/** Wind at t from a series (linear between points, circular). */
export function windAt(s: WindPoint[], t: number): number | null {
  if (!s.length) return null;
  if (t <= s[0].t) return s[0].twd;
  if (t >= s[s.length - 1].t) return s[s.length - 1].twd;
  let lo = 0, hi = s.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m].t <= t) lo = m; else hi = m; }
  const a = s[lo], b = s[hi];
  const f = (t - a.t) / (b.t - a.t || 1);
  return norm360(a.twd + angSigned(a.twd, b.twd) * f);
}

function stats(series: WindPoint[]): Omit<WindAnalysis, 'series' | 'upwindTwa' | 'downwindTwa'> {
  const est = series.filter((p) => p.source !== 'prior');
  if (!est.length) return { median: null, min: null, max: null, shifts: [] };
  const mean = circMean(est.map((p) => p.twd))!;
  const rel = est.map((p) => angSigned(mean, p.twd)).sort((a, b) => a - b);
  const median = norm360(mean + rel[rel.length >> 1]);
  // shifts: swings of 6 degrees or more between turning points (veer > 0 = clockwise); a turning point is confirmed
  // once the wind has come back 3 degrees from it, so noise does not split one shift into many
  const shifts: WindShift[] = [];
  let pivot = est[0], ext = est[0], dir = 0;
  for (let i = 1; i < est.length; i++) {
    const p = est[i];
    const fromPivot = angSigned(pivot.twd, p.twd);
    if (dir === 0) { if (Math.abs(fromPivot) >= 3) { dir = Math.sign(fromPivot); ext = p; } continue; }
    if (angSigned(ext.twd, p.twd) * dir > 0) { ext = p; continue; }
    if (Math.abs(angSigned(ext.twd, p.twd)) >= 3) {
      const delta = angSigned(pivot.twd, ext.twd);
      if (Math.abs(delta) >= 6) shifts.push({ t: ext.t, from: pivot.twd, to: ext.twd, delta: Math.round(delta) });
      pivot = ext; ext = p; dir = -dir;
    }
  }
  if (dir !== 0) {
    const delta = angSigned(pivot.twd, ext.twd);
    if (Math.abs(delta) >= 6) shifts.push({ t: ext.t, from: pivot.twd, to: ext.twd, delta: Math.round(delta) });
  }
  return { median: Math.round(median), min: Math.round(norm360(mean + rel[0])), max: Math.round(norm360(mean + rel[rel.length - 1])), shifts };
}
