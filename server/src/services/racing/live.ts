// Live race service: loads a race (its course, marks, boats and trackers) and its positions from the database, keeps
// one RaceEngine per race up to date (incrementally, at most once a second) and serves ranking snapshots, tracks and
// the whole-race analysis. Boats are the dashboard's teams; a race belongs to a group (fleet) of a stage.
import type { DB } from '../../db/db.js';
import type { KindRow } from './formats.js';
import { nationColours } from '../nationColours.js';
import { Failover, failoverS, STALE_MS } from './failover.js';
import { SpikeFilter } from './filter.js';
import { RaceEngine, type Fix, type RaceConfig, type RankRow, type Waypoint } from './engine.js';
import { BoatsWind } from './boatsWind.js';
import { project, type LatLon } from './geo.js';
import { PositionHistory } from './history.js';
import { analyseRace, type RaceAnalysis } from './analytics/race.js';
import { checkPassings } from './passingCheck.js';
import { hiddenLayers } from './layers.js';
import type { RawPt } from './analytics/kinematics.js';

export interface RaceRow {
  id: number; event_id: string; fleet_id: string | null; race_no: number; name: string;
  scheduled_start: number | null; actual_start: number | null; status: string; available_from: number | null; ends_at: number | null;
  circle_m: number; upwind_angle: number; downwind_angle: number; results_sent_at: string | null; notes: string;
  /** layers switched off for viewers, comma separated */
  hidden: string;
}
export interface PointRow {
  id: number; race_id: number; seq: number; kind: 'start_line' | 'mark' | 'gate' | 'finish_line' | 'extra_mark';
  mark_a_id: number | null; mark_b_id: number | null; label: string; short_name: string; rounding: 'port' | 'starboard' | null;
  circle_m: number | null; direction: string | null; show_layline: number; split_visible: number;
}

interface Actor {
  /** country whose flag it carries */ flag: string;
  id: string; // team id
  name: string;
  sail: string; // team code
  color: string;
  keys: string[]; // tracker ids as strings, priority order
  /** what it carried before, when a tracker was changed during the race */
  past: { until: number; keys: string[] }[];
  status: string | null;
  penaltyS: number;
  penaltyNote: string | null;
}

interface Loaded {
  race: RaceRow & { event_name: string; event_timezone: string; event_area: string | null; group: string | null; stage: string | null } & Pick<KindRow, 'class_id' | 'class_name' | 'class_length'>;
  cfg: RaceConfig;
  wpRows: PointRow[]; // points that take part in the race (everything except display-only extra marks)
  extraRows: PointRow[];
  actors: Actor[];
  markKeys: Map<number, string[]>; // mark id -> tracker keys
  /** trackers and places of marks changed during the race */
  markPast: Map<number, { until: number; keys: string[]; at: LatLon | null }[]>;
  fixedMarks: Map<number, LatLon | null>;
  markNames: Map<number, string>;
  /** silence after which the next tracker takes over, set by the race office; null = by itself */
  silent: number | null;
  markPos: (id: number | null) => (t?: number) => LatLon | null;
  hash: string;
}

const WINDOW_BEFORE_START_MS = 30 * 60_000;
const inList = (n: number) => Array(n).fill('?').join(',');

/** The gun, or the planned start. After a postponement or a general recall there is none until a new one is set. */
export function raceStartMs(r: Pick<RaceRow, 'actual_start' | 'scheduled_start' | 'status'>) {
  return r.status === 'postponed' || r.status === 'general_recall' ? null : r.actual_start ?? r.scheduled_start ?? null;
}

/** The state a viewer sees: upcoming, live, replay (over) or cancelled. */
export function raceState(r: Pick<RaceRow, 'actual_start' | 'scheduled_start' | 'available_from' | 'ends_at' | 'status'>, now = Date.now()) {
  const start = raceStartMs(r);
  const available = r.available_from ?? (start ? start - WINDOW_BEFORE_START_MS : null);
  const end = r.ends_at ?? (start ? start + 6 * 3600_000 : null);
  if (r.status === 'abandoned') return 'cancelled';
  if (r.status === 'finished' && r.ends_at == null) return 'replay';
  if (available == null || now < available) return 'upcoming';
  if (end && now > end) return 'replay';
  return 'live';
}

export function teamColour(db: DB, code: string) { return nationColours(db, code)[0] ?? '#8e8e93'; }

function loadRace(db: DB, raceId: number, hist: PositionHistory): Loaded | null {
  const race = db.prepare(`SELECT r.*, e.name AS event_name, e.timezone AS event_timezone, e.area AS event_area, e.class_id, e.class_name, e.class_length, f.name AS "group", s.name AS stage
    FROM trk_races r JOIN events e ON e.id = r.event_id LEFT JOIN fleets f ON f.id = r.fleet_id LEFT JOIN fleet_sets s ON s.id = f.fleet_set_id
    WHERE r.id = ?`).get(raceId) as Loaded['race'] | undefined;
  if (!race) return null;
  const allRows = db.prepare('SELECT * FROM trk_course_points WHERE race_id = ? ORDER BY seq, id').all(raceId) as PointRow[];
  const wpRows = allRows.filter((w) => w.kind !== 'extra_mark');
  const extraRows = allRows.filter((w) => w.kind === 'extra_mark');
  const markIds = [...new Set(allRows.flatMap((w) => [w.mark_a_id, w.mark_b_id]).filter((x): x is number => x != null))];
  const marks = markIds.length
    ? db.prepare(`SELECT m.id, m.name, CASE WHEN x.mark_id IS NULL THEN m.lat ELSE x.lat END AS lat, CASE WHEN x.mark_id IS NULL THEN m.lon ELSE x.lon END AS lon,
        CASE WHEN x.mark_id IS NULL THEN m.tracker1_id ELSE x.tracker1_id END AS k0, CASE WHEN x.mark_id IS NULL THEN m.tracker2_id ELSE x.tracker2_id END AS k1
        FROM trk_marks m LEFT JOIN trk_race_marks x ON x.mark_id = m.id AND x.race_id = ? WHERE m.id IN (${inList(markIds.length)})`).all(raceId, ...markIds) as { id: number; name: string; lat: number | null; lon: number | null; k0: number | null; k1: number | null }[]
    : [];
  const markKeys = new Map<number, string[]>();
  const fixedMarks = new Map<number, LatLon | null>();
  const markNames = new Map<number, string>();
  for (const m of marks) {
    markKeys.set(m.id, [m.k0, m.k1].filter((x): x is number => x != null).map(String));
    fixedMarks.set(m.id, m.lat != null && m.lon != null ? { lat: m.lat, lon: m.lon } : null);
    markNames.set(m.id, m.name);
  }
  const parts = db.prepare(`SELECT b.team_id, b.committee_status, b.penalty_s, b.penalty_note, b.tracker1_id, b.tracker2_id, b.tracker3_id, t.name, t.code, t.nickname, x.color, x.country
    FROM trk_race_boats b JOIN teams t ON t.id = b.team_id LEFT JOIN event_teams x ON x.team_id = b.team_id AND x.event_id = ? WHERE b.race_id = ? AND b.active = 1 ORDER BY t.code`).all(race.event_id, raceId) as any[];
  const swaps = db.prepare('SELECT team_id, mark_id, until, tracker1_id AS a, tracker2_id AS b, tracker3_id AS c, lat, lon FROM trk_swaps WHERE race_id = ? ORDER BY until, id').all(raceId) as { team_id: string | null; mark_id: number | null; until: number; a: number | null; b: number | null; c: number | null; lat: number | null; lon: number | null }[];
  const keysOf = (x: { a: number | null; b: number | null; c: number | null }) => [x.a, x.b, x.c].filter((k) => k != null).map(String);
  const markPast: Loaded['markPast'] = new Map();
  for (const x of swaps) if (x.mark_id != null) markPast.set(x.mark_id, [...(markPast.get(x.mark_id) ?? []), { until: x.until, keys: keysOf(x), at: x.lat != null && x.lon != null ? { lat: x.lat, lon: x.lon } : null }]);
  const actors: Actor[] = parts.map((p) => ({
    id: p.team_id,
    name: p.name,
    sail: p.code,
    flag: p.country || p.code,
    color: p.color ?? teamColour(db, p.code),
    keys: [p.tracker1_id, p.tracker2_id, p.tracker3_id].filter((x) => x != null).map(String),
    past: swaps.filter((x) => x.team_id === p.team_id).map((x) => ({ until: x.until, keys: keysOf(x) })),
    status: p.committee_status ?? null,
    penaltyS: Number(p.penalty_s ?? 0),
    penaltyNote: p.penalty_note ?? null,
  }));

  const silentS = failoverS(db), silent = silentS && silentS * 1000, markSilent = silent ?? STALE_MS;
  const pos = (id: number | null) => (t?: number): LatLon | null => {
    if (id == null) return null;
    const old = t === undefined ? undefined : markPast.get(id)?.find((p) => t < p.until);
    if (old) return hist.pick(old.keys, t, markSilent) ?? old.at;
    // where the mark was at time t (marks move); first tracker unless stale and a backup is fresher; else the fixed position
    return hist.pick(markKeys.get(id) ?? [], t, markSilent) ?? fixedMarks.get(id) ?? null;
  };
  const waypoints: Waypoint[] = wpRows.map((w) => ({
    seq: w.seq,
    kind: w.kind as Waypoint['kind'],
    label: w.label,
    rounding: w.rounding ?? null,
    circleM: w.circle_m ?? null,
    direction: (w.direction as Waypoint['direction']) ?? null,
    a: pos(w.mark_a_id),
    b: w.mark_b_id != null ? pos(w.mark_b_id) : undefined,
  }));
  const ovRows = db.prepare('SELECT team_id, waypoint_no, at FROM trk_passing_overrides WHERE race_id = ?').all(raceId) as { team_id: string; waypoint_no: number; at: number }[];
  const overrides = new Map<string, Map<number, number>>();
  for (const o of ovRows) {
    if (!overrides.has(o.team_id)) overrides.set(o.team_id, new Map());
    overrides.get(o.team_id)!.set(o.waypoint_no - 1, o.at);
  }
  const cfg: RaceConfig = { startAt: raceStartMs(race), held: race.status === 'postponed' || race.status === 'general_recall', circleM: race.circle_m ?? 45, waypoints, overrides };
  const hash = JSON.stringify([race.event_area, race.actual_start, race.scheduled_start, race.circle_m, race.available_from, race.ends_at, race.name, race.class_id, race.class_name, race.class_length, race.event_timezone, raceStartMs(race), race.status === 'postponed' || race.status === 'general_recall', allRows, [...markKeys], [...fixedMarks], [...markPast], actors.map((a) => [a.id, a.keys, a.past, a.color, a.flag, a.status, a.penaltyS, a.penaltyNote]), ovRows, silent]);
  return { race, cfg, wpRows, extraRows, markPos: pos, actors, markKeys, markPast, fixedMarks, markNames, silent, hash };
}

/** Committee decisions on top of the live ranking: DNS/DNF/DSQ/DNC/RET leave the ranking, penalties are added to finished times. */
export function applyOfficial(actors: { rank: number | null; status: string; committeeStatus: string | null; penaltyS: number; elapsedS: number | null; finishedAt: string | null; correctedS: number | null }[]) {
  const out = actors.filter((a) => a.committeeStatus);
  for (const a of out) a.rank = null;
  const fin = actors.filter((a) => !a.committeeStatus && a.finishedAt && a.elapsedS != null);
  for (const a of fin) a.correctedS = a.elapsedS! + a.penaltyS;
  const racing = actors.filter((a) => !a.committeeStatus && !a.finishedAt && a.rank != null).sort((x, y) => x.rank! - y.rank!);
  // by the finish itself, not the whole seconds shown: two boats in the same second are not level
  const at = (a: (typeof fin)[number]) => Date.parse(a.finishedAt!) + a.penaltyS * 1000;
  fin.sort((x, y) => at(x) - at(y));
  [...fin, ...racing].forEach((a, i) => (a.rank = i + 1));
}

const MAX_SHOWN_LAG = 8000; // slower trackers than this are shown where they were last heard
export class LiveRace {
  loaded!: Loaded;
  engine!: RaceEngine;
  latest = new Map<string, Fix>();
  markHist = new PositionHistory(); // tracked marks, every fix (the engine asks where a mark was at a time)
  /** which boat a tracker was on, and when: from ≤ t < to */
  private owners = new Map<string, { actor: string; from: number; to: number; failover: Failover }[]>();
  /** goes up when the race was worked out from the beginning again (settings changed, or old positions came in late) */
  gen = 0;
  private seen = new Map<string, Set<number>>(); // tracker -> times of its fixes taken so far
  private newest = new Map<string, number>();
  private held = new Map<string, { key: string; fix: Fix }[]>(); // fixes of backup trackers, for the seconds until one takes over
  private lateAt = 0;
  private rebuiltAt = 0;
  private waits = new Map<string, number[]>(); // boat -> how old its position got before the next one came
  filters = new Map<string, SpikeFilter>();
  failover = new Map<string, Failover>();
  battery = new Map<string, number>();
  trLabel = new Map<string, string>();
  full = new Map<string, RawPt[]>(); // actor id -> every accepted fix (analytics)
  analysis: { at: number; data: RaceAnalysis } | null = null;
  tracks = new Map<string, number[][]>(); // actor id -> [t, lat, lon, kn, course], at least ~2 s apart (trails, replay)
  allKeys: string[] = [];
  markKeySet = new Set<string>();
  lastReceived = 0;
  lastUpdate = 0;
  lastConfig = 0;
  extras: { at: number; wind: { t: number; dir: number; kn: number | null; gust: number | null; note: string }[]; messages: { id: number; t: number; body: string; level: string; pinned: boolean }[] } = { at: 0, wind: [], messages: [] };
  lastAccess = Date.now();

  constructor(private db: DB, public raceId: number) {}

  private boatsWind = new BoatsWind();

  /** Wind direction (from) now: the latest committee report, else as the boats sailing show it, else the axis of the first leg of the course. */
  windNow(): number | null {
    const w = this.extras.wind, now = Date.now();
    if (w.length) {
      let cur = w[0];
      for (const r of w) if (r.t <= now) cur = r; else break;
      return cur.dir;
    }
    if (this.boatsWind.dir != null) return this.boatsWind.dir;
    const wps = this.loaded?.cfg.waypoints;
    if (!wps || wps.length < 2) return null;
    const mid = (wp: Waypoint) => { const a = wp.a(), b = wp.b?.(); return a && b ? { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 } : a; };
    const a = mid(wps[0]), b = mid(wps[1]);
    if (!a || !b) return null;
    const d = project(b, a);
    return Math.round((((Math.atan2(d.x, d.y) * 180) / Math.PI) + 360) % 360);
  }

  /** Brings the race up to date; false when the race does not exist. */
  update(): boolean {
    this.lastAccess = Date.now();
    if (this.loaded && Date.now() - this.lastUpdate < 1000) return true;
    const now = Date.now();
    let rebuilt = false;
    if (!this.loaded || now - this.lastConfig > 15_000) {
      const l = loadRace(this.db, this.raceId, this.markHist);
      this.lastConfig = now;
      if (!l) return false;
      if (!this.loaded || l.hash !== this.loaded.hash) {
        this.loaded = l;
        l.cfg.windFrom = () => this.windNow();
        this.startOver();
        rebuilt = true;
      } else {
        this.loaded.race = l.race; // status, notes … (no effect on the engine)
      }
    }
    // stored positions of a tracker that had no network came in: the marks it rounded meanwhile count after all
    if (this.lateAt && now - this.lateAt > 3000 && now - this.rebuiltAt > 10_000) { this.startOver(); rebuilt = true; }
    this.loadExtras();
    if (!this.allKeys.length) { this.lastUpdate = now; return true; }
    const r = this.loaded.race;
    const startMs = this.loaded.cfg.startAt;
    const from = r.available_from ?? (startMs ? startMs - WINDOW_BEFORE_START_MS : now - 3 * 3600_000);
    const to = r.ends_at ?? (startMs ? startMs + 6 * 3600_000 : now + 3600_000);
    const ids = this.allKeys.map(Number);
    const first = rebuilt || this.lastReceived === 0;
    const t0 = Date.now();
    const rows = (first
      ? this.db.prepare(`SELECT tracker_id, t, lat, lon, sog_kn, cog FROM trk_positions WHERE tracker_id IN (${inList(ids.length)}) AND t >= ? AND t <= ? ORDER BY t`).all(...ids, from, to)
      : this.db.prepare(`SELECT tracker_id, t, lat, lon, sog_kn, cog FROM trk_positions WHERE tracker_id IN (${inList(ids.length)}) AND received_at > ? AND t >= ? AND t <= ? ORDER BY t`).all(...ids, this.lastReceived - 2000, from, to)
    ) as { tracker_id: number; t: number; lat: number; lon: number; sog_kn: number | null; cog: number | null }[];
    this.lastReceived = t0;
    const parsed = rows.map((x) => ({ key: String(x.tracker_id), fix: { t: x.t, lat: x.lat, lon: x.lon, speedKn: x.sog_kn ?? undefined, course: x.cog ?? undefined } as Fix }));
    // marks first, so tracked marks have a position before boats are evaluated
    const fresh = parsed.filter(({ key, fix }) => {
      let s = this.seen.get(key);
      if (!s) this.seen.set(key, (s = new Set()));
      if (s.has(fix.t)) return false; // the received_at window overlaps by 2 s
      s.add(fix.t);
      const last = this.newest.get(key) ?? 0;
      if (fix.t < last) this.lateAt ||= now; else this.newest.set(key, fix.t);
      const prev = this.latest.get(key);
      if (!prev || fix.t > prev.t) this.latest.set(key, fix);
      if (this.markKeySet.has(key)) this.markHist.add(key, { t: fix.t, lat: fix.lat, lon: fix.lon });
      return true;
    });
    const before = new Map([...this.full].map(([id, p]) => [id, p[p.length - 1].t]));
    for (const { key, fix } of fresh) for (const o of this.owners.get(key) ?? []) {
      if (fix.t < o.from || fix.t >= o.to) continue;
      const held = this.held.get(o.actor) ?? [];
      if (!o.failover.accept(key, fix.t)) { // a better tracker of this boat is alive
        held.push({ key, fix });
        this.held.set(o.actor, held.length > 200 ? held.slice(-100) : held);
        continue;
      }
      // a backup takes over: first what it saw since the better one fell silent, so no part of the track is missing
      for (const h of held) if (h.key === key && h.fix.t < fix.t) this.take(o.actor, h.fix);
      if (held.length) this.held.set(o.actor, held.filter((h) => h.fix.t > fix.t));
      this.take(o.actor, fix);
    }
    if (!first) for (const [id, t] of before) if (this.full.get(id)!.at(-1)!.t > t) this.waits.set(id, [...(this.waits.get(id) ?? []), now - t].slice(-8));
    else if (!this.waits.size) this.learnWaits(now);
    if (!this.extras.wind.length && r.status !== 'finished') {
      this.boatsWind.update(Math.min(now, to), startMs, this.loaded.cfg.waypoints, this.loaded.actors.filter((a) => !a.status).map((a) => ({ track: this.full.get(a.id) ?? [], passed: this.engine.tracks.get(a.id)?.passed ?? [] })), { up: r.upwind_angle || 42, down: 180 - (r.downwind_angle || 145) });
    }
    this.lastUpdate = Date.now();
    return true;
  }

  /** How often the boats are heard, from the last minutes stored: after a restart in the middle of a race nothing has to be waited for. */
  private learnWaits(now: number) {
    const said = this.db.prepare('SELECT received_at AS at, MAX(t) AS t FROM trk_positions WHERE tracker_id = ? AND received_at > ? GROUP BY received_at ORDER BY received_at');
    for (const a of this.loaded.actors) {
      const key = a.keys[this.failover.get(a.id)?.active(now) ?? 0], waits: number[] = [];
      let last: number | null = null;
      for (const m of key ? (said.all(Number(key), now - 60_000) as { at: number; t: number }[]) : []) { if (last != null && m.t > last) waits.push(m.at + 500 - last); last = Math.max(last ?? 0, m.t); }
      if (waits.length) this.waits.set(a.id, waits.slice(-8));
    }
  }

  /** One accepted fix of a boat, in time order. */
  private take(actor: string, fix: Fix) {
    let fl = this.full.get(actor);
    if (fl && fix.t <= fl[fl.length - 1].t) return; // out of order or a repeat
    if (this.filters.get(actor)?.accept(fix) === false) return; // impossible jump or invalid coordinates
    this.engine.ingest(actor, fix);
    if (!fl) this.full.set(actor, (fl = []));
    fl.push({ t: fix.t, lat: fix.lat, lon: fix.lon });
    let tr = this.tracks.get(actor);
    if (!tr) this.tracks.set(actor, (tr = []));
    if (!tr.length || fix.t - tr[tr.length - 1][0] >= 1900) {
      tr.push([fix.t, Math.round(fix.lat * 1e6) / 1e6, Math.round(fix.lon * 1e6) / 1e6, Math.round((fix.speedKn ?? 0) * 10) / 10, Math.round(fix.course ?? 0)]);
    }
  }

  /** Forgets everything worked out so far; the next read takes all positions again, in time order. */
  private startOver() {
    const l = this.loaded;
    this.engine = new RaceEngine(l.cfg);
    this.owners = new Map();
    this.failover = new Map();
    for (const a of l.actors) {
      let from = -Infinity;
      for (const p of [...a.past, { until: Infinity, keys: a.keys }]) {
        const failover = new Failover(p.keys, () => this.silentMs());
        for (const k of p.keys) this.owners.set(k, [...(this.owners.get(k) ?? []), { actor: a.id, from, to: p.until, failover }]);
        from = p.until;
        this.failover.set(a.id, failover); // the last one: what it carries now
      }
    }
    this.markKeySet = new Set([...[...l.markKeys.values()].flat(), ...[...l.markPast.values()].flat().flatMap((p) => p.keys)]);
    this.allKeys = [...new Set([...this.owners.keys(), ...this.markKeySet])];
    this.filters = new Map(l.actors.map((a) => [a.id, new SpikeFilter()]));
    this.lastReceived = 0;
    this.latest = new Map();
    this.tracks = new Map();
    this.full = new Map();
    this.analysis = null;
    this.markHist.clear();
    this.seen.clear(); this.newest.clear(); this.held.clear();
    this.lateAt = 0;
    this.rebuiltAt = Date.now();
    this.gen++;
  }

  /** How far behind real time a moving picture has to run so the next position of (nearly) every boat is already here, ms. */
  lagMs(): number {
    const per = [...this.waits.values()].map((w) => [...w].sort((a, b) => a - b)[w.length >> 1]).filter((x) => x < 30_000).sort((a, b) => a - b);
    return per.length ? per[Math.floor(per.length * 0.8)] : 0;
  }

  /** How long a tracker may be silent before the boat's next one takes over: two sendings missed, 9 to 20 s. Until then the boat stands still on the map and falls back in the order. */
  private silentMs(): number { if (this.loaded.silent) return this.loaded.silent; const lag = this.lagMs(); return lag ? Math.min(STALE_MS, Math.max(9000, lag * 2 + 1000)) : STALE_MS; }

  /** The moment everybody sees (map, order, graphics): so far back that every boat has been heard since, so all boats are compared at the same instant. Never goes back. */
  private shown = 0;
  private shownAt(now: number): number {
    const at = Math.max(this.shown, now - Math.min(MAX_SHOWN_LAG, this.lagMs() + 300));
    return (this.shown = Math.min(now, at));
  }

  /** The trackers of a mark at time t. */
  private markKeysAt(id: number, t: number) { return this.loaded.markPast.get(id)?.find((p) => t < p.until)?.keys ?? this.loaded.markKeys.get(id) ?? []; }

  private loadExtras() {
    if (Date.now() - this.extras.at < 3000) return;
    const id = this.raceId;
    const w = this.db.prepare('SELECT at, direction, speed_kn, gust_kn, note FROM trk_wind WHERE race_id = ? ORDER BY at').all(id) as any[];
    const m = this.db.prepare('SELECT id, visible_from, body, level, pinned FROM trk_messages WHERE race_id = ? ORDER BY visible_from DESC, id DESC LIMIT 100').all(id) as any[];
    const ids = this.allKeys.map(Number);
    const tr = ids.length ? this.db.prepare(`SELECT id, key, label, last_battery FROM trk_trackers WHERE id IN (${inList(ids.length)})`).all(...ids) as any[] : [];
    this.battery = new Map(tr.filter((r) => r.last_battery != null).map((r) => [String(r.id), Number(r.last_battery)]));
    this.trLabel = new Map(tr.map((r) => [String(r.id), r.label || r.key]));
    this.extras = {
      at: Date.now(),
      wind: w.map((r) => ({ t: r.at, dir: r.direction, kn: r.speed_kn, gust: r.gust_kn, note: r.note })),
      messages: m.map((r) => ({ id: r.id, t: r.visible_from, body: r.body, level: r.level, pinned: !!r.pinned })),
    };
  }

  tracksSince(since: number) {
    const out: Record<string, number[][]> = {};
    let until = since;
    for (const [id, pts] of this.tracks) {
      let i = pts.length;
      while (i > 0 && pts[i - 1][0] > since) i--; // points are in time order
      if (i < pts.length) out[id] = pts.slice(i);
      if (pts.length) until = Math.max(until, pts[pts.length - 1][0]);
    }
    // tracked marks (5 s apart), so a replay can draw each buoy where it was at that moment
    const marks: Record<string, number[][]> = {};
    for (const [id, keys] of this.loaded?.markKeys ?? []) {
      const pts: number[][] = [];
      let from = since + 1;
      for (const per of [...(this.loaded.markPast.get(id) ?? []), { until: Infinity, keys, at: null }]) {
        for (const p of this.markHist.rangeOf(per.keys, from, per.until - 1, this.loaded.silent ?? STALE_MS)) if (!pts.length || p.t - pts[pts.length - 1][0] >= 5000) pts.push([p.t, +p.lat.toFixed(6), +p.lon.toFixed(6)]);
        from = Math.max(from, per.until);
      }
      if (pts.length) marks[id] = pts; // the client skips points it already has
    }
    return { until, actors: out, marks };
  }

  /** A boat out of the race that sails home past the marks after the last finish has not rounded them. */
  private counted(a: { id: string; status: string | null }, rows: Map<string, RankRow>) {
    const r = rows.get(a.id), own = r?.passings ?? [];
    if (!a.status || !own.length || r!.finishedAt != null) return own;
    const over = this.loaded.race.status === 'finished' ? Math.max(0, ...[...rows.values()].map((x) => Number(x.finishedAt) || 0)) : 0;
    return over ? own.filter((p) => p.t <= over || this.loaded.cfg.overrides?.get(a.id)?.has(p.index)) : own;
  }

  /** Whole-race analysis (wind, start, legs, maneuvers, rank time line). Recomputed at most every 10 s. */
  analyse(): RaceAnalysis {
    const now = Date.now();
    if (this.analysis && now - this.analysis.at < 10_000) return this.analysis.data;
    const l = this.loaded;
    const rows = new Map(this.engine.ranking(now).map((r) => [r.id, r]));
    let from = Infinity, to = -Infinity;
    for (const pts of this.full.values()) if (pts.length) { from = Math.min(from, pts[0].t); to = Math.max(to, pts[pts.length - 1].t); }
    if (!Number.isFinite(from)) { from = now; to = now; }
    const data = analyseRace({
      startAt: l.cfg.startAt, from, to,
      course: l.cfg.waypoints.map((w) => ({ kind: w.kind, label: w.label, a: w.a, b: w.b })),
      boats: l.actors.map((a) => ({ id: a.id, name: a.name, track: this.full.get(a.id) ?? [], passings: this.counted(a, rows), out: !!a.status || l.race.status === 'finished' })),
      windReports: this.extras.wind.map((w) => ({ t: w.t, dir: w.dir, kn: w.kn })),
    });
    this.analysis = { at: now, data };
    return data;
  }

  /** How sure each detected passing is, per boat (Tracking → race → Split times). */
  checks() {
    const l = this.loaded, now = Date.now();
    const rows = new Map(this.engine.ranking(now).map((r) => [r.id, r]));
    const age = (id: number | null, t: number) => {
      const seen = (id != null ? this.markKeysAt(id, t) : []).map((k) => this.markHist.at(k, t)?.age).filter((x): x is number => x != null);
      return seen.length ? Math.min(...seen) / 1000 : null;
    };
    return {
      course: l.wpRows.map((w, i) => ({ index: i, label: w.label || w.kind, shortName: w.short_name || null })),
      boats: checkPassings({
        cfg: l.cfg,
        boats: l.actors.map((a) => ({ id: a.id, track: this.full.get(a.id) ?? [], passings: rows.get(a.id)?.passings ?? [], out: !!a.status })),
        markAgeS: (i, t) => { const w = l.wpRows[i], x = [age(w?.mark_a_id ?? null, t), age(w?.mark_b_id ?? null, t)].filter((v): v is number => v != null); return x.length ? Math.max(...x) : null; },
      }),
    };
  }

  snapshot() {
    const l = this.loaded;
    const now = Date.now();
    const shown = this.shownAt(now);
    const rank = new Map(this.engine.ranking(now, shown).map((r) => [r.id, r]));
    const start = l.cfg.startAt;
    const state = raceState(l.race, now);
    const lastBoat = Math.max(0, ...l.actors.flatMap((a) => a.keys.map((k) => this.latest.get(k)?.t ?? 0)));
    // once every boat has finished, freeze the marks at the last finish; a race that is over: at the end of the data
    const fins = [...rank.values()].map((r) => (r.finishedAt != null ? Number(r.finishedAt) : NaN));
    const allIn = fins.length > 0 && fins.every(Number.isFinite);
    const tMarks = allIn ? Math.max(...fins) : state === 'replay' && lastBoat > 0 ? lastBoat : undefined;
    // after the race, draw each mark where it was when the leader rounded it (RIBs move marks later on)
    const firstPass = new Map<number, number>();
    if (tMarks !== undefined) for (const r of rank.values()) for (const p of r.passings) if (!(firstPass.get(p.index)! <= p.t)) firstPass.set(p.index, p.t);
    const course = l.wpRows.map((w, i) => {
      const wp = l.cfg.waypoints[i];
      const tWp = firstPass.get(i) ?? tMarks;
      return { index: i, seq: w.seq, kind: w.kind, label: w.label, shortName: w.short_name || null, rounding: w.rounding ?? null, showLayline: !!w.show_layline, splitVisible: !!w.split_visible, hideOnTimeline: false, a: wp.a(tWp), b: wp.b ? wp.b(tWp) : null, markA: w.mark_a_id != null ? l.markNames.get(w.mark_a_id) ?? null : null, markAId: w.mark_a_id, markBId: w.mark_b_id };
    });
    const actors = l.actors.map((a) => {
      const r = rank.get(a.id);
      const fo = this.failover.get(a.id);
      const ai = fo ? fo.active(now) : -1;
      const lastFix = r?.last ?? a.keys.map((k) => this.latest.get(k)).filter((x): x is Fix => !!x).sort((x, y) => y.t - x.t)[0] ?? null;
      return {
        id: a.id,
        name: a.name,
        sail: a.sail,
        color: a.color,
        committeeStatus: a.status,
        penaltyS: a.penaltyS,
        penaltyNote: a.penaltyNote,
        correctedS: null as number | null,
        rank: r?.rank ?? null,
        status: r ? r.status : lastFix ? 'pre_start' : 'no_data',
        passed: r?.passedCount ?? 0,
        next: r?.nextLabel ?? null,
        distToNextM: r?.distToNextM != null ? Math.round(r.distToNextM) : null,
        gapS: r?.gapS != null ? Math.round(r.gapS * 10) / 10 : null,
        elapsedS: r?.elapsedS != null && !(a.status && r.finishedAt == null) ? Math.round(r.elapsedS) : null, // the clock of a boat out of the race stands
        finishedAt: r?.finishedAt ? new Date(r.finishedAt).toISOString() : null,
        passings: this.counted(a, rank).map((p) => ({ index: p.index, at: new Date(p.t).toISOString(), edited: l.cfg.overrides?.get(a.id)?.has(p.index) ?? false, ...(p.est && { est: true }) })),
        twa: r?.twa ?? null,
        tack: r?.tack ?? null,
        vmgKn: r?.vmgKn != null ? Math.round(r.vmgKn * 10) / 10 : null,
        leg: r?.legType ?? null,
        lat: lastFix?.lat ?? null,
        lon: lastFix?.lon ?? null,
        speedKn: lastFix?.speedKn != null ? Math.round(lastFix.speedKn * 10) / 10 : null,
        course: lastFix?.course ?? null,
        ageS: lastFix ? Math.round((now - (r?.heardAt ?? lastFix.t)) / 1000) : null,
        trackers: a.keys.length,
        tracker: ai >= 0 ? ai + 1 : null, // which of the boat's trackers is in use (1 = primary)
        onBackup: ai > 0,
        battery: ai >= 0 ? this.battery.get(a.keys[ai]) ?? null : null,
        trackerInfo: a.keys.map((k, i) => { const seen = fo?.lastSeen(k) ?? null; return { n: i + 1, id: Number(k), label: this.trLabel.get(k) ?? k, ageS: seen != null ? Math.round((now - seen) / 1000) : null, battery: this.battery.get(k) ?? null, active: i === ai }; }),
      };
    });
    applyOfficial(actors);
    actors.sort((x, y) => (x.rank ?? 1e9) - (y.rank ?? 1e9));
    return {
      wind: this.extras.wind,
      messages: this.extras.messages,
      sponsors: [] as { name: string; logo: string | null; link: string | null }[],
      race: {
        id: l.race.id, eventId: l.race.event_id, eventName: l.race.event_name, eventLogo: null as string | null,
        name: raceTitle(l.race), group: l.race.group, stage: l.race.stage, fleetId: l.race.fleet_id, raceNo: l.race.race_no,
        status: l.race.status, state, resultsSentAt: l.race.results_sent_at, startAt: start ? new Date(start).toISOString() : null,
        upwindAngle: l.race.upwind_angle ?? 42, downwindAngle: l.race.downwind_angle ?? 144,
        hidden: hiddenLayers(l.race.hidden),
      },
      now: new Date(now).toISOString(),
      shown: new Date(shown).toISOString(),
      course,
      // buoys and the committee boat with trackers: when each was last heard (a silent one is drawn at its last place)
      markSignals: [...l.markKeys].filter(([, keys]) => keys.length).map(([mid, keys]) => {
        const t = Math.max(0, ...keys.map((k) => this.latest.get(k)?.t ?? 0));
        const used = this.markHist.newestOf(keys, l.silent ?? STALE_MS), tracker = used ? keys.indexOf(used) + 1 : null;
        return { id: mid, name: l.markNames.get(mid) ?? String(mid), ageS: t ? Math.max(0, Math.round((now - t) / 1000)) : null, tracker, onBackup: (tracker ?? 1) > 1 };
      }),
      extraMarks: l.extraRows.map((w) => ({ label: w.label, markAId: w.mark_a_id, markBId: w.mark_b_id, a: l.markPos(w.mark_a_id)(tMarks), b: l.markPos(w.mark_b_id)(tMarks) })),
      actors,
    };
  }
}

/** “1/32 Finals · Group A · Race 2”, or the race's own name. */
export function raceTitle(r: { name: string; group?: string | null; stage?: string | null; race_no: number }) {
  if (r.name) return r.name;
  return [r.stage, r.group ? groupName(r.group) : null, `Race ${r.race_no}`].filter(Boolean).join(' · ');
}
const groupName = (g: string) => (/^(?:QS|Q|R\d+|EF|QF|SF|GR|G)\s*([A-Z])$/i.exec(g.trim()) ? `Group ${g.trim().slice(-1).toUpperCase()}` : g);

const MAX_LOADED = 16;
/** One LiveRace per race, kept while it is being looked at. */
export class LiveRaces {
  private races = new Map<number, LiveRace>();
  private timer: NodeJS.Timeout;
  constructor(private db: DB) {
    this.timer = setInterval(() => { for (const [id, r] of this.races) if (Date.now() - r.lastAccess > 10 * 60_000) this.races.delete(id); }, 60_000);
    this.timer.unref();
  }
  stop() { clearInterval(this.timer); }
  /** After an edit: reload configuration and extras on the next request instead of waiting for the caches. */
  invalidate(raceId?: number) {
    for (const [id, r] of this.races) if (raceId == null || id === raceId) { r.lastConfig = 0; r.extras.at = 0; r.lastUpdate = 0; }
  }
  get(raceId: number): LiveRace | null {
    let r = this.races.get(raceId);
    if (!r) { this.makeRoom(); this.races.set(raceId, (r = new LiveRace(this.db, raceId))); }
    if (!r.update()) { this.races.delete(raceId); return null; }
    return r;
  }
  /** A race holds all its positions: visitors opening one replay after another must not fill the memory. */
  private makeRoom() {
    while (this.races.size >= MAX_LOADED) {
      const oldest = [...this.races].reduce((a, b) => (b[1].lastAccess < a[1].lastAccess ? b : a));
      this.races.delete(oldest[0]);
    }
  }
  snapshot(raceId: number) { return this.get(raceId)?.snapshot() ?? null; }
  checks(raceId: number) { return this.get(raceId)?.checks() ?? null; }
  analysis(raceId: number) { return this.get(raceId)?.analyse() ?? null; }
  tracks(raceId: number, since: number) { return this.get(raceId)?.tracksSince(since) ?? null; }
}
export type Snapshot = ReturnType<LiveRace['snapshot']>;
