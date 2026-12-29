// Real-time feed for 3D renderers (Unreal Engine, Unity, three.js) and other broadcast graphics engines.
// One WebSocket per viewer: ws(s)://host/feed/v1?race=<id>[&mode=live|replay][&hz=10][&speed=1][&from=<iso>][&delay=2]
// The renderer gets a `scene` once (participants, elements, course, coordinate origin), then `frame`s at a fixed rate
// with every boat and element interpolated to that instant (smooth motion even from 1 Hz trackers), plus `event`s
// (start, roundings, tacks, gybes, penalties, finishes, lead changes) and the wind. Positions come both as lat/lon and
// as local metres (x east, y north) from the scene origin, so an engine can place them without any geodesy.
// The same frames over HTTP: GET /api/racing/races/<id>/feed/scene and …/feed/frames?from=&to=&hz= (offline renders).
// Boats are `b<team code>` (bESP), marks `e<mark id>`. Spec: docs/FEED-3D.md
import { boatClass } from './formats.js';
import { areaOf } from './area.js';
import { REHEARSAL } from './manage.js';
import { WebSocketServer } from 'ws';
import { project } from './geo.js';
import { raceState, raceTitle } from './live.js';
import { angSigned, indexAt, kinematics, MS_TO_KN, rad, stateAt } from './analytics/kinematics.js';
import { windAt } from './analytics/wind.js';
import { leaveStation, reportStation } from './stations.js';
export const FEED_SCHEMA = 'ssl-tracking-feed/1';
/** Per race state shared by all viewers: smoothed tracks, origin, analysis, events. */
class FeedRace {
    r;
    live;
    kin = new Map();
    origin = null;
    analysis = null;
    lastRefresh = 0;
    gen = -1;
    constructor(r, live) {
        this.r = r;
        this.live = live;
    }
    /** b<team code> of a boat (team id). */
    boat(teamId) { return `b${this.r.loaded.actors.find((a) => a.id === teamId)?.sail ?? teamId}`; }
    refresh() {
        if (Date.now() - this.lastRefresh < 1000)
            return;
        this.lastRefresh = Date.now();
        const fresh = this.live.get(this.r.raceId);
        if (fresh)
            this.r = fresh;
        const l = this.r.loaded;
        if (!this.origin) {
            const t = l.cfg.startAt ?? undefined;
            this.origin = l.cfg.waypoints.map((w) => w.a(t)).find(Boolean) ?? [...this.r.full.values()].find((x) => x.length)?.[0] ?? null;
        }
        if (!this.origin)
            return;
        if (this.gen !== this.r.gen) {
            this.gen = this.r.gen;
            this.kin.clear();
        } // worked out again from the beginning
        for (const [id, raw] of this.r.full) {
            const c = this.kin.get(id);
            if (c && c.rawLen === raw.length)
                continue;
            if (!c || !c.k.length || raw.length - c.rawLen > 600) {
                this.kin.set(id, { k: kinematics(raw, this.origin), rawLen: raw.length });
                continue;
            }
            // only the tail changed: recompute the last seconds and splice them in
            const cut = c.k[c.k.length - 1].t - 8000;
            const tail = kinematics(raw.filter((p) => p.t >= cut), this.origin);
            const keepUntil = cut + 3000;
            this.kin.set(id, { k: [...c.k.filter((p) => p.t < keepUntil), ...tail.filter((p) => p.t >= keepUntil)], rawLen: raw.length });
        }
        this.analysis = this.r.analyse();
    }
    scene() {
        const l = this.r.loaded;
        const elements = [...l.markNames].map(([id, name]) => ({ id: `e${id}`, name, tracked: (l.markKeys.get(id) ?? []).length > 0 }));
        return {
            type: 'scene', schema: FEED_SCHEMA,
            race: { id: l.race.id, name: raceTitle(l.race), group: l.race.group, stage: l.race.stage, raceNo: l.race.race_no, event: l.race.event_name, timezone: l.race.event_timezone, startAt: l.cfg.startAt ? new Date(l.cfg.startAt).toISOString() : null, upwindAngle: l.race.upwind_angle ?? 42, downwindAngle: l.race.downwind_angle ?? 144, boatClass: boatClass(l.race), test: l.race.notes === REHEARSAL },
            /** the race area marked in the event, for the scenery; null = not marked */ area: areaOf({ area: l.race.event_area }),
            origin: this.origin, frame: 'local tangent plane: x = metres east, y = metres north of origin; headings in degrees true, clockwise from north',
            units: { distance: 'm', speed: 'm/s (and kn)', angle: 'deg', time: 'ms since epoch (UTC)' },
            boats: l.actors.map((a) => ({ id: `b${a.sail}`, teamId: a.id, name: a.name, sail: a.sail, flag: a.flag, color: a.color, trackers: a.keys.length })),
            elements,
            course: l.wpRows.map((w, i) => ({ index: i, kind: w.kind, label: w.label, elements: [w.mark_a_id, w.mark_b_id].filter((x) => x != null).map((x) => `e${x}`), rounding: w.rounding ?? null })),
        };
    }
    /** Everything at time t. */
    frame(t, seq) {
        const l = this.r.loaded, o = this.origin;
        const a = this.analysis;
        const twd = a ? windAt(a.wind.series, t) : null;
        const ti = a ? indexAt(a.timeline.t.map((x) => ({ t: x })), t) : -1;
        const boats = l.actors.map((act) => {
            const id = act.id;
            const k = this.kin.get(act.id)?.k;
            const s = k ? stateAt(k, t) : null;
            const passed = this.r.engine.tracks.get(act.id)?.passed.filter((p) => p.t <= t).length ?? 0;
            const done = !!act.status || (l.wpRows.length > 1 && passed >= l.wpRows.length); // home, or out of the race: a silent tracker does not matter any more
            if (!s)
                return { id: `b${act.sail}`, visible: false, done };
            // rate of turn and a heading smoothed over ±2 s (COG of a boat under sail; no compass on the trackers)
            const p0 = stateAt(k, t - 1000), p1 = stateAt(k, t + 1000);
            const rot = p0 && p1 ? angSigned(p0.cog, p1.cog) / 2 : 0;
            const tl = a && ti >= 0 ? a.timeline.boats[id] : null;
            const rel = twd != null ? angSigned(s.cog, twd) : null; // > 0: wind from starboard
            return {
                id: `b${act.sail}`, visible: true, lat: r7(s.lat), lon: r7(s.lon), x: r2(s.x), y: r2(s.y), z: 0,
                sog: r2(s.sog / MS_TO_KN), sogKn: r2(s.sog), cog: r1(s.cog), hdg: r1(s.cog), rot: r1(rot), heel: null, pitch: null,
                twa: rel != null ? Math.round(Math.abs(rel)) : null, tack: rel == null ? null : rel > 0 ? 'starboard' : 'port',
                vmgKn: twd != null ? r2(Math.abs(s.sog * Math.cos(rad(angSigned(twd, s.cog))))) : null,
                rank: tl?.rank[ti] ?? null, dtg: tl?.dtgM[ti] ?? null, dbl: tl?.dblM[ti] ?? null, leg: passed, done,
                stale: k[Math.max(0, indexAt(k, t))].t < t - 10_000,
            };
        });
        const elements = [...l.markKeys.keys()].map((mid) => {
            const p = l.markPos(mid)(t);
            if (!p)
                return { id: `e${mid}`, visible: false };
            const xy = project(p, o);
            return { id: `e${mid}`, visible: true, lat: r7(p.lat), lon: r7(p.lon), x: r2(xy.x), y: r2(xy.y) };
        });
        const tws = this.r.extras.wind.length ? [...this.r.extras.wind].reverse().find((w) => w.t <= t)?.kn ?? null : null;
        return { type: 'frame', seq, t, boats, elements, wind: twd != null ? { twd: r1(twd), tws, source: a.wind.reported ? 'reported' : 'estimated' } : null };
    }
    /** Race events between (t0, t1]. */
    events(t0, t1) {
        const out = [];
        const l = this.r.loaded;
        for (const act of l.actors) {
            const tr = this.r.engine.tracks.get(act.id);
            for (const p of tr?.passed ?? []) {
                if (p.t <= t0 || p.t > t1)
                    continue;
                const w = l.wpRows[p.index];
                const kind = p.index === 0 ? 'start' : p.index === l.wpRows.length - 1 ? 'finish' : 'rounding';
                out.push({ type: 'event', t: Math.round(p.t), kind, boat: `b${act.sail}`, data: { index: p.index, label: w?.label ?? null } });
            }
        }
        for (const b of this.analysis?.boats ?? []) {
            for (const m of b.maneuvers) {
                if (m.t <= t0 || m.t > t1 || !['tack', 'gybe', 'penalty'].includes(m.kind))
                    continue;
                out.push({ type: 'event', t: m.t, kind: m.kind, boat: this.boat(b.id), data: { lossM: m.lossM, durationS: m.durationS, headingIn: m.headingIn, headingOut: m.headingOut, minSpeedKn: m.minSpeedKn } });
            }
        }
        // lead changes from the rank time line
        const tl = this.analysis?.timeline;
        if (tl) {
            let prev = null;
            for (let i = 0; i < tl.t.length; i++) {
                const lead = Object.entries(tl.boats).find(([, v]) => v.rank[i] === 1)?.[0] ?? null;
                if (lead && prev && lead !== prev && tl.t[i] > t0 && tl.t[i] <= t1)
                    out.push({ type: 'event', t: tl.t[i], kind: 'lead_change', boat: this.boat(lead), data: { previous: this.boat(prev) } });
                if (lead)
                    prev = lead;
            }
        }
        return out.sort((x, y) => x.t - y.t);
    }
}
const known = new WeakMap(); // per database: a race number means something else in another one
function feedRace(live, raceId) {
    let races = known.get(live);
    if (!races)
        known.set(live, (races = new Map()));
    const r = live.get(raceId);
    if (!r) {
        races.delete(raceId);
        return null;
    } // never there, or deleted meanwhile
    let f = races.get(raceId);
    if (!f)
        races.set(raceId, (f = new FeedRace(r, live)));
    f.refresh();
    return f.origin ? f : null;
}
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const r7 = (x) => Math.round(x * 1e7) / 1e7;
/** Span of the race data (for replay and the batch endpoint). */
function span(f) {
    let from = Infinity, to = -Infinity;
    for (const raw of f.r.full.values())
        if (raw.length) {
            from = Math.min(from, raw[0].t);
            to = Math.max(to, raw[raw.length - 1].t);
        }
    return { from, to };
}
/** What a renderer needs beyond the feed's own delay, so a late message never stops the picture. */
const RENDER_MS = 1000;
/** WebSocket /feed/v1 on the dashboard's HTTP server; `allowed` applies the dashboard's login to the upgrade; `onAir` is
 * the delay of the graphics on air (TRACKING GFX → Data delay, ms), told to the renderers with every live frame. */
export function attachFeed(server, live, allowed, onAir = () => 0) {
    const wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url ?? '/', 'http://x');
        if (url.pathname !== '/feed/v1')
            return; // other upgrade handlers run on their own
        if (!allowed(req)) {
            socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
            socket.destroy();
            return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => { try {
            session(ws, url, live, onAir, String(req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''));
        }
        catch (e) {
            console.error('[feed3d]', e);
            ws.close(1011);
        } });
    });
    return wss;
}
function session(ws, url, live, onAir, from) {
    const raceId = Number(url.searchParams.get('race'));
    const f = feedRace(live, raceId);
    if (!f) {
        ws.send(JSON.stringify({ type: 'error', message: 'race not found or no data' }));
        ws.close();
        return;
    }
    const hz = Math.max(1, Math.min(30, Number(url.searchParams.get('hz')) || 10));
    const sp = span(f);
    const replay = url.searchParams.get('mode') === 'replay' || raceState(f.r.loaded.race) === 'replay';
    // live: render this far behind real time, so there is always a next fix to interpolate to. Unless the renderer asks for
    // a delay of its own it follows the trackers: those that send every 5 s need more than those that send every second.
    const asked = url.searchParams.get('delay'), own = asked == null || asked === 'auto' || !Number.isFinite(Number(asked));
    const wanted = () => (own ? Math.min(20_000, Math.max(2000, f.r.lagMs() + 1200)) : Math.max(0, Number(asked)) * 1000);
    let delay = wanted();
    let speed = Math.max(0.1, Math.min(64, Number(url.searchParams.get('speed')) || 1));
    let vt = parseT(url.searchParams.get('from')) ?? (f.r.loaded.cfg.startAt ? f.r.loaded.cfg.startAt - 120_000 : sp.from);
    let paused = false;
    let lastReal = Date.now();
    let lastT = replay ? vt : Date.now() - delay;
    const begun = lastT;
    let seq = 0;
    const send = (m) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
    let sceneNow = JSON.stringify(f.scene()), sceneAt = Date.now();
    send({ ...f.scene(), mode: replay ? 'replay' : 'live', hz, span: { from: sp.from, to: sp.to } });
    const sent = [];
    /** Events up to t. One is known only when the positions after it came in, which can be later than its own time was shown. */
    const events = (since, t) => {
        const late = replay ? since : Math.max(begun, since - 60_000);
        for (const e of f.events(late, t)) {
            if (!replay && sent.some((x) => x.kind === e.kind && x.boat === e.boat && x.index === e.data.index && Math.abs(x.t - e.t) < 8000))
                continue;
            if (!replay) {
                sent.push({ kind: e.kind, boat: e.boat, index: e.data.index, t: e.t });
                if (sent.length > 400)
                    sent.splice(0, 100);
            }
            send(e);
        }
    };
    // control messages from the renderer: {"type":"seek","t":...} {"type":"speed","value":4} {"type":"pause"} {"type":"play"}
    ws.on('message', (buf) => {
        try {
            const m = JSON.parse(String(buf));
            if (m.type === 'seek' && Number.isFinite(m.t)) {
                vt = m.t;
                lastT = vt;
            }
            else if (m.type === 'speed' && Number.isFinite(m.value))
                speed = Math.max(0.1, Math.min(64, m.value));
            else if (m.type === 'pause')
                paused = true;
            else if (m.type === 'play')
                paused = false;
            else if (m.type === 'shown' && Number.isFinite(m.t) && !replay)
                reportStation(ws, { from, raceId, behindMs: Math.round(Date.now() - m.t), replay: !!m.replay, needMs: Math.round(wanted()) + RENDER_MS });
            else if (m.type === 'scene')
                send({ ...f.scene(), mode: replay ? 'replay' : 'live', hz });
        }
        catch { /* ignore */ }
    });
    let air = onAir(), airAt = Date.now();
    const timer = setInterval(() => {
        const now = Date.now();
        if (now - airAt > 500) {
            airAt = now;
            air = onAir();
        }
        if (replay && !paused)
            vt = Math.min(sp.to, vt + (now - lastReal) * speed);
        if (!replay) {
            const step = Math.max(-0.1, Math.min(0.1, (wanted() - delay) / 2000)) * (now - lastReal);
            delay += step;
        } // eased: the boats sail a tenth faster or slower meanwhile
        lastReal = now;
        const t = replay ? vt : now - delay;
        try {
            f.refresh();
        }
        catch { /* keep the last state */ }
        // a new start time, another boat, buoy or course goes out at once
        if (now - sceneAt > 1000) {
            sceneAt = now;
            const s = JSON.stringify(f.scene());
            if (s !== sceneNow) {
                sceneNow = s;
                send({ ...f.scene(), mode: replay ? 'replay' : 'live', hz });
            }
        }
        events(lastT, t);
        lastT = t;
        send(replay ? f.frame(t, seq++) : { ...f.frame(t, seq++), late: Math.round(delay), onAir: air });
    }, 1000 / hz);
    ws.on('close', () => { clearInterval(timer); leaveStation(ws); });
}
/** A time parameter: ms since epoch or an ISO date. */
const parseT = (v) => {
    const n = v == null || v === '' ? NaN : /^\d+$/.test(v) ? Number(v) : Date.parse(v);
    return Number.isFinite(n) ? n : null; // not a time: as if it was not given
};
/** HTTP: scene and a batch of frames + events, for offline rendering or testing a renderer without a socket. */
export function feedHttp(live, raceId, what, q) {
    const f = feedRace(live, raceId);
    if (!f)
        return null;
    if (what === 'scene')
        return { ...f.scene(), span: span(f) };
    const sp = span(f);
    const hz = Math.max(0.1, Math.min(30, Number(q.get('hz')) || 1));
    const from = parseT(q.get('from')) ?? f.r.loaded.cfg.startAt ?? sp.from;
    const to = Math.min(parseT(q.get('to')) ?? sp.to, from + 3600_000); // at most an hour per request
    const frames = [];
    let seq = 0;
    for (let t = from; t <= to && frames.length < 20_000; t += 1000 / hz)
        frames.push(f.frame(Math.round(t), seq++));
    return { schema: FEED_SCHEMA, from, to, hz, frames, events: f.events(from - 1, to) };
}
