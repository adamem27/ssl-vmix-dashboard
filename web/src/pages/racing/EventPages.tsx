import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { Badge, Button, cx, Empty, ErrorBox, Loading, useConfirm, useToast } from '../../components/ui';
import { SignalTable } from './Signals';
import { fmtAge, fmtTime, Mark, Overview, RaceItem, realTrackers, stateLabel, stateTone, toLocalInput, Tracker, trackerFresh, trackerName, useAct, useOverview } from './data';

function Page({ title, sub, actions, children }: { title: string; sub?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-ink-50">{title}</h1>
          {sub && <p className="text-sm text-ink-400">{sub}</p>}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">{actions}</div>
      </header>
      {children}
    </div>
  );
}

function useOv(): [Overview | undefined, React.ReactNode] {
  const ov = useOverview();
  if (ov.isLoading) return [undefined, <Loading key="l" />];
  if (ov.error) return [undefined, <ErrorBox key="e" error={ov.error} onRetry={() => ov.refetch()} />];
  return [ov.data, null];
}

/** What an event needs before racing, each with the way to the page that settles it. */
function EventChecklist({ ov, races }: { ov: Overview; races: RaceItem[] }) {
  const pub = useQuery({ queryKey: ['racing', 'public-site'], queryFn: () => api.get<{ on: boolean }>('/api/racing/public-site') });
  const real = realTrackers(ov.trackers), online = real.filter(trackerFresh).length;
  const noTracker = ov.teams.filter((t) => !t.trackers.some(Boolean)).length;
  const buoys = ov.marks.filter((m) => !m.name.startsWith('SIM '));
  const ahead = races.filter((r) => r.state === 'upcoming' || r.state === 'live');
  const noCourse = ahead.filter((r) => !r.hasCourse).length, noStart = ahead.filter((r) => !r.startAt).length;
  const items: [string, string, boolean, string][] = [
    ['Teams', noTracker ? `${noTracker} without a tracker` : `${ov.teams.length} with trackers`, !noTracker && ov.teams.length > 0, '/racing/teams'],
    ['Trackers', `${online} of ${real.length} online`, online > 0 && online === real.length, '/racing/signals'],
    ['Buoys', buoys.length ? `${buoys.length} ready` : 'none yet', buoys.length > 0, '/racing/marks'],
    ['Courses', !ahead.length ? 'no races ahead' : noCourse ? `${noCourse} races without` : 'every race has one', !noCourse && ahead.length > 0, noCourse ? `/racing/race/${ahead.find((r) => !r.hasCourse)!.id}/course` : '/racing'],
    ['Start times', !ahead.length ? 'no races ahead' : noStart ? `${noStart} races without` : 'all set', !noStart && ahead.length > 0, '/racing'],
    ['Website module', pub.data?.on ? 'open to the public' : 'closed', !!pub.data?.on, '/racing/import'],
  ];
  return (
    <ul className="card grid grid-cols-2 divide-ink-800 overflow-hidden sm:grid-cols-3 xl:grid-cols-6 xl:divide-x" aria-label="Event checklist">
      {items.map(([l, v, ok, to]) => (
        <li key={l}><Link to={to} className="flex h-full items-start gap-2.5 px-4 py-3 hover:bg-ink-900">
          <span className={cx('mt-0.5 text-sm font-bold', ok ? 'text-emerald-400' : 'text-amber-400')} aria-label={ok ? 'done' : 'to do'}>{ok ? '✓' : '!'}</span>
          <span className="min-w-0"><span className="block text-sm font-semibold text-ink-50">{l}</span><span className="block text-xs text-ink-400">{v}</span></span>
        </Link></li>
      ))}
    </ul>
  );
}

// ---------- races ----------

const RACE_FILTERS = [['all', 'All'], ['live', 'Live'], ['upcoming', 'Upcoming'], ['replay', 'Finished']] as const;

export function RaceBoardPage() {
  const [ov, fallback] = useOv();
  const [show, setShow] = useState<(typeof RACE_FILTERS)[number][0]>('all');
  if (!ov) return <>{fallback}</>;
  const every = [...ov.stages.flatMap((s) => s.groups.flatMap((g) => g.races)), ...ov.otherRaces];
  const pick = (l: RaceItem[]) => l.filter((r) => show === 'all' || r.state === show);
  const byStart = (a: RaceItem, b: RaceItem) => (a.startAt ?? Infinity) - (b.startAt ?? Infinity) || a.id - b.id;
  return (
    <Page title="Races" sub={<>{ov.event.name} · the groups come from vMix graphics → Groups</>}
      actions={<div className="flex gap-1">{RACE_FILTERS.map(([k, l]) => <button key={k} aria-pressed={show === k} onClick={() => setShow(k)} className={cx('rounded-md px-3 py-1.5 text-sm font-semibold', show === k ? 'bg-accent-500/20 text-accent-200' : 'text-ink-400 hover:bg-ink-800')}>{l} <span className="text-xs text-ink-500">{k === 'all' ? every.length : every.filter((r) => r.state === k).length}</span></button>)}</div>}>
      <EventChecklist ov={ov} races={every.filter((r) => !r.rehearsal)} />
      {ov.stages.map((s) => {
        const races = pick(s.groups.flatMap((g) => g.races)).sort(byStart);
        if (show !== 'all' && !races.length) return null;
        return (
          <section key={s.id} className="card overflow-hidden">
            <header className="flex flex-wrap items-center gap-2 border-b border-ink-800 px-4 py-2">
              <h2 className="mr-auto text-sm font-bold text-ink-100">{s.name}</h2>
              {s.groups.length > 0 && <span className="text-xs text-ink-500">Add a race:</span>}
              {s.groups.map((g) => <AddRace key={g.id} fleetId={g.id} name={g.name} teams={g.teams.map((t) => t.code).join(' ')} />)}
              {s.groups.length > 1 && <AddAll setId={s.id} />}
            </header>
            {!s.groups.length ? <p className="px-4 py-3 text-sm text-ink-500">No groups yet. Create them in vMix graphics → Groups.</p>
              : !races.length ? <p className="px-4 py-3 text-sm text-ink-500">No races yet. Add one with the buttons above: boats, trackers and the last course are filled in.</p>
                : <RaceTable races={races} tz={ov.event.timezone} label={(r) => `${s.groups.find((g) => g.id === r.fleetId)?.name ?? ''} · Race ${r.raceNo}`} />}
          </section>
        );
      })}
      {pick(ov.otherRaces).length > 0 && (
        <section className="card overflow-hidden">
          <h2 className="border-b border-ink-800 px-4 py-2 text-sm font-bold text-ink-100">Not in a group</h2>
          <RaceTable races={pick(ov.otherRaces).sort(byStart)} tz={ov.event.timezone} label={(r) => r.name} />
        </section>
      )}
      <RaceDayTools ov={ov} />
    </Page>
  );
}

function RaceTable({ races, tz, label }: { races: RaceItem[]; tz: string; label: (r: RaceItem) => string }) {
  const act = useAct();
  const nav = useNavigate();
  const { ask, dialog } = useConfirm();
  const open = (r: RaceItem, tab = '') => nav(`/racing/race/${r.id}${tab && `/${tab}`}`);
  const setStart = (r: RaceItem, v: string) => act(() => api.patch(`/api/racing/races/${r.id}`, { scheduled_start: v ? new Date(v).getTime() : null }), v ? 'Start time saved.' : 'Start time removed.');
  return (
    <div className="overflow-x-auto">
      {dialog}
      <table className="w-full min-w-[860px] whitespace-nowrap text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wider text-ink-500"><tr><th className="px-4 py-2">State</th><th className="px-2">Race</th><th className="px-2">Start</th><th className="px-2">Boats</th><th className="px-2">Signal</th><th className="px-2">Course</th><th className="px-2">Results</th><th className="px-4 text-right">Actions</th></tr></thead>
        <tbody className="divide-y divide-ink-800">
          {races.map((r) => (
            <tr key={r.id} className="cursor-pointer hover:bg-ink-900/60" onClick={() => open(r)}>
              <td className="px-4 py-1.5"><span className="inline-flex items-center gap-2"><span className={cx('h-2.5 w-2.5 rounded-full', stateTone[r.state])} /><span className={r.state === 'live' ? 'font-semibold text-red-300' : 'text-ink-400'}>{stateLabel[r.state]}</span></span></td>
              <td className="px-2"><Link to={`/racing/race/${r.id}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-ink-50 hover:text-accent-300">{label(r)}</Link></td>
              <td className="px-2" onClick={(e) => e.stopPropagation()}>
                {r.state === 'upcoming' && !r.actualStart
                  ? <StartInput key={r.scheduledStart ?? 0} value={r.scheduledStart} onSave={(v) => setStart(r, v)} />
                  : <span className="tabular-nums text-ink-300">{fmtTime(r.startAt, tz, true)}</span>}
              </td>
              <td className="px-2 tabular-nums text-ink-300">{r.boats || <span className="text-amber-300">none</span>}</td>
              <td className="px-2 tabular-nums">{r.state === 'replay' || r.state === 'cancelled' ? <span className="text-ink-600">—</span> : r.noTracker > 0 ? <span className="text-amber-300">{r.noTracker} without tracker</span> : <span className={r.online === r.boats && r.boats ? 'text-emerald-300' : 'text-ink-300'}>{r.online} / {r.boats}</span>}</td>
              <td className="px-2">{r.hasCourse ? <span className="text-emerald-400">✓</span> : <button onClick={(e) => { e.stopPropagation(); open(r, 'course'); }} className="text-amber-300 hover:underline">Set course</button>}</td>
              <td className="px-2">{r.resultsSentAt ? <span className="text-emerald-400">✓ sent</span> : <span className="text-ink-600">—</span>}</td>
              <td className="px-4 text-right" onClick={(e) => e.stopPropagation()}>
                <span className="inline-flex gap-1">
                  <Button size="sm" onClick={() => open(r)}>Open</Button>
                  <a href={`/player.html?race=${r.id}`} target="_blank" rel="noreferrer" className="rounded-md px-2 py-1 text-xs font-medium text-ink-300 hover:bg-ink-800">Player</a>
                  {r.fleetId && <button title="The group's next race with the same boats and courses" className="rounded-md px-2 py-1 text-xs font-medium text-ink-300 hover:bg-ink-800" onClick={() => void act(() => api.post(`/api/racing/races/${r.id}/duplicate`), 'Next race created.')}>Next race</button>}
                  <button className="rounded-md px-2 py-1 text-xs font-medium text-red-300 hover:bg-red-950" onClick={async () => { if (await ask(`Delete ${label(r)}?`, 'Its courses, boats and messages are removed. Tracker positions stay.', 'Delete')) void act(() => api.del(`/api/racing/races/${r.id}`), 'Deleted.'); }}>Delete</button>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Saved when left or on Enter, not at every digit typed. */
function StartInput({ value, onSave }: { value: number | null; onSave: (v: string) => unknown }) {
  const [v, setV] = useState(toLocalInput(value));
  return <input type="datetime-local" aria-label="Start time" title="Start (your computer's time)" className={cx('input !w-48 !py-0.5 text-sm', !value && 'text-ink-500')} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== toLocalInput(value) && onSave(v)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
}

export function SignalsPage() {
  return <Page title="Live signals" sub="Every boat and buoy with each of its trackers, exactly as the trackers report."><SignalTable /></Page>;
}

/** Rehearsal with simulated boats, and results that go to vMix by themselves. */
function RaceDayTools({ ov }: { ov: Overview }) {
  const act = useAct();
  const nav = useNavigate();
  const [fleetId, setFleetId] = useState('');
  const [laps, setLaps] = useState(1);
  const groups = ov.stages.flatMap((s) => s.groups.filter((g) => g.teams.length > 1).map((g) => ({ id: g.id, label: `${s.name} · ${g.name}` })));
  const pick = fleetId || (groups.at(-1)?.id ?? '');
  const start = () => act(() => api.post<{ id: number }>('/api/racing/rehearsal', { fleetId: pick || null, laps, startInS: 60 }), 'Rehearsal: start in 1 minute.').then((r: any) => r?.id && nav(`/racing/race/${r.id}`));
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section className="card flex flex-wrap items-center gap-2 px-4 py-3">
        <div className="min-w-48 flex-1">
          <div className="text-sm font-semibold text-ink-50">Rehearsal</div>
          <p className="text-xs text-ink-400">Simulated boats sail a short live race: try the player, TRACKING GFX and the 3D feed without trackers.</p>
        </div>
        <select className="input !w-auto max-w-full !py-1 text-sm" value={pick} onChange={(e) => setFleetId(e.target.value)} aria-label="Group">{groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</select>
        <select className="input !w-auto !py-1 text-sm" value={laps} onChange={(e) => setLaps(Number(e.target.value))} aria-label="Laps"><option value={1}>1 lap, about 7 min</option><option value={2}>2 laps, about 14 min</option></select>
        <Button size="sm" variant="primary" disabled={!groups.length} onClick={start}>Start in 1 min</Button>
      </section>
      <label className="card flex cursor-pointer items-center gap-3 px-4 py-3">
        <input type="checkbox" className="h-5 w-5" checked={ov.autoResults} onChange={(e) => { const on = e.target.checked; void act(() => api.put('/api/racing/auto-results', { on }), on ? 'Results go to vMix by themselves.' : 'Results are sent by hand.'); }} />
        <span>
          <span className="block text-sm font-semibold text-ink-50">Send results to vMix by itself</span>
          <span className="block text-xs text-ink-400">When every boat is in (or has a status), the race's points go into vMix graphics → Results.</span>
        </span>
      </label>
    </div>
  );
}

function AddRace({ fleetId, name, teams }: { fleetId: string; name: string; teams: string }) {
  const act = useAct();
  return <button onClick={() => act(() => api.post('/api/racing/races', { fleetId }), `${name}: race added.`)} className="rounded-md border border-ink-700 px-2 py-1 text-xs font-semibold text-ink-300 hover:border-accent-400 hover:text-accent-300" title={teams || 'No teams in this group yet'}>+ {name}</button>;
}

function AddAll({ setId }: { setId: string }) {
  const act = useAct();
  return <button onClick={() => act(() => api.post(`/api/racing/stages/${setId}/races`, {}), 'Next race added to every group.')} className="rounded-md bg-ink-800 px-2 py-1 text-xs font-semibold text-ink-200 hover:bg-ink-700">+ every group</button>;
}

// ---------- trackers ----------

export function TrackerSelect({ value, trackers, onChange, className, allowEmpty = true }: { value: number | null; trackers: Tracker[]; onChange: (v: number | null) => void; className?: string; allowEmpty?: boolean }) {
  const cur = trackers.find((t) => t.id === value);
  return (
    <select className={cx('input !py-1 text-sm', cur && (trackerFresh(cur) ? '!border-emerald-800' : ''), className)} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      title={cur ? `${cur.key} · last fix ${fmtAge(cur.ageS)} ago${cur.battery != null ? ` · battery ${cur.battery}%` : ''}` : 'No tracker'}>
      {allowEmpty && <option value="">—</option>}
      {trackers.map((t) => <option key={t.id} value={t.id}>{trackerFresh(t) ? '● ' : ''}{trackerName(t)}{t.team ? ` (${t.team.code})` : t.mark ? ` (${t.mark})` : ''}</option>)}
    </select>
  );
}

function TrackerDot({ t }: { t: Tracker | undefined }) {
  if (!t) return <span className="text-ink-600">—</span>;
  const fresh = trackerFresh(t);
  return (
    <span className="flex items-center gap-1.5 text-xs text-ink-400" title={`${t.key}`}>
      <span className={cx('h-2 w-2 rounded-full', fresh ? 'bg-emerald-400' : t.ageS != null && t.ageS < 600 ? 'bg-amber-400' : 'bg-ink-600')} />
      {fmtAge(t.ageS)}{t.battery != null && <span className={t.battery < 20 ? 'text-red-400' : ''}> · {t.battery}%</span>}
    </span>
  );
}

export function TeamsTrackersPage() {
  const [ov, fallback] = useOv();
  const act = useAct();
  const [q, setQ] = useState('');
  const [showArchive, setShowArchive] = useState(false);
  if (!ov) return <>{fallback}</>;
  const byId = new Map(ov.trackers.map((t) => [t.id, t]));
  const teams = ov.teams.filter((t) => !q || `${t.code} ${t.name}`.toLowerCase().includes(q.toLowerCase()));
  const setSlot = (teamId: string, slot: number, trackerId: number | null) => act(() => api.put(`/api/racing/teams/${teamId}/trackers/${slot}`, { trackerId }));
  return (
    <Page title="Teams & trackers" sub="Up to 3 trackers per boat (main and backups). New races of a group take these automatically; a race's own boats can differ (race → Boats)."
      actions={<label className="flex items-center gap-2 text-sm text-ink-400"><input type="checkbox" checked={showArchive} onChange={(e) => setShowArchive(e.target.checked)} /> show imported archive trackers</label>}>
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <section className="card min-w-0 overflow-hidden">
          <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2">
            <h2 className="text-sm font-semibold">Teams ({ov.teams.length})</h2>
            <input className="input ml-auto !w-48 !py-1 text-sm" placeholder="Find team…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-ink-500"><tr><th className="px-4 py-2">Team</th><th className="px-2">Tracker 1 (main)</th><th className="px-2">Tracker 2</th><th className="px-2">Tracker 3</th><th className="px-2">Signal</th></tr></thead>
            <tbody className="divide-y divide-ink-800">
              {teams.map((t) => (
                <tr key={t.id} className="hover:bg-ink-900/60">
                  <td className="px-4 py-1.5"><span className="mr-2 inline-block h-3 w-1.5 rounded-sm align-middle" style={{ background: t.color }} /><b className="text-ink-50">{t.code}</b> <span className="text-ink-400">{t.name}</span></td>
                  {[0, 1, 2].map((i) => <td key={i} className="px-2 py-1"><TrackerSelect value={t.trackers[i] ?? null} trackers={showArchive ? ov.trackers : realTrackers(ov.trackers, t.trackers[i])} onChange={(v) => setSlot(t.id, i + 1, v)} /></td>)}
                  <td className="px-2"><TrackerDot t={byId.get(t.trackers.find(Boolean) ?? -1)} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </section>
        <TrackerList ov={ov} />
      </div>
    </Page>
  );
}

function TrackerList({ ov }: { ov: Overview }) {
  const act = useAct();
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const live = realTrackers(ov.trackers);
  return (
    <section className="card h-fit overflow-hidden">
      <h2 className="border-b border-ink-800 px-4 py-2 text-sm font-semibold">Trackers ({live.length})</h2>
      <form className="flex gap-2 border-b border-ink-800 px-4 py-2" onSubmit={(e) => { e.preventDefault(); if (!key.trim()) return; void act(() => api.post('/api/racing/trackers', { key: key.trim(), label: label.trim() }), 'Tracker added.').then(() => { setKey(''); setLabel(''); }); }}>
        <input className="input !py-1 text-sm" placeholder="IMEI / id" value={key} onChange={(e) => setKey(e.target.value)} />
        <input className="input !py-1 text-sm" placeholder="Label (e.g. T07)" value={label} onChange={(e) => setLabel(e.target.value)} />
        <Button size="sm" variant="primary" type="submit">Add</Button>
      </form>
      <p className="px-4 py-2 text-xs text-ink-500">A tracker that sends data appears here by itself. Click a label to rename it.</p>
      <ul className="max-h-[60vh] divide-y divide-ink-800 overflow-y-auto">
        {live.map((t) => (
          <li key={t.id} className="flex items-center gap-2 px-4 py-1.5 text-sm">
            <InlineText value={t.label} placeholder={t.key} onSave={(v) => act(() => api.patch(`/api/racing/trackers/${t.id}`, { label: v }))} />
            <span className="truncate text-xs text-ink-500">{t.team?.code ?? t.mark ?? 'free'}</span>
            <span className="ml-auto"><TrackerDot t={t} /></span>
          </li>
        ))}
        {!live.length && <li className="px-4 py-6 text-center text-sm text-ink-500">No trackers yet.</li>}
      </ul>
    </section>
  );
}

/** Text that turns into a field on click; Enter or leaving saves, Esc cancels. */
export function InlineText({ value, placeholder, onSave, className }: { value: string; placeholder?: string; onSave: (v: string) => unknown; className?: string }) {
  const [edit, setEdit] = useState<string | null>(null);
  if (edit === null) return <button onClick={() => setEdit(value)} className={cx('truncate rounded px-1 text-left hover:bg-ink-800', !value && 'text-ink-500', className)} title="Click to edit">{value || placeholder || '—'}</button>;
  const done = (save: boolean) => { if (save && edit !== value) onSave(edit.trim()); setEdit(null); };
  return <input autoFocus className="input !py-0.5 text-sm" value={edit} onChange={(e) => setEdit(e.target.value)} onBlur={() => done(true)} onKeyDown={(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }} />;
}

// ---------- marks ----------

const ROLES: [string, string][] = [['mark', 'Buoy'], ['committee', 'Committee boat'], ['pin', 'Pin end'], ['gate', 'Gate buoy'], ['other', 'Other']];

export function MarksPage() {
  const [ov, fallback] = useOv();
  const act = useAct();
  const { ask, dialog } = useConfirm();
  const [name, setName] = useState('');
  if (!ov) return <>{fallback}</>;
  const byId = new Map(ov.trackers.map((t) => [t.id, t]));
  const save = (m: Mark, patch: Partial<Mark>) => act(() => api.patch(`/api/racing/marks/${m.id}`, patch));
  return (
    <Page title="Buoys & committee boat" sub="Every element of the course for the whole event. Each can carry a tracker (two for a long boat) or a fixed position; the course of each race uses them.">
      {dialog}
      <section className="card overflow-hidden">
        <form className="flex gap-2 border-b border-ink-800 px-4 py-2" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; void act(() => api.post('/api/racing/marks', { name: name.trim(), role: 'mark' }), 'Added.').then(() => setName('')); }}>
          <input className="input !w-64 !py-1 text-sm" placeholder="New element, e.g. M1, Pin, Committee boat" value={name} onChange={(e) => setName(e.target.value)} />
          <Button size="sm" variant="primary" type="submit">Add</Button>
        </form>
        {!ov.marks.length ? <div className="p-6"><Empty title="No buoys yet">Add them here, or import a Georacing archive: its buoys come with it.</Empty></div> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-ink-500"><tr><th className="px-4 py-2">Name</th><th className="px-2">Type</th><th className="px-2">Tracker</th><th className="px-2">Tracker 2</th><th className="px-2">Fixed position (lat, lon)</th><th className="px-2">Signal</th><th /></tr></thead>
            <tbody className="divide-y divide-ink-800">
              {ov.marks.map((m) => (
                <tr key={m.id} className="group hover:bg-ink-900/60">
                  <td className="px-4 py-1"><InlineText value={m.name} onSave={(v) => save(m, { name: v })} className="font-semibold text-ink-50" /></td>
                  <td className="px-2"><select className="input !py-1 text-sm" value={m.role} onChange={(e) => save(m, { role: e.target.value })}>{ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                  <td className="px-2"><TrackerSelect value={m.tracker1_id} trackers={realTrackers(ov.trackers, m.tracker1_id)} onChange={(v) => save(m, { tracker1_id: v })} /></td>
                  <td className="px-2"><TrackerSelect value={m.tracker2_id} trackers={realTrackers(ov.trackers, m.tracker2_id)} onChange={(v) => save(m, { tracker2_id: v })} /></td>
                  <td className="px-2"><InlineText value={m.lat != null && m.lon != null ? `${m.lat}, ${m.lon}` : ''} placeholder="from tracker"
                    onSave={(v) => { const [a, b] = v.split(/[,\s]+/).map(Number); return save(m, v ? { lat: a, lon: b } : { lat: null, lon: null }); }} /></td>
                  <td className="px-2"><TrackerDot t={byId.get(m.tracker1_id ?? -1)} /></td>
                  <td className="px-2 text-right"><button className="invisible rounded px-2 text-xs text-red-300 hover:bg-red-950 group-hover:visible"
                    onClick={async () => { if (await ask(`Delete ${m.name}?`, 'Courses that use it lose this point.', 'Delete')) void act(() => api.del(`/api/racing/marks/${m.id}`)); }}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>
    </Page>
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
  const frame = `<iframe src="${origin}/live" title="Race tracking" style="width:100%;height:600px;border:0" allow="fullscreen" loading="lazy"></iframe>`;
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
          <a className="text-sm font-semibold text-accent-300 hover:underline" href="/live" target="_blank" rel="noreferrer">Preview</a>
          <Button size="sm" variant="ghost" onClick={() => { void navigator.clipboard?.writeText(frame); toast.ok('Copied.'); }}>Copy code</Button>
        </div>
        <code className="block break-all rounded bg-ink-900 px-3 py-2 text-xs text-accent-200">{frame}</code>
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-ink-400">{pub === null ? '…' : pub ? 'Open: anyone can watch it. The rest of the dashboard still asks for the password.' : 'Closed: on another website visitors would see the login page.'}</p>
          <Button variant={pub ? 'ghost' : 'primary'} disabled={pub === null} onClick={() => void switchPub()}>{pub ? 'Close to the public' : 'Open to the public'}</Button>
        </div>
      </section>
      <section className="card divide-y divide-ink-800">
        {links.map(([l, url, d]) => (
          <div key={l} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="w-44 shrink-0 font-semibold text-ink-100">{l}</div>
            <code className="rounded bg-ink-900 px-2 py-1 text-xs text-accent-200">{url}</code>
            {url.startsWith('http') || url.startsWith('ws') ? <Button size="sm" variant="ghost" onClick={() => { void navigator.clipboard?.writeText(url); toast.ok('Copied.'); }}>Copy</Button> : null}
            <p className="w-full text-xs text-ink-500">{d}</p>
          </div>
        ))}
      </section>
      <p className="text-xs text-ink-500">TRACKING GFX (vMix graphics → Tracking GFX) can read these races directly: choose the source “This dashboard's tracking”.</p>
      <Badge tone="info">Event: {ov?.event.name ?? '…'}</Badge>
    </Page>
  );
}
