import { notFound } from '../errors.js';
import { teamColour } from './live.js';
export function signals(db, eventId, raceId) {
    const now = Date.now();
    const tracker = db.prepare('SELECT * FROM trk_trackers WHERE id = ?');
    const last = db.prepare('SELECT t, lat, lon, sog_kn, cog, received_at FROM trk_positions WHERE tracker_id = ? ORDER BY t DESC LIMIT 1');
    const count = db.prepare('SELECT COUNT(*) AS n FROM trk_positions WHERE tracker_id = ? AND t > ? AND t <= ?');
    const age = (t) => (t == null ? null : Math.max(0, Math.round((now - t) / 1000)));
    const used = new Set();
    const one = (id, slot) => {
        const r = tracker.get(id);
        if (!r)
            return null;
        used.add(id);
        const p = last.get(id);
        // positions of an archive are "received" when imported, years later: no delay to speak of
        const live = r.kind !== 'archive';
        return {
            id, slot, key: r.key, label: r.label, kind: r.kind, model: r.model ?? null,
            fixAgeS: age(p?.t), delayS: p && live ? Math.max(0, Math.round((p.received_at - p.t) / 1000)) : null,
            lat: p?.lat ?? null, lon: p?.lon ?? null, sogKn: p?.sog_kn ?? null, cog: p?.cog ?? null, hdop: r.last_hdop ?? null,
            msgAgeS: age(live ? Math.max(r.last_msg_at ?? 0, p?.received_at ?? 0) || null : null), msgType: r.last_msg_type ?? null,
            battery: r.last_battery ?? null, csq: r.last_csq ?? null,
            everyS: r.profile_state === 'set' ? r.send_s : null,
            perMin: count.get(id, now - 60_000, now).n,
        };
    };
    const many = (ids) => ids.map((id, i) => (id == null ? null : one(id, i + 1))).filter((x) => !!x);
    const boats = raceId
        ? db.prepare(`SELECT t.id, t.code, t.name, b.tracker1_id AS a, b.tracker2_id AS b, b.tracker3_id AS c FROM trk_race_boats b JOIN teams t ON t.id = b.team_id WHERE b.race_id = ? AND b.active = 1 ORDER BY t.code`).all(raceId)
        : db.prepare(`SELECT t.id, t.code, t.name,
        MAX(CASE WHEN x.slot = 1 THEN x.tracker_id END) AS a, MAX(CASE WHEN x.slot = 2 THEN x.tracker_id END) AS b, MAX(CASE WHEN x.slot = 3 THEN x.tracker_id END) AS c
        FROM teams t LEFT JOIN trk_team_trackers x ON x.team_id = t.id AND x.event_id = ?
        WHERE x.team_id IS NOT NULL OR t.id IN (SELECT fs.team_id FROM fleet_slots fs JOIN fleet_sets s ON s.id = fs.fleet_set_id WHERE s.event_id = ?)
        GROUP BY t.id ORDER BY t.code`).all(eventId, eventId);
    const own = new Map(db.prepare('SELECT team_id, color FROM event_teams WHERE event_id = ? AND color IS NOT NULL').all(eventId).map((x) => [x.team_id, x.color]));
    const marks = raceId
        ? db.prepare(`SELECT id, name, role, tracker1_id AS a, tracker2_id AS b FROM trk_marks WHERE id IN
        (SELECT mark_a_id FROM trk_course_points WHERE race_id = ? UNION SELECT mark_b_id FROM trk_course_points WHERE race_id = ?) ORDER BY sort, name`).all(raceId, raceId)
        : db.prepare(`SELECT id, name, role, tracker1_id AS a, tracker2_id AS b FROM trk_marks WHERE event_id = ? AND name NOT LIKE 'SIM %' ORDER BY sort, name`).all(eventId);
    const rows = [
        ...boats.map((x) => ({ type: 'boat', id: String(x.id), code: x.code, name: x.name, color: own.get(x.id) ?? teamColour(db, x.code), trackers: many([x.a, x.b, x.c]) })),
        ...marks.map((x) => ({ type: 'mark', id: String(x.id), code: x.name, name: x.role, color: null, trackers: many([x.a, x.b]) })),
    ];
    // trackers that send but are given to nobody: a new device shows up here first
    if (!raceId)
        for (const t of db.prepare(`SELECT id, key, label FROM trk_trackers WHERE kind NOT IN ('archive', 'sim') ORDER BY label, key`).all()) {
            if (used.has(t.id))
                continue;
            const s = one(t.id, 1);
            if (s)
                rows.push({ type: 'free', id: `t${t.id}`, code: t.label || t.key, name: 'Not assigned', color: null, trackers: [s] });
        }
    return rows;
}
/** The latest messages of a tracker, exactly as they came in. */
export function trackerMessages(db, trackerId, limit = 20) {
    const t = db.prepare('SELECT key FROM trk_trackers WHERE id = ?').get(trackerId);
    if (!t)
        throw notFound('Tracker');
    return db.prepare('SELECT received_at AS at, remote, message FROM trk_raw WHERE tracker_key = ? ORDER BY id DESC LIMIT ?').all(t.key, limit);
}
