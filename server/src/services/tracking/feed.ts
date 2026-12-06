/**
 * The tracking feed: polls a TrackingSource (live API or replay) and keeps the newest parsed data of the race
 * being followed. One `tick()` per second: live + ranks every tick, splittimes every 2nd, the race list and the
 * static resources every 60th (they only change on back-office edits). A tick never overlaps the previous one,
 * and a failed or empty answer keeps the last good data (graphics on air are never blanked).
 */
import { GrActor, GrCourse, GrLiveFrame, GrRace, GrRank, GrSplitMark, activeCourse, parseActors, parseCourses, parseLive, parseRaces, parseRanks, parseSplittimes } from './parse.js';
import { TrackingSource } from './source.js';
import { pickRace } from './mapping.js';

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
}

export function racePhase(race: GrRace | null, now: number, live: GrLiveFrame | null, ranks: GrRank[]): RacePhase {
  if (!race) return 'none';
  const start = Date.parse(race.startTime), avail = Date.parse(race.availableTime), end = Date.parse(race.endTime);
  const boats = live?.positions.filter((p) => p.type === 1) ?? [];
  const finished = ranks.length ? ranks.filter((r) => r.finishTime).length : boats.filter((b) => b.finishTime).length;
  const total = ranks.length || boats.length;
  if (total && finished === total) return 'finished';
  if (finished > 0) return 'finishing';
  if (now > end) return 'finished';
  if (now >= start) return 'racing';
  if (now >= avail) return 'prestart';
  return 'before';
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
  /** a race picked by hand (id), or null to follow the race of the moment */
  manualRaceId: string | null = null;
  /**
   * GeoRacing's "fake live" plays an old race again in real time but keeps its own timestamps (a day old). When the
   * live frames move on in step while lagging the clock by more than 2 min, the feed runs on the frames' clock: this
   * offset (ms, ≤ 0) is added to the source's time. 0 for a real race and for a frozen file (its frames do not move).
   */
  clockOffset = 0;
  private lastFrame = NaN;

  constructor(public source: TrackingSource) {}

  /** Swap the source (live ↔ replay): everything read so far is dropped. */
  setSource(s: TrackingSource) {
    this.source = s;
    this.tickNo = 0;
    this.races = []; this.race = null; this.actors = []; this.course = null; this.live = null; this.ranks = []; this.splits = [];
    this.dataAt = NaN; this.lastError = '';
    this.clockOffset = 0; this.lastFrame = NaN;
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
      if (n % 60 === 0 || !this.races.length) {
        const t = await this.fetch('races');
        const list = t != null ? parseRaces(t) : [];
        if (list.length) this.races = list;
      }
      const now = this.now();
      const pick = (this.manualRaceId && this.races.find((r) => r.id === this.manualRaceId)) || pickRace(this.races, now);
      if (pick?.id !== this.race?.id) {
        this.race = pick; this.actors = []; this.course = null; this.live = null; this.ranks = []; this.splits = []; this.dataAt = NaN;
        this.lastFrame = NaN;
      } else if (pick) this.race = pick; // start time may move (postponement)
      if (!this.race) return;
      const id = this.race.id;
      const jobs: Promise<void>[] = [];
      if (n % 60 === 0 || !this.actors.length) jobs.push(this.fetch('actors', id).then((t) => { const a = t != null ? parseActors(t) : []; if (a.length) this.actors = a; }));
      if (n % 60 === 0 || !this.course) jobs.push(this.fetch('courses', id).then((t) => { const c = t != null ? activeCourse(parseCourses(t)) : null; if (c) this.course = c; }));
      jobs.push(this.fetch('live', id).then((t) => { const f = t != null ? parseLive(t) : null; if (f) { this.seeFrame(f); this.live = f; this.dataAt = this.now(); } }));
      jobs.push(this.fetch('ranks', id).then((t) => { const r = t != null ? parseRanks(t) : []; if (r.length) { this.ranks = r; this.dataAt = this.now(); } }));
      // an empty answer clears the splits only before the start (a fake live run starting the race again)
      if (n % 2 === 0) jobs.push(this.fetch('splittimes', id).then((t) => {
        const s = t != null ? parseSplittimes(t) : [];
        if (s.length) this.splits = s;
        else if (t != null && this.now() < Date.parse(this.race?.startTime ?? '')) this.splits = [];
      }));
      await Promise.all(jobs);
    } finally {
      this.busy = false;
    }
  }

  snapshot(): FeedSnapshot {
    const now = this.now();
    return {
      source: this.source.kind, now, races: this.races, race: this.race,
      phase: racePhase(this.race, now, this.live, this.ranks),
      actors: this.actors, course: this.course, live: this.live, ranks: this.ranks, splits: this.splits,
      // the live frame's own time when it has one (a frozen file keeps answering 200 with old data)
      dataAgeS: Number.isFinite(Date.parse(this.live?.time ?? '')) ? Math.max(0, (now - Date.parse(this.live!.time)) / 1000) : Number.isFinite(this.dataAt) ? (now - this.dataAt) / 1000 : null,
      lastError: this.lastError, requests: this.requests,
    };
  }
}
