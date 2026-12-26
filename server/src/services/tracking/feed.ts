/**
 * The tracking feed: polls a TrackingSource (live API or replay) and keeps the newest parsed data of the race
 * being followed. One `tick()` per second: live + ranks every tick, splittimes every 2nd, the race list and the
 * static resources every 60th (they only change on back-office edits). A tick never overlaps the previous one,
 * and a failed or empty answer keeps the last good data (graphics on air are never blanked).
 */
import { applyCorrections, MarkCorrections } from './corrections.js';
import { GrActor, GrCourse, GrLiveFrame, GrRawPos, GrRace, GrRank, GrSplitMark, activeCourse, parseActors, parseCourses, parseLive, parseRaces, parseRanks, parseRaw, parseSplittimes } from './parse.js';
import { TrackingSource, minuteName } from './source.js';
import { pickRace } from './mapping.js';
import { distance } from './geo.js';

export type RacePhase = 'none' | 'before' | 'prestart' | 'racing' | 'finishing' | 'finished';

export interface FeedSnapshot {
  source: TrackingSource['kind'];
  now: number;
  races: GrRace[];
  race: GrRace | null;
  phase: RacePhase;
  actors: GrActor[];
  course: GrCourse | null;
  live: GrLiveFrame | null;
  ranks: GrRank[];
  splits: GrSplitMark[];
  /** seconds since the newest live frame (its own time), else since the last answer with data; null = none yet */
  dataAgeS: number | null;
  lastError: string;
  requests: number;
  /** what the feed has gathered over the race: each boat's track, time in the lead, lead changes */
  history: RaceHistory;
}

/** Built from the live frames as they come (one a second): the boats' tracks and who led when. */
export interface RaceHistory {
  tracks: Map<string, GrRawPos[]>;
  /** the tracked marks' (type 2) positions, a point each time one moved (Adam, 11 Dec: a mark taken back to port right
   * after the boats rounded it; fields.ts courseMarks keeps a rounded mark where it was then) */
  marks?: Map<string, GrRawPos[]>;
  leadMs: Map<string, number>;
  leadChanges: number;
  /**
   * false while the tracks miss part of the race: the dashboard started (or picked the race) after the start and the
   * earlier minutes are still being fetched from GeoRacing's per-minute GPS archive. Time in the lead and lead changes
   * count only from `leadFrom` (the first live frame seen after the start), they cannot be rebuilt from raw GPS.
   */
  complete: boolean;
  leadFrom: number;
}

export function racePhase(race: GrRace | null, now: number, live: GrLiveFrame | null, ranks: GrRank[], out: Record<string, string> = {}): RacePhase {
  if (!race) return 'none';
  const start = Date.parse(race.startTime), avail = Date.parse(race.availableTime), end = Date.parse(race.endTime);
  // a boat out of the race (DNF, OCS…) is not waited for
  const boats = live?.positions.filter((p) => p.type === 1 && !out[p.id]) ?? [];
  ranks = ranks.filter((r) => !out[r.id]);
  const finished = ranks.length ? ranks.filter((r) => r.finishTime).length : boats.filter((b) => b.finishTime).length;
  const total = ranks.length || boats.length;
  if (total && finished === total) return 'finished';
  if (finished > 0) return 'finishing';
  if (now > end) return 'finished';
  if (now >= start) return 'racing';
  if (now >= avail) return 'prestart';
  return 'before';
}

/** the longest data delay */
export const MAX_DELAY_S = 30;

const emptyHistory = (): RaceHistory => ({ tracks: new Map(), marks: new Map(), leadMs: new Map(), leadChanges: 0, complete: true, leadFrom: NaN });

/** The newest split times with only the boats whose time has come by `now`; a split without a readable time as it
 * was in `then` (what had come by the delayed time). */
export function splitsUntil(newest: GrSplitMark[], then: GrSplitMark[], now: number): GrSplitMark[] {
  return newest.map((m) => {
    const old = then.find((x) => x.id === m.id);
    const splits = m.splits.filter((x) => {
      const t = Date.parse(x.time);
      return Number.isFinite(t) ? t <= now : !!old?.splits.some((o) => o.startNumber === x.startNumber);
    });
    return splits.length === m.splits.length ? m : { ...m, splits };
  });
}

export class TrackingFeed {
  private tickNo = 0;
  private busy = false;
  private races: GrRace[] = [];
  private race: GrRace | null = null;
  private actors: GrActor[] = [];
  private course: GrCourse | null = null;
  private live: GrLiveFrame | null = null;
  private ranks: GrRank[] = [];
  private splits: GrSplitMark[] = [];
  private dataAt = NaN;
  private lastError = '';
  private requests = 0;
  /** set to read the race list (start times) again on the next tick, not at its usual 5 s */
  refreshRaces = false;
  /** a race picked by hand (id), or null to follow the race of the moment */
  manualRaceId: string | null = null;
  /**
   * GeoRacing's "fake live" plays an old race again in real time but keeps its own timestamps (a day old). When the
   * live frames move on in step while lagging the clock by more than 2 min, the feed runs on the frames' clock: this
   * offset (ms, ≤ 0) is added to the source's time. 0 for a real race and for a frozen file (its frames do not move).
   */
  clockOffset = 0;
  private lastFrame = NaN;
  private history: RaceHistory = emptyHistory();
  private histFrame = NaN;
  /** minutes of GPS still to fetch from the archive (the race's start until the first frame seen), see RaceHistory.complete */
  private backfill: { next: number; until: number; tries: number } | null = null;
  private histLeader = '';
  /**
   * Show everything this many ms late (0–30 s), to match the pictures from the boats and the 3D picture, which reach
   * the gallery a few seconds after the tracking does: the snapshot is the data as it was then, and its clock runs late too.
   */
  delayMs = 0;
  private past: { at: number; live: GrLiveFrame | null; ranks: GrRank[]; splits: GrSplitMark[] }[] = [];

  private resetHistory() { this.history = emptyHistory(); this.histFrame = NaN; this.histLeader = ''; this.backfill = null; }

  /** Adds a new live frame to the history (a frame older than the last one, e.g. a replay sought back, starts it again). */
  private record(f: GrLiveFrame) {
    const t = Date.parse(f.time);
    if (!Number.isFinite(t) || t === this.histFrame) return;
    if (Number.isFinite(this.histFrame) && t < this.histFrame) this.resetHistory();
    const prevT = this.histFrame;
    this.histFrame = t;
    const start = Date.parse(this.race?.startTime ?? '');
    // the first frame comes well after the start (dashboard restarted mid-race): fetch the missing minutes of GPS
    if (!Number.isFinite(prevT) && t > start + 20_000) {
      this.backfill = { next: Math.floor((start - 60_000) / 60_000) * 60_000, until: t, tries: 0 };
      this.history.complete = false;
    }
    const boats = f.positions.filter((p) => p.type === 1);
    for (const b of boats) {
      if (!(b.lat || b.lng)) continue;
      const tr = this.history.tracks.get(b.id) ?? [];
      tr.push({ id: b.id, type: 1, time: f.time, lat: b.lat, lng: b.lng, speed: b.speed, heading: b.heading });
      if (tr.length > 20_000) tr.shift();
      this.history.tracks.set(b.id, tr);
    }
    for (const m of f.positions) if (m.type === 2) this.recordMark({ id: m.id, type: 2, time: f.time, lat: m.lat, lng: m.lng, speed: m.speed, heading: m.heading });
    // the lead counts from the start, by the calculated rank (1 = first), until a boat finishes
    if (!(t >= start) || boats.some((b) => b.finishTime)) return;
    if (!Number.isFinite(this.history.leadFrom)) this.history.leadFrom = t;
    const lead = boats.filter((b) => b.rank >= 1 && b.rank < 9999).sort((a, b) => a.rank - b.rank)[0];
    if (!lead) return;
    if (this.histLeader && lead.id !== this.histLeader) this.history.leadChanges++;
    if (this.histLeader && Number.isFinite(prevT) && t - prevT <= 10_000) this.history.leadMs.set(this.histLeader, (this.history.leadMs.get(this.histLeader) ?? 0) + (t - prevT));
    this.histLeader = lead.id;
  }

  /** A mark's position, kept when it moved (more than 2 m) since the last one kept, in time order. */
  private recordMark(p: GrRawPos) {
    if (!(p.lat || p.lng)) return;
    const marks = (this.history.marks ??= new Map<string, GrRawPos[]>());
    const tr = marks.get(p.id) ?? [];
    const t = Date.parse(p.time);
    const i = tr.findIndex((q) => Date.parse(q.time) > t);
    const prev = i < 0 ? tr.at(-1) : tr[i - 1];
    if (prev && distance(prev, p) < 2) return;
    if (i < 0) tr.push(p); else tr.splice(i, 0, p);
    if (tr.length > 5_000) tr.shift();
    marks.set(p.id, tr);
  }

  /** One minute of the missing GPS per tick, merged in front of each boat's track (points before its first live one). */
  private async backfillStep(raceId: string) {
    const b = this.backfill;
    if (!b) return;
    if (b.next >= b.until) { this.finishBackfill(); return; }
    this.requests++;
    const r = await this.source.get({ data: `positions/${minuteName(b.next)}__positions`, race: raceId, raw: '1' });
    if (this.backfill !== b || this.race?.id !== raceId) return; // race changed or history reset meanwhile
    const raw = r.status === 200 ? parseRaw(r.text) : [];
    const pts = raw.filter((p) => p.type === 1);
    for (const m of raw) if (m.type === 2 && Date.parse(m.time) < b.until) this.recordMark(m);
    // a minute GeoRacing has not written yet (the current one) or a failed call is tried again, a few times
    if (!pts.length && b.next + 120_000 > this.now() && ++b.tries < 30) return;
    if (!pts.length && r.status !== 200 && r.status !== 404 && ++b.tries < 5) return;
    b.tries = 0;
    b.next += 60_000;
    const byId = new Map<string, GrRawPos[]>();
    for (const p of pts) (byId.get(p.id) ?? byId.set(p.id, []).get(p.id)!).push(p);
    for (const [id, add] of byId) {
      const tr = this.history.tracks.get(id) ?? [];
      const have = new Set(tr.map((p) => p.time));
      const before = add.filter((p) => Date.parse(p.time) < b.until && !have.has(p.time));
      if (!before.length) continue;
      const merged = [...before, ...tr].sort((x, y) => Date.parse(x.time) - Date.parse(y.time));
      this.history.tracks.set(id, merged.length > 20_000 ? merged.slice(-20_000) : merged);
    }
    if (b.next >= b.until) this.finishBackfill();
  }

  /** Done fetching: the history counts as whole only if the tracks now reach back to the start (GeoRacing may have no
   * archive for those minutes, e.g. a recording replayed: then the stats stay blank rather than cover part of the race). */
  private finishBackfill() {
    this.backfill = null;
    const start = Date.parse(this.race?.startTime ?? '');
    const firsts = [...this.history.tracks.values()].filter((t) => t.length).map((t) => Date.parse(t[0].time));
    this.history.complete = !Number.isFinite(start) || (firsts.length > 0 && firsts.filter((t) => t <= start + 90_000).length * 2 >= firsts.length);
  }

  constructor(public source: TrackingSource) {}

  /** Swap the source (live ↔ replay): everything read so far is dropped. */
  setSource(s: TrackingSource) {
    this.source = s;
    this.tickNo = 0;
    this.races = []; this.race = null; this.actors = []; this.course = null; this.live = null; this.ranks = []; this.splits = [];
    this.dataAt = NaN; this.lastError = '';
    this.clockOffset = 0; this.lastFrame = NaN; this.resetHistory(); this.past = [];
  }

  /** What the race looked like at each tick of the last minute (for delayMs). A clock gone back (a replay sought
   * back) starts it again. Our own tracking says which moment its order is of (a few seconds back, as the trackers send):
   * it is kept under that one, so with a delay the boards and the clock show the same instant, the one the 3D shows. */
  private keep() {
    const own = this.source.local ? Date.parse(this.live?.shown ?? '') : NaN;
    const at = Number.isFinite(own) ? Math.max(own, this.past.at(-1)?.at ?? own) : this.now();
    if (this.past.length && at < this.past.at(-1)!.at) this.past = [];
    this.past.push({ at, live: this.live, ranks: this.ranks, splits: this.splits });
    while (this.past.length && this.past[0].at < at - 60_000) this.past.shift();
  }

  /** The history as it was at `t` (data delay): each boat's track cut at that time. */
  private historyUntil(t: number): RaceHistory {
    const tracks = new Map<string, GrRawPos[]>();
    for (const [id, tr] of this.history.tracks) {
      let lo = 0, hi = tr.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (Date.parse(tr[m].time) <= t) lo = m + 1; else hi = m; }
      tracks.set(id, lo === tr.length ? tr : tr.slice(0, lo));
    }
    const marks = new Map<string, GrRawPos[]>();
    for (const [id, tr] of this.history.marks ?? []) marks.set(id, tr.filter((p) => Date.parse(p.time) <= t));
    return { ...this.history, tracks, marks };
  }

  /** The time the feed runs on: the source's, moved by the fake-live offset. */
  now() { return this.source.now() + this.clockOffset; }

  private seeFrame(f: GrLiveFrame) {
    const t = Date.parse(f.time);
    if (!Number.isFinite(t) || this.source.kind !== 'live') return;
    if (Number.isFinite(this.lastFrame) && t > this.lastFrame) {
      const lag = this.source.now() - t;
      this.clockOffset = lag > 120_000 ? -lag : 0;
    }
    this.lastFrame = t;
  }

  private async fetch(data: string, race?: string) {
    this.requests++;
    const r = await this.source.get({ data, race });
    if (r.error || (r.status !== 200 && r.status !== 404)) this.lastError = `${data}: ${r.error || 'HTTP ' + r.status}`;
    return r.status === 200 ? r.text : null;
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const n = this.tickNo++;
      // the race list every 5 s: a start moved in GeoRacing (often by a minute) reaches the countdown at once
      if (n % 5 === 0 || !this.races.length || this.refreshRaces) {
        this.refreshRaces = false;
        const t = await this.fetch('races');
        const list = t != null ? parseRaces(t) : [];
        if (list.length) this.races = list;
      }
      const now = this.now();
      const pick = (this.manualRaceId && this.races.find((r) => r.id === this.manualRaceId)) || pickRace(this.races, now);
      if (pick?.id !== this.race?.id) {
        this.race = pick; this.actors = []; this.course = null; this.live = null; this.ranks = []; this.splits = []; this.dataAt = NaN;
        this.lastFrame = NaN; this.resetHistory(); this.past = [];
      } else if (pick) this.race = pick; // start time may move (postponement)
      if (!this.race) return;
      const id = this.race.id;
      const jobs: Promise<void>[] = [];
      const slow = this.source.local ? 3 : 60; // our own course may change on the water: asked again at once, GeoRacing's once a minute
      if (n % slow === 0 || !this.actors.length) jobs.push(this.fetch('actors', id).then((t) => { const a = t != null ? parseActors(t) : []; if (a.length) this.actors = a; }));
      if (n % slow === 0 || !this.course) jobs.push(this.fetch('courses', id).then((t) => { const c = t != null ? activeCourse(parseCourses(t)) : null; if (c) this.course = c; }));
      jobs.push(this.fetch('live', id).then((t) => { const f = t != null ? parseLive(t) : null; if (f) { this.seeFrame(f); this.live = f; this.record(f); this.dataAt = this.now(); } }));
      jobs.push(this.fetch('ranks', id).then((t) => { const r = t != null ? parseRanks(t) : []; if (r.length) { this.ranks = r; this.dataAt = this.now(); } }));
      // an empty answer clears the splits only before the start (a fake live run starting the race again)
      // (our own: with every frame, else a boat just round the mark drops behind the ones still coming to it)
      if (this.source.local || n % 2 === 0) jobs.push(this.fetch('splittimes', id).then((t) => {
        const s = t != null ? parseSplittimes(t) : [];
        if (s.length) this.splits = s;
        else if (t != null && this.now() < Date.parse(this.race?.startTime ?? '')) this.splits = [];
      }));
      if (this.backfill) jobs.push(this.backfillStep(id));
      await Promise.all(jobs);
      this.keep();
    } finally {
      this.busy = false;
    }
  }

  /** the race's split and finish times put right by hand (the engine reads them from its settings) */
  corrections: ((raceId: string) => MarkCorrections | undefined) | null = null;
  /** the boats out of a race (engine.ts statusOf) */
  out: ((raceId: string) => Record<string, string> | null) | null = null;

  snapshot(): FeedSnapshot {
    const s = this.rawSnapshot();
    return s.race && this.corrections ? applyCorrections(s, this.corrections(s.race.id)) : s;
  }

  /** the snapshot as GeoRacing has it, no corrections */
  rawSnapshot(): FeedSnapshot {
    const delay = Math.max(0, Math.min(MAX_DELAY_S * 1000, this.delayMs || 0));
    const now = this.now() - delay;
    let live = this.live, ranks = this.ranks, splits = this.splits;
    if (delay) {
      // the newest data that was already there at (now − delay); none that old yet: the oldest kept
      const then = [...this.past].reverse().find((p) => p.at <= now) ?? this.past[0];
      if (then) ({ live, ranks, splits } = then);
      // split times by their own time, not by when they came (Adam, 9 Dec): GeoRacing publishes a rounding seconds
      // after it, so waiting the delay on top showed 9:54 when the clock on air said 10:00. A split shows once the
      // delayed clock reaches it: at its own time when it came in time, else as soon as it came
      splits = splitsUntil(this.splits, splits, now);
    }
    return {
      source: this.source.kind, now, races: this.races, race: this.race,
      phase: racePhase(this.race, now, live, ranks, (this.race && this.out?.(this.race.id)) || undefined),
      actors: this.actors, course: this.course, live, ranks, splits,
      // the live frame's own time when it has one (a frozen file keeps answering 200 with old data)
      dataAgeS: Number.isFinite(Date.parse(live?.time ?? '')) ? Math.max(0, (now - Date.parse(live!.time)) / 1000) : Number.isFinite(this.dataAt) ? (this.now() - this.dataAt) / 1000 : null,
      lastError: this.lastError, requests: this.requests, history: delay ? this.historyUntil(now) : this.history,
    };
  }
}
