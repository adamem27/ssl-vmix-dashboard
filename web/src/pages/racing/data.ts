import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useToast } from '../../components/ui';

export type RaceState = 'upcoming' | 'live' | 'replay' | 'cancelled';

export interface RaceItem {
  id: number; name: string; fleetId: string | null; setId: string | null; stage: string | null; raceNo: number;
  status: string; state: RaceState; startAt: number | null; scheduledStart: number | null; actualStart: number | null;
  boats: number; noTracker: number; /** boats heard in the last minute */ online: number; /** positions of its boats are stored */ hasData: boolean; hasCourse: boolean; resultsSentAt: string | null;
  /** simulated boats (Races → New race → Rehearsal) */
  rehearsal: boolean;
}
export interface TeamRef { id: string; code: string; name: string }
export interface Group { id: string; name: string; /** places */ size: number; teams: TeamRef[]; races: RaceItem[] }
/** A team in the event; boat, own colour, note and `out` (left the event) are set for this event only. */
export interface Participant extends TeamRef { color: string; ownColor: string | null; boat: string; /** 3 letters, when the code is not a country's */ country: string; out: boolean; note: string; trackers: (number | null)[] }
/** Where an event is sailed, in degrees. */
export interface Area { w: number; s: number; e: number; n: number }
export interface LatLon { lat: number; lon: number }
export interface TestPoint { kind: 'mark' | 'gate'; name: string; a: LatLon; b: LatLon | null; side: 'port' | 'starboard' | null }
/** The course of a test race (server: services/racing/testRace.ts). */
export interface TestCourse { start: [LatLon, LatLon]; points: TestPoint[]; finish: [LatLon, LatLon] | null; laps: number; windFrom: number; windKn: number }
export interface CourseBuild { template: string; laps: number; finishAfterGate?: boolean; rounding?: 'port' | 'starboard' | null; elements: Record<string, number | [number, number]> }
export interface Stage { id: string; name: string; groups: Group[] }
export interface Tracker {
  id: number; key: string; label: string; kind: string; notes: string; state: 'ok' | 'repair' | 'lost'; battery: number | null; lastFixAt: number | null; ageS: number | null;
  lat: number | null; lon: number | null; team: { teamId: string; code: string; slot: number } | null; mark: string | null; /** seconds between its messages, when its profile is confirmed */ everyS: number | null;
}
export interface Mark { id: number; name: string; role: string; tracker1_id: number | null; tracker2_id: number | null; lat: number | null; lon: number | null; sort: number }
/** The trackers received by a dashboard in the cloud (server: services/racing/relay.ts). */
export interface Relay { on: boolean; url: string; hasPassword: boolean; state: 'off' | 'connecting' | 'connected' | 'error'; error: string; messages: number; lastAt: number | null; /** the races for the public player there; null = that dashboard is not a copy of this one */ copy: { at: number | null; error: string } | null }
export interface Overview {
  event: { id: string; name: string; timezone: string; startsOn: string | null; days: number; active: boolean; /** what new races get */ course: CourseBuild | null; area: Area | null; testCourse: TestCourse | null } & EventKind;
  stages: Stage[];
  otherRaces: RaceItem[];
  teams: Participant[];
  trackers: Tracker[];
  marks: Mark[];
  live: number[];
  relay?: Relay;
  /** this dashboard is the studio's copy in the cloud */
  copy?: boolean;
  receiver: { messages: number; fixes: number; lastAt: number; port: number | null; error: string; upstream?: string | null };
  /** a finished race writes its points into Teams & results → Results by itself */
  autoResults: boolean;
  /** seconds of silence before the next tracker takes over; null = by itself */ failoverS: number | null;
  simulating: number[];
}

export interface Boat {
  race_id: number; team_id: string; name: string; code: string;
  tracker1_id: number | null; tracker2_id: number | null; tracker3_id: number | null;
  committee_status: string | null; penalty_s: number; penalty_note: string | null; active: number;
}
export interface CoursePoint { id?: number; seq: number; kind: string; mark_a_id: number | null; mark_b_id: number | null; label: string; short_name: string; rounding: string | null }
/** One of the courses prepared for a race; id 0 = the only one, not in a list yet. */
export interface RaceCourse { id: number; name: string; active: boolean; points: CoursePoint[] }
export interface RaceDetail {
  id: number; event_id: string; fleet_id: string | null; race_no: number; name: string; title: string; group: string | null; stage: string | null; setId: string | null;
  scheduled_start: number | null; actual_start: number | null; available_from: number | null; ends_at: number | null; status: string;
  circle_m: number; upwind_angle: number; downwind_angle: number; results_sent_at: string | null; notes: string;
  groupTeams: TeamRef[]; boats: Boat[]; course: CoursePoint[]; courses: RaceCourse[]; hidden: string; marks: Mark[];
}
export interface Actor {
  id: string; name: string; sail: string; color: string; committeeStatus: string | null; penaltyS: number; rank: number | null; status: string;
  passed: number; next: string | null; distToNextM: number | null; gapS: number | null; elapsedS: number | null; finishedAt: string | null;
  speedKn: number | null; course: number | null; ageS: number | null; tracker: number | null; onBackup: boolean; battery: number | null; vmgKn: number | null; leg: number | null;
  passings: { index: number; at: string; edited: boolean }[];
}
export interface Live {
  race: { id: number; name: string; group: string | null; stage: string | null; state: RaceState; status: string; startAt: string | null };
  now: string;
  course: { index: number; label: string; shortName: string; kind: string; a: unknown; b: unknown; markBId: number | null }[];
  actors: Actor[];
  /** buoys and the committee boat that carry a tracker */
  markSignals?: { id: number; name: string; ageS: number | null; tracker?: number | null; onBackup?: boolean }[];
  wind: { t: number; dir: number; kn: number | null; gust: number | null; note: string }[];
  messages: { id: number; t: number; body: string; level: string; pinned: boolean }[];
}
export interface PassingCheck { index: number; at: number | null; grade: 'ok' | 'manual' | 'uncertain' | 'error' | 'missed'; reason: string | null }
export interface Checks { course: { index: number; label: string; shortName: string | null }[]; boats: Record<string, PassingCheck[]> }
export interface Template { id: string; label: string; description: string; roles: { key: string; label: string; pair?: boolean }[]; options: { laps: boolean; finishAfterGate: boolean } }

/** An event with its races; without an id the current one. */
export const useOverview = (eventId = '') =>
  useQuery({ queryKey: ['racing', 'overview', eventId], queryFn: () => api.get<Overview>(`/api/racing/overview${eventId && `?event=${encodeURIComponent(eventId)}`}`), refetchInterval: 5000 });

/** What kind of racing: the boat or another sport, how races are organised, how points are counted. */
export interface EventKind { boatClass: { id: string; name: string; sport: 'sailing' | 'motorboat' | 'other'; lengthM: number }; format: 'groups' | 'fleet'; scoring: 'places' | 'rrs' | 'tp52' }
export interface EventItem extends EventKind {
  id: string; name: string; timezone: string; year: number; /** the one the dashboard works on */ active: boolean; startsOn: string | null; days: number;
  races: number; live: number; upcoming: number; over: number; /** no races, no groups */ empty: boolean; /** the race area marked on the map */ area: Area | null; from: number | null; to: number | null;
}
export const useEvents = () => useQuery({ queryKey: ['racing', 'events'], queryFn: () => api.get<EventItem[]>('/api/racing/events'), refetchInterval: 5000 });

export const useRace = (id: number) =>
  useQuery({ queryKey: ['racing', 'race', id], queryFn: () => api.get<RaceDetail>(`/api/racing/races/${id}`), refetchInterval: 5000, enabled: id > 0 });

export const useLive = (id: number, every = 2000) =>
  useQuery({ queryKey: ['racing', 'live', id], queryFn: () => api.get<Live>(`/api/racing/races/${id}/live`), refetchInterval: every, enabled: id > 0 });

export const useChecks = (id: number) =>
  useQuery({ queryKey: ['racing', 'checks', id], queryFn: () => api.get<Checks>(`/api/racing/races/${id}/checks`), refetchInterval: 4000, enabled: id > 0 });

/** A change that refreshes every racing query afterwards and shows a toast. */
export function useAct() {
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: async (f: () => Promise<unknown>) => f(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['racing'] }),
    onError: (e) => toast.error(e),
  });
  return (f: () => Promise<unknown>, ok?: string) => m.mutateAsync(f).then((r) => { if (ok) toast.ok(ok); return r; }, () => undefined);
}

export const stateLabel: Record<RaceState, string> = { live: 'Live', upcoming: 'Upcoming', replay: 'Replay', cancelled: 'Cancelled' };

/** The gun has gone and the boats are still out. */
export const underWay = (r: Pick<RaceItem, 'state' | 'startAt' | 'status'>) => r.state === 'live' && r.status !== 'finished' && r.startAt != null && !beforeGun(r.startAt);

/** What can be done with a race now: watched live or as a replay only when there is tracker data. SSL 3D shows the same. */
export type RaceShow = RaceState | 'prestart' | 'waiting' | 'nodata';
export const showLabel: Record<RaceShow, string> = { ...stateLabel, prestart: 'Pre-start', waiting: 'No signal', nodata: 'No data' };
export const beforeGun = (startAt: number | string | null | undefined) => startAt != null && new Date(startAt).getTime() > Date.now();
export const raceShow = (r: Pick<RaceItem, 'state' | 'online' | 'hasData' | 'startAt'>): RaceShow =>
  r.state === 'live' && !r.online && !r.hasData ? 'waiting' : r.state === 'replay' && !r.hasData ? 'nodata' : r.state === 'live' && beforeGun(r.startAt) ? 'prestart' : r.state;

// ---------- days and times on the clock of the event ----------

const parts = (ms: number, tz: string) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(ms).map((p) => [p.type, p.value]));
/** The day (YYYY-MM-DD) of a moment there. */
export const dayKey = (ms: number, tz: string) => { const p = parts(ms, tz); return `${p.year}-${p.month}-${p.day}`; };
export const dayName = (day: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(Date.parse(day));
/** The moment of a day and a clock time there; null when either is not filled in. */
export function zonedMs(day: string, time: string, tz: string): number | null {
  const want = Date.parse(`${day}T${time}:00Z`); if (!Number.isFinite(want)) return null;
  const off = (ms: number) => { const p = parts(ms, tz); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000; };
  const t = want - off(want); return want - off(t); // twice: the first guess may lie on the other side of a clock change
}
/** Value for <input type="datetime-local"> on the event's clock. */
export const toZonedInput = (ms: number | null, tz: string) => { if (!ms) return ''; const p = parts(ms, tz); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
/** The days of an event: as planned, else from its first to its last race. */
export function eventDays(e: { startsOn: string | null; days: number; from: number | null; to: number | null; timezone: string }): string[] {
  const from = e.startsOn ?? (e.from != null ? dayKey(e.from, e.timezone) : null); if (!from) return [];
  const last = e.startsOn ? Date.parse(from) + (e.days - 1) * 86400_000 : Date.parse(dayKey(e.to!, e.timezone));
  return Array.from({ length: Math.min(400, Math.round((last - Date.parse(from)) / 86400_000) + 1) }, (_, i) => new Date(Date.parse(from) + i * 86400_000).toISOString().slice(0, 10));
}

export function fmtTime(ms: number | string | null | undefined, tz?: string, withDate = false) {
  if (ms == null || ms === '') return '—';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', ...(withDate ? { day: '2-digit', month: 'short' } : {}) }).format(d);
}
export function fmtDur(s: number | null | undefined) {
  if (s == null || !Number.isFinite(s)) return '—';
  const neg = s < 0, a = Math.abs(Math.round(s));
  const h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60), x = a % 60;
  return `${neg ? '−' : ''}${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(x).padStart(2, '0')}`;
}
export function fmtAge(s: number | null | undefined) {
  if (s == null) return 'never';
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}
export const trackerName = (t: Tracker | undefined) => (t ? t.label || t.key : '—');
export const trackerFresh = (t: Tracker | undefined) => !!t && t.ageS != null && t.ageS < Math.max(60, 2 * (t.everyS ?? 0) + 15);

/** Trackers to offer in a list: real ones, plus the one already chosen (archive and simulated ones only then). */
export const realTrackers = (all: Tracker[], ...chosen: (number | null | undefined)[]) =>
  all.filter((t) => (t.kind !== 'archive' && t.kind !== 'sim') || chosen.includes(t.id));

/** “12:22”, “1:02:03” or plain seconds → seconds; null when it is not a time. */
export function parseDur(v: string): number | null {
  const p = v.trim().split(':');
  if (!p.length || p.length > 3 || p.some((x) => !/^\d+(\.\d+)?$/.test(x))) return null;
  return p.reduce((s, x) => s * 60 + Number(x), 0);
}

// ---------- setup of an event ----------

export type StepKey = 'event' | 'participants' | 'groups' | 'crews' | 'graphics' | 'colours' | 'vmix' | 'html' | 'trackers' | 'buoys' | 'course' | 'races';
export interface SetupStep { key: StepKey; label: string; ok: boolean; note: string; part: 'event' | 'graphics' | 'tracking' }
/** The steps that belong to the tracking module: with it off they are left out of the setup. */
export const TRACKING_STEPS: StepKey[] = ['trackers', 'buoys', 'course', 'races'];
export const testPath = (eventId: string) => `/racing/test/${eventId}`;
export const setupPath = (eventId: string, step?: StepKey) => `/racing/setup/${eventId}${step ? `/${step}` : ''}`;
/** Buoys to look after; those of a rehearsal look after themselves. */
export const ownMarks = (ov: Overview) => ov.marks.filter((m) => !m.name.startsWith('SIM '));
export const allRaces = (ov: Overview) => [...ov.stages.flatMap((s) => s.groups.flatMap((g) => g.races)), ...ov.otherRaces].filter((r) => !r.rehearsal);
/** The steps of the setup that the event's own data tells (event, teams, groups and the tracking steps), with what each still needs.
 *  The graphics steps come from useSetupSteps (SetupGraphics.tsx), which puts them in between. */
export function setupSteps(ov: Overview): SetupStep[] {
  const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
  const teams = ov.teams.filter((t) => !t.out), grouped = new Set(ov.stages.flatMap((s) => s.groups.flatMap((g) => g.teams.map((t) => t.id))));
  const loose = teams.filter((t) => !grouped.has(t.id)).length, bare = teams.filter((t) => !t.trackers.some(Boolean)).length;
  const marks = ownMarks(ov), lost = marks.filter((m) => m.tracker1_id == null && m.tracker2_id == null && m.lat == null).length;
  const races = allRaces(ov), ahead = races.filter((r) => r.state === 'upcoming' || r.state === 'live'), noCourse = ahead.filter((r) => !r.hasCourse).length, noStart = ahead.filter((r) => !r.startAt).length;
  return [
    { key: 'event', part: 'event', label: 'Event', ok: !!ov.event.startsOn || races.some((r) => r.startAt), note: ov.event.startsOn ? n(ov.event.days, 'day') : races.some((r) => r.startAt) ? 'Days from its races' : 'No first day' },
    { key: 'participants', part: 'event', label: 'Teams', ok: teams.length > 0, note: teams.length ? n(teams.length, 'team') : 'No teams yet' },
    { key: 'groups', part: 'event', label: ov.event.format === 'fleet' ? 'Fleet' : 'Groups', ok: grouped.size > 0 && !loose, note: !grouped.size ? (ov.event.format === 'fleet' ? 'No boats yet' : 'No groups yet') : loose ? `${loose} without a group` : ov.event.format === 'fleet' && ov.stages.length === 1 ? n(grouped.size, 'boat') : n(ov.stages.length, 'stage') },
    { key: 'trackers', part: 'tracking', label: 'Trackers', ok: teams.length > 0 && !bare, note: !teams.length ? 'No teams yet' : bare ? `${bare} without a tracker` : 'Every boat has one' },
    { key: 'buoys', part: 'tracking', label: 'Buoys', ok: marks.length > 0 && !lost, note: !marks.length ? 'No buoys yet' : lost ? `${lost} without a tracker` : `${marks.length} ready` },
    { key: 'course', part: 'tracking', label: 'Course', ok: noCourse ? false : !!ov.event.course || ahead.length > 0, note: noCourse ? `${n(noCourse, 'race')} without` : ov.event.course ? n(ov.event.course.laps, 'lap') : ahead.length ? 'Every race has one' : 'Not set' },
    { key: 'races', part: 'tracking', label: 'Races', ok: races.length > 0 && !noStart, note: !races.length ? 'No races yet' : noStart ? `${n(noStart, 'race')} without a start` : ahead.length ? `${ahead.length} ahead` : `${races.length} sailed` },
  ];
}
