import { projectedAs4, projectedVersion } from './tracking/fields.js';
import fs from 'node:fs';
import { hasSponsorLogos, lineupPanelFor, partnersLabel, lineupLogos, stripFor } from './lineupPanel.js';
import { lbarFiles, samePicture, status as lbarLooks } from './lbarSwap.js';
import { KEPT_PEOPLE_PAGE } from './companionKept.js';
import path from 'node:path';
import { z } from 'zod';
import { activeEvent, getSetting, setSetting } from '../db/db.js';
import { badRequest, notFound } from './errors.js';
import { getSetDetail, isExtraGroup, listSets } from './fleets.js';
import { listPeople, personName } from './general.js';
import { MATCHBOARD_FINAL_REL, MATCHBOARD_REL } from './matchboard/matchboard.js';
import { imagePath, isOften, listGraphicSets, repeatLoop, tickerMessages, tickerText } from './graphicSets.js';
import { tickerAuto } from './groups.js';
import { BOARD_BOW_TO_STERN, BOW_TO_STERN, loadLineup, slotDefs } from './lineups.js';
import { crewOf, getLtConfig, getLtState, ltFields, ltTeams } from './lowerthirds.js';
import { ltRoles, teamPictureFor } from './ltTitle.js';
import { teamKeyColours, teamKeyLook } from './nationColours.js';
import { listTeams } from './teams.js';
import { encodePng } from './png.js';
import { joinVmixPath, localCandidate } from './paths.js';
import { compareFields, showDataFields } from './showData.js';
import { todayIn } from './dates.js';
import { groupLabel, groupLetter } from './groupNames.js';
import { currentStage } from './workbookSheets.js';
import { getOverrides, inputKey, isTitleInput, withOverrides } from './fieldOverrides.js';
import { TickerLangs } from './tickerLangs.js';
import { findInput, hasOverallLine, lineCalls, parseVmixXml, resultFieldsFor, titleFieldMatcher, vmixUrl } from './vmixResults.js';
import { lineupFlag } from './compareImages.js';
/**
 * Show control: every graphic of the broadcast as one entry of a registry (vMix input names, overlay channel),
 * driven from two Stream Decks through Companion. Each key calls its place (/api/show/key/<page>/<row>/<col>, which runs
 * the action the key has there now; older presets /api/show/do?a=<action>); the dashboard fills the
 * title through the vMix Web API, brings it in on its overlay channel and keeps the rules:
 *  - every graphic on OV1 (one replaces the other), only the break scene on OV4
 *  - a board coming in takes the break scene off; the break scene takes OV1 off
 *  - UNDO puts every overlay back as it was before the last action; ALL OUT takes everything out with its
 *    animation; the last key of the bottom row is the ATEM downstream key (DSK), no PANIC key
 * State (what is on air) is always read from vMix, never remembered from key presses.
 */
/** The lineup lower third's order: from the bow to the stern. */
export const LINEUP_LT_ORDER = BOW_TO_STERN;
/** The bottom line of the qualified team lower third (exactly as written, capitals). */
export const QUALIFIED_TEXT = 'QUALIFIED FOR THE FINAL SERIES';
/**
 * The other inputs showing the same title: one of the same name, or its name followed by Virtual, Copy or a number
 * (ssl_schedule - Virtual, ssl_schedule (2)); ssl_results_group_4 is not a copy of ssl_results_group.
 */
export function copiesOf(input, inputs) {
    const base = inputKey(input.title);
    if (!base)
        return [];
    const esc = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^(?:${esc}|(?:virtual|copy)\\W*${esc})(?:[\\s(\\-–]+(?:virtual|copy|\\d+)\\)?)*$`, 'i');
    return inputs.filter((i) => i !== input && i.number !== input.number && re.test(inputKey(i.title)));
}
/** Default registry. `inputs` are tried in order; `{n}` is the number of teams of the race (3/4), `{crew}` the crew size. */
export const DEFAULT_GRAPHICS = [
    { id: 'welcome', label: 'Welcome', kind: 'board', overlay: 1, inputs: ['ssl_welcome'] },
    { id: 'schedule', label: 'Day schedule', kind: 'board', overlay: 1, inputs: ['ssl_schedule'] },
    { id: 'matchboard', label: 'Matchboard', kind: 'board', overlay: 1, inputs: ['ssl_matchboard'] },
    { id: 'matchboard-final', label: 'Matchboard (Final Series)', kind: 'board', overlay: 1, inputs: ['ssl_matchboard_final'] },
    { id: 'results', label: 'Group results', kind: 'board', overlay: 1, inputs: ['ssl_results_group_{n}', 'ssl_results_group'] },
    { id: 'compare', label: 'Team comparison', kind: 'board', overlay: 1, inputs: ['ssl_compare_{n}', 'ssl_compare'] },
    { id: 'lineup', label: 'Team lineup', kind: 'board', overlay: 1, inputs: ['ssl_lineup_{crew}', 'ssl_lineup'] },
    { id: 'course', label: 'Race course', kind: 'board', overlay: 1, inputs: ['ssl_course'] },
    { id: 'officials', label: 'Race officials', kind: 'board', overlay: 1, inputs: ['ssl_officials'] },
    { id: 'weather', label: 'Weather', kind: 'board', overlay: 1, inputs: ['ssl_weather'] },
    { id: 'teamq', label: 'Team LT qualified', kind: 'lt', overlay: 1, inputs: ['ssl_lt_team_q'] },
    { id: 'comm', label: 'Commentator LT', kind: 'lt', overlay: 1, inputs: ['ssl_lt_comm_photo', 'ssl_lt_comm_nophoto'] },
    { id: 'lineup5', label: 'Lineup LT (9 sailors, 5 + 4)', kind: 'lt', overlay: 1, inputs: ['ssl_lt_lineup5'] },
    { id: 'bug', label: 'Announcement bug', kind: 'bug', overlay: 1, inputs: ['ssl_bug'], aliases: ['Announcement_bug', 'Announcement_bug_flag'] },
    // the ticker on its own overlay channel (the break scene's ticker channel), so it stays on under boards and lower thirds
    { id: 'ticker', label: 'Ticker', kind: 'bug', overlay: 1, inputs: ['ssl_ticker'] },
    // the second ticker, at the top of the screen: its versions in General graphics → Top ticker, its own channel
    { id: 'tickertop', label: 'Top ticker', kind: 'bug', overlay: 2, inputs: ['ssl_ticker_top'] },
    { id: 'socials', label: 'Socials', kind: 'bug', overlay: 1, inputs: ['ssl_socials'] },
    { id: 'sponsors', label: 'Event sponsors bar', kind: 'bug', overlay: 1, inputs: ['ssl_sponsors'] },
    // no input of its own: the L-bar, the ticker and the boards each on an overlay channel of their own (2, 3, 4)
    { id: 'break', label: 'Break scene (L-bar + ticker + boards)', kind: 'scene', overlay: 4, inputs: [] },
    { id: 'lbar', label: 'L-bar', kind: 'scene', overlay: 1, inputs: ['ssl_lbar'], aliases: ['L-bars', 'L-bar', 'Lbar'] },
    // the second L-bar (ranking): a key of its own, never part of the break scene
    { id: 'lbar2', label: 'L-bar ranking', kind: 'scene', overlay: 1, inputs: ['ssl_bar_2'] },
    // the rolling titles (credits) on overlay channel 8, on and off by the TITLES key (AFTER / BREAK)
    { id: 'titles', label: 'Rolling titles', kind: 'bug', overlay: 8, inputs: ['Rolling_Titles'] },
    // the CB Vela film (BEFORE): from its start on overlay channel 7, again = out
    { id: 'cbvela', label: 'CB Vela', kind: 'bug', overlay: 7, inputs: ['CBVela'] },
    // the Race Committee graphic (a video with alpha, its voice waves moving): on every page but TEAMS, over the DSK key
    { id: 'racecommittee', label: 'Race Committee', kind: 'bug', overlay: 1, inputs: ['ssl_race_committee', 'race_committee', 'Race Committee'], aliases: ['Race Committee audio 1920x1080 (alpha)', 'Race Committee audio 1920x1080 (alpha).mov', 'Race Committee audio', 'race-committee_audio', 'RaceCommittee'] },
    // TRACKING GFX (GeoRacing): kept current every second by the tracking engine, on their own overlay channel
    // (tracking.config → layer, default 7) so boards and lower thirds on channel 1 never take them off
    { id: 'trk_countdown', label: 'Tracking: start counter', kind: 'bug', overlay: 7, inputs: ['ssl_trk_countdown'] },
    { id: 'trk_clock', label: 'Tracking: race clock', kind: 'bug', overlay: 8, inputs: ['ssl_trk_clock'] },
    { id: 'trk_leader', label: 'Tracking: distance to leader', kind: 'bug', overlay: 7, inputs: ['ssl_trk_leader'] },
    { id: 'trk_points', label: 'Tracking: distance + projected points', kind: 'bug', overlay: 7, inputs: ['ssl_trk_leader_points'] },
    { id: 'trk_names', label: 'Tracking: names → distance', kind: 'bug', overlay: 7, inputs: ['ssl_trk_leader_names'] },
    { id: 'trk_projected', label: 'Tracking: group projected', kind: 'bug', overlay: 7, inputs: ['ssl_trk_projected'] },
    { id: 'trk_progress', label: 'Tracking: race progress', kind: 'bug', overlay: 7, inputs: ['ssl_trk_progress'] },
    { id: 'trk_h2h', label: 'Tracking: head to head', kind: 'bug', overlay: 2, inputs: ['ssl_trk_h2h'] },
    { id: 'trk_stats', label: 'Tracking: race stats', kind: 'bug', overlay: 7, inputs: ['ssl_trk_stats'] },
    { id: 'trk_chart', label: 'Tracking: position chart', kind: 'bug', overlay: 7, inputs: ['ssl_trk_chart'] },
    { id: 'trk_finish', label: 'Tracking: result + points', kind: 'bug', overlay: 7, inputs: ['ssl_trk_finish'] },
    { id: 'trk_marks', label: 'Tracking: timing at marks', kind: 'bug', overlay: 7, inputs: ['ssl_trk_marks'] },
    { id: 'trk_marks_points', label: 'Tracking: timing at mark + projected points', kind: 'bug', overlay: 7, inputs: ['ssl_trk_marks_points'] },
    { id: 'trk_points_q', label: 'Tracking: points + qualified (SF)', kind: 'bug', overlay: 7, inputs: ['ssl_trk_points_qualified'] },
    { id: 'trk_results', label: 'Tracking: detailed results', kind: 'bug', overlay: 7, inputs: ['ssl_trk_results'] },
];
/** Actions of keys taken off the decks: a key edit that set one is left out (the key keeps its built-in action). */
const REMOVED_ACTIONS = new Set(['show:lcrinfo', 'panic']);
export const showConfigSchema = z.object({
    /** input names per graphic id (comma separated alternatives), overriding the defaults */
    inputs: z.record(z.string(), z.string()).default({}),
    /** the overlay channel per graphic id, set in the Graphics editor (the tracking titles keep TRACKING GFX's) */
    overlays: z.record(z.string(), z.number().int().min(1).max(8)).default({}),
    /** the fleet (group) racing now: its teams are teams 1–4 on the keys, in fleet order */
    fleetId: z.string().default(''),
    /** the race of that group whose times at the marks the Race results board shows */
    race: z.number().int().min(1).max(12).default(1),
    /** fleets shown in turn in the break scene (empty: every fleet of the race's set) */
    breakFleets: z.array(z.string()).default([]),
    /** the day schedule is one of the boards of the break scene (off: it starts with the first group's results) */
    breakSchedule: z.boolean().default(true),
    /** the break scene's overlay channels: L-bar, ticker, and the board that switches (day schedule / group results) */
    breakLbarLayer: z.number().int().min(2).max(4).default(2),
    breakTickerLayer: z.number().int().min(2).max(4).default(3),
    breakBoardLayer: z.number().int().min(2).max(4).default(4),
    /** the top ticker's overlay channel (TOP TICKER ON/OFF); the bottom ticker on its own is on channel 1 */
    tickerTopLayer: z.number().int().min(1).max(4).default(2),
    /** the board in the break scene switches by itself (day schedule, then each group's results) */
    breakAuto: z.boolean().default(true),
    rotateSeconds: z.number().int().min(4).max(120).default(30),
    /** ms the board's out animation takes before the next board goes in on the break scene */
    breakOutMs: z.number().int().min(0).max(5000).default(1500),
    /** ms the comparison's flag fade-out takes (FLAG ⇄ EMBLEM on air): the other flags change after it */
    flagChangeMs: z.number().int().min(0).max(3000).default(500),
    /** s between the two looks of an L-bar title with a Swap picture (L-bar_switch.gtzip) while it is on air; 0 = off */
    lbarSwapSeconds: z.number().int().min(0).max(300).default(8),
    /** a vMix Mix (2–16) with the break scene without the ticker, all the time (for the ATEM): 0 = off */
    breakMix: z.number().int().min(0).max(16).default(0),
    /** its overlay channels (shown on that Mix only): the copies of the boards in turn, and the copy of the L-bar */
    mixBoardLayer: z.number().int().min(5).max(8).default(6),
    mixLbarLayer: z.number().int().min(0).max(8).default(5),
    /** vMix numbers Mix in shortcuts from 1 (1 = the main output, 2 = Mix 2); on = from 0, as a fallback */
    mixZeroBased: z.boolean().default(true),
    /** the loop on the Mix on (MIX LOOP key / Show control); off: its channels go out and stay out */
    mixLoopOn: z.boolean().default(true),
    /** the Mix loop's boards, as the break scene's: the day schedule, and these groups (empty: those of the break scene) */
    mixSchedule: z.boolean().default(true),
    mixFleets: z.array(z.string()).default([]),
    /** 2: the switch time went from 12 to 30 s (an old 12 becomes 30 once) */
    cfgVersion: z.number().int().default(5),
    /** ticker versions (Tickers in General graphics) for the break before the next race (D) and at the end (E) */
    tickerNext: z.string().default(''),
    tickerEnd: z.string().default(''),
    /** the defending champions: their own key (CHAMPIONS) on their team page, the team lower third with this line */
    championsTeam: z.string().default('HUN'),
    championsText: z.string().default('DEFENDING CHAMPIONS - SSL GOLD CUP 2023'),
    /** Companion pages: deck 1 (program) base, deck 2 (race) base, the shared fallback page */
    deck1Page: z.number().int().min(1).max(99).default(1),
    deck2Page: z.number().int().min(1).max(99).default(11),
    fallbackPage: z.number().int().min(1).max(99).default(20),
    /** vMix address as Companion reaches it, for the fallback page (default: the dashboard's vMix address) */
    vmixForCompanion: z.string().default(''),
    /** write key texts and colours into Companion (HTTP remote control) */
    labels: z.boolean().default(true),
    /** places on the lineup lower third, in this order: the first 5, then the rest on the second press */
    /** Stream Deck key edits by place ("<page name>/<row>/<col>"): another action ('' = empty key), own text ({auto} = the live text), key and text colour */
    keys: z.record(z.string(), z.object({ action: z.string().optional(), text: z.string().optional(), bg: z.string().optional(), fg: z.string().optional() })).default({}),
    /** key colour per kind of key (board, lt, bug, …), overriding the built-in palette */
    kindColours: z.record(z.string(), z.string()).default({}),
    lineup5: z.array(z.string()).default(['Tactician', 'Helm', 'Main', 'Trimmer1', 'Trimmer', 'Grinder', 'Pit', 'Midbow', 'Bow']),
});
const CFG = 'show.config';
const STATE = 'show.state';
export function getShowConfig(db) {
    let raw = {};
    try {
        raw = JSON.parse(getSetting(db, CFG) || '{}');
    }
    catch { /* defaults */ }
    const r = (raw && typeof raw === 'object' ? raw : {});
    if (!r.cfgVersion && r.rotateSeconds === 12)
        r.rotateSeconds = 30;
    // 3: the break scene uses overlay channels 2, 3, 4 (no ssl_break input): layer numbers saved before become those
    if (Number(r.cfgVersion ?? 0) < 3) {
        r.breakLbarLayer = 2;
        r.breakTickerLayer = 3;
        r.breakBoardLayer = 4;
    }
    // 4: the results' out animation takes up to 1.2 s, so the next board waits 1.5 s (an old 1000 ms becomes 1500)
    if (Number(r.cfgVersion ?? 0) < 4 && (r.breakOutMs === undefined || r.breakOutMs === 1000))
        r.breakOutMs = 1500;
    // 5: vMix takes the Mix counted from 0 (Mix=1 is Mix 2), as checked on the show's vMix
    if (Number(r.cfgVersion ?? 0) < 5)
        r.mixZeroBased = true;
    return showConfigSchema.parse(r);
}
export function setShowConfig(db, patch) {
    const next = showConfigSchema.parse({ ...getShowConfig(db), ...patch });
    setSetting(db, CFG, JSON.stringify(next));
    return next;
}
const EMPTY_STATE = { tickerMode: 'next', boat: 1, photo: 'auto', rotating: false, slide: 0, armedPanic: 0, undo: [], last: null, bug: '', bugId: '', tickerId: '', tickerTopId: '', lineupPart: 0, lineupTeam: '', compareMark: 'flag' };
export function getShowState(db) {
    try {
        return { ...EMPTY_STATE, ...JSON.parse(getSetting(db, STATE) || '{}') };
    }
    catch {
        return { ...EMPTY_STATE };
    }
}
const saveShowState = (db, s) => setSetting(db, STATE, JSON.stringify(s));
const img = (a) => (a ? a.vmixPath ?? a.storedPath ?? a.enteredPath ?? '' : '');
const SWAP_FIELD = 'Swap.Source';
const BASE_FIELD = 'L-bar.Source';
export const overlayOf = (xml, n) => xml.match(new RegExp(`<overlay number="${n}"[^>]*>(\\d+)</overlay>`))?.[1] ?? '';
const k = (action, text, kind) => ({ action, text, kind });
const row8 = (...keys) => Array.from({ length: 8 }, (_, i) => keys[i] ?? null);
/**
 * Page numbers of the Companion preset (one file with every page): deck 1 starts on page 1, deck 2 on page 3, the
 * fallback page is 8 and every place of the stage's groups has a page of its own from 9 on (its team's lower thirds,
 * its sailors' names on the keys). 16 team pages are always kept (9–24), so COMPARE (25) and PEOPLE (26) stay where
 * they are while the groups fill up; only a stage with more than 16 places moves them.
 */
/** vMix calls sent at once when a title takes many fields. */
const SET_BATCH = 8;
/** A leaderboard's swap copies (build_tracking.py swap_sets): [copy, the row's own field, row number] for each field
 * X…, U…, D… of the title whose row field is there too (e.g. XCODE 2.Text of CODE 2.Text). */
export function swapCopies(input) {
    if (!input.fields.some((f) => f.toLowerCase() === 'swap3.text'))
        return [];
    const names = new Set(input.fields);
    const out = [];
    for (const f of input.fields) {
        const m = f.match(/^[XUD](.+ ([1-4])\.(?:Text|Source))$/);
        if (m && names.has(m[1]))
            out.push([f, m[1], Number(m[2])]);
    }
    return out;
}
export const PRESET_PAGES = { deck1: 1, deck2: 3, tracking: 7, fallback: 8, teams: 9, teamPages: 16 };
/** The team a page's keys act on: its code, or @<place> while the place is empty (a key press then says so). */
const teamArg = (t) => t.code || `@${t.place ?? ''}`;
const pageName = (t) => t.code || t.place || '—';
/** A group's key for its own inputs and keys: H, I…; the Last Chance Race is LCR (ssl_results_LCR, ssl_compare_LCR), the Qualification Race QR (ssl_compare_QR). */
export const compareKey = (name) => (/last\s*chance|\blcr\b/i.test(name) ? 'LCR' : /qualification\s*race|\bqr\b/i.test(name) ? 'QR' : groupLetter(name).replace(/[^A-Za-z0-9]+/g, '').toUpperCase());
export const compareInput = (key) => `ssl_compare_${key}`;
/** A group's own Group results input (ssl_results_H…); without one, the shared results title takes the group's data. */
export const resultsInput = (key) => `ssl_results_${key}`;
export function deckPages(cfg, teams = [], groups = [], resultGroups = groups) {
    return applyKeyEdits(cfg, defaultDeckPages(cfg, teams, groups, resultGroups).map((p) => withRaceCommittee(p.name === 'PEOPLE' ? keptPeople(p) : p)));
}
export const RACE_COMMITTEE_KEY = 'show:racecommittee';
/** The Race Committee key straight over the downstream key (DSK) on every page but TEAMS (TEAMS 2…). */
function withRaceCommittee(p) {
    if (/^TEAMS\b/.test(p.name))
        return p;
    const dsk = p.name === 'PEOPLE' ? PEOPLE_DSK_AT : dskPlace((r, c) => !!p.keys[r]?.[c]);
    if (!dsk || dsk[0] < 1)
        return p;
    const [r, c] = [dsk[0] - 1, dsk[1]];
    return { ...p, keys: p.keys.map((row, i) => (i === r ? row.map((key, j) => (j === c ? k(RACE_COMMITTEE_KEY, 'RACE\\nCOMMITTEE', 'bug') : key)) : row)) };
}
/**
 * The PEOPLE page as the producer set it up in Companion: its own keys win (dashboard keys show here as they are,
 * vMix / ATEM keys only in Companion), the person keys it took away stay away; new keys only in its free places.
 */
function keptPeople(p) {
    return { ...p, keys: p.keys.map((row, r) => row.map((key, c) => {
            if (KEPT_PEOPLE_PLACES.has(`${r}/${c}`)) {
                const a = keptPeopleAction(r, c);
                if (key?.action.startsWith('nav:'))
                    return key;
                if (!a || a === 'undo' || a === 'panic')
                    return null;
                return key?.action === a ? key : (a.startsWith('person:') ? k(a, '—', 'bug') : { action: a, text: a.toUpperCase(), kind: 'mode' });
            }
            return key && /^person:/.test(key.action) ? null : key;
        })) };
}
function defaultDeckPages(cfg0, teams = [], groups = [], resultGroups = groups) {
    const comparePage = PRESET_PAGES.teams + Math.max(PRESET_PAGES.teamPages, teams.length);
    const cfg = { ...cfg0, deck1Page: PRESET_PAGES.deck1, deck2Page: PRESET_PAGES.deck2, fallbackPage: PRESET_PAGES.fallback };
    const p1 = cfg.deck1Page, p2 = cfg.deck2Page;
    // TEAMS: 16 teams a page in group order (groups of 4: A and B on the top row, C and D below), each key opens the
    // team's page; more teams go on TEAMS 2… after COMPARE
    const teamsPages = Math.max(1, Math.ceil(teams.length / TEAMS_PER_PAGE));
    const teamsPage = (n) => (n === 0 ? p2 : comparePage + n);
    const peoplePage = comparePage + teamsPages;
    const teamsName = (n) => (n ? `TEAMS ${n + 1}` : 'TEAMS');
    // each deck's pages: the bottom row of a page goes straight to every other page of its deck (HOME first), then FALLBACK
    const deck1 = [[p1, 'BEFORE'], [p1 + 1, 'AFTER /\\nBREAK'], [comparePage, 'RESULTS /\\nCOMPARE'], [PRESET_PAGES.tracking, 'TRACKING']];
    const deck2 = [[p2, 'TEAMS'], ...Array.from({ length: teamsPages - 1 }, (_, n) => [teamsPage(n + 1), teamsName(n + 1)]),
        [p2 + 1, 'BUGS\\nOFTEN'], [p2 + 2, 'BUGS\\nRARE'], [p2 + 3, 'TICKERS'], [peoplePage, 'PEOPLE']];
    const nav = (self) => {
        const deck = deck1.some(([pg]) => pg === self) ? deck1 : deck2, home = deck[0][0];
        const keys = [...(self === home ? [] : [k(`nav:${home}`, 'HOME', 'nav')]), ...deck.filter(([pg]) => pg !== self && pg !== home).map(([pg, name]) => k(`nav:${pg}`, name, 'nav'))].slice(0, 5);
        return navRow(...keys, ...Array(5 - keys.length).fill(null), k(`nav:${cfg.fallbackPage}`, 'FALL-\\nBACK', 'nav'));
    };
    const teamsPageOf = (n) => ({
        deck: 2, name: teamsName(n), page: teamsPage(n), keys: [
            // groups A and B on the top row, a row free, groups C and D on the third (places in group order)
            ...[0, null, 1].map((r) => r === null ? row8() : row8(...Array.from({ length: 8 }, (_, c) => {
                const i = n * TEAMS_PER_PAGE + r * 8 + c, t = teams[i];
                if (!t)
                    return null;
                // an empty place: its name (A1) and what the group says goes there, until a team is put there
                if (!t.code)
                    return k(`nav:${PRESET_PAGES.teams + i}`, `${t.place}\\n${(t.placeholder || 'TBD').toUpperCase().slice(0, 12)}`, 'team');
                return { ...k(`nav:${PRESET_PAGES.teams + i}`, `${t.code}\\n${t.name.toUpperCase().slice(0, 12)}`, 'team'), team: t.code };
            }))),
            nav(teamsPage(n)),
        ],
    });
    return [
        {
            // before the race: boards and the studio lower thirds (each graphic once; OUT, UNDO… on the bottom row of every page)
            deck: 1, name: 'A BEFORE', page: p1, keys: [
                row8(k('show:welcome', 'WELCOME', 'board'), k('show:matchboard', 'MATCH-\\nBOARD', 'board'), k('show:schedule', 'DAY\\nSCHEDULE', 'board'), k('show:course', 'RACE\\nCOURSE', 'board'), k('show:officials', 'OFFICIALS', 'board'), k('show:weather', 'WEATHER', 'board'), k('show:socials', 'SOCIALS', 'bug'), k('show:matchboard-final', 'FINAL\\nSERIES', 'board')),
                row8(k('show:cbvela', 'CB VELA', 'scene')),
                // REFRESH PNG: every picture from the dashboard into vMix again (a PNG remade in the PNG generator)
                row8(k('refreshpng', 'REFRESH\\nPNG', 'mode')),
                nav(p1),
            ],
        },
        {
            deck: 1, name: 'C-E AFTER / BREAK', page: p1 + 1, keys: [
                // the groups' results (Provisional overall) are on COMPARE, under each group's comparison
                row8(k('show:socials', 'SOCIALS', 'bug'), k('show:lbar', 'L-BAR', 'scene'), k('show:lbar2', 'L-BAR\\nRANKING', 'scene'), k('show:sponsors', 'SPONSORS\\nBAR', 'bug'), 
                // top right: the tickers on their own, on and off without the break scene (ssl_ticker on the break scene's
                // ticker channel, ssl_ticker_top)
                k('show:titles', 'TITLES', 'scene'), null, k('show:ticker', 'TICKER\\nON / OFF', 'bug'), k('show:tickertop', 'TOP TICKER\\nON / OFF', 'bug')),
                row8(k('show:break', 'BREAK\\nSCENE', 'scene'), k('breakout', 'BREAK\\nOUT', 'scene'), k('rotate', 'AUTO\\nSWITCH', 'scene'), k('nextslide', 'NEXT\\nSLIDE', 'scene'), 
                // the clean break loop on the Mix (for the ATEM): its switching on / off, the next board at once
                k('mixloop', 'MIX LOOP\\nON / OFF', 'scene'), k('mixnext', 'MIX\\nNEXT', 'scene')),
                // a key per ticker (Tickers in General graphics, by position): the ticker of the break scene; a new ticker is on the next key at once
                row8(...Array.from({ length: 8 }, (_, n) => k(`breakticker:${n + 1}`, '—', 'scene'))),
                nav(p1 + 1),
            ],
        },
        teamsPageOf(0),
        // every announcement and every ticker on a key of its own, by position: a version added in General graphics is
        // on the next free key at once (Companion keys too, they call the position)
        slotPage(p2 + 1, 'BUGS OFTEN', (n) => `bug:o${n}`, 3, nav(p2 + 1)),
        slotPage(p2 + 2, 'BUGS RARE', (n) => `bug:r${n}`, 3, nav(p2 + 2)),
        // the ticker input: its versions (two rows); the top ticker's versions on the row under them
        slotPage(p2 + 3, 'TICKERS', (n) => `ticker:${n}`, 2, nav(p2 + 3), row8(...Array.from({ length: 8 }, (_, n) => k(`tickertop:${n + 1}`, '—', 'bug')))),
        ...teams.map((t, i) => teamPage(t, i, teams, teamsPage(Math.floor(i / TEAMS_PER_PAGE)), cfg.championsTeam)),
        // Team comparison of each group of the stage, each in its own vMix input (after the team pages)
        {
            deck: 1, name: COMPARE_PAGE, page: comparePage, keys: [
                // the comparison of each group of the stage picked at the top
                row8(...groups.slice(0, 8).map((g) => k(`compare:${g.key}`, `COMPARE\\n${g.label}`, 'board'))),
                // under it, each group's Provisional overall (its own results input ssl_results_<KEY>)
                row8(...resultGroups.slice(0, 8).map((g) => k(`results:${g.key}`, `RESULTS\\n${g.label.toUpperCase().slice(0, 12)}`, 'board'))),
                row8(k('comparemark', 'COMPARE:\\nFLAG ⇄ EMBLEM', 'mode')),
                nav(comparePage),
            ],
        },
        ...Array.from({ length: teamsPages - 1 }, (_, n) => teamsPageOf(n + 1)),
        // everyone in People (General graphics) on a key of their own, by position: a person added is on the next free key
        slotPage(peoplePage, 'PEOPLE', (n) => `person:${n}`, 3, withPhoto(nav(peoplePage))),
        {
            // TRACKING GFX during the race, in the order of the show: start counter, then the clock (its own channel, stays
            // on), the leaderboard, projected points, timing at each mark, the leaderboard again… results at the finish
            deck: 1, name: 'TRACKING', page: PRESET_PAGES.tracking, keys: [
                row8(k('show:trk_countdown', 'START\\nCOUNTER', 'bug'), k('show:trk_clock', 'RACE\\nCLOCK', 'bug'), k('show:trk_leader', 'LEADER-\\nBOARD', 'bug'), k('show:trk_points', '+ POINTS', 'bug'), k('show:trk_points_q', 'POINTS +\\nQUALIFIED', 'bug'), k('show:trk_marks', 'TIMING\\nAT MARK', 'bug'), 
                // timing at mark with each boat's projected points beside it, and the group's projected standing (Adam, 10 Dec)
                k('show:trk_marks_points', 'TIMING +\\nPOINTS', 'bug'), k('show:trk_projected', 'GROUP\\nPROJECTED', 'bug')),
                // the leaderboard with full names (the second key rolls them up into codes + distances and back) and race
                // progress on the left; the large boards at the finish pushed to the right (Adam, 10 Dec)
                row8(k('show:trk_names', 'NAMES\\nBOARD', 'bug'), k('trknames:flip', 'NAMES ⇄\\nMETRES', 'bug'), k('show:trk_progress', 'RACE\\nPROGRESS', 'bug'), 
                // knockout races (Adam, 12 Dec): the FINALIST tabs out of the boards on air and back
                k('trkfinal:flip', 'FINALIST\\nLABEL', 'bug'), k('show:trk_finish', 'RESULT +\\nPOINTS', 'board'), k('show:trk_results', 'DETAILED\\nRESULTS', 'board'), k('show:trk_chart', 'POSITION\\nCHART', 'board'), k('show:trk_stats', 'RACE\\nSTATS', 'board')),
                // head to head (its own channel): on and off, or straight to a pair of places
                row8(k('show:trk_h2h', 'HEAD TO\\nHEAD', 'lt'), k('trkh2h:1-2', 'H2H\\n1 v 2', 'lt'), k('trkh2h:2-3', 'H2H\\n2 v 3', 'lt'), k('trkh2h:3-4', 'H2H\\n3 v 4', 'lt'), k('trkh2h:1-4', 'H2H\\n1 v 4', 'lt'), 
                // every graphic of the top left corner out (Adam, 9 Dec), right above TRACKING OUT
                // the finals (Adam, 13 Dec): gold, silver, bronze on the first three places
                k('trkmedal:flip', 'MEDALS', 'bug'), k('trktlout', 'TOP LEFT\\nOFF', 'safety')),
                trackingNavRow(nav(PRESET_PAGES.tracking)),
            ],
        },
    ];
}
/** the graphics of the top left corner (TOP LEFT OFF): the small tracking boards */
const TOP_LEFT = ['trk_leader', 'trk_names', 'trk_points', 'trk_projected', 'trk_marks', 'trk_marks_points', 'trk_points_q'];
const TEAMS_PER_PAGE = 16;
/** The bottom row of every page: its way around, then OUT (OV1) and ALL OUT; the ATEM downstream key (DSK) in the last place. */
// no UNDO key (the producer's ask); its place takes the ATEM downstream key in Companion where 2/7 is taken
const navRow = (...keys) => row8(...Array.from({ length: 6 }, (_, i) => keys[i] ?? null), k('allout', 'ALL GFX\\nOUT', 'safety'), null);
/** The TRACKING page's nav row: TRACKING OUT (every tracking graphic out) where the other pages have ALL GFX OUT. */
const trackingNavRow = (row) => row.map((x) => (x?.action === 'allout' ? k('trkout', 'TRACKING\\nOUT', 'safety') : x));
/** The nav row with PHOTO AUTO / ON / OFF in its free place (team pages, PEOPLE). */
const withPhoto = (row) => row.map((x, i) => (i === 4 ? k('photo', 'PHOTO\\nMODE', 'mode') : x));
/**
 * A team's page on deck 2: its lower thirds (TEAM LT, QUALIFIED, LINEUP LT) and line-up board, its places (sailor's
 * name on the key), ◀ ▶ to the next team. An empty place of a group has the same keys, named by the place (A1).
 */
function teamPage(t, i, teams, teamsPage, champions = '') {
    const page = PRESET_PAGES.teams + i;
    // the other teams of its group (the place's letter: A1–A4), else of its four in the list
    const group = (x, n) => (x.place ?? '').replace(/\d+$/, '') || `#${Math.floor(n / 4)}`;
    const peers = teams.filter((x, n) => n !== i && group(x, n) === group(t, i)).slice(0, 3);
    const arg = teamArg(t), label = pageName(t);
    const tk = (action, text, kind) => (t.code ? { ...k(action, text, kind), team: t.code } : k(action, text, kind));
    const places = t.crew.slice(0, 16).map((c) => tk(`sailorof:${arg}/${c.slot}`, `${c.label.toUpperCase()}\\n${c.name ? `${c.number ? `#${c.number} ` : ''}${c.name.toUpperCase()}`.slice(0, 14) : '—'}`, 'sailor'));
    return {
        deck: 2, name: label, page, keys: [
            row8(tk(`qualified:${arg}`, `QUALIFIED\\n${label}`, 'lt'), tk(`lineup:${arg}`, `LINEUP\\n${label}`, 'board'), tk(`lult:${arg}`, `LINEUP LT\\n${label}`, 'lt'), k('lultswap', 'LINEUP LT\\n5 ⇄ 4', 'lt'), tk(`teamlt:${arg}`, `TEAM LT\\n${label}`, 'lt'), 
            // the defending champions: the team lower third with their title line
            t.code && champions && t.code.toUpperCase() === champions.trim().toUpperCase() ? tk(`champions:${arg}`, `CHAMPIONS\\n${label}`, 'lt') : null, null, k('next', 'NEXT\\nRESULT', 'lt')),
            row8(...places.slice(0, 8)),
            row8(...places.slice(8, 16)),
            // HOME (TEAMS), then straight to the other teams of its group
            withPhoto(navRow(k(`nav:${PRESET_PAGES.deck2}`, 'HOME', 'nav'), ...peers.map((o) => (o.code ? { ...k(`nav:${PRESET_PAGES.teams + teams.indexOf(o)}`, pageName(o), 'nav'), team: o.code } : k(`nav:${PRESET_PAGES.teams + teams.indexOf(o)}`, pageName(o), 'nav'))))),
        ],
    };
}
/** Keys of a page of versions (announcements, tickers, people): `rows` rows of 8, action of the nth; `extra` fills the rest. */
function slotPage(page, name, action, rows, navRow, ...extra) {
    const slots = Array.from({ length: rows }, (_, r) => row8(...Array.from({ length: 8 }, (_, c) => k(action(r * 8 + c + 1), '—', 'bug'))));
    const rest = [...extra, row8(), row8(), row8()].slice(0, 3 - rows);
    return { deck: 2, name, page, keys: [...slots, ...rest, navRow] };
}
export const KEY_COLOURS = { board: '#1e3a8a', lt: '#166534', bug: '#a16207', scene: '#0f766e', team: '#1e3a5f', sailor: '#27303f', nav: '#3f3f46', safety: '#7c2d12', mode: '#4c1d95' };
const SPECIAL_BG = { undo: '#6b21a8', allout: '#c2410c', panic: '#991b1b' };
/** The colour a key has when nothing is on air: its own, else its kind's. */
export const keyBg = (cfg, key) => key.bg || cfg.kindColours[key.kind] || SPECIAL_BG[key.action] || KEY_COLOURS[key.kind] || '#3f3f46';
/** Every action a key can have, with the text and kind a key with that action gets by default. */
export function keyActions(cfg) {
    const out = new Map();
    for (const p of defaultDeckPages(cfg))
        for (const row of p.keys)
            for (const key of row)
                if (key && !out.has(key.action))
                    out.set(key.action, { action: key.action, text: key.text, kind: key.kind });
    for (const g of DEFAULT_GRAPHICS)
        if (!out.has(`show:${g.id}`))
            out.set(`show:${g.id}`, { action: `show:${g.id}`, text: g.label.toUpperCase(), kind: g.kind });
    return [...out.values()];
}
/** The page with each group's results and Team comparison. */
export const COMPARE_PAGE = 'RESULTS/COMPARE';
function applyKeyEdits(cfg, pages) {
    if (!Object.keys(cfg.keys).length)
        return pages;
    const actions = new Map(keyActions(cfg).map((a) => [a.action, a]));
    return pages.map((p) => ({
        ...p,
        keys: p.keys.map((row, r) => row.map((key, c) => {
            // the page was called COMPARE before 1.0.199
            const o = cfg.keys[`${p.name}/${r}/${c}`] ?? (p.name === COMPARE_PAGE ? cfg.keys[`COMPARE/${r}/${c}`] : undefined);
            if (!o || REMOVED_ACTIONS.has(o.action ?? ''))
                return key;
            let next = key;
            if (o.action !== undefined) {
                if (!o.action)
                    return null;
                const a = actions.get(o.action);
                next = a ? { ...a } : { action: o.action, text: o.action.toUpperCase(), kind: 'mode' };
            }
            if (!next)
                return null;
            return { ...next, ...(o.text ? { custom: o.text } : {}), ...(o.bg ? { bg: o.bg } : {}), ...(o.fg ? { fg: o.fg } : {}) };
        })),
    }));
}
export class Show {
    ctx;
    lt;
    fetcher;
    log;
    timer = null;
    rotation = null;
    /** a board of the break scene is switching (its data must not be overwritten meanwhile) */
    switching = false;
    labels = new Map();
    /** line-up titles whose BG holds a team's partners panel (the next team without sponsors gets the plain one) */
    partnersShown = new Set();
    /** vMix's inputs as last read (the COMPARE keys follow the Team comparison inputs there). */
    lastInputs = [];
    /**
     * Data the keys read, kept for a second: one view or Companion refresh looks at 200 keys, and each team / sailor /
     * announcement key would read the group, the teams and their pictures again (seconds of a busy server on a big
     * event). A key press or any change made in the dashboard clears it (invalidate).
     */
    memo = new Map();
    cached(key, fn) {
        const m = this.memo.get(key);
        if (m && Date.now() - m.at < 1000)
            return m.v;
        const v = fn();
        this.memo.set(key, { at: Date.now(), v });
        return v;
    }
    invalidate() { this.memo.clear(); }
    constructor(ctx, lt, fetcher = fetch, log = () => { }) {
        this.ctx = ctx;
        this.lt = lt;
        this.fetcher = fetcher;
        this.log = log;
    }
    // ---------- TRACKING GFX (services/tracking/engine.ts) ----------
    /** the tracking titles' overlay channel (tracking.config → layer) */
    get trackingLayer() {
        try {
            return Math.min(8, Math.max(1, Number(JSON.parse(getSetting(this.ctx.db, 'tracking.config') || '{}').layer) || 7));
        }
        catch {
            return 7;
        }
    }
    /** the race clock's own channel (tracking.config → clockLayer): it stays on while the boards change on `layer` */
    get trackingClockLayer() {
        try {
            return Math.min(8, Math.max(1, Number(JSON.parse(getSetting(this.ctx.db, 'tracking.config') || '{}').clockLayer) || 8));
        }
        catch {
            return 8;
        }
    }
    /** the head-to-head lower third's channel (tracking.config → h2hLayer): on air with the clock and a board */
    get trackingH2hLayer() {
        try {
            return Math.min(8, Math.max(1, Number(JSON.parse(getSetting(this.ctx.db, 'tracking.config') || '{}').h2hLayer) || 2));
        }
        catch {
            return 2;
        }
    }
    /** a tracking title's own channel (tracking.config → overlays[id], Adam 8 Dec: each graphic on its own), else its
     * group's: the clock's, the head to head's or the boards' */
    trackingOverlay(id) {
        let own = NaN;
        try {
            own = Number(JSON.parse(getSetting(this.ctx.db, 'tracking.config') || '{}').overlays?.[id]);
        }
        catch { /* none */ }
        if (own >= 1 && own <= 8)
            return Math.round(own);
        return id === 'trk_clock' ? this.trackingClockLayer : id === 'trk_h2h' ? this.trackingH2hLayer : this.trackingLayer;
    }
    /** set by the tracking engine: the fields of a tracking title now */
    trackingFields;
    /** the projected board's race columns now (1–4, fields.ts projectedCols), set by the tracking engine */
    trackingProjectedCols;
    /** the fields of a tracking title as this input takes them (the 4-race projected board while fewer were sailed) */
    trackingFor(id, input, f) {
        if (id === 'trk_names')
            f = this.namesFields(f);
        if (id === 'trk_projected') {
            // a title of 4 race columns (ssl_trk_projected_4 or the plain one) while fewer were sailed: the columns moved right
            // the titles of 2–4 race columns each show their own race (race 2, 3, 4: Adam, 9 Dec), the plain one the race now
            const own = /_(\d)(?:\.gtzip)?$/i.exec(input.title)?.[1];
            const cols = Number(own ?? 4);
            if (own)
                f = projectedVersion(f, cols);
            return cols === 4 ? projectedAs4(f) : new Map([...f].filter(([k]) => !k.startsWith('~')));
        }
        // the result of a knockout race: the times moved left of the pills where the title has them (v11, KTIME k)
        if (id === 'trk_finish' && input.fields.some((x) => x.toLowerCase() === 'ktime 1.text'))
            f = new Map([...f].map(([k, v]) => [k, /^(TIME \d+|LTIME)\.Text$/.test(k) && (f.get(k === 'LTIME.Text' ? 'LKTIME.Text' : `K${k}`) ?? '') ? '' : v]));
        // a leaderboard's swap copies stay empty except while a change of places runs (one cut short leaves none behind)
        const copies = swapCopies(input);
        if (copies.length && !(this.trkSwap.id === id && Date.now() < this.trkSwap.copiesUntil))
            f = new Map([...f, ...copies.map(([c]) => [c, ''])]);
        return f;
    }
    /**
     * The tracking engine's once-a-second write: the fields into the title (and its copies), diff only.
     * A title missing in vMix is no error (0 fields): not every show loads every tracking graphic.
     */
    /** Is any ssl_trk_* title on an overlay now? (then TRACKING GFX keeps it current even when its ON switch is off) */
    /** a tracking title (or the one with this id) is on air in vMix now */
    async trackingOnAir(id) {
        const { inputs, overlays } = await this.snapshot();
        const on = new Set(Object.values(overlays).filter(Boolean));
        return this.graphics().some((g) => { if (!g.id.startsWith('trk_') || (id && g.id !== id))
            return false; const i = this.resolve(g, inputs); return !!i && on.has(i.number); });
    }
    async pushTracking(id, fields) {
        // the points on the leaderboard roll up from 0 for a moment: the 1 s sync leaves them alone meanwhile
        if (id === 'trk_leader' && Date.now() < this.trkPoints.rollUntil)
            fields = new Map([...fields].filter(([k]) => !k.startsWith('TOT ')));
        // a change of places runs: its rows are written by it (trackingSwap)
        if (this.trkSwap.id === id && Date.now() < this.trkSwap.rowsUntil) {
            const busy = new Set(this.trkSwap.rows);
            fields = new Map([...fields].filter(([k]) => !busy.has(Number(k.match(/ (\d)\.(?:Text|Source|Colour)$/)?.[1]))));
        }
        // the cut line's flash plays: written and blanked by cutFlash
        if (Date.now() < (this.cutFlashUntil.get(id) ?? 0))
            fields = new Map([...fields].filter(([k]) => !k.startsWith('CUTGLOW ')));
        const g = this.graphic(id);
        const { inputs } = await this.snapshot();
        return this.pushTrackingTo(id, this.resolve(g, inputs), inputs, fields);
    }
    /** the title of a tracking graphic written; the projected board into each of its titles in vMix (race 2, 3, 4 and
     * the plain one), so the one cut on air by hand is right as well */
    async pushTrackingTo(id, input, inputs, fields) {
        const all = id === 'trk_projected' ? inputs.filter((i) => /^ssl_trk_projected(?:_[234])?(?:\.gtzip)?$/i.test(i.title) && i.number !== input?.number) : [];
        let n = 0;
        for (const i of [...(input ? [input] : []), ...all])
            if (i.fields.length)
                n += await this.set(i, this.trackingFor(id, i, fields));
        return n;
    }
    /** a tracking title written at once, on what vMix held at its last read (no read first, which takes a varying
     * 50–300 ms): the race clock on its second (TrackingEngine). Before any read, it reads. */
    async pushTrackingNow(id, fields) {
        const g = this.graphic(id);
        const inputs = this.lastInputs.length ? this.lastInputs : (await this.snapshot()).inputs;
        return this.pushTrackingTo(id, this.resolve(g, inputs), inputs, fields);
    }
    /** the bottom ticker translated onto the streaming PCs (Show control → Ticker languages) */
    langsV;
    get langs() { return (this.langsV ??= new TickerLangs(this.ctx.db, () => this.tickerSource(), undefined, undefined, this.log)); }
    // the config and state are read by every key of a view (hundreds): parsed again only when the stored text changes
    cfgCache = { raw: '\u0000', v: null };
    stCache = { raw: '\u0000', v: null };
    get config() {
        const raw = getSetting(this.ctx.db, CFG) || '';
        if (raw !== this.cfgCache.raw)
            this.cfgCache = { raw, v: getShowConfig(this.ctx.db) };
        return this.cfgCache.v;
    }
    get state() {
        const raw = getSetting(this.ctx.db, STATE) || '';
        if (raw !== this.stCache.raw)
            this.stCache = { raw, v: getShowState(this.ctx.db) };
        return { ...this.stCache.v };
    }
    /** The event's teams (read once per view) and a team's key colours. */
    teams() { return this.cached('teams', () => listTeams(this.ctx)); }
    nation(code) { return this.cached(`nation:${code}`, () => teamKeyColours(this.ctx.db, code)); }
    patchState(p) { const s = { ...this.state, ...p }; saveShowState(this.ctx.db, s); return s; }
    async vmix(q) {
        const base = vmixUrl(this.ctx.db);
        let res;
        try {
            res = await this.fetcher(`${base}/api/${q}`, { signal: AbortSignal.timeout(4000) });
        }
        catch {
            throw badRequest(`vMix does not answer at ${base}. Turn on Settings → Web Controller in vMix and check the address in Settings here.`);
        }
        if (!res.ok)
            throw badRequest(`vMix answered ${res.status} for ${decodeURIComponent(q).slice(0, 80)}`);
        return res.text();
    }
    // ---------- data the keys need ----------
    graphics(own = true) {
        const cfg = this.config, over = cfg.inputs, mine = own ? cfg.overlays ?? {} : {};
        // TICKER ON / OFF and the ticker keys put the bottom ticker on channel 1 (the break scene's channels 3 and 4 are
        // cut to the room beside the L-bar, so they serve only with the L-bar); the top ticker on its channel from Show control
        const overlay = { tickertop: cfg.tickerTopLayer };
        return DEFAULT_GRAPHICS.map((g) => {
            const x = over[g.id]?.trim() ? { ...g, inputs: over[g.id].split(',').map((s) => s.trim()).filter(Boolean) } : g;
            // the projected board as wide as the group's races so far (ssl_trk_projected_2…_4), else the plain one (4 races)
            if (g.id === 'trk_projected' && !over[g.id]?.trim()) {
                const cols = this.cached('projCols', () => this.trackingProjectedCols?.() ?? 4);
                return { ...x, inputs: [`ssl_trk_projected_${cols}`, ...(cols < 4 ? ['ssl_trk_projected_4'] : []), ...g.inputs], overlay: this.trackingOverlay(g.id) };
            }
            if (g.id.startsWith('trk_'))
                return { ...x, overlay: this.trackingOverlay(g.id) };
            if (mine[g.id])
                return { ...x, overlay: mine[g.id] };
            return overlay[g.id] ? { ...x, overlay: overlay[g.id] } : x;
        });
    }
    graphic(id) { const g = this.graphics().find((x) => x.id === id); if (!g)
        throw notFound(`Graphic ${id}`); return g; }
    /** The teams of the race now, in fleet order (team keys 1–4). */
    boats() {
        return this.cached(`boats:${this.config.fleetId}`, () => this.loadBoats());
    }
    loadBoats() {
        const cfg = this.config;
        if (!cfg.fleetId)
            return [];
        const ev = activeEvent(this.ctx.db).id;
        const teams = new Map(listTeams(this.ctx).map((t) => [t.id, t]));
        for (const s of listSets(this.ctx.db, ev)) {
            const f = getSetDetail(this.ctx.db, s.id).fleets.find((x) => x.id === cfg.fleetId);
            if (f)
                return f.positions.filter((x) => !!x).map((id) => teams.get(id)).filter(Boolean).map((t) => ({ id: t.id, code: t.code, name: t.name }));
        }
        return [];
    }
    /**
     * The places of the stage picked at the top of the dashboard, group by group and in each group by place (A1, A2…
     * B1…), each with its team and the team's places, for its page; a place with no team yet is there too (no code),
     * so the pages keep their numbers while the groups fill up. A team only in the Last Chance / Qualification Race
     * comes after them. Every team (by code) when no stage is picked.
     */
    presetTeams() {
        return this.cached('presetTeams', () => {
            const crew = (id) => crewOf(this.ctx, id).map((c) => ({ slot: c.slot, label: c.label, name: c.lastName || c.firstName, number: c.number }));
            const team = (t, place) => ({ code: t.code, name: t.name, crew: crew(t.id), ...(place ? { place } : {}) });
            const stage = currentStage(this.ctx.db, activeEvent(this.ctx.db).id);
            if (!stage)
                return ltTeams(this.ctx).filter((t) => t.code).map((t) => team(t));
            const byId = new Map(listTeams(this.ctx).filter((t) => t.code).map((t) => [t.id, t]));
            const fleets = getSetDetail(this.ctx.db, stage.id).fleets;
            const empty = slotDefs(0).map((d) => ({ slot: d.key, label: d.label, name: '' }));
            const out = [];
            const seen = new Set();
            for (const f of fleets.filter((x) => !isExtraGroup(x.name))) {
                const key = compareKey(f.name);
                f.positions.forEach((id, i) => {
                    const place = `${key}${key.length > 1 ? ' ' : ''}${i + 1}`;
                    const t = id ? byId.get(id) : undefined;
                    if (t && !seen.has(t.id)) {
                        seen.add(t.id);
                        out.push(team(t, place));
                    }
                    else
                        out.push({ code: '', name: '', place, placeholder: f.placeholders[i] ?? '', crew: empty });
                });
            }
            for (const f of fleets.filter((x) => isExtraGroup(x.name)))
                for (const id of f.positions) {
                    const t = id ? byId.get(id) : undefined;
                    if (t && !seen.has(t.id)) {
                        seen.add(t.id);
                        out.push(team(t));
                    }
                }
            return out;
        });
    }
    /** The pages of both decks with a page per team. */
    pages() {
        const teams = this.presetTeams(), groups = this.deckCompareGroups();
        this.keyEditsByName(teams, groups);
        return deckPages(this.config, teams, groups, this.compareGroups());
    }
    /**
     * Key edits were kept by page position ("12/0/2"): a page added before (BUGS OFTEN/RARE, another stage with more
     * teams) moved them onto other pages. Now they are kept by page name ("PUR/0/2"); the old ones move once, where
     * they show now, except onto the LINEUP LT keys (new in 1.0.140, so an edit there is one that slid onto them).
     */
    keyEditsByName(teams, groups) {
        const cfg = this.config;
        const old = Object.keys(cfg.keys).filter((id) => /^\d+\/\d+\/\d+$/.test(id));
        if (!old.length)
            return;
        const pages = defaultDeckPages(cfg, teams, groups);
        const keys = { ...cfg.keys };
        for (const id of old) {
            const [pi, r, c] = id.split('/').map(Number);
            const o = keys[id];
            delete keys[id];
            const p = pages[pi];
            const key = p?.keys[r]?.[c];
            if (!p || (key && /^lult/.test(key.action)))
                continue;
            const name = `${p.name}/${r}/${c}`;
            if (!keys[name])
                keys[name] = o;
        }
        setShowConfig(this.ctx.db, { keys });
    }
    /** A team by key: its position in the group racing now (1–4) or its code. */
    teamRef(arg) {
        if (/^\d+$/.test(arg))
            return this.boat(Number(arg));
        // a key of a group's place with no team yet (@A1)
        if (arg.startsWith('@'))
            throw badRequest(`No team on place ${arg.slice(1)} yet: put a team in its group (Fleets tab), and its keys follow.`);
        const t = this.teams().find((x) => x.code.toLowerCase() === arg.toLowerCase());
        if (!t)
            throw notFound(`Team ${arg}`);
        return { id: t.id, code: t.code, name: t.name };
    }
    boat(n) { const b = this.boats()[n - 1]; if (!b)
        throw badRequest(Number.isInteger(n) ? `The group has no team ${n}. Pick the race (group) on the Show control tab.` : 'A team key needs its number: boat:1 to boat:4.'); return b; }
    /** Sailors of the selected boat with a name, by shirt number. */
    sailors() {
        const b = this.boats()[this.state.boat - 1];
        if (!b)
            return [];
        return this.cached(`sailors:${b.id}`, () => this.loadSailors(b));
    }
    loadSailors(b) {
        const num = (s) => (Number.isFinite(Number(s.number)) && s.number !== '' ? Number(s.number) : 999);
        return crewOf(this.ctx, b.id).filter((s) => s.firstName || s.lastName).sort((a, c) => num(a) - num(c));
    }
    announcements() { return this.cached('announcements', () => listGraphicSets(this.ctx.db, activeEvent(this.ctx.db).id, 'announcement')); }
    /** The groups of the stage of the group racing now (the ones the break scene can show). */
    breakStageFleets() {
        const cfg = this.config;
        const ev = activeEvent(this.ctx.db).id;
        for (const st of listSets(this.ctx.db, ev)) {
            const fleets = getSetDetail(this.ctx.db, st.id).fleets;
            if (fleets.some((f) => f.id === cfg.fleetId))
                return fleets.map((f) => ({ id: f.id, name: f.name }));
        }
        // no group racing picked (or one of no stage): the current stage's groups (Stage on the top bar)
        const cur = currentStage(this.ctx.db, ev);
        return cur ? getSetDetail(this.ctx.db, cur.id).fleets.map((f) => ({ id: f.id, name: f.name })) : [];
    }
    /** Fleets that rotate in the break scene. */
    breakFleets() {
        const cfg = this.config;
        const stage = this.breakStageFleets();
        // picked on Show control (in the stage's order); none picked: every group but the Last Chance Race
        const picked = stage.filter((f) => cfg.breakFleets.includes(f.id));
        if (picked.length)
            return picked.map((f) => f.id);
        return stage.filter((f) => !/last\s*chance|\blcr\b/i.test(f.name)).map((f) => f.id);
    }
    // ---------- vMix state ----------
    /** vMix's state; the tab and the Companion refresh share one read for half a second. */
    async snapshot() {
        const m = this.memo.get('snapshot');
        if (m && Date.now() - m.at < 500)
            return m.v;
        const p = this.readSnapshot();
        this.memo.set('snapshot', { at: Date.now(), v: p });
        p.catch(() => this.memo.delete('snapshot'));
        return p;
    }
    async readSnapshot() {
        const xml = await this.vmix('');
        const inputs = parseVmixXml(xml);
        this.lastInputs = inputs;
        const overlays = {};
        for (let n = 1; n <= 8; n++)
            overlays[n] = overlayOf(xml, n);
        return { xml, inputs, overlays };
    }
    /** The first of a graphic's input names that exists in vMix ({n} = teams in the race, {crew} = crew size). */
    resolve(g, inputs, vars = {}) {
        const n = this.boats().length || 4;
        const crew = Number(vars.crew) || 9;
        // a crew without its own title takes the nearest bigger one (empty places stay blank), then smaller ones
        const crews = [...Array.from({ length: 13 - crew }, (_, i) => crew + i), ...Array.from({ length: crew - 1 }, (_, i) => crew - 1 - i)];
        const names = g.inputs.flatMap((raw) => (raw.includes('{crew}') ? crews.map((c) => raw.replace('{crew}', String(c))) : [raw.replace('{n}', String(vars.n ?? n))]));
        const exact = (i, name) => i.title.toLowerCase() === name.toLowerCase() || i.title.toLowerCase().replace(/\.gtzip$/, '') === name.toLowerCase();
        // a GTZIP loaded under its own file name (Announcement_bug 2.gtzip) is found by that name too
        const loose = (v) => v.toLowerCase().replace(/\.gtzip$/, '').replace(/[^a-z0-9]+/g, '').replace(/\d+$/, '');
        const alias = (i) => (g.aliases ?? []).some((a) => loose(i.title) === loose(a));
        // a real title (with fields) before a placeholder image of the same name
        for (const titled of [true, false]) {
            const ok = (i) => !titled || i.fields.length > 0;
            for (const name of names) {
                const hit = inputs.find((i) => ok(i) && exact(i, name));
                if (hit)
                    return hit;
            }
            const hit = inputs.find((i) => ok(i) && alias(i));
            if (hit)
                return hit;
        }
        return undefined;
    }
    need(g, inputs, vars) {
        const i = this.resolve(g, inputs, vars);
        if (!i)
            throw badRequest(`vMix has no input ${g.inputs.join(' / ')} for ${g.label}. Add it (or its placeholder) on the Show control tab.`);
        return i;
    }
    /** Fields into the title, by its own field names (any case, GT's names cut at 15 characters too); one call each. */
    /**
     * The fields into the title. Only what differs from what vMix shows now goes (the data sync keeps the titles
     * current, so a key press mostly sends nothing and the graphic comes in at once); a picture also goes when its file
     * changed only with the REFRESH PNG key (refreshPictures). The calls go a few at a time. Returns how many fields were set.
     */
    /** A group's results into its title, with the line between the top two and the bottom two (Results tab). */
    async setResults(input, fleetId) {
        const n = await this.set(input, resultFieldsFor(this.ctx, fleetId, input).fields);
        return n + await this.setLine(input, fleetId);
    }
    /** what colour each title's line has had, so a sync sends it only when it changes (or after a minute) */
    lineSent = new Map();
    async setLine(input, fleetId) {
        let n = 0;
        for (const c of [input, ...copiesOf(input, this.lastInputs)]) {
            for (const [i, q] of lineCalls(this.ctx.db, fleetId, c.fields.length ? c : { ...c, fields: input.fields }).entries()) {
                const k = `${c.key}|${i}`;
                const was = this.lineSent.get(k);
                if (was && was.q === q && Date.now() - was.at < 60_000)
                    continue;
                // a title without the shape refuses it: nothing else depends on it
                try {
                    await this.vmix(q);
                    n++;
                }
                catch { /* no line in this title */ }
                this.lineSent.set(k, { q, at: Date.now() });
            }
        }
        return n;
    }
    /** Results tab tick box: the group's line now, in its own input, the shared one (if the group is picked) and the group's typed input. */
    async applyLine(fleetId, typed) {
        this.invalidate();
        const { inputs } = await this.snapshot();
        const targets = this.resultsTargets(inputs).filter((t) => t.fleetId === fleetId || (t.fleetId === null && this.config.fleetId === fleetId)).map((t) => t.input);
        const own = typed.trim() ? findInput(inputs, typed) : undefined;
        if (own && !targets.some((t) => t.number === own.number))
            targets.push(own);
        const withLine = targets.filter((t) => hasOverallLine(t));
        for (const t of withLine)
            for (const c of [t, ...copiesOf(t, this.lastInputs)])
                for (const k of [...this.lineSent.keys()])
                    if (k.startsWith(`${c.key}|`))
                        this.lineSent.delete(k);
        let sent = 0;
        for (const t of withLine)
            sent += await this.setLine(t, fleetId);
        return { sent, inputs: withLine.map((t) => t.title), found: targets.map((t) => t.title) };
    }
    async set(input, fields) {
        let n = await this.setOne(input, fields, input.fields);
        // its copies in vMix (a virtual input of it, a second one of the same name) get the same data
        for (const c of copiesOf(input, this.lastInputs))
            n += await this.setOne(c, fields, c.fields.length ? c.fields : input.fields);
        return n;
    }
    /** what text colour each title's field has had (SetTextColour), so a sync sends it only when it changes */
    colourSent = new Map();
    async setOne(input, fields, names) {
        // NAME.Colour: the text colour of NAME.Text (a race called off on the schedule), only for titles that have that text
        const colours = [...fields].filter(([k]) => k.endsWith('.Colour'));
        if (colours.length) {
            fields = new Map([...fields].filter(([k]) => !k.endsWith('.Colour')));
            const has = new Set(names.map((n) => n.toLowerCase()));
            const id0 = encodeURIComponent(input.key || input.number);
            for (const [k, v] of colours) {
                const text = `${k.slice(0, -'.Colour'.length)}.Text`;
                if (!has.has(text.toLowerCase()))
                    continue;
                const ck = `${input.key || input.number}|${text}`, was = this.colourSent.get(ck);
                if (was && was.v === v && Date.now() - was.at < 600_000)
                    continue;
                // a vMix that refuses the colour leaves the row as it was: the band and the faded flags still show it
                try {
                    await this.vmix(`?Function=SetTextColour&Input=${id0}&SelectedName=${encodeURIComponent(text)}&Value=${encodeURIComponent(v)}`);
                }
                catch { /* older vMix */ }
                this.colourSent.set(ck, { v, at: Date.now() });
            }
        }
        fields = withOverrides(this.ctx, input, fields); // the Graphics editor's edits win
        const match = titleFieldMatcher(names);
        const done = new Set();
        const todo = [];
        for (const [name, value] of fields) {
            const real = match(name);
            if (!real || done.has(real))
                continue;
            done.add(real);
            // a copy that lists no fields (a virtual input) shows no values either: everything goes
            const same = input.values !== undefined && (input.fields.includes(real) || input.values[real] !== undefined) && (input.values[real] ?? '') === value;
            if (same)
                continue;
            todo.push([real, value]);
        }
        const id = encodeURIComponent(input.key || input.number);
        for (let i = 0; i < todo.length; i += SET_BATCH) {
            await Promise.all(todo.slice(i, i + SET_BATCH).map(([real, value]) => this.vmix(`?Function=${real.endsWith('.Source') ? 'SetImage' : 'SetText'}&Input=${id}&SelectedName=${encodeURIComponent(real)}&Value=${encodeURIComponent(value)}`)));
        }
        // what vMix holds now, for the next set() before the next read of vMix
        for (const [real, value] of todo) {
            if (input.values)
                input.values[real] = value;
        }
        return todo.length;
    }
    /** Graphics editor: fields straight into a title input (by its title), edits applied. */
    async editFields(inputName, fields) {
        this.invalidate();
        const { inputs } = await this.snapshot();
        // every loaded copy of the title (the same name, with or without .gtzip)
        let n = 0;
        for (const input of inputs)
            if (isTitleInput(input) && inputKey(input.title) === inputKey(inputName))
                n += await this.set(input, new Map(fields));
        return n;
    }
    /** set(), but a title that takes none of the fields (a placeholder image, an old GTZIP) is an error naming what it has. */
    async setOrExplain(input, g, fields, blind) {
        if (await this.set(input, fields))
            return;
        const { inputs } = await this.snapshot();
        const same = inputs.filter((i) => i.title.toLowerCase().replace(/\.gtzip$/, '') === input.title.toLowerCase().replace(/\.gtzip$/, ''));
        // a title whose fields vMix did not list: the data goes in by the GTZIP's own field names all the same
        const title = (i) => /^(gt|xaml|title)/i.test(i.type ?? '');
        const gt = same.find(title) ?? (title(input) ? input : undefined);
        if (gt && blind) {
            for (const [name, value] of blind())
                await this.vmix(`?Function=${name.endsWith('.Source') ? 'SetImage' : 'SetText'}&Input=${encodeURIComponent(gt.key || gt.number)}&SelectedName=${encodeURIComponent(name)}&Value=${encodeURIComponent(value)}`);
            return gt;
        }
        const list = same.map((i) => `input ${i.number} (${i.type || 'unknown type'}, ${i.fields.length ? `fields ${i.fields.join(', ')}` : 'no title fields'})`).join('; ');
        const twice = same.length > 1 ? ` vMix has ${same.length} inputs named "${input.title}": delete the placeholder image and keep the GTZIP title.` : '';
        throw badRequest(`vMix input "${input.title}" (${g.label}) takes none of the data: ${list || `input ${input.number}, no title fields`}.${twice} Load the ${g.label} GTZIP title in vMix and name it ${g.inputs[0]}.`);
    }
    /** The first text field of a title whose name matches, else its first text field. */
    textField(input, re) {
        const texts = input.fields.filter((f) => f.endsWith('.Text'));
        return texts.find((f) => re.test(f)) ?? texts[0];
    }
    /** What is on air before a press, with vMix's own key of each input: its number changes when inputs are moved or removed. */
    pushUndo(overlays) {
        const keys = Object.fromEntries(Object.entries(overlays).filter(([, v]) => v).map(([n, v]) => [`key${n}`, this.lastInputs.find((i) => i.number === v)?.key ?? '']));
        const undo = [...this.state.undo, { ...overlays, ...keys }].slice(-20);
        this.patchState({ undo });
    }
    /** The input UNDO puts back on a channel; none when it is no longer in vMix (never another one that took its number). */
    undoInput(prev, n, inputs) {
        const key = prev[`key${n}`];
        return key ? inputs.find((i) => i.key === key) : inputs.find((i) => i.number === prev[n]);
    }
    async overlayIn(n, input, overlays) {
        if (overlays[n] === input.number)
            return false;
        await this.vmix(`?Function=OverlayInput${n}In&Input=${encodeURIComponent(input.key || input.number)}`);
        this.cutFlash(input, 'in');
        if (overlays[n])
            this.ltLeft(overlays[n]);
        return true;
    }
    async overlayOut(n, overlays) {
        if (!overlays[n])
            return false;
        await this.vmix(`?Function=OverlayInput${n}Out`);
        const out = this.lastInputs.find((i) => i.number === overlays[n]);
        if (out)
            this.cutFlash(out, 'out');
        this.ltLeft(overlays[n]);
        return true;
    }
    /**
     * The flash round a tracking board's cut line (CUTGLOW k, Adam 12 Dec): a title at rest shows every element whole,
     * so the flash is in the title only while its in, out or grow animation plays it: written when that starts (or a
     * moment after, before the line's turn), blanked once it is over; the 1 s sync leaves it alone meanwhile.
     */
    cutFlashMs = { in: [550, 1200], out: [0, 650], grow: [450, 1200] };
    cutFlashUntil = new Map();
    cutFlash(input, phase, below) {
        const g = this.graphics().find((x) => x.id.startsWith('trk_') && this.resolve(x, this.lastInputs)?.number === input.number);
        if (!g || !input.fields.some((f) => f.toLowerCase() === 'cutglow 1.source'))
            return;
        const f = this.trackingFields?.(g.id);
        const glow = [1, 2, 3].map((k) => [k, f?.get(`~GLOW ${k}`) ?? '']).filter(([k, v]) => v && (below === undefined || below === k));
        if (!glow.length)
            return;
        const [at, hold] = this.cutFlashMs[phase];
        this.cutFlashUntil.set(g.id, Date.now() + at + hold + 300);
        const write = (on) => { void this.set(input, new Map(glow.map(([k, v]) => [`CUTGLOW ${k}.Source`, on ? v : '']))).catch(() => { }); };
        if (at)
            setTimeout(() => write(true), at);
        else
            write(true);
        setTimeout(() => write(false), at + hold);
    }
    /** A lower third title that left the screen some other way than its OUT: its photo is emptied off air, so the next sailor comes in at once. */
    ltLeft(number) {
        const input = this.lastInputs.find((i) => i.number === number);
        if (input && this.isLtTitle(input))
            this.lt.clearPhotoOffAir(input);
    }
    /** Bring a graphic in on its overlay, after its data is in; takes off what it must not sit on. */
    async bringIn(g, input, snap) {
        this.pushUndo(snap.overlays);
        const lt = getLtConfig(this.ctx.db).overlay;
        // what must go first; a graphic on the same channel simply replaces what is there
        const off = new Set(g.kind === 'board' ? [lt] : g.kind === 'scene' ? [1, lt] : []);
        off.delete(g.overlay);
        // the break scene's own layers (L-bar, ticker, boards) leave another overlay at once: their out animation would
        // leave the title out, so hidden inside the scene
        for (const n of off)
            await this.overlayOut(n, snap.overlays);
        if (g.kind === 'board' && this.breakOnAir({ inputs: this.lastInputs, overlays: snap.overlays }))
            await this.sceneOut(snap.overlays);
        if (g.kind === 'scene' && g.id !== 'break')
            this.stopRotation();
        await this.overlayIn(g.overlay, input, snap.overlays);
    }
    /** The break scene off: its overlay channels (L-bar, ticker, board) go out with their animations. */
    async sceneOut(overlays) {
        this.stopRotation();
        const cfg = this.config;
        for (const n of [cfg.breakBoardLayer, cfg.breakTickerLayer, cfg.breakLbarLayer])
            await this.overlayOut(n, overlays);
    }
    /** On air: the L-bar on its channel, or a board (day schedule / group results) on the board channel. */
    breakOnAir(snap) {
        const cfg = this.config;
        const on = (id, n) => { const i = this.resolve(this.graphic(id), snap.inputs); return !!i && snap.overlays[n] === i.number; };
        const board = snap.overlays[cfg.breakBoardLayer];
        return on('lbar', cfg.breakLbarLayer) || on('schedule', cfg.breakBoardLayer) || (!!board && this.resultsTargets(snap.inputs).some((t) => t.input.number === board));
    }
    /** A group's own results input (ssl_results_H), if vMix has it. */
    ownResults(fleetId, inputs) {
        const g = this.allCompareGroups().find((x) => x.fleetId === fleetId);
        return g ? inputs.find((x) => x.title.toLowerCase().replace(/\.gtzip$/, '') === resultsInput(g.key).toLowerCase()) : undefined;
    }
    /** The results input of a group: its own (ssl_results_H), else the shared one. */
    resultsFor(fleetId, inputs) {
        return this.ownResults(fleetId, inputs) ?? this.need(this.graphic('results'), inputs);
    }
    /** Every group's own results input, and the shared one. */
    resultsTargets(inputs) {
        const out = [];
        for (const g of this.allCompareGroups()) {
            const i = this.ownResults(g.fleetId, inputs);
            if (i)
                out.push({ input: i, fleetId: g.fleetId });
        }
        const shared = this.resolve(this.graphic('results'), inputs);
        if (shared && !out.some((x) => x.input.number === shared.number))
            out.push({ input: shared, fleetId: null });
        return out;
    }
    /** GROUP RESULTS of one group (RESULTS H…): its data into its own input (else the shared one), then in; again = out. */
    async resultsGroup(arg) {
        const grp = [...this.compareGroups(), ...this.allCompareGroups()].find((x) => x.key === compareKey(arg) || x.fleetId === arg);
        if (!grp)
            throw notFound(`Group ${arg} in this stage`);
        const g = this.graphic('results');
        const snap = await this.snapshot();
        const input = this.resultsFor(grp.fleetId, snap.inputs);
        if (snap.overlays[g.overlay] === input.number) {
            if (this.titlesTimer) {
                clearTimeout(this.titlesTimer);
                this.titlesTimer = null;
            }
            this.pushUndo(snap.overlays);
            await this.overlayOut(g.overlay, snap.overlays);
            return { out: 'results', group: grp.label };
        }
        await this.setResults(input, grp.fleetId);
        await this.bringIn(g, input, snap);
        return { in: 'results', group: grp.label, input: input.title };
    }
    /** The data of a graphic, set right before it comes in. */
    async fill(g, input) {
        const ev = activeEvent(this.ctx.db).id;
        if (g.id === 'results') {
            if (!this.config.fleetId)
                throw badRequest('Pick the race (group) on the Show control tab.');
            await this.setResults(input, this.config.fleetId);
        }
        else if (g.id === 'compare') {
            if (!this.config.fleetId)
                throw badRequest('Pick the race (group) on the Show control tab.');
            await this.set(input, this.compareData());
        }
        else if (g.id === 'ticker') {
            // TICKER ON / OFF: the ticker picked last (as the break scene shows it), else the automatic one
            const t = this.state.tickerId ? this.tickerVersion(this.state.tickerId) : undefined;
            const text = t ? tickerText(t.data, tickerAuto(this.ctx.db, activeEvent(this.ctx.db))) : this.tickerText();
            await this.set(input, new Map([[this.textField(input, /ticker|text/i) ?? '', text]]));
        }
        else if (g.id === 'tickertop') {
            // TOP TICKER ON / OFF: the top ticker version picked last, else its first
            const t = (this.state.tickerTopId && this.tickerTopVersion(this.state.tickerTopId)) || this.topTickers()[0];
            if (!t)
                throw badRequest('No top ticker. Add it under General graphics → Top ticker.');
            await this.set(input, new Map([[this.textField(input, /ticker|text/i) ?? '', tickerText(t.data, tickerAuto(this.ctx.db, activeEvent(this.ctx.db)))]]));
            this.patchState({ tickerTopId: t.id });
        }
        else if (g.id === 'lineup5') {
            const b = this.boats()[this.state.boat - 1];
            if (b) {
                await this.set(input, this.lineupLtFields(b.id, 1));
                this.patchState({ lineupPart: 1, lineupTeam: b.id });
            }
        }
        else if (g.id === 'bug') {
            // BUG key without a version: the announcement shown last, else the first one
            const a = (this.state.bugId && this.announcement(this.state.bugId)) || this.announcements()[0];
            if (a) {
                await this.setOrExplain(input, g, this.bugFields(input, a.data), () => this.bugBlind(a.data));
                this.patchState({ bug: (a.data.text || a.name).toUpperCase(), bugId: a.id });
            }
        }
        else if (g.id.startsWith('trk_')) {
            const f = this.trackingFields?.(g.id);
            if (f)
                await this.pushTrackingTo(g.id, input, this.lastInputs.length ? this.lastInputs : [input], f);
        }
        else {
            // General graphics straight into the title, so a change made a moment ago is on air without waiting for Excel
            const e = activeEvent(this.ctx.db);
            const f = showDataFields(this.ctx, g.id, { eventId: ev, today: todayIn(e.timezone), auto: tickerAuto(this.ctx.db, e), tickerText: this.tickerText() });
            if (f)
                await this.set(input, f);
        }
    }
    /** Team comparison of a group (default: the one picked at the top), with the flag or the emblem by each team (COMPARE key). */
    compareData(fleetId = this.config.fleetId) {
        const ev = activeEvent(this.ctx.db);
        return compareFields(this.ctx, ev.id, fleetId, todayIn(ev.timezone), { mark: this.state.compareMark, emblemSlot: getLtConfig(this.ctx.db).emblemSlot });
    }
    /** The groups of the stage picked at the top (every stage when none is), each with its key: A, B… or FINAL. */
    compareGroups() {
        return this.cached('compareGroups', () => {
            const ev = activeEvent(this.ctx.db).id;
            const stage = currentStage(this.ctx.db, ev);
            return this.groupsOf(stage ? [stage.id] : listSets(this.ctx.db, ev).map((x) => x.id));
        });
    }
    /** Groups of these stages, a key each (the first stage wins a key two stages share). */
    groupsOf(sets) {
        const seen = new Set();
        return sets.flatMap((id) => getSetDetail(this.ctx.db, id).fleets).map((f) => ({ fleetId: f.id, key: compareKey(f.name), label: compareKey(f.name) === 'LCR' ? 'Last Chance' : groupLabel(f.name) }))
            .filter((g) => g.key && !seen.has(g.key) && !!seen.add(g.key));
    }
    /** Every group of the event, the stage picked at the top first. */
    allCompareGroups() {
        return this.cached('allCompareGroups', () => {
            const ev = activeEvent(this.ctx.db).id;
            const stage = currentStage(this.ctx.db, ev);
            const all = listSets(this.ctx.db, ev).map((x) => x.id);
            return this.groupsOf(stage ? [stage.id, ...all.filter((x) => x !== stage.id)] : all);
        });
    }
    /** The RESULTS/COMPARE keys: one per group of the stage picked at the top (its inputs ssl_compare_A…, ssl_results_A…). */
    deckCompareGroups() {
        return this.compareGroups();
    }
    /** Each group's own Team comparison input (ssl_compare_A…); the shared one (ssl_compare) for the group picked at the top. */
    compareTargets(inputs) {
        const out = [];
        for (const g of this.allCompareGroups()) {
            const i = inputs.find((x) => x.title.toLowerCase().replace(/\.gtzip$/, '') === compareInput(g.key).toLowerCase());
            if (i)
                out.push({ input: i, fleetId: g.fleetId });
        }
        const shared = this.resolve(this.graphic('compare'), inputs);
        if (shared && this.config.fleetId && !out.some((x) => x.input.key === shared.key))
            out.push({ input: shared, fleetId: this.config.fleetId });
        return out;
    }
    /** A group's Team comparison (COMPARE A…): its data into its own input, then in on the boards overlay; again = out. */
    async compareGroup(arg) {
        const groups = [...this.compareGroups(), ...this.allCompareGroups()];
        const grp = groups.find((x) => x.key === compareKey(arg) || x.fleetId === arg);
        if (!grp)
            throw notFound(`Group ${arg} in this stage`);
        const g = this.graphic('compare');
        const snap = await this.snapshot();
        const own = snap.inputs.find((x) => x.title.toLowerCase().replace(/\.gtzip$/, '') === compareInput(grp.key).toLowerCase());
        const input = own ?? this.need(g, snap.inputs);
        if (snap.overlays[g.overlay] === input.number) {
            if (this.titlesTimer) {
                clearTimeout(this.titlesTimer);
                this.titlesTimer = null;
            }
            this.pushUndo(snap.overlays);
            await this.overlayOut(g.overlay, snap.overlays);
            return { out: 'compare', group: grp.label };
        }
        await this.set(input, this.compareData(grp.fleetId));
        await this.bringIn(g, input, snap);
        return { in: 'compare', group: grp.label, input: input.title };
    }
    /** Flag ⇄ emblem on Team comparison; every group's title shows the change at once (on air too, as a data change). */
    async compareMark() {
        const mark = this.state.compareMark === 'emblem' ? 'flag' : 'emblem';
        this.patchState({ compareMark: mark });
        const { inputs, overlays } = await this.snapshot();
        // the title's flag change animation (DataChangeOut / In) is started by the last flag (4 FLAG): that one goes first,
        // the others once the flags have faded out, so every flag changes inside the animation instead of before it
        const num = (k) => Number(k.match(/(\d+)/)?.[1] ?? 0);
        for (const t of this.compareTargets(inputs)) {
            const flags = [...this.compareData(t.fleetId)].filter(([k]) => /flag\.source$/i.test(k)).sort((a, b) => num(b[0]) - num(a[0]));
            const onAir = Object.values(overlays).includes(t.input.number);
            const top = num(flags[0]?.[0] ?? '');
            const first = flags.filter(([k]) => num(k) === top), rest = flags.filter(([k]) => num(k) !== top);
            const sent = await this.set(t.input, new Map(first));
            if (onAir && sent)
                await this.wait(this.config.flagChangeMs);
            await this.set(t.input, new Map(rest));
        }
        return { compareMark: mark };
    }
    /** The lineup lower third: the team's line-up from the bow to the stern (8–10 sailors, Floater too), on two screens. */
    lineupLtParts(teamId) {
        const crew = this.crewBowToStern(teamId).slice(0, 10);
        // two screens of at most five, as even as can be: 10 = 5 + 5, 9 = 5 + 4, 8 = 4 + 4
        const first = crew.length > 5 ? Math.ceil(crew.length / 2) : crew.length;
        return [crew.slice(0, first), crew.slice(first)].filter((p) => p.length);
    }
    /** The team's sailors (with a name) from the bow to the stern, Floater between Pit and Grinder, extra places last. */
    crewBowToStern(teamId, order = BOW_TO_STERN) {
        const all = crewOf(this.ctx, teamId).filter((s) => s.lastName || s.firstName);
        const rank = (slot) => { const i = order.indexOf(slot); return i < 0 ? order.length : i; };
        return all.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s.slot) - rank(b.s.slot) || a.i - b.i).map((x) => x.s);
    }
    /**
     * Lineup_lowerthird_9.gtzip: places 1–5 show five sailors, places 6–9 four (centred); a screen of five goes on 1–5,
     * a screen of four on 6–9, and the other places are emptied. NAME n = surname, POSITION n, PHOTO n; the bar is the team's lt_lineup_bar PNG.
     */
    lineupLtFields(teamId, part) {
        const parts = this.lineupLtParts(teamId);
        const crew = parts[part - 1] ?? [];
        const f = new Map();
        const five = crew.length >= 5;
        for (let i = 1; i <= 9; i++) {
            const s = five ? (i <= 5 ? crew[i - 1] : undefined) : (i > 5 ? crew[i - 6] : undefined);
            // I. SLADDER and 5 | MIDBOW
            f.set(`NAME ${i}.Text`, s ? [s.firstName.trim() ? `${s.firstName.trim()[0].toUpperCase()}.` : '', s.lastName.toUpperCase()].filter(Boolean).join(' ') : '');
            f.set(`POSITION ${i}.Text`, s ? [s.number, s.position.toUpperCase()].filter(Boolean).join(' | ') : '');
            f.set(`PHOTO ${i}.Source`, s?.photo ?? '');
        }
        const t = listTeams(this.ctx).find((x) => x.id === teamId);
        const bar = t && teamPictureFor(this.ctx, t, { w: 1280, h: 140, key: 'ltlineupbar', like: /lineupbar/, exact: true });
        if (bar)
            f.set('Bar.Source', bar);
        return f;
    }
    /** LINEUP LT <team>: the team's first five come in (from another team: a data change); the same key again: out. */
    async lineupLt(code) {
        const b = code ? this.teamRef(code) : this.boat(this.state.boat);
        const g = this.graphic('lineup5');
        const snap = await this.snapshot();
        const input = this.need(g, snap.inputs);
        const on = snap.overlays[g.overlay] === input.number;
        if (on && this.state.lineupTeam === b.id) {
            this.pushUndo(snap.overlays);
            await this.overlayOut(g.overlay, snap.overlays);
            this.patchState({ lineupPart: 0, lineupTeam: '' });
            return { out: 'lineup5' };
        }
        if (!this.lineupLtParts(b.id).length)
            throw badRequest(`No sailors in the ${b.code} line-up.`);
        await this.set(input, this.lineupLtFields(b.id, 1));
        if (!on)
            await this.bringIn(g, input, snap);
        this.patchState({ lineupPart: 1, lineupTeam: b.id });
        return { in: 'lineup5', team: b.code, part: 1 };
    }
    /** LINEUP LT 5 ⇄ 4: the lineup lower third on air swaps between its five and its four (a data change). */
    async lineupLtSwap() {
        const g = this.graphic('lineup5');
        const snap = await this.snapshot();
        const input = this.need(g, snap.inputs);
        const teamId = this.state.lineupTeam;
        if (snap.overlays[g.overlay] !== input.number || !teamId)
            throw badRequest('Bring a team’s LINEUP LT in first.');
        const parts = this.lineupLtParts(teamId).length;
        const part = this.state.lineupPart === 1 && parts > 1 ? 2 : 1;
        await this.set(input, this.lineupLtFields(teamId, part));
        this.patchState({ lineupPart: part });
        return { in: 'lineup5', part };
    }
    /**
     * Team lower third, qualified version: the same data and pictures as the team lower third with no photo (name, flag,
     * emblem, the team's bar) on its own title; only the bottom line reads QUALIFIED_TEXT.
     */
    async qualified(boat) {
        const b = this.teamRef(String(boat));
        const g = this.graphic('teamq');
        const snap = await this.snapshot();
        const input = this.need(g, snap.inputs);
        const lt = getLtConfig(this.ctx.db);
        const f = ltFields(this.ctx, lt, b.id, null);
        f.set(`${lt.fields.bottom}.Text`, QUALIFIED_TEXT);
        const out = this.lt.fitToTitle(input, f, b.id);
        // the bar of every other lower third (lowerthird PNG), not one guessed from this title
        const barField = ltRoles(lt.fields, input.fields).bar;
        const bar = this.lt.standardBar(b.id);
        if (barField && bar)
            out.set(barField, bar);
        // the team's sponsor on the tab above the bar, as on the team lower third with no photo
        this.lt.withSponsor(input, out, b.id);
        // titles with a field of their own for the line (QualifiedText, Qualified…) get it too
        for (const x of input.fields)
            if (/qualif/i.test(x) && x.endsWith('.Text') && !out.has(x))
                out.set(x, QUALIFIED_TEXT);
        await this.set(input, out);
        await this.bringIn({ ...g, overlay: lt.overlay }, input, snap);
        return { in: 'teamq', team: b.code };
    }
    tickerText() {
        const cfg = this.config;
        const sets = listGraphicSets(this.ctx.db, activeEvent(this.ctx.db).id, 'ticker');
        const id = this.state.tickerMode === 'end' ? cfg.tickerEnd : cfg.tickerNext;
        // unset: the fixed WARNING SIGNAL ticker before the next race, THANKS FOR WATCHING at the end
        const preset = this.state.tickerMode === 'end' ? 'thanks' : 'warning';
        const s = sets.find((x) => x.id === id) ?? sets.find((x) => x.data.preset === preset) ?? sets[0];
        return s ? tickerText(s.data, tickerAuto(this.ctx.db, activeEvent(this.ctx.db))) : '';
    }
    /**
     * What the bottom ticker in vMix shows now, as its messages (for the translated tickers): the version whose text it
     * is, else the text itself (one loop of it), so a text typed in vMix is translated too.
     */
    async tickerSource() {
        const { inputs } = await this.snapshot();
        const t = this.resolve(this.graphic('ticker'), inputs);
        const f = t && this.textField(t, /ticker|text/i);
        if (!t || !f)
            return null;
        const v = t.values?.[f] ?? '';
        if (!v.trim())
            return { messages: [], sep: '' };
        const auto = tickerAuto(this.ctx.db, activeEvent(this.ctx.db));
        for (const x of this.tickers())
            if (tickerText(x.data, auto) === v)
                return { messages: tickerMessages(x.data, auto), sep: x.data.separator || ' I ' };
        for (let n = 1; n <= v.length; n++)
            if (repeatLoop(v.slice(0, n)) === v)
                return { messages: [v.slice(0, n).trim()], sep: ' ' };
        return { messages: [v.trim()], sep: ' ' };
    }
    // ---------- actions ----------
    /** The rolling titles (a video) come in at once, held on their first frame, and play this long after the TITLES key. */
    titlesDelayMs = 3000;
    titlesTimer = null;
    /** TRACKING head to head of places "a-b" (e.g. 1-2): the pair is set, the lower third comes in (another pair on air: it
     * changes to this one); this pair on air already: it goes out. */
    async trackingH2h(arg) {
        const m = arg.match(/^(\d)-(\d)$/);
        if (!m)
            throw new Error('trkh2h: give two places, e.g. trkh2h:1-2');
        const cfg = (() => { try {
            return JSON.parse(getSetting(this.ctx.db, 'tracking.config') || '{}');
        }
        catch {
            return {};
        } })();
        const pair = [Number(m[1]), Number(m[2])];
        const g = this.graphic('trk_h2h');
        const snap = await this.snapshot();
        const input = this.need(g, snap.inputs);
        // the same pair again while it is on air: out (each H2H key is on / off)
        if (snap.overlays[g.overlay] === input.number && Array.isArray(cfg.h2h) && cfg.h2h[0] === pair[0] && cfg.h2h[1] === pair[1]) {
            this.pushUndo(snap.overlays);
            await this.overlayOut(g.overlay, snap.overlays);
            return { out: 'trk_h2h' };
        }
        setSetting(this.ctx.db, 'tracking.config', JSON.stringify({ ...cfg, h2h: pair }));
        const f = this.trackingFields?.('trk_h2h');
        if (f)
            await this.set(input, f);
        if (snap.overlays[g.overlay] !== input.number) {
            this.pushUndo(snap.overlays);
            await this.bringIn(g, input, snap);
        }
        return { ok: true };
    }
    /** TRACKING: the points bar of the leaderboard (its Page1 slides it out, Page2 takes it back) and until when its
     * numbers are rolling. Rolling: from 0 up to each boat's points over rollMs, row after row, like a counter. */
    trkPoints = { shown: false, rollUntil: 0 };
    rollMs = 1100;
    /** how long the leaderboard's own way in takes before its points bar may come out */
    pointsAfterInMs = 1300;
    /** BOARD + POINTS: on a leaderboard on air the bar slides out (or back in); with none on air the board comes in
     * and then the bar. A leaderboard title without the bar (older ssl_trk_leader): null, the separate title is used. */
    async leaderPoints() {
        const lg = this.graphic('trk_leader');
        const snap = await this.snapshot();
        const li = this.resolve(lg, snap.inputs);
        if (!li || !li.fields.some((f) => f.toLowerCase() === 'tot 1.text'))
            return null;
        const at = encodeURIComponent(li.key || li.number);
        const onAir = snap.overlays[lg.overlay] === li.number;
        if (onAir && this.trkPoints.shown) {
            await this.vmix(`?Function=TitleBeginAnimation&Input=${at}&Value=Page2`);
            this.trkPoints = { shown: false, rollUntil: 0 };
            return { out: 'trk_points' };
        }
        const f = this.trackingFields?.('trk_leader') ?? new Map();
        const tot = [...f].filter(([k]) => /^TOT \d+\.Text$/.test(k));
        // the bar comes out showing 0 (blank where a row has no boat)
        this.trkPoints = { shown: true, rollUntil: Date.now() + (onAir ? 0 : this.pointsAfterInMs) + this.rollMs + 1500 };
        const zeros = new Map(tot.map(([k, v]) => [k, v === '' ? '' : '0']));
        if (!onAir) {
            await this.set(li, new Map([...f].filter(([k]) => !k.startsWith('TOT ')).concat([...zeros])));
            await this.bringIn(lg, li, snap);
        }
        else
            await this.set(li, zeros);
        const run = async () => {
            if (!onAir)
                await this.wait(this.pointsAfterInMs);
            if (!this.trkPoints.shown)
                return;
            await this.vmix(`?Function=TitleBeginAnimation&Input=${at}&Value=Page1`);
            await this.wait(250); // the bar is half out
            await this.rollPoints(li, tot);
        };
        run().catch(() => { this.trkPoints.rollUntil = 0; });
        return { in: 'trk_points', input: li.title };
    }
    /** The points from 0 up to their value: about 14 steps, easing out, each row a little after the one above. */
    async rollPoints(input, tot) {
        const steps = 14;
        const stepMs = Math.max(20, Math.round(this.rollMs / steps));
        for (let i = 1; i <= steps; i++) {
            if (!this.trkPoints.shown)
                return;
            const m = new Map();
            tot.forEach(([k, v], r) => {
                const n = Number(v);
                if (v === '' || !Number.isFinite(n)) {
                    m.set(k, v);
                    return;
                }
                const p = Math.min(1, Math.max(0, (i / steps) * 1.3 - r * 0.1));
                m.set(k, String(i === steps ? n : Math.round(n * (1 - (1 - p) ** 3))));
            });
            await this.set(input, m);
            if (i < steps)
                await this.wait(stepMs);
        }
        this.trkPoints.rollUntil = Date.now() + 200;
    }
    /** when, after its out storyboard starts, the leaderboard's rows get their new boats and turn in again */
    swapAtMs = 300;
    /**
     * Places changed on the leaderboard on air: its rows turn out and in again with the new boats instead of a cut.
     * Page3 turns the rows out, Page4 in (Page5/Page6 on the distance board with its points bar out); the new boats
     * are written while the rows are out. Two storyboards: vMix plays only one animation of a kind per object in one,
     * so a row out and in again in the same page stayed hidden (7 Dec). false: not on air, or a title without these
     * pages (field SWAP2): push as usual.
     */
    async trackingSwap(moved, fields, id = 'trk_leader', rose = []) {
        const g = this.graphic(id);
        const snap = await this.snapshot();
        const input = this.resolve(g, snap.inputs);
        const rows = moved.filter((k) => k >= 1 && k <= 4);
        if (!input || snap.overlays[g.overlay] !== input.number || !rows.length)
            return false;
        if (swapCopies(input).length)
            return this.swapRows(id, input, rows, rose, fields);
        if (id === 'trk_points' || !input.fields.some((f) => f.toLowerCase() === 'swap2.text'))
            return false;
        const out = id === 'trk_leader' && this.trkPoints.shown ? 5 : 3;
        const at = encodeURIComponent(input.key || input.number);
        await this.vmix(`?Function=TitleBeginAnimation&Input=${at}&Value=Page${out}`);
        await this.wait(this.swapAtMs);
        await this.pushTracking(id, fields);
        await this.vmix(`?Function=TitleBeginAnimation&Input=${at}&Value=Page${out + 1}`);
        return true;
    }
    /** a change of places that runs (swapRows): its rows are not written by the 1 s sync until `rowsUntil`, and its
     * copies are not blanked until `copiesUntil` */
    trkSwap = { id: '', rows: [], rowsUntil: 0, copiesUntil: 0 };
    /** the running change of places (tests wait for it) */
    swapRun = Promise.resolve();
    /** after the copies of the rows are written, before the swap page starts (vMix loads their pictures) */
    swapLoadMs = 250;
    /** after the rows themselves are written again under the copies, before the copies go (vMix loads the new bars) */
    swapSettleMs = 400;
    /** from the swap page's start until its new rows have wiped in (title: SWAP_HOLD 0.35 s + 3 × 0.05 s + 0.42 s) */
    swapDoneMs = 1000;
    /**
     * Places changed on a leaderboard on air, in a title with the swap copies (SWAP3, build_tracking.py swap_sets):
     * only the rows whose boat changed move. Each row k has three empty copies over it: OLD (X…), UP (U…: a boat that
     * gained places) and DOWN (D…: one that lost them). The row as vMix has it goes into OLD (nothing changes on
     * screen), the swap page starts (it waits 0.35 s), the new boat goes into UP or DOWN and the row under OLD is blanked;
     * the new boat wipes in from the side it came from while the old one fades. Then the row itself is written again
     * under it and the copies are blanked. It runs on its own: the 1 s sync goes on (leaving these rows alone).
     */
    swapRows(id, input, rows, rose, fields) {
        if (this.trkSwap.id === id && Date.now() < this.trkSwap.copiesUntil)
            return true; // one at a time: the next sync writes the rows
        const page = id === 'trk_leader' ? (this.trkPoints.shown ? 'Page4' : 'Page3') : id === 'trk_names' ? 'Page3' : 'Page1';
        const now = new Map([...this.trackingFor(id, input, fields)].map(([k, v]) => [k.toLowerCase(), v]));
        const copies = swapCopies(input).filter(([, , k]) => rows.includes(k));
        const old = new Map(), into = new Map(), blank = new Map();
        // the row's bar is never taken away or copied (Adam, 8 Dec: the bars flickered): it stays under the old boat's
        // text, the new boat's bar wipes in over it, and it changes under the copies once they cover it. The bar that wipes
        // in is the new boat's drawn solid on the panel's colour (~ROWBG k.Solid): the bars are see-through, and the old one
        // shone through the new one while it wiped in (Adam, 9 Dec: the bars brightened)
        const isBar = (f) => /ROWBG \d\.Source$/i.test(f);
        for (const [copy, row, k] of copies) {
            const was = input.values?.[row] ?? '';
            if (copy[0] === 'X' && !isBar(row))
                old.set(copy, was);
            if (copy[0] === (rose.includes(k) ? 'U' : 'D')) {
                const solid = isBar(row) ? now.get(`~rowbg ${k}.solid`) : undefined;
                into.set(copy, solid || (now.get(row.toLowerCase()) ?? was));
            }
            blank.set(copy, '');
        }
        // the texts as before (Adam, 9 Dec: blanking a row's text early and the copies' texts right after the row's came
        // back played the title's data change on them: they went, came back late, went again): the row under OLD blanked as
        // the page starts, the copies once the row is back
        const under = new Map(copies.filter(([c, row]) => c[0] === 'X' && !isBar(row)).map(([, row]) => [row, '']));
        const t0 = Date.now();
        this.trkSwap = { id, rows, rowsUntil: t0 + 5000, copiesUntil: t0 + 6000 };
        const at = encodeURIComponent(input.key || input.number);
        const run = (async () => {
            try {
                await this.set(input, old);
                await this.wait(this.swapLoadMs);
                await this.vmix(`?Function=TitleBeginAnimation&Input=${at}&Value=${page}`);
                const started = Date.now();
                await this.set(input, new Map([...into, ...under]));
                await this.wait(Math.max(0, this.swapDoneMs - (Date.now() - started)));
                // the rows themselves again, under the new boats (the latest fields: a second may have passed)
                this.trkSwap.rowsUntil = 0;
                await this.pushTracking(id, this.trackingFields?.(id) ?? fields);
                await this.wait(this.swapSettleMs);
                await this.set(input, blank);
            }
            finally {
                this.trkSwap.rowsUntil = 0;
                this.trkSwap.copiesUntil = 0;
            }
        })();
        this.swapRun = run.catch(() => { });
        return true;
    }
    /**
     * A boat rounded the mark: the split times board on air grows to `rows` rows. Page1–Page4 of the title wipe the
     * new row's background and its rounded bottom down from the row above, the row follows and the wrap glints; the
     * fields (the strips, the bottom, the row) are written as it starts. false: not on air, or an older title (no GROWS).
     */
    async trackingGrow(rows, fields, id = 'trk_marks') {
        const g = this.graphic(id);
        const snap = await this.snapshot();
        const input = this.resolve(g, snap.inputs);
        if (!input || snap.overlays[g.overlay] !== input.number || rows < 1 || rows > 4 || !input.fields.some((f) => f.toLowerCase() === 'grows.text'))
            return false;
        await this.vmix(`?Function=TitleBeginAnimation&Input=${encodeURIComponent(input.key || input.number)}&Value=Page${rows}`);
        this.cutFlash(input, 'grow', rows - 1); // the row below the cut line: the line flashes in with it
        // the board's pictures first, straight away (the page waits a moment before its wipe so vMix has them loaded and
        // the glint runs round the board as it grows); the old bottom stays until the new strip has covered it
        const oldCap = `CAP ${rows - 1}.Source`;
        const now = new Map([...fields].filter(([k]) => k !== oldCap));
        await this.set(input, new Map([...now].filter(([k]) => /^(SB|CAP) \d+\.Source$/.test(k))));
        await this.set(input, now);
        setTimeout(() => { void this.set(input, new Map([[oldCap, fields.get(oldCap) ?? '']])).catch(() => { }); }, this.capClearMs);
        return true;
    }
    /** when the old rounded bottom of the split times board goes, after the new row's strip has wiped down over it */
    capClearMs = 900;
    /** after the split times board has come in, the wrap's turn round it (Page5 + its rows: its height is known only now) */
    marksWrapAfterMs = 950;
    /**
     * TRACKING: the names board (ssl_trk_leader_names) shows either the full names (TEAM n) or the codes, rankings and
     * distances. Its Page1 rolls the names up into the codes and pops the distances, Page2 unrolls them; the fields of
     * the state on air are written round them (both for `flipMs`, while one wipes out and the other in).
     */
    trkNames = { codes: false, both: 0 };
    flipMs = 750;
    static NAME_OFF = /^(CODE|RANK|RANKH|GAP|GAPN|GAPU|GAPW|GAPT|SPEED) \d+\.Text$/;
    namesFields(f) {
        if (Date.now() < this.trkNames.both)
            return f;
        return new Map([...f].map(([k, v]) => [k, this.trkNames.codes ? (/^TEAM \d+\.Text$/.test(k) ? '' : v) : (Show.NAME_OFF.test(k) ? '' : v)]));
    }
    /** NAMES ⇄ METRES: on air, roll the names up into codes + distances, or back; off air, the names board comes in. */
    async namesFlip() {
        const g = this.graphic('trk_names');
        const snap = await this.snapshot();
        const input = this.need(g, snap.inputs);
        if (snap.overlays[g.overlay] !== input.number)
            return this.toggle('trk_names');
        const codes = !this.trkNames.codes;
        this.trkNames = { codes, both: Date.now() + this.flipMs };
        await this.vmix(`?Function=TitleBeginAnimation&Input=${encodeURIComponent(input.key || input.number)}&Value=Page${codes ? 1 : 2}`);
        // the incoming state's fields right as its storyboard starts (they wipe in from there), the old ones blanked after it
        const f = this.trackingFields?.('trk_names');
        if (f)
            await this.set(input, f);
        setTimeout(() => { const now = this.trackingFields?.('trk_names'); if (now)
            void this.pushTracking('trk_names', now).catch(() => { }); }, this.flipMs + 50);
        return { names: codes ? 'codes' : 'names' };
    }
    /** FINALIST / MEDALS: how long their way out takes (the titles' FINOFF / MEDOFF storyboards) before the fields are blanked */
    finalistOutMs = 450;
    trackingFlag(key) {
        try {
            return !!JSON.parse(getSetting(this.ctx.db, 'tracking.config') || '{}')[key];
        }
        catch {
            return false;
        }
    }
    finalistOn() { return this.trackingFlag('finalist'); }
    /**
     * FINALIST (Adam, 12 Dec): the tabs beside the places that go on (knockout races) slide out of the leaderboard, the
     * names board and timing at mark, or back in. MEDALS (13 Dec): gold, silver and bronze under the first three places
     * of those and of the result. Their storyboards run when FINON / FINOFF (MEDON / MEDOFF) change, hidden fields of
     * the titles: in, the trigger and then the fields (fields.ts knockoutFields); out, the trigger, and the fields blanked
     * once it has run. Titles without them are left alone.
     */
    finalistFlip() { return this.sentinelFlip('finalist', 'FIN', ['trk_leader', 'trk_names', 'trk_marks']); }
    medalsFlip() { return this.sentinelFlip('medals', 'MED', ['trk_leader', 'trk_names', 'trk_marks', 'trk_finish']); }
    async sentinelFlip(key, sentinel, ids) {
        let cfg = {};
        try {
            cfg = JSON.parse(getSetting(this.ctx.db, 'tracking.config') || '{}');
        }
        catch { /* defaults */ }
        const on = !cfg[key];
        const snap = await this.snapshot();
        const trigger = `${sentinel}ON.Text`.toLowerCase();
        const titles = ids
            .map((id) => ({ id, input: this.resolve(this.graphic(id), snap.inputs) }))
            .filter((t) => !!t.input && t.input.fields.some((f) => f.toLowerCase() === trigger));
        const token = Date.now().toString(36);
        const write = async () => {
            for (const t of titles) {
                const f = this.trackingFields?.(t.id);
                if (f)
                    await this.set(t.input, this.trackingFor(t.id, t.input, f));
            }
        };
        if (on) {
            setSetting(this.ctx.db, 'tracking.config', JSON.stringify({ ...cfg, [key]: true }));
            for (const t of titles)
                await this.set(t.input, new Map([[`${sentinel}ON.Text`, token]]));
            await write();
        }
        else {
            for (const t of titles)
                await this.set(t.input, new Map([[`${sentinel}OFF.Text`, token]]));
            await new Promise((r) => setTimeout(r, this.finalistOutMs));
            let now = {};
            try {
                now = JSON.parse(getSetting(this.ctx.db, 'tracking.config') || '{}');
            }
            catch { /* defaults */ }
            setSetting(this.ctx.db, 'tracking.config', JSON.stringify({ ...now, [key]: false }));
            await write();
        }
        return { [key]: on, titles: titles.map((t) => t.id) };
    }
    /** the BOARD + POINTS key lit: its own title on air, or the leaderboard with its points bar out */
    trkPointsOn(isOn) { return isOn('trk_points') || (isOn('trk_leader') && this.trkPoints.shown); }
    async toggle(id) {
        if (id === 'break')
            return this.toggleBreak();
        if (id === 'trk_points') {
            const r = await this.leaderPoints();
            if (r)
                return r;
        }
        if (id === 'trk_leader')
            this.trkPoints = { shown: false, rollUntil: 0 }; // in: the bar comes in hidden; out: gone
        if (id === 'trk_names')
            this.trkNames = { codes: false, both: 0 }; // in: with the full names
        if (id === 'results' && this.config.fleetId) {
            const { inputs } = await this.snapshot();
            if (this.ownResults(this.config.fleetId, inputs))
                return this.resultsGroup(this.config.fleetId);
        }
        const g = this.graphic(id);
        const snap = await this.snapshot();
        const input = this.need(g, snap.inputs);
        if (snap.overlays[g.overlay] === input.number) {
            if (this.titlesTimer) {
                clearTimeout(this.titlesTimer);
                this.titlesTimer = null;
            }
            this.pushUndo(snap.overlays);
            await this.overlayOut(g.overlay, snap.overlays);
            return { out: g.id };
        }
        await this.fill(g, input);
        if (id === 'cbvela' || id === 'racecommittee') {
            // the film from its start each time
            const at = encodeURIComponent(input.key || input.number);
            await this.vmix(`?Function=Restart&Input=${at}`);
            await this.bringIn(g, input, snap);
            await this.vmix(`?Function=Play&Input=${at}`);
            return { in: g.id, input: input.title };
        }
        if (id === 'titles' && this.titlesDelayMs > 0) {
            // the transition in at once; the video waits on its first frame (vMix may start it as it comes in)
            const at = encodeURIComponent(input.key || input.number);
            await this.vmix(`?Function=Pause&Input=${at}`);
            await this.vmix(`?Function=Restart&Input=${at}`);
            await this.bringIn(g, input, snap);
            await this.vmix(`?Function=Pause&Input=${at}`);
            if (this.titlesTimer)
                clearTimeout(this.titlesTimer);
            this.titlesTimer = setTimeout(() => {
                this.titlesTimer = null;
                this.vmix(`?Function=Play&Input=${at}`).catch(() => { });
            }, this.titlesDelayMs);
            return { in: g.id, input: input.title, playInMs: this.titlesDelayMs };
        }
        await this.bringIn(g, input, snap);
        if ((id === 'trk_marks' || id === 'trk_marks_points') && input.fields.some((f) => f.toLowerCase() === 'grows.text')) {
            let rows = 0;
            const f = this.trackingFields?.(id);
            while (rows < 4 && f?.get(`CODE ${rows + 1}.Text`))
                rows++;
            const at = encodeURIComponent(input.key || input.number);
            setTimeout(() => { this.vmix(`?Function=TitleBeginAnimation&Input=${at}&Value=Page${5 + rows}`).catch(() => { }); }, this.marksWrapAfterMs);
        }
        return { in: g.id, input: input.title };
    }
    async commentator(role) {
        const roles = { host: ['host commentator'], guest: ['guest commentator', 'guest'], water: ['on-water commentator'], studio: ['host commentator'] };
        const want = roles[role] ?? [role.toLowerCase()];
        const ev = activeEvent(this.ctx.db).id;
        const people = listPeople(this.ctx, ev).filter((p) => want.includes((p.role || '').toLowerCase()) && (p.name || p.surname));
        if (!people.length)
            throw badRequest(`Nobody with the role ${want[0]} in People (General graphics).`);
        return this.personLt(people[0]);
    }
    /** People in General graphics with a name, in their order (PEOPLE page: a key each). */
    people() { return this.cached('people', () => listPeople(this.ctx, activeEvent(this.ctx.db).id).filter((p) => p.name || p.surname)); }
    /** A person's lower third (PEOPLE key by position): their name and title, the photo title when they have a photo. */
    async person(n) {
        const p = this.people()[Number(n) - 1];
        if (!p)
            throw badRequest(`No person ${n} in People (General graphics).`);
        return this.personLt(p);
    }
    async personLt(p) {
        const g = this.graphic('comm');
        const snap = await this.snapshot();
        const photo = p.photo ? img(p.photo) : '';
        const withPhoto = photo ? this.resolve({ ...g, inputs: g.inputs.slice(0, 1) }, snap.inputs) : undefined;
        const input = withPhoto ?? this.resolve({ ...g, inputs: g.inputs.slice(1) }, snap.inputs) ?? this.need(g, snap.inputs);
        const lf = getLtConfig(this.ctx.db).fields;
        const f = this.lt.fitToTitle(input, new Map([[`${lf.top}.Text`, personName(p)], [`${lf.bottom}.Text`, (p.role || '').toUpperCase()], [`${lf.photo}.Source`, photo]]), null);
        // on-air swap of the same title animates; a different title comes in on the overlay
        await this.set(input, f);
        await this.bringIn({ ...g }, input, snap);
        return { in: 'comm', input: input.title, person: p.name };
    }
    async lineup(boat) {
        const b = this.teamRef(String(boat));
        const g = this.graphic('lineup');
        const snap = await this.snapshot();
        const lu = loadLineup(this.ctx.db, activeEvent(this.ctx.db).id, b.id).data;
        const input = this.need(g, snap.inputs, { crew: lu.rows.filter((r) => r.firstName || r.lastName).length });
        const team = listTeams(this.ctx).find((t) => t.id === b.id);
        const a = team.assets;
        const crew = new Map(crewOf(this.ctx, b.id).map((s) => [s.slot, s]));
        const f = new Map([['Flag.Source', lineupFlag(this.ctx, team.code, img(a.flag_big))], ['Emblem.Source', img(a.emblem_light)],
            ['TeamName.Text', (lu.teamName || team.name).toUpperCase()], ['LineupText.Text', lu.title]]);
        // titles that number the trimmers 1 and 2 (Trimmer1NAME = Trimmer 1, Trimmer2NAME = Trimmer 2, TrimmerPHOTO1/2)
        const twoTrimmers = input.fields.some((x) => /^Trimmer2/i.test(x));
        const names = (d) => {
            if (!twoTrimmers || (d.key !== 'Trimmer' && d.key !== 'Trimmer1'))
                return d.fields;
            const n = d.key === 'Trimmer' ? 1 : 2;
            return { name: `Trimmer${n}NAME`, surname: `Trimmer${n}SURNAME`, number: `Trimmer${n}NUMBER`, position: `Trimmer${n}POSITION`, photo: `TrimmerPHOTO${n}` };
        };
        for (const d of slotDefs(lu.extra)) {
            const r = lu.rows.find((x) => x.slot === d.key);
            const s = crew.get(d.key);
            const fl = names(d);
            f.set(`${fl.name}.Text`, (r?.firstName ?? '').toUpperCase());
            f.set(`${fl.surname}.Text`, (r?.lastName ?? '').toUpperCase());
            f.set(`${fl.number}.Text`, r?.number ?? '');
            f.set(`${fl.position}.Text`, (r?.position ?? '').toUpperCase());
            f.set(`${fl.photo}.Source`, s?.photo ?? '');
        }
        // boards with numbered places (Team_lineup_8/9/10: S1 = bow … S10 = stern): the crew from the bow, whoever sails
        if (input.fields.some((x) => /^S1NAME\.Text$/i.test(x))) {
            const rows = new Map(lu.rows.map((r) => [r.slot, r]));
            const crewList = this.crewBowToStern(b.id, BOARD_BOW_TO_STERN);
            for (let n = 1; n <= 12; n++) {
                const s = crewList[n - 1];
                const r = s ? rows.get(s.slot) : undefined;
                f.set(`S${n}NAME.Text`, (s?.firstName ?? '').toUpperCase());
                f.set(`S${n}SURNAME.Text`, (s?.lastName ?? '').toUpperCase());
                f.set(`S${n}NUMBER.Text`, s?.number ?? '');
                f.set(`S${n}POSITION.Text`, ((r?.position || s?.position) ?? '').toUpperCase());
                f.set(`S${n}PHOTO.Source`, s?.photo ?? '');
            }
        }
        // the box behind each photo (HelmBG, Trimmer1BG…): the team's lineup_photo_left/right from the PNG generator, when there is one
        // left: colour on the left (the team's Line-up tab picks the side); the right one mirrors it
        const side = lu.photoSide === 'right' ? 'right' : 'left';
        const square = teamPictureFor(this.ctx, team, { w: 211, h: 135, key: `lineupphoto${side}`, exact: true })
            ?? teamPictureFor(this.ctx, team, { w: 211, h: 135, key: 'lineupphoto', like: /lineup|photobg|square/ });
        if (square)
            for (const x of input.fields)
                if (/^\w+BG\.Source$/i.test(x) && !/^BG\.Source$/i.test(x))
                    f.set(x, square);
        // the big panel (BG): only a team with sponsor logos gets the generator's Lineup sponsor panel with their logos;
        // every other team keeps the title's own BG. What the BG held before our first change is remembered (per title)
        // and put back for the next team without sponsors.
        const bgField = input.fields.find((x) => /^BG\.Source$/i.test(x));
        let back = '';
        if (bgField) {
            const t = team;
            const cur = input.values?.[bgField] ?? '';
            const ours = (v) => /Line-up panels/i.test(v);
            const origKey = `lineupPanel.original.${input.title}`;
            const id = input.key || String(input.number);
            if (hasSponsorLogos(this.ctx, t)) {
                if (cur && !ours(cur))
                    setSetting(this.ctx.db, origKey, cur);
                // Team_lineup_10 has its lowest cards further down
                const kind = stripFor(input.fields.filter((x) => /SURNAM\w*\.Text$/i.test(x)).length);
                const bg = lineupPanelFor(this.ctx, t, kind);
                if (bg) {
                    f.set(bgField, bg);
                    this.partnersShown.add(id);
                }
            }
            else if (ours(cur) || this.partnersShown.has(id)) {
                // the title's own BG as vMix showed it (only a full path: a bare name from inside the GTZIP is not a file vMix
                // can load again), else the plain panel
                const orig = getSetting(this.ctx.db, origKey);
                back = (/^([a-z]:[\\/]|\\\\|\/)/i.test(orig) ? orig : '') || lineupPanelFor(this.ctx, { code: '', assets: {} }) || '';
                this.partnersShown.delete(id);
            }
        }
        // a title with its own label over the logos (team partners): one partner or several, nothing without sponsors
        const labelField = input.fields.find((x) => /^team\s*partners?\.Text$/i.test(x));
        if (labelField) {
            const n = lineupLogos(this.ctx, { code: team.code, assets: team.assets ?? {} }).length;
            f.set(labelField, n ? partnersLabel(n) : '');
        }
        await this.set(input, f);
        // the panel on its own: a picture vMix cannot load (500) never keeps the line-up off air
        if (bgField && back) {
            try {
                await this.set(input, new Map([[bgField, back]]));
            }
            catch (e) {
                const plain = lineupPanelFor(this.ctx, { code: '', assets: {} });
                setSetting(this.ctx.db, `lineupPanel.original.${input.title}`, ''); // not that picture again
                this.log(`Line-up ${input.title}: vMix cannot load the BG picture ${back} (${e?.message ?? e})${plain && plain !== back ? '; the plain panel instead' : ''}`);
                if (plain && plain !== back)
                    await this.set(input, new Map([[bgField, plain]])).catch(() => undefined);
            }
        }
        await this.bringIn(g, input, snap);
        return { in: 'lineup', team: b.code, input: input.title };
    }
    tickers() { return this.cached('tickers', () => listGraphicSets(this.ctx.db, activeEvent(this.ctx.db).id, 'ticker')); }
    /** An announcement by key: its position (bug:3), its version id, or THANKS (old keys: the Thanks ticker). */
    announcement(which) {
        const list = this.announcements();
        // by position on BUGS OFTEN (o3) or BUGS RARE (r3)
        const m = which.match(/^([or])(\d+)$/i);
        if (m)
            return list.filter((x) => isOften(x) === (m[1].toLowerCase() === 'o'))[Number(m[2]) - 1];
        return list.find((x) => x.id === which) ?? (/^\d+$/.test(which) ? list[Number(which) - 1] : undefined);
    }
    /** The bug's text and icon, by the title's field names (TEXT; Race flag, ICON, FLAG, STAR… but not icon_background). */
    bugFields(input, data) {
        const f = new Map();
        const text = this.textField(input, /text/i);
        if (text)
            f.set(text, (data.text ?? '').toUpperCase());
        const pics = input.fields.filter((x) => x.endsWith('.Source') && !/background|\bbg\b|_bg|bar/i.test(x));
        const icon = [/race ?flag/i, /^icon\./i, /flag/i, /icon/i, /star/i, /logo/i].map((re) => pics.find((x) => re.test(x))).find(Boolean);
        if (icon)
            f.set(icon, imagePath(this.ctx.db, this.ctx.assetsDir, data.icon));
        return f;
    }
    /** The bug's data by the Announcement bug GTZIP's own field names (TEXT; the flag as Race flag or icon). */
    bugBlind(data) {
        const icon = imagePath(this.ctx.db, this.ctx.assetsDir, data.icon);
        return new Map([['TEXT.Text', (data.text ?? '').toUpperCase()], ['Race flag.Source', icon], ['icon.Source', icon]]);
    }
    /** Announcement bug: its text and icon go into the title, then it comes in; the same key again takes it out. */
    async bug(which) {
        if (which === 'thanks')
            return this.ticker('thanks');
        const a = this.announcement(which);
        if (!a)
            throw badRequest(`No announcement ${which}. Add it under General graphics → Announcements.`);
        const g = this.graphic('bug');
        const snap = await this.snapshot();
        const input = this.need(g, snap.inputs);
        const on = snap.overlays[g.overlay] === input.number;
        if (on && this.state.bugId === a.id) {
            this.pushUndo(snap.overlays);
            await this.overlayOut(g.overlay, snap.overlays);
            this.patchState({ bugId: '' });
            return { out: 'bug' };
        }
        const used = (await this.setOrExplain(input, g, this.bugFields(input, a.data), () => this.bugBlind(a.data))) ?? input;
        const text = (a.data.text || a.name).toUpperCase();
        this.patchState({ bug: text, bugId: a.id });
        await this.bringIn(g, used, snap);
        return { in: 'bug', text };
    }
    /** A ticker version by key: position (ticker:2), version id or fixed ticker (thanks, warning, delay, custom). */
    tickerVersion(which) {
        const list = this.tickers();
        return list.find((x) => x.id === which) ?? list.find((x) => x.data.preset === which) ?? (/^\d+$/.test(which) ? list[Number(which) - 1] : undefined);
    }
    /** Ticker of one version (Tickers in General graphics): its text goes in, then it comes in; again = out. */
    async ticker(which) {
        const t = this.tickerVersion(which);
        if (!t)
            throw badRequest(`No ticker ${which}. Add it under General graphics → Tickers.`);
        const g = this.graphic('ticker');
        const snap = await this.snapshot();
        const input = this.need(g, snap.inputs);
        const on = snap.overlays[g.overlay] === input.number;
        // the break scene on air: the ticker on its channel goes out, takes the text and comes back in
        if (this.breakOnAir(snap)) {
            const text = await this.swapTicker(t, input, snap.overlays);
            return { in: 'ticker', text, scene: true };
        }
        if (on && this.state.tickerId === t.id) {
            this.pushUndo(snap.overlays);
            await this.overlayOut(g.overlay, snap.overlays);
            this.patchState({ tickerId: '' });
            return { out: 'ticker' };
        }
        const text = tickerText(t.data, tickerAuto(this.ctx.db, activeEvent(this.ctx.db)));
        await this.set(input, new Map([[this.textField(input, /ticker|text/i) ?? '', text]]));
        this.patchState({ tickerId: t.id });
        if (!on)
            await this.bringIn(g, input, snap);
        return { in: 'ticker', text };
    }
    topTickers() { return this.cached('topTickers', () => listGraphicSets(this.ctx.db, activeEvent(this.ctx.db).id, 'tickertop')); }
    /** A top ticker version by key: its position (tickertop:2) or its version id. */
    tickerTopVersion(which) {
        const list = this.topTickers();
        return list.find((x) => x.id === which) ?? (/^\d+$/.test(which) ? list[Number(which) - 1] : undefined);
    }
    /** Top ticker of one version (General graphics → Top ticker): its text goes in, then it comes in; again = out; on air another one is a data change. */
    async tickerTop(which) {
        const t = this.tickerTopVersion(which);
        if (!t)
            throw badRequest(`No top ticker ${which}. Add it under General graphics → Top ticker.`);
        const g = this.graphic('tickertop');
        const snap = await this.snapshot();
        const input = this.need(g, snap.inputs);
        const on = snap.overlays[g.overlay] === input.number;
        if (on && this.state.tickerTopId === t.id) {
            this.pushUndo(snap.overlays);
            await this.overlayOut(g.overlay, snap.overlays);
            return { out: 'tickertop' };
        }
        const text = tickerText(t.data, tickerAuto(this.ctx.db, activeEvent(this.ctx.db)));
        await this.set(input, new Map([[this.textField(input, /ticker|text/i) ?? '', text]]));
        this.patchState({ tickerTopId: t.id });
        if (!on)
            await this.bringIn(g, input, snap);
        return { in: 'tickertop', text };
    }
    /** A lower third key: what was on air before it comes back with UNDO, unless only the words changed on the title there. */
    async lowerThird(show, team = '') {
        if (team)
            this.teamRef(team); // an unknown team or an empty place is refused before vMix is asked
        const { overlays } = await this.snapshot();
        try {
            const r = await show();
            if (r.cameIn)
                this.pushUndo(overlays);
            return r;
        }
        catch (e) {
            // the board may be out already when vMix fails: then that comes back with UNDO
            this.invalidate();
            const now = await this.snapshot().catch(() => null);
            if (now && JSON.stringify(now.overlays) !== JSON.stringify(overlays))
                this.pushUndo(overlays);
            throw e;
        }
    }
    /** Lower thirds of a sailor on the selected boat, by key index (1–16, sorted by shirt number) or by shirt number. */
    async sailor(index, shirt) {
        const list = this.sailors();
        const s = shirt ? list.find((x) => x.number === shirt) : list[(index ?? 0) - 1];
        if (!s)
            throw badRequest(shirt ? `No sailor with number ${shirt} in ${this.boats()[this.state.boat - 1]?.code ?? 'this team'}.` : 'No sailor on this key.');
        const b = this.boat(this.state.boat);
        const mode = this.state.photo;
        const snap = await this.snapshot();
        await this.clearForSailor(snap);
        // photo mode: the lower thirds pick the photo title when the sailor has a photo; OFF forces the other one
        if (mode === 'off' && s.photo)
            return this.lt.showSailor(b.code, s.slot, { forceNoPhoto: true });
        return this.lt.showSailor(b.code, s.slot);
    }
    /** A place of a team's line-up (its page's keys): the sailor on it now, with the photo mode of the tab. */
    async sailorOf(code, slot) {
        const t = this.teamRef(code);
        this.lt.findSailor(t.code, slot); // an empty place is refused before anything goes off the air
        const snap = await this.snapshot();
        await this.clearForSailor(snap);
        return this.lt.showSailor(t.code, slot, { forceNoPhoto: this.state.photo === 'off' });
    }
    /** Is this vMix input one of the lower third titles (photo / no photo)? */
    isLtTitle(input) {
        const cfg = getLtConfig(this.ctx.db);
        const name = (input?.title ?? '').toLowerCase().replace(/\.gtzip$/, '');
        return !!name && [cfg.photoInput, cfg.noPhotoInput].some((x) => x && x.toLowerCase() === name);
    }
    /**
     * Before a sailor's lower third: a board on OV1 goes out; a lower third stays on, so the next sailor is only a data
     * change (taking it out first left its photo in the title, and the next one waited ~3 s for that photo to fly away).
     */
    async clearForSailor(snap) {
        const on = snap.overlays[1];
        if (!on)
            return;
        const input = snap.inputs.find((i) => i.number === on);
        if (getLtConfig(this.ctx.db).overlay === 1 && this.isLtTitle(input))
            return;
        await this.overlayOut(1, snap.overlays);
    }
    async undo() {
        const st = this.state;
        const prev = st.undo.at(-1);
        if (!prev)
            throw badRequest('Nothing to undo.');
        // a lower third on its way out (its photo flies first) stays: the OUT is what is taken back
        this.lt.keepOnAir();
        const snap = await this.snapshot();
        const keep = this.mixChannels();
        const want = (n) => (prev[n] ? this.undoInput(prev, n, snap.inputs) : undefined);
        const back = new Set(Array.from({ length: 8 }, (_, i) => want(i + 1)?.number).filter(Boolean));
        for (let n = 1; n <= 8; n++) {
            if (keep.includes(n))
                continue; // the clean break Mix's channels: never back onto the program
            const input = want(n), now = snap.overlays[n] ?? '';
            if (input?.number === now || (!input && !now)) {
                if (input)
                    await this.lt.photoBack(input);
                continue;
            }
            // an input that goes to another channel leaves this one at once, so it comes in there with its animation
            if (!input && back.has(now))
                await this.vmix(`?Function=OverlayInput${n}Off`);
            else if (!input)
                await this.overlayOut(n, snap.overlays);
            else {
                await this.overlayIn(n, input, snap.overlays);
                await this.lt.photoBack(input);
            }
        }
        // the break scene back on air switches its boards again; off air nothing does
        const overlays = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, want(i + 1)?.number ?? '']));
        if (!this.breakOnAir({ inputs: snap.inputs, overlays }))
            this.stopRotation();
        else if (this.config.breakAuto && !this.rotation)
            this.startRotation();
        this.patchState({ undo: st.undo.slice(0, -1) });
        return { restored: prev };
    }
    /** OUT: whatever is on OV1 goes out with its animation (a lower third through its own out, so its photo flies down first). */
    async layerOut() {
        const s = await this.snapshot();
        const on = s.overlays[1];
        if (!on)
            return { out: '' };
        this.pushUndo(s.overlays);
        const cfg = getLtConfig(this.ctx.db);
        const input = s.inputs.find((i) => i.number === on);
        const name = (input?.title ?? '').toLowerCase().replace(/\.gtzip$/, '');
        if (cfg.overlay === 1 && [cfg.photoInput, cfg.noPhotoInput].some((x) => x && x.toLowerCase() === name))
            await this.lt.out();
        else
            await this.overlayOut(1, s.overlays);
        return { out: name };
    }
    /** The overlay channels that hold a TRACKING GFX title now. */
    trackingChannels(snap) {
        const trk = new Set(this.graphics().filter((g) => g.id.startsWith('trk_')).flatMap((g) => {
            const i = this.resolve(g, snap.inputs);
            return i ? [i.number, ...copiesOf(i, snap.inputs).map((c) => c.number)] : [];
        }));
        // any ssl_trk_* title (a projected board of another width too)
        for (const i of snap.inputs)
            if (/^ssl_trk_/i.test(i.title))
                trk.add(i.number);
        return Array.from({ length: 8 }, (_, n) => n + 1).filter((n) => snap.overlays[n] && trk.has(snap.overlays[n]));
    }
    /** ALL GFX OUT: every graphic out, except the loop on its channels (5 and 6) and the TRACKING GFX titles. */
    async allOut() {
        this.stopRotation();
        const snap = await this.snapshot();
        this.pushUndo(snap.overlays);
        const c = this.config;
        const keep = [...new Set([...this.mixChannels(), c.mixBoardLayer, c.mixLbarLayer].filter((n) => n > 0)), ...this.trackingChannels(snap)];
        for (let n = 1; n <= 8; n++)
            if (!keep.includes(n))
                await this.overlayOut(n, snap.overlays);
        return { allOut: true };
    }
    /** TRACKING OUT: every TRACKING GFX title out (the other graphics stay). */
    async trackingOut() {
        const snap = await this.snapshot();
        const out = this.trackingChannels(snap);
        if (!out.length)
            return { trackingOut: [] };
        this.pushUndo(snap.overlays);
        for (const n of out)
            await this.overlayOut(n, snap.overlays);
        this.trkPoints = { shown: false, rollUntil: 0 };
        this.trkNames = { codes: false, both: 0 };
        return { trackingOut: out };
    }
    /**
     * TOP LEFT OFF: every graphic of the top left corner out (the small boards: leaderboard, names board, + points,
     * group projected in any width, timing at mark); the clock, the large boards and the rest stay.
     */
    async topLeftOut() {
        const snap = await this.snapshot();
        const ids = new Set(TOP_LEFT);
        const mine = new Set(this.graphics().filter((g) => ids.has(g.id)).flatMap((g) => {
            const i = this.resolve(g, snap.inputs);
            return i ? [i.number, ...copiesOf(i, snap.inputs).map((c) => c.number)] : [];
        }));
        // their titles of other names too (a projected board of another width, a leaderboard picked by its own name)
        for (const i of snap.inputs)
            if (/^ssl_trk_(?:leader|names|leader_points|projected(?:_\d)?|marks|marks_points|points_qualified)(?:\.gtzip)?$/i.test(i.title))
                mine.add(i.number);
        const out = Array.from({ length: 8 }, (_, n) => n + 1).filter((n) => snap.overlays[n] && mine.has(snap.overlays[n]));
        if (!out.length)
            return { topLeftOut: [] };
        this.pushUndo(snap.overlays);
        for (const n of out)
            await this.overlayOut(n, snap.overlays);
        this.trkPoints = { shown: false, rollUntil: 0 };
        this.trkNames = { codes: false, both: 0 };
        return { topLeftOut: out };
    }
    /** First press arms, a second within 3 s cuts every overlay at once (no animation). */
    async panic() {
        const now = Date.now();
        const st = this.state;
        if (now - st.armedPanic > 3000) {
            this.patchState({ armedPanic: now });
            void this.pushLabels();
            return { armed: true };
        }
        this.stopRotation();
        this.patchState({ armedPanic: 0 });
        const keep = this.mixChannels();
        for (let n = 1; n <= 8; n++)
            if (!keep.includes(n))
                await this.vmix(`?Function=OverlayInput${n}Off`);
        return { panic: true };
    }
    // ---------- break scene ----------
    slides() {
        const out = this.config.breakSchedule ? [{ kind: 'schedule' }] : [];
        for (const f of this.breakFleets())
            out.push({ kind: 'results', fleetId: f });
        return out.length ? out : [{ kind: 'schedule' }];
    }
    wait(ms) { return ms ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve(); }
    /**
     * BREAK SCENE: three inputs on three overlay channels, each with its own in and out animation: the L-bar (channel 2),
     * the ticker (3: the ticker picked last, else the automatic one) and the day schedule (4), which then switches with
     * the group results. Again: all three go out.
     */
    async toggleBreak() {
        const snap = await this.snapshot();
        const cfg = this.config;
        if (this.breakOnAir(snap)) {
            this.pushUndo(snap.overlays);
            await this.sceneOut(snap.overlays);
            return { out: 'break' };
        }
        this.pushUndo(snap.overlays);
        const lbar = this.resolve(this.graphic('lbar'), snap.inputs);
        const tk = this.resolve(this.graphic('ticker'), snap.inputs);
        const board = this.slideInput(this.slides()[0], snap.inputs);
        // what sits on channel 1 or on the lower third channel goes; an input of the scene leaves at once (no out animation),
        // so it comes in on its own channel with its in animation
        const mine = new Set([lbar, tk, board].filter(Boolean).map((i) => i.number));
        for (const n of new Set([1, getLtConfig(this.ctx.db).overlay])) {
            if (!snap.overlays[n] || [cfg.breakLbarLayer, cfg.breakTickerLayer, cfg.breakBoardLayer].includes(n))
                continue;
            if (mine.has(snap.overlays[n]))
                await this.vmix(`?Function=OverlayInput${n}Off`);
            else
                await this.overlayOut(n, snap.overlays);
        }
        if (lbar) {
            await this.fill(this.graphic('lbar'), lbar);
            await this.overlayIn(cfg.breakLbarLayer, lbar, snap.overlays);
        }
        else
            this.log('Break scene: no L-bar input in vMix (ssl_lbar).');
        if (tk) {
            const t = this.state.tickerId ? this.tickerVersion(this.state.tickerId) : undefined;
            const text = t ? tickerText(t.data, tickerAuto(this.ctx.db, activeEvent(this.ctx.db))) : this.tickerText();
            await this.set(tk, new Map([[this.textField(tk, /ticker|text/i) ?? '', text]]));
            await this.overlayIn(cfg.breakTickerLayer, tk, snap.overlays);
        }
        await this.fillSlide(this.slides()[0], board);
        await this.overlayIn(cfg.breakBoardLayer, board, snap.overlays);
        this.patchState({ slide: 0 });
        if (cfg.breakAuto)
            this.startRotation();
        return { in: 'break', lbar: lbar?.title ?? null, ticker: tk?.title ?? null, board: board.title };
    }
    /**
     * The break scene without the ticker on its own vMix Mix (Show control → Break scene), all the time, whether the break
     * scene is on air or not (the ATEM takes it when it wants). The copies of the boards (ssl_schedule 2, ssl_results_H 2…:
     * a virtual input of each, which gets the same data) take turns on their overlay channel (6) shown on that Mix only,
     * with their own in and out animations, every board switch time; the copy of the L-bar (ssl_lbar 2) stays on its
     * channel (5) and changes look like the L-bar. Each group's results take its own input (ssl_results_H…): the shared
     * one shows whatever group it holds, so it goes in once. A board with no copy is left out (never the original: the
     * program's animations would play on the Mix); the status says which.
     */
    mixAt = 0;
    mixOn = {};
    mixFor = '';
    mixBusy = false;
    mixStatus = { board: '', lbar: '', missing: [], error: '', log: [] };
    /** The Mix's own commands and vMix's answers, the last ten (Show control shows them). */
    async mixSend(q) {
        const log = (ok, answer) => { this.mixStatus = { ...this.mixStatus, log: [{ at: new Date().toISOString(), q, ok, answer: answer.slice(0, 160) }, ...(this.mixStatus.log ?? [])].slice(0, 10) }; };
        try {
            const r = await this.vmix(q);
            log(true, (r ?? '').trim() || 'OK');
            return r;
        }
        catch (e) {
            log(false, String(e?.message ?? e));
            throw e;
        }
    }
    /** The copy of a title for the clean break Mix: ssl_schedule 2 (or a virtual input of it). */
    mixCopy(input, inputs) {
        if (!input)
            return undefined;
        const copies = copiesOf(input, inputs).filter((c) => inputKey(c.title) !== inputKey(input.title));
        return copies.find((c) => /\s2$/.test(inputKey(c.title))) ?? copies.find((c) => /virtual|mix|clean/i.test(c.title)) ?? copies[0];
    }
    /** The channels the clean break Mix holds (UNDO and ALL OUT leave them alone). */
    mixChannels() {
        const c = this.config;
        return c.breakMix >= 2 ? [c.mixBoardLayer, c.mixLbarLayer].filter((n) => n > 0) : [];
    }
    /** The Mix loop's boards: as the break scene's, with their own day schedule switch and groups. */
    mixSlides() {
        const cfg = this.config;
        const stage = this.breakStageFleets();
        const picked = stage.filter((f) => cfg.mixFleets.includes(f.id)).map((f) => f.id);
        const out = cfg.mixSchedule ? [{ kind: 'schedule' }] : [];
        for (const f of picked.length ? picked : this.breakFleets())
            out.push({ kind: 'results', fleetId: f });
        return out.length ? out : [{ kind: 'schedule' }];
    }
    /**
     * MIX LOOP: the switching of the boards on the Mix on or off. Off only stops the switching: the board on its channel
     * and the L-bar stay on the Mix (MIX NEXT still changes the board by hand); on again, it goes on from that board.
     */
    async toggleMixLoop(now = Date.now()) {
        const on = !this.config.mixLoopOn;
        setShowConfig(this.ctx.db, { mixLoopOn: on });
        // on again: the next board at once, so the key shows it works; then every switch time
        if (on) {
            this.mixAt = now;
            this.mixForce = true;
        }
        return { mixLoop: on };
    }
    mixForce = false;
    /** MIX NEXT: the Mix's next board at once, the loop on or off. */
    async mixNext() {
        if (this.config.breakMix < 2)
            throw badRequest('No Mix for the clean break (Show control → Break scene).');
        this.mixForce = true;
        await this.mixLoop();
        return { mix: this.mixStatus.board };
    }
    async mixLoop(now = Date.now()) {
        const cfg = this.config;
        const mix = cfg.breakMix;
        if (mix < 2 || this.mixBusy)
            return; // Mix 1 is the program
        this.mixBusy = true;
        const at = `&Mix=${cfg.mixZeroBased ? mix - 1 : mix}`;
        // what this loop put on the Mix's channels: vMix's XML may show only the program's overlays, so a channel is
        // sent again only when it should change (never every 2 s, which would replay the animation)
        const key = `${mix}|${cfg.mixBoardLayer}|${cfg.mixLbarLayer}|${cfg.mixZeroBased}`;
        if (this.mixFor !== key) {
            this.mixOn = {};
            this.mixFor = key;
        }
        try {
            const { inputs } = await this.snapshot();
            const missing = [];
            // the Mix itself (its L-bar and first board) is started in vMix (a Companion key): only the boards' channel is ours
            this.mixStatus = { ...this.mixStatus, lbar: '', missing };
            // the boards in turn, every switch time
            const boards = [];
            const seen = new Set();
            for (const sl of this.mixSlides()) {
                const i = sl.kind === 'results' && sl.fleetId ? this.ownResults(sl.fleetId, inputs) ?? this.resolve(this.graphic('results'), inputs) : this.resolve(this.graphic('schedule'), inputs);
                if (!i || seen.has(i))
                    continue;
                seen.add(i);
                const c = this.mixCopy(i, inputs);
                if (c)
                    boards.push(c);
                else
                    missing.push(`${i.title} 2`);
            }
            // no group results found that way: every results copy named 2 in vMix (ssl_results_B 2…), in name order
            if (!boards.some((b) => /results/i.test(b.title))) {
                const extra = inputs.filter((x) => /^ssl_results.*\s2$/i.test(inputKey(x.title)) && !boards.includes(x)).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
                boards.push(...extra);
            }
            const n = cfg.mixBoardLayer;
            // not known what is on the channel (the dashboard started, or the Mix was started in vMix): the first board, as
            // the Companion key that starts the Mix puts it in (ssl_schedule 2); the switching goes on from it
            if (boards.length && !this.mixOn[n]) {
                this.mixOn[n] = boards[0].number;
                this.mixAt = now;
                this.mixStatus = { ...this.mixStatus, board: boards[0].title };
            }
            // the next board: by hand (MIX NEXT), or with the loop on every switch time (and at once while none is on)
            const due = this.mixForce || (cfg.mixLoopOn && now - this.mixAt >= cfg.rotateSeconds * 1000);
            this.mixForce = false;
            this.mixStatus = { ...this.mixStatus, loop: cfg.mixLoopOn, boards: boards.map((b) => b.title), nextAt: cfg.mixLoopOn ? new Date(this.mixAt + cfg.rotateSeconds * 1000).toISOString() : null,
                error: !boards.length ? 'No board copy named 2 in vMix (ssl_schedule 2, ssl_results_… 2).' : boards.length === 1 ? `Only one board for the Mix (${boards[0].title}): nothing to switch to. Add the copies named 2 of the group results, or tick the day schedule.` : '' };
            if (!boards.length || !due)
                return;
            // the one after the board on the Mix now (the list may have changed since: groups ticked, a copy added)
            const now_ = boards.findIndex((b) => b.number === this.mixOn[n]);
            const board = boards[(now_ + 1) % boards.length];
            if (this.mixOn[n] !== board.number) {
                // out with its animation; a vMix that does not take the out on a Mix: the next board comes in over it anyway
                // (an In on a channel replaces what is there), so the loop never sticks on one board
                let outErr = '';
                try {
                    await this.mixSend(`?Function=OverlayInput${n}Out${at}`);
                }
                catch (e) {
                    outErr = String(e?.message ?? e);
                }
                await this.wait(cfg.breakOutMs);
                await this.mixSend(`?Function=OverlayInput${n}In&Input=${encodeURIComponent(board.key || board.number)}${at}`);
                this.mixOn[n] = board.number;
                if (outErr)
                    this.mixStatus = { ...this.mixStatus, error: `The out was not taken (${outErr}); the next board came in over it.` };
            }
            this.mixAt = now;
            this.mixStatus = { ...this.mixStatus, board: board.title, nextAt: cfg.mixLoopOn ? new Date(now + cfg.rotateSeconds * 1000).toISOString() : null };
        }
        catch (e) {
            // what is on the channel is kept (not forgotten): the next round tries the same next board again
            this.mixStatus = { ...this.mixStatus, error: String(e?.message ?? e) };
            this.log(`Break scene Mix ${mix}: ${e?.message ?? e}`);
            this.mixAt = now;
        }
        finally {
            this.mixBusy = false;
        }
    }
    slideInput(s, inputs) {
        if (s.kind === 'results' && s.fleetId)
            return this.resultsFor(s.fleetId, inputs);
        return this.need(this.graphic(s.kind === 'schedule' ? 'schedule' : 'results'), inputs);
    }
    async fillSlide(s, input) {
        if (s.kind === 'results' && s.fleetId)
            await this.setResults(input, s.fleetId);
        else
            await this.fill(this.graphic('schedule'), input);
    }
    /**
     * The next board on the board channel. On air the board there goes out (its out animation), the next one gets its
     * data and comes in (its in animation); off air only the data and the place in the order change.
     */
    async showSlide(i) {
        const slides = this.slides();
        const s = slides[i];
        const snap = await this.snapshot();
        const n = this.config.breakBoardLayer;
        const input = this.slideInput(s, snap.inputs);
        const onAir = this.breakOnAir(snap);
        // the same title for two groups (group H, then group I): out first, the new group's data only once it is off
        // air, then in; meanwhile the data sync leaves the title alone
        this.switching = true;
        try {
            if (onAir && snap.overlays[n]) {
                await this.vmix(`?Function=OverlayInput${n}Out`);
                await this.wait(this.config.breakOutMs);
            }
            this.patchState({ slide: i });
            await this.fillSlide(s, input);
            if (onAir)
                await this.vmix(`?Function=OverlayInput${n}In&Input=${encodeURIComponent(input.key || input.number)}`);
        }
        finally {
            this.switching = false;
        }
        return { slide: i, of: slides.length, showing: s };
    }
    /** A ticker version on the ticker on air (break channel or channel 1): out, the new text, in. */
    async swapTicker(t, input, overlays) {
        const text = tickerText(t.data, tickerAuto(this.ctx.db, activeEvent(this.ctx.db)));
        const field = this.textField(input, /ticker|text/i) ?? '';
        const n = [this.config.breakTickerLayer, this.graphic('ticker').overlay].find((x) => overlays[x] === input.number);
        if (n) {
            await this.vmix(`?Function=OverlayInput${n}Out`);
            await this.wait(this.config.breakOutMs);
            await this.set(input, new Map([[field, text]]));
            await this.vmix(`?Function=OverlayInput${n}In&Input=${encodeURIComponent(input.key || input.number)}`);
        }
        else
            await this.set(input, new Map([[field, text]]));
        this.patchState({ tickerId: t.id });
        return text;
    }
    /** A ticker key of the break scene: on air the ticker goes out and comes back with it; off air it is the one the next break shows. */
    async breakTicker(which) {
        const t = this.tickerVersion(which);
        if (!t)
            throw badRequest(`No ticker ${which}. Add it under General graphics → Tickers.`);
        const snap = await this.snapshot();
        const input = this.need(this.graphic('ticker'), snap.inputs);
        const text = await this.swapTicker(t, input, snap.overlays);
        return { ticker: t.name, text, onAir: this.breakOnAir(snap) };
    }
    /** NEXT TICKER: the next version of Tickers (General graphics); on air it goes out and comes back in with the new text. */
    async nextTicker() {
        const list = this.tickers();
        if (!list.length)
            throw badRequest('No tickers. Add them under General graphics → Tickers.');
        const at = list.findIndex((x) => x.id === this.state.tickerId);
        const t = list[(at + 1) % list.length];
        const snap = await this.snapshot();
        const input = this.need(this.graphic('ticker'), snap.inputs);
        const text = await this.swapTicker(t, input, snap.overlays);
        return { ticker: t.name, text };
    }
    async nextSlide() {
        return this.showSlide((this.state.slide + 1) % this.slides().length);
    }
    startRotation() {
        this.stopRotation();
        this.patchState({ rotating: true });
        this.rotation = setInterval(() => { void this.rotationTurn(); }, this.config.rotateSeconds * 1000);
        this.rotation.unref?.();
    }
    /** Every switch time: the next board, or the end of the switching when the scene left the air some other way (OUT in vMix). */
    async rotationTurn() {
        if (!this.config.breakAuto) {
            this.stopRotation();
            return;
        }
        if (this.switching)
            return;
        try {
            this.invalidate();
            if (!this.breakOnAir(await this.snapshot())) {
                this.stopRotation();
                return;
            }
            await this.nextSlide();
        }
        catch (e) {
            this.log(`Break rotation: ${e?.message ?? e}`);
        }
    }
    stopRotation() {
        if (this.rotation)
            clearInterval(this.rotation);
        this.rotation = null;
        if (this.state.rotating)
            this.patchState({ rotating: false });
    }
    /** AUTO SWITCH on or off: kept for the next break too; on air it starts or stops at once. */
    async toggleRotation() {
        const on = !this.config.breakAuto;
        setShowConfig(this.ctx.db, { breakAuto: on });
        const snap = await this.snapshot().catch(() => null);
        if (on && snap && this.breakOnAir(snap))
            this.startRotation();
        if (!on)
            this.stopRotation();
        return { rotating: !!this.rotation, auto: on };
    }
    async tickerMode() {
        const mode = this.state.tickerMode === 'next' ? 'end' : 'next';
        this.patchState({ tickerMode: mode });
        // the ticker on air changes its text in place (DataChange), the scene stays
        const { inputs } = await this.snapshot().catch(() => ({ inputs: [] }));
        const t = this.resolve(this.graphic('ticker'), inputs);
        if (t)
            await this.set(t, new Map([[this.textField(t, /ticker|text/i) ?? '', this.tickerText()]]));
        return { tickerMode: mode };
    }
    // ---------- the key router ----------
    async run(action) {
        this.invalidate();
        const [kind, arg = ''] = action.split(':');
        try {
            const r = await this.dispatch(kind, arg).finally(() => this.invalidate()); // what the press changed shows at once
            this.patchState({ last: { at: new Date().toISOString(), action, error: null } });
            void this.pushLabels();
            return r;
        }
        catch (e) {
            this.patchState({ last: { at: new Date().toISOString(), action, error: String(e?.message ?? e) } });
            throw e;
        }
    }
    async dispatch(kind, arg) {
        switch (kind) {
            case 'lult': return this.lineupLt(arg);
            case 'lultswap': return this.lineupLtSwap();
            case 'show': return arg === 'lineup5' ? this.lineupLt() : arg === 'compare' && this.config.fleetId && this.compareGroups().some((g) => g.fleetId === this.config.fleetId) ? this.compareGroup(this.config.fleetId) : this.toggle(arg);
            case 'trkh2h': return this.trackingH2h(arg);
            case 'trknames': return this.namesFlip();
            case 'trkfinal': return this.finalistFlip();
            case 'trkmedal': return this.medalsFlip();
            case 'compare': return this.compareGroup(arg);
            case 'results': return this.resultsGroup(arg);
            case 'qualified': return this.qualified(arg);
            case 'comm': return this.commentator(arg);
            case 'refreshpng': return this.refreshPictures();
            case 'person': return this.person(arg);
            case 'anthem': return this.lowerThird(() => this.lt.showTeam(this.teamRef(arg).code), arg);
            case 'lineup': return this.lineup(arg);
            case 'sailorof': {
                const [code, slot = ''] = arg.split('/');
                return this.lowerThird(() => this.sailorOf(code, slot), code);
            }
            case 'boat': {
                const n = Number(arg);
                this.boat(n);
                this.patchState({ boat: n });
                return { boat: n };
            }
            case 'sailor': return this.lowerThird(() => this.sailor(Number(arg)));
            case 'shirt': return this.lowerThird(() => this.sailor(null, arg));
            case 'photo': {
                const m = { auto: 'on', on: 'off', off: 'auto' }[this.state.photo];
                this.patchState({ photo: m });
                return { photo: m };
            }
            case 'next': return this.lt.nextLine();
            case 'teamlt': return this.lowerThird(() => this.lt.showTeam(arg ? this.teamRef(arg).code : this.boat(this.state.boat).code), arg);
            case 'champions': return this.lowerThird(() => this.lt.showTeam(arg ? this.teamRef(arg).code : this.config.championsTeam, this.config.championsText.trim() || 'DEFENDING CHAMPIONS'), arg);
            case 'out':
            case 'ltout':
            case 'boardout': return this.layerOut();
            case 'bug': return this.bug(arg);
            case 'ticker': return this.ticker(arg);
            case 'tickertop': return this.tickerTop(arg);
            case 'bugout': {
                const s = await this.snapshot();
                this.pushUndo(s.overlays);
                await this.overlayOut(this.graphic('bug').overlay, s.overlays);
                return { out: 'bug' };
            }
            case 'breakout': {
                const s = await this.snapshot();
                this.pushUndo(s.overlays);
                await this.sceneOut(s.overlays);
                return { out: 'scene' };
            }
            case 'rotate': return this.toggleRotation();
            case 'nextslide': return this.nextSlide();
            case 'mixloop': return this.toggleMixLoop();
            case 'mixnext': return this.mixNext();
            case 'nextticker': return this.nextTicker();
            case 'breakticker': return this.breakTicker(arg);
            case 'tickermode': return this.tickerMode();
            case 'comparemark': return this.compareMark();
            case 'undo': return this.undo();
            case 'allout': return this.allOut();
            case 'trkout': return this.trackingOut();
            case 'trktlout': return this.topLeftOut();
            case 'panic': return this.panic();
            default: throw badRequest(`Unknown action ${kind}`);
        }
    }
    // ---------- keys: texts and colours ----------
    /** What a key says and its colour now. */
    async keyLook(key, ctxt, neutral = false) {
        const [kind, arg = ''] = key.action.split(':');
        const st = this.state;
        let text = key.text;
        let onAir = false, active = false, empty = false;
        const boats = this.boats();
        const ov = ctxt?.overlays ?? {};
        const isOn = (id) => { if (!ctxt)
            return false; const g = this.graphics().find((x) => x.id === id); const i = g && this.resolve(g, ctxt.inputs); return !!(g && i && ov[g.overlay] === i.number); };
        const lt = getLtState(this.ctx.db);
        let team; // the team whose national colours the key takes
        if (arg.startsWith('@')) {
            // a key of a group's place with no team yet: dark, with its place's name, until a team is put there
            empty = true;
        }
        else if (key.team) {
            // a key of a team's page (or the TEAMS page): its text is fixed, the team gives the colours
            const t = this.teams().find((x) => x.code === key.team);
            team = t;
            if (t && kind === 'sailorof')
                onAir = lt.onAir && lt.kind === 'sailor' && lt.teamId === t.id && lt.slot === arg.split('/')[1];
            if (t && (kind === 'teamlt' || kind === 'anthem' || kind === 'champions'))
                onAir = lt.onAir && lt.kind === 'team' && lt.teamId === t.id;
        }
        else if (kind === 'anthem' || kind === 'lineup' || kind === 'boat' || kind === 'qualified') {
            const b = boats[Number(arg) - 1];
            team = b;
            if (b && kind === 'anthem')
                onAir = lt.onAir && lt.kind === 'team' && lt.teamId === b.id;
            text = b ? (kind === 'boat' ? `${b.code}\\n${b.name.toUpperCase().slice(0, 12)}` : `${{ anthem: 'ANTHEM', lineup: 'LINEUP', qualified: 'QUALIFIED' }[kind]}\\n${b.code}`) : `${key.text}\\n—`;
            empty = !b;
            if (kind === 'boat')
                active = st.boat === Number(arg);
        }
        else if (kind === 'sailor') {
            const s = this.sailors()[Number(arg) - 1];
            const b = boats[st.boat - 1];
            team = b;
            if (s && b)
                onAir = lt.onAir && lt.kind === 'sailor' && lt.teamId === b.id && lt.slot === s.slot;
            text = s ? `#${s.number || '?'}${s.photo ? ' ●' : ''}\\n${s.position.toUpperCase()}\\n${s.lastName.toUpperCase().slice(0, 10)}${b ? ` ${b.code}` : ''}` : '';
            empty = !s;
        }
        else if (kind === 'teamlt') {
            team = boats[st.boat - 1];
            if (team) {
                text = `TEAM LT\\n${team.code}`;
                onAir = lt.onAir && lt.kind === 'team' && lt.teamId === team.id;
            }
        }
        else if (kind === 'bug' && arg !== 'thanks') {
            const a = this.announcement(arg);
            text = a ? a.name.toUpperCase().slice(0, 28) : '';
            empty = !a;
            if (a)
                onAir = isOn('bug') && st.bugId === a.id;
        }
        else if (kind === 'ticker' || (kind === 'bug' && arg === 'thanks')) {
            const t = this.tickerVersion(kind === 'bug' ? 'thanks' : arg);
            text = t ? `TICKER\\n${t.name.toUpperCase().slice(0, 24)}` : '';
            empty = !t;
            if (t)
                onAir = isOn('ticker') && st.tickerId === t.id;
        }
        else if (kind === 'tickertop') {
            const t = this.tickerTopVersion(arg);
            text = t ? `TOP TICKER\\n${t.name.toUpperCase().slice(0, 24)}` : '';
            empty = !t;
            if (t)
                onAir = isOn('tickertop') && st.tickerTopId === t.id;
        }
        else if (kind === 'breakticker') {
            const t = this.tickerVersion(arg);
            text = t ? `TICKER\\n${t.name.toUpperCase().slice(0, 24)}` : '';
            empty = !t;
            if (t) {
                active = st.tickerId === t.id;
                onAir = active && !!ctxt && this.breakOnAir({ inputs: ctxt.inputs, overlays: ov });
            }
        }
        else if (kind === 'person') {
            const p = this.people()[Number(arg) - 1];
            text = p ? [p.name, p.surname].map((x) => x.trim().toUpperCase().slice(0, 20)).filter(Boolean).join('\\n') : '';
            empty = !p;
        }
        else if (kind === 'photo')
            text = `PHOTO\\n${st.photo.toUpperCase()}`;
        else if (kind === 'comparemark')
            text = `COMPARE:\\n${st.compareMark === 'emblem' ? 'EMBLEM' : 'FLAG'}`;
        else if (kind === 'nextticker') {
            const t = st.tickerId ? this.tickers().find((x) => x.id === st.tickerId) : undefined;
            text = `NEXT TICKER\\n${(t?.name ?? 'AUTO').toUpperCase().slice(0, 14)}`;
        }
        else if (kind === 'tickermode')
            text = st.tickerMode === 'end' ? 'TICKER:\\nEND OF DAY' : 'TICKER:\\nNEXT RACE';
        else if (kind === 'mixloop') {
            const on = this.config.breakMix >= 2 && this.config.mixLoopOn;
            text = on ? 'MIX LOOP\\nON' : 'MIX LOOP\\nOFF';
            active = on;
        }
        else if (kind === 'rotate') {
            text = this.config.breakAuto ? 'AUTO SWITCH\\nON' : 'AUTO SWITCH\\nOFF';
            active = this.config.breakAuto;
        }
        else if (kind === 'panic' && Date.now() - st.armedPanic < 3000) {
            text = 'PANIC?\\nPRESS AGAIN';
            onAir = true;
        }
        if (kind === 'show')
            onAir = arg === 'trk_points' ? this.trkPointsOn(isOn) : isOn(arg);
        if (kind === 'trknames') {
            onAir = isOn('trk_names');
            active = onAir && this.trkNames.codes;
        }
        if (kind === 'trkfinal')
            active = this.finalistOn();
        if (kind === 'trkmedal')
            active = this.trackingFlag('medals');
        if (kind === 'results' && ctxt) {
            const grp = this.allCompareGroups().find((x) => x.key === compareKey(arg));
            const i = grp && this.ownResults(grp.fleetId, ctxt.inputs);
            onAir = !!i && ov[1] === i.number;
        }
        if (kind === 'compare' && ctxt) {
            const i = ctxt.inputs.find((x) => x.title.toLowerCase().replace(/\.gtzip$/, '') === compareInput(compareKey(arg)).toLowerCase());
            onAir = !!i && ov[1] === i.number;
        }
        if (kind === 'break')
            onAir = !!ctxt && this.breakOnAir({ inputs: ctxt.inputs, overlays: ov });
        if (neutral) {
            onAir = false;
            active = false;
            if (key.kind === 'mode')
                text = key.text;
        } // a fixed key: its name, not today's mode
        if (key.custom)
            text = key.custom.replace(/\{auto\}/g, text);
        // team and sailor keys in the team's national colours, the feedback (selected / on air) in its colours too;
        // a colour set on the key or on its kind in the key editor still wins
        const nation = team && !empty && !key.bg && !this.config.kindColours[key.kind] ? this.nation(team.code) : null;
        if (nation) {
            const l = teamKeyLook(nation, text, { active, onAir });
            return { text: l.text, bg: l.bg, fg: key.fg || l.fg, onAir, active, empty };
        }
        let bg = keyBg(this.config, key);
        let fg = key.fg || '#ffffff';
        if (active) {
            bg = '#f59e0b';
            fg = '#000000';
            text = `▶ ${text}`;
        }
        if (onAir) {
            bg = '#dc2626';
            fg = '#ffffff';
            text = `● ${text}`;
        }
        if (empty) {
            bg = '#18181b';
            fg = key.fg || '#ffffff';
        }
        return { text, bg, fg, onAir, active, empty };
    }
    /** What is on air now, for the strip on top of every page (the whole view() is far too much to ask for that often). */
    async tally() {
        const snap = await this.snapshot().catch(() => null);
        const onAir = !snap ? [] : this.graphics().filter((g) => { const i = this.resolve(g, snap.inputs); return !!i && snap.overlays[g.overlay] === i.number; }).map((g) => ({ id: g.id, label: g.label, overlay: g.overlay }));
        return { vmix: !!snap, onAir };
    }
    async view() {
        const snap = await this.snapshot().catch(() => null);
        const cfg = this.config;
        const pages = this.pages();
        // where the ATEM downstream key sits on each page in Companion (Show control shows it as DSK there)
        const looks = await Promise.all(pages.map(async (p) => ({ ...p, dsk: p.name === 'PEOPLE' ? PEOPLE_DSK_AT : dskPlace((r, c) => !!p.keys[r]?.[c]), keys: await Promise.all(p.keys.map((r) => Promise.all(r.map(async (k) => (k ? { ...k, ...(await this.keyLook(k, snap ?? undefined)) } : null))))) })));
        return {
            config: cfg, state: { ...this.state, undo: undefined, undoDepth: this.state.undo.length },
            vmix: snap ? { ok: true, overlays: snap.overlays } : { ok: false, overlays: {} },
            graphics: this.graphics().map((g) => {
                const i = snap ? this.resolve(g, snap.inputs) : undefined;
                return { ...g, input: i?.title ?? null, onAir: !!(i && snap.overlays[g.overlay] === i.number), fields: i?.fields.length ?? 0 };
            }),
            boats: this.boats(), sailors: this.sailors().map((s) => ({ slot: s.slot, number: s.number, name: `${s.firstName} ${s.lastName}`.trim(), position: s.position, photo: !!s.photo })),
            pages: looks, actions: keyActions(cfg), kindColours: KEY_COLOURS, lbarSwap: this.swapStatus, lbarLooks: lbarLooks(this.ctx), mixStatus: this.mixStatus,
        };
    }
    /**
     * The key at a Companion place (page/row/column) as the dashboard has it now: the deck pages with the key editor's
     * edits. null where the place has no dashboard key (a free place, a vMix / ATEM key of the producer's PEOPLE page).
     */
    keyAt(page, row, col) {
        const p = this.pages().find((x) => x.page === page);
        return p?.keys[row]?.[col] ?? null;
    }
    /** A Companion key press by its place: the action the key has there now (/api/show/key/<page>/<row>/<col>). */
    async runKey(page, row, col) {
        const key = this.keyAt(page, row, col);
        if (!key)
            return { empty: true };
        // a page change happens in Companion (its own key action); a key edited into one needs a new preset import
        if (key.action.startsWith('nav:'))
            return { nav: Number(key.action.split(':')[1]) };
        return this.run(key.action);
    }
    /** The last push of key texts and colours into Companion, for Show control. */
    labelStatus = { at: null, sent: 0, unchanged: 0, missing: 0, error: null };
    pushing = null;
    labelsUrl = '';
    companionStatus() {
        const cfg = this.config, url = getLtConfig(this.ctx.db).companionUrl;
        return { enabled: !!(cfg.labels && url), labels: cfg.labels, companionUrl: url, ...this.labelStatus, cached: this.labels.size };
    }
    /**
     * Every dashboard key's text and colours into Companion (Companion 3 and later: POST
     * /api/location/<page>/<row>/<column>/style?text=&bgcolor=&color=&size=), so a key edited in Show control, a team,
     * a ticker, an announcement, a person or a line-up name shows on the Stream Decks with no new import. Only what
     * changed since the last push goes out (force: every key); only fixed colours, no on-air feedback.
     */
    async pushLabels(force = false) {
        // one push at a time (the 2-second timer, a key press, a config save); a forced one waits for the running one
        if (this.pushing) {
            if (!force)
                return this.companionStatus();
            await this.pushing.catch(() => undefined);
        }
        const run = this.pushAll(force);
        this.pushing = run;
        try {
            await run;
        }
        finally {
            if (this.pushing === run)
                this.pushing = null;
        }
        return this.companionStatus();
    }
    async pushAll(force) {
        const cfg = this.config;
        const url = getLtConfig(this.ctx.db).companionUrl;
        // off, or another Companion: what was sent before says nothing about the buttons there
        if (!cfg.labels || !url || url !== this.labelsUrl)
            this.labels.clear();
        this.labelsUrl = url;
        if (!cfg.labels || !url)
            return;
        if (force)
            this.labels.clear();
        const st = { sent: 0, unchanged: 0, missing: 0, error: null };
        const style = (text, bg, fg) => `text=${encodeURIComponent(text)}&bgcolor=${encodeURIComponent(bg)}&color=${encodeURIComponent(fg)}&size=auto`;
        const send = async (id, q) => {
            if (this.labels.get(id) === q) {
                st.unchanged++;
                return;
            }
            const res = await this.fetcher(`${url}/api/location/${id}/style?${q}`, { method: 'POST', signal: AbortSignal.timeout(3000) });
            if (!res.ok) {
                st.error = `Companion answered ${res.status} for ${id}`;
                return;
            }
            // 204: Companion has no button there (the preset is older than this place, or the place was cleared in Companion)
            if (res.status === 204)
                st.missing++;
            else
                st.sent++;
            this.labels.set(id, q);
        };
        try {
            const seen = new Set();
            for (const p of this.pages()) {
                for (const [r, row] of p.keys.entries()) {
                    for (const [c, key] of row.entries()) {
                        // the producer's own keys on PEOPLE (vMix, ATEM, its page keys) keep their look
                        if (!key || (p.name === 'PEOPLE' && KEPT_PEOPLE_PLACES.has(`${r}/${c}`) && !keptPeopleAction(r, c)))
                            continue;
                        const id = `${p.page}/${r}/${c}`;
                        const l = await this.keyLook(key, undefined, true);
                        seen.add(id);
                        await send(id, style(l.text, l.bg, l.fg));
                    }
                }
            }
            // the ATEM downstream key's label (text only: its colours and on-air red stay Companion's)
            for (const p of this.pages()) {
                const at = p.name === 'PEOPLE' ? PEOPLE_DSK_AT : dskPlace((r, c) => !!p.keys[r]?.[c]);
                if (!at)
                    continue;
                const id = `${p.page}/${at[0]}/${at[1]}`;
                seen.add(id);
                await send(id, `text=${encodeURIComponent(DSK_TEXT)}`);
            }
            // a key taken away since the last push: its place goes dark (only places this dashboard wrote, never the ATEM key)
            const dark = style('', '#000000', '#ffffff');
            for (const id of [...this.labels.keys()]) {
                if (seen.has(id))
                    continue;
                await send(id, dark);
                if (this.labels.get(id) === dark)
                    this.labels.delete(id);
            }
        }
        catch (e) {
            st.error = String(e?.message ?? e);
            this.log(`Companion labels: ${st.error}`);
        }
        this.labelStatus = { at: new Date().toISOString(), ...st };
    }
    /**
     * The whole Companion preset in one file (every page of both decks, a page per team, the fallback page): each key
     * has its text and colours as they are now, and calls its place; later changes come live (pushLabels, runKey).
     */
    async companionPreset(base, vmixBase) {
        await this.snapshot().catch(() => null);
        const pages = this.pages();
        // where the ATEM downstream key sits on each page in Companion (Show control shows it as DSK there)
        const looks = await Promise.all(pages.map(async (p) => ({ ...p, dsk: p.name === 'PEOPLE' ? PEOPLE_DSK_AT : dskPlace((r, c) => !!p.keys[r]?.[c]), keys: await Promise.all(p.keys.map((r) => Promise.all(r.map(async (key) => (key ? { key, look: await this.keyLook(key, undefined, true) } : null))))) })));
        return companionPresetFile(this.config, looks, base, vmixBase, this.graphics());
    }
    /** Keeps the keys in step with vMix and line-up changes made elsewhere. */
    start(ms = 2000) { this.timer = setInterval(() => { void this.pushLabels(); void this.syncData(); void this.lbarSwap(); void this.mixLoop(); void this.langs.tick(); }, ms); this.timer.unref?.(); }
    /**
     * L-BAR SWITCH: a title with a Swap picture (L-bar_switch.gtzip) changes look every few seconds while it is on air
     * (an overlay channel or the program). Its L-bar picture is the first look uploaded on Show control; the Swap picture
     * switches between an empty one and the second look's differing parts, and the title's DataChange fades it out and
     * in, so the L-bar stays and only those parts cross-fade. The pictures are the dashboard's own (lbarSwap.ts).
     */
    swapAt = new Map();
    swapChanged = new Map();
    /** what the L-bar switch found on its last round, for Show control */
    swapStatus = [];
    swapBusy = false;
    async lbarSwap() {
        const secs = this.config.lbarSwapSeconds;
        if (!secs || this.swapBusy)
            return;
        this.swapBusy = true;
        const status = [];
        try {
            const snap = await this.snapshot();
            const titles = snap.inputs.filter((i) => i.fields.includes(SWAP_FIELD));
            this.swapStatus = status;
            if (!titles.length)
                return;
            const live = new Set([...Object.values(snap.overlays), snap.xml.match(/<active>(\d+)<\/active>/)?.[1] ?? ''].filter(Boolean));
            const files = lbarFiles(this.ctx);
            const one = (i, field, value) => this.vmix(`?Function=SetImage&Input=${encodeURIComponent(i.key || i.number)}&SelectedName=${encodeURIComponent(field)}&Value=${encodeURIComponent(value)}`);
            // a copy that lists no fields (a virtual input: ssl_lbar 2 on the clean break Mix) changes look with its title
            const set = async (i, field, value) => { await one(i, field, value); for (const c of copiesOf(i, snap.inputs))
                if (!c.fields.length)
                    await one(c, field, value); };
            for (const i of titles) {
                const id = i.key || i.number;
                const cur = i.values?.[SWAP_FIELD] ?? '';
                const second = !!files && samePicture(cur, files.swap);
                const st = { title: i.title, onAir: live.has(i.number), look: second ? 'second' : 'first', field: cur, changedAt: this.swapChanged.get(id) ?? null, error: '' };
                status.push(st);
                if (!files) {
                    st.error = 'upload both L-bar looks below';
                    continue;
                }
                try {
                    // the title's own pictures (packed in it) give way to the dashboard's: the first look at once, the Swap empty
                    if (i.fields.includes(BASE_FIELD) && !samePicture(i.values?.[BASE_FIELD] ?? '', files.base)) {
                        await set(i, BASE_FIELD, files.base);
                        this.memo.delete('snapshot');
                    }
                    if (!second && !samePicture(cur, files.empty)) {
                        await set(i, SWAP_FIELD, files.empty);
                        this.memo.delete('snapshot');
                        this.swapAt.set(id, Date.now());
                        continue;
                    }
                    if (!live.has(i.number)) {
                        this.swapAt.delete(id);
                        continue;
                    }
                    const at = this.swapAt.get(id);
                    if (at === undefined) {
                        this.swapAt.set(id, Date.now());
                        continue;
                    }
                    if (Date.now() - at < secs * 1000)
                        continue;
                    await set(i, SWAP_FIELD, second ? files.empty : files.swap);
                }
                catch (e) {
                    st.error = String(e?.message ?? e);
                    this.log(`L-bar switch: ${st.error}`);
                    continue;
                }
                this.swapAt.set(id, Date.now());
                this.swapChanged.set(id, new Date().toISOString());
                this.memo.delete('snapshot');
            }
        }
        catch (e) {
            this.swapStatus = [{ title: '', onAir: false, look: 'first', field: '', changedAt: null, error: String(e?.message ?? e) }];
        }
        finally {
            this.swapBusy = false;
        }
    }
    syncSig = '';
    syncing = false;
    syncError = '';
    /**
     * Keeps the data titles in step with the dashboard without a key press: Day schedule (Schedule tab), Group results
     * and Team comparison of the group picked at the top. After any change in the dashboard (or a new day), only the
     * fields whose value differs from what vMix shows in the title are set.
     */
    async syncData() {
        if (this.syncing)
            return { sent: 0 };
        const ev = activeEvent(this.ctx.db);
        const today = todayIn(ev.timezone);
        const sig = `${this.ctx.db.prepare('SELECT total_changes() AS n').get().n}|${today}`;
        if (sig === this.syncSig)
            return { sent: 0 };
        this.syncing = true;
        let sent = 0;
        try {
            const { inputs, overlays } = await this.snapshot();
            const fleetId = this.config.fleetId;
            const jobs = [];
            // the Welcome bar follows the Welcome tab (and today's date) without a key
            const wel = this.resolve(this.graphic('welcome'), inputs);
            if (wel)
                jobs.push({ input: wel, f: () => showDataFields(this.ctx, 'welcome', { eventId: ev.id, today, auto: tickerAuto(this.ctx.db, ev), tickerText: this.tickerText() }) });
            // the L-bar (its copy is the clean break Mix's layer) without its ticker line: that one only by the break scene
            const lbarIn = this.resolve(this.graphic('lbar'), inputs);
            if (lbarIn)
                jobs.push({ input: lbarIn, f: () => { const m = showDataFields(this.ctx, 'lbar', { eventId: ev.id, today, auto: tickerAuto(this.ctx.db, ev) }); m?.delete('Ticker1.Text'); return m; } });
            const sched = this.resolve(this.graphic('schedule'), inputs);
            if (sched)
                jobs.push({ input: sched, f: () => showDataFields(this.ctx, 'schedule', { eventId: ev.id, today, auto: tickerAuto(this.ctx.db, ev), tickerText: this.tickerText() }) });
            // General graphics whose data is only on their tab: Weather, Race officials, Follow us
            for (const id of ['weather', 'officials', 'socials']) {
                const g = this.graphics().find((x) => x.id === id);
                const input = g && this.resolve(g, inputs);
                if (input)
                    jobs.push({ input, f: () => showDataFields(this.ctx, id, { eventId: ev.id, today, auto: tickerAuto(this.ctx.db, ev), tickerText: this.tickerText() }) });
            }
            // the results title shows the group of the break scene's board while the scene is on air (one input, the
            // groups in turn), else the group picked at the top; not touched while the board is switching
            const slide = this.slides()[this.state.slide];
            const resFleet = this.breakOnAir({ inputs, overlays }) && slide?.kind === 'results' && slide.fleetId ? slide.fleetId : fleetId;
            const res = resFleet && !this.switching ? this.resolve(this.graphic('results'), inputs) : undefined;
            if (res && !this.resultsTargets(inputs).some((t) => t.fleetId && t.input.number === res.number))
                jobs.push({ input: res, f: () => resultFieldsFor(this.ctx, resFleet, res).fields, fleetId: resFleet });
            // each group's own results input (ssl_results_H…) keeps its group's data
            if (!this.switching)
                for (const t of this.resultsTargets(inputs))
                    if (t.fleetId) {
                        const fid = t.fleetId;
                        jobs.push({ input: t.input, f: () => resultFieldsFor(this.ctx, fid, t.input).fields, fleetId: fid });
                    }
            // Team comparison: every group's own input, and the shared one for the group picked at the top
            for (const t of this.compareTargets(inputs))
                jobs.push({ input: t.input, f: () => this.compareData(t.fleetId) });
            // every other title edited in the Graphics editor gets its edits (set() adds them)
            const edited = getOverrides(this.ctx.db);
            for (const input of inputs)
                if (isTitleInput(input) && edited[inputKey(input.title)] && !jobs.some((j) => j.input === input))
                    jobs.push({ input, f: () => new Map() });
            for (const { input, f: make, fleetId: lineFleet } of jobs) {
                const f = make();
                if (!f)
                    continue;
                // only what differs from the title goes; a picture also when its file changed (set())
                sent += await this.set(input, f);
                if (lineFleet)
                    sent += await this.setLine(input, lineFleet);
            }
            this.syncSig = sig;
            this.syncError = '';
        }
        catch (e) {
            const msg = String(e?.message ?? e);
            if (msg !== this.syncError)
                this.log(`vMix data: ${msg}`);
            this.syncError = msg;
        }
        finally {
            this.syncing = false;
        }
        return { sent };
    }
    /**
     * After the Matchboard PNGs are written (PNG generator → Matchboard): every vMix title showing one loads it again, so a
     * change shows at once: the image fields that hold matchboard.png or matchboard_final.png, and in the Matchboard titles
     * (ssl_matchboard, ssl_matchboard_final) their image field (one named Matchboard, else their only one). Again a moment
     * later, for the copy mirrored to the vMix PC.
     */
    async reloadMatchboard(again = true) {
        this.invalidate();
        const { inputs } = await this.snapshot();
        const boards = [
            { file: imagePath(this.ctx.db, this.ctx.assetsDir, MATCHBOARD_REL), re: /(^|[\\/])matchboard\.png$/i, own: this.resolve(this.graphic('matchboard'), inputs) },
            { file: imagePath(this.ctx.db, this.ctx.assetsDir, MATCHBOARD_FINAL_REL), re: /(^|[\\/])matchboard_final\.png$/i, own: this.resolve(this.graphic('matchboard-final'), inputs) },
        ];
        let n = 0;
        for (const input of inputs) {
            const src = input.fields.filter((f) => f.endsWith('.Source'));
            const id = encodeURIComponent(input.key || input.number);
            for (const b of boards) {
                const hits = src.filter((f) => b.re.test((input.values?.[f] ?? '').trim()));
                if (!hits.length && input === b.own) {
                    const pick = src.find((f) => /matchboard/i.test(f)) ?? (src.length === 1 ? src[0] : undefined);
                    if (pick)
                        hits.push(pick);
                }
                for (const f of hits) {
                    await this.vmix(`?Function=SetImage&Input=${id}&SelectedName=${encodeURIComponent(f)}&Value=${encodeURIComponent(b.file)}`);
                    n++;
                }
            }
        }
        if (again && n)
            setTimeout(() => { void this.reloadMatchboard(false).catch(() => { }); }, 3000).unref?.();
        return n;
    }
    /**
     * REFRESH PNG key: every picture of every vMix input that comes from the dashboard's files goes in again (same path),
     * so vMix reads the file again: a PNG remade in the PNG generator shows everywhere. Only on this key.
     */
    async refreshPictures() {
        this.invalidate();
        const { inputs } = await this.snapshot();
        const root = getSetting(this.ctx.db, 'paths.vmixAssetsRoot') ?? '';
        const assets = path.resolve(this.ctx.assetsDir).toLowerCase();
        let n = 0;
        for (const input of inputs) {
            const mine = (v) => { const l = localCandidate(v, root, this.ctx.assetsDir); return !!l && path.resolve(l).toLowerCase().startsWith(assets); };
            const todo = Object.entries(input.values ?? {}).filter(([f, v]) => f.endsWith('.Source') && v && mine(v));
            const id = encodeURIComponent(input.key || input.number);
            for (let i = 0; i < todo.length; i += SET_BATCH) {
                await Promise.all(todo.slice(i, i + SET_BATCH).map(([f, v]) => this.vmix(`?Function=SetImage&Input=${id}&SelectedName=${encodeURIComponent(f)}&Value=${encodeURIComponent(v)}`)));
            }
            n += todo.length;
        }
        return { refreshed: n };
    }
    stop() { if (this.timer)
        clearInterval(this.timer); this.stopRotation(); }
    /**
     * Placeholders: every registry input missing in vMix gets an Image input with that name: a transparent 1920×1080 PNG
     * with a small orange corner mark. Only inputs are added; nothing else in vMix changes. Replace it later with the
     * GTZIP title and give the title the same name.
     */
    async addPlaceholders() {
        const { inputs } = await this.snapshot();
        const added = [];
        const dir = path.join(this.ctx.assetsDir, 'placeholders');
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, 'placeholder.png');
        if (!fs.existsSync(file))
            fs.writeFileSync(file, encodePng(1920, 1080, (x, y) => (x < 24 && y < 24 ? [245, 158, 11, 255] : [0, 0, 0, 0])));
        const root = getSetting(this.ctx.db, 'paths.vmixAssetsRoot');
        const vmixPath = root ? joinVmixPath(root, 'placeholders/placeholder.png') : file;
        const want = this.graphics().flatMap((g) => {
            if (g.id === 'compare')
                return this.compareGroups().map((x) => compareInput(x.key)); // a Team comparison per group
            if (this.resolve(g, inputs))
                return [];
            const name = g.inputs.map((x) => x.replace('{n}', String(this.boats().length || 4)).replace('{crew}', '9')).find((x) => !x.includes('{'));
            return name ? [name] : [];
        });
        for (const name of want) {
            if (inputs.some((i) => i.title.toLowerCase().replace(/\.gtzip$/, '') === name.toLowerCase()))
                continue;
            await this.vmix(`?Function=AddInput&Value=${encodeURIComponent(`Image|${vmixPath}`)}`);
            const after = parseVmixXml(await this.vmix(''));
            const fresh = after.find((i) => !inputs.some((o) => o.key === i.key));
            if (!fresh)
                throw badRequest(`vMix did not add the placeholder image (${vmixPath}). Check the vMix assets folder in Settings → Files and paths.`);
            await this.vmix(`?Function=SetInputName&Input=${encodeURIComponent(fresh.key || fresh.number)}&Value=${encodeURIComponent(name)}`);
            inputs.push({ ...fresh, title: name });
            added.push(name);
        }
        return { added, image: vmixPath };
    }
}
/** Companion 5.1's export format (12): what Companion 5.1 exports itself, imported as it is. */
const FILE_VERSION = 12;
const BUILD = '5.1.2';
/** The dashboard address a Companion key calls: its place (page/row/column), the dashboard runs what is there now. */
export const keyUrl = (b, page, r, c) => `${b}/api/show/key/${page}/${r}/${c}`;
/**
 * The keys of a deck page as Companion buttons; on the PEOPLE page the producer's own keys stay as they are.
 * Every key but navigation calls its place (keyUrl), so a key edited in the dashboard does its new action with no new
 * import; the free places get a blank key calling its place too, for a key added there later. Texts and colours come
 * live through Companion's style API (Show.pushLabels).
 */
function pageControls(cfg, p, keys, b, taken = new Set()) {
    const controls = {};
    keys.forEach((row, r) => row.forEach((x, c) => {
        if (!x)
            return;
        const id = `p${p.page}r${r}c${c}`;
        const act = x.key.action.startsWith('nav:') ? setPage(id, Number(x.key.action.split(':')[1])) : http(id, keyUrl(b, p.page, r, c));
        (controls[r] ??= {})[c] = control(x.text, hex(x.bg), [act], hex(x.fg));
    }));
    // the producer's PEOPLE page: each of its keys as it is (its dashboard keys call their place on this dashboard)
    if (p.name === 'PEOPLE')
        for (const [r, row] of Object.entries(keptControls(b, p.page)))
            for (const [c, ctl] of Object.entries(row))
                (controls[Number(r)] ??= {})[Number(c)] = ctl;
    else
        addDsk(controls, p.page, (r, c) => !!keys[r]?.[c] || taken.has(`${r}/${c}`));
    for (let r = GRID.minRow; r <= GRID.maxRow; r++)
        for (let c = GRID.minColumn; c <= GRID.maxColumn; c++) {
            if (!controls[r]?.[c])
                (controls[r] ??= {})[c] = control('', 0, [http(`p${p.page}r${r}c${c}`, keyUrl(b, p.page, r, c))]);
        }
    return controls;
}
/**
 * The ATEM key of the PEOPLE page (DOWNSTREAM KEY: run auto transmission) on every page: in its place there (row 3,
 * last key) or, where a key is there, in the first free place of the bottom rows (UNDO's old place first).
 */
function addDsk(controls, page, used) {
    const dsk = KEPT_PEOPLE_PAGE.controls[DSK_AT[0]]?.[DSK_AT[1]];
    if (!dsk)
        return;
    const at = dskPlace((r, c) => used(r, c) || !!controls[r]?.[c]);
    if (!at)
        return;
    const ctl = JSON.parse(JSON.stringify(dsk).replace(/"id":"([A-Za-z0-9_-]{21})"/g, `"id":"$1p${page}"`));
    (controls[at[0]] ??= {})[at[1]] = withDskText(ctl);
}
/** Where the downstream key goes on a page: PANIC's old place (bottom row, last key), else the first free one of the rows above. */
export function dskPlace(used) {
    const order = [PANIC_AT, DSK_AT, [3, 5], [3, 4], ...[2, 1, 0].flatMap((r) => [7, 6, 5, 4, 3, 2, 1, 0].map((c) => [r, c]))];
    return order.find(([r, c]) => !used(r, c)) ?? null;
}
/** The label on the ATEM downstream key (the producer's key has none). */
export const DSK_TEXT = 'DSK';
function withDskText(ctl) {
    for (const l of ctl?.style?.layers ?? [])
        if (l.type === 'text' && l.text && !String(l.text.value ?? '').trim())
            l.text = { ...l.text, value: DSK_TEXT };
    return ctl;
}
/** Where the downstream key is on the producer's PEOPLE page (row 2, last column). */
export const DSK_AT = [2, 7];
/** PANIC's old place (bottom row, last key): the downstream key there on every page. */
export const PANIC_AT = [3, 7];
/** The producer's PANIC key on its PEOPLE page, if it has one: the downstream key moves there. */
const KEPT_PANIC = Object.entries(KEPT_PEOPLE_PAGE.controls).flatMap(([r, row]) => Object.entries(row).filter(([, ctl]) => /api\/show\/do\?a=panic"/.test(JSON.stringify(ctl))).map(([c]) => [Number(r), Number(c)]))[0] ?? null;
export const PEOPLE_DSK_AT = KEPT_PANIC ?? DSK_AT;
/** The kept page's keys without UNDO (no UNDO key on any page); its dashboard keys call their place (keyUrl). */
function keptControls(b, page) {
    const json = JSON.stringify(KEPT_PEOPLE_PAGE.controls).split(`"${KEPT_HTTP}"`).join(`"${CONN}"`).replace(/https?:\/\/[^"/]+\/api\/show\/do/g, `${b}/api/show/do`);
    const out = JSON.parse(json);
    for (const [r, row] of Object.entries(out))
        for (const [c, ctl] of Object.entries(row)) {
            if (/api\/show\/do\?a=(undo|panic)"/.test(JSON.stringify(ctl))) {
                delete row[Number(c)];
                continue;
            }
            const get = ctl?.steps?.[0]?.action_sets?.down?.find((a) => a.definitionId === 'get' && /\/api\/show\/do\?a=/.test(a.options?.url?.value ?? ''));
            if (get)
                get.options.url.value = keyUrl(b, page, Number(r), Number(c));
            if (/"definitionId":"dsk/.test(JSON.stringify(ctl)))
                withDskText(ctl);
        }
    // the downstream key takes PANIC's place (no PANIC key on any page)
    const dsk = out[DSK_AT[0]]?.[DSK_AT[1]];
    if (dsk && KEPT_PANIC) {
        delete out[DSK_AT[0]][DSK_AT[1]];
        (out[KEPT_PANIC[0]] ??= {})[KEPT_PANIC[1]] = dsk;
    }
    return out;
}
/** The places of the producer's PEOPLE page that have a key ("row/col"). */
export const KEPT_PEOPLE_PLACES = new Set(Object.entries(KEPT_PEOPLE_PAGE.controls).flatMap(([r, row]) => Object.keys(row).map((c) => `${r}/${c}`)));
/** The dashboard action of a key of the producer's PEOPLE page, if it calls this dashboard. */
export function keptPeopleAction(r, c) {
    const url = KEPT_PEOPLE_PAGE.controls[r]?.[c]?.steps?.[0]?.action_sets?.down?.find((a) => a.definitionId === 'get')?.options?.url?.value ?? '';
    const m = url.match(/\/api\/show\/do\?a=([^&]+)/);
    return m ? decodeURIComponent(m[1]) : null;
}
/** The producer's own connection to the dashboard on that page: the preset's one instead. */
const KEPT_HTTP = Object.entries(KEPT_PEOPLE_PAGE.connections).find(([, x]) => x.moduleId === 'generic-http')?.[0] ?? '';
const connections = () => ({ ...Object.fromEntries(Object.entries(KEPT_PEOPLE_PAGE.connections).filter(([id]) => id !== KEPT_HTTP)), [CONN]: CONN_DEF });
/** Companion's full export: all pages, the dashboard's HTTP connection (and the producer's vMix / ATEM ones, matched by name). */
export function companionPresetFile(cfg, pages, base, vmixBase, graphics) {
    const b = base.replace(/\/+$/, '');
    const out = {};
    for (const p of pages) {
        // a key with no text now (a free version place) is there dark: its name comes live when the version is added
        const keys = p.keys.map((row) => row.map((x) => (x ? { key: x.key, text: x.look.text, bg: x.look.bg, fg: x.look.fg } : null)));
        out[p.page] = { name: `SSL ${p.name}`, controls: pageControls(cfg, p, keys, b), gridSize: GRID };
    }
    const fb = fallbackControls(cfg, vmixBase, graphics);
    addDsk(fb, PRESET_PAGES.fallback, () => false);
    out[PRESET_PAGES.fallback] = { name: 'SSL FALLBACK', controls: fb, gridSize: GRID };
    return {
        version: FILE_VERSION, type: 'full', companionBuild: BUILD,
        pages: out,
        triggers: {},
        custom_variables: {},
        instances: connections(),
        connectionCollections: [],
    };
}
const GRID = { minColumn: 0, maxColumn: 7, minRow: 0, maxRow: 3 };
const COLOURS = (kind) => ({ board: 0x1e3a8a, lt: 0x166534, bug: 0xa16207, scene: 0x0f766e, team: 0x1e3a5f, sailor: 0x27303f, nav: 0x3f3f46, safety: 0x7c2d12, mode: 0x4c1d95 }[kind] ?? 0x3f3f46);
const hex = (c) => parseInt(c.replace('#', ''), 16) || 0;
const v = (value) => ({ value, isExpression: false });
/** A button as Companion 5.1 has it: a background box and a text layer. */
const control = (text, bg, down, fg = 0xffffff) => ({
    type: 'button-layered',
    style: { layers: [
            { id: 'canvas', name: 'Canvas', usage: 'auto', type: 'canvas', decoration: v('default'), showStatusIcons: v('default') },
            { id: 'box0', name: 'Background', usage: 'auto', type: 'box', pinnedProperties: ['color'], enabled: v(true), opacity: v(100), x: v(0), y: v(0), width: v(100), height: v(100), rotation: v(0), color: v(bg), cornerRadius: v(0), borderWidth: v(0), borderColor: v(0), borderPosition: v('inside') },
            { id: 'text0', name: 'Text', usage: 'auto', type: 'text', pinnedProperties: ['text', 'fontsize', 'fontsizeAllowShrink', 'color', 'halign', 'valign'], enabled: v(true), opacity: v(100), x: v(0), y: v(0), width: v(100), height: v(100), rotation: v(0), text: v(text), color: v(fg), halign: v('center'), valign: v('center'), fontsize: v(100), fontsizeAllowShrink: v(true), font: v('companion-sans'), weight: v('normal'), styles: v([]), outlineColor: v(4278190080) },
        ] },
    options: { stepProgression: 'auto', stepExpression: '', rotaryActions: false, canModifyStyleInApis: true, notes: '' },
    feedbacks: [],
    steps: { 0: { action_sets: { down, up: [] }, options: { runWhileHeld: [] } } },
    localVariables: [],
});
const CONN = 'ssl_dashboard_show';
const http = (id, url) => ({ type: 'action', id, definitionId: 'get', connectionId: CONN, options: { url: v(url), header: v('') }, upgradeIndex: 3 });
const setPage = (id, page) => ({ type: 'action', id, definitionId: 'set_page', connectionId: 'internal', options: { page: v(page), surfaceId: v('self') }, children: {} });
const CONN_DEF = { moduleInstanceType: 'connection', moduleId: 'generic-http', moduleVersionId: '3.2.0', sortOrder: 0, label: 'ssl_dashboard_show', isFirstInit: false, config: { prefix: '', proxyAddress: '', rejectUnauthorized: true, insecureHTTPParser: false, authType: 'none' }, secrets: {}, lastUpgradeIndex: 3, enabled: true };
function pageFile(name, page, controls) {
    return {
        version: FILE_VERSION, type: 'page', companionBuild: BUILD,
        page: { name, controls, gridSize: GRID },
        instances: connections(),
        connectionCollections: [],
        oldPageNumber: page,
    };
}
/** One Companion page export per deck page, plus the fallback page. */
export function companionFiles(cfg, base, vmixBase, graphics) {
    const b = base.replace(/\/+$/, '');
    const files = [];
    for (const p of deckPages(cfg)) {
        const keys = p.keys.map((row) => row.map((key) => (key ? { key, text: key.custom ? key.custom.replace(/\{auto\}/g, key.text) : key.text, bg: keyBg(cfg, key), fg: key.fg || '#ffffff' } : null)));
        files.push({ name: `deck${p.deck}-${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, page: p.page, file: pageFile(`SSL ${p.name}`, p.page, pageControls(cfg, p, keys, b)) });
    }
    const fb = fallbackControls(cfg, vmixBase, graphics);
    addDsk(fb, PRESET_PAGES.fallback, () => false);
    files.push({ name: 'fallback', page: PRESET_PAGES.fallback, file: pageFile('SSL FALLBACK', cfg.fallbackPage, fb) });
    return files;
}
/** The fallback page: straight to vMix, no dashboard needed; the data stays as it was last set. */
function fallbackControls(cfg, vmixBase, graphics) {
    const v = vmixBase.replace(/\/+$/, '');
    const fb = {};
    const first = (g) => g.inputs.map((x) => x.replace('{n}', '4').replace('{crew}', '9')).find((x) => !x.includes('{'));
    const pick = ['welcome', 'schedule', 'matchboard', 'results', 'compare', 'course', 'officials', 'weather', 'comm', 'bug', 'ticker', 'tickertop', 'socials', 'sponsors', 'lbar'];
    const fbKeys = pick.map((id) => graphics.find((g) => g.id === id)).filter((g) => !!g);
    fbKeys.slice(0, 16).forEach((g, i) => {
        const r = Math.floor(i / 8), c = i % 8;
        (fb[r] ??= {})[c] = control(`FB\\n${g.label.toUpperCase().slice(0, 14)}`, COLOURS(g.kind), [http(`fb${i}`, `${v}/api/?Function=OverlayInput${g.overlay}&Input=${encodeURIComponent(first(g))}`)]);
    });
    fb[2] = {
        0: control('FB OUT\\nBOARD', 0x1e3a8a, [http('fbo1', `${v}/api/?Function=OverlayInput1Out`)]),
        1: control('FB OUT\\nLT', 0x166534, [http('fbo2', `${v}/api/?Function=OverlayInput2Out`)]),
        2: control('FB OUT\\nBUG', 0xa16207, [http('fbo3', `${v}/api/?Function=OverlayInput3Out`)]),
        3: control('FB OUT\\nSCENE', 0x0f766e, [http('fbo4', `${v}/api/?Function=OverlayInput4Out`)]),
        7: control('FB CUT\\nALL', 0x991b1b, [1, 2, 3, 4].map((n) => http(`fbx${n}`, `${v}/api/?Function=OverlayInput${n}Off`))),
    };
    fb[3] = {
        0: control('DECK 1\\nHOME', 0x3f3f46, [setPage('fbn1', PRESET_PAGES.deck1)]),
        1: control('DECK 2\\nHOME', 0x3f3f46, [setPage('fbn2', PRESET_PAGES.deck2)]),
    };
    return fb;
}
