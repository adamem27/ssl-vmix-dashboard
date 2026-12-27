// Position history of tracked course elements (buoys on RIBs, committee boat, pin). Marks move during a race:
// they are laid after the warm-up, moved for a change of course and taken back to port after the last boat rounded.
// The race engine therefore asks "where was this mark at time t", never "where is it now".
import type { LatLon } from './geo.js';

export interface Pos { t: number; lat: number; lon: number }

export class PositionHistory {
  private byKey = new Map<string, Pos[]>();

  /** Adds a fix. Fixes normally arrive in time order; a late one is inserted at its place. Duplicates are ignored. */
  add(key: string, p: Pos) {
    let a = this.byKey.get(key);
    if (!a) this.byKey.set(key, (a = []));
    const last = a[a.length - 1];
    if (!last || p.t > last.t) { a.push(p); return; }
    const i = this.index(a, p.t);
    if (a[i - 1]?.t === p.t) return;
    a.splice(i, 0, p);
  }

  /** first index with t > time */
  private index(a: Pos[], t: number) {
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].t <= t) lo = m + 1; else hi = m; }
    return lo;
  }

  has(key: string) { return !!this.byKey.get(key)?.length; }

  /** The last fix at or before t (undefined t = the newest). Before the first fix: the first one, so a mark has a place
   * from the start of the replay. Linear interpolation between two fixes less than 30 s apart. */
  at(key: string, t?: number): (Pos & { age: number }) | null {
    const a = this.byKey.get(key);
    if (!a?.length) return null;
    if (t === undefined) return { ...a[a.length - 1], age: 0 };
    const i = this.index(a, t);
    if (i === 0) return { ...a[0], age: a[0].t - t }; // not heard yet: as uncertain as the wait until it is
    const p = a[i - 1], n = a[i];
    if (n && n.t - p.t < 30_000 && n.t > p.t) {
      const f = (t - p.t) / (n.t - p.t);
      return { t, lat: p.lat + (n.lat - p.lat) * f, lon: p.lon + (n.lon - p.lon) * f, age: 0 };
    }
    return { ...p, age: t - p.t };
  }

  /**
   * Position of an element with several trackers: the first one unless its data is older than `staleMs` and another's is
   * fresher. Without a time (the newest place): unless another has been heard more than `staleMs` after it.
   */
  pick(keys: string[], t: number | undefined, staleMs: number): LatLon | null {
    if (t === undefined) { const k = this.newestOf(keys, staleMs), p = k && this.at(k); return p ? { lat: p.lat, lon: p.lon } : null; }
    let best: (Pos & { age: number }) | null = null;
    for (const k of keys) {
      const f = this.at(k, t);
      if (!f) continue;
      if (!best) best = f;
      else if (best.age > staleMs && f.age < best.age) best = f;
    }
    return best ? { lat: best.lat, lon: best.lon } : null;
  }

  /** The tracker in use now: the first one, unless a later one has been heard more than `staleMs` after it. */
  newestOf(keys: string[], staleMs: number): string | null {
    let best: { k: string; t: number } | null = null;
    for (const k of keys) {
      const t = this.byKey.get(k)?.at(-1)?.t;
      if (t !== undefined && (!best || t - best.t > staleMs)) best = { k, t };
    }
    return best?.k ?? null;
  }

  /** Fixes of an element with several trackers between two times (inclusive): the first tracker's, and a later one's for the time every better one was silent. */
  rangeOf(keys: string[], from: number, to: number, staleMs: number): Pos[] {
    if (keys.length < 2) return keys.length ? this.range(keys[0], from, to) : [];
    const all = keys.map((k) => this.byKey.get(k) ?? []);
    return keys.flatMap((k, i) => this.range(k, from, to).filter((p) => all.slice(0, i).every((better) => {
      const last = better[this.index(better, p.t) - 1]; // none yet: it has not been heard
      return !last || p.t - last.t > staleMs;
    }))).sort((a, b) => a.t - b.t);
  }

  /** All fixes of a key between two times (inclusive), for drawing a mark's trail or exporting it. */
  range(key: string, from: number, to: number): Pos[] {
    const a = this.byKey.get(key) ?? [];
    return a.slice(this.index(a, from - 1), this.index(a, to));
  }

  keys() { return [...this.byKey.keys()]; }
  clear() { this.byKey.clear(); }
}
