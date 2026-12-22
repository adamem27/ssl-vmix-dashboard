// Course and start time detected from the tracks, for races imported from an archive (or set up in a hurry):
// which tracked elements form the start line, the marks, the gates and the finish line, in which order the boats
// sailed them, and when the gun went. The race officer can correct everything in the admin afterwards.
import { project, crossing } from '../geo.js';
import { PositionHistory } from '../history.js';
export function roleOf(name) {
    const n = name.toLowerCase();
    if (/spare/.test(n))
        return 'spare';
    if (/start/.test(n) && /pin/.test(n))
        return 'start_pin';
    if (/finish/.test(n) && /(boat|committee|rc)/.test(n))
        return 'finish_boat';
    if (/finish/.test(n))
        return 'finish_pin';
    if (/committee|\brc\b|signal|start\s*boat/.test(n))
        return 'committee';
    if (/gate/.test(n))
        return 'gate';
    return 'mark';
}
/**
 * @param elements element name -> its track
 * @param boats boat id -> its track
 */
export function detectCourse(elements, boats, opts = {}) {
    const R = opts.markRadiusM ?? 35;
    const notes = [];
    const hist = new PositionHistory();
    const roles = {};
    for (const [name, pts] of elements) {
        roles[name] = roleOf(name);
        for (const p of pts)
            hist.add(name, p);
    }
    const names = [...elements.keys()];
    const by = (r) => names.filter((n) => roles[n] === r);
    const pin = by('start_pin')[0], rc = by('committee')[0] ?? by('finish_boat')[0];
    const fpin = by('finish_pin')[0], fboat = by('finish_boat')[0] ?? rc;
    const gates = by('gate').sort();
    const marks = by('mark').sort();
    const anyPt = [...boats.values()].find((t) => t.length)?.[0];
    if (!anyPt)
        return { startAt: null, waypoints: [], roles, notes: ['no boat data'] };
    const ref = { lat: anyPt.lat, lon: anyPt.lon };
    const P = (name, t) => { const p = hist.pick([name], t, Infinity); return p ? project(p, ref) : null; };
    // ---- start: the moment most boats cross the pin-committee line and keep going (not a pre-start reach through the line)
    let startAt = null;
    let courseSign = 0;
    if (pin && rc) {
        const crosses = [];
        for (const [id, tr] of boats) {
            for (let i = 1; i < tr.length; i++) {
                const a = P(pin, tr[i].t), b = P(rc, tr[i].t);
                if (!a || !b)
                    continue;
                const p1 = project(tr[i - 1], ref), p2 = project(tr[i], ref);
                const c = crossing(p1, p2, a, b);
                if (c === null)
                    continue;
                const t = tr[i - 1].t + c * (tr[i].t - tr[i - 1].t);
                const sign = Math.sign((b.x - a.x) * (p2.y - a.y) - (b.y - a.y) * (p2.x - a.x));
                // keeps going: 4 minutes later the boat is more than 400 m from the line
                const later = tr.find((q) => q.t >= t + 240_000);
                const far = later ? segDist(project(later, ref), a, b) > 400 : false;
                if (far)
                    crosses.push({ t, sign, id });
            }
        }
        // the earliest time at which half of the boats have made such a crossing, each boat counted once (its first one)
        const first = new Map();
        for (const c of crosses.sort((x, y) => x.t - y.t))
            if (!first.has(c.id))
                first.set(c.id, c);
        const list = [...first.values()].sort((x, y) => x.t - y.t);
        if (list.length) {
            const signs = list.map((c) => c.sign);
            courseSign = signs.filter((s) => s > 0).length >= signs.filter((s) => s < 0).length ? 1 : -1;
            const ok = list.filter((c) => c.sign === courseSign);
            const t1 = ok[0].t;
            // the gun is on a whole minute before the first boat across (boats rarely cross later than 50 s after the gun)
            startAt = opts.gunMinuteGrid === false ? t1 : Math.floor(ok[Math.min(ok.length - 1, Math.floor((ok.length - 1) / 2))].t / 60_000) * 60_000;
            if (startAt > t1)
                startAt = Math.floor(t1 / 60_000) * 60_000;
            notes.push(`start: ${list.length} boats crossed, first at ${new Date(t1).toISOString()}`);
        }
    }
    else
        notes.push('no start pin / committee element found');
    // ---- what each boat passed after the start, in order
    const seqs = [];
    const gateTok = gates.length >= 2 ? `gate:${gates[0]}|${gates[1]}` : null;
    const finTok = fpin && fboat ? `finish:${fpin}|${fboat}` : null;
    for (const [, tr] of boats) {
        const ev = [];
        const after = startAt != null ? tr.filter((p) => p.t >= startAt + 20_000) : tr;
        // marks: entering the circle (once per visit)
        for (const m of marks) {
            let inside = false;
            for (const p of after) {
                const mp = P(m, p.t);
                if (!mp)
                    continue;
                const d = Math.hypot(project(p, ref).x - mp.x, project(p, ref).y - mp.y);
                if (!inside && d <= R) {
                    ev.push({ t: p.t, token: `mark:${m}` });
                    inside = true;
                }
                else if (inside && d > R * 3)
                    inside = false;
            }
        }
        for (const [tok, a, b] of [[gateTok, gates[0], gates[1]], [finTok, fpin, fboat]]) {
            if (!tok || !a || !b)
                continue;
            let lastT = -Infinity;
            for (let i = 1; i < after.length; i++) {
                const A = P(a, after[i].t), B = P(b, after[i].t);
                if (!A || !B || Math.hypot(A.x - B.x, A.y - B.y) > 400)
                    continue;
                const c = crossing(project(after[i - 1], ref), project(after[i], ref), A, B);
                if (c !== null && after[i].t - lastT > 60_000) {
                    ev.push({ t: after[i].t, token: tok });
                    lastT = after[i].t;
                }
            }
        }
        ev.sort((x, y) => x.t - y.t);
        // two marks of a pair (a mark and its offset) entered within 90 s: keep the first
        const kept = [];
        for (const e of ev) {
            const last = kept[kept.length - 1];
            if (last && e.token === last.token)
                continue;
            if (last && e.token.startsWith('mark:') && last.token.startsWith('mark:') && e.t - last.t < 90_000)
                continue;
            kept.push(e);
            if (e.token === finTok)
                break;
        }
        // a leeward gate laid just past the start line is sailed through right after the gun, and a finish line beside the
        // gate is often reached through the gate: neither crossing is a rounding of the gate
        if (kept[0]?.token === gateTok && startAt != null && kept[0].t - startAt < 180_000)
            kept.shift();
        for (let i = kept.length - 2; i >= 0; i--)
            if (kept[i].token === gateTok && kept[i + 1].token === finTok && kept[i + 1].t - kept[i].t < 90_000)
                kept.splice(i, 1);
        const seq = kept.map((e) => e.token);
        seqs.push(seq);
    }
    // consensus: the most common sequence among boats that finished; else the longest
    const finished = seqs.filter((s) => finTok && s[s.length - 1] === finTok);
    const pool = finished.length ? finished : seqs;
    const count = new Map();
    for (const s of pool)
        count.set(s.join(','), (count.get(s.join(',')) ?? 0) + 1);
    const best = [...count.entries()].sort((x, y) => y[1] - x[1] || y[0].split(',').length - x[0].split(',').length)[0]?.[0] ?? '';
    const tokens = best ? best.split(',') : [];
    notes.push(`course from ${pool.length} boats: ${tokens.join(' > ') || '(none)'}`);
    const wps = [];
    if (pin && rc)
        wps.push({ kind: 'start_line', label: 'Start', a: pin, b: rc });
    let markNo = 0;
    for (const tok of tokens) {
        const [k, v] = tok.split(':');
        if (k === 'mark') {
            markNo++;
            wps.push({ kind: 'mark', label: `${v.replace(/^buoy\s*/i, '')}`, a: v });
        }
        else if (k === 'gate') {
            const [a, b] = v.split('|');
            wps.push({ kind: 'gate', label: 'Gate', a, b });
        }
        else if (k === 'finish') {
            const [a, b] = v.split('|');
            wps.push({ kind: 'finish_line', label: 'Finish', a, b });
        }
    }
    // repeated labels: M1, M1 (2)
    const seen = new Map();
    for (const w of wps) {
        const n = (seen.get(w.label) ?? 0) + 1;
        seen.set(w.label, n);
        if (n > 1)
            w.label = `${w.label} (${n})`;
    }
    // marks never used become extra marks (shown on the map only), spares are ignored
    const used = new Set(wps.flatMap((w) => [w.a, w.b].filter(Boolean)));
    for (const m of [...marks, ...gates])
        if (!used.has(m))
            wps.push({ kind: 'extra_mark', label: m, a: m });
    if (!markNo)
        notes.push('no mark rounding found: check the course in the admin');
    return { startAt, waypoints: wps, roles, notes };
}
function segDist(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
