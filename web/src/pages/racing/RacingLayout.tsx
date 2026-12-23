import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useMatch, useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { cx, ErrorBox, Loading } from '../../components/ui';
import { fmtAge, fmtTime, Group, RaceItem, stateTone, useAct, useOverview } from './data';

const OPEN_KEY = 'racing-open-stages';

/** Tracking section: the event's stages → groups → races on the left (always in view), the page on the right. */
export function RacingLayout() {
  const ov = useOverview();
  const m = useMatch('/racing/race/:raceId/*');
  const current = Number(m?.params.raceId) || 0;
  const [open, setOpenState] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(OPEN_KEY) || '{}'); } catch { return {}; } });
  const setOpen = (id: string, v: boolean) => setOpenState((o) => { const n = { ...o, [id]: v }; try { localStorage.setItem(OPEN_KEY, JSON.stringify(n)); } catch { /* storage unavailable */ } return n; });
  const [filter, setFilter] = useState('');
  // phone: the list of races folds away so the page itself is on top
  const [list, setList] = useState(false);
  useEffect(() => setList(false), [current]);

  // the stage of the race on screen is always open
  const currentStage = ov.data?.stages.find((s) => s.groups.some((g) => g.races.some((r) => r.id === current)))?.id;

  const receiver = ov.data?.receiver;
  const recvAge = receiver?.lastAt ? (Date.now() - receiver.lastAt) / 1000 : null;
  const top = ({ isActive }: { isActive: boolean }) => cx('flex items-center justify-between whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium',
    isActive ? 'bg-accent-500/15 text-accent-300' : 'text-ink-300 hover:bg-ink-900 hover:text-ink-50');

  return (
    <div className="mx-auto flex max-w-[2000px] flex-col gap-4 px-4 py-4 md:flex-row lg:px-6">
      <nav aria-label="Tracking" className="md:sticky md:top-[64px] md:max-h-[calc(100dvh-80px)] md:w-72 md:shrink-0 md:overflow-y-auto">
        <ul className="mb-3 flex gap-1 overflow-x-auto md:block md:space-y-0.5">
          <li><NavLink end to="/racing" className={top}>Races <Kbd k="B" /></NavLink></li>
          <li><NavLink to="/racing/signals" className={top}>Live signals <Kbd k="S" /></NavLink></li>
          <li><NavLink to="/racing/teams" className={top}>Teams &amp; trackers <Kbd k="T" /></NavLink></li>
          <li><NavLink to="/racing/marks" className={top}>Buoys &amp; committee boat <Kbd k="M" /></NavLink></li>
          <li><NavLink to="/racing/import" className={top}>Import &amp; outputs <Kbd k="I" /></NavLink></li>
        </ul>
        {receiver && (
          <div className="mb-3 flex items-center gap-2 rounded-md bg-ink-900 px-3 py-1.5 text-xs text-ink-400" title={receiver.error || `Trackers send to port ${receiver.port}`}>
            <span className={cx('h-2 w-2 rounded-full', receiver.error ? 'bg-red-400' : recvAge != null && recvAge < 30 ? 'bg-emerald-400' : 'bg-ink-600')} />
            {receiver.error ? `Receiver: ${receiver.error}` : receiver.port ? `Receiver :${receiver.port} · ${recvAge == null ? 'no data yet' : `last ${fmtAge(recvAge)} ago`}` : 'Tracker receiver off'}
          </div>
        )}
        <button onClick={() => setList(!list)} aria-expanded={list} className="mb-2 w-full rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-left text-sm font-semibold text-ink-200 md:hidden">{list ? '▾ Hide races' : '▸ Races'}</button>
        <div className={cx(!list && 'hidden md:block')}>
        <input className="input mb-2 !py-1.5 text-sm" placeholder="Find group or race…  /" value={filter} onChange={(e) => setFilter(e.target.value)} id="racing-filter" />
        {ov.isLoading && <Loading />}
        {ov.error && <ErrorBox error={ov.error} onRetry={() => ov.refetch()} />}
        {ov.data?.stages.map((s) => {
          const races = s.groups.flatMap((g) => g.races);
          const live = races.filter((r) => r.state === 'live').length;
          const groups = filter ? s.groups.filter((g) => `${s.name} ${g.name} ${g.teams.map((t) => t.code).join(' ')}`.toLowerCase().includes(filter.toLowerCase())) : s.groups;
          if (filter && !groups.length) return null;
          const isOpen = !!filter || s.id === currentStage || (open[s.id] ?? (live > 0 || races.some((r) => r.state === 'upcoming')));
          return (
            <section key={s.id} className="mb-1">
              <div className="group/stage flex items-center rounded-md hover:bg-ink-900">
                <button onClick={() => setOpen(s.id, !isOpen)} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left">
                  <span className={cx('text-ink-500 transition-transform', isOpen && 'rotate-90')}>›</span>
                  <span className="truncate text-xs font-bold uppercase tracking-wider text-ink-300">{s.name}</span>
                  {live > 0 && <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-red-500" title={`${live} live`} />}
                  <span className="ml-auto text-[11px] text-ink-500">{races.length || ''}</span>
                </button>
                <StageAdd setId={s.id} groups={s.groups.length} />
              </div>
              {isOpen && groups.map((g) => <GroupRow key={g.id} g={g} current={current} tz={ov.data!.event.timezone} />)}
            </section>
          );
        })}
        {!!ov.data?.otherRaces.length && (
          <section className="mt-2">
            <div className="px-2 py-1.5 text-xs font-bold uppercase tracking-wider text-ink-500">Not in a group</div>
            {ov.data.otherRaces.map((r) => <RaceRow key={r.id} r={r} label={r.name} current={current} tz={ov.data!.event.timezone} />)}
          </section>
        )}
        </div>
      </nav>
      <main className="min-w-0 flex-1"><Shortcuts /><Outlet /></main>
    </div>
  );
}

function Kbd({ k }: { k: string }) {
  return <kbd className="hidden rounded md:inline border border-ink-700 px-1 text-[10px] text-ink-500">{k}</kbd>;
}

/** Keys anywhere in the section: B/S/T/M/I pages, / find. */
function Shortcuts() {
  const nav = useNavigate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable) return;
      const k = e.key.toLowerCase();
      if (k === '/') { e.preventDefault(); document.getElementById('racing-filter')?.focus(); }
      else if (k === 'b') nav('/racing');
      else if (k === 's') nav('/racing/signals');
      else if (k === 't') nav('/racing/teams');
      else if (k === 'm') nav('/racing/marks');
      else if (k === 'i') nav('/racing/import');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav]);
  return null;
}

function StageAdd({ setId, groups }: { setId: string; groups: number }) {
  const act = useAct();
  if (!groups) return null;
  return (
    <button title="Add the next race to every group of this stage" onClick={() => act(() => api.post(`/api/racing/stages/${setId}/races`, {}), 'Next race added to every group.')}
      className="mr-1 hidden rounded px-1.5 text-xs text-ink-400 hover:bg-ink-800 hover:text-accent-300 group-hover/stage:block">+ race all</button>
  );
}

function GroupRow({ g, current, tz }: { g: Group; current: number; tz: string }) {
  const act = useAct();
  const nav = useNavigate();
  const add = () => act(() => api.post<{ id: number }>('/api/racing/races', { fleetId: g.id }), `${g.name}: race added.`).then((r: any) => r?.id && nav(`/racing/race/${r.id}`));
  return (
    <div className="ml-3 border-l border-ink-800 pl-2">
      <div className="group/g flex items-center gap-2 rounded px-2 py-1 hover:bg-ink-900" title={g.teams.map((t) => `${t.code} ${t.name}`).join('\n') || 'No teams in this group yet'}>
        <span className="text-sm font-semibold text-ink-100">{g.name}</span>
        <span className="truncate text-[11px] text-ink-500">{g.teams.map((t) => t.code).join(' ')}</span>
        <button onClick={add} title="Add the group's next race (teams, their trackers and the last course are filled in)"
          className="ml-auto shrink-0 rounded bg-ink-800 px-1.5 text-xs text-ink-300 hover:bg-accent-500 hover:text-white md:hidden md:group-hover/g:block">+ race</button>
      </div>
      {g.races.map((r) => <RaceRow key={r.id} r={r} label={`Race ${r.raceNo}`} current={current} tz={tz} />)}
    </div>
  );
}

function RaceRow({ r, label, current, tz }: { r: RaceItem; label: string; current: number; tz: string }) {
  const warn = r.state !== 'replay' && (!r.hasCourse || r.noTracker > 0);
  return (
    <Link to={`/racing/race/${r.id}`} className={cx('group/r ml-2 flex items-center gap-2 rounded px-2 py-1 text-sm',
      r.id === current ? 'bg-accent-500/15 text-accent-200' : 'text-ink-300 hover:bg-ink-900 hover:text-ink-50')}>
      <span className={cx('h-2 w-2 shrink-0 rounded-full', stateTone[r.state])} />
      <span className="truncate">{label}</span>
      {warn && <span className="text-amber-400" title={[!r.hasCourse && 'No course', r.noTracker > 0 && `${r.noTracker} boat(s) without a tracker`].filter(Boolean).join(' · ')}>⚠</span>}
      {r.resultsSentAt && <span className="text-[10px] text-emerald-400" title="Results sent to vMix graphics → Results">✓</span>}
      <span className="ml-auto shrink-0 text-[11px] tabular-nums text-ink-500 group-hover/r:hidden">{fmtTime(r.startAt, tz)}</span>
      <span role="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); window.open(`/player.html?race=${r.id}`, '_blank'); }} title="Open the 2D player in a new tab"
        className="ml-auto hidden shrink-0 rounded px-1 text-xs text-ink-400 hover:bg-ink-800 hover:text-accent-300 group-hover/r:block">▶ player</span>
    </Link>
  );
}
