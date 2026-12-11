/**
 * Split times and finish times put right by hand (Adam, 9 Dec: the tracking often sees two boats cross a mark or the
 * line the wrong way round, and on air there is no time to argue with it). Per race and per mark ("finish" for the
 * line), a mark is either AUTO (no entry: GeoRacing's times as they come) or by hand (an entry, maybe empty): each boat's
 * time shifted by an offset in milliseconds. GeoRacing's data keeps coming; the offsets ride on top of it, so a boat
 * that rounds later still appears by itself. Every graphic reads the corrected times (TrackingFeed.snapshot).
 *
 * A time set by hand (Adam, 11 Dec: a tracker that misses a mark or switches off): the boat's race time at the mark,
 * stored under "=" + its boat key in ms from the start; it stands instead of GeoRacing's time, whether GeoRacing has
 * one or not (a boat with no split there gets one), and only on a mark BY HAND.
 */
import type { FeedSnapshot } from './feed.js';
import type { GrSplit, GrSplitMark } from './parse.js';

/** mark key ("finish" or the split mark's id) → boat key (actor id, else start number) → offset (ms); "=" + boat key →
 * the boat's race time there set by hand (ms from the start) */
export type MarkCorrections = Record<string, Record<string, number>>;
export const FINISH = 'finish';
/** the prefix of a time set by hand */
export const SET = '=';

export const boatKey = (b: { actorId?: string; id?: string; startNumber?: string }) => String(b.actorId || b.id || b.startNumber || '');
export const markKey = (m: GrSplitMark) => (m.role === 'finish' ? FINISH : m.id);

/** a mark's splits with the offsets and the times set by hand: in order of their new times, ranks and gaps worked
 * out again; a boat GeoRacing has no time for there but one set by hand is added */
function correctMark(m: GrSplitMark, off: Record<string, number>, sn: FeedSnapshot, finishAt?: Map<string, number>): GrSplitMark {
  const start = Date.parse(sn.race?.startTime ?? '');
  const at = (race: number, fallback: string) => (Number.isFinite(start) ? new Date(start + race * 1000).toISOString() : fallback);
  // a split's entry under its actor id or its start number (GeoRacing's split times often carry no actor id, while the
  // finish card keys its boats by the ranks' actor ids: Adam, 11 Dec, a finish reordered BY HAND not reaching TIMING AT
  // MARK at the finish)
  const idOf = (x: GrSplit) => x.actorId || sn.actors.find((a) => a.startNumber && a.startNumber === x.startNumber)?.id || '';
  const get = (x: GrSplit, pre = '') => { for (const k of [idOf(x), boatKey(x), x.startNumber]) if (k && off[pre + k] != null) return off[pre + k]; return undefined; };
  // GeoRacing: the first boat's gap is its race time, the others' the time behind it
  const first = m.splits[0]?.gap ?? 0;
  const rows = m.splits.map((s, i) => {
    // the finish: the boat's corrected finish time from the ranks, so the line's split times keep the card's order
    const fin = finishAt?.get(idOf(s)) ?? finishAt?.get(s.startNumber);
    if (fin != null && Number.isFinite(start)) return { s, race: (fin - start) / 1000, time: new Date(fin).toISOString() };
    const d = (get(s) ?? 0) / 1000;
    const set = get(s, SET);
    if (set != null) return { s, race: set / 1000 + d, time: at(set / 1000 + d, s.time) };
    const t = Date.parse(s.time);
    return { s, race: (i === 0 ? first : first + s.gap) + d, time: Number.isFinite(t) ? new Date(t + d * 1000).toISOString() : s.time };
  });
  for (const [key, ms] of Object.entries(off)) {
    if (!key.startsWith(SET)) continue;
    const k = key.slice(SET.length);
    if (m.splits.some((x) => boatKey(x) === k || x.startNumber === k || idOf(x) === k)) continue;
    const a = sn.actors.find((x) => x.id === k || x.startNumber === k);
    if (!a) continue;
    const race = ms / 1000 + (off[k] ?? 0) / 1000;
    rows.push({ s: { name: a.name, startNumber: a.startNumber, nationality: a.nationality, actorId: a.id, rank: 0, gap: 0, gapFormatted: '', time: '' }, race, time: at(race, '') });
  }
  if (!rows.length) return m;
  rows.sort((a, b) => a.race - b.race);
  const lead = rows[0].race;
  const splits: GrSplit[] = rows.map((r, i) => ({ ...r.s, rank: i + 1, time: r.time, gap: i === 0 ? r.race : r.race - lead, gapFormatted: '' }));
  return { ...m, splits };
}

const shift = (iso: string, ms: number | undefined) => {
  const t = Date.parse(iso);
  return ms && iso && Number.isFinite(t) ? new Date(t + ms).toISOString() : iso;
};

/** The snapshot with a race's corrections on it (none: as it is). */
export function applyCorrections(s: FeedSnapshot, c: MarkCorrections | undefined): FeedSnapshot {
  if (!c || !Object.keys(c).length) return s;
  const fin = c[FINISH];
  const hasFin = !!fin && Object.keys(fin).length > 0;
  const start = Date.parse(s.race?.startTime ?? '');
  // a finish set by hand stands instead of GeoRacing's (or is the boat's finish when it has none); else the offset
  const finish = (key: string, t: string) => {
    if (!hasFin) return t;
    const set = fin[SET + key];
    if (set != null && Number.isFinite(start)) return new Date(start + set + (fin[key] ?? 0)).toISOString();
    return t && fin[key] ? shift(t, fin[key]) : t;
  };
  const ranks = s.ranks.map((r) => { const t = finish(boatKey(r), r.finishTime); return t === r.finishTime ? r : { ...r, finishTime: t }; });
  // the boats' corrected finish times (actor id and start number → ms), for the finish line's split times
  const finishAt = new Map<string, number>();
  if (hasFin) for (const r of ranks) { const t = Date.parse(r.finishTime); if (r.finishTime && Number.isFinite(t)) { finishAt.set(boatKey(r), t); if (r.startNumber) finishAt.set(r.startNumber, t); } }
  const splits = s.splits.map((m) => {
    const k = markKey(m);
    if (k === FINISH) return hasFin ? correctMark(m, fin, s, finishAt) : m;
    return c[k] && Object.keys(c[k]).length ? correctMark(m, c[k], s) : m;
  });
  if (!hasFin) return { ...s, splits };
  return {
    ...s, splits, ranks,
    live: s.live && { ...s.live, positions: s.live.positions.map((p) => { const t = finish(boatKey(p), p.finishTime); return t === p.finishTime ? p : { ...p, finishTime: t }; }) },
  };
}

export interface CorrectionRow { key: string; code: string; name: string; rank: number; raceS: number | null; gapS: number | null; offsetS: number; /** its time set by hand */ set: boolean }
/** a boat of the race with no time at the mark yet (the tracker missed it, or it is still to come) */
export interface MissingBoat { key: string; code: string; name: string }
export interface CorrectionMark { key: string; name: string; manual: boolean; rows: CorrectionRow[]; missing: MissingBoat[] }

/**
 * What the tab shows: the finish, then the marks the boats have passed (newest first), each with its boats in their
 * corrected order. `s` is the corrected snapshot.
 */
export function correctionMarks(s: FeedSnapshot, c: MarkCorrections | undefined): CorrectionMark[] {
  const start = Date.parse(s.race?.startTime ?? '');
  const out: CorrectionMark[] = [];
  const code = (nat: string, name: string) => nat || name.slice(0, 3).toUpperCase();
  // the finish: the boats that have finished, from the ranks (their finish times order every board)
  const fin = [...s.ranks].filter((r) => r.finishTime).sort((a, b) => Date.parse(a.finishTime) - Date.parse(b.finishTime));
  const finAt0 = fin.length ? Date.parse(fin[0].finishTime) : NaN;
  const boats = s.actors.length ? s.actors.map((a) => ({ key: a.id, alt: a.startNumber, code: code(a.nationality, a.name), name: a.name }))
    : s.ranks.map((r) => ({ key: boatKey(r), alt: r.startNumber, code: code(r.nationality, r.name), name: r.name }));
  const missing = (have: Set<string>) => boats.filter((b) => !have.has(b.key) && !have.has(b.alt)).map(({ key, code: cd, name }) => ({ key, code: cd, name }));
  out.push({
    key: FINISH, name: 'FINISH', manual: !!c?.[FINISH],
    rows: fin.map((r, i) => {
      const t = Date.parse(r.finishTime);
      return { key: boatKey(r), code: code(r.nationality, r.name), name: r.name, rank: i + 1, raceS: Number.isFinite(start) ? (t - start) / 1000 : null, gapS: i ? (t - finAt0) / 1000 : null, offsetS: (c?.[FINISH]?.[boatKey(r)] ?? 0) / 1000, set: c?.[FINISH]?.[SET + boatKey(r)] != null };
    }),
    missing: missing(new Set(fin.flatMap((r) => [boatKey(r), r.startNumber]))),
  });
  // the marks in course order up to the last one passed (or put by hand) and the one after it: a mark the tracking
  // missed altogether can be filled in too
  const course = s.splits.filter((m) => m.role !== 'start' && m.role !== 'finish');
  let last = -1;
  course.forEach((m, i) => { if (m.splits.length || c?.[markKey(m)]) last = i; });
  const marks = course.slice(0, Math.min(course.length, last + 2)).reverse();
  for (const m of marks) {
    const k = markKey(m);
    out.push({
      key: k, name: m.name || k, manual: !!c?.[k],
      rows: m.splits.map((x, i) => ({ key: boatKey(x), code: code(x.nationality, x.name), name: x.name, rank: x.rank, raceS: i === 0 ? x.gap : m.splits[0].gap + x.gap, gapS: i === 0 ? null : x.gap, offsetS: (c?.[k]?.[boatKey(x)] ?? 0) / 1000, set: c?.[k]?.[SET + boatKey(x)] != null })),
      missing: missing(new Set(m.splits.flatMap((x) => [boatKey(x), x.startNumber]))),
    });
  }
  return out;
}

export type CorrectionAction =
  | { action: 'manual'; mark: string }
  | { action: 'auto'; mark: string }
  | { action: 'nudge'; mark: string; boat: string; seconds: number }
  | { action: 'up'; mark: string; boat: string }
  | { action: 'down'; mark: string; boat: string }
  /** a boat's time at the mark set by hand: now (the race clock; `seconds` filled in by the engine), the first's or the
   * last's time there, or a race time typed in (`seconds`) */
  | { action: 'set'; mark: string; boat: string; how: 'now' | 'first' | 'last' | 'time'; seconds?: number }
  /** a time set by hand and the offset dropped: GeoRacing's time again (or none) */
  | { action: 'clear'; mark: string; boat: string };

/**
 * One click in the tab, on the race's corrections (returned new; `marks` = what the tab showed, corrected).
 * manual: the mark by hand (no change yet). auto: its offsets dropped, GeoRacing's times again. nudge: a boat's time
 * ± seconds. up / down: the boat and its neighbour above / below swap places by swapping their times (the order put
 * right in one click, the times still the ones that were measured); equal times: the one moving up a second ahead.
 */
export function correct(c: MarkCorrections, marks: CorrectionMark[], a: CorrectionAction): MarkCorrections {
  const next: MarkCorrections = JSON.parse(JSON.stringify(c ?? {}));
  if (a.action === 'auto') { delete next[a.mark]; return next; }
  if ((a.action === 'set' || a.action === 'clear') && !next[a.mark]) throw new Error('Switch the mark to BY HAND first.');
  const off = (next[a.mark] ??= {});
  if (a.action === 'clear') { delete off[a.boat]; delete off[SET + a.boat]; return next; }
  if (a.action === 'set') {
    const rows = (marks.find((m) => m.key === a.mark)?.rows ?? []).filter((r) => r.key !== a.boat && r.raceS != null);
    const t = a.how === 'first' ? rows[0]?.raceS : a.how === 'last' ? rows.at(-1)?.raceS : a.seconds;
    if (t == null || !Number.isFinite(t) || t < 0) throw new Error(a.how === 'first' || a.how === 'last' ? 'No other boat has a time at this mark yet.' : 'The time is not a race time.');
    off[SET + a.boat] = Math.round(t * 1000);
    delete off[a.boat];
    return next;
  }
  if (a.action === 'manual') return next;
  if (a.action === 'nudge') {
    if (!Number.isFinite(a.seconds) || !a.boat) return next;
    off[a.boat] = Math.round((off[a.boat] ?? 0) + a.seconds * 1000);
    if (!off[a.boat]) delete off[a.boat];
    return next;
  }
  const rows = marks.find((m) => m.key === a.mark)?.rows ?? [];
  const i = rows.findIndex((r) => r.key === a.boat);
  const j = a.action === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= rows.length) return next;
  const me = rows[i], other = rows[j];
  if (me.raceS == null || other.raceS == null) return next;
  // each takes the other's time; the same time: one second apart, the right way round
  let mine = other.raceS, theirs = me.raceS;
  if (mine === theirs) mine += a.action === 'up' ? -1 : 1;
  const set = (r: CorrectionRow, t: number) => {
    const v = Math.round((r.offsetS + t - r.raceS!) * 1000);
    if (v) off[r.key] = v; else delete off[r.key];
  };
  set(me, mine);
  set(other, theirs);
  return next;
}
