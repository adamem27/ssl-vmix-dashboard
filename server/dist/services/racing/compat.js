// Georacing API v3 compatible read API of our own tracking. TRACKING GFX reads it directly (source "Own tracking"),
// and anything else built for Georacing can read it over HTTP:
//   GET /gr/?event=<id>&race=<id>&data=<resource>[&raw=1][&start_number=..]
// Resources: event, races, race, actors, courses, live, live&raw=1, ranks, splittimes, positions/<YYYY_MM_DD__HH_MM>__positions.
// Shapes follow what the real API returns (see ../tracking/parse.ts), including its quirks: `live` is [{time, positions}],
// marks are positions of type 2, speeds in m/s, distance = progress along the course. Boats are teams (id = team id,
// nationality = team code), marks have ids "m<mark id>".
import { activeEvent } from '../../db/db.js';
import { raceStartMs, raceTitle } from './live.js';
const KN_TO_MS = 1 / 1.943844;
const iso = (t) => (t == null ? '' : new Date(t).toISOString());
const r1 = (x) => Math.round(x * 10) / 10;
const r7 = (x) => Math.round(x * 1e7) / 1e7;
const markRef = (id) => `m${id}`;
const inList = (n) => Array(n).fill('?').join(',');
/** [status, body]; body is JSON-serialisable or null (404). `event` empty or "own" = the active event. */
export function georacingCompat(db, live, q) {
    const ev = (!q.event || q.event === 'own' ? activeEvent(db) : db.prepare('SELECT * FROM events WHERE id = ?').get(q.event));
    if (!ev)
        return [404, null];
    if (q.data === 'event')
        return [200, { id: ev.id, name: ev.name, short_name: ev.name, time_zone: ev.timezone }];
    if (q.data === 'races') {
        const rows = db.prepare(`SELECT r.*, f.name AS "group", s.name AS stage FROM trk_races r LEFT JOIN fleets f ON f.id = r.fleet_id LEFT JOIN fleet_sets s ON s.id = f.fleet_set_id
      WHERE r.event_id = ? AND r.status <> 'abandoned' ORDER BY COALESCE(r.actual_start, r.scheduled_start, 9e15), r.id`).all(ev.id);
        return [200, rows.map((r) => raceJson(r, ev))];
    }
    const raceId = Number(q.race);
    if (!Number.isFinite(raceId))
        return [400, { error: 'race required' }];
    const race = db.prepare(`SELECT r.*, f.name AS "group", s.name AS stage FROM trk_races r LEFT JOIN fleets f ON f.id = r.fleet_id LEFT JOIN fleet_sets s ON s.id = f.fleet_set_id WHERE r.id = ? AND r.event_id = ?`).get(raceId, ev.id);
    if (!race)
        return [404, null];
    if (q.data === 'race')
        return [200, raceJson(race, ev)];
    if (q.data.startsWith('positions/'))
        return [200, minuteArchive(db, raceId, q.data)];
    const snap = live.snapshot(raceId);
    if (!snap)
        return [404, null];
    const boats = snap.actors;
    if (q.data === 'actors') {
        const rows = db.prepare(`SELECT b.team_id, b.active, t.code, t.name, t.nickname FROM trk_race_boats b JOIN teams t ON t.id = b.team_id WHERE b.race_id = ? ORDER BY t.code`).all(raceId);
        const colour = new Map(boats.map((a) => [a.id, a.color]));
        return [200, rows.map((c) => ({
                id: c.team_id, race_id: raceId, event_id: ev.id, start_number: c.code, first_name: '', last_name: '', name: c.name, big_name: c.name,
                short_name: c.code, members: '', color: colour.get(c.team_id) ?? '', active: c.active ? 1 : 0, visible: 1, full_name: c.name,
                nationality: c.code, model: '', type: 'competitor', states: [], person: [],
            }))];
    }
    if (q.data === 'courses') {
        const pts = db.prepare(`SELECT p.*, ma.name AS a_name, mb.name AS b_name, ma.lat AS a_lat, ma.lon AS a_lon, mb.lat AS b_lat, mb.lon AS b_lon
      FROM trk_course_points p LEFT JOIN trk_marks ma ON ma.id = p.mark_a_id LEFT JOIN trk_marks mb ON mb.id = p.mark_b_id WHERE p.race_id = ? ORDER BY p.seq, p.id`).all(raceId);
        let order = 0;
        return [200, [{
                    id: String(raceId), name: 'Course', active: 1,
                    course_objects: pts.map((w) => {
                        const extra = w.kind === 'extra_mark';
                        return {
                            id: String(w.id), name: w.label || w.a_name, short_name: w.short_name ?? '', order: extra ? -1 : ++order, lap_number: 0, distance: null,
                            type: w.mark_b_id ? 'gate' : 'mark', role: w.kind === 'start_line' ? 'start' : w.kind === 'finish_line' ? 'finish' : extra ? 'extra_mark' : 'none',
                            rounding: w.rounding ?? 'port', splittimes_visible: w.split_visible ? 1 : 0,
                            course_elements: [[w.mark_a_id, w.a_name, w.a_lat, w.a_lon], [w.mark_b_id, w.b_name, w.b_lat, w.b_lon]].filter((e) => e[0] != null).map(([id, name, lat, lon]) => ({
                                id: markRef(id), name, type: 'course_element', course_element_type: lat == null ? 'tracked' : 'fixed', longitude: lon ?? null, latitude: lat ?? null,
                            })),
                        };
                    }),
                }]];
    }
    // progress along the course: legs passed + progress on the current leg (what Georacing calls distance)
    const legs = snap.course.map((w, i) => {
        const n = snap.course[i + 1];
        const a = mid(w), b = n ? mid(n) : null;
        return a && b ? haversine(a, b) : 0;
    });
    const cum = legs.map((_, i) => legs.slice(0, i).reduce((x, y) => x + y, 0));
    const total = legs.reduce((x, y) => x + y, 0);
    const progress = (a) => {
        if (!a.passed)
            return 0;
        if (a.status === 'finished')
            return total;
        const i = a.passed - 1;
        return (cum[i] ?? 0) + Math.max(0, (legs[i] ?? 0) - (a.distToNextM ?? legs[i] ?? 0));
    };
    const nowIso = snap.now;
    const marks = currentMarks(snap);
    if (q.data === 'live' && q.raw === '1') {
        return [200, [{ time: nowIso, positions: [
                        ...boats.filter((a) => a.lat != null).map((a) => ({ id: a.id, type: 1, time_received: iso(Date.parse(nowIso) - (a.ageS ?? 0) * 1000), lg: r7(a.lon), lt: r7(a.lat), al: 0, s: r1((a.speedKn ?? 0) * KN_TO_MS), h: Math.round(a.course ?? 0), st: null, gps: 7, gsm: 1, quality_tracker: 5, bat: a.battery ?? null })),
                        ...marks.map((m) => ({ id: m.id, type: 2, time_received: nowIso, lg: r7(m.lon), lt: r7(m.lat), al: 0, s: 0, h: 0, st: null, gps: 1, gsm: 90, quality_tracker: 5, bat: null })),
                    ] }]];
    }
    /** when the boat finished with its time penalty, as the results count it */
    const finish = (a) => (a.finishedAt ? new Date(Date.parse(a.finishedAt) + a.penaltyS * 1000).toISOString() : '');
    const ranked = [...boats].sort((x, y) => (x.rank ?? 1e9) - (y.rank ?? 1e9));
    const lead = ranked[0];
    const leadD = lead ? progress(lead) : 0;
    if (q.data === 'live') {
        // shown: the moment the order and the positions are of (ours only: Georacing does not say)
        return [200, [{ time: nowIso, shown: snap.shown, positions: [
                        ...ranked.map((a) => ({
                            id: a.id, type: 1, r: a.rank ?? 9999, d: r1(progress(a)), lt: r7(a.lat ?? 0), lg: r7(a.lon ?? 0), s: r1((a.speedKn ?? 0) * KN_TO_MS), h: Math.round(a.course ?? 0), cl: 255,
                            gap: String(a.gapS ?? 0), gap_d: String(r1(Math.max(0, leadD - progress(a)))), gap_t: String(a.gapS ?? 0), quality: a.ageS != null && a.ageS < 10 ? '99' : '0',
                            ftime: finish(a), last_raw_data_time: a.ageS != null ? iso(Date.parse(nowIso) - a.ageS * 1000) : '',
                        })),
                        ...marks.map((m) => ({ id: m.id, type: 2, r: 9999, d: 0, lt: r7(m.lat), lg: r7(m.lon), s: 0, h: 0, cl: 255, gap: '0', gap_d: '0', gap_t: '0', quality: '', ftime: '', last_raw_data_time: '' })),
                    ] }]];
    }
    if (q.data === 'ranks') {
        const list = ranked.map((a) => ({
            id: a.id, first_name: '', last_name: '', name: a.name, start_number: a.sail, nationality: a.sail, members: '',
            flag_url: '', rank: a.rank ?? 9999, distance: r1(progress(a)), speed_ms: r1((a.speedKn ?? 0) * KN_TO_MS), speed_kmh: r1((a.speedKn ?? 0) * 1.852), speed_kn: a.speedKn ?? 0,
            heading: Math.round(a.course ?? 0), lt: r7(a.lat ?? 0), lg: r7(a.lon ?? 0), finish_time: finish(a), gap_last_data: a.ageS != null ? String(a.ageS) : '', gap: r1(Math.max(0, leadD - progress(a))),
        }));
        if (q.start_number)
            return [200, list.find((x) => x.start_number === q.start_number) ?? null];
        return [200, list];
    }
    if (q.data === 'splittimes') {
        const ids = db.prepare(`SELECT id FROM trk_course_points WHERE race_id = ? AND kind <> 'extra_mark' ORDER BY seq, id`).all(raceId).map((x) => x.id);
        const start = snap.race.startAt ? Date.parse(snap.race.startAt) : null;
        return [200, snap.course.map((w, i) => {
                const passes = boats.map((a) => ({ a, t: a.passings.find((p) => p.index === i && !p.est)?.at })).filter((x) => x.t).map((x) => ({ a: x.a, t: Date.parse(x.t) + (w.kind === 'finish_line' ? x.a.penaltyS * 1000 : 0) })).sort((x, y) => x.t - y.t);
                const first = passes[0]?.t;
                return {
                    id: String(ids[i] ?? i + 1), name: w.label || w.kind, short_name: w.shortName ?? '', lap_number: 0, role: w.kind === 'start_line' ? 'start' : w.kind === 'finish_line' ? 'finish' : 'none',
                    splittimes: passes.map((x, k) => {
                        const gap = k === 0 ? (start != null ? (x.t - start) / 1000 : 0) : (x.t - first) / 1000;
                        return { id: `${i + 1}-${x.a.id}`, first_name: '', last_name: '', name: x.a.name, start_number: x.a.sail, nationality: x.a.sail, actor_id: x.a.id, members: '', rank: k + 1, gap: Math.round(gap * 1000) / 1000, time: iso(x.t), gap_formatted: clock(gap) };
                    }),
                };
            })];
    }
    return [404, null];
}
function raceJson(r, ev) {
    const start = raceStartMs(r);
    return {
        id: String(r.id), event_id: ev.id, name: raceTitle(r), time_zone: ev.timezone,
        available_time: iso(r.available_from ?? (start ? start - 30 * 60_000 : null)),
        start_time: iso(start), end_time: iso(r.ends_at ?? (start ? start + 6 * 3600_000 : null)), time_zone_int: 0, is_test_race: 0,
    };
}
/** One minute of raw GPS of the race's boats and marks: [{time, positions:[...]}], one frame per second. */
function minuteArchive(db, raceId, data) {
    const m = /(\d{4})_(\d\d)_(\d\d)__(\d\d)_(\d\d)/.exec(data);
    if (!m)
        return [];
    const from = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z`);
    const who = new Map();
    for (const b of db.prepare('SELECT team_id, tracker1_id, tracker2_id, tracker3_id FROM trk_race_boats WHERE race_id = ?').all(raceId))
        for (const t of [b.tracker1_id, b.tracker2_id, b.tracker3_id])
            if (t != null)
                who.set(t, { id: b.team_id, type: 1 });
    for (const k of db.prepare(`SELECT DISTINCT mk.id, CASE WHEN x.mark_id IS NULL THEN mk.tracker1_id ELSE x.tracker1_id END AS tracker1_id, CASE WHEN x.mark_id IS NULL THEN mk.tracker2_id ELSE x.tracker2_id END AS tracker2_id
    FROM trk_course_points p JOIN trk_marks mk ON mk.id IN (p.mark_a_id, p.mark_b_id) LEFT JOIN trk_race_marks x ON x.mark_id = mk.id AND x.race_id = p.race_id WHERE p.race_id = ?`).all(raceId))
        for (const t of [k.tracker1_id, k.tracker2_id])
            if (t != null)
                who.set(t, { id: markRef(k.id), type: 2 });
    // a tracker changed during the race speaks for its boat or mark only while it was there
    const swaps = db.prepare('SELECT team_id, mark_id, until, tracker1_id AS a, tracker2_id AS b, tracker3_id AS c FROM trk_swaps WHERE race_id = ? ORDER BY until, id').all(raceId);
    const then = (tracker, t) => {
        const old = new Map();
        for (const s of swaps) {
            const id = s.team_id ?? markRef(s.mark_id);
            if (t < s.until && !old.has(id))
                old.set(id, s);
        }
        for (const [id, s] of old)
            if ([s.a, s.b, s.c].includes(tracker))
                return { id, type: s.team_id ? 1 : 2 };
        const w = who.get(tracker);
        return w && !old.has(w.id) ? w : null;
    };
    const ids = [...new Set([...who.keys(), ...swaps.flatMap((s) => [s.a, s.b, s.c]).filter((x) => x != null)])];
    if (!ids.length)
        return [];
    const rows = db.prepare(`SELECT tracker_id, t, lat, lon, sog_kn, cog FROM trk_positions WHERE tracker_id IN (${inList(ids.length)}) AND t >= ? AND t < ? ORDER BY t`).all(...ids, from, from + 60_000);
    const frames = new Map();
    for (const r of rows) {
        const sec = Math.floor(r.t / 1000) * 1000;
        const w = then(r.tracker_id, r.t);
        if (!w)
            continue;
        if (!frames.has(sec))
            frames.set(sec, []);
        frames.get(sec).push({ id: w.id, type: w.type, time_received: iso(r.t), lt: r7(r.lat), lg: r7(r.lon), al: 0, s: r1((r.sog_kn ?? 0) * KN_TO_MS), h: r.cog != null ? Math.round(r.cog) : null, st: null });
    }
    return [...frames].map(([t, positions]) => ({ time: iso(t), positions }));
}
function currentMarks(snap) {
    const out = new Map();
    for (const w of [...snap.course, ...snap.extraMarks]) {
        if (w.markAId != null && w.a)
            out.set(w.markAId, { id: markRef(w.markAId), lat: w.a.lat, lon: w.a.lon });
        if (w.markBId != null && w.b)
            out.set(w.markBId, { id: markRef(w.markBId), lat: w.b.lat, lon: w.b.lon });
    }
    return [...out.values()];
}
const mid = (w) => (w.a && w.b ? { lat: (w.a.lat + w.b.lat) / 2, lon: (w.a.lon + w.b.lon) / 2 } : w.a);
function haversine(a, b) {
    const R = 6371008.8, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
}
function clock(s) {
    const neg = s < 0;
    s = Math.abs(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
    return `${neg ? '-' : ''}${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(sec).padStart(2, '0')}`;
}
