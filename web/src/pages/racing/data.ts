import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useToast } from '../../components/ui';

export type RaceState = 'upcoming' | 'live' | 'replay' | 'cancelled';

export interface RaceItem {
  id: number; name: string; fleetId: string | null; setId: string | null; stage: string | null; raceNo: number;
  status: string; state: RaceState; startAt: number | null; scheduledStart: number | null; actualStart: number | null;
  boats: number; noTracker: number; /** boats heard in the last minute */ online: number; hasCourse: boolean; resultsSentAt: string | null;
  /** simulated boats (Race board → Rehearsal) */
  rehearsal: boolean;
}
export interface TeamRef { id: string; code: string; name: string }
export interface Group { id: string; name: string; teams: TeamRef[]; races: RaceItem[] }
export interface Stage { id: string; name: string; groups: Group[] }
export interface Tracker {
  id: number; key: string; label: string; kind: string; notes: string; battery: number | null; lastFixAt: number | null; ageS: number | null;
  lat: number | null; lon: number | null; team: { teamId: string; code: string; slot: number } | null; mark: string | null;
}
export interface Mark { id: number; name: string; role: string; tracker1_id: number | null; tracker2_id: number | null; lat: number | null; lon: number | null; sort: number }
export interface Overview {
  event: { id: string; name: string; timezone: string };
  stages: Stage[];
  otherRaces: RaceItem[];
  teams: (TeamRef & { color: string; trackers: (number | null)[] })[];
  trackers: Tracker[];
  marks: Mark[];
  live: number[];
  receiver: { messages: number; fixes: number; lastAt: number; port: number | null; error: string };
  /** a finished race writes its points into vMix graphics → Results by itself */
  autoResults: boolean;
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
  wind: { t: number; dir: number; kn: number | null; gust: number | null; note: string }[];
  messages: { id: number; t: number; body: string; level: string; pinned: boolean }[];
}
export interface PassingCheck { index: number; at: number | null; grade: 'ok' | 'manual' | 'uncertain' | 'error' | 'missed'; reason: string | null }
export interface Checks { course: { index: number; label: string; shortName: string | null }[]; boats: Record<string, PassingCheck[]> }
export interface Template { id: string; label: string; description: string; roles: { key: string; label: string; pair?: boolean }[]; options: { laps: boolean; finishAfterGate: boolean } }

export const useOverview = () =>
  useQuery({ queryKey: ['racing', 'overview'], queryFn: () => api.get<Overview>('/api/racing/overview'), refetchInterval: 5000 });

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

export const stateTone: Record<RaceState, string> = {
  live: 'bg-red-500 animate-pulse',
  upcoming: 'bg-sky-400',
  replay: 'bg-ink-500',
  cancelled: 'bg-ink-700',
};
export const stateLabel: Record<RaceState, string> = { live: 'Live', upcoming: 'Upcoming', replay: 'Finished', cancelled: 'Cancelled' };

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
/** Value for <input type="datetime-local"> in the browser's own time. */
export function toLocalInput(ms: number | null) {
  if (!ms) return '';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export const trackerName = (t: Tracker | undefined) => (t ? t.label || t.key : '—');
export const trackerFresh = (t: Tracker | undefined) => !!t && t.ageS != null && t.ageS < 60;

/** Trackers to offer in a list: real ones, plus the one already chosen (archive and simulated ones only then). */
export const realTrackers = (all: Tracker[], ...chosen: (number | null | undefined)[]) =>
  all.filter((t) => (t.kind !== 'archive' && t.kind !== 'sim') || chosen.includes(t.id));

/** “12:22”, “1:02:03” or plain seconds → seconds; null when it is not a time. */
export function parseDur(v: string): number | null {
  const p = v.trim().split(':');
  if (!p.length || p.length > 3 || p.some((x) => !/^\d+(\.\d+)?$/.test(x))) return null;
  return p.reduce((s, x) => s * 60 + Number(x), 0);
}
