// The wind a race is measured on while the race committee has reported none: worked out from the courses of the boats,
// the same way TRACKING GFX does it, so the player, the 3D feed and the graphics put a tight fleet in the same order.
import { estimateWind, legAxes, recentCog } from '../tracking/calc.js';
import { headingDelta } from '../tracking/geo.js';
import type { Passing, Waypoint } from './engine.js';
import type { LatLon } from './geo.js';

interface Pos { t: number; lat: number; lon: number }

const STEP = 1000, LOOK_BACK = 5 * 60_000;

export class BoatsWind {
  dir: number | null = null;
  private at = 0;

  /** Reads the boats up to `now`; after a restart the last five minutes at once, as all boats may be on one tack just now. */
  update(now: number, startAt: number | null, course: Waypoint[], boats: { track: Pos[]; passed: Passing[] }[], angles: { up: number; down: number }): number | null {
    if (startAt == null || now < startAt) { this.dir = null; this.at = 0; return null; }
    if (now < this.at) this.at = 0;
    const from = Math.max(startAt, this.at + STEP, now - LOOK_BACK), step = Math.max(STEP, Math.ceil((now - from) / 100));
    for (let t = from; t <= now; t += step) this.read(t, step, course, boats, angles);
    return this.dir;
  }

  private read(t: number, step: number, course: Waypoint[], boats: { track: Pos[]; passed: Passing[] }[], angles: { up: number; down: number }) {
    this.at = t;
    const mid = (w: Waypoint) => { const a = w.a(t), b = w.b?.(t); const p: LatLon | null = a && b ? { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 } : a; return p && { lat: p.lat, lng: p.lon }; };
    const legs = legAxes(course.map(mid));
    if (!legs) return;
    const seen: { leg: number; cog: number }[] = [];
    for (const b of boats) {
      const passed = b.passed.filter((p) => p.t <= t).length;
      if (passed < 1 || passed > legs.length) continue;
      let to = b.track.length;
      while (to > 0 && b.track[to - 1].t > t) to--;
      let i = to;
      while (i > 0 && b.track[i - 1].t > t - 45_000) i--;
      const cog = recentCog(b.track.slice(i, to).map((p) => ({ id: '', type: 1, time: new Date(p.t).toISOString(), lat: p.lat, lng: p.lon, speed: 0, heading: 0 })), t);
      if (cog != null) seen.push({ leg: passed - 1, cog });
    }
    const est = estimateWind(legs, seen, this.dir, angles);
    // a tenth of the way to each new reading a second: a shift shows over about 10 s, one odd reading hardly at all
    if (est != null) this.dir = this.dir == null ? est : (this.dir + (1 - 0.9 ** (step / 1000)) * headingDelta(this.dir, est) + 360) % 360;
  }
}
