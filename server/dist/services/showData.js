/**
 * General graphics data for the Show control keys: when a key brings a board, bug or scene in, its fields are set
 * straight in the vMix title first (SetText / SetImage), so what is on air is what General graphics says now, not only
 * what the workbook had at its last write. Field names follow the SSL titles (finals .gtzip: TITLE, ROLE 1, NAME 1,
 * VALUE 1, RACE 1, TIME 1, GROUP 1, FLAG 1…); a title field named like a version's field (EVENT, MARK…) gets it too.
 * Only fields the title has are set (Show.set), so one map serves every variant of a title.
 */
import { listAssets } from './assets.js';
import { getSetDetail, isLastChance, isQualificationRace, listSets } from './fleets.js';
import { DOUBLE_LABEL, getScheduleOptions, getWeather, listSchedule } from './general.js';
import fs from 'node:fs';
import path from 'node:path';
import { encodePng } from './png.js';
import { createHash } from 'node:crypto';
import { decode } from './logo.js';
import { GRAPHIC_KINDS, imagePath, listGraphicSets, OFFICIAL_NAMES, OFFICIAL_ROLES } from './graphicSets.js';
import { groupLabel } from './groupNames.js';
import { loadLineup } from './lineups.js';
import { crewOf } from './lowerthirds.js';
import { overview } from './overview.js';
import { listTeams } from './teams.js';
import { teamPictureFor } from './ltTitle.js';
import { comparisonFlag } from './compareImages.js';
import { currentStage } from './workbookSheets.js';
import { getSetting, setSetting } from '../db/db.js';
import { pad, textWidth } from './textFit.js';
import { UNKNOWN_FLAG_PNG } from './unknownFlag.js';
const img = (a) => (a ? a.vmixPath ?? a.storedPath ?? a.enteredPath ?? '' : '');
const up = (s) => (s ?? '').trim().toUpperCase();
/** DD.MM.YYYY, as on the SSL boards. */
const dotted = (iso) => { const [y, m, d] = iso.split('-'); return y && m && d ? `${d}.${m}.${y}` : iso; };
/** The first version of a graphic in General graphics (its data), or {}. */
function first(ctx, eventId, kind) {
    return listGraphicSets(ctx.db, eventId, kind)[0]?.data ?? {};
}
/** Field values of a version: every field as `<KEY>.Text` (pictures as `.Source`). */
function versionFields(ctx, kind, data, f) {
    const k = GRAPHIC_KINDS.find((x) => x.kind === kind);
    for (const fd of k?.fields ?? []) {
        if (fd.hidden)
            continue;
        if (fd.type === 'image')
            f.set(`${fd.key}.Source`, imagePath(ctx.db, ctx.assetsDir, data[fd.key]));
        else
            f.set(`${fd.key}.Text`, fd.type === 'list' ? (data[fd.key] ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join(' | ') : data[fd.key] ?? '');
    }
}
/**
 * Groups a schedule row can name: the current stage's first, then every other stage (latest first), so a row typed
 * for a group of another stage, or with no stage picked at the top, still finds its teams.
 */
function scheduleFleets(ctx, eventId) {
    const stage = currentStage(ctx.db, eventId);
    const sets = listSets(ctx.db, eventId).map((x) => x.id).reverse();
    const order = stage ? [stage.id, ...sets.filter((x) => x !== stage.id)] : sets;
    return order.flatMap((id) => getSetDetail(ctx.db, id).fleets);
}
/** The place of the event: fixed, never typed (Welcome bar City / Country; LOCATION / LOCALIZATION on the boards). */
export const EVENT_CITY = 'RIO DE JANEIRO';
export const EVENT_COUNTRY = 'BRAZIL';
export const EVENT_LOCATION = `${EVENT_CITY}, ${EVENT_COUNTRY}`;
// rows added by the GTZIP generator's quick form copy the last row and count its number on (GROUP B2, B3, …)
const SCHEDULE_GROUP_LAYERS = ['GROUP A', 'GROUP B', 'GROUP A1', 'GROUP B1', ...Array.from({ length: 8 }, (_, i) => `GROUP B${i + 2}`)];
const groupKey = (s) => groupLabel(s).replace(/\s+/g, ' ').trim();
/** The band behind the next race on the schedule board (its HIGHLIGHT n layers): soft white, a brighter line at the left. */
export const SCHEDULE_HIGHLIGHT = 'icons/schedule_highlight.png';
function highlightPng() {
    const W = 920, H = 58, R = 10;
    return encodePng(W, H, (x, y) => {
        // rounded ends: outside the corner circles stays clear
        const cx = x < R ? R : x >= W - R ? W - R - 1 : x, cy = y < R ? R : y >= H - R ? H - R - 1 : y;
        if ((x - cx) ** 2 + (y - cy) ** 2 > R * R)
            return [0, 0, 0, 0];
        if (x < 4 && y >= 6 && y < H - 6)
            return [255, 255, 255, 200];
        return [255, 255, 255, 30];
    });
}
/** The highlight's path for vMix (written to the assets folder the first time). */
export function scheduleHighlightPath(ctx) {
    if (ctx.assetsDir) {
        const file = path.join(ctx.assetsDir, ...SCHEDULE_HIGHLIGHT.split('/'));
        try {
            if (!fs.existsSync(file)) {
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, highlightPng());
            }
        }
        catch { /* read-only folder: the path is still sent */ }
    }
    return imagePath(ctx.db, ctx.assetsDir, SCHEDULE_HIGHLIGHT);
}
/** A race called off on the schedule board: a dark band behind the row (its HIGHLIGHT n layer), texts and flags faded. */
export const SCHEDULE_CANCELLED = 'icons/schedule_cancelled_grey.png';
/** The colour the texts of a called-off row get (and white again when it is back). */
export const CANCELLED_TEXT = '#7D8AA5';
export const ROW_TEXT = '#FFFFFF';
function cancelledPng() {
    const W = 920, H = 58, R = 10;
    return encodePng(W, H, (x, y) => {
        const cx = x < R ? R : x >= W - R ? W - R - 1 : x, cy = y < R ? R : y >= H - R ? H - R - 1 : y;
        if ((x - cx) ** 2 + (y - cy) ** 2 > R * R)
            return [0, 0, 0, 0];
        return [128, 130, 134, 120]; // neutral grey (a dark one reads navy on the blue board)
    });
}
export function scheduleCancelledPath(ctx) {
    if (ctx.assetsDir) {
        const file = path.join(ctx.assetsDir, ...SCHEDULE_CANCELLED.split('/'));
        try {
            if (!fs.existsSync(file)) {
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, cancelledPng());
            }
        }
        catch { /* read-only folder */ }
    }
    return imagePath(ctx.db, ctx.assetsDir, SCHEDULE_CANCELLED);
}
/** A flag faded for a called-off row (a third of its strength, half its colour), written once next to the others. */
export function fadedFlagPath(ctx, file, fallback) {
    if (!ctx.assetsDir || !file || !fs.existsSync(file))
        return fallback;
    try {
        const buf = fs.readFileSync(file);
        const rel = `schedule-faded/${path.basename(file).replace(/\.[^.]+$/, '')}_${createHash('sha1').update(buf).digest('hex').slice(0, 8)}.png`;
        const out = path.join(ctx.assetsDir, ...rel.split('/'));
        if (!fs.existsSync(out)) {
            const im = decode(buf);
            const png = encodePng(im.width, im.height, (x, y) => {
                const o = (y * im.width + x) * 4, r = im.data[o], g = im.data[o + 1], b = im.data[o + 2], l = 0.3 * r + 0.59 * g + 0.11 * b;
                return [Math.round((r + l) / 2), Math.round((g + l) / 2), Math.round((b + l) / 2), Math.round(im.data[o + 3] * 0.35)];
            });
            fs.mkdirSync(path.dirname(out), { recursive: true });
            fs.writeFileSync(out, png);
        }
        return imagePath(ctx.db, ctx.assetsDir, rel);
    }
    catch {
        return fallback;
    }
}
/** The DOUBLE PTS label behind its text on the day-schedule board (DOUBLE PTS BG): a light pill with a soft border.
 * A longer label (R4 – DOUBLE PTS, Adam 10 Dec) gets the wide pill, 192 wide, which day_schedule_4_races_double_pts_r4
 * has room for (its pill box 192 × 36, right-aligned with the rows like the narrow one). */
export const SCHEDULE_DOUBLE = 'icons/schedule_double_pts.png';
export const SCHEDULE_DOUBLE_WIDE = 'icons/schedule_double_pts_wide.png';
export const DOUBLE_WIDE_W = 192;
export function doublePng(W = 150) {
    const H = 36, R = 9, B = 2;
    const fill = [230, 234, 245], line = [169, 180, 208];
    return encodePng(W, H, (x, y) => {
        const cx = Math.min(Math.max(x + 0.5, R), W - R), cy = Math.min(Math.max(y + 0.5, R), H - R);
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - R; // < 0 inside
        const a = Math.max(0, Math.min(1, 0.5 - d));
        if (a <= 0)
            return [0, 0, 0, 0];
        const e = Math.max(0, Math.min(1, d + B + 0.5)); // 1 on the border
        const c = [0, 1, 2].map((i) => Math.round(fill[i] * (1 - e) + line[i] * e));
        return [c[0], c[1], c[2], Math.round(255 * a)];
    });
}
export function scheduleDoublePath(ctx, wide = false) {
    const rel = wide ? SCHEDULE_DOUBLE_WIDE : SCHEDULE_DOUBLE;
    if (ctx.assetsDir) {
        const file = path.join(ctx.assetsDir, ...rel.split('/'));
        try {
            if (!fs.existsSync(file)) {
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, doublePng(wide ? DOUBLE_WIDE_W : 150));
            }
        }
        catch { /* read-only folder: the path is still sent */ }
    }
    return imagePath(ctx.db, ctx.assetsDir, rel);
}
/**
 * The Race officials panel as lines (Race_officials_PanAm_auto.gtzip): 46 lines 11.5 px apart from y 343.8, each with a
 * role (Rn, regular) and a name (Nn, bold) text. A role takes a line, each of its names two more, the next role three
 * more: the spacing of Race_officials_PanAm, whatever is left out. A role with no name and no names is left out.
 */
export const OFFICIAL_LINES = 46;
export function officialsLines(groups) {
    const lines = [];
    let j = 0;
    let last = -1;
    for (const g of groups) {
        const names = g.names.filter(Boolean);
        if (!g.role && !names.length)
            continue;
        if (last >= 0)
            j = last + 3;
        lines[j] = { kind: 'role', text: g.role };
        last = j;
        for (const n of names) {
            last += 2;
            lines[last] = { kind: 'name', text: n };
        }
    }
    // the panel (95,293) down to 12 px under the last line (20 px high), else under the title
    const bottom = last >= 0 ? 343.8 + Math.min(last, OFFICIAL_LINES - 1) * 11.5 + 32.2 : 303.78 + 20.06 + 12.14;
    return { lines: lines.slice(0, OFFICIAL_LINES), panel: Math.round(bottom - 293) };
}
/** The panel behind the officials: 292 wide, its height as given; dark, 80 %, rounded, an orange to yellow edge. */
export function officialsPanelPng(H) {
    // always the size of the title's PANEL box (292×611): vMix fits a picture into its box, so a shorter one would be
    // scaled and centred (its top below the RACE OFFICIALS heading); the panel is drawn from the top, the rest left clear
    const W = 292, R = 26, B = 1.5, FULL = 611;
    H = Math.max(2 * R, Math.min(FULL, Math.round(H)));
    const from = [176, 102, 4], to = [240, 196, 10];
    return encodePng(W, FULL, (x, y) => {
        const cx = Math.min(Math.max(x + 0.5, R), W - R), cy = Math.min(Math.max(y + 0.5, R), H - R);
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - R; // < 0 inside
        const a = Math.max(0, Math.min(1, 0.5 - d));
        if (a <= 0)
            return [0, 0, 0, 0];
        const e = Math.max(0, Math.min(1, d + B + 0.5)); // 1 on the edge
        const t = Math.min(1, (x / W + y / H) / 2);
        const c = [0, 1, 2].map((i) => Math.round(18 * (1 - e) + (from[i] + (to[i] - from[i]) * t) * e));
        return [c[0], c[1], c[2], Math.round((204 + 31 * e) * a)];
    });
}
export function officialsPanelPath(ctx, h) {
    const rel = `icons/officials_panel_${h}_full.png`;
    if (ctx.assetsDir) {
        const file = path.join(ctx.assetsDir, ...rel.split('/'));
        try {
            if (!fs.existsSync(file)) {
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, officialsPanelPng(h));
            }
        }
        catch { /* read-only folder: the path is still sent */ }
    }
    return imagePath(ctx.db, ctx.assetsDir, rel);
}
/** The neutral “?” flag of a place with no team yet (day schedule). */
export const UNKNOWN_FLAG = 'icons/flag_unknown.png';
export function unknownFlagPath(ctx) {
    if (ctx.assetsDir) {
        const file = path.join(ctx.assetsDir, ...UNKNOWN_FLAG.split('/'));
        try {
            if (!fs.existsSync(file)) {
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, UNKNOWN_FLAG_PNG);
            }
        }
        catch { /* read-only folder: the path is still sent */ }
    }
    return imagePath(ctx.db, ctx.assetsDir, UNKNOWN_FLAG);
}
/** Today's schedule rows with the flags of each group's teams (current stage first). */
export function scheduleRows(ctx, eventId, today) {
    const fleets = scheduleFleets(ctx, eventId);
    const flagOf = (teamId) => { const a = listAssets(ctx, 'team', teamId); return img(a.flag_small) || img(a.flag_big); };
    const fileOf = (teamId) => { const a = listAssets(ctx, 'team', teamId); return a.flag_small?.storedPath || a.flag_big?.storedPath || ''; };
    return listSchedule(ctx.db, eventId, today).map((s) => {
        // the Qualification Race as written, like Group H (not in capitals)
        const label = isQualificationRace(s.fleet) ? 'Qualification Race' : groupLabel(s.fleet);
        const key = groupKey(s.fleet);
        // same name first, then the same label; a group with teams placed before an empty one of the same name
        // (the Qualification Race / Last Chance Race also by their short names: QR, LCR)
        const kind = (n) => (isQualificationRace(n) ? 'qr' : isLastChance(n) ? 'lcr' : '');
        const same = [...fleets.filter((x) => x.name.trim().toUpperCase() === (s.fleet ?? '').trim().toUpperCase()), ...fleets.filter((x) => groupKey(x.name) === key),
            ...(kind(s.fleet) ? fleets.filter((x) => kind(x.name) === kind(s.fleet)) : [])];
        const f = same.find((x) => x.filled > 0) ?? same[0];
        const race = (s.race ?? '').trim();
        // no group of that name yet: four places with no team
        return { id: s.id, time: s.time ?? '', race: /^\d+$/.test(race) ? `RACE ${race}` : up(race), group: label, flags: (f ? f.positions : [null, null, null, null]).map((x) => (x ? flagOf(x) : null)),
            flagFiles: (f ? f.positions : [null, null, null, null]).map((x) => (x ? fileOf(x) : '')) };
    });
}
/** What a graphic's title gets when its key brings it in; null when General graphics has nothing for it. */
export function showDataFields(ctx, graphicId, o) {
    const f = new Map();
    const { eventId, today } = o;
    const welcome = first(ctx, eventId, 'welcome');
    const socials = first(ctx, eventId, 'socials');
    /**
     * The rows of the schedule. On the day-schedule board (board = true) TIME can be off: the row's own fields are then
     * emptied and its centred copy (POSITION n C, RACE n C, GROUP n C, FLAG k C) filled, so no gap is left; HIGHLIGHT n
     * marks the row picked as the next race.
     */
    const sched = (board = false) => {
        const rows = scheduleRows(ctx, eventId, today);
        const opt = getScheduleOptions(ctx.db);
        const time = !board || opt.showTime;
        const next = board ? rows.findIndex((r) => r.id === opt.next[today]) : -1;
        const hl = next >= 0 ? scheduleHighlightPath(ctx) : '';
        const called = new Set(board ? opt.cancelled : []);
        for (let i = 0; i < Math.max(rows.length, 6); i++) { // rows the title lacks are simply not there
            const r = rows[i];
            const on = (v) => (time ? v : ''), off = (v) => (time ? '' : v);
            f.set(`POSITION ${i + 1}.Text`, on(r ? String(i + 1) : ''));
            f.set(`RACE ${i + 1}.Text`, on(r?.race ?? ''));
            f.set(`TIME ${i + 1}.Text`, on(r?.time ?? ''));
            f.set(`GROUP ${i + 1}.Text`, on(r?.group ?? ''));
            // the schedule board names its rows' group lines GROUP A, GROUP B, GROUP A1, GROUP B1
            if (i < SCHEDULE_GROUP_LAYERS.length)
                f.set(`${SCHEDULE_GROUP_LAYERS[i]}.Text`, on(r?.group ?? ''));
            // a place of the group with no team yet (null), or a group not set up yet: the neutral “?” flag
            const off0 = !!r && called.has(r.id);
            const flag = (j) => {
                const v = r ? r.flags[j] : '';
                const p = v === null ? unknownFlagPath(ctx) : v ?? '';
                if (!off0 || !p)
                    return p;
                return fadedFlagPath(ctx, v === null ? path.join(ctx.assetsDir ?? '', ...UNKNOWN_FLAG.split('/')) : r.flagFiles[j], p);
            };
            for (let j = 0; j < 4; j++)
                f.set(`FLAG ${i * 4 + j + 1}.Source`, on(flag(j)));
            if (board) {
                f.set(`POSITION ${i + 1} C.Text`, off(r ? String(i + 1) : ''));
                f.set(`RACE ${i + 1} C.Text`, off(r?.race ?? ''));
                f.set(`GROUP ${i + 1} C.Text`, off(r?.group ?? ''));
                for (let j = 0; j < 4; j++)
                    f.set(`FLAG ${i * 4 + j + 1} C.Source`, off(flag(j)));
                // a race called off: no band (not even the next one's), its texts and flags faded (Show sends .Colour as SetTextColour)
                f.set(`HIGHLIGHT ${i + 1}.Source`, !off0 && i === next ? hl : '');
                const ink = off0 ? CANCELLED_TEXT : ROW_TEXT;
                for (const n of [`POSITION ${i + 1}`, `RACE ${i + 1}`, `TIME ${i + 1}`, `GROUP ${i + 1}`, `POSITION ${i + 1} C`, `RACE ${i + 1} C`, `GROUP ${i + 1} C`, ...(i < SCHEDULE_GROUP_LAYERS.length ? [SCHEDULE_GROUP_LAYERS[i]] : [])])
                    f.set(`${n}.Colour`, ink);
            }
        }
    };
    switch (graphicId) {
        case 'welcome': {
            // the SSL26 Welcome bar (Welcome 2.gtzip): the stage on top, the day and the date below; its other texts stay as
            // in the title (older titles named them Top text and Day number)
            const day = (welcome.day ?? '').trim(), date = (welcome.date ?? '').trim() || dotted(today);
            f.set('stage.Text', (welcome.stage ?? '').trim());
            f.set('Top text.Text', (welcome.stage ?? '').trim());
            f.set('Day.Text', day);
            f.set('Day number.Text', day);
            f.set('Date.Text', date);
            f.set('City.Text', EVENT_CITY);
            f.set('Country.Text', EVENT_COUNTRY);
            return f;
        }
        case 'schedule':
            f.set('DayText.Text', (welcome.day ?? '').trim());
            f.set('DateText.Text', (welcome.date ?? '').trim() || dotted(today));
            f.set('EVENT.Text', up(welcome.stage));
            f.set('LOCATION.Text', EVENT_LOCATION);
            f.set('CHONBURI, THA.Text', EVENT_LOCATION); // the place line of the schedule board (its layer kept that name)
            // day_schedule 2: Day, Date and location
            f.set('Day.Text', (welcome.day ?? '').trim());
            f.set('Date.Text', (welcome.date ?? '').trim() || dotted(today));
            f.set('location.Text', EVENT_LOCATION);
            sched(true);
            { // the DOUBLE PTS label (ticked for the day in General graphics → Schedule)
                const so = getScheduleOptions(ctx.db);
                const dbl = !!so.double[today], label = so.doubleLabel[today] || DOUBLE_LABEL;
                f.set('DOUBLE PTS.Text', dbl ? label : '');
                f.set('DOUBLE PTS BG.Source', dbl ? scheduleDoublePath(ctx, label !== DOUBLE_LABEL) : '');
            }
            return f;
        case 'lbar':
        case 'break':
            f.set('TITLE.Text', 'TODAY');
            f.set('SUBTITLE.Text', dotted(today));
            f.set('WEBSITE.Text', up(socials.website));
            // the L-bar's side panel: the handles of Follow us, in order (SOCIAL 1–3)
            [socials.facebook, socials.youtube, socials.instagram, socials.tiktok, socials.x].map((v) => (v ?? '').trim()).filter(Boolean)
                .concat('', '', '').slice(0, 3).forEach((v, i) => f.set(`SOCIAL ${i + 1}.Text`, v.toUpperCase()));
            sched();
            if (o.tickerText !== undefined)
                f.set('Ticker1.Text', o.tickerText);
            return f;
        case 'course': {
            const c = first(ctx, eventId, 'course');
            versionFields(ctx, 'course', c, f);
            return f;
        }
        case 'officials': {
            // Race officials (Race_officials_PanAm.gtzip): TITLE, ROLE 1–8 and NAME 1–12, as typed on the tab
            const x = first(ctx, eventId, 'officials');
            f.set('TITLE.Text', up(x.title));
            for (let i = 1; i <= OFFICIAL_ROLES.length; i++)
                f.set(`ROLE ${i}.Text`, up(x[`role_${i}`]));
            for (let i = 1; i <= OFFICIAL_NAMES; i++)
                f.set(`NAME ${i}.Text`, (x[`name_${i}`] ?? '').trim());
            // Race_officials_PanAm_auto.gtzip: the same panel as lines (R1–R46 a role, N1–N46 a name), so the roles and
            // names left close up with no gap, and its PANEL as high as what is on it
            const { lines, panel } = officialsLines(OFFICIAL_ROLES.map((r, i) => ({ role: up(x[`role_${i + 1}`]), names: r.names.map((n) => (x[`name_${n.i}`] ?? '').trim()) })));
            for (let i = 0; i < OFFICIAL_LINES; i++) {
                const l = lines[i];
                f.set(`R${i + 1}.Text`, l?.kind === 'role' ? l.text : '');
                f.set(`N${i + 1}.Text`, l?.kind === 'name' ? l.text : '');
            }
            f.set('PANEL.Source', officialsPanelPath(ctx, panel));
            return f;
        }
        case 'weather': {
            const w = getWeather(ctx.db);
            // every value as typed (units too: 24°C, 12 kn, 315°); the direction in degrees first, then its letters
            const direction = [w.wind_degrees, w.wind_direction].map((x) => x.trim()).filter(Boolean).join(' ');
            const values = [w.wind_speed, direction, w.forecast, w.air_temp];
            values.forEach((v, i) => f.set(`VALUE ${i + 1}.Text`, v ?? ''));
            // the layers named as the fields of the Weather tab (Forecast, Air °C, Wind, Direction…)
            const named = [
                [['Forecast', 'Conditions'], w.forecast],
                [['Air °C', 'Air', 'Air temp', 'Air temperature', 'Temperature', 'Temp'], w.air_temp],
                [['Wind', 'Wind speed', 'Speed'], w.wind_speed],
                [['Direction', 'Wind direction'], direction],
                [['Direction in degrees', 'Degrees', 'Wind degrees'], w.wind_degrees],
                [['Direction letters', 'Letters', 'Compass'], w.wind_direction],
            ];
            for (const [names, v] of named)
                for (const n of names)
                    f.set(`${n}.Text`, v ?? '');
            for (const [k, v] of Object.entries(w))
                if (k !== 'updated_at' && !f.has(`${k}.Text`))
                    f.set(`${k}.Text`, v);
            return f;
        }
        case 'socials':
            versionFields(ctx, 'socials', socials, f);
            f.set('WEB.Text', up(socials.website));
            return f;
        default:
            return null;
    }
}
/** Team comparison overrides (General graphics → Team comparison): per group, the group's own fields and each team's. */
export const COMPARE_KEY = 'compare.overrides';
/** A team weight always with two decimals ("702.5" → "702.50", "698 kg" → "698.00 kg"); other text as it is. */
export function weight2(w) {
    const m = String(w ?? '').trim().match(/^(\d+(?:[.,]\d+)?)\s*(kg)?$/i);
    return m ? `${Number(m[1].replace(',', '.')).toFixed(2)}${m[2] ? ` ${m[2]}` : ''}` : String(w ?? '');
}
export const COMPARE_TEAM_FIELDS = ['name', 'nick', 'rank', 'weight', 'cptName', 'cptSurname', 'flag', 'emblem', 'photo', 'panel'];
export const COMPARE_GROUP_FIELDS = ['title', 'group'];
export function compareOverrides(db) {
    try {
        return JSON.parse(getSetting(db, COMPARE_KEY) || '{}');
    }
    catch {
        return {};
    }
}
/** Sets (or, with an empty value, clears) one override of a group: n = 0 for the group's own fields, 1–4 for a team. */
export function setCompareOverride(db, fleetId, n, field, value) {
    const all = compareOverrides(db);
    const g = (all[fleetId] ??= {});
    const v = value.trim();
    if (n === 0) {
        if (!COMPARE_GROUP_FIELDS.includes(field))
            throw new Error(`Unknown field ${field}`);
        if (v)
            g[field] = v;
        else
            delete g[field];
    }
    else {
        if (!COMPARE_TEAM_FIELDS.includes(field))
            throw new Error(`Unknown field ${field}`);
        const t = ((g.teams ??= {})[String(n)] ??= {});
        if (v)
            t[field] = v;
        else
            delete t[field];
    }
    setSetting(db, COMPARE_KEY, JSON.stringify(all));
}
/** What the comparison of a group shows by itself (no overrides): the group's title and each team's values, 1–4. */
export function compareAuto(ctx, eventId, fleetId, today, o = {}) {
    const fleet = ctx.db.prepare('SELECT name, fleet_set_id AS setId FROM fleets WHERE id = ?').get(fleetId);
    const welcome = first(ctx, eventId, 'welcome');
    const ids = fleet ? getSetDetail(ctx.db, fleet.setId).fleets.find((x) => x.id === fleetId)?.positions ?? [] : [];
    const teams = new Map(listTeams(ctx).map((t) => [t.id, t]));
    const weights = new Map(overview(ctx, eventId, today, null).teams.map((t) => [t.id, t.declaration?.totalWeight ?? '']));
    const rows = [1, 2, 3, 4].map((n) => {
        const t = teams.get(ids[n - 1] ?? '');
        const a = (t?.assets ?? {});
        const cpt = t ? loadLineup(ctx.db, eventId, t.id).data.rows.find((r) => r.captain) : undefined;
        const w = t ? String(weights.get(t.id) ?? '') : '';
        // the team's panel from the PNG generator: left for teams 1 and 3, right for 2 and 4 (851×390); null: none
        const panel = t ? teamPictureFor(ctx, t, { w: 851, h: 390, key: `panel${n % 2 ? 'left' : 'right'}` }) : '';
        const v = {
            name: (t?.name ?? '').toUpperCase(), nick: t?.nickname ?? '', rank: t?.ranking ?? '', weight: w,
            cptName: cpt?.firstName ?? '', cptSurname: (cpt?.lastName ?? '').toUpperCase(),
            // the flag on the emblems' square canvas, made from the team's flag (its own files stay as they are)
            flag: t ? comparisonFlag(ctx, t.code, img(a.flag_big) || img(a.flag_small)) : '', emblem: img(a[o.emblemSlot || 'emblem_light']) || img(a.emblem_dark),
            photo: t && cpt ? crewOf(ctx, t.id).find((c) => c.slot === cpt.slot)?.photo ?? '' : '', panel: panel ?? '',
        };
        return { n, team: t ? { id: t.id, code: t.code, name: t.name } : null, values: v, panelFound: panel !== null };
    });
    return { fleetId, name: fleet?.name ?? '', group: groupLabel(fleet?.name), title: up(welcome.stage), teams: rows };
}
/** The groups of the current stage (or every stage when none is picked) with their comparison data and overrides. */
export function compareTab(ctx, eventId, today, o = {}) {
    const stage = currentStage(ctx.db, eventId);
    const sets = stage ? [stage.id] : listSets(ctx.db, eventId).map((x) => x.id);
    const over = compareOverrides(ctx.db);
    return {
        stage: stage?.name ?? '',
        groups: sets.flatMap((id) => getSetDetail(ctx.db, id).fleets).map((f) => ({ ...compareAuto(ctx, eventId, f.id, today, o), over: over[f.id] ?? {} })),
    };
}
/**
 * Team comparison of a group (its teams in group order, 1–4): name, nickname, SSL ranking, team weight, captain and
 * the captain's photo, flag (or emblem), panel. What General graphics → Team comparison overrides wins. Each value
 * goes under the names of both kinds of title: 1 COUNTRY, 1 NICKNAME, RANK 1 / RANK NUM 1, 1 WEIGHT NUM, 1 CPT NAME,
 * 1 CPT SURNAME, 1 FLAG, 1 BG, 1 PHOTO / PHOTO 1, and T1Name, T1Nick, T1Rank…
 */
export function compareFields(ctx, eventId, fleetId, today, o = {}) {
    const f = new Map();
    const auto = compareAuto(ctx, eventId, fleetId, today, o);
    const over = compareOverrides(ctx.db)[fleetId] ?? {};
    const group = over.group || auto.group;
    f.set('Group.Text', group);
    f.set('SUBTITLE.Text', group);
    f.set('TITLE.Text', over.title || auto.title);
    for (const r of auto.teams) {
        const n = r.n;
        const ov = over.teams?.[String(n)] ?? {};
        const pic = (k) => (ov[k] ? imagePath(ctx.db, ctx.assetsDir, ov[k]) : r.values[k]);
        const val = (k) => ov[k] ?? r.values[k];
        const name = val('name'), nick = val('nick'), rank = val('rank'), w = weight2(val('weight'));
        const cptName = val('cptName'), cptSurname = val('cptSurname');
        const flag = o.mark === 'emblem' ? pic('emblem') : pic('flag');
        const photo = pic('photo');
        const panel = ov.panel || r.panelFound ? pic('panel') : null; // null: the title keeps its own
        for (const [k, v] of [
            [`${n} COUNTRY.Text`, name], [`T${n}Name.Text`, name], [`${n} NICKNAME.Text`, nick], [`T${n}Nick.Text`, nick],
            [`RANK ${n}.Text`, rank], [`RANK NUM ${n}.Text`, rank], [`T${n}Rank.Text`, rank],
            [`${n} WEIGHT NUM.Text`, w ? (/kg/i.test(w) ? w : `${w} kg`) : ''], [`T${n}Weight.Text`, w],
            [`${n} CPT NAME.Text`, cptName], [`${n} CPT SURNAME.Text`, cptSurname], [`T${n}Captain.Text`, `${cptName} ${cptSurname}`.trim()],
            [`${n} FLAG.Source`, flag], [`T${n}Flag.Source`, flag], ...(panel === null ? [] : [[`${n} BG.Source`, panel], [`T${n}Panel.Source`, panel]]),
            [`${n} PHOTO.Source`, photo], [`PHOTO ${n}.Source`, photo], [`T${n}Photo.Source`, photo],
        ])
            f.set(k, v);
        for (const [k, v] of Object.entries(fitCompareTeam(n, name, nick, cptSurname, cptName, ctx.assetsDir)))
            f.set(k, v);
    }
    for (const [k, v] of Object.entries(fitCompareHeader(over.title || auto.title, group, ctx.assetsDir)))
        f.set(k, v);
    return f;
}
/**
 * The text boxes of the Team comparison whose texts fit themselves (team_comparison_qualification.gtzip): every box
 * of a card spans the whole free width (cards 1 and 3: x 330–921, the country and the captain's surname right-aligned;
 * cards 2 and 4: x 1000–1610, all left-aligned), and the nickname and the captain's first name are moved next to
 * their partner with no-break spaces, so no text is cut whatever its length. A nickname that does not fit beside the
 * country goes on two lines (n NICKNAME FIT, n NICKNAME FIT 2). The header (TITLE FIT, Group FIT: x 110–1810) is
 * centred on the graphic as one line.
 */
export const COMPARE_FIT = { size: 40, gap: 16, left: { l: 330, r: 921 }, right: { l: 1000, r: 1610 }, header: { l: 110, r: 1810, centre: 960, size: 45, gap: 17 } };
export function fitCompareTeam(n, country, nick, cptSurname, cptName, assetsDir) {
    const { size, gap } = COMPARE_FIT;
    const side = n % 2 ? COMPARE_FIT.left : COMPARE_FIT.right;
    const leftSide = n % 2 === 1;
    const w = (t, b = false) => textWidth(t, size, b ? 'bold' : 'regular', assetsDir);
    // the soft text beside the bold one: its padding from the box's left edge
    const beside = (strong, soft) => {
        const sw = w(strong, true), g = strong ? gap : 0, room = side.r - side.l - sw - g;
        // a text longer than its room keeps inside the box: from the box's left edge (cards 1, 3) or up to its right edge (2, 4)
        const at = (t) => (t ? pad(leftSide ? Math.max(0, room - w(t)) : Math.max(0, Math.min(sw + g, side.r - side.l - w(t))), size, 'regular', assetsDir) + t : '');
        return { room, at };
    };
    const nk = beside(country, nick);
    let line1 = nick, line2 = '';
    if (w(nick) > nk.room) {
        const words = nick.split(/\s+/).filter(Boolean);
        // the split with the most even lines whose first line fits
        let k = 1, best = Infinity;
        for (let j = 1; j < words.length; j++) {
            const a = w(words.slice(0, j).join(' ')), b = w(words.slice(j).join(' '));
            if (a <= nk.room && Math.max(a, b) < best) {
                best = Math.max(a, b);
                k = j;
            }
        }
        line1 = words.slice(0, k).join(' ');
        line2 = words.slice(k).join(' ');
    }
    return {
        [`${n} NICKNAME FIT.Text`]: nk.at(line1),
        [`${n} NICKNAME FIT 2.Text`]: nk.at(line2),
        [`${n} CPT NAME FIT.Text`]: beside(cptSurname, cptName).at(cptName),
    };
}
export function fitCompareHeader(title, group, assetsDir) {
    const { l, centre, size, gap } = COMPARE_FIT.header;
    const tw = textWidth(title, size, 'bold', assetsDir), gw = textWidth(group, size, 'regular', assetsDir);
    const g = title && group ? gap : 0;
    const start = Math.max(l, centre - (tw + g + gw) / 2);
    return {
        'TITLE FIT.Text': title ? pad(start - l, size, 'bold', assetsDir) + title : '',
        'Group FIT.Text': group ? pad(start + tw + g - l, size, 'regular', assetsDir) + group : '',
    };
}
