import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Badge, Button, cx, Empty, ErrorBox, Loading, Modal, useConfirm, useToast } from '../../components/ui';
import { Colour, Icon, Menu, Pill, Tabs } from '../../components/kit';
import { InlineText, RaceState, TrackerChange, TrackerSelect } from './EventPages';
import { SignalTable } from './Signals';
import {
  Actor, fmtAge, fmtDur, fmtTime, Live, Mark, parseDur, PassingCheck, RaceCourse, RaceDetail, realTrackers, Template, toZonedInput, useAct, zonedMs, useChecks, useLive, useOverview, useRace, beforeGun,
} from './data';

const TABS = [
  { key: 'control', label: 'Control', hint: 'Start, live ranking, wind, messages' },
  { key: 'boats', label: 'Boats', hint: 'Who races, with which trackers; penalties and statuses' },
  { key: 'course', label: 'Courses', hint: 'The course in use and the spare ones' },
  { key: 'trackers', label: 'Trackers', hint: 'Signal, battery and last message of every boat and buoy' },
  { key: 'splits', label: 'Split times', hint: 'How sure each mark rounding is; confirm or correct it' },
  { key: 'results', label: 'Results', hint: 'Places, times, send to Results' },
  { key: 'analytics', label: 'Analytics', hint: 'Wind, start, legs, tacks and gybes' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

export function RacePage() {
  const { raceId, tab = 'control' } = useParams();
  const id = Number(raceId);
  const nav = useNavigate();
  const race = useRace(id);
  const live = useLive(id);
  const ov = useOverview(race.data?.event_id);
  const tz = ov.data?.event.timezone;

  // keys 1–7 switch tabs, P opens the player
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
      const n = Number(e.key);
      if (n >= 1 && n <= TABS.length) nav(`/racing/race/${id}/${TABS[n - 1].key}`);
      if (e.key.toLowerCase() === 'p') window.open(`/player.html?race=${id}`, '_blank');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [id, nav]);

  if (race.isLoading) return <Loading />;
  if (race.error) return <ErrorBox error={race.error} onRetry={() => race.refetch()} />;
  const r = race.data!;
  return (
    <div className="space-y-4">
      <RaceHeader r={r} live={live.data} tz={tz} />
      <Tabs label="Race" value={tab as TabKey} onChange={(k) => nav(`/racing/race/${id}/${k}`)} items={TABS.map((t, i) => ({ key: t.key, label: t.label, hint: `${t.hint} (key ${i + 1})` }))} />
      {tab === 'control' && <ControlTab r={r} live={live.data} />}
      {tab === 'boats' && <BoatsTab r={r} live={live.data} />}
      {tab === 'course' && <CourseTab r={r} />}
      {tab === 'trackers' && <SignalTable raceId={r.id} />}
      {tab === 'splits' && <SplitsTab r={r} live={live.data} />}
      {tab === 'results' && <ResultsTab r={r} live={live.data} tz={tz} />}
      {tab === 'analytics' && <AnalyticsTab id={r.id} live={live.data} />}
      {!TABS.some((t) => t.key === (tab as TabKey)) && <Empty title="Unknown tab" />}
    </div>
  );
}

/** A button that asks again on itself: first click arms it for 3 s, second click does it. */
function TwoStep({ children, onConfirm, variant = 'secondary', title }: { children: React.ReactNode; onConfirm: () => void; variant?: 'secondary' | 'danger' | 'primary'; title?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 3000); return () => clearTimeout(t); }, [armed]);
  return <Button className="!h-8 !py-0" variant={armed ? 'danger' : variant} title={title} onClick={() => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}>{armed ? 'Click again to confirm' : children}</Button>;
}

function useNow(every = 500) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [every]);
  return now;
}

function RaceHeader({ r, live, tz }: { r: RaceDetail; live?: Live; tz?: string }) {
  const act = useAct();
  const nav = useNavigate();
  const { ask, dialog } = useConfirm();
  const now = useNow();
  const held = r.status === 'postponed' || r.status === 'general_recall'; // no start until a new one is set
  const start = held ? null : r.actual_start ?? r.scheduled_start;
  const state = r.status === 'finished' ? 'replay' : live?.race.state ?? 'upcoming'; // finished from the press on, not after the last tracks
  const toStart = start ? (start - now) / 1000 : null;
  // under way from its start time on, also in the seconds before the server turns the status over
  const running = r.status === 'started' || (r.status === 'scheduled' && toStart != null && toStart <= 0);
  const patch = (p: Record<string, unknown>, ok?: string) => act(() => api.patch(`/api/racing/races/${r.id}`, p), ok);
  const startIn = (min: number) => patch({ scheduled_start: Date.now() + min * 60_000, actual_start: null, status: 'scheduled', ends_at: null }, `Start at ${fmtTime(Date.now() + min * 60_000, tz)}.`);
  const startNow = () => patch({ actual_start: Date.now(), status: 'started', ends_at: null }, 'Started.');
  const leader = live?.actors.find((a) => a.rank === 1);
  const over = state === 'replay' || state === 'cancelled' || r.status === 'finished';
  const before = !over && !running;
  const remove = async () => { if (await ask('Delete this race?', 'Its course, boats and messages are removed. Tracker positions stay.', 'Delete')) void act(() => api.del(`/api/racing/races/${r.id}`), 'Deleted.').then(() => nav('/racing')); };
  const abandon = async () => { if (await ask('Abandon this race?', 'It stops here and gets no results. You can restore it later.', 'Abandon')) void patch({ status: 'abandoned' }, 'Abandoned.'); };
  const [shorten, setShorten] = useState(false);
  const facts = [r.stage, start && over && `started ${fmtTime(start, tz, true)}`, `${r.boats.length} boats`, state !== 'cancelled' && leader && `${over ? 'won by' : 'leader'} ${leader.sail}`].filter(Boolean).join(' · ');
  return (
    <header className="space-y-3">
      {dialog}
      {shorten && <ShortenCourse r={r} live={live} onClose={() => setShorten(false)} />}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h1 className="truncate text-xl font-semibold text-ink-50">{r.group ? `${r.group} · Race ${r.race_no}` : r.title}</h1>
            <RaceState state={state === 'live' && beforeGun(start) ? 'prestart' : state} />
            {!over && ['postponed', 'general_recall'].includes(r.status) && <Pill tone="amber">{r.status === 'postponed' ? 'Postponed' : 'General recall'}</Pill>}
          </div>
          <p className="mt-0.5 text-sm text-ink-500">{facts}{!r.course.length && <span className="text-amber-300"> · no course yet</span>}</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <CurrentRace r={r} />
          <a href={`/player.html?race=${r.id}`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-ink-700 px-3 text-sm font-medium text-ink-100 hover:bg-ink-800" title="2D player in a new tab (key P)"><Icon name="play" size={13} />Player</a>
          <Menu items={[
            { label: 'Create the next race', hint: 'same boats, course', onClick: () => void act(() => api.post<{ id: number }>(`/api/racing/races/${r.id}/duplicate`), 'Next race created.').then((x: any) => x?.id && nav(`/racing/race/${x.id}`)) },
            state === 'cancelled' && { label: 'Restore', onClick: () => void patch({ status: 'postponed', actual_start: null }, 'Restored: set a new start.') },
            null,
            !over && { label: 'Abandon', danger: true, onClick: () => void abandon() },
            { label: 'Delete', danger: true, onClick: () => void remove() },
          ]} />
        </div>
      </div>
      {!over && (
        <div className="card flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5">
          <div className={cx('font-mono text-3xl font-bold tabular-nums', toStart != null && toStart > 0 && toStart < 300 ? 'text-amber-300' : running ? 'text-red-300' : 'text-ink-50')} title={start ? `Start ${new Date(start).toLocaleString()}` : 'No start time'}>
            {toStart == null ? '--:--' : toStart > 0 ? `−${fmtDur(toStart)}` : fmtDur(-toStart)}
          </div>
          <div className="text-sm text-ink-500">{toStart == null ? 'Set a start' : toStart > 0 ? `to the start at ${fmtTime(start, tz)}` : `racing since ${fmtTime(start, tz)}`}</div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {before && (
              <>
                <span className="text-sm text-ink-500">Start in</span>
                <span className="inline-flex overflow-hidden rounded-md border border-ink-700">{[1, 3, 5, 10].map((m) => <button key={m} onClick={() => startIn(m)} title={`Set the start ${m} min from now`} className="h-8 border-l border-ink-700 px-2.5 text-sm font-medium text-ink-200 first:border-l-0 hover:bg-ink-800">{m} min</button>)}</span>
                <input type="datetime-local" aria-label="Scheduled start" className="input !h-8 !w-48 !py-0" value={toZonedInput(r.scheduled_start, tz ?? 'UTC')} onChange={(e) => patch({ scheduled_start: e.target.value ? zonedMs(e.target.value.slice(0, 10), e.target.value.slice(11, 16), tz ?? 'UTC') : null })} title="Scheduled start (time zone of the event)" />
                {r.status !== 'postponed' && <Button size="sm" className="!h-8" onClick={() => patch({ status: 'postponed' }, 'Postponed: set a new start when ready.')}>Postpone</Button>}
                <TwoStep variant="primary" onConfirm={startNow} title="Gun now: start = this second">Start now</TwoStep>
              </>
            )}
            {running && (
              <>
                <TwoStep onConfirm={() => patch({ status: 'general_recall', actual_start: null }, 'General recall: set a new start.')}>General recall</TwoStep>
                {r.course.filter((c) => c.kind !== 'extra_mark').length > 2 && <Button size="sm" className="!h-8" onClick={() => setShorten(true)}>Shorten course</Button>}
                <TwoStep variant="primary" onConfirm={() => patch({ status: 'finished', actual_start: start, ends_at: Date.now() + 5 * 60_000 }, 'Race finished.')}>Finish race</TwoStep>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

/** The committee shortens the course: where the boats finish now. Points the leader has already passed are not offered as a finish. */
function ShortenCourse({ r, live, onClose }: { r: RaceDetail; live?: Live; onClose: () => void }) {
  const act = useAct();
  const pts = r.course.filter((c) => c.kind !== 'extra_mark'), passed = Math.max(0, ...(live?.actors.map((a) => a.passed) ?? []));
  const go = (at: number, how: 'here' | 'line', said: string) => () => act(() => api.post(`/api/racing/races/${r.id}/shorten`, { at, how }), said).then((x) => x !== undefined && onClose());
  const choices = pts.flatMap((p, i): [string, string, () => unknown][] => {
    if (i < 1 || i >= pts.length - 1) return [];
    const name = p.label || p.kind, out: [string, string, () => unknown][] = [];
    if (i >= passed) out.push([`Finish at ${name}`, p.kind === 'gate' ? 'Between the two buoys of the gate.' : 'Between the mark and the committee boat, which has to anchor beside it.', go(i, 'here', `Shortened: finish at ${name}.`)]);
    if (i < pts.length - 2 && passed <= i + 1) out.push([`${name}, then the finish line`, 'The boats sail from there straight to the finish line.', go(i, 'line', `Shortened: ${name}, then the finish.`)]);
    return out;
  });
  return (
    <Modal open onClose={onClose} title="Shorten the course" footer={<Button onClick={onClose}>Cancel</Button>}>
      <ul className="space-y-2">{choices.map(([l, d, run], i) => (
        <li key={l}><button autoFocus={!i} onClick={() => void run()} className="w-full rounded-md border border-ink-700 px-3 py-2.5 text-left hover:border-accent-400 hover:bg-ink-800"><b className="block font-semibold text-ink-50">{l}</b><span className="text-sm text-ink-400">{d}</span></button></li>
      ))}</ul>
      {!choices.length && <p className="text-sm text-ink-400">The leader is already on the last leg.</p>}
      <p className="mt-3 text-xs text-ink-500">Graphics, 3D and the player follow at once. The full course stays under Courses and can be put back.</p>
    </Modal>
  );
}

/**
 * One press points the whole dashboard at this race: TRACKING GFX reads it, and the stage and the group racing now
 * (Show control's team keys, tickers, results boards) follow.
 */
function CurrentRace({ r }: { r: RaceDetail }) {
  const act = useAct();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['tracking', 'config'], queryFn: () => api.get<{ config: { base: string; raceId: string }; race: { id: string } | null }>('/api/tracking'), refetchInterval: 5000 });
  const on = !!q.data && /^\s*own\s*$/i.test(q.data.config.base) && (q.data.config.raceId || q.data.race?.id) === String(r.id), auto = on && !q.data!.config.raceId;
  if (on) return <Pill tone="green" className="!h-8 !px-3" title={auto ? 'TRACKING GFX picked this race by itself and goes on to the next one the same way' : 'TRACKING GFX shows this race'}>On TRACKING GFX{auto && ' (automatic)'}</Pill>;
  return (
    <TwoStep title="TRACKING GFX reads this race; the stage and the group racing now follow" onConfirm={() => void act(async () => {
      if (r.setId) { await api.put('/api/stage', { setId: r.setId }); await api.put('/api/stage/group', { fleetId: r.fleet_id }); }
      await api.put('/api/tracking/config', { base: 'own', event: '', raceId: String(r.id) });
      for (const k of ['tracking', 'stage', 'workbook', 'results', 'show', 'graphic-sets', 'schedule']) void qc.invalidateQueries({ queryKey: [k] });
    }, 'TRACKING GFX shows this race.')}>Put on TRACKING GFX</TwoStep>
  );
}

// ---------- control ----------

interface Alert { key: string; tone: 'error' | 'warn'; text: string; fix?: { label: string; go: () => unknown }; also?: { label: string; go: () => unknown } }

/** What needs a hand before or during the race, worst first, with the button that settles it. */
function Alerts({ r, live }: { r: RaceDetail; live?: Live }) {
  const act = useAct();
  const nav = useNavigate();
  const checks = useChecks(r.id);
  if (!live) return null;
  if (live.race.state === 'cancelled') return (
    <section className="card flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm" aria-label="Abandoned">
      <span className="min-w-0 flex-1">This race was abandoned: no results. To sail it again, restore it and set a new start.</span>
      <Button size="sm" onClick={() => void act(() => api.patch(`/api/racing/races/${r.id}`, { status: 'postponed', actual_start: null }), 'Restored: set a new start.')}>Restore</Button>
    </section>
  );
  if (live.race.state === 'replay' || r.status === 'finished') { // the race is over: only what keeps its result from being complete
    const left = live.actors.filter((a) => !a.committeeStatus && a.status !== 'finished');
    if (!left.length || left.length === live.actors.length) return null;
    const dnf = (list: typeof left) => () => act(async () => { for (const a of list) await api.put(`/api/racing/races/${r.id}/boats/${a.id}`, { committee_status: 'DNF' }); }, `${list.map((a) => a.sail).join(', ')}: DNF.`);
    return (
      <section className="card overflow-hidden" aria-label="Needs attention">
        <h2 className="flex items-center gap-3 border-b border-ink-800 px-4 py-2.5 text-sm font-semibold"><span className="flex-1">The race is over, but not every boat has a result ({left.length})</span>{left.length > 1 && <Button size="sm" onClick={dnf(left)}>All DNF</Button>}</h2>
        <ul className="divide-y divide-ink-800">
          {left.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-4 py-1.5 text-sm">
              <span className="h-2 w-2 shrink-0 rounded-full bg-red-400" /><span className="min-w-0 flex-1">{a.sail} has not finished</span>
              <Button size="sm" variant="ghost" onClick={() => nav(`/racing/race/${r.id}/splits`)}>Enter its time</Button><Button size="sm" onClick={dnf([a])}>Score DNF</Button>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const go = (tab: TabKey) => () => nav(`/racing/race/${r.id}/${tab}`);
  const out: Alert[] = [];
  if (!r.course.length) out.push({ key: 'course', tone: 'error', text: 'No course: the ranking cannot start', fix: { label: 'Set course', go: go('course') } });
  const lost = live.course.filter((c) => !c.a || (c.markBId != null && !c.b)).map((c) => c.label);
  if (lost.length) out.push({ key: 'marks', tone: 'error', text: `No position: ${[...new Set(lost)].join(', ')}`, fix: { label: 'Buoys', go: () => nav('/racing/marks') } });
  const running = live.race.state === 'live', silent = running ? 20 : 45; // seconds without a position before somebody has to look
  const onWater = live.actors.filter((a) => !a.committeeStatus && a.status !== 'finished' && a.ageS != null), allSilent = onWater.length > 1 && onWater.every((a) => a.ageS! > silent);
  if (allSilent) out.push({ key: 'allLost', tone: 'error', text: `No signal from any boat for ${fmtAge(Math.min(...onWater.map((a) => a.ageS!)))}: check the internet of this computer and the mobile network. The trackers store their positions and send them later`, fix: { label: 'Trackers', go: go('trackers') } });
  for (const m of live.markSignals ?? []) if (m.ageS != null && m.ageS > 120 && !allSilent) out.push({ key: `mark${m.id}`, tone: 'warn', text: `${m.name}: no signal for ${fmtAge(m.ageS)}, shown at its last place`, fix: { label: 'Buoys', go: () => nav('/racing/marks') } });
    else if (m.onBackup) out.push({ key: `markBackup${m.id}`, tone: 'warn', text: `${m.name} runs on its second tracker`, fix: { label: 'Buoys', go: () => nav('/racing/marks') } });
  for (const a of live.actors) {
    if (a.committeeStatus || a.status === 'finished') continue;
    if (a.status === 'ocs') out.push({ key: `ocs${a.id}`, tone: 'error', text: `${a.sail} over the line at the start and has not come back`, fix: { label: 'Score OCS', go: () => act(() => api.put(`/api/racing/races/${r.id}/boats/${a.id}`, { committee_status: 'OCS' }), `${a.sail}: OCS.`) }, also: { label: 'It started fine', go: () => act(() => api.post(`/api/racing/races/${r.id}/boats/${a.id}/started-fine`), `${a.sail} started with the others.`) } });
    const cfg = r.boats.find((b) => b.team_id === a.id);
    if (cfg && !cfg.tracker1_id && !cfg.tracker2_id && !cfg.tracker3_id) out.push({ key: `none${a.id}`, tone: 'error', text: `${a.sail} has no tracker`, fix: { label: 'Choose', go: go('boats') } });
    else if (a.ageS == null) out.push({ key: `mute${a.id}`, tone: 'warn', text: `${a.sail}: no signal yet`, fix: { label: 'Trackers', go: go('trackers') } });
    else if (a.ageS > silent) { if (!allSilent) out.push({ key: `lost${a.id}`, tone: 'error', text: `${a.sail}: no signal for ${fmtAge(a.ageS)}`, fix: { label: 'Trackers', go: go('trackers') } }); }
    else if (a.onBackup) out.push({ key: `backup${a.id}`, tone: 'warn', text: `${a.sail} runs on backup tracker ${a.tracker}` });
    if (a.battery != null && a.battery < 20) out.push({ key: `bat${a.id}`, tone: 'warn', text: `${a.sail}: tracker battery ${a.battery}%` });
  }
  for (const a of live.actors) {
    const c = checks.data?.boats[a.id]?.find((x) => x.grade === 'missed' || x.grade === 'error');
    if (c) out.push({ key: `split${a.id}`, tone: 'warn', text: `${a.sail} at ${checks.data!.course[c.index]?.label ?? 'a mark'}: ${c.reason}`, fix: { label: 'Check', go: go('splits') } });
  }
  const missing = r.groupTeams.filter((t) => !r.boats.some((b) => b.team_id === t.id));
  if (missing.length) out.push({ key: 'missing', tone: 'warn', text: `Not in the race: ${missing.map((t) => t.code).join(', ')}`, fix: { label: 'Add', go: () => act(() => api.post(`/api/racing/races/${r.id}/boats/fill`), 'Added.') } });
  if (!out.length) return <div className="card border-emerald-900/60 px-4 py-2 text-sm text-emerald-300">✓ Everything ready: course, buoys and trackers.</div>;
  out.sort((x, y) => (x.tone === y.tone ? 0 : x.tone === 'error' ? -1 : 1));
  return (
    <section className="card overflow-hidden" aria-label="Needs attention">
      <h2 className="border-b border-ink-800 px-4 py-2.5 text-sm font-semibold">Needs attention ({out.length})</h2>
      <ul className="divide-y divide-ink-800">
        {out.map((x) => (
          <li key={x.key} className="flex items-center gap-3 px-4 py-1.5 text-sm">
            <span className={cx('h-2 w-2 shrink-0 rounded-full', x.tone === 'error' ? 'bg-red-400' : 'bg-amber-400')} />
            <span className="text-ink-200">{x.text}</span>
            <span className="ml-auto flex shrink-0 gap-2">{x.also && <Button size="sm" variant="ghost" onClick={() => void x.also!.go()}>{x.also.label}</Button>}{x.fix && <Button size="sm" onClick={() => void x.fix!.go()}>{x.fix.label}</Button>}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const MAP_KEY = 'racing-map';
/** The 2D player inside the race page. */
function RaceMap({ id }: { id: number }) {
  const [on, setOnState] = useState(() => { try { return localStorage.getItem(MAP_KEY) !== '0'; } catch { return true; } });
  const setOn = (v: boolean) => { setOnState(v); try { localStorage.setItem(MAP_KEY, v ? '1' : '0'); } catch { /* storage unavailable */ } };
  return (
    <section className="card overflow-hidden">
      <button onClick={() => setOn(!on)} aria-expanded={on} className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm font-semibold hover:bg-ink-900"><span className={cx('text-ink-500 transition-transform', on && 'rotate-90')}>›</span>Map</button>
      {on && <iframe key={id} title="Race map" src={`/player.html?race=${id}&embed=1`} allow="fullscreen" className="block h-[46vh] min-h-80 w-full border-0 border-t border-ink-800" />}
    </section>
  );
}

function ControlTab({ r, live }: { r: RaceDetail; live?: Live }) {
  const done = live?.race.state === 'replay' || live?.race.state === 'cancelled'; // no wind or messages to enter any more
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
      <div className="min-w-0 space-y-4">
        <Alerts r={r} live={live} />
        <Leaderboard live={live} />
        <RaceMap id={r.id} />
      </div>
      <div className="space-y-4">
        {!done && <WindPanel r={r} live={live} />}
        {!done && <MessagesPanel r={r} live={live} />}
        <ViewerPanel r={r} />
      </div>
    </div>
  );
}

function statusBadge(a: Actor) {
  if (a.committeeStatus) return <Badge tone="error">{a.committeeStatus}</Badge>;
  if (a.status === 'finished') return <Badge tone="ok">Finished</Badge>;
  if (a.status === 'ocs') return <Badge tone="error">OCS</Badge>;
  if (a.status === 'racing') return <Badge tone="info">Racing</Badge>;
  return <Badge>{a.status.replace('_', ' ')}</Badge>;
}

function Leaderboard({ live }: { live?: Live }) {
  if (!live) return <div className="card"><Loading /></div>;
  const legs = live.course.filter((c) => c.kind !== 'extra_mark').length;
  const done = live.race.state === 'replay'; // then only the outcome matters, not the progress and the signal
  return (
    <section className="card overflow-hidden">
      <h2 className="flex items-center gap-2 border-b border-ink-800 px-4 py-2 text-sm font-semibold">{done ? 'Final ranking' : 'Live ranking'}</h2>
      {!live.actors.length ? <div className="p-6"><Empty title="No boats in this race">Open the Boats tab and fill them from the group.</Empty></div> : (
        <div className="overflow-x-auto"><table className={cx('tbl', !done && 'min-w-[760px]')}>
          <thead>
            <tr><th>#</th><th>Boat</th><th>Status</th>{!done && <th>Progress</th>}<th className="num">{done ? 'Time' : 'Next mark'}</th><th className="num">Gap</th>{!done && <><th className="num">Speed</th><th className="num">VMG</th><th className="num">Tracker</th></>}</tr>
          </thead>
          <tbody>
            {live.actors.map((a) => (
              <tr key={a.id} >
                <td className="font-semibold tabular-nums text-ink-50">{a.rank ?? '–'}</td>
                <td><Colour c={a.color} /><b className="text-ink-50">{a.sail}</b> <span className="text-ink-400">{a.name}</span>{a.penaltyS > 0 && <span className="ml-1 text-xs text-amber-300">+{a.penaltyS}s</span>}</td>
                <td>{statusBadge(a)}</td>
                {!done && <td className="w-32">
                  <div className="h-1.5 rounded bg-ink-800"><div className="h-1.5 rounded bg-accent-400" style={{ width: `${legs ? Math.min(100, (a.passed / legs) * 100) : 0}%` }} /></div>
                  <div className="mt-0.5 text-[11px] text-ink-500">{a.passed}/{legs} marks</div>
                </td>}
                <td className="num text-xs text-ink-300">{a.next ? <>{a.next} <span className="text-ink-500">{a.distToNextM != null ? `${Math.round(a.distToNextM)} m` : ''}</span></> : a.finishedAt ? fmtDur(a.elapsedS) : '—'}</td>
                <td className="num text-ink-300">{a.rank === 1 ? 'leader' : a.gapS != null ? `+${fmtDur(a.gapS)}` : '—'}</td>
                {!done && <>
                <td className="num text-ink-200">{a.speedKn != null ? `${a.speedKn.toFixed(1)} kn` : '—'}</td>
                <td className="num text-ink-400">{a.vmgKn != null ? a.vmgKn.toFixed(1) : '—'}</td>
                <td className="num text-xs">
                  <span className={cx(a.ageS == null ? 'text-red-400' : a.ageS < 30 ? 'text-emerald-400' : a.ageS < 300 ? 'text-amber-300' : 'text-ink-500')} title="Age of the last position">
                    {a.tracker ? `T${a.tracker}` : 'no tracker'}{a.onBackup && ' (backup)'} · {fmtAge(a.ageS)}
                  </span>
                  {a.battery != null && <span className={cx('ml-1', a.battery < 20 ? 'text-red-400' : 'text-ink-500')}>{a.battery}%</span>}
                </td>
                </>}
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </section>
  );
}

function WindPanel({ r, live }: { r: RaceDetail; live?: Live }) {
  const act = useAct();
  const [dir, setDir] = useState('');
  const [kn, setKn] = useState('');
  const last = live?.wind.at(-1);
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (dir === '') return;
    void act(() => api.post(`/api/racing/races/${r.id}/wind`, { direction: Number(dir), speedKn: kn ? Number(kn) : null }), 'Wind saved.').then(() => { setDir(''); setKn(''); });
  };
  const nudge = (d: number) => last && act(() => api.post(`/api/racing/races/${r.id}/wind`, { direction: last.dir + d, speedKn: last.kn }));
  return (
    <section className="card p-4">
      <h2 className="mb-2 text-sm font-semibold">Wind from the committee boat</h2>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="relative grid h-14 w-14 shrink-0 place-items-center rounded-full border border-ink-700">
          {last && <div className="absolute h-6 w-0.5 origin-bottom bg-accent-400" style={{ bottom: '50%', transform: `rotate(${last.dir + 180}deg)` }} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="whitespace-nowrap text-2xl font-bold tabular-nums">{last ? `${last.dir}°` : '—'} <span className="text-base text-ink-400">{last?.kn != null ? `${last.kn} kn` : ''}</span></div>
          <div className="text-xs text-ink-500">{last ? `reported ${fmtAge((Date.now() - last.t) / 1000)} ago` : 'Not reported: the wind is estimated from the boats.'}</div>
        </div>
        {last && <div className="flex w-full justify-between gap-1">{[-10, -5, 5, 10].map((d) => <Button key={d} size="sm" variant="ghost" onClick={() => nudge(d)} title={`Shift ${d > 0 ? 'right' : 'left'} ${Math.abs(d)}°`}>{d > 0 ? `+${d}` : d}</Button>)}</div>}
      </div>
      <form onSubmit={send} className="flex gap-2">
        <input className="input !py-1 text-sm" type="number" min={0} max={359} placeholder="From °" value={dir} onChange={(e) => setDir(e.target.value)} />
        <input className="input !py-1 text-sm" type="number" min={0} step="0.1" placeholder="kn" value={kn} onChange={(e) => setKn(e.target.value)} />
        <Button size="sm" variant="primary" type="submit">Save</Button>
      </form>
    </section>
  );
}

const LAYERS: [string, string][] = [['ranking', 'Ranking'], ['splits', 'Split times'], ['analysis', 'Statistics'], ['course', 'Course line'], ['marks', 'Mark names'], ['laylines', 'Laylines'], ['trails', 'Trails'], ['labels', 'Boat labels'], ['wind', 'Wind']];

/** Layers of the public player, switched for every viewer at once. */
function ViewerPanel({ r }: { r: RaceDetail }) {
  const act = useAct();
  const hidden = r.hidden ? r.hidden.split(',') : [];
  const save = (layers: string[], all = false) => act(() => api.put(`/api/racing/races/${r.id}/hidden`, { layers, all }), all ? 'Every race of the event shows the same.' : undefined);
  return (
    <section className="card p-4">
      <h2 className="text-sm font-semibold">What viewers see</h2>
      <p className="mb-2 text-xs text-ink-500">Changes the public player within a few seconds.</p>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {LAYERS.map(([k, l]) => {
          const on = !hidden.includes(k);
          return <label key={k} className={cx('flex cursor-pointer items-center gap-2 text-sm', on ? 'text-ink-100' : 'text-ink-500')}><input type="checkbox" checked={on} onChange={() => void save(on ? [...hidden, k] : hidden.filter((x) => x !== k))} />{l}</label>;
        })}
      </div>
      <div className="mt-3"><TwoStep title="Copies these switches to every race of the event" onConfirm={() => void save(hidden, true)}>Use for all races</TwoStep></div>
    </section>
  );
}

const QUICK_MSG = ['Postponement', 'General recall', 'Individual recall', 'Course change', 'Shortened course', 'Race abandoned'];

function MessagesPanel({ r, live }: { r: RaceDetail; live?: Live }) {
  const act = useAct();
  const [body, setBody] = useState(''), tz = useOverview(r.event_id).data?.event.timezone;
  const send = (text: string) => text.trim() && act(() => api.post(`/api/racing/races/${r.id}/messages`, { body: text }), 'Message shown on the player.').then(() => setBody(''));
  return (
    <section className="card p-4">
      <h2 className="mb-2 text-sm font-semibold">Race committee messages</h2>
      <div className="mb-2 flex flex-wrap gap-1">{QUICK_MSG.map((m) => <Button key={m} size="sm" variant="ghost" onClick={() => void send(m)}>{m}</Button>)}</div>
      <form onSubmit={(e) => { e.preventDefault(); void send(body); }} className="flex gap-2">
        <input className="input !py-1 text-sm" placeholder="Message for the player and graphics…" value={body} onChange={(e) => setBody(e.target.value)} />
        <Button size="sm" variant="primary" type="submit">Send</Button>
      </form>
      <ul className="mt-3 max-h-56 space-y-1 overflow-y-auto">
        {live?.messages.map((m) => (
          <li key={m.id} className="group flex items-start gap-2 text-sm">
            <span className="shrink-0 text-xs tabular-nums text-ink-500">{fmtTime(m.t, tz)}</span>
            <span className="text-ink-200">{m.body}</span>
            <button className="invisible ml-auto text-xs text-red-300 group-hover:visible" onClick={() => act(() => api.del(`/api/racing/messages/${m.id}`))}>remove</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- boats ----------

const STATUSES = ['', 'DNF', 'RET', 'DNS', 'DNC', 'OCS', 'UFD', 'BFD', 'NSC', 'DSQ', 'DNE'];

function BoatsTab({ r, live }: { r: RaceDetail; live?: Live }) {
  const [change, setChange] = useState<{ teamId: string; code: string; slot: number; trackerId: number | null } | null>(null);
  const running = live?.race.state === 'live' && r.status !== 'finished' && live.race.startAt != null && !beforeGun(live.race.startAt);
  const ov = useOverview();
  const act = useAct();
  const trackers = ov.data?.trackers ?? [];
  const set = (teamId: string, p: Record<string, unknown>) => act(() => api.put(`/api/racing/races/${r.id}/boats/${teamId}`, p));
  const missing = r.groupTeams.filter((t) => !r.boats.some((b) => b.team_id === t.id));
  return (
    <section className="card overflow-hidden">
      {change && <TrackerChange raceId={r.id} race={r.title} boat={change.code} teamId={change.teamId} slot={change.slot} trackerId={change.trackerId} onClose={() => setChange(null)} />}
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-800 px-4 py-2">
        <h2 className="text-sm font-semibold">Boats ({r.boats.length})</h2>
        <span className="text-xs text-ink-500">From {r.group ?? 'no group'} in Teams &amp; results → Groups. Trackers come from Tracking → Trackers; change them here for this race only.</span>
        <Button size="sm" className="ml-auto" onClick={() => act(() => api.post(`/api/racing/races/${r.id}/boats/fill`), 'Boats and trackers filled from the group.')}>Fill from group &amp; team trackers</Button>
      </div>
      {missing.length > 0 && <div className="border-b border-ink-800 bg-amber-950/30 px-4 py-2 text-sm text-amber-200">Not in this race: {missing.map((t) => t.code).join(', ')}. “Fill from group” adds them.</div>}
      <div className="overflow-x-auto"><table className="tbl min-w-[900px]">
        <thead><tr><th>Boat</th><th>Tracker 1</th><th>Tracker 2</th><th>Tracker 3</th><th>Status</th><th>Penalty s</th><th>In race</th><th /></tr></thead>
        <tbody>
          {r.boats.map((b) => (
            <tr key={b.team_id} className={cx('group', !b.active && 'opacity-50')}>
              <td><b className="text-ink-50">{b.code}</b> <span className="text-ink-400">{b.name}</span></td>
              {(['tracker1_id', 'tracker2_id', 'tracker3_id'] as const).map((k, i) => <td key={k}><TrackerSelect value={b[k]} trackers={realTrackers(trackers, b[k])} onChange={(v) => (running && (b.tracker1_id ?? b.tracker2_id ?? b.tracker3_id) != null ? setChange({ teamId: b.team_id, code: b.code, slot: i + 1, trackerId: v }) : set(b.team_id, { [k]: v }))} /></td>)}
              <td><select aria-label="Status" className={cx('cell', b.committee_status ? 'font-semibold text-red-300' : 'empty')} value={b.committee_status ?? ''} onChange={(e) => set(b.team_id, { committee_status: e.target.value })}>{STATUSES.map((s) => <option key={s} value={s}>{s || 'Racing'}</option>)}</select></td>
              <td><input aria-label="Penalty in seconds" className="cell !w-20 tabular-nums" type="number" defaultValue={b.penalty_s || ''} onBlur={(e) => Number(e.target.value || 0) !== b.penalty_s && set(b.team_id, { penalty_s: Number(e.target.value || 0) })} /></td>
              <td><input type="checkbox" checked={!!b.active} onChange={(e) => set(b.team_id, { active: e.target.checked })} /></td>
              <td className="pr-4 num"><button className="invisible text-xs text-red-300 group-hover:visible" onClick={() => act(() => api.del(`/api/racing/races/${r.id}/boats/${b.team_id}`))}>remove</button></td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </section>
  );
}

// ---------- course ----------

function MarkPick({ marks, v, onChange }: { marks: Mark[]; v: number | undefined; onChange: (x: number) => void }) {
  return (
    <select className="input !py-1 text-sm" value={v || ''} onChange={(e) => onChange(Number(e.target.value))}>
      <option value="">choose…</option>
      {marks.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
    </select>
  );
}

function CourseTab({ r }: { r: RaceDetail }) {
  const act = useAct();
  const ov = useOverview();
  const tpl = useQuery({ queryKey: ['racing', 'templates'], queryFn: () => api.get<Template[]>('/api/racing/templates'), staleTime: Infinity });
  const [tid, setTid] = useState('windward_leeward');
  const [laps, setLaps] = useState(2);
  const [rounding, setRounding] = useState('');
  const [afterGate, setAfterGate] = useState(false);
  const [el, setEl] = useState<Record<string, number | [number, number]>>({});
  const [from, setFrom] = useState('');
  const [look, setLook] = useState<number | null>(null);
  const [spare, setSpare] = useState('');
  const t = tpl.data?.find((x) => x.id === tid);
  const marks = r.marks.filter((m) => !m.name.startsWith('SIM ') || [...r.course, ...r.courses.flatMap((c) => c.points)].some((p) => p.mark_a_id === m.id || p.mark_b_id === m.id));
  const markName = (id: number | null) => marks.find((m) => m.id === id)?.name ?? '—';
  const others = useMemo(() => (ov.data?.stages ?? []).flatMap((s) => s.groups.flatMap((g) => g.races.filter((x) => x.hasCourse && x.id !== r.id).map((x) => ({ id: x.id, label: `${s.name} · ${g.name} · R${x.raceNo}` })))), [ov.data, r.id]);

  // the current course fills the builder's picks where it can (start line, finish line)
  useEffect(() => {
    const s = r.course.find((p) => p.kind === 'start_line'), f = r.course.find((p) => p.kind === 'finish_line');
    setEl((o) => ({ ...(s ? { start: [s.mark_a_id!, s.mark_b_id!] as [number, number] } : {}), ...(f ? { finish: [f.mark_a_id!, f.mark_b_id!] as [number, number] } : {}), ...o }));
  }, [r.course]);

  const shown = r.courses.find((c) => c.id === look) ?? r.courses.find((c) => c.active);
  const points = shown && !shown.active ? shown.points : r.course;
  const build = { template: tid, laps, finishAfterGate: !!t?.options.finishAfterGate && afterGate, rounding: rounding || null, elements: el };

  return (
    <div className="space-y-4">
    <CourseList r={r} look={shown?.id ?? null} onLook={setLook} />
    <div className="grid gap-4 xl:grid-cols-2">
      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold">{shown ? shown.name : 'Course'} {shown && <span className="ml-1 font-normal text-ink-400">{shown.active ? 'in use' : 'waiting'}</span>}</h2>
        {!points.length ? <Empty title="No course yet">Build it from a template on the right, or copy it from another race.</Empty> : (
          <ol className="space-y-1">
            {points.map((p, i) => (
              <li key={p.id ?? i} className="flex items-center gap-3 rounded-md bg-ink-900 px-3 py-2 text-sm">
                <span className="w-6 text-right font-bold text-ink-500">{i + 1}</span>
                <span className="font-semibold text-ink-50">{p.label}</span>
                <Badge>{p.kind.replace('_', ' ')}</Badge>
                <span className="ml-auto text-xs text-ink-400">{markName(p.mark_a_id)}{p.mark_b_id ? ` ↔ ${markName(p.mark_b_id)}` : ''}{p.rounding ? ` · leave to ${p.rounding}` : ''}</span>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-4 flex gap-2">
          <select className="input !py-1 text-sm" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Copy the course of…</option>{others.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
          <Button size="sm" disabled={!from} onClick={() => act(() => api.post(`/api/racing/races/${r.id}/course/copy`, { from: Number(from) }), 'Course copied.')}>Copy</Button>
        </div>
      </section>
      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold">Build from a template</h2>
        {!marks.length && <p className="mb-3 text-sm text-amber-300">Add the buoys first (Buoys &amp; committee boat, key M).</p>}
        <div className="mb-3 flex flex-wrap gap-2">
          {tpl.data?.map((x) => <button key={x.id} onClick={() => setTid(x.id)} title={x.description} className={cx('rounded-md border px-3 py-1.5 text-sm', tid === x.id ? 'border-accent-400 bg-accent-500/15 text-accent-200' : 'border-ink-700 text-ink-300 hover:border-ink-500')}>{x.label}</button>)}
        </div>
        {t && <p className="mb-3 text-xs text-ink-500">{t.description}</p>}
        <div className="mb-3 flex flex-wrap gap-3">
          <label className="text-sm text-ink-400">Laps <input className="input !w-20 !py-1" type="number" min={1} max={20} value={laps} onChange={(e) => setLaps(Number(e.target.value))} /></label>
          {t?.options.finishAfterGate && <label className="flex items-center gap-2 text-sm text-ink-400"><input type="checkbox" checked={afterGate} onChange={(e) => setAfterGate(e.target.checked)} /> finish after the last gate</label>}
          <label className="text-sm text-ink-400">Leave marks to <select className="input !py-1" value={rounding} onChange={(e) => setRounding(e.target.value)}><option value="">either side</option><option value="port">port</option><option value="starboard">starboard</option></select></label>
        </div>
        <div className="space-y-2">
          {t?.roles.map((role) => (
            <div key={role.key} className="grid grid-cols-[1fr_auto] items-center gap-2 text-sm">
              <span className="text-ink-300">{role.label}</span>
              {role.pair ? (
                <div className="flex gap-1">
                  {[0, 1].map((i) => <MarkPick key={i} marks={marks} v={(el[role.key] as [number, number] | undefined)?.[i]} onChange={(x) => setEl((o) => { const cur = (Array.isArray(o[role.key]) ? [...(o[role.key] as number[])] : [0, 0]) as [number, number]; cur[i] = x; return { ...o, [role.key]: cur }; })} />)}
                </div>
              ) : <MarkPick marks={marks} v={el[role.key] as number | undefined} onChange={(x) => setEl((o) => ({ ...o, [role.key]: x }))} />}
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="primary" title="Replaces the points of the course in use" onClick={() => act(() => api.post(`/api/racing/races/${r.id}/course/template`, build), 'Course built.').then(() => setLook(null))}>{r.course.length ? 'Replace the course in use' : 'Build course'}</Button>
          {r.course.length > 0 && (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.post<{ id: number }>(`/api/racing/races/${r.id}/courses`, { name: spare.trim() || `${t?.label ?? 'Course'} · ${laps} laps`, ...build }), 'Spare course ready.').then((x: any) => { if (x?.id) { setLook(x.id); setSpare(''); } }); }}>
              <input className="input !w-44 !py-1 text-sm" placeholder={`${t?.label ?? 'Course'} · ${laps} laps`} value={spare} onChange={(e) => setSpare(e.target.value)} aria-label="Name of the spare course" />
              <Button type="submit">Save as spare</Button>
            </form>
          )}
        </div>
      </section>
    </div>
    </div>
  );
}

/** The courses prepared for this race. One press puts another in use, also while the boats are racing. */
function CourseList({ r, look, onLook }: { r: RaceDetail; look: number | null; onLook: (id: number | null) => void }) {
  const act = useAct();
  const { ask, dialog } = useConfirm();
  if (!r.courses.length) return null;
  const gates = (c: RaceCourse) => c.points.filter((p) => p.kind !== 'extra_mark').map((p) => p.short_name || p.label).join(' · ');
  return (
    <section className="card overflow-hidden">
      {dialog}
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-800 px-4 py-2">
        <h2 className="text-sm font-semibold">Courses for this race ({r.courses.length})</h2>
        <span className="text-xs text-ink-500">Switching recalculates the ranking and the split times.</span>
      </div>
      <ul className="divide-y divide-ink-800">
        {r.courses.map((c) => (
          <li key={c.id} className={cx('flex flex-wrap items-center gap-3 px-4 py-2', c.id === look && 'bg-ink-900')}>
            <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', c.active ? 'bg-emerald-400' : 'bg-ink-700')} />
            <InlineText value={c.name} onSave={(v) => v && act(() => api.patch(`/api/racing/races/${r.id}/courses/${c.id}`, { name: v }))} className="font-semibold text-ink-50" />
            <button onClick={() => onLook(c.id)} className="min-w-0 flex-1 truncate text-left text-xs text-ink-400 hover:text-ink-100" title="Show its points below">{gates(c)}</button>
            {c.active ? <Badge tone="ok">In use</Badge> : <Button size="sm" variant="primary" onClick={() => void act(() => api.post(`/api/racing/races/${r.id}/courses/${c.id}/use`), `${c.name} is in use.`).then(() => onLook(null))}>Use this course</Button>}
            <Button size="sm" variant="ghost" onClick={() => act(() => api.post<{ id: number }>(`/api/racing/races/${r.id}/courses`, { name: `${c.name} (copy)`.slice(0, 60), from: c.id }), 'Copied as a spare.')}>Copy</Button>
            <Button size="sm" variant="ghost" className="text-red-300" disabled={c.active} title={c.active ? 'In use' : ''} onClick={async () => { if (await ask(`Delete ${c.name}?`, 'Only this spare course is removed.', 'Delete')) void act(() => api.del(`/api/racing/races/${r.id}/courses/${c.id}`)); }}>Delete</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- split times and how sure they are ----------

const GRADE: Record<PassingCheck['grade'], { label: string; cell: string }> = {
  ok: { label: 'Sure', cell: 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25' },
  manual: { label: 'By hand', cell: 'bg-accent-500/20 text-accent-300 hover:bg-accent-500/30' },
  uncertain: { label: 'Unsure', cell: 'bg-amber-500/25 text-amber-200 hover:bg-amber-500/40' },
  error: { label: 'Doubtful', cell: 'bg-red-500/25 text-red-200 hover:bg-red-500/40' },
  missed: { label: 'Not counted', cell: 'bg-red-500/10 text-red-300 ring-1 ring-inset ring-red-400 hover:bg-red-500/20' },
};

function SplitsTab({ r, live }: { r: RaceDetail; live?: Live }) {
  const act = useAct();
  const toast = useToast();
  const checks = useChecks(r.id);
  const frame = useRef<HTMLIFrameElement>(null);
  const [pick, setPick] = useState<{ boat: string; index: number } | null>(null);
  const [edit, setEdit] = useState('');
  const seek = (boat: string, t: number) => frame.current?.contentWindow?.postMessage({ type: 'race-seek', t: t - 20_000, boat }, window.location.origin);
  if (!live || checks.isLoading) return <Loading />;
  if (checks.error) return <ErrorBox error={checks.error} onRetry={() => checks.refetch()} />;
  const { course, boats } = checks.data!;
  const gun = live.race.startAt ? Date.parse(live.race.startAt) : null;
  const time = (at: number) => (gun != null ? fmtDur((at - gun) / 1000) : fmtTime(at));
  const of = (boat: string, index: number) => boats[boat]?.find((c) => c.index === index);
  const all = Object.values(boats).flat();
  const cur = pick && of(pick.boat, pick.index), who = live.actors.find((a) => a.id === pick?.boat);
  const choose = (boat: string, index: number, c?: PassingCheck) => { setPick({ boat, index }); setEdit(c?.at != null && gun != null ? fmtDur((c.at - gun) / 1000) : ''); if (c?.at != null) seek(boat, c.at); };
  const put = (at: number | null, ok: string) => pick && act(() => api.put(`/api/racing/races/${r.id}/passings`, { teamId: pick.boat, waypointNo: pick.index + 1, at }), ok);
  const saveEdit = () => { const s = parseDur(edit); if (s == null || gun == null) { toast.error('A time from the gun, e.g. 12:22 or 1:02:03.'); return; } void put(gun + s * 1000, 'Time saved.'); };
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_440px]">
      <section className="card min-w-0 self-start overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-ink-800 px-4 py-2">
          <h2 className="text-sm font-semibold">Mark roundings</h2>
          {(Object.keys(GRADE) as PassingCheck['grade'][]).map((g) => <span key={g} className="flex items-center gap-1.5 text-xs text-ink-400"><span className={cx('h-3 w-3 rounded-sm', GRADE[g].cell.split(' hover')[0])} />{GRADE[g].label} <b className="text-ink-200">{all.filter((c) => c.grade === g).length}</b></span>)}
        </div>
        {!course.length ? <div className="p-6"><Empty title="No course yet">Set it in Courses.</Empty></div> : (
          <div className="overflow-x-auto"><table className="w-full border-separate border-spacing-1 text-sm">
            <thead className="text-xs font-medium text-ink-500"><tr><th className="px-3 py-1 text-left">Boat</th>{course.map((c) => <th key={c.index} className="px-1 text-center" title={c.label}>{c.shortName || c.label}</th>)}</tr></thead>
            <tbody>
              {live.actors.map((a) => (
                <tr key={a.id}>
                  <td className="whitespace-nowrap px-3"><Colour c={a.color} /><b className="text-ink-50">{a.sail}</b></td>
                  {course.map((p) => {
                    const c = of(a.id, p.index), on = pick?.boat === a.id && pick.index === p.index;
                    return <td key={p.index} className="p-0"><button onClick={() => choose(a.id, p.index, c)} title={c?.reason ?? (c ? GRADE[c.grade].label : 'Not there yet')}
                      className={cx('block w-full min-w-16 rounded px-2 py-1.5 text-center tabular-nums', c ? GRADE[c.grade].cell : 'bg-ink-900 text-ink-600 hover:bg-ink-800', on && 'outline outline-2 outline-accent-400')}>{c?.at != null && c.grade !== 'missed' ? time(c.at) : c?.grade === 'missed' ? '?' : '·'}</button></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <p className="border-t border-ink-800 px-4 py-2 text-xs text-ink-500">Click a time to see that moment on the map, then confirm or correct it.</p>
      </section>
      <section className="card self-start overflow-hidden">
        <iframe ref={frame} title="The moment on the map" src={`/player.html?race=${r.id}&embed=1`} className="block h-80 w-full border-0" />
        <div className="space-y-3 border-t border-ink-800 p-4">
          {!pick || !who ? <p className="text-sm text-ink-400">Nothing chosen yet.</p> : (
            <>
              <div className="text-sm"><b className="text-ink-50">{who.sail}</b> <span className="text-ink-400">at {course[pick.index]?.label}</span>{cur && <span className={cx('ml-2 rounded px-1.5 py-0.5 text-xs font-semibold', GRADE[cur.grade].cell.split(' hover')[0])}>{GRADE[cur.grade].label}</span>}
                {cur?.reason && <p className="mt-1 text-ink-300">{cur.reason[0].toUpperCase() + cur.reason.slice(1)}.</p>}
                {!cur && <p className="mt-1 text-ink-400">Not rounded yet. You can enter a time by hand.</p>}
              </div>
              {cur?.grade === 'missed' && cur.at != null && <Button variant="primary" onClick={() => void put(cur.at, 'Rounding counted.')}>Count it at {time(cur.at)}</Button>}
              {(cur?.grade === 'uncertain' || cur?.grade === 'error') && <Button variant="primary" onClick={() => void put(cur.at, 'Confirmed.')}>Confirm {time(cur.at!)}</Button>}
              <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); saveEdit(); }}>
                <input className="input !w-24 !py-1 text-sm" aria-label="Time from the gun" placeholder="mm:ss" value={edit} disabled={gun == null} onChange={(e) => setEdit(e.target.value)} />
                <Button size="sm" type="submit" disabled={gun == null}>Save time</Button>
                {cur?.grade === 'manual' && <Button size="sm" type="button" variant="ghost" onClick={() => void put(null, 'Back to the detected time.')}>Back to detected</Button>}
                {cur?.at != null && <Button size="sm" type="button" variant="ghost" onClick={() => seek(pick.boat, cur.at!)}>Show again</Button>}
              </form>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

// ---------- results ----------

function ResultsTab({ r, live, tz }: { r: RaceDetail; live?: Live; tz?: string }) {
  const act = useAct();
  const { ask, dialog } = useConfirm();
  if (!live) return <Loading />;
  const marks = live.course.filter((c) => c.kind !== 'extra_mark');
  const allDone = live.actors.every((a) => a.status === 'finished' || a.committeeStatus);
  return (
    <section className="card overflow-hidden">
      {dialog}
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-800 px-4 py-2">
        <h2 className="text-sm font-semibold">Results</h2><span className="hidden text-xs text-ink-500 lg:inline">Times from the gun. Click a time to correct it.</span>
        {r.results_sent_at ? <Badge tone="ok">Sent {fmtTime(r.results_sent_at, tz)}</Badge> : <Badge>Not sent yet</Badge>}
        <div className="ml-auto flex gap-2">
          <a className="rounded-md px-3 py-1 text-xs text-ink-300 hover:bg-ink-800" href={`/api/racing/races/${r.id}/results.csv`}>CSV</a>
          <a className="rounded-md px-3 py-1 text-xs text-ink-300 hover:bg-ink-800" href={`/api/racing/races/${r.id}/tracks.gpx`}>Tracks GPX</a>
          <Button size="sm" variant="primary" disabled={!r.fleet_id}
            title={r.fleet_id ? `Writes the points into Teams & results → Results, ${r.group}, column R${r.race_no}` : 'Not in a group'}
            onClick={async () => { if (allDone || await ask('Not every boat has finished', 'Boats still racing get no points yet. Send anyway? You can send again later.', 'Send', false)) void act(() => api.post(`/api/racing/races/${r.id}/results`), `Results written to ${r.group} R${r.race_no}.`); }}>
            {r.fleet_id ? `Send to vMix results (${r.group} · R${r.race_no})` : 'Not in a group: no vMix results'}
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr><th>#</th><th>Boat</th><th>Status</th><th className="num">Elapsed</th><th className="num">Corrected</th>{marks.map((m) => <th key={m.index} className="num">{m.shortName || m.label}</th>)}</tr>
          </thead>
          <tbody>
            {live.actors.map((a) => (
              <tr key={a.id}>
                <td className="font-bold">{a.rank ?? '–'}</td>
                <td><b>{a.sail}</b> <span className="text-ink-400">{a.name}</span></td>
                <td>{statusBadge(a)}</td>
                <td className="num">{fmtDur(a.elapsedS)}</td>
                <td className="num">{a.finishedAt && a.penaltyS ? fmtDur((a.elapsedS ?? 0) + a.penaltyS) : '—'}</td>
                {marks.map((m) => <PassingCell key={m.index} raceId={r.id} a={a} index={m.index} start={live.race.startAt} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Time at a course point, from the gun; a click corrects it (empty = back to the detected time). */
function PassingCell({ raceId, a, index, start }: { raceId: number; a: Actor; index: number; start: string | null }) {
  const act = useAct();
  const toast = useToast();
  const [edit, setEdit] = useState<string | null>(null);
  const p = a.passings.find((x) => x.index === index);
  const gun = start ? Date.parse(start) : null;
  const shown = p && gun != null ? fmtDur((Date.parse(p.at) - gun) / 1000) : '';
  const save = () => {
    const v = (edit ?? '').trim();
    setEdit(null);
    if (gun == null || v === shown || (!v && !p?.edited)) return;
    const s = v ? parseDur(v) : null;
    if (v && s == null) { toast.error('A time from the gun, e.g. 12:22 or 1:02:03.'); return; }
    void act(() => api.put(`/api/racing/races/${raceId}/passings`, { teamId: a.id, waypointNo: index + 1, at: s == null ? null : gun + s * 1000 }), s == null ? 'Back to the detected time.' : 'Time corrected.');
  };
  return (
    <td className="num text-ink-300">
      {edit != null
        ? <input autoFocus className="input !w-20 !px-1.5 !py-0.5 text-right text-xs" value={edit} placeholder="mm:ss" onChange={(e) => setEdit(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEdit(null); }} />
        : <button disabled={gun == null} onClick={() => setEdit(shown)} className={cx('rounded px-1.5 py-0.5 hover:bg-ink-800', p?.edited && 'font-semibold text-amber-300')} title={p?.edited ? 'Corrected by hand. Clear it to go back to the detected time.' : 'Click to correct'}>{shown || '—'}</button>}
    </td>
  );
}

// ---------- analytics ----------

interface Analysis {
  wind: { median: number | null; min: number | null; max: number | null; shifts: { t: number; from: number; to: number }[]; upwindTwa: number | null; downwindTwa: number | null };
  start: { lineLengthM: number | null; biasDeg: number | null; favoured: string | null; advantageM: number | null; boats: { id: string; distToLineM: number | null; sogAtGunKn: number | null; crossedAfterS: number | null; ocs: boolean; rankAtFirstMark: number | null }[] } | null;
  legs: { leg: number; from: string; to: string; type: string; lengthM: number }[];
  boats: { id: string; name: string; totals: { sailedM: number; avgSogKn: number; maxSogKn: number; tacks: number; gybes: number; avgTackLossM: number | null; avgGybeLossM: number | null; leadMs: number }; legs: { leg: number; timeS: number; avgVmgKn: number | null; legRank: number | null; gained: number | null }[] }[];
}

function AnalyticsTab({ id, live }: { id: number; live?: Live }) {
  const q = useQuery({ queryKey: ['racing', 'analytics', id], queryFn: () => api.get<Analysis>(`/api/racing/races/${id}/analytics`), refetchInterval: 10_000 });
  if (q.isLoading) return <Loading label="Analysing the race…" />;
  if (q.error) return <ErrorBox error={q.error} />;
  const a = q.data!;
  const sail = (bid: string) => live?.actors.find((x) => x.id === bid)?.sail ?? bid.slice(0, 4);
  const color = (bid: string) => live?.actors.find((x) => x.id === bid)?.color ?? '#888';
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {[
          ['Wind (median)', a.wind.median != null ? `${Math.round(a.wind.median)}°` : '—'],
          ['Range', a.wind.min != null ? `${Math.round(a.wind.min)}–${Math.round(a.wind.max!)}°` : '—'],
          ['Shifts', a.wind.shifts?.length ?? 0],
          ['Upwind TWA', a.wind.upwindTwa != null ? `${Math.round(a.wind.upwindTwa)}°` : '—'],
          ['Start line', a.start?.lineLengthM != null ? `${a.start.lineLengthM} m` : '—'],
          ['Line bias', a.start?.biasDeg != null ? `${a.start.biasDeg}° ${a.start.favoured === 'A' ? 'pin' : 'boat'} end` : '—'],
        ].map(([l, v]) => <div key={l as string} className="card px-4 py-3"><div className="text-xs text-ink-500">{l}</div><div className="text-xl font-bold tabular-nums">{v}</div></div>)}
      </div>
      <section className="card overflow-x-auto">
        <h2 className="border-b border-ink-800 px-4 py-2.5 text-sm font-semibold">Boats</h2>
        <table className="tbl">
          <thead>
            <tr><th>Boat</th><th className="num">Sailed</th><th className="num">Avg</th><th className="num">Max</th><th className="num">Tacks</th><th className="num">Gybes</th><th className="num">Tack loss</th><th className="num">Led</th><th className="num">At gun</th><th className="num">Crossed</th>{a.legs.map((l) => <th key={l.leg} className="num" title={`${l.from} → ${l.to}, ${l.lengthM} m`}>L{l.leg} {l.type === 'upwind' ? '↑' : l.type === 'downwind' ? '↓' : ''}</th>)}</tr>
          </thead>
          <tbody>
            {a.boats.map((b) => {
              const s = a.start?.boats.find((x) => x.id === b.id);
              return (
                <tr key={b.id}>
                  <td><Colour c={color(b.id)} /><b>{sail(b.id)}</b></td>
                  <td className="num">{(b.totals.sailedM / 1000).toFixed(2)} km</td>
                  <td className="num">{b.totals.avgSogKn} kn</td>
                  <td className="num">{b.totals.maxSogKn} kn</td>
                  <td className="num">{b.totals.tacks}</td>
                  <td className="num">{b.totals.gybes}</td>
                  <td className="num">{b.totals.avgTackLossM != null ? `${b.totals.avgTackLossM} m` : '—'}</td>
                  <td className="num">{fmtDur(b.totals.leadMs / 1000)}</td>
                  <td className="num">{s ? <>{s.distToLineM != null ? `${s.distToLineM} m` : '—'} {s.ocs && <Badge tone="error">OCS</Badge>}</> : '—'}</td>
                  <td className="num">{s?.crossedAfterS != null ? `+${s.crossedAfterS}s` : '—'}</td>
                  {a.legs.map((l) => { const x = b.legs.find((y) => y.leg === l.leg); return <td key={l.leg} className="num" title={x?.avgVmgKn != null ? `VMG ${x.avgVmgKn} kn` : ''}>{x ? <>{fmtDur(x.timeS)} <span className={cx((x.gained ?? 0) > 0 ? 'text-emerald-400' : (x.gained ?? 0) < 0 ? 'text-red-400' : 'text-ink-500')}>{x.legRank ? `(${x.legRank})` : ''}</span></> : '—'}</td>; })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
