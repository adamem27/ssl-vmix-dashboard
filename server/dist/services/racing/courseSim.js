// Boats that sail any course by themselves: a start line, buoys and gates anywhere on the map and a wind (services/racing/testRace.ts).
// They tack and gybe where they have to, leave every buoy on its side, slow down in the turns and keep clear of each other,
// so the 2D map, the graphics and the 3D have a race worth looking at. No tracker and no real boat is involved.
import { unproject } from './geo.js';
const KN = 0.514444, RAD = Math.PI / 180, STEP = 0.25; // s
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y }), add = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k }), len = (a) => Math.hypot(a.x, a.y);
const unit = (a) => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; }, mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), right = (d) => ({ x: d.y, y: -d.x });
const heading = (d) => Math.atan2(d.x, d.y) / RAD, ahead = (h) => ({ x: Math.sin(h * RAD), y: Math.cos(h * RAD) }), turn = (from, to) => ((to - from + 540) % 360 + 360) % 360 - 180;
export const UP = 42, DOWN = 144; // the angles of the SSL47 to the wind, as the races of the dashboard have them
/** Speed of a boat in knots at an angle to the wind (0..180) and a strength: made up, but of the size an SSL47 sails at. */
export function boatSpeed(twa, windKn) {
    const P = [[0, 0.25], [30, 0.5], [42, 0.75], [60, 0.9], [90, 1.03], [120, 1.08], [144, 1], [180, 0.8]], a = Math.min(180, Math.abs(twa)), i = Math.max(1, P.findIndex((p) => a <= p[0]));
    const k = P[i - 1][1] + ((P[i][1] - P[i - 1][1]) * (a - P[i - 1][0])) / (P[i][0] - P[i - 1][0]);
    return 10.2 * k * ((1 - Math.exp(-windKn / 7)) / (1 - Math.exp(-13 / 7)));
}
export class CourseRun {
    origin;
    c;
    startAt;
    n;
    boats;
    ways = [];
    t0 = null;
    up; // from the start line to the first leg
    line;
    constructor(origin, c, startAt, n) {
        this.origin = origin;
        this.c = c;
        this.startAt = startAt;
        this.n = n;
        const [a, b] = c.start, m = mid(a, b), first = this.goal(c.legs[0]) ?? mid(...c.finish), dir = unit(sub(first, m));
        this.line = { a, along: unit(sub(b, a)), width: len(sub(b, a)) };
        let r = right(this.line.along);
        if (r.x * dir.x + r.y * dir.y < 0)
            r = { x: -r.x, y: -r.y };
        this.up = r;
        // over the line close-hauled when the first leg goes into the wind, straight at the buoy when it does not
        const bearing = heading(dir), twa = turn(c.windFrom, bearing), start = Math.abs(twa) < UP ? c.windFrom - UP : Math.abs(twa) > DOWN ? c.windFrom + (twa < 0 ? -DOWN : DOWN) : bearing;
        this.h0 = ahead(start).x * r.x + ahead(start).y * r.y > 0.25 ? start : heading(r);
        this.boats = Array.from({ length: n }, (_, i) => ({ i, p: a, h: this.h0, v: 0, pace: 1 - 0.035 * (((i * 7) % n) / n) + 0.004 * (i % 3), delay: 0.8 + ((i * 3) % 5) * 0.7, lane: this.line.width * (0.12 + (0.76 * (i + 0.5)) / n), at: 0, way: 0, tack: 1, tacked: -99, done: null, on: false, battery: 96 - (i % 20) * 2 }));
        for (const b of this.boats)
            this.ways.push(this.path(b));
    }
    h0;
    goal(l) { return l && (l.b ? mid(l.a, l.b) : l.a); }
    /** The points a boat sails over: round every buoy on its side, a little wider than the boat inside it. */
    path(b) {
        const { start, legs, finish } = this.c, goals = [mid(...start), ...legs.map((l) => this.goal(l)), mid(...finish)], out = [], r = 13 + (b.i % 4) * 5;
        legs.forEach((l, k) => {
            const inn = unit(sub(goals[k + 1], goals[k])), o = unit(sub(goals[k + 2], goals[k + 1]));
            let buoy = l.a, side; // 1: the buoy is on the left of the boat
            if (l.b) { // through the gate, then round one of its buoys: the nearer half of the fleet takes the one, the other half the other
                const g = unit(sub(l.b, l.a)), rn = right(inn), aRight = -(g.x * rn.x + g.y * rn.y) > 0;
                buoy = b.i % 2 ? l.a : l.b;
                side = (buoy === l.a) === aRight ? -1 : 1;
                const w = len(sub(l.b, l.a)), away = Math.min(r, w * 0.4);
                out.push({ p: add(add(buoy, right(inn), side * away), inn, -8) });
            }
            else {
                side = l.side ? (l.side === 'port' ? 1 : -1) : inn.x * o.y - inn.y * o.x >= 0 ? 1 : -1; // left out: the side of the turn
                out.push({ p: add(buoy, right(inn), side * r) });
            }
            const w1 = right(inn), w2 = right(o), s = { x: w1.x + w2.x, y: w1.y + w2.y }, sharp = inn.x * o.x + inn.y * o.y < 0.9;
            if (sharp) {
                const m = len(s) > 0.35 ? unit(s) : { x: inn.x * side, y: inn.y * side };
                out.push({ p: add(buoy, m, side * r) }, { p: add(buoy, right(o), side * r) });
            }
        });
        const [fa, fb] = finish, f = 0.25 + (0.5 * (b.i + 0.5)) / this.n, on = add(fa, sub(fb, fa), f), from = goals[goals.length - 2], d = unit(sub(on, from)), ln = right(unit(sub(fb, fa))), s = ln.x * d.x + ln.y * d.y >= 0 ? 1 : -1;
        out.push({ p: add(on, ln, 12 * s) }); // over the line, not up to it
        return out;
    }
    /** Before the gun: up and down behind the line in long ovals, then at it, over it `delay` seconds after the gun. */
    before(b, toGo) {
        const v = boatSpeed(turn(this.c.windFrom, this.h0), this.c.windKn) * KN * b.pace, h = ahead(this.h0), s = toGo * v, run = 34 * v, R = 24, L = Math.max(10, run - 50), back = right(h), w = b.lane;
        // the side of the ovals: away from the course
        const side = back.x * this.up.x + back.y * this.up.y < 0 ? 1 : -1, bk = { x: back.x * side, y: back.y * side };
        const over = add(this.line.a, this.line.along, w);
        let u, c, d = 0; // along h, to the side, direction in the oval
        if (s <= run) {
            u = -s;
            c = 0;
        }
        else {
            const lap = 2 * L + 2 * Math.PI * R, q = (s - run) % lap;
            if (q < Math.PI * R) {
                const f = q / R;
                u = -run - R * Math.sin(f);
                c = R * (1 - Math.cos(f));
                d = f;
            }
            else if (q < Math.PI * R + L) {
                u = -run + (q - Math.PI * R);
                c = 2 * R;
                d = Math.PI;
            }
            else if (q < 2 * Math.PI * R + L) {
                const f = (q - Math.PI * R - L) / R;
                u = -run + L + R * Math.sin(f);
                c = R * (1 + Math.cos(f));
                d = Math.PI + f;
            }
            else {
                u = -run + L - (q - 2 * Math.PI * R - L);
                c = 0;
            }
        }
        b.p = add(add(over, h, u), bk, c);
        b.h = (this.h0 - (side * d) / RAD + 720) % 360;
        b.v = v;
    }
    sail(b, dt, t) {
        const W = this.c.windFrom, kn = this.c.windKn, list = this.ways[b.i], g = list[b.way], to = g ? g.p : add(b.p, ahead(b.h), 100), d = sub(to, b.p), dist = len(d);
        let want = b.h;
        if (g) {
            const bear = heading(d), twa = turn(W, bear), a = Math.abs(twa), beat = a < UP - 1, run = a > DOWN + 1;
            if (dist < 45 || !(beat || run))
                want = beat && dist > 22 ? W + b.tack * UP : bear;
            else {
                // a zigzag to a point that cannot be sailed at straight: how far to the side before the other tack, each boat its own
                const ang = beat ? UP : DOWN, across = turn(W, bear), off = dist * Math.sin(Math.abs(across) * RAD), wide = Math.min(260, 45 + dist * 0.16) * (0.8 + 0.12 * (b.i % 5));
                const toward = (across > 0 ? 1 : -1);
                if (b.tack !== toward && off > wide && t - b.tacked > 22) {
                    b.tack = toward;
                    b.tacked = t;
                }
                want = W + b.tack * ang;
            }
            if (!beat && !run)
                b.tack = twa > 0 ? 1 : -1;
        }
        // the helm: quick close to a buoy and through a tack, calm on a straight leg
        const off = turn(b.h, want), rate = Math.min(Math.abs(off) * 0.9, Math.abs(off) > 50 || dist < 60 ? 15 : 7);
        b.h = (b.h + Math.sign(off) * rate * dt + 360) % 360;
        const gust = 1 + 0.045 * Math.sin(t / 23 + b.i * 1.7) + 0.02 * Math.sin(t / 7 + b.i);
        let v = boatSpeed(turn(W, b.h), kn) * KN * b.pace * gust * (b.done != null ? 0.45 : 1);
        v *= 1 - Math.min(0.35, rate * 0.02);
        const me = ahead(b.h);
        let slow = 1;
        for (const o of this.boats)
            if (o !== b && (o.on || o.done != null)) { // nobody sails through another boat: the one behind, or on port tack, gives way
                const q = sub(o.p, b.p), l = len(q);
                if (l > 90 || l < 0.01)
                    continue;
                const front = (q.x * me.x + q.y * me.y) / l;
                const oh = ahead(o.h), rel = { x: oh.x * o.v - me.x * b.v, y: oh.y * o.v - me.y * b.v }, vv = rel.x * rel.x + rel.y * rel.y, when = vv > 0.01 ? -(q.x * rel.x + q.y * rel.y) / vv : -1;
                if (when > 0 && when < 12 && len(add(q, rel, when)) < 20) {
                    const mine = turn(W, b.h) < 0, its = turn(W, o.h) < 0, yields = front > 0.5 && (oh.x * me.x + oh.y * me.y) > 0.7 ? true : mine !== its ? !mine : b.i > o.i;
                    if (yields)
                        slow = Math.min(slow, 0.35 + 0.5 * (when / 12));
                }
                if (l < 24)
                    b.p = add(b.p, unit(q), -(24 - l) * 0.14 * dt);
            }
        v *= slow;
        b.v += (v - b.v) * Math.min(1, dt / (v > b.v ? 6 : 3));
        b.p = add(b.p, ahead(b.h), b.v * dt);
        if (!g)
            return;
        const after = sub(g.p, b.p), near = len(after), prev = b.way ? list[b.way - 1].p : mid(...this.c.start), dir = unit(sub(g.p, prev)), past = after.x * dir.x + after.y * dir.y < 0;
        if (near < Math.max(5, b.v * 1.2) || (past && near < 24)) {
            b.way++;
            if (b.way === list.length)
                b.done = t;
        }
    }
    /** Every boat at time t (ms). Ask with rising times. */
    step(t) {
        const now = (t - this.startAt) / 1000;
        this.t0 ??= now;
        for (const b of this.boats)
            if (!b.on)
                this.before(b, Math.max(0, b.delay - Math.min(now, b.delay)));
        for (let s = this.t0; s < now - 1e-6; s = Math.min(now, s + STEP)) {
            const dt = Math.min(STEP, now - s);
            for (const b of this.boats) {
                if (!b.on && s + dt >= b.delay) {
                    this.before(b, 0);
                    b.on = true;
                    b.tack = turn(this.c.windFrom, this.h0) > 0 ? 1 : -1;
                    b.tacked = s - (b.i * 5) % 20;
                }
                if (b.on)
                    this.sail(b, dt, s);
            }
        }
        this.t0 = now;
        return this.boats.map((b) => ({ t, ...unproject(b.p, this.origin), sogKn: Math.round((b.v / KN) * 10) / 10, cog: Math.round(b.h + 360) % 360, battery: b.battery }));
    }
    /** Everybody has been home for a while. */
    over(t) { return this.boats.every((b) => b.done != null && (t - this.startAt) / 1000 - b.done > 40); }
}
