// Rehearsal: a race of simulated boats, sailed in real time on a short windward-leeward course, so the crew can
// practise with everything that reads a live race (ranking, player, TRACKING GFX, 3D feed) without any tracker.
// The boats' positions go through the same tables as real trackers; the race is in no group, so it has no results.
import { nowIso } from '../../db/db.js';
import { activeEvent } from '../../db/db.js';
import { badRequest } from '../errors.js';
import { addWind, createRace, ensureTracker, insertFixes, REHEARSAL, saveMark, setBoat, setCourse } from './manage.js';
const KN = 0.514444;
const M_PER_DEG = 111_195;
const LEG_M = 600;
const HALF_LINE_M = 60;
const GATE_M = 90; // the gate lies this far up the course from the start line
const HALF_GATE_M = 25;
const DEFAULT_CENTRE = { lat: -22.915, lon: -43.155 }; // Rio, Flamengo bay
/** Course positions in the wind's frame: u = metres upwind of the start line, c = metres to the right of it. */
export class SimRun {
    centre;
    windFrom;
    startAt;
    boats = [];
    targets = [];
    last;
    constructor(centre, windFrom, startAt, laps, trackers) {
        this.centre = centre;
        this.windFrom = windFrom;
        this.startAt = startAt;
        for (let i = 0; i < laps; i++) {
            if (i > 0)
                this.targets.push({ u: GATE_M - 12, c: 0 });
            this.targets.push({ u: LEG_M, c: 0 });
        }
        this.targets.push({ u: -20, c: 0 }); // the finish is the start line, sailed downwind
        this.last = 0;
        const n = trackers.length;
        this.boats = trackers.map((trackerId, i) => ({
            trackerId, lane: n > 1 ? -45 + (90 * i) / (n - 1) : 0, pace: 1 - 0.012 * ((i * 7) % n) + 0.004 * (i % 3), delayS: 1 + ((i * 3) % 5) * 1.3,
            u: -120, c: 0, tack: i % 2 ? 1 : -1, slowS: 0, leg: 0, cog: 0, sog: 0, battery: 96 - i * 3, doneAt: null,
        }));
    }
    toLatLon(u, c) {
        const w = (this.windFrom * Math.PI) / 180;
        const x = u * Math.sin(w) + c * Math.cos(w), y = u * Math.cos(w) - c * Math.sin(w);
        return { lat: this.centre.lat + y / M_PER_DEG, lon: this.centre.lon + x / (M_PER_DEG * Math.cos((this.centre.lat * Math.PI) / 180)) };
    }
    /** Moves every boat to time t (ms) and returns their fixes. */
    step(t) {
        const dt = this.last ? Math.min(5, (t - this.last) / 1000) : 1;
        this.last = t;
        return this.boats.map((b, i) => {
            const u0 = b.u, c0 = b.c;
            const toGo = (this.startAt - t) / 1000 + b.delayS;
            if (b.leg === 0 && toGo > 0) {
                // before the start: reaching behind the line, then up to it at full speed
                b.u = -Math.min(110, 3.6 * toGo);
                b.c = b.lane + (toGo > 30 ? 25 * Math.sin(t / 9000 + i) : 0);
            }
            else
                this.sail(b, dt, t, i);
            const du = b.u - u0, dc = b.c - c0, d = Math.hypot(du, dc);
            if (d > 0.05)
                b.cog = (this.windFrom + (Math.atan2(dc, du) * 180) / Math.PI + 720) % 360;
            b.sog = Math.min(16, d / dt / KN);
            const p = this.toLatLon(b.u + (Math.random() - 0.5) * 0.6, b.c + (Math.random() - 0.5) * 0.6);
            return { trackerId: b.trackerId, fix: { t, lat: p.lat, lon: p.lon, sogKn: Math.round(b.sog * 10) / 10, cog: Math.round(b.cog), battery: b.battery } };
        });
    }
    sail(b, dt, t, i) {
        const target = this.targets[b.leg];
        if (!target) {
            // finished: a slow drift away from the line
            b.doneAt ??= t;
            b.u -= 0.8 * dt;
            b.c += (i % 2 ? 0.5 : -0.5) * dt;
            return;
        }
        const du = target.u - b.u, dc = target.c - b.c;
        const up = du > 0, ang = ((up ? 42 : 36) * Math.PI) / 180;
        const gust = 1 + 0.05 * Math.sin(t / 23_000 + i * 1.7);
        let v = (up ? 7.6 : 10.2) * KN * b.pace * gust;
        if (b.slowS > 0) {
            v *= 0.6;
            b.slowS -= dt;
        }
        const dist = Math.hypot(du, dc);
        if (dist <= Math.max(8, v * dt)) {
            b.u = target.u;
            b.c = target.c;
            b.leg++;
            b.slowS = 3;
            b.tack = i % 2 ? 1 : -1;
            return;
        }
        const reach = Math.abs(du) * Math.tan(ang);
        if (dist < 40 || Math.abs(dc) >= reach) {
            // on or past the layline (or close): straight at the mark
            b.u += (du / dist) * v * dt;
            b.c += (dc / dist) * v * dt;
            return;
        }
        const width = 110 + 14 * i; // how far to the side this boat goes before it tacks
        if (b.c * b.tack > width) {
            b.tack = -b.tack;
            b.slowS = up ? 7 : 4;
        }
        b.u += Math.sign(du) * Math.cos(ang) * v * dt;
        b.c += b.tack * Math.sin(ang) * v * dt;
    }
    /** Every boat has been in for a while. */
    over(t) { return this.boats.every((b) => b.doneAt != null && t - b.doneAt > 20_000); }
}
export class Simulator {
    db;
    runs = new Map();
    constructor(db) {
        this.db = db;
    }
    /** Creates the rehearsal race and sets its boats going. Returns the race id. */
    start(opts = {}) {
        const db = this.db;
        this.room();
        const laps = Math.max(1, Math.min(3, Math.round(opts.laps ?? 1)));
        const startInS = Math.max(20, Math.min(900, opts.startInS ?? 60));
        const ev = activeEvent(db);
        const group = opts.fleetId ? db.prepare('SELECT name FROM fleets WHERE id = ?').get(opts.fleetId) : undefined;
        const teams = (group
            ? db.prepare('SELECT t.id, t.code FROM fleet_slots fs JOIN teams t ON t.id = fs.team_id WHERE fs.fleet_id = ? ORDER BY fs.position').all(opts.fleetId)
            : db.prepare('SELECT DISTINCT t.id, t.code FROM teams t JOIN fleet_slots fs ON fs.team_id = t.id JOIN fleet_sets s ON s.id = fs.fleet_set_id WHERE s.event_id = ? ORDER BY t.code LIMIT 4').all(ev.id));
        if (teams.length < 2)
            throw badRequest('A rehearsal needs a group with at least two teams.');
        const c = db.prepare(`SELECT t.last_lat AS lat, t.last_lon AS lon FROM trk_marks m JOIN trk_trackers t ON t.id = m.tracker1_id
      WHERE m.event_id = ? AND t.last_lat IS NOT NULL ORDER BY t.last_fix_at DESC LIMIT 1`).get(ev.id);
        const now = Date.now(), startAt = now + startInS * 1000, wind = 175;
        const trackers = teams.map((t) => ensureTracker(db, `sim:${this.runs.size}:${t.code}`, { label: `${t.code} (simulated)`, kind: 'sim' }));
        const run = new SimRun(c ?? DEFAULT_CENTRE, wind, startAt, laps, trackers);
        const raceId = db.transaction(() => {
            const mark = (name, role, u, x) => {
                const p = run.toLatLon(u, x);
                const cur = db.prepare('SELECT id FROM trk_marks WHERE event_id = ? AND name = ?').get(ev.id, name);
                return saveMark(db, ev.id, { id: cur?.id, name, role, lat: p.lat, lon: p.lon });
            };
            const pin = mark('SIM Pin', 'pin', 0, -HALF_LINE_M), boat = mark('SIM Committee', 'committee', 0, HALF_LINE_M), m1 = mark('SIM M1', 'mark', LEG_M, 0);
            const gl = mark('SIM Gate L', 'gate', GATE_M, -HALF_GATE_M), gr = mark('SIM Gate R', 'gate', GATE_M, HALF_GATE_M);
            const id = createRace(db, { eventId: ev.id, name: `Rehearsal${group ? ` · ${group.name}` : ''}`, scheduledStart: startAt });
            db.prepare('UPDATE trk_races SET notes = ?, available_from = ?, updated_at = ? WHERE id = ?').run(REHEARSAL, now, nowIso(), id);
            const laid = Array.from({ length: laps }, (_, i) => [
                ...(i > 0 ? [{ kind: 'gate', mark_a_id: gl, mark_b_id: gr, label: laps > 2 ? `Gate ${i}` : 'Gate', short_name: laps > 2 ? `G${i}` : 'Gate' }] : []),
                { kind: 'mark', mark_a_id: m1, label: laps > 1 ? `M1 (${i + 1})` : 'M1', short_name: laps > 1 ? `M1.${i + 1}` : 'M1' },
            ]).flat();
            setCourse(db, id, [
                { kind: 'start_line', mark_a_id: pin, mark_b_id: boat, label: 'Start', short_name: 'Start' }, ...laid,
                { kind: 'finish_line', mark_a_id: pin, mark_b_id: boat, label: 'Finish', short_name: 'Fin' },
            ]);
            teams.forEach((t, i) => setBoat(db, id, t.id, { tracker1_id: trackers[i] }));
            addWind(db, id, { direction: wind, speedKn: 13, note: 'simulated', at: now });
            return id;
        })();
        this.go(raceId, run, 'SIM');
        return raceId;
    }
    room() { if (this.runs.size >= 2)
        throw badRequest('Two rehearsals are running already. Stop one first.'); }
    /** The buoys of the races under way: another one lays its own. */
    buoys() { return [...this.runs.values()].map((r) => r.buoys); }
    /** Sets the boats of a race going, once a second until everybody is in. */
    go(raceId, run, buoys) {
        const db = this.db;
        const tick = () => {
            const t = Date.now();
            try {
                const r = db.prepare('SELECT status FROM trk_races WHERE id = ?').get(raceId);
                if (!r || r.status === 'abandoned')
                    return this.stop(raceId);
                if (run.over(t)) {
                    db.prepare("UPDATE trk_races SET status = 'finished', ends_at = COALESCE(ends_at, ?), updated_at = ? WHERE id = ?").run(t, nowIso(), raceId);
                    return this.stop(raceId);
                }
                for (const { trackerId, fix } of run.step(t))
                    insertFixes(db, trackerId, [fix], t);
            }
            catch {
                this.stop(raceId);
            }
        };
        const timer = setInterval(tick, 1000);
        timer.unref();
        this.runs.set(raceId, { timer, buoys });
        tick();
    }
    running() { return [...this.runs.keys()]; }
    stop(raceId) {
        for (const [id, r] of this.runs)
            if (raceId == null || raceId === id) {
                clearInterval(r.timer);
                this.runs.delete(id);
            }
    }
}
