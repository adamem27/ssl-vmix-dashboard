import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Team } from '../api';
import { Badge, Button, cx, Empty, ErrorBox, Loading, Modal, useToast } from '../components/ui';
import { TeamFormModal } from '../components/TeamForm';
import { StageNote, useStageTeams } from '../components/StagePicker';

type Filter = 'all' | 'missing' | 'complete';

export function TeamsPage() {
  const q = useQuery({ queryKey: ['teams'], queryFn: () => api.get<Team[]>('/api/teams') });
  const qc = useQueryClient();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const filter = (params.get('f') as Filter) ?? 'all';
  const [adding, setAdding] = useState(false);
  const stage = useStageTeams();
  const inStage = useMemo(() => (q.data ?? []).filter((t) => stage.inStage(t.id)), [q.data, stage]);
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); v ? p.set(k, v) : p.delete(k); setParams(p, { replace: true }); };

  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return inStage.filter((t) => {
      if (s && !t.name.toLowerCase().includes(s) && !t.code.toLowerCase().includes(s) && !t.aliases.some((a) => a.toLowerCase().includes(s))) return false;
      if (filter === 'missing') return t.assetsFilled < t.assetsTotal;
      if (filter === 'complete') return t.assetsFilled === t.assetsTotal;
      return true;
    });
  }, [inStage, search, filter]);
  const missingCount = inStage.filter((t) => t.assetsFilled < t.assetsTotal).length;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-xl font-semibold text-ink-50">Teams</h1>
          <p className="text-sm text-ink-400">{q.data ? `${inStage.length} teams${stage.stage ? ` in stage ${stage.stage.name}` : ''} · ${missingCount} with missing assets` : ' '}</p>
          <StageNote shown={inStage.length} total={q.data?.length ?? 0} />
        </div>
        <input className="input w-64" type="search" placeholder="Search by name or code…" value={search} onChange={(e) => set('q', e.target.value)} aria-label="Search teams" />
        <div role="radiogroup" aria-label="Completeness filter" className="inline-flex rounded-md border border-ink-700 bg-ink-900 p-0.5">
          {([['all', 'All'], ['missing', 'Missing assets'], ['complete', 'Complete']] as [Filter, string][]).map(([v, l]) => (
            <button key={v} role="radio" aria-checked={filter === v} onClick={() => set('f', v === 'all' ? '' : v)}
              className={cx('rounded px-3 py-1.5 text-xs font-medium', filter === v ? 'bg-ink-700 text-ink-50' : 'text-ink-400 hover:text-ink-100')}>{l}</button>
          ))}
        </div>
        <DetailsImport />
        <Button variant="primary" onClick={() => setAdding(true)}>+ Add team</Button>
      </div>

      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={() => q.refetch()} /> : !q.data!.length ? (
        <Empty title="No teams yet" action={<div className="flex gap-2"><Button variant="primary" onClick={() => setAdding(true)}>Add the first team</Button><Link to="/vmix/settings#demo"><Button>Demo data</Button></Link></div>}>
          Add teams manually or load the labelled demo dataset in Settings.
        </Empty>
      ) : !list.length ? (
        <Empty title="No results">No team matches the search or filter.</Empty>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
          {list.map((t) => <TeamCard key={t.id} t={t} />)}
        </ul>
      )}

      <TeamFormModal open={adding} onClose={() => setAdding(false)} onSaved={(t) => { qc.invalidateQueries({ queryKey: ['teams'] }); nav(`/vmix/teams/${t.id}`); }} />
    </div>
  );
}

function TeamCard({ t }: { t: Team }) {
  const pct = Math.round((t.assetsFilled / t.assetsTotal) * 100);
  const complete = t.assetsFilled === t.assetsTotal;
  return (
    <li>
      <Link to={`/vmix/teams/${t.id}`} className="card group block overflow-hidden transition-colors hover:border-ink-600">
        <div className="checker flex aspect-[16/9] items-center justify-center">
          {t.thumb?.previewUrl ? <img src={t.thumb.previewUrl} alt="" className="max-h-[80%] max-w-[80%] object-contain" />
            : <span className="rounded bg-ink-950/80 px-2 py-1 text-xs text-ink-300">{t.thumb ? 'Preview unavailable' : 'No flag or emblem'}</span>}
        </div>
        <div className="space-y-2 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate font-semibold text-ink-50 group-hover:text-accent-300">{t.name}</p>
              <p className="font-mono text-xs text-ink-400">{t.code}</p>
            </div>
            {t.isDemo && <Badge tone="demo">Demo</Badge>}
          </div>
          <div className="flex items-center gap-2 text-xs">
            <div className="h-1.5 flex-1 overflow-hidden rounded bg-ink-800" aria-hidden>
              <div className={cx('h-full', complete ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-500' : 'bg-red-500')} style={{ width: `${pct}%` }} />
            </div>
            <span className={cx('tabular-nums font-semibold', complete ? 'text-emerald-300' : 'text-amber-300')} title="Filled graphic slots">{t.assetsFilled}/{t.assetsTotal}</span>
          </div>
          <p className="text-xs text-ink-500">{t.sailorCount} sailors</p>
        </div>
      </Link>
    </li>
  );
}

interface DetailsSummary { rows: number; matched: number; updated: number; teams: string[]; unknownTeams: string[]; unmatched: string[] }

/** Age and height of the sailors from the teams' squad sheets (TEAM SQUAD forms or one combined sheet). */
export function DetailsImport() {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ file: string; r?: DetailsSummary; error?: string }[] | null>(null);
  const run = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    const out: { file: string; r?: DetailsSummary; error?: string }[] = [];
    for (const f of Array.from(files)) {
      try { out.push({ file: f.name, r: await api.upload<DetailsSummary>('/api/sailor-details/import', f) }); }
      catch (e) { out.push({ file: f.name, error: (e as Error).message }); }
    }
    setRes(out); setBusy(false);
    const n = out.reduce((a, x) => a + (x.r?.matched ?? 0), 0);
    toast.ok(`Age & height: ${n} sailors matched`);
    qc.invalidateQueries();
  };
  const unmatched = useQuery({ queryKey: ['details-unmatched'], queryFn: () => api.get<DetailsRow[]>('/api/sailor-details/unmatched') });
  const [matching, setMatching] = useState(false);
  return (
    <div className="relative flex gap-2">
      {!!unmatched.data?.length && (
        <button onClick={() => setMatching(true)} className="rounded-md border border-amber-800 bg-amber-950/40 px-2.5 py-1 text-xs font-semibold text-amber-300 hover:bg-amber-900/40"
          title="People from the squad sheets the import could not match to a sailor">⚠ {unmatched.data.length} age &amp; height to match</button>
      )}
      <DetailsMatch open={matching} rows={unmatched.data ?? []} onClose={() => setMatching(false)} />
      <label className={cx('btn inline-flex cursor-pointer items-center rounded-md border border-ink-700 px-2.5 py-1 text-xs font-medium hover:bg-ink-800', busy && 'opacity-60')}
        title="The teams' squad sheets (.xlsx; TEAM SQUAD forms, or one sheet with Code, Family name, First name, Date of birth, Height). Only the date of birth and height are kept; the commentator screens show the age.">
        {busy ? 'Importing…' : 'Import age & height'}
        <input type="file" multiple accept=".xlsx,.csv" className="hidden" disabled={busy} onChange={(e) => { void run(e.target.files); e.target.value = ''; }} />
      </label>
      {res && (
        <div className="absolute right-0 z-20 mt-2 max-h-96 w-[28rem] overflow-y-auto rounded-md border border-ink-700 bg-ink-900 p-3 text-xs text-ink-300 shadow-xl">
          <div className="mb-2 flex items-center"><b className="text-ink-100">Age &amp; height import</b><button className="ml-auto text-ink-500 hover:text-ink-200" onClick={() => setRes(null)}>Close</button></div>
          {res.map((x, i) => (
            <div key={i} className="mb-2 border-b border-ink-800 pb-2 last:border-0">
              <div className="truncate text-ink-200">{x.file}</div>
              {x.error ? <div className="text-red-300">{x.error}</div> : x.r && (
                <>
                  <div>{x.r.matched} of {x.r.rows} people matched to sailors{x.r.teams.length ? ` (${x.r.teams.join(', ')})` : ''} · {x.r.updated} changed</div>
                  {x.r.unknownTeams.length > 0 && <div className="text-amber-300">No team for: {x.r.unknownTeams.join(', ')}</div>}
                  {x.r.unmatched.length > 0 && <div className="text-ink-500" title={x.r.unmatched.join('\n')}>Not in the dashboard ({x.r.unmatched.length}): {x.r.unmatched.slice(0, 8).join(', ')}{x.r.unmatched.length > 8 ? '…' : ''}</div>}
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface DetailsRow { id: string; team: string; teamName: string; first: string; last: string; age: number | null; heightCm: number | null; sailors: { id: string; name: string; hasData: boolean }[] }

/** Rows of the squad sheets not matched to a sailor: pick the sailor by hand (remembered for the next import) or ignore. */
function DetailsMatch({ open, rows, onClose }: { open: boolean; rows: DetailsRow[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const act = async (id: string, url: string, body?: unknown) => {
    setBusy(id);
    try { await api.post(url, body); } catch (e) { toast.error(e); } finally { setBusy(''); qc.invalidateQueries(); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Age & height not matched to a sailor" wide>
      <p className="mb-3 text-sm text-ink-400">Pick the sailor each person is (the match is remembered for the next import), or Ignore people who are not sailors (coaches, staff).</p>
      {!rows.length ? <p className="text-sm text-ink-500">Everything is matched.</p> : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-ink-500"><tr><th className="py-1">Team</th><th>In the sheet</th><th>Age</th><th>Height</th><th>Sailor</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={cx('border-t border-ink-800', busy === r.id && 'opacity-50')}>
                <td className="py-1.5 pr-2 font-mono font-bold">{r.team}</td>
                <td className="pr-2">{r.first} <b className="uppercase">{r.last}</b></td>
                <td className="pr-2 tabular-nums text-ink-400">{r.age ?? '—'}</td>
                <td className="pr-2 tabular-nums text-ink-400">{r.heightCm ? `${(r.heightCm / 100).toFixed(2)} m` : '—'}</td>
                <td className="pr-2">
                  <select className="input w-56 py-1 text-sm" value="" disabled={busy === r.id} onChange={(e) => e.target.value && void act(r.id, `/api/sailor-details/unmatched/${r.id}/assign`, { sailorId: e.target.value })}>
                    <option value="">{r.sailors.length ? 'Pick the sailor…' : 'No sailors in this team'}</option>
                    {[...r.sailors].sort((a, b) => Number(a.hasData) - Number(b.hasData)).map((s) => <option key={s.id} value={s.id}>{s.name}{s.hasData ? ' (has data)' : ''}</option>)}
                  </select>
                </td>
                <td className="text-right"><Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => void act(r.id, `/api/sailor-details/unmatched/${r.id}/ignore`)}>Ignore</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
