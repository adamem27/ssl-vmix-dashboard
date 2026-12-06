/**
 * Synthetic SSL race for testing without a live race: a windward-leeward course of 2 laps
 * (Start → MARK 1 → GATE 2 → MARK 3 → FINISH, the layout used in Rio), 4 boats that tack upwind and gybe
 * downwind with seeded random pace, and scenarios for the edge cases graphics must survive.
 * The whole race is simulated once, second by second, so any moment can be asked for (seek, any speed).
 */
import { bearing, destination, distance, headingDelta } from './geo.js';
export const SCENARIOS = ['normal', 'lead-change', 'photo-finish', 'no-data', 'dnf', 'postponed'];
const DEFAULT_TEAMS = [
    { nationality: 'CAN', name: 'CANADA' }, { nationality: 'SWE', name: 'SWEDEN' },
    { nationality: 'LTU', name: 'LITHUANIA' }, { nationality: 'HUN', name: 'HUNGARY' },
];
function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
export function syntheticRace(o) {
    const scenario = o.scenario ?? 'normal';
    const rand = rng(o.seed ?? 47);
    const teams = (o.teams?.length ? o.teams : DEFAULT_TEAMS).slice(0, 8);
    const wind = o.windFrom ?? 150; // wind FROM this bearing: upwind = sailing towards it
    const leg = o.legM ?? 1000;
    const origin = { lat: -22.9183, lng: -43.1580 };
    const postponeMs = scenario === 'postponed' ? 5 * 60_000 : 0;
    const start = o.startTime + postponeMs;
    // course: start line across the wind, windward buoy, leeward gate just upwind of the line
    const across = (wind + 90) % 360;
    const committee = destination(origin, across, 80);
    const pin = destination(origin, (across + 180) % 360, 80);
    const m1 = destination(origin, wind, leg);
    const gateC = destination(origin, wind, 120);
    const gateA = destination(gateC, across, 35);
    const gateB = destination(gateC, (across + 180) % 360, 35);
    const finishPin = destination(committee, (across + 180) % 360, 60);
    const elements = [
        { id: '9001', name: 'Race committee', pos: committee }, { id: '9002', name: 'Start Pin', pos: pin },
        { id: '9003', name: 'Buoy M1', pos: m1 }, { id: '9004', name: 'Gate A', pos: gateA }, { id: '9005', name: 'Gate B', pos: gateB },
        { id: '9006', name: 'Finish Pin', pos: finishPin },
    ];
    const objects = [
        { id: '8001', name: 'Start', role: 'start', type: 'gate', elementIds: ['9001', '9002'] },
        { id: '8002', name: 'MARK 1', role: 'none', type: 'mark', elementIds: ['9003'] },
        { id: '8003', name: 'GATE 2', role: 'none', type: 'gate', elementIds: ['9004', '9005'] },
        { id: '8004', name: 'MARK 3', role: 'none', type: 'mark', elementIds: ['9003'] },
        { id: '8005', name: 'FINISH', role: 'finish', type: 'gate', elementIds: ['9001', '9006'] },
    ];
    const targets = [m1, gateC, m1, { lat: (committee.lat + finishPin.lat) / 2, lng: (committee.lng + finishPin.lng) / 2 }];
    const iso = (ms) => new Date(ms).toISOString();
    const actors = teams.map((t, i) => ({ id: String(7000001 + i), name: t.name.toUpperCase(), shortName: t.nationality, startNumber: String([7, 18, 12, 44, 3, 5, 9, 21][i] ?? i + 1), nationality: t.nationality.toUpperCase(), color: ['#ffff00', '#c0c0c0', '#9ee0ff', '#ff9191', '#a0ffa0', '#ffa0ff', '#ffd090', '#90a0ff'][i] ?? '#ffffff' }));
    const meta = {
        race: { id: '990001', eventId: '990000', name: `Race 1 - Group A (SYNTHETIC: ${scenario})`, availableTime: iso(o.startTime - 10 * 60_000), startTime: iso(start), endTime: iso(start + 3 * 3600_000), timeZone: 'America/Sao_Paulo' },
        actors,
        course: { id: '8000', name: 'Course 1 (2 Laps)', objects },
    };
    // ---- simulate every boat second by second ----
    const firstTime = o.startTime - 10 * 60_000;
    const STEP = 1000;
    const tracks = actors.map((_, i) => {
        const pace = 0.94 + rand() * 0.1; // relative boat speed
        const tackEvery = 110 + rand() * 120; // s
        let pos = destination(origin, (wind + 180) % 360, 60 + rand() * 30);
        pos = destination(pos, across, (i - (actors.length - 1) / 2) * 25);
        let tackSide = rand() < 0.5 ? 1 : -1;
        let sinceTack = rand() * 60;
        let leg = 0; // 0 = pre-start; k = sailing towards targets[k-1]
        const t = { pos: [], speed: [], heading: [], passes: [], finishedAt: NaN };
        for (let time = firstTime;; time += STEP) {
            let speed = 0.4, heading = wind;
            const sec = (time - start) / 1000;
            if (time >= start + i * 1500 && leg === 0) {
                leg = 1;
                t.passes.push(time);
            }
            if (leg >= 1 && leg <= targets.length) {
                const tgt = targets[leg - 1];
                const toMark = bearing(pos, tgt);
                const off = headingDelta(wind, toMark);
                const upwind = Math.abs(off) < 50;
                const downwind = Math.abs(off) > 130;
                let boost = 1;
                if (scenario === 'lead-change' && leg === 4)
                    boost = i === actors.length - 1 ? 1.18 : 0.97;
                if (scenario === 'photo-finish' && leg === 4)
                    boost = 1 + (actors.length - 1 - i) * 0.02;
                if (scenario === 'dnf' && i === actors.length - 1 && sec > 900)
                    boost = 0;
                if (upwind) {
                    sinceTack++;
                    // tack on the layline or after a while on one tack
                    if ((tackSide > 0 && off < -42) || (tackSide < 0 && off > 42) || (sinceTack > tackEvery && Math.abs(off) < 30)) {
                        tackSide = -tackSide;
                        sinceTack = 0;
                    }
                    heading = (wind + tackSide * 42 + 360) % 360;
                    speed = 4.1 * pace * boost;
                }
                else if (downwind) {
                    sinceTack++;
                    const run = (wind + 180) % 360;
                    const offRun = headingDelta(run, toMark);
                    if ((tackSide > 0 && offRun < -33) || (tackSide < 0 && offRun > 33) || (sinceTack > tackEvery * 0.8 && Math.abs(offRun) < 20)) {
                        tackSide = -tackSide;
                        sinceTack = 0;
                    }
                    heading = (run + tackSide * 33 + 360) % 360;
                    speed = 4.6 * pace * boost;
                }
                else {
                    heading = toMark;
                    speed = 4.3 * pace * boost;
                }
                if (sinceTack < 6)
                    speed *= 0.55; // a manoeuvre costs speed
                speed *= 0.97 + rand() * 0.06;
                pos = destination(pos, heading, speed * (STEP / 1000));
                if (distance(pos, tgt) < (leg === targets.length ? 30 : 18)) {
                    t.passes.push(time);
                    leg++;
                    sinceTack = 99;
                    if (leg > targets.length)
                        t.finishedAt = time;
                }
            }
            else if (leg > targets.length) {
                speed = 1.5;
                heading = (wind + 90) % 360;
                pos = destination(pos, heading, speed);
            }
            else {
                // pre-start: slow drift along the line
                heading = (across + (Math.floor(sec / 40) % 2 ? 180 : 0)) % 360;
                speed = 1.2 + rand() * 0.4;
                pos = destination(pos, heading, speed);
            }
            t.pos.push(pos);
            t.speed.push(speed);
            t.heading.push(heading);
            const allDone = Number.isFinite(t.finishedAt) && time > t.finishedAt + 5 * 60_000;
            if (allDone || time > start + 2 * 3600_000)
                break;
        }
        return t;
    });
    const lastTime = firstTime + Math.max(...tracks.map((t) => t.pos.length - 1)) * STEP;
    const at = (time) => {
        const k = Math.floor((Math.min(Math.max(time, firstTime), lastTime) - firstTime) / STEP);
        const boats = tracks.map((t, i) => {
            const j = Math.min(k, t.pos.length - 1);
            let dataAt = j;
            // scenario no-data: the 2nd boat's tracker is silent from 10:00 to 11:30 after the start
            if (scenario === 'no-data' && i === 1) {
                const s0 = Math.floor((start + 600_000 - firstTime) / STEP), s1 = Math.floor((start + 690_000 - firstTime) / STEP);
                if (j >= s0 && j < s1)
                    dataAt = s0 - 1;
            }
            return { id: actors[i].id, pos: t.pos[dataAt] ?? null, speed: t.speed[dataAt] ?? 0, heading: t.heading[dataAt] ?? 0, lastData: firstTime + dataAt * STEP, passes: t.passes };
        });
        return { time, boats, elements };
    };
    return { meta, at, firstTime, lastTime, scenario };
}
