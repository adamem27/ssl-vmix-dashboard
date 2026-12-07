import { DB, getSetting, newId, nowIso, setSetting } from '../db/db.js';
import path from 'node:path';
import { badRequest, notFound } from './errors.js';
import { isWindowsPath, joinVmixPath } from './paths.js';

/**
 * General graphics that can exist in several versions at once (like People): welcome, follow us, tickers,
 * race officials, announcements. Each version is one row of its sheet in the vMix workbook; the column
 * names are the field keys, so a GT title with fields named the same maps itself (vMix “Auto”).
 * Fields and defaults follow the SSL26 broadcast boards (finals-broadcast_ssl26_v2) and the jury .gtzip.
 */
export type FieldType = 'text' | 'select' | 'list' | 'image';
export interface GraphicField {
  key: string; label: string; type?: FieldType; options?: string[]; placeholder?: string; default?: string; wide?: boolean; hint?: string;
  /** shown only on versions of these presets ('' = a free version); every version when unset */
  only?: string[];
  /** kept in the data, never shown as an input */
  hidden?: boolean;
}
/** A fixed version of a graphic: always there, only its changing parts are typed (a ticker such as WARNING SIGNAL). */
export interface GraphicPreset { id: string; name: string; data: Record<string, string> }
export interface GraphicKind { kind: string; label: string; sheet: string; description: string; fields: GraphicField[]; defaults: { name: string; data: Record<string, string> }[]; presets?: GraphicPreset[] }

/** The Race officials panel: its roles, each with the names under it (NAME 1–12 in order), as in the officials list. */
export const OFFICIAL_ROLES: { role: string; names: { i: number; name: string }[] }[] = (() => {
  const list: [string, string[]][] = [
    ['REGATTA DIRECTOR', ['Paul Hutton-Ashkenny (GBR)']], ['PRINCIPAL RACE OFFICER', ['Ricardo Navarro (BRA)']],
    ['RACE OFFICERS', ['Walter Boddener (BRA)', 'Alejandro Martin (ESP)']], ['TECHNICAL COMMITTEE', ['Simon Bovay (SUI)', 'Oscar Alonso Rodriguez (ESP)']],
    ['CHIEF UMPIRE', ['Gonzalo Heredia (ARG)']], ['INTERNATIONAL JURY', ['Ilha Nelson (BRA)', '']],
    ['JURY CHAIRMAN (REMOTE)', ['Andrus Poksi (EST)']], ['JURY (REMOTE)', ['Neven Baren (CRO)', 'Johanna Poksi (EST)']],
  ];
  let n = 0;
  return list.map(([role, names]) => ({ role, names: names.map((name) => ({ i: ++n, name })) }));
})();
export const OFFICIAL_NAMES = OFFICIAL_ROLES.reduce((a, r) => a + r.names.length, 0);

export const GRAPHIC_KINDS: GraphicKind[] = [
  {
    kind: 'welcome', label: 'Welcome', sheet: 'Welcome',
    description: 'Welcome bar: the stage on top, the day and the date below (SSL GOLD CUP, BRAZIL 2026, city and country are fixed in the title).',
    fields: [
      { key: 'stage', label: 'Stage', placeholder: 'Pan-American Qualifiers', hint: 'top line of the Welcome bar' },
      { key: 'day', label: 'Day', placeholder: 'Day 1' },
      { key: 'date', label: 'Date', placeholder: 'today', hint: 'DD.MM.YYYY; empty = today' },
    ],
    defaults: [{ name: 'Welcome', data: {} }],
  },
  {
    kind: 'announcement', label: 'Announcements', sheet: 'Announcements',
    description: 'Announcement bugs: one line of text and an icon (the race flag, or the SSL star). One version per race flag, plus Replay. Every version is on its own Stream Deck key, on page BUGS OFTEN or BUGS RARE (Stream Deck field); a new one at once.',
    fields: [
      { key: 'text', label: 'Text', wide: true, default: 'ANNOUNCEMENT' },
      { key: 'icon', label: 'Icon', type: 'image', hint: 'PNG: the race flag or the SSL star' },
      { key: 'deck', label: 'Stream Deck', type: 'select', options: ['Often', 'Rare'], default: 'Rare', hint: 'page BUGS OFTEN or BUGS RARE' },
    ],
    defaults: [],
  },
  {
    kind: 'ticker', label: 'Tickers', sheet: 'Tickers',
    description: 'Scrolling bars. The fixed tickers need only their changing parts; your own tickers take one message per line. The separator goes between messages and after the last, so the text loops. Every version is on its own Show control key (page TICKERS), a new one at once.',
    fields: [
      { key: 'preset', label: 'Preset', hidden: true },
      { key: 'position', label: 'Position', type: 'select', options: ['Top', 'Bottom'], default: 'Bottom' },
      { key: 'separator', label: 'Separator', default: ' I ' },
      { key: 'race', label: 'Race', placeholder: 'auto', hint: 'empty = next race', only: ['warning', 'delay'] },
      { key: 'group', label: 'Group', placeholder: 'auto', hint: 'letter; empty = racing now', only: ['warning', 'delay'] },
      { key: 'time', label: 'Warning signal at', placeholder: '10:00', only: ['warning'] },
      { key: 'timezone', label: 'Time zone', default: 'GMT-3', only: ['warning'] },
      { key: 'when', label: 'When', default: 'TOMORROW', only: ['thanks'] },
      { key: 'day', label: 'Day', default: '2ND DAY', only: ['thanks'] },
      { key: 'event', label: 'Event', default: 'SSL GOLD CUP PAN-AMERICAN QUALIFIERS', wide: true, only: ['thanks'] },
      { key: 'reason', label: 'Reason', default: 'WEATHER CONDITIONS', wide: true, only: ['delay'] },
      { key: 'text', label: 'Text', wide: true, placeholder: 'Your text', only: ['custom'] },
      { key: 'items', label: 'Messages', type: 'list', wide: true, hint: 'One message per line', only: [''] },
    ],
    presets: [
      { id: 'warning', name: 'Warning signal', data: {} },
      { id: 'thanks', name: 'Thanks for watching', data: {} },
      { id: 'delay', name: 'Delay', data: {} },
      { id: 'custom', name: 'Custom text', data: {} },
    ],
    defaults: [
      { name: 'Top ticker', data: { position: 'Top', items: 'SSL GOLD CUP 2026\nRIO DE JANEIRO, BRAZIL' } },
      { name: 'Bottom ticker', data: { position: 'Bottom', items: 'RACE 2 WILL START SOON' } },
    ],
  },
  {
    kind: 'course', label: 'Race course', sheet: 'Race course',
    description: 'Race course board: its title, the mark called out and the layout (which course title to show).',
    fields: [
      { key: 'title', label: 'Title', default: 'RACE COURSE' },
      { key: 'mark', label: 'Mark', default: 'MARK 1' },
      { key: 'layout', label: 'Layout', type: 'select', options: ['1x', '2x', 'Horizontal 1x', 'Horizontal 2x', 'Vertical 1x', 'Vertical 2x'], default: '1x' },
    ],
    defaults: [{ name: 'Race course', data: {} }],
  },
  {
    kind: 'officials', label: 'Race officials', sheet: 'Race officials',
    description: 'The officials panel (Race_officials_PanAm.gtzip): a title, 8 roles and 12 names, each name under its role as the panel shows it. An empty line stays empty.',
    fields: [
      { key: 'title', label: 'Title', default: 'RACE OFFICIALS', wide: true },
      ...OFFICIAL_ROLES.flatMap((r, i) => [
        { key: `role_${i + 1}`, label: `Role ${i + 1}`, default: r.role, wide: true },
        ...r.names.map((n) => ({ key: `name_${n.i}`, label: `Name ${n.i}`, default: n.name, hint: `under role ${i + 1}` })),
      ]),
    ],
    defaults: [{ name: 'Race officials', data: {} }],
  },
  {
    kind: 'socials', label: 'Follow us', sheet: 'Follow us',
    description: 'Social media bar and side panel.',
    fields: [
      { key: 'website', label: 'Website', default: 'WWW.WORLDOFSAILORS.COM' },
      { key: 'facebook', label: 'Facebook', default: '@SSLGOLDCUP' },
      { key: 'youtube', label: 'YouTube', default: '@STARSAILORS' },
      { key: 'instagram', label: 'Instagram', default: '@SSLGOLDCUP' },
      { key: 'tiktok', label: 'TikTok' },
      { key: 'x', label: 'X' },
      { key: 'hashtag', label: 'Hashtag', placeholder: '#SSLGOLDCUP' },
    ],
    defaults: [{ name: 'Follow us', data: {} }],
  },
  {
    // last, so the blocks of the General sheet keep their cells (it is not in that sheet: its keys fill the title)
    kind: 'tickertop', label: 'Top ticker', sheet: 'Top ticker',
    description: 'The scrolling bar at the top of the screen (vMix input ssl_ticker_top), on and off with TOP TICKER ON / OFF (page AFTER / BREAK) whatever else is on air. One message per line; every version on its own key (page TICKERS, bottom row), a new one at once.',
    fields: [
      { key: 'separator', label: 'Separator', default: ' I ' },
      { key: 'items', label: 'Messages', type: 'list', wide: true, hint: 'One message per line' },
    ],
    defaults: [{ name: 'Top ticker', data: { items: 'SSL GOLD CUP 2026' } }],
  },
];
/** Graphics added after events were made: their default versions once for those events too (a deleted one stays deleted). */
const LATER_KINDS = ['tickertop'];

const kindOf = (kind: string) => {
  const k = GRAPHIC_KINDS.find((x) => x.kind === kind);
  if (!k) throw badRequest(`Unknown graphic: ${kind}`);
  return k;
};

export interface GraphicSet { id: string; kind: string; name: string; data: Record<string, string>; sort: number; updatedAt: string }

function clean(k: GraphicKind, data: Record<string, unknown>, base: Record<string, string>) {
  const out = { ...base };
  for (const f of k.fields) if (data[f.key] !== undefined) out[f.key] = String(data[f.key] ?? '').slice(0, f.type === 'list' ? 4000 : 500);
  return out;
}

const fromRow = (r: any): GraphicSet => {
  let data: Record<string, string> = {};
  try { data = JSON.parse(r.data); } catch { /* empty */ }
  // announcements had a separate heading: an announcement with only a heading keeps it as its text
  if (r.kind === 'announcement' && data.heading && !data.text) data = { ...data, text: data.heading };
  return { id: r.id, kind: r.kind, name: r.name, data, sort: r.sort, updatedAt: r.updated_at };
};

/** Adds the default versions once per event (deleting them later is respected). */
export function seedGraphicSets(db: DB, eventId: string) {
  const flag = `graphicSets.seeded.${eventId}`;
  if (getSetting(db, flag)) { seedLaterKinds(db, eventId); ensurePresets(db, eventId); return; }
  for (const k of GRAPHIC_KINDS) {
    if (db.prepare('SELECT 1 FROM graphic_sets WHERE event_id = ? AND kind = ?').get(eventId, k.kind)) continue;
    for (const d of k.defaults) createGraphicSet(db, eventId, k.kind, d.name, d.data);
  }
  setSetting(db, flag, '1');
  seedLaterKinds(db, eventId);
  ensurePresets(db, eventId);
}
function seedLaterKinds(db: DB, eventId: string) {
  for (const kind of LATER_KINDS) {
    const flag = `graphicSets.seeded.${eventId}.${kind}`;
    if (getSetting(db, flag)) continue;
    if (!db.prepare('SELECT 1 FROM graphic_sets WHERE event_id = ? AND kind = ?').get(eventId, kind)) for (const d of kindOf(kind).defaults) createGraphicSet(db, eventId, kind, d.name, d.data);
    setSetting(db, flag, '1');
  }
}

/**
 * The announcement bugs: one per race signal (race-flags/ in the assets folder), plus Replay with the SSL star. In the
 * order of the list: the flags used most, then the combinations of signals, then the rest (Racing Rules of Sailing
 * 2025–2028, Race Signals; the coloured ones without a letter are the umpires' flags).
 */
export const FLAG_ANNOUNCEMENTS: { name: string; text: string; icon: string }[] = [
  // used most (OFTEN_ANNOUNCEMENTS)
  { name: 'X – Individual recall', text: 'INDIVIDUAL RECALL', icon: 'X_individual_recall.png' },
  { name: 'First substitute – General recall', text: 'GENERAL RECALL', icon: 'FIRST_SUBSTITUTE_general_recall.png' },
  { name: 'AP – Postponed', text: 'RACE POSTPONED', icon: 'AP_postponed.png' },
  { name: 'AP over A – Postponed, no more racing today', text: 'RACE POSTPONED - NO MORE RACING TODAY', icon: 'AP_over_A_postponed_no_more_racing_today.png' },
  { name: 'S – Shortened course', text: 'SHORTENED COURSE', icon: 'S_shortened_course.png' },
  { name: 'C – Change of course', text: 'CHANGE OF COURSE', icon: 'C_change_of_course.png' },
  { name: 'Green – No penalty', text: 'NO PENALTY', icon: 'GREEN_no_penalty.png' },
  { name: 'Yellow – Penalty', text: 'PENALTY', icon: 'YELLOW_penalty.png' },
  { name: 'Black – Disqualified', text: 'DISQUALIFIED', icon: 'BLACK_disqualified.png' },
  // combinations: C with the red rectangle, green triangle, − or + (rule 33), AP over a numeral pennant, AP/N over H or A
  { name: 'C + red – Mark moved to port', text: 'MARK MOVED TO PORT', icon: 'C_red_mark_moved_to_port.png' },
  { name: 'C + green – Mark moved to starboard', text: 'MARK MOVED TO STARBOARD', icon: 'C_green_mark_moved_to_starboard.png' },
  { name: 'C + minus – Next leg shortened', text: 'NEXT LEG SHORTENED', icon: 'C_minus_leg_shortened.png' },
  { name: 'C + plus – Next leg lengthened', text: 'NEXT LEG LENGTHENED', icon: 'C_plus_leg_lengthened.png' },
  { name: 'AP over H – Postponed, signals ashore', text: 'RACE POSTPONED - FURTHER SIGNALS ASHORE', icon: 'AP_over_H_postponed_signals_ashore.png' },
  { name: 'AP over 1 – Postponed 1 hour', text: 'RACE POSTPONED BY 1 HOUR', icon: 'AP_over_1_postponed_1_hour.png' },
  { name: 'AP over 2 – Postponed 2 hours', text: 'RACE POSTPONED BY 2 HOURS', icon: 'AP_over_2_postponed_2_hours.png' },
  { name: 'AP over 3 – Postponed 3 hours', text: 'RACE POSTPONED BY 3 HOURS', icon: 'AP_over_3_postponed_3_hours.png' },
  { name: 'N over H – Abandoned, signals ashore', text: 'RACE ABANDONED - FURTHER SIGNALS ASHORE', icon: 'N_over_H_abandoned_signals_ashore.png' },
  { name: 'N over A – Abandoned, no more racing today', text: 'RACE ABANDONED - NO MORE RACING TODAY', icon: 'N_over_A_abandoned_no_more_racing_today.png' },
  // the rest
  { name: 'P – Preparatory', text: 'PREPARATORY SIGNAL', icon: 'P_preparatory.png' },
  { name: 'I – Round the ends', text: 'I FLAG - ROUND THE ENDS RULE', icon: 'I_preparatory_round_the_ends.png' },
  { name: 'Z – 20% penalty', text: 'Z FLAG - 20% PENALTY RULE', icon: 'Z_preparatory_20_percent_penalty.png' },
  { name: 'U – U flag rule', text: 'U FLAG RULE', icon: 'U_preparatory_u_flag.png' },
  { name: 'Black – Black flag rule', text: 'BLACK FLAG RULE', icon: 'BLACK_preparatory_black_flag.png' },
  { name: 'N – Abandoned', text: 'RACE ABANDONED', icon: 'N_abandoned.png' },
  { name: 'M – Mark replaced', text: 'MARK REPLACED', icon: 'M_mark_replaced.png' },
  { name: 'L – Come within hail', text: 'COME WITHIN HAIL', icon: 'L_come_within_hail.png' },
  { name: 'Y – Wear lifejackets', text: 'WEAR LIFEJACKETS', icon: 'Y_wear_lifejackets.png' },
  { name: 'A – No more racing today', text: 'NO MORE RACING TODAY', icon: 'A_ashore.png' },
  { name: 'H – Signals ashore', text: 'FURTHER SIGNALS ASHORE', icon: 'H_ashore.png' },
  { name: 'V – Monitor safety channel', text: 'MONITOR THE SAFETY CHANNEL', icon: 'V_safety_monitor_channel.png' },
  { name: 'Orange – Start line', text: 'START LINE', icon: 'ORANGE_start_line.png' },
  { name: 'Blue – Finish line', text: 'FINISH LINE', icon: 'BLUE_finish_line.png' },
  { name: 'Red – Penalty / protest', text: 'PROTEST', icon: 'RED_penalty_protest.png' },
  { name: 'Green and white – No penalty', text: 'NO PENALTY', icon: 'GREEN_WHITE_no_penalty.png' },
];
/** The combinations added in 1.0 (flags2): existing events get them once. */
const NEW_COMBOS = ['C + red – Mark moved to port', 'C + green – Mark moved to starboard', 'C + minus – Next leg shortened',
  'C + plus – Next leg lengthened', 'AP over 1 – Postponed 1 hour', 'AP over 2 – Postponed 2 hours', 'AP over 3 – Postponed 3 hours'];
/** Replay: its icon is the SSL star, empty until that PNG is added (Icon field). */
export const REPLAY_ANNOUNCEMENT = { name: 'Replay', text: 'REPLAY', icon: '' };
/** The announcements used most, on the BUGS OFTEN page; every other one is on BUGS RARE. */
export const OFTEN_ANNOUNCEMENTS = ['X – Individual recall', 'First substitute – General recall', 'AP – Postponed', 'AP over A – Postponed, no more racing today',
  'S – Shortened course', 'C – Change of course', 'Green – No penalty', 'Yellow – Penalty', 'Black – Disqualified', 'Replay'];
/** On the BUGS OFTEN page as well (Stream Deck: Often): the mark moved signals, needed quickly during a race. */
const OFTEN_DECK = [...OFTEN_ANNOUNCEMENTS, 'C + red – Mark moved to port', 'C + green – Mark moved to starboard', 'C + minus – Next leg shortened', 'C + plus – Next leg lengthened'];
/** The order of the Announcements list: the flags used most (and Replay), the combinations, the rest; your own after them. */
export const ANNOUNCEMENT_ORDER = [...OFTEN_ANNOUNCEMENTS, ...FLAG_ANNOUNCEMENTS.map((a) => a.name).filter((n) => !OFTEN_ANNOUNCEMENTS.includes(n))];

function sortAnnouncements(db: DB, eventId: string) {
  const order = ANNOUNCEMENT_ORDER.map((n) => n.toLowerCase());
  const rank = (n: string) => { const i = order.indexOf(n.toLowerCase()); return i < 0 ? order.length : i; };
  const sorted = [...listGraphicSets(db, eventId, 'announcement')].sort((x, y) => rank(x.name) - rank(y.name) || x.sort - y.sort);
  const upd = db.prepare('UPDATE graphic_sets SET sort = ? WHERE id = ?');
  db.transaction(() => sorted.forEach((x, i) => upd.run(i + 1, x.id)))();
}

/** An announcement on the BUGS OFTEN page (Stream Deck: Often). */
export const isOften = (a: { data: Record<string, string> }) => (a.data.deck ?? '').toLowerCase() === 'often';
/** Announcements seeded by earlier versions; they go when the flag set comes in (versions you added stay). */
const OLD_ANNOUNCEMENTS = ['announcement', 'false start', 'warning signal', 'general recall', 'individual recall', 'penalty', 'race postponed',
  'race abandoned', 'delay – weather', 'delay – other reasons', 'thanks for watching', 'custom text'];

/** The fixed versions (presets) of every graphic, made when missing; and the newer default versions, once. */
export function ensurePresets(db: DB, eventId: string) {
  for (const k of GRAPHIC_KINDS) {
    for (const p of k.presets ?? []) {
      const rows = listGraphicSets(db, eventId, k.kind);
      if (rows.some((r) => r.data.preset === p.id)) continue;
      createGraphicSet(db, eventId, k.kind, p.name, { ...p.data, preset: p.id });
    }
  }
  const flag = `graphicSets.more.${eventId}`;
  if (!getSetting(db, flag)) {
    if (!listGraphicSets(db, eventId, 'course').length) createGraphicSet(db, eventId, 'course', 'Race course', {});
    setSetting(db, flag, '1');
  }
  // announcements = race flags + Replay (once per event; a deleted one stays deleted)
  const flags = `graphicSets.flags.${eventId}`;
  if (!getSetting(db, flags)) {
    const cur = listGraphicSets(db, eventId, 'announcement');
    for (const r of cur) if (OLD_ANNOUNCEMENTS.includes(r.name.toLowerCase())) db.prepare('DELETE FROM graphic_sets WHERE id = ?').run(r.id);
    const have = new Set(listGraphicSets(db, eventId, 'announcement').map((r) => r.name.toLowerCase()));
    db.transaction(() => {
      for (const a of FLAG_ANNOUNCEMENTS) if (!have.has(a.name.toLowerCase())) createGraphicSet(db, eventId, 'announcement', a.name, { text: a.text, icon: `race-flags/${a.icon}` });
      if (!have.has('replay')) createGraphicSet(db, eventId, 'announcement', REPLAY_ANNOUNCEMENT.name, { text: REPLAY_ANNOUNCEMENT.text, icon: REPLAY_ANNOUNCEMENT.icon });
    })();
    sortAnnouncements(db, eventId);
    setSetting(db, flags, '1');
  }
  // the combinations of signals (C + red…, AP over 1…), once for the events made before them; then the list in its new
  // order (used most, combinations, the rest, your own last). A deleted one stays deleted, your texts and icons stay.
  const flags2 = `graphicSets.flags2.${eventId}`;
  if (!getSetting(db, flags2)) {
    const have = new Set(listGraphicSets(db, eventId, 'announcement').map((r) => r.name.toLowerCase()));
    const often = new Set(OFTEN_DECK.map((n) => n.toLowerCase()));
    db.transaction(() => {
      for (const a of FLAG_ANNOUNCEMENTS) {
        if (!NEW_COMBOS.includes(a.name) || have.has(a.name.toLowerCase())) continue;
        createGraphicSet(db, eventId, 'announcement', a.name, { text: a.text, icon: `race-flags/${a.icon}`, deck: often.has(a.name.toLowerCase()) ? 'Often' : 'Rare' });
      }
    })();
    sortAnnouncements(db, eventId);
    setSetting(db, flags2, '1');
  }
  // Race officials: a second name under INTERNATIONAL JURY (NAME 9), so the names after it move one down, once
  const off = `graphicSets.officials2.${eventId}`;
  const off3 = `graphicSets.officials3.${eventId}`;
  if (!getSetting(db, off3)) {
    if (getSetting(db, off)) {
      const upd = db.prepare('UPDATE graphic_sets SET data = ? WHERE id = ?');
      for (const o of listGraphicSets(db, eventId, 'officials')) {
        const d = { ...o.data };
        for (let i = 11; i >= 9; i--) d[`name_${i + 1}`] = d[`name_${i}`] ?? '';
        d.name_9 = '';
        upd.run(JSON.stringify(d), o.id);
      }
    }
    setSetting(db, off3, '1');
  }
  // Race officials: the panel's fields (title, roles, names), filled from the officials list once where empty
  if (!getSetting(db, off)) {
    const k = GRAPHIC_KINDS.find((x) => x.kind === 'officials')!;
    const upd = db.prepare('UPDATE graphic_sets SET data = ? WHERE id = ?');
    for (const o of listGraphicSets(db, eventId, 'officials')) {
      const data = { ...o.data };
      for (const fd of k.fields) if (!data[fd.key]?.trim() && fd.default) data[fd.key] = fd.default;
      upd.run(JSON.stringify(data), o.id);
    }
    setSetting(db, off, '1');
  }
  // every announcement on BUGS OFTEN or BUGS RARE by its name (once per event; later the Stream Deck field decides)
  const decks = `graphicSets.decks.${eventId}`;
  if (!getSetting(db, decks)) {
    const often = new Set(OFTEN_DECK.map((n) => n.toLowerCase()));
    const upd = db.prepare('UPDATE graphic_sets SET data = ? WHERE id = ?');
    db.transaction(() => {
      for (const a of listGraphicSets(db, eventId, 'announcement')) upd.run(JSON.stringify({ ...a.data, deck: often.has(a.name.toLowerCase()) ? 'Often' : 'Rare' }), a.id);
    })();
    setSetting(db, decks, '1');
  }
  // the lists in the order of the Stream Deck keys, once: announcements on BUGS OFTEN, then BUGS RARE; the fixed tickers
  // first (as the Tickers tab showed them). After this the order is yours: moved by hand (setGraphicSetOrder), never sorted again.
  const order = `graphicSets.order.${eventId}`;
  if (!getSetting(db, order)) {
    const ann = listGraphicSets(db, eventId, 'announcement');
    const tick = listGraphicSets(db, eventId, 'ticker');
    db.transaction(() => {
      setGraphicSetOrder(db, eventId, 'announcement', [...ann.filter(isOften), ...ann.filter((a) => !isOften(a))].map((a) => a.id));
      setGraphicSetOrder(db, eventId, 'ticker', [...tick.filter((t) => t.data.preset), ...tick.filter((t) => !t.data.preset)].map((t) => t.id));
    })();
    setSetting(db, order, '1');
  }
}

/**
 * Where vMix finds a picture of a graphic: a path in the dashboard's assets folder (race-flags/X.png) under the vMix
 * assets root (or the local folder when no root is set); an absolute path stays as it is.
 */
export function imagePath(db: DB, assetsDir: string | null, v: string | undefined): string {
  const s = (v ?? '').trim();
  if (!s || isWindowsPath(s) || s.startsWith('/')) return s;
  const root = getSetting(db, 'paths.vmixAssetsRoot');
  if (root) return joinVmixPath(root, s);
  return assetsDir ? path.join(assetsDir, ...s.split('/')) : s;
}

export function listGraphicSets(db: DB, eventId: string, kind?: string): GraphicSet[] {
  const rows = db.prepare(`SELECT * FROM graphic_sets WHERE event_id = ? ${kind ? 'AND kind = ?' : ''} ORDER BY kind, sort, created_at`).all(...(kind ? [eventId, kind] : [eventId]));
  return rows.map(fromRow);
}

export function createGraphicSet(db: DB, eventId: string, kind: string, name: string, data: Record<string, unknown> = {}, copyFrom?: string) {
  const k = kindOf(kind);
  let base = Object.fromEntries(k.fields.map((f) => [f.key, f.default ?? '']));
  if (copyFrom) {
    const src = db.prepare('SELECT * FROM graphic_sets WHERE id = ? AND kind = ?').get(copyFrom, kind);
    if (!src) throw notFound('Graphic version');
    base = { ...base, ...fromRow(src).data };
    delete base.preset; // a copy of a fixed version is an ordinary one
    if (fromRow(src).data.preset) base.items = tickerMessages(fromRow(src).data).join('\n');
  }
  const id = newId(); const t = nowIso();
  const sort = (db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM graphic_sets WHERE event_id = ? AND kind = ?').get(eventId, kind) as { n: number }).n;
  db.prepare('INSERT INTO graphic_sets (id, event_id, kind, name, data, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, eventId, kind, name.trim().slice(0, 80) || k.label, JSON.stringify(clean(k, data, base)), sort, t, t);
  return id;
}

export function updateGraphicSet(db: DB, id: string, patch: { name?: string; data?: Record<string, unknown> }) {
  const r = db.prepare('SELECT * FROM graphic_sets WHERE id = ?').get(id);
  if (!r) throw notFound('Graphic version');
  const cur = fromRow(r);
  const k = kindOf(cur.kind);
  const name = patch.name !== undefined ? patch.name.trim().slice(0, 80) || cur.name : cur.name;
  const data = patch.data ? clean(k, patch.data, cur.data) : cur.data;
  db.prepare('UPDATE graphic_sets SET name = ?, data = ?, updated_at = ? WHERE id = ?').run(name, JSON.stringify(data), nowIso(), id);
  return fromRow(db.prepare('SELECT * FROM graphic_sets WHERE id = ?').get(id));
}

export function deleteGraphicSet(db: DB, id: string) {
  const r = db.prepare('SELECT * FROM graphic_sets WHERE id = ?').get(id);
  if (r && fromRow(r).data.preset) throw badRequest('This is a fixed version: change its fields instead of deleting it.');
  if (!db.prepare('DELETE FROM graphic_sets WHERE id = ?').run(id).changes) throw notFound('Graphic version');
}

/**
 * The versions of a graphic in the order given (by hand in General graphics): its rows in the sheet and its Stream Deck
 * keys follow it (announcements: by position on BUGS OFTEN / BUGS RARE, tickers on TICKERS). Versions not named keep
 * their order after the named ones; ids of other graphics or events are ignored.
 */
export function setGraphicSetOrder(db: DB, eventId: string, kind: string, ids: string[]) {
  kindOf(kind);
  const list = (db.prepare('SELECT id FROM graphic_sets WHERE event_id = ? AND kind = ? ORDER BY sort, created_at').all(eventId, kind) as { id: string }[]).map((r) => r.id);
  const known = new Set(list);
  const named = [...new Set(ids)].filter((id) => known.has(id));
  const rest = list.filter((id) => !named.includes(id));
  const upd = db.prepare('UPDATE graphic_sets SET sort = ? WHERE id = ?');
  db.transaction(() => [...named, ...rest].forEach((id, n) => upd.run(n + 1, id)))();
}

/** Moves a version up or down among the versions of its graphic (row order in the sheet). */
export function moveGraphicSet(db: DB, id: string, dir: -1 | 1) {
  const r = db.prepare('SELECT * FROM graphic_sets WHERE id = ?').get(id) as any;
  if (!r) throw notFound('Graphic version');
  const list = db.prepare('SELECT id FROM graphic_sets WHERE event_id = ? AND kind = ? ORDER BY sort, created_at').all(r.event_id, r.kind) as { id: string }[];
  const i = list.findIndex((x) => x.id === id), j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  const upd = db.prepare('UPDATE graphic_sets SET sort = ? WHERE id = ?');
  db.transaction(() => list.forEach((x, n) => upd.run(n + 1, x.id)))();
}

/** What fills the automatic parts of a ticker: the group racing now (its letter) and its next race. */
export interface TickerAuto { group?: string; race?: string }

const up = (s: string | undefined) => (s ?? '').trim().toUpperCase();
/** The messages of a ticker: its lines, or the one sentence of a fixed ticker built from its fields. */
export function tickerMessages(data: Record<string, string>, auto: TickerAuto = {}): string[] {
  const group = up(data.group) || up(auto.group) || '?';
  const race = up(data.race) || up(auto.race) || '?';
  switch (data.preset) {
    case 'warning': return [`RACE ${race} OF GROUP ${group} WARNING SIGNAL AT ${up(data.time) || '?'}${data.timezone?.trim() ? ` (${up(data.timezone)})` : ''}`];
    case 'thanks': return [`THANKS FOR WATCHING - JOIN US ${up(data.when) || 'TOMORROW'} FOR THE ${up(data.day) || '2ND DAY'} OF THE ${up(data.event)}`];
    case 'delay': return [`WE ARE BACK SOON - RACE ${race} OF GROUP ${group} IS DELAYED DUE TO ${up(data.reason) || 'WEATHER CONDITIONS'}`];
    case 'custom': return data.text?.trim() ? [data.text.trim()] : [];
    default: return (data.items ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }
}

/** A scrolling ticker restarts only when its text has run out: the loop is repeated (3× and 600 characters at least). */
export const TICKER_REPEAT = { times: 3, chars: 600 };

/**
 * Ticker text: messages joined with the separator, which also closes each loop, and the loop repeated so the
 * ticker runs on without a gap (vMix starts the text again only after all of it has gone by).
 */
export function tickerText(data: Record<string, string>, auto: TickerAuto = {}) {
  const items = tickerMessages(data, auto);
  if (!items.length) return '';
  const sep = data.separator || ' I ';
  // the ticker on air is always in capitals, however it was typed
  return repeatLoop(items.join(sep) + sep).toLocaleUpperCase('en-US');
}

/** One loop of a ticker repeated: 3× and 600 characters at least. */
export function repeatLoop(loop: string) {
  if (!loop) return '';
  let out = loop;
  for (let i = 1; i < TICKER_REPEAT.times || out.length < TICKER_REPEAT.chars; i++) out += loop;
  return out;
}

/** Sheet rows for one graphic: one per version, `set` first, then every field (tickers also get `text`). */
export function graphicSheetRows(db: DB, eventId: string, kind: string, auto: TickerAuto = {}, assetsDir: string | null = null): Record<string, string>[] {
  const k = kindOf(kind);
  return listGraphicSets(db, eventId, kind).map((s) => {
    const row: Record<string, string> = { set: s.name };
    for (const f of k.fields) row[f.key] = f.type === 'image' ? imagePath(db, assetsDir, s.data[f.key]) : f.type === 'list' ? (s.data[f.key] ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join(' | ') : s.data[f.key] ?? '';
    if (kind === 'ticker' || kind === 'tickertop') row.text = tickerText(s.data, auto);
    return row;
  });
}
