/**
 * Where TRACKING GFX reads GeoRacing data from. One interface, two kinds:
 * - live: HTTPS to apiv3.georacing.com (or any base URL in the same format);
 * - replay: a synthetic race, a downloaded archive or a recording, played on a virtual clock.
 * A replay shifts every timestamp in its answers so the race happens "now" (at 1×), so the rest of the module
 * (countdown, stale data, phases) runs exactly as during a real race.
 */
import { emulate, SimMeta, SimState } from './emulate.js';
import { RecordedRace } from './recording.js';

export interface ApiQuery { data: string; race?: string | null; raw?: string | null; start_number?: string | null }
export interface ApiAnswer { status: number; text: string; ms: number; error?: string }

export interface TrackingSource {
  readonly kind: 'live' | 'synthetic' | 'archive' | 'recording';
  get(q: ApiQuery): Promise<ApiAnswer>;
  /** the source's "now" (ms): wall clock for live, the shifted virtual clock for a replay */
  now(): number;
  /** this dashboard's own races: no network, asked as often as needed */
  readonly local?: boolean;
}

// ---------- live ----------

export function liveSource(o: { base: string; token: string; event: string; timeoutMs?: number; fetchImpl?: typeof fetch }): TrackingSource {
  const f = o.fetchImpl ?? fetch;
  return {
    kind: 'live',
    now: () => Date.now(),
    async get(q) {
      const url = new URL(o.base || 'https://apiv3.georacing.com/');
      url.searchParams.set('token', o.token);
      url.searchParams.set('event', o.event);
      if (q.race) url.searchParams.set('race', q.race);
      if (q.raw) url.searchParams.set('raw', q.raw);
      if (q.start_number) url.searchParams.set('start_number', q.start_number);
      url.searchParams.set('data', q.data);
      const t0 = Date.now();
      try {
        const res = await f(url, { signal: AbortSignal.timeout(o.timeoutMs ?? 2500), headers: { 'cache-control': 'no-cache' } });
        return { status: res.status, text: await res.text(), ms: Date.now() - t0 };
      } catch (e: any) {
        // never let the token reach a log through an error message
        const msg = String(e?.cause?.code || e?.name || e?.message || e).split(o.token).join('***');
        return { status: 0, text: '', ms: Date.now() - t0, error: msg };
      }
    },
  };
}

// ---------- own tracking (Tracking section of this dashboard) ----------

type OwnApi = (q: ApiQuery & { event?: string | null }) => [number, unknown];
let ownApi: OwnApi | null = null;
/** The race tracking service registers its Georacing-compatible API here (services/racing/compat.ts). */
/** What the graphics may change in this dashboard's own races, so a boat out of the race or a time put right is so everywhere: on the race's page, the map, the 3D picture and in the results. */
export interface OwnRaces {
  status(raceId: string): Record<string, string>;
  setStatus(raceId: string, boat: string, code: string): void;
  /** the points off a boat were changed here */
  penalty(raceId: string): void;
  /** the times given by hand at a mark (its key, or "finish"): boat → true */
  forced(raceId: string, mark: string): Set<string>;
  /** a boat's time at a mark, ms since 1970; null = as measured; no boat = the whole mark as measured */
  setTime(raceId: string, mark: string, boat: string | null, at: number | null): void;
}
export let ownRaces: OwnRaces | null = null;
export function setOwnSource(fn: OwnApi, races: OwnRaces | null = null) { ownApi = fn; ownRaces = races; }

/** Base URL "own": our own tracking, read in-process (no HTTP, no token). `event` '' or "own" = the active event. */
export function ownSource(event: string): TrackingSource {
  return {
    kind: 'live',
    local: true,
    now: () => Date.now(),
    async get(q) {
      const t0 = Date.now();
      if (!ownApi) return { status: 0, text: '', ms: 0, error: 'own tracking is not running' };
      try {
        const [status, body] = ownApi({ ...q, event: /^\d+$/.test(event) ? '' : event });
        return { status, text: body == null ? '' : JSON.stringify(body), ms: Date.now() - t0 };
      } catch (e: any) {
        return { status: 500, text: '', ms: Date.now() - t0, error: String(e?.message ?? e) };
      }
    },
  };
}
export const isOwnBase = (base: string) => /^\s*own\s*$/i.test(base);

// ---------- replay clock ----------

export class ReplayClock {
  private realAnchor = Date.now();
  private virtAnchor: number;
  /** shown = virtual + offset; fixed when a replay is loaded, so the race keeps its place on the wall clock */
  readonly offset: number;
  speed = 1;
  playing = true;
  constructor(readonly first: number, readonly last: number, startAt: number, opts: { alignTo?: number; speed?: number; playing?: boolean } = {}) {
    this.virtAnchor = startAt;
    this.offset = (opts.alignTo ?? Date.now()) - startAt;
    if (opts.speed) this.speed = opts.speed;
    if (opts.playing === false) this.playing = false;
  }
  virtual(real = Date.now()) {
    const v = this.playing ? this.virtAnchor + (real - this.realAnchor) * this.speed : this.virtAnchor;
    return Math.min(Math.max(v, this.first), this.last);
  }
  shown(real = Date.now()) { return this.virtual(real) + this.offset; }
  private rebase(v: number) { this.virtAnchor = Math.min(Math.max(v, this.first), this.last); this.realAnchor = Date.now(); }
  seek(v: number) { this.rebase(v); }
  setSpeed(s: number) { this.rebase(this.virtual()); this.speed = Math.max(0.25, Math.min(20, s)); }
  play() { this.rebase(this.virtual()); this.playing = true; }
  pause() { this.rebase(this.virtual()); this.playing = false; }
  state() { return { first: this.first, last: this.last, virtual: this.virtual(), shown: this.shown(), offset: this.offset, speed: this.speed, playing: this.playing }; }
}

const ISO_RE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;

/** Moves every ISO timestamp in a JSON text by `offset` ms. */
export function shiftTimes(text: string, offset: number): string {
  if (!offset) return text;
  return text.replace(ISO_RE, (s) => {
    const t = Date.parse(s);
    if (!Number.isFinite(t)) return s;
    const out = new Date(t + offset).toISOString();
    // a whole-second time keeps its short form only when the shift keeps it whole: never drop the shift's milliseconds
    return s.includes('.') || !out.endsWith('.000Z') ? out : out.replace(/\.000Z$/, 'Z');
  });
}

const minuteName = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}_${p(d.getUTCMonth() + 1)}_${p(d.getUTCDate())}__${p(d.getUTCHours())}_${p(d.getUTCMinutes())}`;
};
const minuteFromName = (name: string) => {
  const m = name.match(/(\d{4})_(\d\d)_(\d\d)__(\d\d)_(\d\d)/);
  return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z`) : NaN;
};

// ---------- replay of a simulated / archived race ----------

export function simSource(kind: 'synthetic' | 'archive', race: { meta: SimMeta; at(t: number): SimState }, clock: ReplayClock): TrackingSource {
  return {
    kind,
    now: () => clock.shown(),
    async get(q) {
      const v = clock.virtual();
      let body: unknown;
      if (q.data.startsWith('positions/')) {
        const shownMinute = minuteFromName(q.data);
        const vMinute = shownMinute - clock.offset;
        if (!Number.isFinite(shownMinute) || vMinute + 60_000 > v) body = [];
        else {
          const frames: unknown[] = [];
          for (let t = vMinute; t < vMinute + 60_000; t += 1000) {
            const raw = emulate(race.meta, race.at(t), { data: 'live', raw: '1' }) as any[];
            frames.push(...(raw ?? []));
          }
          body = frames;
        }
      } else {
        body = emulate(race.meta, race.at(v), q);
      }
      if (body === null) return { status: 404, text: '', ms: 0 };
      return { status: 200, text: shiftTimes(JSON.stringify(body), clock.offset), ms: 0 };
    },
  };
}

// ---------- replay of a recording ----------

export function recordingSource(rec: RecordedRace, clock: ReplayClock): TrackingSource {
  return {
    kind: 'recording',
    now: () => clock.shown(),
    async get(q) {
      if (q.data.startsWith('positions/')) return { status: 200, text: '[]', ms: 0 };
      const key = q.data === 'live' && q.raw === '1' ? 'live_raw' : q.data;
      let body = rec.bodyAt(key === 'races' ? 'race' : key, clock.virtual());
      if (key === 'races' && body != null) body = `[${body}]`; // the recorder keeps races per event, the race per race
      if (body == null) return { status: 200, text: q.data === 'live' || q.data === 'ranks' || q.data === 'splittimes' ? '[]' : '', ms: 0 };
      return { status: 200, text: shiftTimes(body, clock.offset), ms: 0 };
    },
  };
}

export { minuteName };
