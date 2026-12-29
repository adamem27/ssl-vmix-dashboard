// What kind of racing an event is: the boat (or another sport), how its races are organised, and how places become points.
// Events from before this choice are SSL47, in groups, with the points by place of TRACKING GFX.
import type { DB } from '../../db/db.js';
import { badRequest } from '../errors.js';

export interface BoatClass { id: string; name: string; sport: 'sailing' | 'motorboat' | 'other'; /** hull, m */ lengthM: number }
/** `any`: name and length are the event's own. TP52: maximum hull length of the class rule. */
export const CLASSES: (BoatClass & { any?: boolean })[] = [
  { id: 'ssl47', name: 'SSL47', sport: 'sailing', lengthM: 13.35 },
  { id: 'tp52', name: 'TP52', sport: 'sailing', lengthM: 15.85 },
  { id: 'j70', name: 'J/70', sport: 'sailing', lengthM: 6.91 },
  { id: 'optimist', name: 'Optimist', sport: 'sailing', lengthM: 2.3 },
  { id: 'ilca6', name: 'ILCA 6', sport: 'sailing', lengthM: 4.19 },
  { id: 'ilca7', name: 'ILCA 7', sport: 'sailing', lengthM: 4.19 },
  { id: '470', name: '470', sport: 'sailing', lengthM: 4.7 },
  { id: '49er', name: '49er', sport: 'sailing', lengthM: 4.88 },
  { id: '49erfx', name: '49erFX', sport: 'sailing', lengthM: 4.88 },
  { id: 'nacra17', name: 'Nacra 17', sport: 'sailing', lengthM: 5.25 },
  { id: 'sailboat', name: 'Sailing boat', sport: 'sailing', lengthM: 12, any: true },
  { id: 'motorboat', name: 'Motorboat', sport: 'motorboat', lengthM: 8, any: true },
  { id: 'other', name: 'Other sport', sport: 'other', lengthM: 5, any: true },
];
/** groups: stages with groups, some go through. fleet: everybody in every race. */
export type Format = 'groups' | 'fleet';
/** places: points by place, the most wins. rrs: Racing Rules of Sailing, Appendix A. tp52: its changes in the 52 Super Series. In both of these the fewest win. */
export type Scoring = 'places' | 'rrs' | 'tp52';
const FORMATS: Format[] = ['groups', 'fleet'], SCORINGS: Scoring[] = ['places', 'rrs', 'tp52'];

export interface KindRow { class_id: string; class_name: string; class_length: number | null; format: Format; scoring: Scoring }
export const DEFAULT_KIND: KindRow = { class_id: 'ssl47', class_name: '', class_length: null, format: 'groups', scoring: 'places' };

export function boatClass(r: Pick<KindRow, 'class_id' | 'class_name' | 'class_length'>): BoatClass {
  const c = CLASSES.find((x) => x.id === r.class_id) ?? CLASSES[0];
  return { id: c.id, name: (c.any && r.class_name) || c.name, sport: c.sport, lengthM: (c.any && r.class_length) || c.lengthM };
}
export const kindOf = (r: KindRow) => ({ boatClass: boatClass(r), format: r.format, scoring: r.scoring });

export interface KindIn { classId?: unknown; className?: unknown; classLengthM?: unknown; format?: unknown; scoring?: unknown }
export function cleanKind(v: KindIn, cur: KindRow): KindRow {
  const class_id = v.classId === undefined ? cur.class_id : String(v.classId), c = CLASSES.find((x) => x.id === class_id);
  if (!c) throw badRequest('Choose a boat class.');
  const format = (v.format ?? cur.format) as Format, scoring = (v.scoring ?? cur.scoring) as Scoring;
  if (!FORMATS.includes(format)) throw badRequest('Choose a format.');
  if (!SCORINGS.includes(scoring)) throw badRequest('Choose how points are counted.');
  const length = v.classLengthM === undefined ? cur.class_length : v.classLengthM === null || v.classLengthM === '' ? null : Number(v.classLengthM);
  if (length != null && !(length >= 1 && length <= 100)) throw badRequest('Length: 1 to 100 m.');
  return { class_id, class_name: c.any ? String(v.className ?? cur.class_name ?? '').trim().slice(0, 40) : '', class_length: c.any ? length : null, format, scoring };
}

/** How the results of a group are counted: as its event says. */
export const scoringOf = (db: DB, fleetId: string): Scoring =>
  (db.prepare('SELECT e.scoring FROM fleets f JOIN fleet_sets s ON s.id = f.fleet_set_id JOIN events e ON e.id = s.event_id WHERE f.id = ?').get(fleetId) as { scoring: Scoring } | undefined)?.scoring ?? 'places';

/**
 * Low points of one race: a finisher scores its place. Out of the race: RRS A5.2 = one more than the boats entered;
 * 52 Super Series (NoR/SI 2026, 20.3) = two more than the boats that finished, disqualified = one more than the starters.
 * OCS and the flag penalties are not named there: scored like a disqualification. A boat still racing has no score yet.
 */
export function lowPoints(kind: 'rrs' | 'tp52', boats: { id: string; rank: number | null; finished: boolean; status: string | null }[], entries = boats.length): Map<string, number | null> {
  const finished = boats.filter((b) => b.finished && !b.status).length, starters = boats.filter((b) => !['DNS', 'DNC'].includes(b.status ?? '')).length;
  const out = (s: string) => (kind === 'rrs' || s === 'DNC' ? Math.max(entries, boats.length) + 1 : ['DNF', 'RET', 'DNS'].includes(s) ? finished + 2 : starters + 1);
  return new Map(boats.map((b) => [b.id, b.status ? out(b.status) : b.finished ? b.rank : null]));
}

/** RRS A8 for low points: < 0 when `a` is ahead. Scores best to worst, the first difference; then the last race, the one before… */
export function tieLow(a: number[], b: number[]): number {
  const up = (l: number[]) => [...l].sort((x, y) => x - y), sa = up(a), sb = up(b);
  for (let i = 0; i < Math.min(sa.length, sb.length); i++) if (sa[i] !== sb[i]) return sa[i] - sb[i];
  for (let i = Math.min(a.length, b.length) - 1; i >= 0; i--) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** Colours for teams without national ones: easy to tell apart on the water, for a fleet of 16. */
export const PALETTE = ['#e6194b', '#1f77ff', '#ffd000', '#12a150', '#ff7a00', '#8a2be2', '#00c2d1', '#ff5fc4', '#8bd100', '#8c4a1f', '#0b3d91', '#ffb3a7', '#b00020', '#00a693', '#c9a6ff', '#4a4f57'];
