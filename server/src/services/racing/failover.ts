// Tracker failover: a boat can carry up to three trackers in priority order (1 = primary).
// A fix from a lower-priority tracker is only used while every higher-priority tracker has been silent for STALE_MS
// (less when the trackers send often: LiveRace.silentMs; or the time set by the race office),
// so two devices on one boat never interleave their (slightly different) positions.

import { getSetting, setSetting, type DB } from '../../db/db.js';
import { badRequest } from '../errors.js';

export const STALE_MS = 20_000;

const SETTING = 'racing.failoverS';
/** Seconds of silence after which the next tracker takes over, as set by the race office; null = by itself. */
export function failoverS(db: DB): number | null { const n = Number(getSetting(db, SETTING) || NaN); return Number.isInteger(n) && n >= 5 && n <= 300 ? n : null; }
export function setFailoverS(db: DB, v: unknown) {
  const n = v == null || v === '' || v === 'auto' ? null : Number(v);
  if (n !== null && !(Number.isInteger(n) && n >= 5 && n <= 300)) throw badRequest('Give 5 to 300 seconds, or auto.');
  setSetting(db, SETTING, n === null ? '' : String(n));
}

export class Failover {
  private seen = new Map<string, number>(); // key -> newest fix time

  constructor(private keys: string[], private staleMs: number | (() => number) = STALE_MS) {}
  private get limit() { return typeof this.staleMs === 'number' ? this.staleMs : this.staleMs(); }

  /** Register a fix (in time order) and say whether the engine should use it. */
  accept(key: string, t: number): boolean {
    const i = this.keys.indexOf(key);
    if (i < 0) return false;
    if (t > (this.seen.get(key) ?? 0)) this.seen.set(key, t);
    for (let j = 0; j < i; j++) {
      const s = this.seen.get(this.keys[j]);
      if (s !== undefined && t - s <= this.limit) return false; // a better tracker is alive
    }
    return true;
  }

  /** Index (0-based) of the tracker that is in use at `now`: the best one heard within the stale window, else the freshest ever heard, else -1. */
  active(now: number): number {
    for (let i = 0; i < this.keys.length; i++) {
      const s = this.seen.get(this.keys[i]);
      if (s !== undefined && now - s <= this.limit) return i;
    }
    let best = -1, bt = -1;
    this.keys.forEach((k, i) => { const s = this.seen.get(k); if (s !== undefined && s > bt) { bt = s; best = i; } });
    return best;
  }

  lastSeen(key: string): number | null {
    return this.seen.get(key) ?? null;
  }
}
