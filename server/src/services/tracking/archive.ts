/**
 * Replay of a finished race from the files `scripts/georacing/fetch-archive.mjs` downloads:
 * race.json, actors.json, courses.json, splittimes.json, live.json and positions/<minute>.json (raw GPS).
 * Boats and marks move as recorded; who passed which mark and when comes from the real split times,
 * so the calculated distance and ranking follow what GeoRacing showed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { activeCourse, parseActors, parseCourses, parseLive, parseRaces, parseRaw, parseSplittimes, parseJsonLoose, GrRawPos } from './parse.js';
import { SimMeta, SimState, SimMarkElement } from './emulate.js';

export interface ArchiveRace { meta: SimMeta; at(time: number): SimState; firstTime: number; lastTime: number; dir: string }

interface Pt { t: number; lat: number; lng: number; s: number; h: number }

/** Last index with pts[i].t <= t, or -1. */
function lastAtOrBefore(pts: Pt[], t: number) {
  let lo = 0, hi = pts.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (pts[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

export function loadArchiveRace(dir: string): ArchiveRace {
  const read = (f: string) => { const p = path.join(dir, f); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''; };
  const raceJ = parseJsonLoose(read('race.json')) as any;
  const race = parseRaces([raceJ])[0];
  if (!race) throw new Error(`No race.json in ${dir}`);
  const actors = parseActors(read('actors.json'));
  const course = activeCourse(parseCourses(read('courses.json')));
  if (!course) throw new Error(`No active course in ${dir}`);
  const splits = parseSplittimes(read('splittimes.json'));
  const finalLive = parseLive(read('live.json'));

  const raw: GrRawPos[] = [];
  const posDir = path.join(dir, 'positions');
  if (fs.existsSync(posDir)) for (const f of fs.readdirSync(posDir).filter((x) => x.endsWith('.json')).sort()) raw.push(...parseRaw(fs.readFileSync(path.join(posDir, f), 'utf8')));
  const byId = new Map<string, Pt[]>();
  for (const p of raw) {
    const t = Date.parse(p.time);
    if (!Number.isFinite(t)) continue;
    let list = byId.get(p.id);
    if (!list) byId.set(p.id, (list = []));
    list.push({ t, lat: p.lat, lng: p.lng, s: p.speed, h: p.heading ?? 0 });
  }
  for (const l of byId.values()) l.sort((a, b) => a.t - b.t);

  // passes: course object order → time per actor, matched by start number (enriched splittimes carry no actor id)
  const byNumber = new Map(actors.map((a) => [a.startNumber, a.id]));
  const passes = new Map<string, number[]>(actors.map((a) => [a.id, []]));
  course.objects.forEach((o, i) => {
    const m = splits.find((s) => s.id === o.id);
    for (const s of m?.splits ?? []) {
      const id = s.actorId || byNumber.get(s.startNumber);
      const t = Date.parse(s.time);
      if (id && passes.has(id) && Number.isFinite(t)) passes.get(id)![i] = t;
    }
  });
  // a finish time in the final live frame counts as passing the finish when splittimes miss it
  for (const p of finalLive?.positions ?? []) {
    const t = Date.parse(p.finishTime);
    if (p.type === 1 && Number.isFinite(t) && passes.has(p.id)) {
      const arr = passes.get(p.id)!;
      if (!Number.isFinite(arr[course.objects.length - 1])) arr[course.objects.length - 1] = t;
    }
  }
  // keep only a contiguous prefix (a boat cannot pass mark 3 without mark 2)
  for (const [id, arr] of passes) {
    const out: number[] = [];
    for (let i = 0; i < course.objects.length; i++) { if (!Number.isFinite(arr[i])) break; out.push(arr[i]); }
    passes.set(id, out);
  }

  const elementNames = new Map<string, string>();
  for (const o of parseCourses(read('courses.json')).flatMap((c) => c.objects)) for (const e of o.elements) elementNames.set(e.id, e.name);
  const meta: SimMeta = {
    race: { ...race, eventId: race.eventId || 'archive' },
    actors: actors.map((a) => ({ id: a.id, name: a.name, shortName: a.shortName, startNumber: a.startNumber, nationality: a.nationality, color: a.color })),
    course: { id: course.id, name: course.name, objects: course.objects.map((o) => ({ id: o.id, name: o.name, role: (o.role === 'start' || o.role === 'finish' ? o.role : 'none'), type: o.type === 'gate' ? 'gate' : 'mark', elementIds: o.elements.map((e) => e.id) })) },
  };
  const elementIds = [...new Set(meta.course.objects.flatMap((o) => o.elementIds))];
  const actorIds = new Set(actors.map((a) => a.id));
  const allTimes = [...byId.entries()].filter(([id]) => actorIds.has(id)).flatMap(([, l]) => [l[0]?.t, l.at(-1)?.t]).filter((x): x is number => Number.isFinite(x));
  const firstTime = allTimes.length ? Math.min(...allTimes) : Date.parse(race.startTime);
  const lastTime = allTimes.length ? Math.max(...allTimes) : Date.parse(race.startTime);

  const at = (time: number): SimState => ({
    time,
    boats: actors.map((a) => {
      const l = byId.get(a.id) ?? [];
      const i = lastAtOrBefore(l, time);
      const p = i >= 0 ? l[i] : null;
      return { id: a.id, pos: p ? { lat: p.lat, lng: p.lng } : null, speed: p?.s ?? 0, heading: p?.h ?? 0, lastData: p?.t ?? NaN, passes: passes.get(a.id) ?? [] };
    }),
    elements: elementIds.map((id): SimMarkElement | null => {
      const l = byId.get(id) ?? [];
      const i = lastAtOrBefore(l, time);
      const p = i >= 0 ? l[i] : l[0];
      return p ? { id, name: elementNames.get(id) ?? id, pos: { lat: p.lat, lng: p.lng } } : null;
    }).filter((e): e is SimMarkElement => !!e),
  });
  return { meta, at, firstTime, lastTime, dir };
}

/** Archive race folders under a root (data/tracking/archive/<event>/<race>/). */
export function listArchiveRaces(root: string): { dir: string; event: string; race: string; name: string }[] {
  if (!fs.existsSync(root)) return [];
  const out: { dir: string; event: string; race: string; name: string }[] = [];
  for (const ev of fs.readdirSync(root)) {
    const evDir = path.join(root, ev);
    if (!fs.statSync(evDir).isDirectory()) continue;
    for (const r of fs.readdirSync(evDir)) {
      const dir = path.join(evDir, r);
      if (!fs.existsSync(path.join(dir, 'race.json'))) continue;
      const m = r.match(/^(\d+)_(.*)$/);
      out.push({ dir, event: ev, race: m?.[1] ?? r, name: (m?.[2] ?? r).replace(/_/g, ' ') });
    }
  }
  return out;
}
