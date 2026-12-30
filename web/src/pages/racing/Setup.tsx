// Event setup: everything an event needs before racing, step after step on one page. Works for any event, so the next one
// can be prepared while the current one is on.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Team } from '../../api';
import { Button, cx, Empty, ErrorBox, Field, Loading, Modal, useConfirm } from '../../components/ui';
import { Colour, Icon, Menu, PageHead, Pill, Search } from '../../components/kit';
import { InlineText, MarksPanel, TrackerSelect, TrackersPanel } from './EventPages';
import { eventBody, eventDates, EventFields, eventFields, eventOk, eventPath, PlanDay, useMakeCurrent } from './Events';
import {
  allRaces, CourseBuild, dayKey, dayName, eventDays, fmtTime, Group, Mark, Overview, ownMarks, Participant, RaceItem, realTrackers, setupPath, Stage, StepKey, Template,
  trackerFresh, trackerName, useAct, useEvents, useOverview,
} from './data';
import { HtmlStep } from './SetupHtml';
import { ColoursStep, CrewsStep, GraphicsStep, useSetupSteps, VmixStep } from './SetupGraphics';

const INTRO: Record<StepKey, string> = {
  event: 'Name, days, boat class, format and points.',
  participants: 'The teams that take part. Click one for its boat, colour, trackers and more.',
  groups: 'Who sails with whom. Races are made for a group, and races ahead follow every change here.',
  crews: 'The sailors of each team with their photos, and the daily crews from the organiser\'s page.',
  graphics: 'Flags, emblems, backgrounds, lower-third photos and sponsors of every team, as vMix shows them.',
  colours: 'The colours of every team, from which the PNG generator makes the team elements.',
  vmix: 'Whether vMix answers and has a title for each graphic of the dashboard.',
  html: 'The graphics made here and shown by vMix as one web page: the show\'s playlist and the output.',
  trackers: 'Which tracker is on which boat. Races ahead follow; races already sailed keep theirs.',
  buoys: 'Committee boat, pin and buoys, each with a tracker or a fixed position.',
  course: 'The course every new race gets. A race can still have its own on its page.',
  races: 'Add a whole day at once. Teams, trackers and the course are filled in.',
};

const PART = { event: 'Event and teams', graphics: 'Broadcast graphics', tracking: 'Tracking' } as const;

/** A change of the setup; the pages about groups and teams refresh too. */
function useSet() {
  const act = useAct(), qc = useQueryClient();
  return async (f: () => Promise<unknown>, ok?: string) => { const r = await act(f, ok); void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'racing' }); return r; };
}

export function SetupPage() {
  const { eventId, step: asked } = useParams(), nav = useNavigate();
  const q = useOverview(eventId), events = useEvents(), cur = useMakeCurrent();
  const [auto, setAuto] = useState<StepKey | null>(null); // the step the page opened at; it does not jump when that one gets done
  const { steps, ready } = useSetupSteps(q.data), ev = q.data?.event.id;
  useEffect(() => { setAuto(null); }, [ev]);
  useEffect(() => { if (ev && ready && !auto) setAuto(steps.find((s) => !s.ok)?.key ?? 'participants'); }, [ev, ready, auto]); // eslint-disable-line react-hooks/exhaustive-deps
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const ov = q.data, step = steps.some((s) => s.key === asked) ? (asked as StepKey) : auto;
  if (!step) return <Loading />;
  const at = steps.findIndex((s) => s.key === step), next = steps[at + 1], done = steps.filter((s) => s.ok).length;
  return (
    <div className="space-y-4">
      {cur.dialog}
      <PageHead title="Event setup" sub={`${done} of ${steps.length} steps ready`} actions={<>
        <select className="input !h-8 !w-64 !py-0" aria-label="Event" value={ov.event.id} onChange={(e) => nav(setupPath(e.target.value, step))}>
          {(events.data ?? [ov.event]).map((e) => <option key={e.id} value={e.id}>{e.name}{e.active ? ' (current)' : ''}</option>)}
        </select>
        {!ov.event.active && <Button className="!h-8 !py-0" title="The dashboard, vMix graphics and live signals go over to this event" onClick={() => void cur.make(ov.event)}>Make current…</Button>}
        <Button className="!h-8 !py-0" onClick={() => nav(eventPath(ov.event))}>Open races</Button>
      </>} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Steps" className="lg:sticky lg:top-16">
          <ol className="flex gap-1 overflow-x-auto lg:block lg:space-y-1">
            {steps.map((s, i) => (
              <li key={s.key} className="shrink-0">{s.part !== steps[i - 1]?.part && <span className={cx('hidden px-2.5 pb-1 text-xs font-medium text-ink-500 lg:block', i ? 'pt-3' : 'pt-0')}>{PART[s.part]}</span>}<Link to={setupPath(ov.event.id, s.key)} aria-current={s.key === step ? 'step' : undefined} className={cx('flex items-center gap-3 rounded-md px-2.5 py-2', s.key === step ? 'bg-accent-500/15' : 'hover:bg-ink-800')}>
                <span className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold', s.ok ? 'bg-emerald-500 text-white' : s.key === step ? 'bg-accent-500 text-onaccent' : 'border-2 border-ink-600 text-ink-400')} aria-label={s.ok ? 'ready' : 'to do'}>{s.ok ? <Icon name="check" size={13} /> : i + 1}</span>
                <span className="min-w-0"><span className={cx('block text-sm font-medium', s.key === step ? 'text-accent-300' : 'text-ink-100')}>{s.label}</span><span className={cx('block truncate text-xs', s.ok ? 'text-ink-500' : 'text-amber-300')}>{s.note}</span></span>
              </Link></li>
            ))}
          </ol>
        </nav>
        <section className="min-w-0 space-y-4" key={`${ov.event.id}${step}`}>
          <div><h2 className="text-lg font-semibold text-ink-50">{steps[at].label}</h2><p className="text-sm text-ink-400">{step === 'groups' && ov.event.format === 'fleet' ? 'Everybody races together. New participants come in by themselves.' : INTRO[step]}</p></div>
          {step === 'event' && <EventStep ov={ov} />}
          {step === 'participants' && <ParticipantsStep ov={ov} />}
          {step === 'groups' && <GroupsStep ov={ov} />}
          {step === 'crews' && <CrewsStep ov={ov} />}
          {step === 'graphics' && <GraphicsStep ov={ov} />}
          {step === 'colours' && <ColoursStep ov={ov} />}
          {step === 'vmix' && <VmixStep />}
          {step === 'html' && <HtmlStep />}
          {step === 'trackers' && <TrackersPanel ov={ov} />}
          {step === 'buoys' && <MarksPanel ov={ov} />}
          {step === 'course' && <CourseStep ov={ov} />}
          {step === 'races' && <RacesStep ov={ov} />}
          <div className="flex justify-end pt-2">
            {next ? <Button variant={steps[at].ok ? 'primary' : 'secondary'} onClick={() => nav(setupPath(ov.event.id, next.key))}>Next: {next.label}<Icon name="chevron" /></Button>
              : <Button variant="primary" onClick={() => nav(eventPath(ov.event))}>Open races</Button>}
          </div>
        </section>
      </div>
    </div>
  );
}

// ---------- event ----------

function EventStep({ ov }: { ov: Overview }) {
  const set = useSet(), events = useEvents(), others = (events.data ?? []).filter((e) => e.id !== ov.event.id && !e.empty);
  const [f, setF] = useState(() => eventFields(ov.event)), dirty = JSON.stringify(f) !== JSON.stringify(eventFields(ov.event));
  const [from, setFrom] = useState(''), [what, setWhat] = useState({ participants: true, groups: true, buoys: true, course: true });
  const copy = async () => {
    const r: any = await set(() => api.post(`/api/racing/events/${ov.event.id}/copy`, { from, ...what }), 'Copied. What was already here is unchanged.');
    if (r) setFrom('');
  };
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <form className="card space-y-4 p-4" onSubmit={(e) => { e.preventDefault(); if (dirty && eventOk(f)) void set(() => api.patch(`/api/racing/events/${ov.event.id}`, eventBody(f)), 'Saved.'); }}>
        <EventFields f={f} setF={setF} />
        <Button type="submit" variant="primary" disabled={!dirty || !eventOk(f)}>Save</Button>
      </form>
      {others.length > 0 && (
        <div className="card space-y-4 p-4">
          <div><h3 className="font-semibold text-ink-50">Start from another event</h3><p className="text-sm text-ink-400">Adds to what is here already. Trackers and races are not copied.</p></div>
          <Field label="Event"><select className="input" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Choose…</option>{others.map((e) => <option key={e.id} value={e.id}>{e.name} · {eventDates(e)}</option>)}</select></Field>
          <div className="space-y-1.5">
            {([['participants', 'Participants', 'with boat, colour and note'], ['groups', 'Stages and groups', 'without the teams in them'], ['buoys', 'Buoys', 'without their trackers'], ['course', 'Course', '']] as const).map(([k, l, d]) => (
              <label key={k} className="flex items-center gap-2 text-sm text-ink-200"><input type="checkbox" checked={what[k]} onChange={() => setWhat({ ...what, [k]: !what[k] })} />{l}{d && <span className="text-ink-500">{d}</span>}</label>
            ))}
          </div>
          <Button disabled={!from || !Object.values(what).some(Boolean)} onClick={() => void copy()}>Copy</Button>
        </div>
      )}
    </div>
  );
}

// ---------- participants ----------

const groupsOf = (ov: Overview, id: string) => ov.stages.flatMap((s) => s.groups.filter((g) => g.teams.some((t) => t.id === id)).map((g) => ({ stage: s.name, group: g.name })));

function ParticipantsStep({ ov }: { ov: Overview }) {
  const set = useSet(), { ask, dialog } = useConfirm();
  const [q, setQ] = useState(''), [add, setAdd] = useState(false), [open, setOpen] = useState<string | null>(null);
  const url = (t: Participant) => `/api/racing/events/${ov.event.id}/participants/${t.id}`, byId = new Map(ov.trackers.map((t) => [t.id, t]));
  const list = ov.teams.filter((t) => `${t.code} ${t.name} ${t.boat}`.toLowerCase().includes(q.trim().toLowerCase())), shown = ov.teams.find((t) => t.id === open);
  return (
    <>
      {dialog}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" className="!h-8 !py-0" onClick={() => setAdd(true)}><Icon name="plus" size={15} />Add teams</Button>
        {ov.teams.length > 8 && <span className="ml-auto"><Search value={q} onChange={setQ} placeholder="Team or boat" /></span>}
      </div>
      {!ov.teams.length ? <Empty title="No teams yet">Pick them from the team database or paste a list. An earlier event can be copied in the step Event.</Empty> : (
        <div className="card overflow-x-auto"><table className="tbl min-w-[760px] table-fixed">
          <colgroup><col className="w-[30%]" /><col /><col className="w-[20%]" /><col className="w-[17%]" /><col className="w-28" /><col className="w-12" /></colgroup>
          <thead><tr><th>Team</th><th>Group</th><th>Boat</th><th>Tracker</th><th>Status</th><th aria-label="More" /></tr></thead>
          <tbody>{list.map((t) => {
            const g = groupsOf(ov, t.id), tr = t.trackers.filter(Boolean).map((x) => byId.get(x!));
            return (
              <tr key={t.id} className={cx('cursor-pointer', t.out && 'opacity-60')} onClick={() => setOpen(t.id)}>
                <td className="truncate"><Colour c={t.color} /><button className="font-semibold text-ink-50 hover:text-accent-300" onClick={(e) => { e.stopPropagation(); setOpen(t.id); }}>{t.code}</button> <span className="text-ink-300">{t.name}</span></td>
                <td className="truncate" title={g.map((x) => `${x.stage} · ${x.group}`).join('\n')}>{g.length ? <>{g.at(-1)!.group}<span className="text-ink-500"> · {g.at(-1)!.stage}</span></> : <span className="text-ink-500">None</span>}</td>
                <td onClick={(e) => e.stopPropagation()}><InlineText value={t.boat} placeholder="Add" onSave={(v) => set(() => api.patch(url(t), { boat: v }))} /></td>
                <td className="truncate">{tr.length ? <>{trackerName(tr[0])}{tr.length > 1 && <span className="text-ink-500"> +{tr.length - 1}</span>}</> : <span className="text-ink-500">None</span>}</td>
                <td>{t.out ? <Pill tone="grey">Out</Pill> : <Pill tone="green">Racing</Pill>}</td>
                <td className="!px-2.5"><Menu label={`More for ${t.code}`} width={260} items={[
                  { label: 'Settings…', onClick: () => setOpen(t.id) },
                  { label: t.out ? 'Back in the event' : 'Out of the event', hint: t.out ? '' : 'not in races ahead', onClick: () => void set(() => api.patch(url(t), { out: !t.out }), t.out ? `${t.code} is racing.` : `${t.code} is out of the races ahead.`) },
                  null,
                  { label: 'Remove…', danger: true, onClick: async () => { if (await ask(`Remove ${t.name} from this event?`, 'It leaves its groups and the races ahead here. The team stays in the team database.', 'Remove')) void set(() => api.del(url(t)), `${t.code} removed.`); } },
                ]} /></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {add && <AddTeams ov={ov} onClose={() => setAdd(false)} />}
      {shown && <ParticipantForm key={shown.id} ov={ov} t={shown} onClose={() => setOpen(null)} />}
    </>
  );
}

/** “POL Poland”, “POL;Poland” or a line copied from a spreadsheet. */
const readTeams = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const m = l.match(/^([^\s,;]+)[\s,;]*(.*)$/)!; return { code: m[1].toUpperCase(), name: m[2].trim() }; });

function AddTeams({ ov, onClose }: { ov: Overview; onClose: () => void }) {
  const set = useSet(), all = useQuery({ queryKey: ['teams'], queryFn: () => api.get<Team[]>('/api/teams') });
  const [ids, setIds] = useState<string[]>([]), [q, setQ] = useState(''), [text, setText] = useState(''), [paste, setPaste] = useState(false);
  const here = new Set(ov.teams.map((t) => t.id)), free = (all.data ?? []).filter((t) => !here.has(t.id)).sort((a, b) => a.code.localeCompare(b.code));
  const list = free.filter((t) => `${t.code} ${t.name}`.toLowerCase().includes(q.trim().toLowerCase())), typed = readTeams(text), known = new Map((all.data ?? []).map((t) => [t.code.toUpperCase(), t]));
  const n = paste ? typed.length : ids.length;
  const save = async () => { if (await set(() => api.post(`/api/racing/events/${ov.event.id}/participants`, paste ? { teams: typed } : { teamIds: ids }), `${n} ${n === 1 ? 'team' : 'teams'} added.`)) onClose(); };
  const every = list.length > 0 && list.every((t) => ids.includes(t.id));
  return (
    <Modal wide open onClose={onClose} title="Add teams" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!n} onClick={() => void save()}>{n ? `Add ${n} ${n === 1 ? 'team' : 'teams'}` : 'Add teams'}</Button></>}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Where from" className="inline-flex rounded-md border border-ink-700 p-0.5">
            {[['From the database', false], ['Type or paste a list', true]].map(([l, v]) => <button key={String(l)} role="radio" aria-checked={paste === v} onClick={() => setPaste(v as boolean)} className={cx('rounded px-3 py-1 text-sm font-medium', paste === v ? 'bg-ink-700 text-ink-50' : 'text-ink-400 hover:text-ink-100')}>{l}</button>)}
          </div>
          {!paste && <span className="ml-auto flex items-center gap-2">
            {list.length > 0 && <Button size="sm" variant="ghost" onClick={() => setIds(every ? ids.filter((x) => !list.some((t) => t.id === x)) : [...new Set([...ids, ...list.map((t) => t.id)])])}>{every ? 'Clear' : `Select all ${list.length}`}</Button>}
            <Search value={q} onChange={setQ} placeholder="Name or code" /></span>}
        </div>
        {paste ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="One team per line: code, then name"><textarea className="input min-h-[260px] font-mono" placeholder={'POL Poland\nBRA Brazil\nESP Spain'} value={text} onChange={(e) => setText(e.target.value)} /></Field>
            <div><div className="label">Will be added</div>
              {!typed.length ? <p className="text-sm text-ink-500">A code already in the database is that team. A new code becomes a new team.</p>
                : <ul className="max-h-[260px] overflow-y-auto text-sm">{typed.map((t, i) => { const k = known.get(t.code); return <li key={i} className="flex gap-2 border-b border-ink-800 py-1.5"><b className="w-14 shrink-0 font-medium text-ink-50">{t.code}</b><span className="min-w-0 flex-1 truncate">{k?.name ?? (t.name || t.code)}</span><span className="text-ink-500">{!k ? 'New team' : here.has(k.id) ? 'Already here' : ''}</span></li>; })}</ul>}
            </div>
          </div>
        ) : all.isLoading ? <Loading /> : !free.length ? <Empty title="Every team of the database is here">Type or paste a list to add new ones.</Empty> : (
          <div className="grid max-h-[50vh] gap-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
            {list.map((t) => (
              <label key={t.id} className={cx('flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm', ids.includes(t.id) ? 'border-accent-500 bg-accent-500/10' : 'border-ink-700 hover:bg-ink-800')}>
                <input type="checkbox" checked={ids.includes(t.id)} onChange={() => setIds(ids.includes(t.id) ? ids.filter((x) => x !== t.id) : [...ids, t.id])} /><b className="w-10 shrink-0 font-medium text-ink-50">{t.code}</b><span className="truncate text-ink-300">{t.name}</span>
              </label>
            ))}
            {!list.length && <p className="text-sm text-ink-500">No team has this name or code.</p>}
          </div>
        )}
      </div>
    </Modal>
  );
}

function ParticipantForm({ ov, t, onClose }: { ov: Overview; t: Participant; onClose: () => void }) {
  const set = useSet(), team = useQuery({ queryKey: ['team', t.id], queryFn: () => api.get<Team>(`/api/teams/${t.id}`) });
  const [f, setF] = useState({ boat: t.boat, color: t.ownColor, note: t.note, out: t.out, country: t.country }), [tr, setTr] = useState(t.trackers);
  const [who, setWho] = useState<{ name: string; code: string; nickname: string; aliases: string } | null>(null);
  const db = team.data && { name: team.data.name, code: team.data.code, nickname: team.data.nickname, aliases: team.data.aliases.join(', ') }, w = who ?? db;
  const groups = groupsOf(ov, t.id), trackers = realTrackers(ov.trackers, ...t.trackers);
  const save = async () => {
    const ok = await set(async () => {
      if (who) await api.patch(`/api/teams/${t.id}`, { name: who.name, code: who.code, nickname: who.nickname, aliases: who.aliases.split(',').map((x) => x.trim()).filter(Boolean) });
      await api.patch(`/api/racing/events/${ov.event.id}/participants/${t.id}`, f);
      for (const i of [0, 1, 2]) if (tr[i] !== t.trackers[i]) await api.put(`/api/racing/teams/${t.id}/trackers/${i + 1}?event=${ov.event.id}`, { trackerId: tr[i] });
      return true;
    }, 'Saved.');
    if (ok) onClose();
  };
  return (
    <Modal wide open onClose={onClose} title={`${t.code} · ${t.name}`} footer={<><Link to={`/vmix/teams/${t.id}`} className="mr-auto self-center text-sm text-accent-300 hover:underline">Crew, photos and graphics</Link><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!!who && (!who.name.trim() || !who.code.trim())} onClick={() => void save()}>Save</Button></>}>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-4">
          <h3 className="font-semibold text-ink-50">In this event</h3>
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <Field label="Boat" hint="Shown where trackers are given out."><input className="input" placeholder={`e.g. ${ov.event.boatClass.name} no. 3`} maxLength={40} value={f.boat} onChange={(e) => setF({ ...f, boat: e.target.value })} /></Field>
            <Field label="Colour on the map"><span className="flex items-center gap-2"><input type="color" className="h-9 w-14 cursor-pointer rounded border border-ink-700 bg-transparent" value={f.color ?? t.color} onChange={(e) => setF({ ...f, color: e.target.value })} />{f.color && <button type="button" className="text-xs text-ink-400 hover:text-ink-100 hover:underline" onClick={() => setF({ ...f, color: null })}>Use national</button>}</span></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {['Main tracker', 'Backup 1', 'Backup 2'].map((l, i) => <Field key={l} label={l}><TrackerSelect className="!mx-0 !w-full !border-ink-700" value={tr[i] ?? null} trackers={trackers} onChange={(v) => setTr(tr.map((x, k) => (k === i ? v : v != null && x === v ? null : x)))} /></Field>)}
          </div>
          <Field label="Country" hint="For the flag in 3D, when the code is not a country's."><input className="input !w-28 font-mono uppercase" placeholder="GER" maxLength={3} value={f.country} onChange={(e) => setF({ ...f, country: e.target.value.toUpperCase() })} /></Field>
          <Field label="Note"><textarea className="input min-h-[56px]" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <label className="flex items-start gap-2 text-sm text-ink-200"><input type="checkbox" className="mt-1" checked={f.out} onChange={(e) => setF({ ...f, out: e.target.checked })} /><span>Out of the event<span className="block text-ink-500">Left out of races that have not started. Results so far stay.</span></span></label>
        </div>
        <div className="space-y-4">
          <h3 className="font-semibold text-ink-50">Team, in every event</h3>
          {!w ? <Loading /> : <>
            <div className="grid grid-cols-[1fr_110px] gap-3">
              <Field label="Name"><input className="input" maxLength={120} value={w.name} onChange={(e) => setWho({ ...w, name: e.target.value })} /></Field>
              <Field label="Code"><input className="input font-mono uppercase" maxLength={20} value={w.code} onChange={(e) => setWho({ ...w, code: e.target.value })} /></Field>
            </div>
            <Field label="Nickname"><input className="input" maxLength={120} value={w.nickname} onChange={(e) => setWho({ ...w, nickname: e.target.value })} /></Field>
            <Field label="Other spellings" hint="Used in declarations, separated by commas."><input className="input" value={w.aliases} onChange={(e) => setWho({ ...w, aliases: e.target.value })} /></Field>
          </>}
          <div><div className="label">Groups</div><p className="text-sm text-ink-300">{groups.length ? groups.map((g) => `${g.stage} · ${g.group}`).join(', ') : 'None yet'}</p></div>
        </div>
      </div>
    </Modal>
  );
}

// ---------- groups ----------

function GroupsStep({ ov }: { ov: Overview }) {
  const set = useSet(), { ask, dialog } = useConfirm();
  const [pick, setPick] = useState<string | null>(null), [add, setAdd] = useState(false), [over, setOver] = useState<string | null>(null);
  const stage = ov.stages.find((s) => s.id === pick) ?? [...ov.stages].reverse().find((s) => s.groups.some((g) => g.teams.length)) ?? ov.stages[0];
  if (!stage) return <>
    <Empty title="No groups yet" action={<Button variant="primary" onClick={() => setAdd(true)}>Create the first stage</Button>}>A stage is one split of the teams into groups, such as the Qualifying Series.</Empty>
    {add && <NewStage ov={ov} onClose={() => setAdd(false)} onDone={setPick} />}
  </>;
  const placed = new Set(stage.groups.flatMap((g) => g.teams.map((t) => t.id))), free = ov.teams.filter((t) => !t.out && !placed.has(t.id)), byId = new Map(ov.teams.map((t) => [t.id, t]));
  const size = stage.groups.at(-1)?.size ?? 4, sets = `/api/fleet-sets/${stage.id}`;
  const place = (teamId: string, fleetId: string) => { if (!stage.groups.find((g) => g.id === fleetId)?.teams.some((t) => t.id === teamId)) void set(() => api.post(`${sets}/place`, { teamId, fleetId })); };
  /** Onto a team of a full group: the two change places. */
  const swap = (teamId: string, g: Group, i: number) => { if (g.teams[i].id !== teamId) void set(() => api.post(`${sets}/place`, { teamId, fleetId: g.id, position: i + 1, onOccupied: 'swap' })); };
  const short = free.length - stage.groups.reduce((n, g) => n + g.size - g.teams.length, 0);
  const fill = async (order: 'code' | 'draw') => {
    // in a later stage only some of the teams sail: never fill it with everyone by accident
    const more = Math.ceil(short / size);
    if (stage.groups.length && more > 0 && !(await ask(`Put all ${free.length} teams into ${stage.name}?`, `There are too few places, so ${more} more ${more === 1 ? 'group is' : 'groups are'} made. To put in only some of the teams, drag them into the groups.`, 'Put all in', false))) return;
    void set(() => api.post(`/api/racing/events/${ov.event.id}/stages/${stage.id}/fill`, { size, order }), order === 'draw' ? 'Teams drawn into the groups.' : 'Teams put into the groups.');
  };
  const races = (l: Group[]) => l.reduce((n, g) => n + g.races.length, 0), warn = (n: number) => (n ? ` ${n} ${n === 1 ? 'race stays' : 'races stay'}, but without a group.` : '');
  return (
    <>
      {dialog}
      <div className="flex flex-wrap items-center gap-2">
        {ov.stages.map((s) => <button key={s.id} aria-pressed={s.id === stage.id} onClick={() => setPick(s.id)} className={cx('h-8 rounded-md border px-3 text-sm font-medium', s.id === stage.id ? 'border-accent-500 bg-accent-500/15 text-accent-300' : 'border-ink-700 text-ink-300 hover:bg-ink-800')}>{s.name}</button>)}
        <Button variant="ghost" className="!h-8 !py-0" onClick={() => setAdd(true)}><Icon name="plus" size={15} />New stage</Button>
        <span className="ml-auto"><StageMenu stage={stage} current={ov.event.active} onDelete={async () => { if (await ask(`Delete ${stage.name}?`, `The stage and its groups are deleted. Teams stay in the event.${warn(races(stage.groups))}`, 'Delete')) void set(() => api.del(sets), 'Deleted.'); }} /></span>
      </div>
      <div className={cx('flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2', over === 'free' ? 'border-accent-400 bg-accent-500/10' : 'border-ink-800 bg-ink-900')}
        onDragOver={(e) => { e.preventDefault(); setOver('free'); }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); setOver(null); const t = e.dataTransfer.getData('text/team'); if (placed.has(t)) void set(() => api.post(`${sets}/unassign`, { teamId: t })); }}>
        <span className="text-sm text-ink-400">{free.length ? `${free.length} without a group:` : !ov.teams.length ? 'Add participants first.' : 'Every team has a group. Drag one here to take it out.'}</span>
        {free.map((t) => <Chip key={t.id} t={t} />)}
        {free.length > 0 && <span className="ml-auto flex gap-2"><Button size="sm" onClick={() => void fill('draw')} title="In random order">Draw</Button><Button size="sm" variant="primary" onClick={() => void fill('code')} title={`Group after group, in the order of their codes. New groups are made when there are too few places.`}>Put into groups</Button></span>}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
        {stage.groups.map((g) => (
          <section key={g.id} aria-label={g.name} className={cx('card p-3', over === g.id && 'ring-2 ring-accent-400')}
            onDragOver={(e) => { e.preventDefault(); setOver(g.id); }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); setOver(null); const t = e.dataTransfer.getData('text/team'); if (t) place(t, g.id); }}>
            <header className="mb-2 flex items-center gap-2">
              <h3 className="min-w-0 flex-1"><InlineText value={g.name} className="font-semibold text-ink-50" onSave={(v) => v && set(() => api.patch(`/api/fleets/${g.id}`, { name: v }))} /></h3>
              <span className={cx('shrink-0 text-xs', g.teams.length < g.size ? 'text-amber-300' : 'text-ink-500')}>{g.teams.length} of {g.size}</span>
              <Menu label={`More for ${g.name}`} items={[
                { label: 'One more place', disabled: g.size >= 30, onClick: () => void set(() => api.patch(`/api/fleets/${g.id}`, { size: g.size + 1 })) },
                { label: 'One place fewer', disabled: g.size <= Math.max(1, g.teams.length), onClick: () => void set(() => api.patch(`/api/fleets/${g.id}`, { size: g.size - 1 })) },
                null,
                { label: 'Delete…', danger: true, onClick: async () => { if (await ask(`Delete ${g.name}?`, `Its teams are without a group again.${warn(g.races.length)}`, 'Delete')) void set(() => api.del(`/api/fleets/${g.id}`), 'Deleted.'); } },
              ]} />
            </header>
            <ul className="space-y-1">
              {g.teams.map((x, i) => { const t = byId.get(x.id); return t && <li key={t.id} className="flex items-center gap-1" onDrop={(e) => { if (g.teams.length < g.size) return; e.preventDefault(); e.stopPropagation(); setOver(null); const id = e.dataTransfer.getData('text/team'); if (id) swap(id, g, i); }}><Chip t={t} wide /><button aria-label={`Take ${t.code} out of ${g.name}`} title="Take out" className="grid h-7 w-7 shrink-0 place-items-center rounded text-ink-500 hover:bg-ink-800 hover:text-ink-50" onClick={() => void set(() => api.post(`${sets}/unassign`, { teamId: t.id, fleetId: g.id }))}><Icon name="close" size={14} /></button></li>; })}
              {g.teams.length < g.size && (
                <li><select className="input !h-8 !border-dashed !py-0 text-sm text-ink-400" aria-label={`Add a team to ${g.name}`} value="" onChange={(e) => e.target.value && place(e.target.value, g.id)}>
                  <option value="">Add a team…</option>
                  {free.length > 0 && <optgroup label="Without a group">{free.map((t) => <option key={t.id} value={t.id}>{t.code} {t.name}</option>)}</optgroup>}
                  {stage.groups.filter((o) => o.id !== g.id && o.teams.length).map((o) => <optgroup key={o.id} label={`From ${o.name}`}>{o.teams.filter((t) => !g.teams.some((x) => x.id === t.id)).map((t) => <option key={t.id} value={t.id}>{t.code} {t.name}</option>)}</optgroup>)}
                </select></li>
              )}
            </ul>
          </section>
        ))}
        <button onClick={() => void set(() => api.post(`${sets}/fleets`, { name: nextGroup(stage), size }))} className="grid min-h-[96px] place-items-center rounded-lg border border-dashed border-ink-700 text-sm text-ink-400 hover:border-ink-500 hover:text-ink-100">Add a group</button>
      </div>
      {add && <NewStage ov={ov} onClose={() => setAdd(false)} onDone={setPick} />}
    </>
  );
}
const nextGroup = (s: Stage) => { const have = new Set(s.groups.map((g) => g.name)); return Array.from({ length: 26 }, (_, i) => `Group ${String.fromCharCode(65 + i)}`).find((n) => !have.has(n)) ?? `Group ${s.groups.length + 1}`; };

function Chip({ t, wide }: { t: Participant; wide?: boolean }) {
  return <span draggable onDragStart={(e) => { e.dataTransfer.setData('text/team', t.id); e.dataTransfer.effectAllowed = 'move'; }} title={`${t.name}${t.out ? ' (out of the event)' : ''}, drag to a group`}
    className={cx('flex h-7 cursor-grab items-center truncate rounded bg-ink-800 px-2 text-sm active:cursor-grabbing', wide && 'min-w-0 flex-1', t.out && 'line-through opacity-60')}><Colour c={t.color} /><b className="font-medium text-ink-50">{t.code}</b>{wide && <span className="ml-1.5 truncate text-ink-400">{t.name}</span>}</span>;
}

function StageMenu({ stage, current, onDelete }: { stage: Stage; current: boolean; onDelete: () => void }) {
  const set = useSet(), nav = useNavigate(), [name, setName] = useState<string | null>(null);
  return <>
    <Menu label={`More for ${stage.name}`} width={260} items={[
      { label: 'Rename…', onClick: () => setName(stage.name) },
      current && { label: 'Places, final series, matchboard…', onClick: () => { try { localStorage.setItem('fleetSet', stage.id); } catch { /* not kept */ } nav('/vmix/groups'); } },
      null,
      { label: 'Delete stage…', danger: true, onClick: onDelete },
    ]} />
    <Modal open={name != null} onClose={() => setName(null)} title="Stage name" footer={<><Button onClick={() => setName(null)}>Cancel</Button><Button variant="primary" disabled={!name?.trim()} onClick={() => void set(() => api.patch(`/api/fleet-sets/${stage.id}`, { name }), 'Saved.').then(() => setName(null))}>Save</Button></>}>
      <Field label="Name"><input className="input" value={name ?? ''} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
    </Modal>
  </>;
}

function NewStage({ ov, onClose, onDone }: { ov: Overview; onClose: () => void; onDone: (id: string) => void }) {
  const set = useSet(), teams = ov.teams.filter((t) => !t.out).length;
  const [f, setF] = useState({ name: ov.stages.length ? '' : 'Qualifying Series', size: '4', groups: String(Math.max(1, Math.ceil(teams / 4))), fill: ov.stages.length || !teams ? 'none' : 'code' });
  const size = Number(f.size), groups = Number(f.groups), places = size * groups, ok = !!f.name.trim() && size >= 1 && size <= 30 && groups >= 1 && groups <= 26;
  const save = async () => { const r: any = await set(() => api.post(`/api/racing/events/${ov.event.id}/stages`, { name: f.name, size, groups, fill: f.fill }), 'Stage created.'); if (r) { onDone(r.id); onClose(); } };
  return (
    <Modal open onClose={onClose} title="New stage" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={() => void save()}>Create stage</Button></>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ok) void save(); }}>
        <Field label="Name"><input className="input" placeholder="e.g. Quarterfinals" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Teams in a group"><input className="input" type="number" min={1} max={30} value={f.size} onChange={(e) => setF({ ...f, size: e.target.value, groups: Number(e.target.value) > 0 && f.fill !== 'none' ? String(Math.max(1, Math.ceil(teams / Number(e.target.value)))) : f.groups })} /></Field>
          <Field label="Groups"><input className="input" type="number" min={1} max={26} value={f.groups} onChange={(e) => setF({ ...f, groups: e.target.value })} /></Field>
        </div>
        <Field label="Teams"><select className="input" value={f.fill} onChange={(e) => setF({ ...f, fill: e.target.value })}><option value="none">Leave the groups empty</option><option value="code">Put all {teams} teams in, by code</option><option value="draw">Draw all {teams} teams</option></select></Field>
        {f.fill !== 'none' && ok && teams > places && <p className="text-sm text-ink-400">{teams} teams need {Math.ceil(teams / size)} groups, so more are made.</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- course ----------

type Elements = CourseBuild['elements'];
/** The buoys that fit each part of the course, by their type and name. */
function guess(marks: Mark[]): Elements {
  const is = (m: Mark, role: string, name: RegExp) => m.role === role || m.role.endsWith(`_${role}`) || name.test(m.name);
  const boat = marks.find((m) => is(m, 'committee', /committee|\brc\b|start boat/i)), pins = marks.filter((m) => is(m, 'pin', /\bpin\b/i)), pin = pins.find((m) => /start/i.test(m.name)) ?? pins[0], end = pins.find((m) => /finish/i.test(m.name)) ?? pin;
  const gates = marks.filter((m) => is(m, 'gate', /gate|\b[34][ps]\b/i)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })), rest = marks.filter((m) => m !== boat && !pins.includes(m) && !gates.includes(m));
  const named = (re: RegExp) => rest.find((m) => re.test(m.name)), m1 = named(/^(m|mark )?1$|windward|top/i) ?? rest[0], m2 = named(/^(m|mark )?2$/i), m3 = named(/^(m|mark )?3$/i), lee = named(/leeward|bottom/i) ?? gates[0];
  return {
    ...(boat && pin ? { start: [pin.id, boat.id], finish: [end.id, boat.id] } : {}), ...(gates.length > 1 ? { gate: [gates[0].id, gates[1].id] } : {}),
    ...(m1 ? { m1: m1.id } : {}), ...(m2 ? { m2: m2.id } : {}), ...(m3 ? { m3: m3.id } : {}), ...(lee ? { leeward: lee.id } : {}),
  };
}

function CourseStep({ ov }: { ov: Overview }) {
  const set = useSet(), tpl = useQuery({ queryKey: ['racing', 'templates'], queryFn: () => api.get<Template[]>('/api/racing/templates'), staleTime: Infinity });
  const marks = ownMarks(ov), was = ov.event.course;
  const [c, setC] = useState<CourseBuild>(() => ({ template: was?.template ?? 'windward_leeward', laps: was?.laps ?? 2, finishAfterGate: was?.finishAfterGate ?? false, rounding: was?.rounding ?? null, elements: { ...guess(marks), ...was?.elements } }));
  const [apply, setApply] = useState<'missing' | 'all' | 'none'>('missing');
  if (tpl.isLoading) return <Loading />;
  if (!marks.length) return <Empty title="Add the buoys first" action={<Link to={setupPath(ov.event.id, 'buoys')}><Button variant="primary">Buoys</Button></Link>}>The course is built from them.</Empty>;
  const t = tpl.data?.find((x) => x.id === c.template), own = new Set(marks.map((m) => m.id)), has = (v: Elements[string] | undefined) => (Array.isArray(v) ? v.length === 2 && v[0] !== v[1] && v.every((x) => own.has(x)) : own.has(v ?? -1));
  const missing = t?.roles.filter((r) => !has(c.elements[r.key])) ?? [], ahead = allRaces(ov).filter((r) => r.state === 'upcoming' && !r.actualStart), bare = ahead.filter((r) => !r.hasCourse).length;
  const put = (key: string, v: number, i?: number) => setC((o) => { const cur = o.elements[key], pair = Array.isArray(cur) ? [...cur] : [0, 0]; if (i != null) pair[i] = v; return { ...o, elements: { ...o.elements, [key]: i == null ? v : (pair as [number, number]) } }; });
  const select = (key: string, label: string, v: number | undefined, i?: number) => <select key={i ?? 0} aria-label={i == null ? label : `${label}, ${i + 1} of 2`} className="input !h-9 !py-0 text-sm" value={v || ''} onChange={(e) => put(key, Number(e.target.value), i)}><option value="">Choose…</option>{marks.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>;
  const save = () => set(() => api.put<{ races: number }>(`/api/racing/events/${ov.event.id}/course`, { course: c, apply }), 'Course saved.');
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_280px]">
      <div className="card space-y-5 p-4">
        <div role="radiogroup" aria-label="Course" className="flex flex-wrap gap-2">{tpl.data?.map((x) => <button key={x.id} role="radio" aria-checked={x.id === c.template} onClick={() => setC({ ...c, template: x.id })} title={x.description} className={cx('rounded-md border px-3 py-1.5 text-sm', x.id === c.template ? 'border-accent-500 bg-accent-500/15 font-medium text-accent-300' : 'border-ink-700 text-ink-300 hover:bg-ink-800')}>{x.label}</button>)}</div>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Laps"><span className="inline-flex rounded-md border border-ink-700 p-0.5">{[1, 2, 3, 4, 5].map((n) => <button key={n} aria-pressed={c.laps === n} onClick={() => setC({ ...c, laps: n })} className={cx('h-7 w-8 rounded text-sm font-medium', c.laps === n ? 'bg-accent-500 text-onaccent' : 'text-ink-300 hover:bg-ink-800')}>{n}</button>)}</span></Field>
          <Field label="Leave marks to"><select className="input !h-9 !py-0" value={c.rounding ?? ''} onChange={(e) => setC({ ...c, rounding: (e.target.value || null) as CourseBuild['rounding'] })}><option value="">Either side</option><option value="port">Port</option><option value="starboard">Starboard</option></select></Field>
          {t?.options.finishAfterGate && <label className="flex h-9 items-center gap-2 text-sm text-ink-300"><input type="checkbox" checked={!!c.finishAfterGate} onChange={(e) => setC({ ...c, finishAfterGate: e.target.checked })} />Through the gate before the finish</label>}
        </div>
        <div className="space-y-2">
          {t?.roles.map((r) => { const v = c.elements[r.key]; return (
            <div key={r.key} className="grid items-center gap-2 text-sm sm:grid-cols-[200px_1fr]"><span className={cx(has(v) ? 'text-ink-300' : 'text-amber-300')}>{r.label.replace(/ \(.*/, '')}</span>
              {r.pair ? <span className="grid grid-cols-2 gap-2">{[0, 1].map((i) => select(r.key, r.label, Array.isArray(v) ? v[i] : undefined, i))}</span> : select(r.key, r.label, typeof v === 'number' ? v : undefined)}</div>
          ); })}
        </div>
        <div className="flex flex-wrap items-end gap-3 border-t border-ink-800 pt-4">
          {ahead.length > 0 && <Field label="Use it for"><select className="input !h-9 !w-auto !py-0" value={apply} onChange={(e) => setApply(e.target.value as typeof apply)}><option value="missing">{bare ? `New races and ${bare} ahead without a course` : 'New races only'}</option><option value="all">New races and all {ahead.length} ahead</option>{bare > 0 && <option value="none">New races only</option>}</select></Field>}
          <Button variant="primary" className="!h-9" disabled={missing.length > 0} onClick={() => void save()}>Save course</Button>
          {was && <Button variant="ghost" className="!h-9" title="New races then take the course of the race before" onClick={() => void set(() => api.put(`/api/racing/events/${ov.event.id}/course`, { course: null }), 'New races take the course of the race before.')}>Do not use a fixed course</Button>}
        </div>
      </div>
      {t && <CourseSketch t={t} c={c} marks={marks} has={has} />}
    </div>
  );
}

/** The course as a drawing, wind from the top. Not to scale. */
function CourseSketch({ t, c, marks, has }: { t: Template; c: CourseBuild; marks: Mark[]; has: (v: Elements[string] | undefined) => boolean }) {
  const roles = new Set(t.roles.map((r) => r.key)), wide = roles.has('m2'), at: Record<string, [number, number]> = { m1: [wide ? 170 : 130, 60], m2: [70, t.id === 'triangle' ? 135 : 95], m3: t.id === 'triangle' ? [170, 210] : [70, 200], gate: [wide ? 170 : 130, 210], leeward: [130, 210], start: [wide ? 170 : 130, 255], finish: [wide ? 170 : 130, 255] };
  const same = String(c.elements.start) === String(c.elements.finish), name = (id: number | undefined) => marks.find((m) => m.id === id)?.name ?? '?';
  if (!same) at.finish = [wide ? 90 : 215, 255];
  const lee = roles.has('gate') ? 'gate' : 'leeward', back = c.finishAfterGate && t.options.finishAfterGate;
  const loop = t.id === 'triangle' ? ['start', 'm1', 'm2', 'm3', ...(c.laps > 1 ? ['m1'] : []), 'finish'] : t.id === 'trapezoid' ? ['start', 'm1', 'm2', 'm3', lee, ...(c.laps > 1 ? ['m1', ...(back ? [lee] : [])] : []), 'finish'] : ['start', 'm1', ...(c.laps > 1 || back ? [lee] : []), 'finish'];
  const w = 24, dot = (k: string) => { const v = c.elements[k], ok = has(v), [x, y] = at[k], cls = ok ? 'fill-amber-400' : 'fill-none stroke-amber-400', line = k === 'start' || k === 'finish'; if (k === 'finish' && same) return null;
    const label = <text x={k === 'm2' || k === 'm3' ? x - 12 : line ? x : x + (Array.isArray(v) || k === 'gate' ? w + 10 : 12)} y={line ? y + 20 : y + 4} textAnchor={line ? 'middle' : k === 'm2' || k === 'm3' && t.id !== 'triangle' ? 'end' : 'start'} className="fill-ink-300 text-[11px]">{line ? (k === 'start' && same ? 'Start and finish' : k === 'start' ? 'Start' : 'Finish') : k === 'gate' ? 'Gate' : name(v as number)}</text>;
    return <g key={k}>{line || k === 'gate' ? <><line x1={x - w} x2={x + w} y1={y} y2={y} strokeDasharray={line ? undefined : '3 3'} className="stroke-ink-400" /><circle cx={x - w} cy={y} r={5} className={cls} /><circle cx={x + w} cy={y} r={5} className={cls} /></> : <circle cx={x} cy={y} r={7} className={cls} />}{label}</g>; };
  return (
    <figure className="card p-3">
      <svg viewBox="0 0 260 285" className="w-full" role="img" aria-label={`${t.label}, ${c.laps} ${c.laps === 1 ? 'lap' : 'laps'}`}>
        <defs><marker id="leg" viewBox="0 0 8 8" refX="4" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" className="fill-accent-400" /></marker></defs>
        <g className="stroke-ink-500 text-ink-500"><path d="M20 12v26M14 31l6 7 6-7" fill="none" strokeWidth={2} strokeLinecap="round" /></g><text x={32} y={28} className="fill-ink-500 text-[11px]">Wind</text>
        {loop.slice(1).map((k, i) => { const a = at[loop[i]], b = at[k], off = b[1] < a[1] ? 7 : -7, x1 = a[0] + off, x2 = b[0] + off; return <path key={i} d={`M${x1} ${a[1]}L${(x1 + x2) / 2} ${(a[1] + b[1]) / 2}L${x2} ${b[1]}`} fill="none" strokeWidth={2} markerMid="url(#leg)" className="stroke-accent-400/70" />; })}
        {[...roles].map(dot)}
      </svg>
      <figcaption className="text-center text-sm text-ink-400">{c.laps} {c.laps === 1 ? 'lap' : 'laps'}</figcaption>
    </figure>
  );
}

// ---------- races ----------

function RacesStep({ ov }: { ov: Overview }) {
  const [plan, setPlan] = useState<string | null>(null), set = useSet(), { ask, dialog } = useConfirm(), tz = ov.event.timezone;
  const pub = useQuery({ queryKey: ['racing', 'public-site'], queryFn: () => api.get<{ on: boolean }>('/api/racing/public-site') });
  const label = new Map(ov.stages.flatMap((s) => s.groups.flatMap((g) => g.races.map((r) => [r.id, `${g.name} · Race ${r.raceNo}`] as const))));
  const races = allRaces(ov).sort((a, b) => (a.startAt ?? Infinity) - (b.startAt ?? Infinity) || a.id - b.id), by = new Map<string, RaceItem[]>();
  for (const r of races) { const k = r.startAt ? dayKey(r.startAt, tz) : ''; by.set(k, [...(by.get(k) ?? []), r]); }
  const today = dayKey(Date.now(), tz), days = [...new Set([...(ov.event.startsOn ? eventDays({ ...ov.event, from: null, to: null }) : []), ...by.keys()])].filter(Boolean).sort();
  const real = realTrackers(ov.trackers), online = real.filter(trackerFresh).length;
  if (!ov.stages.some((s) => s.groups.length)) return <Empty title="Make the groups first" action={<Link to={setupPath(ov.event.id, 'groups')}><Button variant="primary">Groups</Button></Link>}>Every race belongs to a group.</Empty>;
  const block = (k: string, title: string, l: RaceItem[]) => (
    <section key={k} className="card">
      <header className="flex h-11 items-center gap-2 px-3"><h3 className="font-semibold text-ink-50">{title}</h3>{k === today && <Pill tone="amber">Today</Pill>}<span className="text-sm text-ink-500">{l.length ? `${l.length} ${l.length === 1 ? 'race' : 'races'}` : 'No races'}</span>
        {k && k >= today && <Button size="sm" variant={l.length ? 'ghost' : 'secondary'} className="ml-auto" onClick={() => setPlan(k)}>Plan the day</Button>}</header>
      {l.length > 0 && <ul className="border-t border-ink-800">{l.map((r) => (
        <li key={r.id} className="flex h-9 items-center gap-3 border-b border-ink-800 px-3 text-sm last:border-0"><span className="w-12 tabular-nums text-ink-50">{fmtTime(r.startAt, tz)}</span>
          <Link to={`/racing/race/${r.id}`} className="min-w-0 flex-1 truncate text-ink-100 hover:text-accent-300">{label.get(r.id) ?? r.name}</Link>
          {r.state === 'upcoming' && <>
            {!r.boats ? <span className="text-amber-300">No boats</span> : r.noTracker > 0 ? <span className="text-amber-300">{r.noTracker} without a tracker</span> : <span className="text-ink-500">{r.boats} boats</span>}
            {!r.hasCourse && <span className="text-amber-300">No course</span>}
            <button aria-label={`Delete ${label.get(r.id) ?? r.name}`} title="Delete" className="grid h-7 w-7 place-items-center rounded text-ink-500 hover:bg-ink-800 hover:text-ink-50" onClick={async () => { if (await ask(`Delete ${label.get(r.id) ?? r.name}?`, 'It has not been sailed yet.', 'Delete')) void set(() => api.del(`/api/racing/races/${r.id}`), 'Deleted.'); }}><Icon name="close" size={14} /></button>
          </>}
        </li>))}</ul>}
    </section>
  );
  return (
    <>
      {dialog}
      {!days.length && <Empty title="No days yet" action={<Button variant="primary" onClick={() => setPlan(today)}>Plan a day</Button>}>Set the first day in the step Event, or plan one now.</Empty>}
      {days.map((d, i) => block(d, `Day ${i + 1} · ${dayName(d)}`, by.get(d) ?? []))}
      {by.has('') && block('', 'No start time yet', by.get('')!)}
      {ov.event.active && <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-ink-400">Before the first start:
        <Link to="/racing/signals" className="text-accent-300 hover:underline">Live signals, {online} of {real.length} trackers online</Link>
        <Link to="/racing/import" className="text-accent-300 hover:underline">Website module, {pub.data?.on ? 'open to the public' : 'closed'}</Link></div>}
      {plan && <PlanDay ov={ov} day={plan} onClose={() => setPlan(null)} />}
    </>
  );
}
