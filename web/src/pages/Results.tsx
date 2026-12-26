import { PageHead, Tabs } from '../components/kit';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api, FleetSetSummary, Team } from '../api';
import { Button, cx, Empty, ErrorBox, fmtDateTime, Loading, useConfirm, useToast } from '../components/ui';
import { SaveInput } from '../components/fields';
import { TeamProfileLink } from '../components/TeamProfileLink';
import { useStage } from '../components/StagePicker';

interface RRow { teamId: string; races: string[]; points: string; autoPoints: string; total: string }
interface Group { fleetId: string; fleetName: string; setId: string; setName: string; title: string; subtitle: string; vmixInput: string; line: boolean; races: number; low: boolean; rows: RRow[]; updatedAt: string | null }
const MAX_RACES = 12;

/** Race scores, points and order edited but not saved yet. Kept in the browser so a trip to another page keeps them. */
type DRow = Pick<RRow, 'teamId' | 'races' | 'points'>;
const draftKey = (fleetId: string) => `results-draft:${fleetId}`;
const loadDraft = (fleetId: string): DRow[] | null => { try { const v = localStorage.getItem(draftKey(fleetId)); return v ? (JSON.parse(v) as DRow[]) : null; } catch { return null; } };
const storeDraft = (fleetId: string, rows: DRow[] | null) => { try { if (rows) localStorage.setItem(draftKey(fleetId), JSON.stringify(rows)); else localStorage.removeItem(draftKey(fleetId)); } catch { /* private mode */ } };
const num = (v: string) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const autoPoints = (races: string[]) => { const vals = races.filter((r) => r.trim() !== ''); return vals.length ? String(Math.round(vals.reduce((a, r) => a + num(r), 0) * 100) / 100) : ''; };
const pointsOf = (r: DRow) => (r.points.trim() !== '' ? r.points : autoPoints(r.races));
const sameRow = (a: DRow, b: DRow) => a.points === b.points && a.races.join('\u0001') === b.races.join('\u0001');

/** Overall results of every group (fleet) of a fleet set, for the results table graphic. */
/** Level on low points (RRS A8): scores best to worst, the first difference; then the last race, the one before. */
function tieLow(x: string[], y: string[]) {
  const v = (l: string[]) => l.filter((r) => r.trim()).map(num), a = v(x), b = v(y), up = (l: number[]) => [...l].sort((p, q) => p - q), sa = up(a), sb = up(b);
  for (let i = 0; i < Math.min(sa.length, sb.length); i++) if (sa[i] !== sb[i]) return sa[i] - sb[i];
  for (let i = Math.min(a.length, b.length) - 1; i >= 0; i--) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

export function ResultsPage() {
  const [params, setParams] = useSearchParams();
  const sets = useQuery({ queryKey: ['fleet-sets'], queryFn: () => api.get<FleetSetSummary[]>('/api/fleet-sets') });
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api.get<Team[]>('/api/teams') });
  const stage = useStage();
  // with a stage picked the tab opens on its groups and the other sets' tabs are hidden
  const setId = params.get('set') ?? stage.data?.current?.id ?? sets.data?.[0]?.id ?? null;
  const groups = useQuery({ queryKey: ['results', setId], queryFn: () => api.get<Group[]>(`/api/results/set/${setId}`), enabled: !!setId });

  if (sets.isLoading) return <Loading />;
  if (sets.error) return <ErrorBox error={sets.error} onRetry={() => sets.refetch()} />;
  const teamById = new Map((teams.data ?? []).map((t) => [t.id, t]));

  return (
    <div className="space-y-4">
      <PageHead title="Results" sub="The overall standing of each group, best team first. Points add up the race scores unless you type them." />
      {!sets.data?.length ? (
        <Empty title="No groups yet" action={<Link to="/vmix/groups" className="text-accent-300 hover:underline">Create groups</Link>}>Results follow the groups of each stage.</Empty>
      ) : (
        <>
          <Tabs label="Stage" value={setId ?? ''} onChange={(k) => setParams({ set: k }, { replace: true })}
            items={sets.data.filter((s) => !stage.data?.current || s.id === stage.data.current.id || s.id === params.get('set')).map((s) => ({ key: s.id, label: s.name }))} />
          {groups.isLoading ? <Loading /> : groups.error ? <ErrorBox error={groups.error} onRetry={() => groups.refetch()} /> : (
            <div className="grid gap-4 2xl:grid-cols-2">
              {groups.data!.map((g) => <GroupCard key={g.fleetId} g={g} teamById={teamById} />)}
              {!groups.data!.length && <Empty title="This stage has no groups" />}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function GroupCard({ g, teamById }: { g: Group; teamById: Map<string, Team> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { ask, dialog } = useConfirm();
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const done = (r: Group) => qc.setQueryData(['results', g.setId], (list: Group[] | undefined) => list?.map((x) => (x.fleetId === r.fleetId ? r : x)));
  const put = async (body: object) => { try { done(await api.put<Group>(`/api/results/${g.fleetId}`, body)); return true; } catch (e) { toast.error(e); return false; } };

  // race scores, points and the order are edited here and only reach the server (and the projected points on air) on SAVE
  const [draft, setDraftState] = useState<DRow[] | null>(() => loadDraft(g.fleetId));
  const setDraft = (rows: DRow[] | null) => { setDraftState(rows); storeDraft(g.fleetId, rows); };
  const saved = new Map(g.rows.map((r) => [r.teamId, r]));
  // the draft's order and values for teams still in the group, then any team added since
  const rows: DRow[] = draft
    ? [...draft.filter((r) => saved.has(r.teamId)), ...g.rows.filter((r) => !draft.some((d) => d.teamId === r.teamId))]
    : g.rows;
  const dirty = !!draft && (rows.some((r, i) => r.teamId !== g.rows[i]?.teamId) || rows.some((r) => !sameRow({ ...r, races: Array.from({ length: g.races }, (_, j) => r.races[j] ?? '') }, saved.get(r.teamId)!)));
  // a draft that matches what is saved is dropped
  useEffect(() => { if (draft && !dirty) setDraft(null); }, [draft, dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const edit = (next: DRow[]) => setDraft(next.map((r) => ({ teamId: r.teamId, races: [...r.races], points: r.points })));
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const ok = await put({ rows: rows.map((r) => ({ teamId: r.teamId, races: Array.from({ length: g.races }, (_, j) => r.races[j] ?? ''), points: r.points })), order: rows.map((r) => r.teamId) });
    setSaving(false);
    if (ok) { setDraft(null); toast.ok(`${g.fleetName}: results saved`); }
  };
  const discard = async () => { if (await ask(`Discard changes in ${g.fleetName}?`, 'The table goes back to the last saved results.', 'Discard')) setDraft(null); };
  const sort = () => edit(rows.map((r, i) => ({ r, p: num(pointsOf(r)), has: pointsOf(r) !== '', i }))
    .sort((a, b) => Number(b.has) - Number(a.has) || (g.low ? a.p - b.p || tieLow(a.r.races, b.r.races) : b.p - a.p) || a.i - b.i).map((x) => x.r));
  const clear = async () => { if (await ask(`Clear ${g.fleetName}?`, 'Race scores, points and the order go back to empty.', 'Clear')) { try { done(await api.del<Group>(`/api/results/${g.fleetId}`)); setDraft(null); } catch (e) { toast.error(e); } } };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= rows.length || from === to) return;
    const next = [...rows];
    const [x] = next.splice(from, 1); next.splice(to, 0, x);
    edit(next);
  };
  const [sending, setSending] = useState(false);
  const send = async () => {
    setSending(true);
    try {
      const r = await api.post<{ input: string; number: string; sent: number; teams: number; rowsInTitle: number; tooMany: boolean; cols: number; racesHidden: number }>(`/api/results/${g.fleetId}/vmix`);
      if (r.tooMany) toast.error(`${r.teams} teams but the title “${r.input}” has ${r.rowsInTitle} rows: the last ones are not shown.`);
      else if (r.racesHidden) toast.error(`The title has ${r.cols} race columns: only the last ${r.cols} races are shown.`);
      else toast.ok(`Sent to vMix input ${r.number} “${r.input}” (${r.sent} fields)`);
    } catch (e) { toast.error(e); } finally { setSending(false); }
  };
  // the line between the top two and the bottom two on the Provisional overall title (its Rectangle1)
  const setLine = async (line: boolean) => {
    await put({ line });
    try {
      const r = await api.post<{ sent: number; inputs: string[]; found: string[] }>(`/api/results/${g.fleetId}/line`);
      if (r.inputs.length) toast.ok(`Line ${line ? 'shown' : 'hidden'} in ${r.inputs.join(', ')}`);
      else toast.error(r.found.length ? `${r.found.join(', ')} has no line layer (Rectangle1). Load overall_results_line.gtzip in vMix.` : 'No results input of this group in vMix: type it under vMix input.');
    } catch (e) { toast.error(e); }
  };
  const setRace = (r: DRow, i: number, v: string) => edit(rows.map((x) => { if (x.teamId !== r.teamId) return x; const races = Array.from({ length: g.races }, (_, j) => x.races[j] ?? ''); races[i] = v.trim(); return { ...x, races }; }));
  const setPoints = (r: DRow, v: string) => edit(rows.map((x) => (x.teamId === r.teamId ? { ...x, points: v.trim() } : x)));

  return (
    <section className="card overflow-hidden">
      <header className="flex flex-wrap items-end gap-2 border-b border-ink-800 px-3 py-2">
        <label className="min-w-[180px] flex-1"><span className="label">{g.fleetName} · Title</span>
          <SaveInput value={g.title} onSave={(title) => void put({ title })} label="Title" maxLength={120} className="font-semibold" /></label>
        <span className="w-44 pb-1 text-xs text-ink-500" title="LOCALIZATION / LOCATION on the board: the event's place, fixed">RIO DE JANEIRO, BRAZIL</span>
        <div className="flex items-center gap-1" aria-label="Races">
          <span className="text-xs text-ink-400">Races</span>
          <Button size="sm" variant="ghost" disabled={g.races <= 1} onClick={() => put({ races: g.races - 1 })} aria-label="One race less">−</Button>
          <span className="w-5 text-center text-sm tabular-nums">{g.races}</span>
          <Button size="sm" variant="ghost" disabled={g.races >= MAX_RACES} onClick={() => put({ races: g.races + 1 })} aria-label="One race more">+</Button>
        </div>
        <Button size="sm" onClick={sort} title={`Order the teams by points, ${g.low ? 'fewest' : 'highest'} first (saved on SAVE)`}>Sort by points</Button>
        <Button size="sm" variant="ghost" onClick={clear}>Clear</Button>
        <label className="flex items-center gap-1.5 pb-1 text-xs text-ink-300" title="The line between the first two and the last two teams on the Provisional overall title (layer Rectangle1)">
          <input type="checkbox" checked={g.line} onChange={(e) => void setLine(e.target.checked)} /> Line 2 | 2</label>
        <div className="flex items-end gap-1 border-l border-ink-800 pl-2">
          <label className="w-48"><span className="label">vMix input</span>
            <SaveInput value={g.vmixInput} onSave={(vmixInput) => void put({ vmixInput })} label="vMix input" placeholder="name or number in vMix" maxLength={120} className="text-xs" /></label>
          <Button size="sm" variant="primary" busy={sending} disabled={!g.vmixInput.trim()} onClick={send}
            title={`Fills the vMix title with this table: subtitle, race headers, places, flags, teams, races and points${dirty ? '. Sends the SAVED results: unsaved changes are not sent.' : ''}`}>Send to vMix</Button>
        </div>
      </header>
      <div className={cx('flex items-center gap-2 border-b px-3 py-1.5', dirty ? 'border-red-900/60 bg-red-950/30' : 'border-ink-800')}>
        {dirty
          ? <span className="mr-auto text-sm font-semibold text-red-400" role="status">Unsaved changes</span>
          : <span className="mr-auto text-xs text-ink-500">Race scores, points and the order are saved with SAVE: until then the graphics and projected points keep the saved results.</span>}
        {dirty && <Button size="sm" variant="ghost" onClick={discard}>Discard</Button>}
        <Button size="sm" variant={dirty ? 'danger' : 'secondary'} busy={saving} disabled={!dirty} onClick={save} title="Saves the results: the graphics and projected points update">SAVE</Button>
      </div>
      {!rows.length ? <p className="px-4 py-6 text-sm text-ink-500">No teams in this group yet. Put teams in it on the Groups page.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-[10px]  text-ink-500">
              <tr>
                <th className="w-8 px-1 py-1 text-center">#</th><th className="w-6" /><th className="px-1 py-1 text-left">Team</th>
                {Array.from({ length: g.races }, (_, i) => <th key={i} className="w-11 px-0.5 py-1 text-center">R{i + 1}</th>)}
                <th className="w-16 px-1 py-1 text-center">Points</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const t = teamById.get(r.teamId);
                const was = saved.get(r.teamId)!;
                const moved = !!draft && g.rows[i]?.teamId !== r.teamId;
                const races = Array.from({ length: g.races }, (_, j) => r.races[j] ?? '');
                const flag = t?.assets.flag_small?.previewUrl;
                return (
                  <tr key={r.teamId} draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.teamId); setDrag(i); }} onDragEnd={() => { setDrag(null); setOver(null); }}
                    onDragOver={(e) => { if (drag !== null) { e.preventDefault(); setOver(i); } }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); if (drag !== null) move(drag, i); setDrag(null); setOver(null); }}
                    className={cx('border-t border-ink-800/60', i === 0 && 'bg-amber-500/5', drag === i && 'opacity-40', over === i && 'outline outline-2 outline-accent-400')}>
                    <td className={cx('cursor-grab px-1 text-center font-semibold tabular-nums', moved ? 'text-red-400' : 'text-ink-300')} title="Drag to move">{i + 1}</td>
                    <td className="px-0.5">
                      <div className="flex flex-col">
                        <button disabled={i === 0} onClick={() => move(i, i - 1)} className="h-3.5 text-[9px] leading-none text-ink-500 hover:text-ink-100 disabled:opacity-20" aria-label="Move up">▲</button>
                        <button disabled={i === rows.length - 1} onClick={() => move(i, i + 1)} className="h-3.5 text-[9px] leading-none text-ink-500 hover:text-ink-100 disabled:opacity-20" aria-label="Move down">▼</button>
                      </div>
                    </td>
                    <td className="px-1 py-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="grid h-4 w-6 shrink-0 place-items-center overflow-hidden rounded-sm bg-ink-900">{flag && <img src={flag} alt="" className="h-full w-full object-cover" />}</span>
                        <span className="w-8 shrink-0 font-mono text-xs font-bold text-ink-100">{t?.code ?? '?'}</span>
                        {t ? <TeamProfileLink teamId={t.id} name={t.name} /> : <span className="w-5" />}
                        <span className="truncate text-ink-300">{t?.name ?? 'Unknown team'}</span>
                        {t?.ranking && <span className="text-[10px] text-ink-500">[{t.ranking}]</span>}
                      </div>
                    </td>
                    {races.map((v, j) => (
                      <td key={j} className="px-0.5 py-0.5"><SaveInput value={v} onSave={(x) => setRace(r, j, x)} label={`${t?.code} R${j + 1}`} maxLength={12} inputMode="numeric"
                        className={cx('px-1 text-center tabular-nums', v !== (was.races[j] ?? '') && 'border-red-500/70 text-red-300')} /></td>
                    ))}
                    <td className="px-1 py-0.5">
                      <SaveInput value={r.points} onSave={(points) => setPoints(r, points)} label={`${t?.code} points`} placeholder={autoPoints(races) || '0'} maxLength={12}
                        className={cx('px-1 text-center font-bold tabular-nums', r.points !== was.points ? 'border-red-500/70 text-red-300' : r.points ? 'text-sky-300' : 'text-ink-50')} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <footer className="border-t border-ink-800 px-3 py-1.5 text-[11px] text-ink-500">
        Empty Points = sum of the races (shown greyed); a typed value (blue) wins. Changed cells are red until SAVE. {g.updatedAt ? `Saved ${fmtDateTime(g.updatedAt)}.` : 'Nothing entered yet.'}
      </footer>
      {dialog}
    </section>
  );
}
