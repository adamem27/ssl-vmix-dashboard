/**
 * Split times and finish times put right by hand (Adam, 9 Dec: the tracking often sees two boats cross a mark or the
 * line the wrong way round, and on air there is no time to argue with it). Per race and per mark ("finish" for the
 * line), a mark is either AUTO (no entry: GeoRacing's times as they come) or by hand (an entry, maybe empty): each boat's
 * time shifted by an offset in milliseconds. GeoRacing's data keeps coming; the offsets ride on top of it, so a boat
 * that rounds later still appears by itself. Every graphic reads the corrected times (TrackingFeed.snapshot).
 */
import type { FeedSnapshot } from './feed.js';
import type { GrSplit, GrSplitMark } from './parse.js';

/** mark key ("finish" or the split mark's id) → boat key (actor id, else start number) → offset (ms) */
export type MarkCorrections = Record<string, Record<string, number>>;
export const FINISH = 'finish';

export const boatKey = (b: { actorId?: string; id?: string; startNumber?: string }) => String(b.actorId || b.id || b.startNumber || '');
export const markKey = (m: GrSplitMark) => (m.role === 'finish' ? FINISH : m.id);

/** a mark's splits with the offsets: in order of their new times, ranks and gaps worked out again */
function correctMark(m: GrSplitMark, off: Record<string, number>): GrSplitMark {
  if (!m.splits.length) return m;
  // GeoRacing: the first boat's gap is its race time, the others' the time behind it
  const first = m.splits[0].gap;
  const rows = m.splits.map((s, i) => {
    const d = (off[boatKey(s)] ?? 0) / 1000;
    const t = Date.parse(s.time);
    return { s, race: (i === 0 ? first : first + s.gap) + d, time: Number.isFinite(t) ? new Date(t + d * 1000).toISOString() : s.time };
  });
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
  const splits = s.splits.map((m) => (c[markKey(m)] ? correctMark(m, c[markKey(m)]) : m));
  const fin = c[FINISH];
  if (!fin || !Object.keys(fin).length) return { ...s, splits };
  return {
    ...s, splits,
    ranks: s.ranks.map((r) => (r.finishTime && fin[boatKey(r)] ? { ...r, finishTime: shift(r.finishTime, fin[boatKey(r)]) } : r)),
    live: s.live && { ...s.live, positions: s.live.positions.map((p) => (p.finishTime && fin[boatKey(p)] ? { ...p, finishTime: shift(p.finishTime, fin[boatKey(p)]) } : p)) },
  };
}

export interface CorrectionRow { key: string; code: string; name: string; rank: number; raceS: number | null; gapS: number | null; offsetS: number }
export interface CorrectionMark { key: string; name: string; manual: boolean; rows: CorrectionRow[] }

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
  out.push({
    key: FINISH, name: 'FINISH', manual: !!c?.[FINISH],
    rows: fin.map((r, i) => {
      const t = Date.parse(r.finishTime);
      return { key: boatKey(r), code: code(r.nationality, r.name), name: r.name, rank: i + 1, raceS: Number.isFinite(start) ? (t - start) / 1000 : null, gapS: i ? (t - finAt0) / 1000 : null, offsetS: (c?.[FINISH]?.[boatKey(r)] ?? 0) / 1000 };
    }),
  });
  const marks = s.splits.filter((m) => m.role !== 'start' && m.role !== 'finish' && m.splits.length).reverse();
  for (const m of marks) {
    const k = markKey(m);
    out.push({
      key: k, name: m.name || k, manual: !!c?.[k],
      rows: m.splits.map((x, i) => ({ key: boatKey(x), code: code(x.nationality, x.name), name: x.name, rank: x.rank, raceS: i === 0 ? x.gap : m.splits[0].gap + x.gap, gapS: i === 0 ? null : x.gap, offsetS: (c?.[k]?.[boatKey(x)] ?? 0) / 1000 })),
    });
  }
  return out;
}

export type CorrectionAction =
  | { action: 'manual'; mark: string }
  | { action: 'auto'; mark: string }
  | { action: 'nudge'; mark: string; boat: string; seconds: number }
  | { action: 'up'; mark: string; boat: string }
  | { action: 'down'; mark: string; boat: string };

/**
 * One click in the tab, on the race's corrections (returned new; `marks` = what the tab showed, corrected).
 * manual: the mark by hand (no change yet). auto: its offsets dropped, GeoRacing's times again. nudge: a boat's time
 * ± seconds. up / down: the boat and its neighbour above / below swap places by swapping their times (the order put
 * right in one click, the times still the ones that were measured); equal times: the one moving up a second ahead.
 */
export function correct(c: MarkCorrections, marks: CorrectionMark[], a: CorrectionAction): MarkCorrections {
  const next: MarkCorrections = JSON.parse(JSON.stringify(c ?? {}));
  if (a.action === 'auto') { delete next[a.mark]; return next; }
  const off = (next[a.mark] ??= {});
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
