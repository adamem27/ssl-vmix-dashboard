// GPS sanity filter: drops impossible positions (jumps of hundreds of metres in a second, invalid coordinates)
// before they can create false mark roundings or ruin the track. A tracker that really moved (e.g. it was switched
// off and carried elsewhere) is accepted again after a few consistent fixes.
import { project, dist } from './geo.js';
const KN = 0.514444;
export class SpikeFilter {
    maxKn;
    resyncAfter;
    last = null;
    pending = [];
    constructor(maxKn = 70, resyncAfter = 3) {
        this.maxKn = maxKn;
        this.resyncAfter = resyncAfter;
    }
    static valid(f) {
        return Number.isFinite(f.lat) && Number.isFinite(f.lon) && Math.abs(f.lat) <= 90 && Math.abs(f.lon) <= 180 && !(f.lat === 0 && f.lon === 0) && !(f.speedKn != null && (f.speedKn < 0 || f.speedKn > 120));
    }
    /** True when the fix is plausible and should be used. Call in time order per boat. */
    accept(f) {
        if (!SpikeFilter.valid(f))
            return false;
        const prev = this.last;
        if (!prev) {
            this.last = f;
            return true;
        }
        const dt = Math.max(0, (f.t - prev.t) / 1000);
        const d = dist(project(f, prev), { x: 0, y: 0 });
        const allowed = this.maxKn * KN * dt + 40; // 40 m covers GPS noise and short gaps
        if (d <= allowed) {
            this.last = f;
            this.pending = [];
            return true;
        }
        // suspicious: wait for a consistent run before believing a teleport
        const p = this.pending;
        if (p.length && dist(project(f, p[p.length - 1]), { x: 0, y: 0 }) > 100 + this.maxKn * KN * Math.max(0, (f.t - p[p.length - 1].t) / 1000))
            this.pending = [];
        this.pending.push(f);
        if (this.pending.length >= this.resyncAfter) {
            this.last = f;
            this.pending = [];
            return true;
        }
        return false;
    }
}
