import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Button, cx, Empty, ErrorBox, Field, Loading, Modal, useConfirm, useToast } from '../../components/ui';
import { Colour, Icon, Menu, MenuItem, PageHead, Pill, PillTone, Popover, Search, Tabs } from '../../components/kit';
import { SignalTable } from './Signals';
import { ProfileDialog } from './TrackerProfile';
import { TrackerList } from './Trackers';
import { eventDates, NotCurrent, PlanDay } from './Events';
import { dayKey, dayName, eventDays, fmtAge, fmtTime, allRaces, Mark, Overview, Participant, RaceItem, Relay, underWay, raceShow, RaceShow, ownMarks, realTrackers, setupPath, testPath, showLabel, Stage, toZonedInput, zonedMs, Tracker, trackerFresh, trackerName, useAct, useOverview } from './data';
import { useSetupSteps } from './SetupGraphics';
import { copyText } from '../../copy';
import { parsePosition } from './position';

function Page({ title, sub, actions, children }: { title: string; sub?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  return <div className="space-y-4"><PageHead title={title} sub={sub} actions={actions} />{children}</div>;
}

function useOv(eventId?: string): [Overview | undefined, React.ReactNode] {
  const ov = useOverview(eventId);
  if (ov.isLoading) return [undefined, <Loading key="l" />];
  if (ov.error) return [undefined, <ErrorBox key="e" error={ov.error} onRetry={() => ov.refetch()} />];
  return [ov.data, null];
}

/** How far the setup is, and the way into it. */
function SetupButton({ ov }: { ov: Overview }) {
  const { steps } = useSetupSteps(ov), done = steps.filter((x) => x.ok).length, next = steps.find((x) => !x.ok);
  return (
    <Link to={setupPath(ov.event.id)} title={next ? `Next: ${next.label}, ${next.note.toLowerCase()}` : 'Teams, groups, crews, graphics, vMix, trackers, buoys, course and races'} className="flex h-8 items-center gap-2 rounded-md border border-ink-700 px-2.5 text-sm font-medium text-ink-200 hover:bg-ink-800">
      <span className="h-1.5 w-12 overflow-hidden rounded-full bg-ink-700"><span className="block h-full rounded-full bg-emerald-500" style={{ width: `${(done / steps.length) * 100}%` }} /></span>Setup {done}/{steps.length}
    </Link>
  );
}

// ---------- races ----------

type Show = 'all' | 'live' | 'upcoming' | 'replay';
type By = 'stage' | 'day' | 'state';
/** One race as a row, with what the row shows about its group. */
interface Row { r: RaceItem; label: string; stage: string; codes: string[] }
interface Section { key: string; name: string; today?: boolean; rows: Row[]; colour: string; open: boolean; add?: React.ReactNode; empty?: string }
const COLOURS = ['#3a6ff2', '#00a884', '#e8912d', '#a25ddc', '#e2445c', '#0ea5c6', '#7a8794'];

export function RaceBoardPage() {
  const { eventId } = useParams();
  const [ov, fallback] = useOv(eventId);
  const [plan, setPlan] = useState<string | null>(null);
  const [show, setShow] = useState<Show>('all');
  const [by, setBy] = useState<By>('day');
  const [q, setQ] = useState('');
  const [rehearse, setRehearse] = useState(false);
  const nav = useNavigate();
  const act = useAct();
  if (!ov) return <>{fallback}</>;
  const tz = ov.event.timezone, today = dayKey(Date.now(), tz);
  const all: Row[] = [
    ...ov.stages.flatMap((s) => s.groups.flatMap((g) => g.races.map((r) => ({ r, label: `${g.name} · Race ${r.raceNo}`, stage: s.name, codes: g.teams.map((t) => t.code) })))),
    ...ov.otherRaces.map((r) => ({ r, label: r.name, stage: 'Not in a group', codes: [] })),
  ].sort((a, b) => (a.r.startAt ?? Infinity) - (b.r.startAt ?? Infinity) || a.r.id - b.r.id);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = all.filter(({ r, label, stage, codes }) => (show === 'all' || r.state === show) && words.every((w) => `${label} ${stage} ${codes.join(' ')}`.toLowerCase().includes(w)));
  const narrowed = show !== 'all' || words.length > 0;
  const ahead = (l: Row[]) => l.some(({ r }) => r.state === 'live' || r.state === 'upcoming');

  let sections: Section[];
  if (by === 'stage') {
    sections = ov.stages.map((s, i) => {
      const mine = rows.filter(({ r }) => s.groups.some((g) => g.races.some((x) => x.id === r.id)));
      return { key: s.id, name: s.name, rows: mine, colour: COLOURS[i % COLOURS.length], open: ahead(mine), empty: s.groups.length ? 'No races yet.' : 'No groups yet. Create them in Event setup.', add: s.groups.length > 0 && <AddRace stage={s} /> };
    });
    const other = rows.filter(({ r }) => ov.otherRaces.some((x) => x.id === r.id));
    if (other.length) sections.push({ key: 'other', name: 'Not in a group', rows: other, colour: COLOURS[6], open: ahead(other) });
  } else if (by === 'day') {
    // every day of the event, also one without races yet; days with races outside the planned ones join in
    const has = new Map<string, Row[]>();
    for (const x of rows) { const k = x.r.startAt ? dayKey(x.r.startAt, tz) : ''; has.set(k, [...(has.get(k) ?? []), x]); }
    const starts = all.map((x) => x.r.startAt).filter((x): x is number => x != null);
    const sailed = [...new Set(starts.map((t) => dayKey(t, tz)))], planned = ov.event.startsOn ? eventDays({ ...ov.event, from: null, to: null }) : [];
    const days = [...new Set([...planned, ...sailed])].sort();
    sections = days.map((d, i) => ({ key: d, name: `Day ${i + 1} · ${dayName(d)}`, today: d === today, rows: has.get(d) ?? [], colour: d === today ? COLOURS[4] : COLOURS[0], open: d === today || ahead(has.get(d) ?? []), empty: 'No races planned.', add: <PlanButton onClick={() => setPlan(d)} /> }));
    if (has.get('')?.length) sections.push({ key: 'none', name: 'No start time yet', rows: has.get('')!, colour: COLOURS[6], open: true });
  } else {
    const m = new Map<RaceShow, Row[]>();
    for (const x of rows) { const k = raceShow(x.r); m.set(k, [...(m.get(k) ?? []), x]); }
    sections = [...m].map(([k, l]) => ({ key: k, name: showLabel[k], rows: l, colour: k === 'live' ? COLOURS[4] : k === 'upcoming' ? COLOURS[0] : COLOURS[6], open: ahead(l) }));
  }
  if (narrowed) sections = sections.filter((s) => s.rows.length).map((s) => ({ ...s, open: true }));
  // nothing ahead (a rehearsal does not count): the last races sailed are the ones wanted
  else if (!sections.some((s) => s.open && s.rows.some(({ r }) => !r.rehearsal))) { const last = [...sections].reverse().find((s) => s.rows.some(({ r }) => !r.rehearsal)) ?? sections[by === 'day' ? 0 : sections.length - 1]; if (last) last.open = true; }

  const count = (k: Show) => (k === 'all' ? all.length : all.filter(({ r }) => r.state === k).length);
  return (
    <Page title={ov.event.name} sub={<><Link to="/racing/events" className="hover:text-ink-100 hover:underline">All events</Link> · {eventDates({ ...ov.event, year: new Date().getFullYear(), from: first(all, 1), to: first(all, -1) })} · times in {tz.replace(/^.*\//, '').replace(/_/g, ' ')}</>} actions={<>
      <SetupButton ov={ov} />
      {ov.event.active && <Menu label="Event" width={300} items={[
        { label: 'Rehearsal with simulated boats…', onClick: () => setRehearse(true) },
        { label: ov.autoResults ? 'Stop sending results by itself' : 'Send results to vMix by itself', onClick: () => void act(() => api.put('/api/racing/auto-results', { on: !ov.autoResults }), ov.autoResults ? 'Results are sent by hand.' : 'Every finished race sends its points to Results.') },
      ]} />}
      <Button className="!h-8 !py-0" title="Lay buoys on the map and let boats sail by themselves: for a demonstration or to try the 3D" onClick={() => nav(testPath(ov.event.id))}>Test race</Button>
      <Button className="!h-8 !py-0" onClick={() => setPlan(ov.event.startsOn && ov.event.startsOn > today ? ov.event.startsOn : today)}>Plan a day</Button>
      <NewRace ov={ov} />
    </>}>
      {!ov.event.active && <NotCurrent event={ov.event} />}
      <Tabs label="Races by state" value={show} onChange={setShow} items={[{ key: 'all', label: 'All', count: count('all') }, { key: 'live', label: 'Live', count: count('live') }, { key: 'upcoming', label: 'Upcoming', count: count('upcoming') }, { key: 'replay', label: 'Replay', count: count('replay') }]}
        right={<>
          <Search value={q} onChange={setQ} placeholder="Race or team" />
          <label className="flex items-center gap-1.5 text-sm text-ink-500">Group by<select className="input !h-8 !w-auto !py-0" value={by} onChange={(e) => setBy(e.target.value as By)}><option value="day">Day</option><option value="stage">Stage</option><option value="state">State</option></select></label>
        </>} />
      {sections.map((s) => <RaceSection key={`${by}${s.key}`} s={s} tz={tz} narrowed={narrowed} by={by} />)}
      {!sections.length && <Empty title="No races here">{narrowed ? 'Change the search or the view above.' : 'Create groups first, then add a race.'}</Empty>}
      <Rehearsal ov={ov} open={rehearse} onClose={() => setRehearse(false)} />
      {plan && <PlanDay ov={ov} day={plan} onClose={() => setPlan(null)} />}
    </Page>
  );
}
/** Start of the first (1) or the last (-1) race. */
const first = (l: Row[], way: 1 | -1) => { const t = l.map(({ r }) => r.startAt).filter((x): x is number => x != null); return t.length ? (way > 0 ? Math.min(...t) : Math.max(...t)) : null; };
const PlanButton = ({ onClick }: { onClick: () => void }) => <button onClick={onClick} className="flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-sm text-ink-500 hover:bg-ink-800 hover:text-ink-50"><Icon name="plus" size={14} />Add races</button>;

/** A coloured, foldable block of races. */
function RaceSection({ s, tz, narrowed, by }: { s: Section; tz: string; narrowed: boolean; by: By }) {
  const [mine, setMine] = useState<boolean | null>(null); // null = as suggested
  const open = narrowed || (mine ?? s.open);
  const live = s.rows.filter(({ r }) => raceShow(r) === 'live').length;
  // on a race day the page opens at today, however many days went before
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (s.today && !narrowed && box.current && box.current.getBoundingClientRect().top > window.innerHeight / 2) box.current.scrollIntoView({ block: 'center' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section ref={box}>
      <div className="flex h-10 items-center gap-2">
        <button onClick={() => setMine(!open)} aria-expanded={open} className="flex min-w-0 items-center gap-1.5 rounded-md py-1 pr-2 text-left hover:bg-ink-800">
          <Icon name="chevron" className={cx('transition-transform', open && 'rotate-90')} />
          <h2 className="truncate text-[15px] font-semibold" style={{ color: `color-mix(in srgb, ${s.colour} 75%, rgb(var(--ink-50)))` }}>{s.name}</h2>
          <span className="shrink-0 text-xs text-ink-500">{s.rows.length} {s.rows.length === 1 ? 'race' : 'races'}</span>
        </button>
        {s.today && <Pill tone="amber">Today</Pill>}
        {live > 0 && <Pill tone="live">{live} live</Pill>}
        <span className="ml-auto">{s.add}</span>
      </div>
      {open && (s.rows.length ? <RaceTable rows={s.rows} tz={tz} colour={s.colour} by={by} /> : <p className="rounded-lg border border-dashed border-ink-700 px-4 py-2.5 text-sm text-ink-500">{s.empty}</p>)}
    </section>
  );
}

const TONE: Record<RaceShow, PillTone> = { live: 'live', prestart: 'amber', waiting: 'amber', upcoming: 'blue', replay: 'green', nodata: 'grey', cancelled: 'grey' };
const WHY: Partial<Record<RaceShow, string>> = { waiting: 'It is time for this race, but none of its trackers has been heard yet', nodata: 'The start is over and no positions of its boats are stored', upcoming: 'Can be watched from half an hour before the start', prestart: 'The boats can be watched; the gun has not gone yet' };
export const RaceState = ({ state }: { state: RaceShow }) => <Pill tone={TONE[state]} title={WHY[state]} className="w-20">{showLabel[state]}</Pill>;
const WATCH = 'inline-flex h-7 w-24 items-center justify-center gap-1.5 rounded-md text-[13px] font-semibold';

function RaceTable({ rows, tz, colour, by }: { rows: Row[]; tz: string; colour: string; by: By }) {
  const act = useAct();
  const nav = useNavigate();
  const { ask, dialog } = useConfirm();
  const open = (r: RaceItem, tab = '') => nav(`/racing/race/${r.id}${tab && `/${tab}`}`);
  const setStart = (r: RaceItem, v: string) => act(() => api.patch(`/api/racing/races/${r.id}`, { scheduled_start: v ? zonedMs(v.slice(0, 10), v.slice(11, 16), tz) : null }), v ? 'Start time saved.' : 'Start time removed.');
  return (
    <div className="card overflow-x-auto border-l-[3px]" style={{ borderLeftColor: colour }}>
      {dialog}
      <table className="tbl min-w-[1000px] table-fixed">
        <colgroup><col className="w-[13.5rem]" /><col className="w-28" /><col className="w-[19%]" /><col /><col className="w-32" /><col className="w-20" /><col className="w-24" /><col className="w-32" /><col className="w-12" /></colgroup>
        <thead><tr><th>Start</th><th>State</th><th>Race</th><th>Boats</th><th>Signal</th><th>Course</th><th>Results</th><th aria-label="Watch" /><th aria-label="More" /></tr></thead>
        <tbody>
          {rows.map(({ r, label, stage, codes }) => (
            <tr key={r.id} className="cursor-pointer" onClick={() => open(r)}>
              <td onClick={(e) => r.state === 'upcoming' && e.stopPropagation()}>
                {r.state === 'upcoming' && !r.actualStart
                  ? <StartInput key={r.scheduledStart ?? 0} value={r.scheduledStart} tz={tz} onSave={(v) => setStart(r, v)} />
                  : <span className={cx('tabular-nums', by === 'day' && 'text-[15px] font-medium text-ink-50')}>{fmtTime(r.startAt, tz, by !== 'day')}</span>}
              </td>
              <td><RaceState state={raceShow(r)} /></td>
              <td><Link to={`/racing/race/${r.id}`} onClick={(e) => e.stopPropagation()} className="block truncate font-medium text-ink-50 hover:text-accent-300">{label}</Link>{by !== 'stage' && <span className="block truncate text-xs text-ink-500">{stage}{r.rehearsal && ' · rehearsal'}</span>}</td>
              <td className="truncate" title={codes.join(' ')}>{!r.boats ? <span className="text-amber-300">No boats</span> : codes.length ? <span className="inline-flex gap-1">{codes.slice(0, codes.length > 5 ? 3 : 5).map((c) => <span key={c} className="rounded bg-ink-800 px-1.5 py-0.5 text-xs font-medium text-ink-300">{c}</span>)}{codes.length > 5 && <span className="text-xs text-ink-500">+{codes.length - 3}</span>}</span> : <span className="text-ink-400">{r.boats}</span>}</td>
              <td className="tabular-nums">{r.state === 'replay' || r.state === 'cancelled' ? null : r.noTracker > 0 ? <span className="text-amber-300">{r.noTracker} no tracker</span> : <span className={r.online === r.boats && r.boats ? 'text-emerald-300' : ''}>{r.online} of {r.boats} online</span>}</td>
              <td>{r.hasCourse ? <Icon name="check" className="text-emerald-400" /> : <button onClick={(e) => { e.stopPropagation(); open(r, 'course'); }} className="font-medium text-amber-300 hover:underline">Set course</button>}</td>
              <td>{r.resultsSentAt ? <Pill tone="green">Sent</Pill> : r.state === 'replay' && r.fleetId ? <button onClick={(e) => { e.stopPropagation(); open(r, 'results'); }} className="text-ink-500 hover:text-ink-100 hover:underline">Not sent</button> : null}</td>
              <td onClick={(e) => e.stopPropagation()}>{['live', 'prestart'].includes(raceShow(r)) ? <button onClick={() => open(r)} className={cx(WATCH, 'bg-red-600 text-white hover:brightness-110 [.theme-light_&]:bg-red-500')}>Open LIVE</button> : raceShow(r) === 'replay' ? <a href={`/player.html?race=${r.id}`} target="_blank" rel="noreferrer" className={cx(WATCH, 'border border-ink-700 text-ink-100 hover:bg-ink-800')}><Icon name="play" size={13} />Replay</a> : null}</td>
              <td className="!px-2.5"><Menu label={`More for ${label}`} items={[
                { label: 'Race office', onClick: () => open(r) },
                ['live', 'prestart', 'replay'].includes(raceShow(r)) && { label: 'Open the player', href: `/player.html?race=${r.id}` },
                !!r.fleetId && { label: 'Create the next race', onClick: () => void act(() => api.post(`/api/racing/races/${r.id}/duplicate`), 'Next race created.') },
                null,
                { label: 'Delete', danger: true, onClick: async () => { if (await ask(`Delete ${label}?`, 'Its courses, boats and messages are removed. Tracker positions stay.', 'Delete')) void act(() => api.del(`/api/racing/races/${r.id}`), 'Deleted.'); } },
              ]} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Saved when left or on Enter, not at every digit typed. */
function StartInput({ value, tz, onSave }: { value: number | null; tz: string; onSave: (v: string) => unknown }) {
  const [v, setV] = useState(toZonedInput(value, tz));
  return <input type="datetime-local" aria-label="Start time" title={`Start, time in ${tz}`} className={cx('cell tabular-nums', !value && 'empty')} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== toZonedInput(value, tz) && onSave(v)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
}

export function SignalsPage() {
  return <Page title="Live signals" sub="Every boat and buoy with each of its trackers, exactly as the trackers report."><SignalTable /></Page>;
}

/** A short live race with simulated boats. */
function Rehearsal({ ov, open, onClose }: { ov: Overview; open: boolean; onClose: () => void }) {
  const act = useAct();
  const nav = useNavigate();
  const [fleetId, setFleetId] = useState('');
  const [laps, setLaps] = useState(1);
  const groups = ov.stages.flatMap((s) => s.groups.filter((g) => g.teams.length > 1).map((g) => ({ id: g.id, label: `${s.name} · ${g.name}` })));
  const pick = fleetId || (groups.at(-1)?.id ?? '');
  const start = () => act(() => api.post<{ id: number }>('/api/racing/rehearsal', { fleetId: pick || null, laps, startInS: 60 }), 'Rehearsal: start in 1 minute.').then((r: any) => { onClose(); if (r?.id) nav(`/racing/race/${r.id}`); });
  return (
    <Modal open={open} onClose={onClose} title="Rehearsal" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!groups.length} onClick={start}>Start in 1 min</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-ink-400">Simulated boats sail a short live race, so the player, TRACKING GFX and the 3D feed can be tried without trackers.</p>
        <Field label="Group"><select className="input" value={pick} onChange={(e) => setFleetId(e.target.value)}>{groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</select></Field>
        <Field label="Length"><select className="input" value={laps} onChange={(e) => setLaps(Number(e.target.value))}><option value={1}>1 lap, about 7 min</option><option value={2}>2 laps, about 14 min</option></select></Field>
      </div>
    </Modal>
  );
}

/** The next race of one group, or of every group of the stage. */
function raceItems(s: Stage, act: ReturnType<typeof useAct>): MenuItem[] {
  return [
    ...s.groups.map((g) => ({ label: g.name, hint: g.teams.map((t) => t.code).join(' ') || 'no teams yet', onClick: () => void act(() => api.post('/api/racing/races', { fleetId: g.id }), `${g.name}: race added.`) })),
    ...(s.groups.length > 1 ? [{ label: 'Every group', hint: `${s.groups.length} races`, onClick: () => void act(() => api.post(`/api/racing/stages/${s.id}/races`, {}), 'Next race added to every group.') }] : []),
  ];
}
function AddRace({ stage }: { stage: Stage }) {
  const act = useAct();
  return <Menu width={280} items={raceItems(stage, act)} button={({ toggle, open }) => <button onClick={toggle} aria-expanded={open} aria-haspopup="menu" className="flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-sm text-ink-500 hover:bg-ink-800 hover:text-ink-50"><Icon name="plus" size={14} />Add race</button>} />;
}
function NewRace({ ov }: { ov: Overview }) {
  const act = useAct();
  const stages = ov.stages.filter((s) => s.groups.length);
  return <Menu width={300} items={stages.length ? stages.flatMap((s) => [s.name, ...raceItems(s, act)]) : ['Create groups first: Setup → Groups']}
    button={({ toggle, open }) => <Button variant="primary" className="!h-8 !py-0" onClick={toggle} aria-expanded={open} aria-haspopup="menu"><Icon name="plus" size={15} />New race</Button>} />;
}

// ---------- trackers ----------

export function TrackerSelect({ value, trackers, onChange, className, allowEmpty = true }: { value: number | null; trackers: Tracker[]; onChange: (v: number | null) => void; className?: string; allowEmpty?: boolean }) {
  const cur = trackers.find((t) => t.id === value);
  return (
    <select className={cx('cell', !cur && 'empty', className)} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      title={cur ? `${cur.key} · last fix ${fmtAge(cur.ageS)} ago${cur.battery != null ? ` · battery ${cur.battery}%` : ''}` : 'No tracker'}>
      {allowEmpty && <option value="">Add…</option>}
      {trackers.filter((t) => t.state === 'ok' || t.id === value).map((t) => <option key={t.id} value={t.id}>{trackerFresh(t) ? '● ' : ''}{trackerName(t)}{t.state === 'repair' ? ', in repair' : t.state === 'lost' ? ', lost' : ''}{t.id === value ? '' : t.team ? ` (${t.team.code})` : t.mark ? ` (${t.mark})` : ''}</option>)}
    </select>
  );
}

/** A tracker changed while its boat is racing: from when it counts decides what happens to the marks already rounded. */
export function TrackerChange({ raceId, race, boat, teamId, slot, trackerId, eventId, onClose }: { raceId: number; race: string; boat: string; teamId: string; slot: number; trackerId: number | null; /** given in the event's list: can also be for the races ahead only */ eventId?: string; onClose: () => void }) {
  const act = useAct();
  const put = (from: 'now' | 'start') => () => act(() => api.put(`/api/racing/races/${raceId}/boats/${teamId}`, { [`tracker${slot}_id`]: trackerId, from, ahead: true }), from === 'now' ? `${boat}: changed from now on.` : `${boat}: changed for the whole race.`).then(onClose);
  const choices: [string, string, () => unknown][] = [
    ['Changed just now', `What the old tracker recorded stays. From this moment ${boat} follows the new setting, also in the races ahead.`, put('now')],
    ['It was wrong from the start', 'The whole race is worked out again with the new setting.', put('start')],
    ...(eventId ? [['Only for the races ahead', `${race} goes on as it is.`, () => act(() => api.put(`/api/racing/teams/${teamId}/trackers/${slot}?event=${eventId}`, { trackerId })).then(onClose)] as [string, string, () => unknown]] : []),
  ];
  return (
    <Modal open onClose={onClose} title={`${boat} is racing: ${race}`} footer={<Button onClick={onClose}>Cancel</Button>}>
      <ul className="space-y-2">{choices.map(([l, d, go], i) => (
        <li key={l}><button autoFocus={!i} onClick={() => void go()} className="w-full rounded-md border border-ink-700 px-3 py-2.5 text-left hover:border-accent-400 hover:bg-ink-800"><b className="block font-semibold text-ink-50">{l}</b><span className="text-sm text-ink-400">{d}</span></button></li>
      ))}</ul>
    </Modal>
  );
}

export function TrackerDot({ t }: { t: Tracker | undefined }) {
  if (!t) return null;
  const fresh = trackerFresh(t);
  return (
    <span className="flex items-center gap-1.5 text-ink-300" title={`${t.key}`}>
      <span className={cx('h-2 w-2 rounded-full', fresh ? 'bg-emerald-400' : t.ageS != null && t.ageS < 600 ? 'bg-amber-400' : 'bg-ink-600')} />
      {fmtAge(t.ageS)}{t.battery != null && <span className={t.battery < 20 ? 'text-red-400' : ''}> · {t.battery}%</span>}
    </span>
  );
}

/** The tracker heard now of a buoy: the first one, or the second while the first is silent. */
const markTracker = (a: Tracker | undefined, b: Tracker | undefined) => (b && trackerFresh(b) && !(a && trackerFresh(a)) ? b : a ?? b);

/** After how long a silent tracker gives way to the backup, on boats and buoys. */
export function FailoverPick({ ov }: { ov: Overview }) {
  const act = useAct(), s = ov.failoverS;
  return (
    <label className="flex h-8 items-center gap-2 text-sm text-ink-300" title="On boats and buoys. By itself: 9 to 20 s on boats, depending on how often the trackers send, 20 s on buoys. The main tracker comes back as soon as it is heard.">Backup takes over
      <select className="input !h-8 !w-auto !py-0 text-sm" value={s ?? 'auto'} onChange={(e) => void act(() => api.put('/api/racing/failover', { seconds: e.target.value === 'auto' ? null : Number(e.target.value) }))}>
        <option value="auto">by itself (up to 20 s)</option>
        {[...new Set([5, 10, 15, 20, 30, 60, 120, 300, ...(s ? [s] : [])])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>after {n} s</option>)}
      </select>
    </label>
  );
}

export function TeamsTrackersPage() {
  const [ov, fallback] = useOv();
  return ov ? <Page title="Trackers" sub="Which tracker is on which boat. A new race of a group takes them from here."><TrackersPanel ov={ov} /></Page> : <>{fallback}</>;
}

/** The trackers of an event's boats, whichever event is current. */
export function TrackersPanel({ ov }: { ov: Overview }) {
  const act = useAct();
  const { ask, dialog } = useConfirm();
  const [q, setQ] = useState('');
  const [showArchive, setShowArchive] = useState(false);
  const [view, setView] = useState<'teams' | 'trackers'>('teams');
  const [onlyMissing, setOnlyMissing] = useState(false), [profile, setProfile] = useState(false);
  const byId = new Map(ov.trackers.map((t) => [t.id, t]));
  const racing = ov.teams.filter((t) => !t.out || t.trackers.some(Boolean)), url = `/api/racing/events/${ov.event.id}/trackers`;
  const teams = racing.filter((t) => (!onlyMissing || !t.trackers.some(Boolean)) && (!q || `${t.code} ${t.name}`.toLowerCase().includes(q.toLowerCase())));
  const [change, setChange] = useState<{ team: Participant; race: RaceItem; slot: number; trackerId: number | null } | null>(null);
  const setSlot = (team: Participant, slot: number, trackerId: number | null) => {
    const race = ov.stages.flatMap((s) => s.groups).filter((g) => g.teams.some((x) => x.id === team.id)).flatMap((g) => g.races).find(underWay);
    if (race) { setChange({ team, race, slot, trackerId }); return; }
    void act(() => api.put(`/api/racing/teams/${team.id}/trackers/${slot}?event=${ov.event.id}`, { trackerId }));
  };
  const missing = racing.filter((t) => !t.trackers.some(Boolean)).length, given = racing.length - missing;
  const spare = realTrackers(ov.trackers).filter((t) => t.state === 'ok' && !t.team && !t.mark).length;
  return (
    <div className="space-y-4">
      {change && <TrackerChange raceId={change.race.id} race={change.race.name} boat={change.team.code} slot={change.slot} trackerId={change.trackerId} teamId={change.team.id} eventId={ov.event.id} onClose={() => setChange(null)} />}
      {dialog}{profile && <ProfileDialog ov={ov} onClose={() => setProfile(false)} />}
      <Tabs label="Trackers" value={view} onChange={setView} items={[{ key: 'teams', label: 'By team', count: racing.length }, { key: 'trackers', label: 'All trackers', count: realTrackers(ov.trackers).length }]}
        right={view === 'teams' && <>
          <FailoverPick ov={ov} />
          {missing > 0 && <button aria-pressed={onlyMissing} onClick={() => setOnlyMissing(!onlyMissing)} className={cx('h-8 rounded-md border px-2.5 text-sm', onlyMissing ? 'border-accent-500 bg-accent-500/15 text-accent-300' : 'border-ink-700 text-ink-300 hover:bg-ink-800')}>{missing} without a tracker</button>}
          <Search value={q} onChange={setQ} placeholder="Team" />
          <Menu items={[
            { label: 'Give free trackers in order', hint: `${spare} free`, disabled: !spare || !missing, onClick: () => void act(() => api.post(`${url}/fill`), 'Trackers given, in the order of their names.') },
            { label: 'Tracker profile…', hint: 'every … s', onClick: () => setProfile(true) },
            { label: 'Take all off for a new morning…', disabled: !given, onClick: async () => { if (await ask('Take all trackers off the boats?', 'Every boat of this event is left without a tracker until you give them out again. Races already sailed keep theirs.', 'Take all off')) void act(() => api.post(`${url}/clear`), 'All trackers are free.'); } },
            null,
            { label: showArchive ? 'Hide imported archive trackers' : 'Show imported archive trackers', onClick: () => setShowArchive(!showArchive) },
          ]} width={300} />
        </>} />
      {view === 'trackers' ? <TrackerList ov={ov} /> : !racing.length ? <Empty title="No teams yet">Add the participants first: <Link to={setupPath(ov.event.id, 'participants')} className="text-accent-300 hover:underline">Event setup</Link></Empty> : (
        <div className="card overflow-x-auto"><table className="tbl min-w-[820px] table-fixed">
          <colgroup><col className="w-[26%]" /><col /><col /><col /><col className="w-36" /></colgroup>
          <thead><tr><th>Team</th><th>Main tracker</th><th>Backup 1</th><th>Backup 2</th><th>Signal</th></tr></thead>
          <tbody>
            {teams.map((t) => (
              <tr key={t.id}>
                <td className="truncate"><Colour c={t.color} /><b className="font-semibold text-ink-50">{t.code}</b> <span className="text-ink-400">{t.name}{t.boat && ` · ${t.boat}`}</span></td>
                {[0, 1, 2].map((i) => <td key={i}><TrackerSelect value={t.trackers[i] ?? null} trackers={showArchive ? ov.trackers : realTrackers(ov.trackers, t.trackers[i])} onChange={(v) => setSlot(t, i + 1, v)} /></td>)}
                <td><TrackerDot t={byId.get(t.trackers.find(Boolean) ?? -1)} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}

/** Text that turns into a field on click; Enter or leaving saves, Esc cancels. */
export function InlineText({ value, placeholder, onSave, className }: { value: string; placeholder?: string; onSave: (v: string) => unknown; className?: string }) {
  const [edit, setEdit] = useState<string | null>(null);
  if (edit === null) return <button onClick={() => setEdit(value)} className={cx('-mx-1 max-w-full truncate rounded px-1 text-left hover:bg-ink-800', !value && 'text-ink-500', className)} title="Click to edit">{value || placeholder || '—'}</button>;
  const done = (save: boolean) => { if (save && edit !== value) onSave(edit.trim()); setEdit(null); };
  return <input autoFocus className="input !py-0.5 text-sm" value={edit} onChange={(e) => setEdit(e.target.value)} onBlur={() => done(true)} onKeyDown={(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }} />;
}

// ---------- marks ----------

const ROLES: [string, string][] = [['mark', 'Buoy'], ['committee', 'Committee boat'], ['pin', 'Pin end'], ['gate', 'Gate buoy'], ['other', 'Other']];

export function MarksPage() {
  const [ov, fallback] = useOv();
  return ov ? <Page title="Buoys & committee boat" sub="Every element of the course, with a tracker or a fixed position. The course of each race is built from them."><MarksPanel ov={ov} /></Page> : <>{fallback}</>;
}

/** The buoys of an event, whichever event is current. */
export function MarksPanel({ ov }: { ov: Overview }) {
  const act = useAct();
  const toast = useToast();
  const { ask, dialog } = useConfirm();
  const [name, setName] = useState('');
  const byId = new Map(ov.trackers.map((t) => [t.id, t]));
  const on = allRaces(ov).filter(underWay);
  const [moved, setMoved] = useState<{ m: Mark; patch: Partial<Mark> } | null>(null);
  const put = (m: Mark, patch: Partial<Mark> & { from?: 'now' | 'start' }) => act(() => api.patch(`/api/racing/marks/${m.id}`, patch)).then(() => setMoved(null));
  const save = (m: Mark, patch: Partial<Mark>) => {
    const had = [m.tracker1_id, m.tracker2_id, m.lat].some((x) => x != null), place = ['tracker1_id', 'tracker2_id', 'lat'].some((k) => k in patch);
    if (on.length && had && place) setMoved({ m, patch }); else void put(m, patch);
  };
  const marks = ownMarks(ov), standard = () => act(() => api.post(`/api/racing/events/${ov.event.id}/marks/standard`), 'Standard set added.');
  return (
    <div className="space-y-4">
      {dialog}
      {moved && <Modal open onClose={() => setMoved(null)} title={`${moved.m.name}: ${on.map((r) => r.name).join(', ')} is under way`} footer={<Button onClick={() => setMoved(null)}>Cancel</Button>}>
        <ul className="space-y-2">{([['Changed just now', 'Roundings so far count at the old place, the next ones at the new.', 'now'], ['It was wrong from the start', 'The whole race is worked out again with the new setting.', 'start']] as const).map(([l, d, from], i) => (
          <li key={from}><button autoFocus={!i} onClick={() => void put(moved.m, { ...moved.patch, from })} className="w-full rounded-md border border-ink-700 px-3 py-2.5 text-left hover:border-accent-400 hover:bg-ink-800"><b className="block font-semibold text-ink-50">{l}</b><span className="text-sm text-ink-400">{d}</span></button></li>
        ))}</ul>
      </Modal>}
      <div className="flex flex-wrap items-center gap-2"><form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; void act(() => api.post(`/api/racing/marks?event=${ov.event.id}`, { name: name.trim(), role: 'mark' }), 'Added.').then(() => setName('')); }}>
        <input className="input !h-8 !w-56 !py-0" placeholder="New: M1, Pin, Committee boat" aria-label="Name of the new element" value={name} onChange={(e) => setName(e.target.value)} />
        <Button className="!h-8 !py-0" type="submit"><Icon name="plus" size={15} />Add</Button>
      </form>{marks.length > 0 && marks.length < 5 && <Button variant="ghost" className="!h-8 !py-0" onClick={() => void standard()}>Add the rest of the standard set</Button>}<span className="ml-auto"><FailoverPick ov={ov} /></span></div>
      {!marks.length ? <Empty title="No buoys yet" action={<Button variant="primary" onClick={() => void standard()}>Add the standard set</Button>}>Committee boat, pin, M1 and the two gate buoys: all a windward-leeward course needs. Others can be added by name.</Empty> : (
        <div className="card overflow-x-auto"><table className="tbl min-w-[860px] table-fixed">
          <colgroup><col className="w-[20%]" /><col className="w-40" /><col /><col /><col className="w-52" /><col className="w-32" /><col className="w-12" /></colgroup>
          <thead><tr><th>Name</th><th>Type</th><th>Tracker</th><th>Second tracker</th><th>Fixed position</th><th>Signal</th><th aria-label="More" /></tr></thead>
          <tbody>
            {marks.map((m) => (
              <tr key={m.id}>
                <td><InlineText value={m.name} onSave={(v) => save(m, { name: v })} className="font-medium text-ink-50" /></td>
                <td><select className="cell" aria-label="Type" value={m.role.endsWith('_pin') ? 'pin' : ROLES.some(([k]) => k === m.role) ? m.role : 'other'} onChange={(e) => save(m, { role: e.target.value })}>{ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                <td><TrackerSelect value={m.tracker1_id} trackers={realTrackers(ov.trackers, m.tracker1_id)} onChange={(v) => save(m, { tracker1_id: v })} /></td>
                <td><TrackerSelect value={m.tracker2_id} trackers={realTrackers(ov.trackers, m.tracker2_id)} onChange={(v) => save(m, { tracker2_id: v })} /></td>
                <td><InlineText value={m.lat != null && m.lon != null ? `${m.lat}, ${m.lon}` : ''} placeholder="Add lat, lon"
                  onSave={(v) => { try { return save(m, v ? parsePosition(v) : { lat: null, lon: null }); } catch (e) { return toast.error(e); } }} /></td>
                <td><TrackerDot t={markTracker(byId.get(m.tracker1_id ?? -1), byId.get(m.tracker2_id ?? -1))} /></td>
                <td className="!px-2.5"><Menu label={`More for ${m.name}`} items={[{ label: 'Delete', danger: true, onClick: async () => { if (await ask(`Delete ${m.name}?`, 'Courses that use it lose this point.', 'Delete')) void act(() => api.del(`/api/racing/marks/${m.id}`)); } }]} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}

// ---------- import and outputs ----------

interface ImportResult { races: { id: number; name: string; stage: string; group: string; raceNo: number; positions: number; boats: number }[]; teamsCreated: string[]; groupsCreated: string[] }

export function ImportOutputsPage() {
  const [ov] = useOv();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [res, setRes] = useState<ImportResult | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(f.name); setRes(null);
    try {
      const r = await fetch(`/api/racing/import?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'content-type': 'application/zip' }, body: f, credentials: 'same-origin' });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
      setRes(data); toast.ok(`Imported ${data.races?.length ?? 0} races.`);
    } catch (e) { toast.error(e); } finally { setBusy(''); }
  };
  const origin = window.location.origin;
  const wsOrigin = origin.replace(/^http/, 'ws');
  const [pub, setPub] = useState<boolean | null>(null);
  useEffect(() => { void api.get<{ on: boolean }>('/api/racing/public-site').then((r) => setPub(r.on)).catch(() => {}); }, []);
  const switchPub = async () => {
    try { const r = await api.put<{ on: boolean }>('/api/racing/public-site', { on: !pub }); setPub(r.on); toast.ok(r.on ? 'Open to the public.' : 'Closed to the public.'); } catch (e) { toast.error(e); }
  };
  const site = ov?.relay?.on && ov.relay.copy ? ov.relay.url : origin; // the public watches the copy in the cloud, not the studio
  const frame = `<iframe src="${site}/live" title="Race tracking" style="width:100%;height:600px;border:0" allow="fullscreen" loading="lazy"></iframe>`;
  const links: [string, string, string][] = [
    ['2D player', `${origin}/player.html`, 'Full-screen map with replay, for a monitor or a vMix Browser input. Add ?race=ID.'],
    ['Georacing-style API', `${origin}/gr?event=own&data=races`, 'The same shape as apiv3.georacing.com: other tools and TRACKING GFX read it (data=races, actors, live&race=ID, ranks, splittimes).'],
    ['3D feed (Unreal)', `${wsOrigin}/feed/v1`, 'WebSocket: subscribe to a race, get the scene and 5 frames a second. HTTP version: /api/racing/races/ID/feed/scene and /frames.'],
    ['Tracker receiver', ov?.receiver.port ? `TCP/UDP port ${ov.receiver.port}` : 'off (set TRACK_PORT)', 'Queclink GL300/GV-series trackers send here (server = this computer\'s address).'],
  ];
  return (
    <Page title="Import & outputs" sub="Bring in a past event from Georacing, and the addresses other systems read from.">
      <section
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); void upload(e.dataTransfer.files[0]); }}
        onClick={() => input.current?.click()}
        className={cx('card flex cursor-pointer flex-col items-center justify-center gap-2 border-2 border-dashed px-6 py-10 text-center', drag ? 'border-accent-400 bg-accent-500/10' : 'border-ink-700 hover:border-ink-500')}>
        <input ref={input} type="file" accept=".zip" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
        <div className="text-base font-semibold text-ink-100">{busy ? `Importing ${busy}…` : 'Drop a Georacing export (.zip) here, or click to choose'}</div>
        <div className="max-w-xl text-sm text-ink-400">Races go into the stages and groups of the active event (Race 2 - Group D → group D, race 2), boats into their teams by country code. Run it again any time: nothing is doubled.</div>
      </section>
      {res && (
        <section className="card p-4 text-sm">
          <div className="mb-2 font-semibold text-ink-50">Imported {res.races.length} races</div>
          {[['New stages / groups', res.groupsCreated], ['New teams', res.teamsCreated]].map(([l, v]) => (v as string[]).length > 0 && <p key={l as string} className="text-amber-300">{l as string}: {(v as string[]).join(', ')}</p>)}
          <ul className="mt-2 grid gap-1 md:grid-cols-2">
            {res.races.map((r) => <li key={r.id}><Link className="text-accent-300 hover:underline" to={`/racing/race/${r.id}`}>{r.group} · Race {r.raceNo}</Link> <span className="text-ink-500">({r.stage})</span> <span className="text-ink-500">· {r.boats} boats · {r.positions.toLocaleString()} positions</span></li>)}
          </ul>
        </section>
      )}
      <section className="card space-y-3 px-4 py-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-ink-50">Race module for your website</div>
            <p className="text-sm text-ink-400">Map, ranking, replay and the list of races in one frame. It opens the live race, or the latest one; add ?race=ID for a fixed race.</p>
          </div>
          <a className="text-sm font-semibold text-accent-300 hover:underline" href={`${site}/live`} target="_blank" rel="noreferrer">Preview</a>
          <Button size="sm" variant="ghost" onClick={() => void copyText(frame).then(() => toast.ok('Copied.'), toast.error)}>Copy code</Button>
        </div>
        <code className="block break-all rounded bg-ink-900 px-3 py-2 text-xs text-accent-200">{frame}</code>
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-ink-400">{pub === null ? '…' : pub ? 'Open: anyone can watch it. The rest of the dashboard still asks for the password.' : 'Closed: on another website visitors would see the login page.'}</p>
          <Button variant={pub ? 'ghost' : 'primary'} disabled={pub === null} onClick={() => void switchPub()}>{pub ? 'Close to the public' : 'Open to the public'}</Button>
        </div>
      </section>
      <CloudTrackers relay={ov?.relay} />
      <Network />
      <section className="card divide-y divide-ink-800">
        {links.map(([l, url, d]) => (
          <div key={l} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="w-44 shrink-0 font-semibold text-ink-100">{l}</div>
            <code className="rounded bg-ink-900 px-2 py-1 text-xs text-accent-200">{url}</code>
            {url.startsWith('http') || url.startsWith('ws') ? <Button size="sm" variant="ghost" onClick={() => void copyText(url).then(() => toast.ok('Copied.'), toast.error)}>Copy</Button> : null}
            <p className="w-full text-xs text-ink-500">{d}</p>
          </div>
        ))}
      </section>
      <p className="text-xs text-ink-500">TRACKING GFX (On air → Tracking GFX) can read these races directly: choose the source “This dashboard's tracking”.</p>
    </Page>
  );
}

/** Trackers received by a dashboard on a server in the cloud: this one connects out to it, nothing to open in the router. */
function CloudTrackers({ relay }: { relay?: Relay }) {
  const toast = useToast(), qc = useQueryClient();
  const [url, setUrl] = useState<string | null>(null), [pw, setPw] = useState(''), [busy, setBusy] = useState(false);
  if (!relay) return null;
  const put = async (body: object) => {
    setBusy(true);
    try { await api.put('/api/racing/relay', body); setPw(''); setUrl(null); await qc.invalidateQueries({ queryKey: ['racing', 'overview'] }); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const age = relay.lastAt ? (Date.now() - relay.lastAt) / 1000 : null;
  const say = !relay.on ? { tone: 'bg-ink-600', text: 'Off' } : relay.state === 'connected' ? { tone: 'bg-emerald-400', text: `Connected · ${age == null ? 'no message yet' : `last message ${fmtAge(age)} ago`}` }
    : { tone: relay.state === 'error' ? 'bg-red-400' : 'bg-amber-400', text: relay.error ? `Not connected: ${relay.error}. Trying again.` : 'Connecting…' };
  return (
    <section className="card space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto font-semibold text-ink-50">Cloud: trackers and public player</h2>
        <span className="flex items-center gap-2 text-sm text-ink-300"><span className={cx('h-2 w-2 rounded-full', say.tone)} />{say.text}</span>
      </div>
      <p className="max-w-2xl text-sm text-ink-400">For a studio without a public address: the trackers send to a second dashboard on a small server, this one takes the positions from it, and the public watches the 2D player there. After a break in the internet it gets what it missed.</p>
      {relay.on && relay.state === 'connected' && (
        <p className={cx('text-sm', relay.copy?.error ? 'text-amber-300' : 'text-ink-300')}>
          {!relay.copy ? 'The public player there does not get the races of this dashboard: start that server with STUDIO_COPY=1.'
            : relay.copy.error ? `The races for the public player are not sent: ${relay.copy.error}. Trying again.` : 'The public player there follows the races set up here: boats, courses, starts and penalties go there within a second or two.'}
        </p>
      )}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void put({ url: url ?? relay.url, password: pw }); }}>
        <label className="min-w-64 flex-1 text-xs text-ink-400">Address of the dashboard in the cloud
          <input className="input mt-1 w-full" value={url ?? relay.url} onChange={(e) => setUrl(e.target.value)} placeholder="https://trackers.example.com" spellCheck={false} />
        </label>
        <label className="w-52 text-xs text-ink-400">Its password
          <input className="input mt-1 w-full" type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={relay.hasPassword ? 'saved' : ''} />
        </label>
        <Button type="submit" variant="primary" disabled={busy || !(url ?? relay.url).trim()}>{relay.on ? 'Save' : 'Connect'}</Button>
        {relay.on && <Button type="button" disabled={busy} onClick={() => void put({ on: false })}>Disconnect</Button>}
      </form>
    </section>
  );
}

/** What to type on the other computers of the studio. */
function Network() {
  const toast = useToast();
  const { data: n } = useQuery({ queryKey: ['racing-network'], queryFn: () => api.get<{ open: boolean; addresses: string[] }>('/api/racing/network'), refetchInterval: 30_000 });
  if (!n) return null;
  return (
    <section className="card space-y-2 px-4 py-4">
      <h2 className="font-semibold text-ink-50">This dashboard on other computers</h2>
      <p className="text-sm text-ink-400">{!n.open ? 'It answers only on this computer. Start it from the Mac or Windows package (or with HOST=0.0.0.0) to open it to the network.'
        : n.addresses.length ? 'Type this address in Vanto on another computer (Database → Online dashboard), in Companion and in the browser of the graphics operator. All of them must be on the same network.' : 'This computer is not on any network.'}</p>
      <div className="flex flex-wrap gap-2">
        {n.addresses.map((a) => <button key={a} type="button" className="rounded bg-ink-900 px-2 py-1 font-mono text-sm text-accent-200 hover:bg-ink-800" title="Copy" onClick={() => void copyText(a).then(() => toast.ok('Copied.'), toast.error)}>{a}</button>)}
      </div>
    </section>
  );
}
