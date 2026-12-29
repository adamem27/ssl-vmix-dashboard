import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useMeta } from '../App';
import { api } from '../api';
import { Badge, Button, cx, ErrorBox, Field, Loading, useToast } from '../components/ui';
import { GroupHead, Section } from '../components/fold';
import { Help, Icon, Seg, Switch } from '../components/kit';

/** What GET /api/tracking answers (server/src/services/tracking/engine.ts view()). */
interface TrackingConfig {
  enabled: boolean; base: string; event: string; raceId: string; layer: number; clockLayer: number; h2hLayer: number; h2h: [number, number]; staleAfterS: number; delayS: number; boardRefreshS: number;
  pointsByPlace: number[]; doublePoints: boolean; overrides: Record<string, string>; fleetId: string; projRace: number; texts: Record<string, string>; sponsors: string[]; sponsorScale: Record<string, number>;
  marksMark: string; gradLarge: boolean; gradSmall: boolean; overlays: Record<string, number>; bars: Record<string, boolean>; windMode: 'course' | 'auto' | 'manual'; windDir: number; tackUp: number; tackDown: number;
  knockout: boolean; koTitle: string; cutAfter: number; finalist: boolean; koLabels: boolean; medals: boolean;
}
interface GrRace { id: string; name: string; availableTime: string; startTime: string; endTime: string }
interface ClockState { first: number; last: number; virtual: number; shown: number; offset: number; speed: number; playing: boolean }
export interface TrackingView {
  config: TrackingConfig; hasToken: boolean;
  /** the 3D stations on the live feed: how far behind real time each one's picture is */
  stations: { from: string; raceId: number; behindMs: number; replay: boolean; needMs: number }[];
  source: 'live' | 'synthetic' | 'archive' | 'recording'; replay: { kind: string; name: string } | null; clock: ClockState | null;
  now: number; clockOffsetS: number; phase: 'none' | 'before' | 'prestart' | 'racing' | 'finishing' | 'finished';
  race: GrRace | null; races: GrRace[]; dataAgeS: number | null; lastError: string; requests: number;
  marks: { choices: { key: string; name: string; no: number }[]; shown: string; auto: string };
  wind: { mode: TrackingConfig['windMode']; manual: number; auto: number | null; autoAgeS: number | null };
  projRace: { shown: number; auto: number };
  group: string; koTitle: string; mapped: { actorId: string; name: string; nationality: string; team: string }[];
  graphics: { id: string; input: string; label: string; overlay: number; bars: boolean | null; fields: Record<string, string> }[];
  push: { at: number; sent: number; error: string };
  texts: { key: string; dflt: string; label: string }[];
  groups: { id: string; label: string }[]; teams: { code: string; name: string }[];
}
interface Replays {
  archive: { dir: string; event: string; race: string; name: string }[];
  recordings: { dir: string; event: string; race: string; name: string }[];
  scenarios: string[];
}
interface ShowGraphic { id: string; input: string | null; onAir: boolean; overlay: number }

const PHASE: Record<TrackingView['phase'], string> = {
  none: 'No race', before: 'Before the race', prestart: 'Pre-start', racing: 'Racing', finishing: 'Boats finishing', finished: 'Finished',
};
/** Times of the races as people at the event read them: in the event's own time zone, whatever the computer's. */
function useEventTime() {
  const timeZone = useMeta().data?.event.timezone, hm = { timeZone, hour: '2-digit', minute: '2-digit' } as const;
  return {
    t: (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { ...hm, second: '2-digit' }),
    hm: (iso: string) => (iso ? new Date(iso).toLocaleTimeString('en-GB', hm) : ''),
    dayHm: (iso: string) => (iso ? new Date(iso).toLocaleString('en-GB', { ...hm, weekday: 'short' }) : ''),
    day: (at: string | number) => new Date(at).toLocaleDateString('en-CA', { timeZone }),
  };
}

const fmtDur = (s: number) => {
  const a = Math.abs(Math.round(s));
  const h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60), sec = a % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};
const OVERLAYS = [1, 2, 3, 4, 5, 6, 7, 8];
/** The graphics by the moment they are needed, not in the order they were made. */
const GROUPS: [string, string[]][] = [
  ['Start and clock', ['trk_countdown', 'trk_clock']],
  ['During the race', ['trk_leader', 'trk_names', 'trk_progress', 'trk_h2h', 'trk_stats', 'trk_chart']],
  ['At the marks', ['trk_marks', 'trk_marks_points']],
  ['Projected points', ['trk_points', 'trk_projected', 'trk_points_q']],
  ['Results', ['trk_finish', 'trk_results']],
];
const groupsOf = (all: TrackingView['graphics']) => {
  const known = new Set(GROUPS.flatMap(([, ids]) => ids));
  return [...GROUPS.map(([name, ids]) => [name, ids.flatMap((id) => all.filter((g) => g.id === id))] as const), ['Other', all.filter((g) => !known.has(g.id))] as const].filter(([, list]) => list.length);
};
export type Save = (p: Partial<TrackingConfig>) => void;

/** The tracking settings and state (GET /api/tracking, every second) and a save that shows at once: TRACKING GFX and
 * the race control beside the tracking map share them. */
export function useTrackingView() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['tracking'], queryFn: () => api.get<TrackingView>('/api/tracking'), refetchInterval: 1000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ['tracking'] });
  const save: Save = async (patch) => {
    // the change shows at once (a poll already on its way would bring the old settings back: dropped), the next
    // poll brings the server's answer
    await qc.cancelQueries({ queryKey: ['tracking'] });
    qc.setQueryData<TrackingView>(['tracking'], (old) => (old ? { ...old, config: { ...old.config, ...patch } } : old));
    try { await api.put('/api/tracking/config', patch); refresh(); } catch (e) { toast.error(e); refresh(); }
  };
  return { q, save, refresh };
}

/**
 * TRACKING GFX: one panel to run the tracking graphics: race, vMix overlays, delay, graphics IN/OUT; the rest in tabs.
 * What changes during a race (wind, the boats' angles, split and finish times, boats out and penalties) is run from the
 * race control beside the tracking map (Adam, 11 Dec).
 */
export function TrackingPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { q, save, refresh } = useTrackingView();
  const show = useQuery({ queryKey: ['show-tracking'], queryFn: () => api.get<{ graphics: ShowGraphic[]; vmix: { ok: boolean } }>('/api/show'), refetchInterval: 2000 });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const v = q.data;
  const onAir = new Map((show.data?.graphics ?? []).filter((g) => g.id.startsWith('trk_')).map((g) => [g.id, g]));

  const air = [...onAir.values()].filter((g) => g.onAir).length;
  const act = async (a: string) => { try { await api.post(`/api/show/do?a=${encodeURIComponent(a)}`); } catch (e) { toast.error(e); } finally { show.refetch(); } };

  return (
    <div className="space-y-4">
      {v.replay && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border-2 border-amber-500 bg-amber-950/60 px-4 py-3 text-amber-100">
          <span className="text-lg font-black tracking-wide">TEST: REPLAY</span>
          <span className="text-sm">The graphics show <b>{v.replay.kind}</b> data ({v.replay.name}), not the live race.</span>
          <Button size="sm" className="ml-auto" onClick={async () => { await api.post('/api/tracking/replay', { kind: 'live' }); refresh(); }}>Back to live</Button>
        </div>
      )}

      <TopBar v={v} save={save} vmixOk={show.data?.vmix.ok} />

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-4">
          <Section id="trk:graphics" title="Graphics" icon="live" keep={<span className={cx('rounded-md px-2 py-1 text-xs font-semibold', air ? 'tally' : 'bg-ink-800 text-ink-400')}>{air ? `${air} on air` : 'Nothing on air'}</span>}>
            <div className="space-y-4">
              {groupsOf(v.graphics).map(([name, list]) => (
                <div key={name} className="space-y-2">
                  <GroupHead>{name}</GroupHead>
                  <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-2 2xl:grid-cols-3">
                    {list.map((g) => (
                      <GraphicTile key={g.id} g={g} show={onAir.get(g.id)} onToggle={() => act(`show:${g.id}`)}
                        // full names ⇄ codes + distances (comes in with the names when it is not on air)
                        onFlip={g.id === 'trk_names' ? () => act('trknames:flip') : undefined}>
                        {g.id === 'trk_marks' ? <MarkPick v={v} save={save} /> : g.id === 'trk_h2h' ? <PlacesPick v={v} save={save} /> : g.id === 'trk_projected' ? <GroupRacePick v={v} save={save} /> : null}
                      </GraphicTile>
                    ))}
                  </div>
                </div>
              ))}
              <OnBoards v={v} save={save} act={async (a) => { await act(a); refresh(); }} />
            </div>
          </Section>
        </div>
        <div className="min-w-0 space-y-3">
          <RaceSection v={v} save={save} onRefresh={async () => {
            try { const r = await api.post<TrackingView>('/api/tracking/refresh'); qc.setQueryData(['tracking'], r); toast.ok('Race times read again'); } catch (e) { toast.error(e); }
          }} />
          <RaceKind v={v} save={save} />
          <RaceControlLink v={v} />
          <DelaySection v={v} save={save} />
          <GroupHead>Set once per event</GroupHead>
          <EventSections v={v} save={save} refresh={refresh} />
        </div>
      </div>
    </div>
  );
}

/** Where the race is run from now: the tracking map's race control (wind, angles, times, boats out, penalties). */
function RaceControlLink({ v }: { v: TrackingView }) {
  const w = v.wind;
  const used = w.mode === 'manual' ? w.manual : w.mode === 'auto' ? w.auto : null;
  return (
    <Link to="/vmix/tracking-map" className="card flex items-center gap-3 px-3 py-2.5 hover:border-accent-500/60" title="Wind and laylines, finish and split times, boats out of the race and penalties are set beside the tracking map">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent-500/15 text-accent-300"><Icon name="wind" /></span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-ink-50">Wind, times, penalties</span>
        <span className="block truncate text-[13px] text-ink-400">Wind {used == null ? 'along the course' : `${used}° ${compass(used)}`} · {w.mode === 'manual' ? 'by hand' : w.mode}</span></span>
      <span className="flex items-center gap-1 whitespace-nowrap text-[13px] font-medium text-accent-300">Tracking map<Icon name="chevron" size={14} /></span>
    </Link>
  );
}

/** The race on the graphics with its clock, the health of the chain (positions, dashboard, vMix) and the one big ON/OFF. */
function TopBar({ v, save, vmixOk }: { v: TrackingView; save: Save; vmixOk?: boolean }) {
  const stale = v.dataAgeS !== null && v.dataAgeS > v.config.staleAfterS;
  const pushAgo = v.push.at ? Math.max(0, Math.round((Date.now() - v.push.at) / 1000)) : null;
  const on = v.config.enabled;
  const own = /^\s*own\s*$/i.test(v.config.base), from = own ? 'Trackers' : 'GeoRacing';
  const geo = v.source !== 'live' ? { tone: 'warn' as const, text: `Test data (${v.source})` }
    : !own && !v.hasToken ? { tone: 'error' as const, text: 'No GeoRacing token' }
    : v.lastError ? { tone: 'error' as const, text: `${from}: ${v.lastError.slice(0, 50)}` }
    : v.dataAgeS === null ? { tone: 'neutral' as const, text: `${from}: no positions yet` }
    : { tone: stale ? 'error' as const : 'ok' as const, text: `${from} ${Math.round(v.dataAgeS)} s` };
  const vm = !on ? { tone: 'neutral' as const, text: 'vMix: not written' }
    : v.push.error || vmixOk === false ? { tone: 'error' as const, text: vmixOk === false || /not answer|ECONNREFUSED|fetch failed/i.test(v.push.error) ? 'vMix: not answering' : `vMix: ${v.push.error.slice(0, 60)}`, title: v.push.error }
    : { tone: 'ok' as const, text: pushAgo !== null ? `vMix: sent ${pushAgo} s ago` : 'vMix: waiting' };
  const time = useEventTime(), r = v.race, startMs = r ? Date.parse(r.startTime) : NaN, toStart = (startMs - v.now) / 1000;
  return (
    <div className="card flex flex-wrap items-stretch gap-x-6 gap-y-3 p-3">
      <h1 className="sr-only">Tracking GFX</h1>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 pl-2">
        <div className="flex flex-wrap items-baseline gap-x-3"><span className="text-2xl font-semibold text-ink-50">{r?.name ?? 'No race'}</span><span className="text-sm text-ink-400">{v.config.raceId ? 'picked by hand' : 'automatic'}{v.group && <> · {v.group}</>}{r && <> · start {time.t(startMs)}</>}</span></div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-300">
          <Dot tone={geo.tone} />{geo.text}<Icon name="chevron" size={13} className="text-ink-600" />
          <Dot tone={vm.tone} /><span title={'title' in vm ? vm.title : undefined}>{vm.text}</span>
          {v.clockOffsetS !== 0 && <Badge tone="warn" title="GeoRacing plays an old race again with its own timestamps">fake live</Badge>}
        </div>
      </div>
      {r && Number.isFinite(toStart) && (
        <div className="flex min-w-44 flex-col items-center justify-center rounded-lg bg-ink-950 px-5 py-2">
          <span className={cx('font-mono text-3xl font-bold leading-none tabular-nums', toStart > 0 ? 'text-amber-300' : 'text-emerald-300')}>{toStart > 0 ? `−${fmtDur(toStart)}` : fmtDur(-toStart)}</span>
          <span className="mt-1.5 text-xs text-ink-400">{toStart > 0 ? 'to the start' : PHASE[v.phase]}</span>
        </div>
      )}
      <button onClick={() => save({ enabled: !on })} role="switch" aria-checked={on}
        className={cx('flex min-w-56 items-center gap-3 rounded-lg border-2 px-4 py-3 text-left transition-colors', on ? 'border-emerald-500/70 bg-emerald-500/10 hover:bg-emerald-500/20' : 'border-ink-600 bg-ink-950 hover:border-ink-500')}
        title={on ? 'Click to stop writing to vMix' : 'Click to start writing to vMix'}>
        <span className={cx('relative h-7 w-12 shrink-0 rounded-full transition', on ? 'bg-emerald-500' : 'bg-ink-700')}><span className={cx('absolute top-1 h-5 w-5 rounded-full bg-white transition-all', on ? 'left-6' : 'left-1')} /></span>
        <span><span className={cx('block text-base font-bold leading-tight', on ? 'text-emerald-300' : 'text-ink-200')}>{on ? 'Live to vMix' : 'Off'}</span><span className="block text-xs text-ink-400">{on ? 'data written every second' : 'nothing is sent to vMix'}</span></span>
      </button>
    </div>
  );
}

function Dot({ tone }: { tone: 'ok' | 'warn' | 'error' | 'neutral' }) {
  return <span className={cx('led', tone === 'ok' && 'ok', tone === 'warn' && 'warn', tone === 'error' && 'bad')} />;
}

/** Which race is on the graphics: automatic, or one of the day's picked by hand. */
function RaceSection({ v, save, onRefresh }: { v: TrackingView; save: Save; onRefresh: () => void }) {
  const [all, setAll] = useState(false);
  const time = useEventTime(), { day } = time;
  const c = v.config;
  const r = v.race;
  // the day of the race on air (or today): other days only on request
  const refDay = r ? day(r.startTime) : day(v.now);
  const races = [...v.races].sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const shown = all ? races : races.filter((x) => day(x.startTime) === refDay);
  const state = (x: GrRace) => {
    const st = Date.parse(x.startTime), en = Date.parse(x.endTime);
    if (x.id === r?.id) return { tone: 'ok' as const, text: v.phase === 'racing' ? 'on now' : PHASE[v.phase] };
    if (v.now > en) return { tone: 'neutral' as const, text: 'done' };
    if (v.now >= st) return { tone: 'info' as const, text: 'running' };
    return { tone: 'neutral' as const, text: `in ${fmtDur((st - v.now) / 1000)}` };
  };
  return (
    <Section id="trk:race" title="Race" icon="races" body="p-3" sum={c.raceId ? `${r?.name ?? ''} · by hand` : 'automatic'} right={<Button size="sm" variant="ghost" onClick={onRefresh} title="Read the start times now (they are also read every 5 s)">Refresh times</Button>}>
      <div className="grid grid-cols-1 gap-0.5" role="radiogroup" aria-label="Race">
        <RaceRow selected={!c.raceId} onClick={() => save({ raceId: '' })} title="Automatic"
          sub={'the race now, then the next from 10 min before'} />
        {shown.map((x) => {
          const st = state(x);
          return <RaceRow key={x.id} selected={c.raceId === x.id} onClick={() => save({ raceId: x.id })} title={x.name}
            sub={`${all ? time.dayHm(x.startTime) : time.hm(x.startTime)}`} badge={<Badge tone={st.tone}>{st.text}</Badge>} />;
        })}
        {races.length > shown.length || all ? (
          <button className="justify-self-start text-xs font-semibold text-ink-400 underline" onClick={() => setAll(!all)}>
            {all ? 'Only this day' : `All days (${races.length} races)`}
          </button>
        ) : null}
      </div>

    </Section>
  );
}

/** Text that is saved when the field is left or on Enter. */
function TextRow({ label, value, placeholder, maxLength, onSave }: { label: string; value: string; placeholder?: string; maxLength?: number; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Field label={label}>
      <input className="input" value={text} placeholder={placeholder} maxLength={maxLength} onChange={(e) => setText(e.target.value)} onBlur={() => text.trim() !== value && onSave(text.trim())}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
    </Field>
  );
}

/**
 * What kind of race it is. Knockout (semifinals: one race per group, the top places go on, no points): the boards'
 * header shows the race's title alone, the result GRAND FINAL / PETIT FINAL in place of points.
 */
function RaceKind({ v, save }: { v: TrackingView; save: Save }) {
  const c = v.config;
  return (
    <Section id="trk:kind" title="Points and group" icon="results" body="space-y-3 p-3" open={false} sum={[c.fleetId ? v.group : 'group automatic', c.doublePoints && 'double points', c.knockout && 'knockout'].filter(Boolean).join(' · ')}>
      <Field label="Group" hint="Its teams are on the boards before the start and in the projected points.">
        <select className="input" value={c.fleetId} onChange={(e) => save({ fleetId: e.target.value })}>
          <option value="">Automatic{v.group && !c.fleetId ? ` (${v.group})` : ''}</option>
          {v.groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
        </select>
      </Field>
      <Switch on={c.doublePoints} onChange={(x) => save({ doublePoints: x })} tone="amber" hint={c.doublePoints && c.pointsByPlace.length ? c.pointsByPlace.map((p) => p * 2).join(', ') : undefined}>Double points</Switch>
      <Switch on={c.knockout} onChange={(x) => save({ knockout: x })} hint="Semifinal: no race number and no points on the boards">Knockout race</Switch>
      {c.knockout && (
        <div className="space-y-3 border-l-2 border-accent-500/50 pl-3">
          <Switch on={c.koLabels} onChange={(x) => save({ koLabels: x })} hint="On the race result. Off in the finals.">GRAND FINAL / PETIT FINAL</Switch>
          <TextRow label="Title on the boards (empty: from the group)" value={c.koTitle} placeholder={v.koTitle || 'SEMIFINAL A'} maxLength={40} onSave={(t) => save({ koTitle: t })} />
        </div>
      )}
    </Section>
  );
}

/** What comes and goes on the boards while they are on air: the cut line, the FINALIST tabs, the medals. */
function OnBoards({ v, save, act }: { v: TrackingView; save: Save; act: (a: string) => void }) {
  const c = v.config;
  const key = (on: boolean, a: string, name: string, sub: string) => (
    <button type="button" aria-pressed={on} onClick={() => act(a)} className={cx('flex items-center gap-3 rounded-lg border p-2.5 text-left transition-colors', on ? 'border-red-500 bg-red-500/10' : 'border-ink-700 bg-ink-850 hover:border-ink-600')}>
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-ink-50">{name}</span><span className="block truncate text-xs text-ink-400">{sub}</span></span>
      <span className={cx('grid h-9 w-16 place-items-center rounded-md text-sm font-bold', on ? 'tally' : 'border border-ink-600 bg-ink-800 text-ink-100')}>{on ? 'OUT' : 'IN'}</span>
    </button>
  );
  return (
    <div className="space-y-2">
      <GroupHead>On top of the boards</GroupHead>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-3">
        <div className="rounded-lg border border-ink-700 bg-ink-850 p-2.5" title="It flashes as the board comes in and goes out">
          <div className="mb-1.5 text-sm font-semibold text-ink-50">White line under place</div>
          <div className="flex gap-1.5" role="radiogroup" aria-label="White line under place">{[0, 1, 2, 3].map((n) => <Seg key={n} wide on={c.cutAfter === n} onClick={() => save({ cutAfter: n })}>{n || 'Off'}</Seg>)}</div>
        </div>
        {key(c.finalist, 'trkfinal:flip', 'FINALIST label', `places 1–${c.cutAfter || 2}`)}
        {key(c.medals, 'trkmedal:flip', 'Medals', 'gold, silver, bronze for the first three home')}
      </div>
    </div>
  );
}

/** Head to head: the two places compared. */
function PlacesPick({ v, save }: { v: TrackingView; save: Save }) {
  const [a, b] = v.config.h2h;
  const pick = (n: number, other: (n: number) => [number, number], label: string) => (
    <select aria-label={label} className="h-8 rounded-md border border-ink-700 bg-ink-900 px-1 text-[13px] font-semibold" value={n} onChange={(e) => save({ h2h: other(Number(e.target.value)) })}>{[1, 2, 3, 4, 5, 6, 7, 8].map((x) => <option key={x} value={x}>{x}.</option>)}</select>
  );
  return (
    <div className="flex flex-wrap items-center gap-1 border-t border-ink-800 px-2.5 py-2">
      {([[1, 2], [2, 3], [3, 4], [1, 4]] as [number, number][]).map((p) => <Seg key={p.join()} on={a === p[0] && b === p[1]} onClick={() => save({ h2h: p })}>{p[0]} v {p[1]}</Seg>)}
      <span className="ml-auto flex items-center gap-1 text-xs text-ink-500">{pick(a, (n) => [n, b], 'First place')}v{pick(b, (n) => [a, n], 'Second place')}</span>
    </div>
  );
}

/** Group projected: which race of the group it counts. */
function GroupRacePick({ v, save }: { v: TrackingView; save: Save }) {
  return (
    <div className="border-t border-ink-800 px-2.5 py-2">
      <select aria-label="Race of the group" className="input !py-1.5 !text-[13px]" value={v.config.projRace ?? 0} onChange={(e) => save({ projRace: Number(e.target.value) })}>
        <option value={0}>Race of the group: automatic ({v.projRace?.auto ?? 1})</option>
        {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>Race {n}{n > 1 ? ` (races 1–${n - 1} from Results)` : ''}</option>)}
      </select>
    </div>
  );
}

function RaceRow({ selected, onClick, title, sub, badge }: { selected: boolean; onClick: () => void; title: string; sub: string; badge?: React.ReactNode }) {
  return (
    <button role="radio" aria-checked={selected} onClick={onClick} title={sub}
      className={cx('flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-1 text-left transition-colors', selected ? 'bg-accent-500/15' : 'hover:bg-ink-800')}>
      <span className={cx('h-4 w-4 shrink-0 rounded-full border-2', selected ? 'border-accent-500 bg-accent-500 shadow-[inset_0_0_0_3px_rgb(var(--ink-900))]' : 'border-ink-600')} />
      <span className={cx('shrink-0 text-sm font-medium', selected ? 'text-ink-50' : 'text-ink-200')}>{title}</span>
      <span className="min-w-0 flex-1 truncate text-[13px] text-ink-500">{sub}</span>
      {badge}
    </button>
  );
}

/** Whether the 3D picture shows the same moment as the graphics; if not, what to do about it. */
function Stations({ v, save }: { v: TrackingView; save: Save }) {
  const air = v.config.delayS, s1 = (ms: number) => (ms / 1000).toFixed(1);
  if (v.source !== 'live' || !v.stations.length) return null;
  const need = Math.ceil((Math.max(...v.stations.map((s) => s.needMs)) + 500) / 500) / 2, short = v.stations.some((s) => s.needMs > air * 1000 + 100);
  return (
    <div className="space-y-2 rounded-md border border-ink-800 bg-ink-950/50 px-3 py-2 text-sm">
      {v.stations.map((s, i) => {
        const same = Math.abs(s.behindMs - air * 1000) < 500;
        return (
          <div key={i} className="flex items-center gap-2">
            <span className={cx('h-2 w-2 shrink-0 rounded-full', s.replay ? 'bg-sky-400' : same ? 'bg-emerald-400' : 'bg-amber-400')} />
            <span className="text-ink-200">3D{v.stations.length > 1 && ` (${s.from})`}: {s.replay ? 'playing a replay, the graphics stay live' : same ? `same moment as the graphics, ${s1(s.behindMs)} s behind` : `${s1(s.behindMs)} s behind, the graphics ${air.toFixed(1)} s`}</span>
          </div>
        );
      })}
      {short && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-xs text-amber-300">The 3D needs at least {need} s with these trackers.</span>
          <Button size="sm" variant="primary" onClick={() => save({ delayS: need })}>Set {need} s</Button>
        </div>
      )}
      {!short && v.stations.some((s) => !s.replay && Math.abs(s.behindMs - air * 1000) >= 500) && <p className="text-xs text-ink-500">It takes up to half a minute to follow a change. If it stays apart, switch on “Same delay as the graphics” in the 3D app’s Setup.</p>}
    </div>
  );
}

/** One moment of the race for the graphics, the 3D and the cameras. */
function DelaySection({ v, save }: { v: TrackingView; save: Save }) {
  const c = v.config, apart = v.source === 'live' && v.stations.some((s) => !s.replay && Math.abs(s.behindMs - c.delayS * 1000) >= 500);
  return (
    <Section id="trk:delay" title="Delay and 3D" icon="clock" body="space-y-4 p-3" warn={apart} sum={`${c.delayS} s${v.source === 'live' && v.stations.length ? (apart ? ' · 3D shows another moment' : ' · 3D in step') : ''}`}>
      <Stepper label="Data delay" unit="s" value={c.delayS} min={0} max={30} step={0.5} presets={[0, 2, 4, 7]}
        hint="Holds the graphics and the 3D picture back to one moment of the race. Delay the cameras in vMix by as much. With GeoRacing, itself ~6 s behind, usually 0."
        onChange={(n) => save({ delayS: n })} />
      <Stations v={v} save={save} />
      <Stepper label="Board refresh" unit="s" value={c.boardRefreshS} min={1} max={10} step={0.5} presets={[1, 2, 3]}
        hint="How often places and distances on the boards may change." onChange={(n) => save({ boardRefreshS: n })} />
    </Section>
  );
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = (d: number) => COMPASS[Math.round((((d % 360) + 360) % 360) / 22.5) % 16];

/** The wind the boards measure distances on: worked out from the boats (refreshed every second), set by hand, or none. */
export function WindCard({ v, save }: { v: TrackingView; save: Save }) {
  const w = v.wind;
  const used = w.mode === 'manual' ? w.manual : w.mode === 'auto' ? w.auto : null;
  const setDir = (d: number) => save({ windDir: ((Math.round(d) % 360) + 360) % 360 });
  const autoText = w.auto === null ? 'no reading yet: needs boats racing upwind or downwind'
    : `from the boats${w.autoAgeS !== null ? (w.autoAgeS <= 2 ? ' · now' : ` · read ${w.autoAgeS} s ago`) : ''}`;
  return (
    <section className="space-y-3 card p-4">
      <div className="flex items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold text-ink-50">Wind</h2>
        <span className="text-xs text-ink-500">distance to leader measured on it</span>
      </div>
      <div className="flex items-center gap-4">
        <svg viewBox="-50 -50 100 100" className="h-20 w-20 shrink-0" aria-hidden>
          <circle r="46" className="fill-ink-950 stroke-ink-700" strokeWidth="2" />
          {['N', 'E', 'S', 'W'].map((t, i) => (
            <text key={t} x={[0, 36, 0, -36][i]} y={[-32, 4, 40, 4][i]} textAnchor="middle" className="fill-ink-500 text-[11px] font-bold">{t}</text>
          ))}
          {w.mode !== 'auto' && w.auto !== null && (
            // the boats' wind (AUTO) as a faint arrow beside the one used, to compare
            <g transform={`rotate(${w.auto + 180})`} opacity={0.75}>
              <line x1="0" y1="24" x2="0" y2="-14" className="stroke-amber-400" strokeWidth="3" strokeDasharray="5 4" strokeLinecap="round" />
              <path d="M0 -26 L-7 -13 L7 -13 Z" className="fill-amber-400" />
            </g>
          )}
          {used !== null && (
            // the arrow blows the way the wind does: from `used` across the dial
            <g transform={`rotate(${used + 180})`}>
              <line x1="0" y1="24" x2="0" y2="-14" className="stroke-sky-400" strokeWidth="5" strokeLinecap="round" />
              <path d="M0 -26 L-9 -10 L9 -10 Z" className="fill-sky-400" />
            </g>
          )}
        </svg>
        <div className="min-w-0">
          {used !== null
            ? <div className="font-mono text-3xl font-black tabular-nums text-ink-50">{used}° <span className="text-xl text-ink-300">{compass(used)}</span></div>
            : <div className="text-lg font-bold text-ink-300">{w.mode === 'course' ? 'Course axis' : 'Course axis for now'}</div>}
          <div className="text-xs text-ink-400">
            {w.mode === 'auto' ? autoText : w.mode === 'manual' ? 'set by hand' : 'wind not used, mark to mark'}
          </div>
          {w.mode !== 'auto' && (
            // AUTO's reading, kept up to date while the wind is set by hand (or not used), to compare
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm">
              <span className="text-xs font-bold  text-amber-400">Auto</span>
              {w.auto === null ? <span className="text-xs text-ink-400">no reading yet: needs boats racing upwind or downwind</span> : (<>
                <span className="font-mono font-bold tabular-nums text-amber-300">{w.auto}° {compass(w.auto)}</span>
                {w.mode === 'manual' && <span className="font-mono text-xs tabular-nums text-ink-300">{(() => { const d = ((w.auto - w.manual + 540) % 360) - 180; return d === 0 ? 'same as by hand' : `${d > 0 ? '+' : '−'}${Math.abs(d)}° from by hand`; })()}</span>}
                <span className="text-xs text-ink-500">{w.autoAgeS !== null ? (w.autoAgeS <= 2 ? 'now' : `read ${w.autoAgeS} s ago`) : ''}</span>
              </>)}
            </div>
          )}
        </div>
      </div>
      <div className="flex gap-1" role="radiogroup" aria-label="Wind">
        <Seg wide on={w.mode === 'auto'} onClick={() => save({ windMode: 'auto' })}>AUTO</Seg>
        <Seg wide on={w.mode === 'manual'} onClick={() => save({ windMode: 'manual', ...(w.mode !== 'manual' && w.auto !== null ? { windDir: w.auto } : {}) })}>BY HAND</Seg>
        <Seg wide on={w.mode === 'course'} onClick={() => save({ windMode: 'course' })}>COURSE</Seg>
      </div>
      {w.mode === 'manual' && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button className="h-9 rounded-md border border-ink-700 bg-ink-950 px-2 text-sm font-bold text-ink-200 hover:border-ink-500" onClick={() => setDir(w.manual - 5)}>−5°</button>
          <input type="number" min={0} max={359} className="h-9 w-20 rounded-md border border-ink-700 bg-ink-950 text-center font-mono text-base font-bold tabular-nums"
            value={w.manual} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) setDir(n); }} aria-label="Wind from, degrees" />
          <button className="h-9 rounded-md border border-ink-700 bg-ink-950 px-2 text-sm font-bold text-ink-200 hover:border-ink-500" onClick={() => setDir(w.manual + 5)}>+5°</button>
          {w.auto !== null && <Button size="sm" className="ml-auto" onClick={() => setDir(w.auto!)}>Take {w.auto}° from the boats</Button>}
        </div>
      )}
      <TackAngleRow v={v} save={save} />
      <Help title="How the wind is used"><p>Where the wind blows from. AUTO reads it from the boats' courses ({v.config.tackUp ?? 42}° either side of the wind upwind, {180 - (v.config.tackDown ?? 35)}° to it downwind) and follows shifts over ~10 s. Upwind and downwind legs then count progress straight into or away from the wind, so a shift puts the boat on the lifted side ahead. COURSE measures mark to mark.</p></Help>
    </section>
  );
}

/**
 * The boats' angles to the wind (Adam, 11 Dec): upwind off the wind, downwind off dead downwind. Used by AUTO wind and
 * by the leader's distance to the mark on its tacks / gybes.
 */
function TackAngleRow({ v, save }: { v: TrackingView; save: Save }) {
  const row = (key: 'tackUp' | 'tackDown', label: string, min: number, max: number, def: number, note: string) => {
    const val = v.config[key] ?? def;
    const set = (n: number) => save({ [key]: Math.max(min, Math.min(max, Math.round(n))) } as Partial<TrackingConfig>);
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="w-28 text-xs font-bold  text-ink-300">{label}</span>
        <button className="h-8 rounded-md border border-ink-700 bg-ink-950 px-2 text-sm font-bold text-ink-200 hover:border-ink-500" onClick={() => set(val - 1)} aria-label={`${label} −1°`}>−1°</button>
        <input type="number" min={min} max={max} className="h-8 w-16 rounded-md border border-ink-700 bg-ink-950 text-center font-mono text-sm font-bold tabular-nums"
          value={val} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= min && n <= max) set(n); }} aria-label={`${label}, degrees`} />
        <button className="h-8 rounded-md border border-ink-700 bg-ink-950 px-2 text-sm font-bold text-ink-200 hover:border-ink-500" onClick={() => set(val + 1)} aria-label={`${label} +1°`}>+1°</button>
        {val !== def && <button className="text-xs text-accent-300 hover:underline" onClick={() => set(def)}>back to {def}°</button>}
        <span className="text-xs text-ink-500">{note}</span>
      </div>
    );
  };
  const up = v.config.tackUp ?? 42, down = v.config.tackDown ?? 35;
  return (
    <div className="space-y-1.5 rounded-lg border border-ink-800 bg-ink-950/40 p-2">
      {row('tackUp', 'Upwind', 25, 60, 42, `off the wind each tack · tacking angle ${up * 2}°`)}
      {row('tackDown', 'Downwind', 15, 60, 35, `off dead downwind each gybe · ${180 - down}° to the wind`)}
      <Help title="What the angles change"><p>Larger angle = the laylines open WIDER (the boats sail further off the wind axis) and the distance to the mark on the tacks / gybes grows (in the middle of the leg {(1 / Math.cos((up * Math.PI) / 180)).toFixed(2)}× the straight line upwind, {(1 / Math.cos((down * Math.PI) / 180)).toFixed(2)}× downwind now). Smaller angle = narrower laylines, nearer the straight line. AUTO wind reads afresh after a change.</p></Help>
    </div>
  );
}

/** GET /api/tracking/corrections (server/src/services/tracking/corrections.ts) */
interface CorrectionRow { key: string; code: string; name: string; rank: number; raceS: number | null; gapS: number | null; offsetS: number; set?: boolean }
interface CorrectionMark { key: string; name: string; manual: boolean; rows: CorrectionRow[]; missing?: { key: string; code: string; name: string }[] }
interface Corrections { raceId: string; raceName: string; marks: CorrectionMark[] }

const fmtRace = (s: number | null) => {
  if (s == null) return '—';
  const t = Math.max(0, s), m = Math.floor(t / 60), sec = t - m * 60;
  return `${m}:${sec.toFixed(1).padStart(4, '0')}`;
};
/** A race time typed in: m:ss, m:ss.s, h:mm:ss or seconds; null = not one. */
const parseRace = (t: string): number | null => {
  const p = t.trim().replace(',', '.').split(':');
  if (!p[0] || p.length > 3 || p.some((x) => !/^\d+(\.\d+)?$/.test(x))) return null;
  return p.reduce((a, x) => a * 60 + Number(x), 0);
};

/** Set a boat's time at a mark by hand (Adam, 11 Dec): the race clock now, the first's or the last's time there, or typed. */
function SetTime({ code, busy, hasOthers, onSet }: { code: string; busy: boolean; hasOthers: boolean; onSet: (how: 'now' | 'first' | 'last' | 'time', seconds?: number) => void }) {
  const [t, setT] = useState('');
  const sec = parseRace(t);
  const b = 'h-8 rounded-md border border-ink-700 bg-ink-950 px-2 text-xs font-bold text-ink-200 hover:border-ink-500 disabled:opacity-30';
  return (
    <span className="flex flex-wrap items-center gap-1">
      <button className={b} disabled={busy} onClick={() => onSet('now')} title={`${code}: the race clock now`}>NOW</button>
      <button className={b} disabled={busy || !hasOthers} onClick={() => onSet('first')} title={`${code}: the same time as the first boat here`}>= FIRST</button>
      <button className={b} disabled={busy || !hasOthers} onClick={() => onSet('last')} title={`${code}: the same time as the last boat here`}>= LAST</button>
      <input className={cx('h-8 w-20 rounded-md border bg-ink-950 px-1 text-center font-mono text-xs tabular-nums', t && sec == null ? 'border-red-500' : 'border-ink-700')} placeholder="m:ss.s"
        value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && sec != null) { onSet('time', sec); setT(''); } }} aria-label={`${code} race time`} />
      <button className={b} disabled={busy || sec == null} onClick={() => { if (sec != null) { onSet('time', sec); setT(''); } }}>SET</button>
    </span>
  );
}

const fmtOff = (s: number) => `${s > 0 ? '+' : '−'}${Math.abs(s).toFixed(Math.abs(s) % 1 ? 1 : 0)} s`;

/**
 * Split and finish times put right by hand (Adam, 9 Dec: the tracking often sees two boats cross the other way round).
 * AUTO: GeoRacing's times. BY HAND: GeoRacing's times with the changes made here, new boats still coming in by themselves.
 * ▲ ▼ swap a boat with its neighbour (they swap times), −1 s / +1 s move one boat's time. Every graphic follows within a
 * second.
 */
type BoatStatusView = {  own?: boolean; raceId: string; raceName: string; codes: { code: string; label: string }[]; boats: { actorId: string; name: string; code: string; status: string; penalty: number }[] };

/** Boats out of the race (DNF, RET, OCS…): last on every board, the code instead of the distance, no points. */
export function StatusCard() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['tracking-status'], queryFn: () => api.get<BoatStatusView>('/api/tracking/status'), refetchInterval: 2000 });
  const [busy, setBusy] = useState(false);
  const set = async (boat: string, status: string) => {
    if (busy) return;
    setBusy(true);
    try { qc.setQueryData(['tracking-status'], await api.post<BoatStatusView>('/api/tracking/status', { boat, status })); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const setPenalty = async (boat: string, points: number) => {
    if (busy) return;
    setBusy(true);
    try { qc.setQueryData(['tracking-status'], await api.post<BoatStatusView>('/api/tracking/penalty', { boat, points })); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const v = q.data, own = !!v?.own;
  return (
    <section className="space-y-3 card p-4">
      <div className="flex items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold text-ink-50">Boat out of the race · penalty</h2>
        <span className="text-xs text-ink-500">DNF, RET, OCS… instead of the distance</span>
      </div>
      {!v?.raceId ? <div className="text-sm text-ink-400">No race picked.</div> : !v.boats.length ? <div className="text-sm text-ink-400">No boats in this race yet.</div> : (
        <ul className="space-y-1">
          {v.boats.map((b) => (
            <li key={b.actorId} className={cx('flex items-center gap-2 rounded-lg border px-2 py-1.5', b.status ? 'border-red-600/60 bg-red-950/30' : b.penalty ? 'border-amber-600/60 bg-amber-950/20' : 'border-ink-800 bg-ink-950/60')}>
              <span className="w-10 shrink-0 font-bold text-ink-50">{b.code}</span>
              <span className="hidden min-w-0 flex-1 truncate text-sm text-ink-400 xl:block">{b.name}</span>
              <select className="h-9 min-w-0 shrink rounded-md border border-ink-700 bg-ink-950 px-2 text-sm font-bold text-ink-100" value={b.status} disabled={busy}
                aria-label={`${b.code} status`} onChange={(e) => set(b.actorId, e.target.value)}>
                <option value="">Racing</option>
                {v.codes.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.label}</option>)}
              </select>
              <select className={cx('h-9 !w-28 shrink-0 rounded-md border bg-ink-950 px-2 text-sm font-bold', b.penalty ? 'border-amber-500 text-amber-300' : 'border-ink-700 text-ink-100')} value={b.penalty} disabled={busy}
                aria-label={`${b.code} penalty`} title="Points off this boat's score in this race (late declaration −1…)" onChange={(e) => setPenalty(b.actorId, Number(e.target.value))}>
                {[0, -1, -2, -3, -4, -5].map((p) => <option key={p} value={p}>{p ? `${p} pt` : 'No penalty'}</option>)}
              </select>
            </li>
          ))}
        </ul>
      )}
      <div className="text-xs text-ink-500">
        A boat out of the race goes last on every board with its code instead of the distance or time, and gets 0 points in group projected and on result + points (the boats behind it move up a place). Racing puts it back.
        A penalty (late declaration −1…) counts only in this race and only once it is under way: it is taken off the team's points for the race in group projected, + points, timing + points and result + points. {own ? 'Races of this dashboard: the results take both by themselves when they are sent.' : 'In Results type the race\'s points less the penalty.'}
      </div>
    </section>
  );
}

export function TimesCard() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['tracking-corrections'], queryFn: () => api.get<Corrections>('/api/tracking/corrections'), refetchInterval: 1000 });
  const [pick, setPick] = useState('finish');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState('');
  const marks = q.data?.marks ?? [];
  const m = marks.find((x) => x.key === pick) ?? marks[0];
  const act = async (body: object) => {
    if (busy) return;
    setBusy(true);
    try { qc.setQueryData(['tracking-corrections'], await api.post<Corrections>('/api/tracking/corrections', body)); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const btn = 'h-9 min-w-9 rounded-md border border-ink-700 bg-ink-950 px-2 text-sm font-bold text-ink-200 hover:border-ink-500 disabled:opacity-30';
  return (
    <section className="space-y-3 card p-4">
      <div className="flex items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold text-ink-50">Finish &amp; split times</h2>
        <span className="text-xs text-ink-500">put the order right, or set a time the tracking missed</span>
      </div>
      {!q.data?.raceId ? <div className="text-sm text-ink-400">No race picked.</div> : (
        <>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Mark">
            {marks.map((x) => (
              <Seg key={x.key} on={x.key === m?.key} onClick={() => setPick(x.key)}>
                {x.name}{x.manual && <span className="ml-1 text-amber-300">●</span>}
              </Seg>
            ))}
          </div>
          {m && (
            <>
              <div className="flex gap-1" role="radiogroup" aria-label="Times">
                <Seg wide on={!m.manual} onClick={() => m.manual && act({ action: 'auto', mark: m.key })}>AUTO</Seg>
                <Seg wide on={m.manual} onClick={() => !m.manual && act({ action: 'manual', mark: m.key })}>BY HAND</Seg>
              </div>
              {!m.rows.length ? <div className="text-sm text-ink-400">{m.key === 'finish' ? 'No boat has finished yet.' : 'No boat at this mark yet.'}</div> : (
                <ol className="space-y-1">
                  {m.rows.map((r, i) => (
                    <li key={r.key} className={cx('flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1.5', r.offsetS ? 'border-amber-600/60 bg-amber-950/30' : 'border-ink-800 bg-ink-950/60')}>
                      <span className="w-6 text-center text-lg font-black tabular-nums text-ink-100">{i + 1}</span>
                      <span className="w-14 font-bold text-ink-50">{r.code}</span>
                      <span className="w-20 font-mono tabular-nums text-ink-200">{fmtRace(r.raceS)}</span>
                      <span className="w-16 font-mono text-sm tabular-nums text-ink-400">{r.gapS == null ? '' : `+${r.gapS.toFixed(1)}`}</span>
                      <span className="w-14 text-xs font-bold tabular-nums text-amber-300">{r.offsetS ? fmtOff(r.offsetS) : ''}</span>
                      {r.set && <span className="rounded bg-amber-500/20 px-1 text-[10px] font-bold uppercase text-amber-300" title="Time set by hand">hand</span>}
                      {m.manual && (
                        <span className="ml-auto flex gap-1">
                          <button className={btn} disabled={busy || i === 0} aria-label={`${r.code} up`} onClick={() => act({ action: 'up', mark: m.key, boat: r.key })}>▲</button>
                          <button className={btn} disabled={busy || i === m.rows.length - 1} aria-label={`${r.code} down`} onClick={() => act({ action: 'down', mark: m.key, boat: r.key })}>▼</button>
                          <button className={btn} disabled={busy} onClick={() => act({ action: 'nudge', mark: m.key, boat: r.key, seconds: -1 })}>−1 s</button>
                          <button className={btn} disabled={busy} onClick={() => act({ action: 'nudge', mark: m.key, boat: r.key, seconds: 1 })}>+1 s</button>
                          <button className={cx(btn, editing === `${m.key}|${r.key}` && 'border-accent-500 text-accent-300')} disabled={busy} title="Set this boat's time" onClick={() => setEditing(editing === `${m.key}|${r.key}` ? '' : `${m.key}|${r.key}`)}>✎</button>
                          {(r.set || r.offsetS !== 0) && <button className={btn} disabled={busy} title="Back to GeoRacing's time" onClick={() => act({ action: 'clear', mark: m.key, boat: r.key })}>✕</button>}
                        </span>
                      )}
                      {m.manual && editing === `${m.key}|${r.key}` && (
                        <div className="basis-full pl-8">
                          <SetTime code={r.code} busy={busy} hasOthers={m.rows.length > 1} onSet={(how, seconds) => { void act({ action: 'set', mark: m.key, boat: r.key, how, seconds }); setEditing(''); }} />
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )}
              {!!m.missing?.length && (
                // boats with no time here: the tracker missed them, or they are still to come (Adam, 11 Dec)
                <div className="space-y-1">
                  <div className="text-xs font-bold  text-ink-500">No time here</div>
                  {m.missing.map((b) => (
                    <div key={b.key} className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-ink-700 px-2 py-1.5">
                      <span className="w-14 font-bold text-ink-300">{b.code}</span>
                      <span className="min-w-0 flex-1 truncate text-sm text-ink-500">{b.name}</span>
                      {m.manual
                        ? <SetTime code={b.code} busy={busy} hasOthers={m.rows.length > 0} onSet={(how, seconds) => act({ action: 'set', mark: m.key, boat: b.key, how, seconds })} />
                        : <span className="text-xs text-ink-500">BY HAND to set its time</span>}
                    </div>
                  ))}
                </div>
              )}
              <div className="text-xs text-ink-500">
                {m.manual
                  ? '▲ ▼ swap a boat with the one above or below (they swap times). −1 s / +1 s move one boat. ✎ sets a boat\'s time: NOW (the race clock), = FIRST / = LAST (the first\'s or the last\'s time here) or a race time typed in (m:ss.s); boats with no time here get theirs the same way. ✕ = the measured time again. Boats still to come keep coming by themselves. AUTO drops the changes at this mark.'
                  : 'Times as the tracking has them. BY HAND to put them right; every graphic follows within a second.'}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

const SMALL_BOARDS = ['trk_leader', 'trk_names', 'trk_points', 'trk_projected', 'trk_marks'];

/** Each graphic on its own (Adam, 8 Dec): its overlay channel and its rows in the teams' gradients (PNG generator). */
function GraphicOutputs({ v, save }: { v: TrackingView; save: Save }) {
  const c = v.config;
  // as the server has it (engine.ts overlayOf, barsOn), from the settings here so a change shows at once
  const overlayOf = (id: string) => c.overlays?.[id] ?? (id === 'trk_clock' ? c.clockLayer : id === 'trk_h2h' ? c.h2hLayer : c.layer);
  const barsOf = (id: string) => c.bars?.[id] ?? (SMALL_BOARDS.includes(id) ? c.gradSmall : c.gradLarge);
  return (
    <div>
      <p className="mb-2 text-xs text-ink-400">The overlay each graphic comes in on, and whether its rows are in the teams' colours (PNG generator).</p>
      <div className="divide-y divide-ink-800 rounded-lg border border-ink-800">
        {v.graphics.map((g) => {
          const bars = g.bars === null ? null : barsOf(g.id);
          return (
            <div key={g.id} className="flex items-center gap-2 px-2.5 py-1.5">
              <span className="min-w-0 flex-1 truncate text-sm text-ink-200" title={g.input}>{g.label.replace(/^Tracking:\s*/i, '').replace(/^./, (x) => x.toUpperCase())}</span>
              <select aria-label={`${g.label} overlay`} className="rounded-md border border-ink-700 bg-ink-950 px-1.5 py-1 text-xs font-bold tabular-nums"
                value={overlayOf(g.id)} onChange={(e) => save({ overlays: { ...c.overlays, [g.id]: Number(e.target.value) } })}>
                {OVERLAYS.map((n) => <option key={n} value={n}>Overlay {n}</option>)}
              </select>
              {bars === null ? <span className="w-[74px]" /> : (
                <button onClick={() => save({ bars: { ...c.bars, [g.id]: !bars } })} title="Rows in the teams' gradients"
                  className={cx('w-[74px] rounded-md border py-1 text-xs font-bold transition', bars ? 'border-accent-500 bg-accent-500 text-onaccent' : 'border-ink-700 bg-ink-950 text-ink-400 hover:border-ink-500')}>
                  {bars ? 'Colours' : 'Plain'}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}


function Stepper({ label, unit, value, min, max, step, presets, hint, onChange }: { label: string; unit: string; value: number; min: number; max: number; step: number; presets: number[]; hint?: string; onChange: (n: number) => void }) {
  const set = (n: number) => { const x = Math.round(Math.min(max, Math.max(min, n)) / step) * step; if (x !== value) onChange(x); };
  return (
    <div>
      <div className="label">{label}</div>
      <div className="flex items-center gap-1.5">
        <button className="h-9 w-9 rounded-md border border-ink-700 bg-ink-950 text-lg font-bold text-ink-200 hover:border-ink-500 disabled:opacity-40" disabled={value <= min} onClick={() => set(value - step)} aria-label={`${label} down`}>−</button>
        <div className="w-20 rounded-md border border-ink-700 bg-ink-950 py-1.5 text-center font-mono text-base font-bold tabular-nums text-ink-50">{value} {unit}</div>
        <button className="h-9 w-9 rounded-md border border-ink-700 bg-ink-950 text-lg font-bold text-ink-200 hover:border-ink-500 disabled:opacity-40" disabled={value >= max} onClick={() => set(value + step)} aria-label={`${label} up`}>+</button>
        <div className="ml-2 flex gap-1">
          {presets.map((p) => <Seg key={p} on={value === p} onClick={() => set(p)}>{p} {unit}</Seg>)}
        </div>
      </div>
      {hint && <div className="mt-1 text-xs text-ink-500">{hint}</div>}
    </div>
  );
}

/** One graphic: name, on air or not, IN/OUT; the live field values folded away. */
function GraphicTile({ g, show, onToggle, onFlip, children }: { g: TrackingView['graphics'][number]; show?: ShowGraphic; onToggle: () => void; onFlip?: () => void; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const fields = Object.entries(g.fields);
  const missing = show && !show.input;
  const air = !!show?.onAir;
  return (
    <div className={cx('overflow-hidden rounded-lg border', air ? 'border-red-500 bg-red-500/10' : 'border-ink-700 bg-ink-850')}>
      <div className="flex items-center gap-2 p-2.5">
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-sm font-semibold leading-snug text-ink-100">{g.label.replace(/^Tracking:\s*/i, '').replace(/^./, (x) => x.toUpperCase())}</div>
          <div className="truncate text-xs text-ink-400" title={g.input}>
            {missing ? <span className="text-amber-400">not in vMix: {g.input}</span> : air ? <span className="font-semibold text-red-400">on air · overlay {show?.overlay ?? g.overlay}</span> : `overlay ${show?.overlay ?? g.overlay}`}
          </div>
        </div>
        <button className="grid h-8 w-6 place-items-center rounded text-ink-500 hover:text-ink-50" aria-expanded={open} aria-label="Values sent to vMix" onClick={() => setOpen(!open)} title="Show the values sent to vMix"><Icon name="down" size={15} className={cx('transition-transform', open && 'rotate-180')} /></button>
        <button onClick={onToggle} disabled={missing}
          className={cx('h-9 w-16 rounded-md text-sm font-bold transition-colors disabled:opacity-40',
            air ? 'tally' : 'border border-ink-600 bg-ink-800 text-ink-100 hover:border-accent-500 hover:bg-accent-500 hover:text-onaccent')}>
          {air ? 'OUT' : 'IN'}
        </button>
      </div>
      {onFlip && <div className="border-t border-ink-800 px-2.5 py-2"><button onClick={onFlip} disabled={missing} title="Roll the full names up into codes + distances, or back" className="h-8 w-full rounded-md border border-ink-700 bg-ink-850 text-[13px] font-semibold text-ink-200 hover:border-ink-600 hover:text-ink-50 disabled:opacity-40">Full names ⇄ codes and distances</button></div>}
      {children}
      {open && (
        <div className="max-h-56 overflow-auto border-t border-ink-800 px-2.5 py-2 font-mono text-[11px] leading-5">
          {fields.length ? fields.map(([k, val]) => (
            <div key={k} className="flex gap-2"><span className="w-28 shrink-0 truncate text-ink-500">{k}</span><span className="truncate text-ink-100">{val || <span className="text-ink-700">—</span>}</span></div>
          )) : <div className="text-ink-500">No data yet.</div>}
        </div>
      )}
    </div>
  );
}

/** Timing at mark: which mark the board shows. AUTO = the mark the leader sails to (held while the boats round it). */
function MarkPick({ v, save }: { v: TrackingView; save: Save }) {
  const { choices, shown, auto } = v.marks;
  const picked = choices.some((c) => c.key === v.config.marksMark) ? v.config.marksMark : '';
  const name = (key: string) => choices.find((c) => c.key === key)?.name.toUpperCase() ?? '';
  if (!choices.length) return <div className="border-t border-ink-800 px-2.5 py-2 text-[11px] text-ink-500">Marks: no course from GeoRacing yet.</div>;
  return (
    <div className="border-t border-ink-800 px-2.5 py-2">
      <div className="mb-1.5 text-[11px] text-ink-400">
        Split at: <b className="text-ink-100">{name(shown) || '—'}</b>
        {!picked && shown !== auto && <span className="text-amber-400"> (held while on air; next: {name(auto)})</span>}
      </div>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Timing at mark">
        <Seg on={!picked} onClick={() => save({ marksMark: '' })}>AUTO{!picked ? '' : ` · ${name(auto)}`}</Seg>
        {choices.map((c) => <Seg key={c.key} on={picked === c.key} onClick={() => save({ marksMark: c.key })}>{c.name.toUpperCase()}</Seg>)}
      </div>
    </div>
  );
}

/** What is set once per event (texts, sponsors, points, where the data comes from) or for rehearsals: folded, each with its state in a few words. */
function EventSections({ v, save, refresh }: { v: TrackingView; save: Save; refresh: () => void }) {
  const c = v.config, changed = Object.keys(c.texts ?? {}).length, lost = v.mapped.filter((m) => !m.team).length, used = [...new Set(v.graphics.map((g) => g.overlay))].sort(), own = /^\s*own\s*$/i.test(c.base);
  const part = { open: false, body: 'p-3' } as const;
  return <>
    <Section id="trk:overlays" title="Overlays and colours" icon="layers" sum={`overlay ${used.join(', ')}`} {...part}><GraphicOutputs v={v} save={save} /></Section>
    <Section id="trk:texts" title="Texts" icon="text" sum={changed ? `${changed} changed` : 'built-in'} {...part}><TextsCard v={v} save={save} /></Section>
    <Section id="trk:sponsors" title="Sponsors" icon="heart" sum={c.sponsors?.length ? `${c.sponsors.length} ${c.sponsors.length === 1 ? 'logo' : 'logos'}` : 'none'} {...part}><SponsorsCard v={v} save={save} onChange={refresh} /></Section>
    <Section id="trk:points" title="Points by place" icon="results" sum={c.pointsByPlace.length ? c.pointsByPlace.join(', ') : 'no projection'} {...part}><PointsPanel v={v} save={save} /></Section>
    <Section id="trk:boats" title="Boats and teams" icon="teams" warn={!!lost} sum={!v.mapped.length ? 'no boats yet' : lost ? `${lost} without a team` : `${v.mapped.length} matched`} {...part}><MappingCard v={v} save={save} /></Section>
    <Section id="trk:source" title="Data source" icon="signal" warn={!own && !v.hasToken} sum={own ? 'our own tracking' : v.hasToken ? 'GeoRacing' : 'GeoRacing: no token'} {...part}><SetupPanel v={v} save={save} onToken={refresh} /></Section>
    <Section id="trk:test" title="Rehearsal" icon="flask" warn={!!v.replay} sum={v.replay ? 'test data on the graphics' : 'off'} {...part}><ReplayCard v={v} onChange={refresh} /></Section>
  </>;
}

const INPUT = 'input';

function PointsPanel({ v, save }: { v: TrackingView; save: Save }) {
  const toast = useToast();
  const c = v.config;
  const [points, setPoints] = useState(c.pointsByPlace.join(', '));
  useEffect(() => setPoints(c.pointsByPlace.join(', ')), [c.pointsByPlace.join(',')]);
  return (
    <div className="space-y-3">
      <p className="text-xs text-ink-400">Projected points: the group standing from the Results tab plus this race's points for the live places. Teams level on points before the race show no arrow.</p>
      <Field label="Race points by place (1st, 2nd, …)" hint="Empty: no projection.">
        <input className={INPUT} value={points} onChange={(e) => setPoints(e.target.value)} placeholder="e.g. 4, 3, 2, 1"
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          onBlur={() => {
            const list = points.split(/[,;\s]+/).filter(Boolean).map(Number);
            if (list.some((n) => !Number.isFinite(n))) { toast.error(new Error('Points: numbers only, separated by commas.')); return; }
            if (list.join(',') !== c.pointsByPlace.join(',')) save({ pointsByPlace: list });
          }} />
      </Field>
      <p className="text-xs text-ink-500">Double points: the switch in “Points and group”.</p>
    </div>
  );
}

function SetupPanel({ v, save, onToken }: { v: TrackingView; save: Save; onToken: () => void }) {
  const toast = useToast();
  const c = v.config;
  const [token, setToken] = useState('');
  const [event, setEvent] = useState(c.event);
  useEffect(() => setEvent(c.event), [c.event]);
  const sendToken = async () => {
    try { await api.put('/api/tracking/token', { token }); setToken(''); toast.ok('Token saved'); onToken(); } catch (e) { toast.error(e); }
  };
  const own = /^\s*own\s*$/i.test(c.base);
  return (
    <div className="space-y-3">
      <Field label="Data source" hint={own ? 'Races of the Tracking section (menu on the left): our own trackers or imported archives.' : 'Live data from GeoRacing (needs the token and the event id).'}>
        <div className="flex gap-1">
          <Button size="sm" variant={own ? 'primary' : 'secondary'} onClick={() => !own && save({ base: 'own', event: '', raceId: '' })}>This dashboard's tracking</Button>
          <Button size="sm" variant={!own ? 'primary' : 'secondary'} onClick={() => own && save({ base: 'https://apiv3.georacing.com/', raceId: '' })}>GeoRacing</Button>
        </div>
      </Field>
      {!own && <>
      <Field label="GeoRacing token" hint={v.hasToken ? 'A token is saved (it is never shown again). Type a new one to replace it.' : 'No token yet: live data needs one.'}>
        <div className="flex gap-2">
          <input type="password" autoComplete="off" className={INPUT} value={token} onChange={(e) => setToken(e.target.value)} placeholder={v.hasToken ? '••••••••' : 'paste the token'} />
          <Button size="sm" onClick={sendToken} disabled={!token.trim()}>Save</Button>
        </div>
      </Field>
      <Field label="GeoRacing event id">
        <input className={INPUT} value={event} onChange={(e) => setEvent(e.target.value)} onBlur={() => event.trim() !== c.event && save({ event: event.trim() })} />
      </Field>
      </>}
      <Field label="NO DATA after (s)" hint="A boat without GPS for longer shows NO DATA instead of its distance.">
        <input type="number" min={5} max={600} className={INPUT} defaultValue={c.staleAfterS} key={c.staleAfterS}
          onBlur={(e) => { const n = Number(e.target.value); if (n >= 5 && n <= 600 && n !== c.staleAfterS) save({ staleAfterS: n }); }} />
      </Field>
      <div className="text-xs text-ink-500">GeoRacing requests: {v.requests}</div>
    </div>
  );
}

/** The fixed words of the titles (header, place, labels): one change reaches every TRACKING GFX title within a second. */
function TextsCard({ v, save }: { v: TrackingView; save: (p: Partial<TrackingConfig>) => void }) {
  const [more, setMore] = useState(false);
  const texts = v.config.texts ?? {};
  const set = (key: string, value: string) => {
    const t = { ...texts };
    const dflt = v.texts.find((x) => x.key === key)?.dflt ?? '';
    if (value.trim() === dflt || (!value.trim() && !dflt)) delete t[key]; else t[key] = value.trim();
    if (JSON.stringify(t) !== JSON.stringify(texts)) save({ texts: t });
  };
  const input = 'input';
  const main = ['header', 'headerBig', 'location'];
  const row = (x: TrackingView['texts'][number]) => {
    const value = texts[x.key] ?? x.dflt;
    return (
      <Field key={x.key} label={x.label}>
        <div className="flex gap-2">
          <input className={cx(input, texts[x.key] !== undefined && 'border-amber-600')} defaultValue={value} key={`${x.key}:${value}`} maxLength={80}
            placeholder={x.key === 'headerBig' ? texts.header ?? v.texts.find((y) => y.key === 'header')?.dflt : x.dflt}
            onBlur={(e) => set(x.key, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
          {texts[x.key] !== undefined && <Button size="sm" onClick={() => set(x.key, x.dflt)} title={`Default: ${x.dflt || '(empty)'}`}>Reset</Button>}
        </div>
      </Field>
    );
  };
  return (
    <div className="space-y-3">
      <p className="text-xs text-ink-400">Written into every tracking title that has them, on air within a second. Changed texts are outlined.</p>
      {v.texts.filter((x) => main.includes(x.key)).map(row)}
      <button className="text-xs font-semibold text-ink-300 underline" onClick={() => setMore(!more)}>{more ? 'Hide labels' : 'Labels and column heads…'}</button>
      {more && v.texts.filter((x) => !main.includes(x.key)).map(row)}
    </div>
  );
}

/** The long sponsor bar of the large boards: logos uploaded here, spread evenly round the SSL emblem by the dashboard. */
function SponsorsCard({ v, save, onChange }: { v: TrackingView; save: (p: Partial<TrackingConfig>) => void; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const list = v.config.sponsors ?? [];
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try { for (const f of Array.from(files)) await api.upload('/api/tracking/sponsors', f); onChange(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const move = (i: number, d: number) => { const l = [...list]; const [x] = l.splice(i, 1); l.splice(i + d, 0, x); save({ sponsors: l }); };
  // a logo's size by hand, % of its automatic size (50–200, 10 a step)
  const scale = v.config.sponsorScale ?? {};
  const resize = (n: string, d: number) => {
    const next = Math.max(50, Math.min(200, (scale[n] ?? 100) + d));
    const { [n]: _, ...rest } = scale;
    save({ sponsorScale: next === 100 ? rest : { ...rest, [n]: next } });
  };
  return (
    <div className="space-y-3">
      <p className="text-xs text-ink-400">The long bar under the large boards (result, results, stats, chart). Logos are spread evenly left and right of the SSL emblem, in this order, each the same visual size (+ / − beside a logo makes it larger or smaller by hand; click the % for automatic); backgrounds are cleared. On air within a second.</p>
      <img src={`/api/tracking/sponsor-bar?kind=wide&v=${encodeURIComponent(list.map((n) => `${n}@${scale[n] ?? 100}`).join(','))}`} alt="" className="w-full rounded-full bg-[#d8e1ef]" />
      <div className="flex flex-wrap gap-2">
        {list.map((n, i) => (
          <div key={n} className="flex items-center gap-1 rounded-md border border-ink-700 bg-[#d8e1ef] p-1">
            <img src={`/api/tracking/sponsors/${n}`} alt="" className="h-8 w-16 object-contain" />
            <div className="flex flex-col text-[10px] text-ink-900">
              <button disabled={i === 0} onClick={() => move(i, -1)} title="Move left">◀</button>
              <button disabled={i === list.length - 1} onClick={() => move(i, 1)} title="Move right">▶</button>
            </div>
            <div className="flex flex-col items-center text-[10px] leading-tight text-ink-900" title="Size on the bar, % of the automatic size">
              <button disabled={(scale[n] ?? 100) >= 200} onClick={() => resize(n, 10)} aria-label="Larger" className="font-bold disabled:opacity-30">+</button>
              <button onClick={() => resize(n, 100 - (scale[n] ?? 100))} title="Back to the automatic size" className={cx('tabular-nums', (scale[n] ?? 100) !== 100 && 'font-bold text-accent-600')}>{scale[n] ?? 100}%</button>
              <button disabled={(scale[n] ?? 100) <= 50} onClick={() => resize(n, -10)} aria-label="Smaller" className="font-bold disabled:opacity-30">−</button>
            </div>
            <button className="px-1 text-xs font-bold text-red-700" onClick={() => save({ sponsors: list.filter((x) => x !== n) })} title="Remove">✕</button>
          </div>
        ))}
      </div>
      <label className={cx('inline-flex cursor-pointer items-center rounded-md border border-ink-700 px-3 py-1.5 text-sm font-semibold', busy && 'opacity-50')}>
        {busy ? 'Uploading…' : 'Add logos (PNG or JPG)'}
        <input type="file" accept="image/png,image/jpeg" multiple className="hidden" disabled={busy} onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      </label>
    </div>
  );
}

function MappingCard({ v, save }: { v: TrackingView; save: (p: Partial<TrackingConfig>) => void }) {
  if (!v.mapped.length) return <p className="text-sm text-ink-400">No GeoRacing boats in this race yet.</p>;
  const setOverride = (actorId: string, code: string) => {
    const o = { ...v.config.overrides };
    if (code) o[actorId] = code; else delete o[actorId];
    save({ overrides: o });
  };
  return (
    <div>
      <p className="mb-3 text-xs text-ink-400">Each GeoRacing boat is matched to a dashboard team by its country code. Pick a team by hand where it is wrong.</p>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-[11px]  text-ink-500"><th className="py-1">GeoRacing boat</th><th>Country</th><th>Dashboard team</th></tr></thead>
        <tbody>
          {v.mapped.map((m) => (
            <tr key={m.actorId} className="border-t border-ink-800">
              <td className="py-1.5">{m.name}</td>
              <td className="text-ink-400">{m.nationality}</td>
              <td>
                <select className={cx('rounded border bg-ink-950 px-2 py-1 text-sm', m.team ? 'border-ink-700' : 'border-red-700')}
                  value={v.config.overrides[m.actorId] ?? ''} onChange={(e) => setOverride(m.actorId, e.target.value)}>
                  <option value="">Automatic{m.team ? ` (${m.team})` : ' (no match)'}</option>
                  {v.teams.map((t) => <option key={t.code} value={t.code}>{t.code} · {t.name}</option>)}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReplayCard({ v, onChange }: { v: TrackingView; onChange: () => void }) {
  const time = useEventTime();
  const toast = useToast();
  const list = useQuery({ queryKey: ['tracking-replays'], queryFn: () => api.get<Replays>('/api/tracking/replays') });
  const [scenario, setScenario] = useState('normal');
  const [startIn, setStartIn] = useState(120);
  const [pick, setPick] = useState('');
  const run = async (body: object) => { try { await api.post('/api/tracking/replay', body); onChange(); } catch (e) { toast.error(e); } };
  const ctl = async (body: object) => { try { await api.post('/api/tracking/replay/control', body); onChange(); } catch (e) { toast.error(e); } };
  const files = [...(list.data?.recordings ?? []).map((r) => ({ ...r, kind: 'recording' })), ...(list.data?.archive ?? []).map((r) => ({ ...r, kind: 'archive' }))];
  const input = 'rounded-md border border-ink-700 bg-ink-950 px-2 py-1.5 text-sm';
  const ck = v.clock;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="mr-auto text-sm font-semibold text-ink-200">Race with test data</h3>
        <Badge tone={v.replay ? 'warn' : 'ok'}>{v.replay ? 'replay' : 'live'}</Badge>
      </div>
      <p className="text-xs text-ink-400">Plays a made-up race, a downloaded archive or a recording as if it were live now, for rehearsals. The titles get the same data as from GeoRacing.</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Made-up race">
          <select className={input} value={scenario} onChange={(e) => setScenario(e.target.value)}>
            {(list.data?.scenarios ?? ['normal']).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Start in (s)">
          <input type="number" className={cx(input, 'w-20')} value={startIn} onChange={(e) => setStartIn(Number(e.target.value))} />
        </Field>
        <Button size="sm" onClick={() => run({ kind: 'synthetic', scenario, startInS: startIn })}>Play</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Recording or archive" className="min-w-0 flex-1">
          <select className={cx(input, 'w-full')} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{files.length ? 'Pick one' : 'None in data/tracking yet'}</option>
            {files.map((f) => <option key={f.kind + f.dir} value={`${f.kind}|${f.dir}`}>{f.kind === 'recording' ? 'REC' : 'ARCH'} · {f.event} · {f.name}</option>)}
          </select>
        </Field>
        <Button size="sm" disabled={!pick} onClick={() => { const [kind, dir] = pick.split('|'); run({ kind, dir }); }}>Play</Button>
        <Button size="sm" variant="ghost" onClick={() => list.refetch()}>↻</Button>
      </div>
      {ck && (
        <div className="space-y-2 rounded-lg border border-amber-700/60 bg-amber-950/20 p-3">
          <div className="flex items-center gap-2 text-xs text-ink-300">
            <span className="font-mono">{time.t(ck.virtual)}</span>
            <span className="text-ink-500">({Math.round((ck.virtual - ck.first) / 1000)} / {Math.round((ck.last - ck.first) / 1000)} s)</span>
            <span className="ml-auto">×{ck.speed}</span>
          </div>
          <input type="range" className="w-full" min={ck.first} max={ck.last} step={1000} value={Math.min(ck.last, Math.max(ck.first, ck.virtual))}
            onChange={(e) => ctl({ seek: Number(e.target.value) })} />
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" onClick={() => ctl({ play: !ck.playing })}>{ck.playing ? 'Pause' : 'Play'}</Button>
            <Button size="sm" onClick={() => ctl({ fromStartS: -60 })}>Start −1 min</Button>
            <Button size="sm" onClick={() => ctl({ fromStartS: 0 })}>Start</Button>
            {[1, 2, 5, 10].map((s) => <Button key={s} size="sm" variant={ck.speed === s ? 'primary' : 'secondary'} onClick={() => ctl({ speed: s })}>×{s}</Button>)}
          </div>
        </div>
      )}
      {v.replay && <Button size="sm" variant="danger" onClick={() => run({ kind: 'live' })}>Stop replay · back to live</Button>}
    </div>
  );
}
