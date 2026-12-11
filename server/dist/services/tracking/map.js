import { windOffset } from './calc.js';
import { courseMarkPositions, passedBy } from './fields.js';
/** One map: `rows` = the boards' order (position, status); `wind` = the wind the boards measure on (null = none). */
export function trackingMap(s, rows, o) {
    const live = new Map((s.live?.positions ?? []).filter((p) => p.type === 2).map((p) => [p.id, p]));
    const objects = [...(s.course?.objects ?? [])].sort((a, b) => a.order - b.order);
    const centres = courseMarkPositions(s);
    const marks = objects.map((ob, i) => {
        const points = ob.elements.map((e) => (e.lat != null && e.lng != null && (e.lat || e.lng) ? { lat: e.lat, lng: e.lng } : live.has(e.id) ? { lat: live.get(e.id).lat, lng: live.get(e.id).lng } : null))
            .filter((p) => !!p && (p.lat !== 0 || p.lng !== 0));
        let approach = null;
        const from = i > 0 ? centres[i - 1]?.pos : null, to = centres[i]?.pos;
        if (from && to && o.wind != null) {
            const w = windOffset({ from, to }, o.wind);
            approach = w ? (w.up ? 'up' : 'down') : 'reach';
        }
        return { id: ob.id, name: ob.name, role: ob.role, order: ob.order, points, approach };
    });
    const pos = new Map((s.live?.positions ?? []).filter((p) => p.type !== 2).map((p) => [p.id, p]));
    const tailS = o.tailS ?? 30 * 60;
    const boats = [];
    for (const r of rows) {
        if (r.roster)
            continue;
        const p = pos.get(r.actorId);
        const tr = s.history.tracks.get(r.actorId) ?? [];
        const last = p ?? tr.at(-1);
        if (!last || (!last.lat && !last.lng))
            continue;
        const actor = s.actors.find((a) => a.id === r.actorId);
        // the tail: a point every 3 s at most, back tailS
        const track = [];
        let at = -Infinity;
        for (const q of tr) {
            const t = Date.parse(q.time);
            if (!Number.isFinite(t) || s.now - t > tailS * 1000 || t > s.now || t - at < 3000 || (!q.lat && !q.lng))
                continue;
            at = t;
            track.push([q.lat, q.lng, Math.round((s.now - t) / 1000)]);
        }
        boats.push({
            id: r.actorId, code: o.codeOf(r.actorId, r.nationality), name: r.name, color: actor?.color || '#ffffff', position: r.position,
            lat: last.lat, lng: last.lng, heading: Number(p?.heading ?? last.heading ?? 0) || 0, speedKn: r.speedKn,
            finished: r.finished, stale: r.stale, status: r.status ?? '', passed: passedBy(s, r.startNumber), track,
        });
    }
    const lead = rows.find((r) => !r.roster && !r.finished && !r.status);
    const leaderNext = lead ? Math.min(marks.length - 1, Math.max(1, passedBy(s, lead.startNumber))) : -1;
    return {
        raceId: s.race?.id ?? '', raceName: s.race?.name ?? '', phase: s.phase, now: s.now, startTime: s.race?.startTime ?? null,
        wind: { dir: o.wind, mode: o.mode, auto: o.auto, manual: o.manual }, tack: o.tack, marks, boats, leaderNext: marks.length ? leaderNext : -1,
    };
}
