// Events: the list of all of them, adding and changing one, and planning a day of races.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { ALL_TIMEZONES, COMMON_TIMEZONES, tzLabel } from '../../timezones';
import { Button, cx, ErrorBox, Field, Loading, Modal, useConfirm } from '../../components/ui';
import { Icon, Menu, PageHead, Pill } from '../../components/kit';
import { AreaMap, middle } from './raceMap';
import { Area, dayName, eventDays, EventItem, EventKind, fmtTime, Overview, setupPath, useAct, useEvents, zonedMs } from './data';

const dayMonth = (d: string, year = false) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }).format(Date.parse(d));
export function eventDates(e: Pick<EventItem, 'startsOn' | 'days' | 'from' | 'to' | 'timezone' | 'year'>) {
  const d = eventDays(e);
  return !d.length ? String(e.year) : d.length === 1 ? dayMonth(d[0], true) : `${dayMonth(d[0], d[0].slice(0, 4) !== d.at(-1)!.slice(0, 4))} – ${dayMonth(d.at(-1)!, true)}`;
}

/** Makes an event the one the whole dashboard works on. */
export function useMakeCurrent() {
  const act = useAct(), qc = useQueryClient(), { ask, dialog } = useConfirm();
  const make = async (e: { id: string; name: string }) => {
    if (!(await ask(`Make ${e.name} the current event?`, 'The whole dashboard goes over to it: groups, line-ups, results, trackers and buoys, and the graphics for vMix. Nothing of the other event is deleted.', 'Make current', false))) return;
    await act(() => api.post(`/api/racing/events/${e.id}/current`), `${e.name} is the current event.`); void qc.invalidateQueries();
  };
  return { make, dialog };
}

export function EventsPage() {
  const q = useEvents(), act = useAct(), nav = useNavigate(), { ask, dialog } = useConfirm(), cur = useMakeCurrent();
  const [form, setForm] = useState(false);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const list = q.data ?? [];
  return (
    <div className="space-y-4">
      {dialog}{cur.dialog}
      <PageHead title="Events" sub="Open an event to see its races by day." actions={<Button variant="primary" className="!h-8 !py-0" onClick={() => setForm(true)}><Icon name="plus" size={15} />New event</Button>} />
      <div className="card overflow-x-auto">
        <table className="tbl min-w-[760px] table-fixed">
          <colgroup><col /><col className="w-52" /><col className="w-64" /><col className="w-40" /><col className="w-40" /><col className="w-12" /></colgroup>
          <thead><tr><th>Event</th><th>Dates</th><th>Races</th><th>Time zone</th><th aria-label="Open" /><th aria-label="More" /></tr></thead>
          <tbody>
            {list.map((e) => (
              <tr key={e.id} className="cursor-pointer" onClick={() => nav(eventPath(e))}>
                <td><span className="flex items-center gap-2.5"><Link to={eventPath(e)} onClick={(x) => x.stopPropagation()} className="truncate text-[15px] font-medium text-ink-50 hover:text-accent-300">{e.name}</Link>{e.active && <Pill tone="blue" title="Groups, trackers and vMix graphics work on this event">Current</Pill>}</span></td>
                <td className="tabular-nums">{eventDates(e)}</td>
                <td><span className="flex items-center gap-2.5">{e.live > 0 && <Pill tone="live">{e.live} live</Pill>}<span className="text-ink-300">{e.races ? [e.upcoming && `${e.upcoming} upcoming`, e.over && `${e.over} past`].filter(Boolean).join(', ') : 'No races yet'}</span></span></td>
                <td className="truncate text-ink-400">{e.timezone.replace(/^.*\//, '').replace(/_/g, ' ')}</td>
                <td><span className="flex justify-end gap-1.5"><Button size="sm" variant="ghost" onClick={(x) => { x.stopPropagation(); nav(setupPath(e.id)); }}>Set up</Button><Button size="sm" onClick={(x) => { x.stopPropagation(); nav(eventPath(e)); }}>Races</Button></span></td>
                <td className="!px-2.5"><Menu label={`More for ${e.name}`} items={[
                  { label: 'Set up', onClick: () => nav(setupPath(e.id)) },
                  !e.active && { label: 'Make current…', onClick: () => void cur.make(e) },
                  !e.active && e.empty && { label: 'Delete', danger: true, onClick: async () => { if (await ask(`Delete ${e.name}?`, 'It has no races and no groups.', 'Delete')) void act(() => api.del(`/api/racing/events/${e.id}`), 'Deleted.'); } },
                ]} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {form && <NewEvent tz={list.find((x) => x.active)?.timezone} onClose={() => setForm(false)} />}
    </div>
  );
}
/** The current event keeps the short address, so old links still work. */
export const eventPath = (e: { id: string; active: boolean }) => (e.active ? '/racing' : `/racing/event/${e.id}`);

type EventFieldsV = { name: string; startsOn: string; days: string; timezone: string; classId: string; className: string; classLengthM: string; format: EventKind['format']; scoring: EventKind['scoring']; area: Area | null };
/** Classes with a name and length of their own. */
const OWN = ['sailboat', 'motorboat', 'other'];
const CLASS: [string, [string, string][]][] = [
  ['Yachts', [['ssl47', 'SSL47'], ['tp52', 'TP52 (52 Super Series)'], ['j70', 'J/70']]],
  ['Dinghies, skiffs and catamarans', [['optimist', 'Optimist'], ['ilca6', 'ILCA 6'], ['ilca7', 'ILCA 7'], ['470', '470'], ['49er', '49er'], ['49erfx', '49erFX'], ['nacra17', 'Nacra 17']]],
  ['Other', [['sailboat', 'Another sailing boat'], ['motorboat', 'Motorboat'], ['other', 'Another sport']]],
];
/** What usually goes with a class; it can still be changed. */
const usual = (id: string): Pick<EventFieldsV, 'format' | 'scoring'> => (id === 'ssl47' ? { format: 'groups', scoring: 'places' } : { format: 'fleet', scoring: id === 'tp52' ? 'tp52' : 'rrs' });
const POINTS: Record<EventKind['scoring'], [string, string]> = {
  places: ['Points by place, most wins', 'SSL: 4, 3, 2, 1. The numbers are in Tracking GFX.'],
  tp52: ['Low points, 52 Super Series', '1st = 1, 2nd = 2. DNF, RET and DNS: finishers + 2. DSQ: starters + 1. No race is dropped.'],
  rrs: ['Low points, Racing Rules', '1st = 1, 2nd = 2. Out of the race: boats entered + 1. No race is dropped.'],
};
export const eventFields = (e: Pick<EventItem, 'name' | 'timezone' | 'startsOn' | 'days' | 'area' | keyof EventKind> | null, tz?: string): EventFieldsV => ({ name: e?.name ?? '', startsOn: e?.startsOn ?? '', days: String(e?.days ?? 5), timezone: e?.timezone ?? tz ?? 'Europe/Warsaw', classId: e?.boatClass.id ?? 'ssl47', className: OWN.includes(e?.boatClass.id ?? '') ? e!.boatClass.name : '', classLengthM: OWN.includes(e?.boatClass.id ?? '') ? String(e!.boatClass.lengthM) : '', format: e?.format ?? 'groups', scoring: e?.scoring ?? 'places', area: e?.area ?? null });
export const eventBody = (f: EventFieldsV) => ({ name: f.name, startsOn: f.startsOn || null, days: Number(f.days), timezone: f.timezone, classId: f.classId, className: f.className, classLengthM: f.classLengthM ? Number(f.classLengthM) : null, format: f.format, scoring: f.scoring, area: f.area });
export const eventOk = (f: EventFieldsV) => !!f.name.trim() && Number.isInteger(Number(f.days)) && Number(f.days) >= 1 && Number(f.days) <= 60 && (!OWN.includes(f.classId) || !f.classLengthM || (Number(f.classLengthM) >= 1 && Number(f.classLengthM) <= 100));
export function EventFields({ f, setF, mapClass }: { mapClass?: string; f: EventFieldsV; setF: (f: EventFieldsV) => void }) {
  const events = useEvents().data, near = useMemo(() => { const a = events?.find((e) => e.active && e.area)?.area ?? events?.find((e) => e.area)?.area; return a ? middle(a) : null; }, [events]);
  const now = useRef(f), setArea = useRef(setF); now.current = f; setArea.current = setF; // the map keeps its handles for as long as it is open
  return (
    <>
      <div className="space-y-4">
      <Field label="Name"><input className="input" value={f.name} onChange={(x) => setF({ ...f, name: x.target.value })} /></Field>
      <div className="grid grid-cols-[1fr_120px] gap-3">
        <Field label="First day"><input className="input tabular-nums" type="date" value={f.startsOn} onChange={(x) => setF({ ...f, startsOn: x.target.value })} /></Field>
        <Field label="Days"><input className="input tabular-nums" type="number" min={1} max={60} value={f.days} onChange={(x) => setF({ ...f, days: x.target.value })} /></Field>
      </div>
      <Field label="Time zone" hint="Race times are shown and typed in it."><select className="input" value={f.timezone} onChange={(x) => setF({ ...f, timezone: x.target.value })}>
        <optgroup label="Common">{COMMON_TIMEZONES.map((t) => <option key={t} value={t}>{tzLabel(t)}</option>)}</optgroup>
        <optgroup label="All">{ALL_TIMEZONES.filter((t) => !COMMON_TIMEZONES.includes(t)).map((t) => <option key={t} value={t}>{tzLabel(t)}</option>)}</optgroup>
      </select></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Boat class or sport"><select className="input" value={f.classId} onChange={(x) => setF({ ...f, classId: x.target.value, className: '', classLengthM: '', ...usual(x.target.value) })}>
          {CLASS.map(([g, l]) => <optgroup key={g} label={g}>{l.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</optgroup>)}
        </select></Field>
        <Field label="Format"><select className="input" value={f.format} onChange={(x) => setF({ ...f, format: x.target.value as EventKind['format'] })}>
          <option value="groups">Stages and groups</option><option value="fleet">One fleet, all race together</option>
        </select></Field>
      </div>
      {OWN.includes(f.classId) && <div className="grid grid-cols-[1fr_120px] gap-3">
        <Field label="Name of the class"><input className="input" maxLength={40} placeholder="e.g. J/70" value={f.className} onChange={(x) => setF({ ...f, className: x.target.value })} /></Field>
        <Field label="Length, m"><input className="input tabular-nums" type="number" min={1} max={100} step="0.01" value={f.classLengthM} onChange={(x) => setF({ ...f, classLengthM: x.target.value })} /></Field>
      </div>}
      <Field label="Points" hint={POINTS[f.scoring][1]}><select className="input" value={f.scoring} onChange={(x) => setF({ ...f, scoring: x.target.value as EventKind['scoring'] })}>
        {(Object.keys(POINTS) as EventKind['scoring'][]).map((k) => <option key={k} value={k}>{POINTS[k][0]}</option>)}
      </select></Field>
      </div>
      <div><span className="label">Race area</span><AreaMap className={mapClass} value={f.area} onChange={(area) => setArea.current({ ...now.current, area })} near={near} />
        <p className="text-xs text-ink-500">Where the boats sail. The 3D makes its shore, hills and buildings from it; it can be marked later too.</p></div>
    </>
  );
}

/** A new event; its setup opens afterwards. */
export function NewEvent({ tz, onClose }: { tz?: string; onClose: () => void }) {
  const act = useAct(), nav = useNavigate(), [f, setF] = useState(() => eventFields(null, tz)), ok = eventOk(f) && !!f.startsOn;
  const save = async () => { const r: any = await act(() => api.post('/api/racing/events', eventBody(f)), 'Event added.'); if (r) { onClose(); nav(setupPath(r.id, 'event')); } };
  return (
    <Modal wide open onClose={onClose} title="New event" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={() => void save()}>Add event</Button></>}>
      <form className="grid gap-x-6 gap-y-4 md:grid-cols-2" onSubmit={(x) => { x.preventDefault(); if (ok) void save(); }}><EventFields f={f} setF={setF} mapClass="h-72 md:h-[26rem]" /><button type="submit" hidden /></form>
    </Modal>
  );
}

/** Several races of one day at once: the groups in turn, round after round. */
export function PlanDay({ ov, day, onClose }: { ov: Overview; day: string; onClose: () => void }) {
  const act = useAct(), tz = ov.event.timezone;
  const [on, setOn] = useState(day), [first, setFirst] = useState('11:00'), [every, setEvery] = useState('30'), [rounds, setRounds] = useState('1'), [ids, setIds] = useState<string[]>([]);
  useEffect(() => setOn(day), [day]);
  const stages = ov.stages.filter((s) => s.groups.length), groups = stages.flatMap((s) => s.groups.map((g) => ({ ...g, stage: s.name })));
  const plan = useMemo(() => {
    const t0 = zonedMs(on, first, tz), step = Number(every) * 60_000, n = Math.min(12, Math.max(0, Math.round(Number(rounds)) || 0)), sel = groups.filter((g) => ids.includes(g.id));
    if (t0 == null || !(step > 0)) return [];
    return Array.from({ length: n }, (_, k) => sel.map((g, i) => ({ g, no: Math.max(0, ...g.races.map((r) => r.raceNo)) + k + 1, start: t0 + (k * sel.length + i) * step }))).flat();
  }, [on, first, every, rounds, ids, ov]);
  const past = plan.length > 0 && plan[0].start < Date.now(), many = plan.length > 60;
  const save = async () => { if (await act(() => api.post('/api/racing/plan', { races: plan.map((p) => ({ fleetId: p.g.id, scheduledStart: p.start })) }), `${plan.length} ${plan.length === 1 ? 'race' : 'races'} added.`)) onClose(); };
  return (
    <Modal wide open onClose={onClose} title="Plan a race day" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!plan.length || many} onClick={() => void save()}>{plan.length ? `Add ${plan.length} ${plan.length === 1 ? 'race' : 'races'}` : 'Add races'}</Button></>}>
      <div className="grid gap-6 md:grid-cols-[1.2fr_1fr]">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Day"><input className="input tabular-nums" type="date" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
            <Field label={`First start (${tz.replace(/^.*\//, '').replace(/_/g, ' ')})`}><input className="input tabular-nums" type="time" value={first} onChange={(e) => setFirst(e.target.value)} /></Field>
            <Field label="Minutes between starts"><input className="input tabular-nums" type="number" min={1} max={600} value={every} onChange={(e) => setEvery(e.target.value)} /></Field>
            <Field label="Races for each group"><input className="input tabular-nums" type="number" min={1} max={12} value={rounds} onChange={(e) => setRounds(e.target.value)} /></Field>
          </div>
          <fieldset><legend className="label">Groups</legend>
            <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
              {stages.map((s) => (
                <div key={s.id}><div className="mb-1 text-xs text-ink-500">{s.name}</div>
                  <div className="grid gap-1 sm:grid-cols-2">{s.groups.map((g) => (
                    <label key={g.id} className={cx('flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm', ids.includes(g.id) ? 'border-accent-500 bg-accent-500/10' : 'border-ink-700 hover:bg-ink-800')}>
                      <input type="checkbox" checked={ids.includes(g.id)} onChange={() => setIds(ids.includes(g.id) ? ids.filter((x) => x !== g.id) : [...ids, g.id])} /><b className="shrink-0 font-medium text-ink-50">{g.name}</b><span className="truncate text-xs text-ink-500">{g.teams.map((t) => t.code).join(' ') || 'no teams yet'}</span>
                    </label>))}</div>
                </div>
              ))}
              {!stages.length && <p className="text-sm text-ink-400">This event has no groups yet. <Link to={setupPath(ov.event.id, 'groups')} className="text-accent-300 hover:underline">Create them in Event setup</Link></p>}
            </div>
          </fieldset>
        </div>
        <div>
          <div className="label">{plan.length ? `${dayName(on)}` : 'Races'}</div>
          {plan.length ? <ol className="max-h-96 overflow-y-auto text-sm">{plan.map((p, i) => <li key={i} className="flex gap-3 border-b border-ink-800 py-1.5"><span className="w-12 font-medium tabular-nums text-ink-50">{fmtTime(p.start, tz)}</span><span>{p.g.name} · Race {p.no}</span></li>)}</ol>
            : <p className="text-sm text-ink-500">Choose the groups that race. They start one after another in this order.</p>}
          {past && <p className="mt-2 text-sm text-amber-300">The first start is in the past.</p>}{many && <p className="mt-2 text-sm text-amber-300">At most 60 races at a time.</p>}
          {plan.length > 0 && <p className="mt-2 text-xs text-ink-500">Teams, trackers and the course are filled in like for any new race.</p>}
        </div>
      </div>
    </Modal>
  );
}

/** Shown over the races of an event the dashboard is not working on. */
export function NotCurrent({ event }: { event: Overview['event'] }) {
  const cur = useMakeCurrent();
  return <div className="flex flex-wrap items-center gap-3 rounded-lg border border-ink-700 bg-ink-900 px-4 py-2.5 text-sm text-ink-300">{cur.dialog}<span className="flex-1">This is not the current event. You can set it up ahead of time; vMix graphics, line-ups and live signals work on the current one.</span><Button size="sm" onClick={() => void cur.make(event)}>Make current</Button></div>;
}
