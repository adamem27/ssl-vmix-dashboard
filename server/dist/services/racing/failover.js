// Tracker failover: a boat can carry up to three trackers in priority order (1 = primary).
// A fix from a lower-priority tracker is only used while every higher-priority tracker has been silent for STALE_MS
// (less when the trackers send often: LiveRace.silentMs),
// so two devices on one boat never interleave their (slightly different) positions.
export const STALE_MS = 20_000;
export class Failover {
    keys;
    staleMs;
    seen = new Map(); // key -> newest fix time
    constructor(keys, staleMs = STALE_MS) {
        this.keys = keys;
        this.staleMs = staleMs;
    }
    get limit() { return typeof this.staleMs === 'number' ? this.staleMs : this.staleMs(); }
    /** Register a fix (in time order) and say whether the engine should use it. */
    accept(key, t) {
        const i = this.keys.indexOf(key);
        if (i < 0)
            return false;
        if (t > (this.seen.get(key) ?? 0))
            this.seen.set(key, t);
        for (let j = 0; j < i; j++) {
            const s = this.seen.get(this.keys[j]);
            if (s !== undefined && t - s <= this.limit)
                return false; // a better tracker is alive
        }
        return true;
    }
    /** Index (0-based) of the tracker that is in use at `now`: the best one heard within the stale window, else the freshest ever heard, else -1. */
    active(now) {
        for (let i = 0; i < this.keys.length; i++) {
            const s = this.seen.get(this.keys[i]);
            if (s !== undefined && now - s <= this.limit)
                return i;
        }
        let best = -1, bt = -1;
        this.keys.forEach((k, i) => { const s = this.seen.get(k); if (s !== undefined && s > bt) {
            bt = s;
            best = i;
        } });
        return best;
    }
    lastSeen(key) {
        return this.seen.get(key) ?? null;
    }
}
