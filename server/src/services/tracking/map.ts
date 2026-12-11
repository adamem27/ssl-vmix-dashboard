/**
 * The 2D tracking map of the TRACKING GFX tab (Adam, 11 Dec: "better than GeoRacing's player"): the course (start and
 * finish lines, marks, gates) with each element where it is, the boats with their tails, the wind used by the boards
 * and the laylines of every mark laid to it at the boats' angles (tackUp / tackDown), all in one answer for the page.
 */
import type { FeedSnapshot } from './feed.js';
import type { BoardRow, TackAngles } from './calc.js';
import { windOffset } from './calc.js';
import { courseMarkPositions, passedBy } from './fields.js';
import type { LatLng } from './geo.js';

export interface MapMark {
  id: string; name: string; role: string; order: number;
  /** each element (a gate's two buoys, a line's two ends) */
  points: LatLng[];
  /** the leg to it: a beat (up), a run (down) or a reach, by the wind used; null before it (the start) or no wind */
  approach: 'up' | 'down' | 'reach' | null;
}
export interface MapBoat {
  id: string; code: string; name: string; color: string; position: number;
  lat: number; lng: number; heading: number; speedKn: number;
  finished: boolean; stale: boolean; status: string;
  /** marks passed (the start included): its next mark is marks[passed] */
  passed: number;
  /** [lat, lng, seconds before now] every few seconds, oldest first */
  track: [number, number, number][];
}
export interface TrackingMap {
  raceId: string; raceName: string; phase: string; now: number; startTime: string | null;
  wind: { dir: number | null; mode: string; auto: number | null; manual: number };
  tack: TackAngles;
  marks: MapMark[];
  boats: MapBoat[];
  /** the leader's next mark (index into marks), -1 = none */
  leaderNext: number;
}

/** One map: `rows` = the boards' order (position, status); `wind` = the wind the boards measure on (null = none). */
export function trackingMap(s: FeedSnapshot, rows: BoardRow[], o: { wind: number | null; mode: string; auto: number | null; manual: number; tack: TackAngles; codeOf: (actorId: string, nat: string) => string; tailS?: number }): TrackingMap {
  const live = new Map((s.live?.positions ?? []).filter((p) => p.type === 2).map((p) => [p.id, p]));
  const objects = [...(s.course?.objects ?? [])].sort((a, b) => a.order - b.order);
  const centres = courseMarkPositions(s);
  const marks: MapMark[] = objects.map((ob, i) => {
    const points = ob.elements.map((e) => (e.lat != null && e.lng != null && (e.lat || e.lng) ? { lat: e.lat, lng: e.lng } : live.has(e.id) ? { lat: live.get(e.id)!.lat, lng: live.get(e.id)!.lng } : null))
      .filter((p): p is LatLng => !!p && (p.lat !== 0 || p.lng !== 0));
    let approach: MapMark['approach'] = null;
    const from = i > 0 ? centres[i - 1]?.pos : null, to = centres[i]?.pos;
    if (from && to && o.wind != null) { const w = windOffset({ from, to }, o.wind); approach = w ? (w.up ? 'up' : 'down') : 'reach'; }
    return { id: ob.id, name: ob.name, role: ob.role, order: ob.order, points, approach };
  });
  const pos = new Map((s.live?.positions ?? []).filter((p) => p.type !== 2).map((p) => [p.id, p]));
  const tailS = o.tailS ?? 30 * 60;
  const boats: MapBoat[] = [];
  for (const r of rows) {
    if (r.roster) continue;
    const p = pos.get(r.actorId);
    const tr = s.history.tracks.get(r.actorId) ?? [];
    const last = p ?? tr.at(-1);
    if (!last || (!last.lat && !last.lng)) continue;
    const actor = s.actors.find((a) => a.id === r.actorId);
    // the tail: a point every 3 s at most, back tailS
    const track: [number, number, number][] = [];
    let at = -Infinity;
    for (const q of tr) {
      const t = Date.parse(q.time);
      if (!Number.isFinite(t) || s.now - t > tailS * 1000 || t > s.now || t - at < 3000 || (!q.lat && !q.lng)) continue;
      at = t;
      track.push([q.lat, q.lng, Math.round((s.now - t) / 1000)]);
    }
    boats.push({
      id: r.actorId, code: o.codeOf(r.actorId, r.nationality), name: r.name, color: actor?.color || '#ffffff', position: r.position,
      lat: last.lat, lng: last.lng, heading: Number(p?.heading ?? (last as any).heading ?? 0) || 0, speedKn: r.speedKn,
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
