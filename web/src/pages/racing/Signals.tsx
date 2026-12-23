import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { cx, Empty, ErrorBox, Loading } from '../../components/ui';
import { fmtAge, useAct } from './data';

export interface TrackerSignal {
  id: number; slot: number; key: string; label: string; kind: string; model: string | null;
  fixAgeS: number | null; delayS: number | null; lat: number | null; lon: number | null; sogKn: number | null; cog: number | null; hdop: number | null;
  msgAgeS: number | null; msgType: string | null; battery: number | null; csq: number | null; perMin: number;
}
export interface SignalRow { type: 'boat' | 'mark' | 'free'; id: string; code: string; name: string; color: string | null; trackers: TrackerSignal[] }

type Health = 'ok' | 'late' | 'lost' | 'never';
const health = (t: TrackerSignal): Health => (t.fixAgeS == null ? 'never' : t.fixAgeS < 30 ? 'ok' : t.fixAgeS < 300 ? 'late' : 'lost');
const dot: Record<Health, string> = { ok: 'bg-emerald-400', late: 'bg-amber-400', lost: 'bg-red-400', never: 'bg-ink-600' };
const text: Record<Health, string> = { ok: 'text-emerald-300', late: 'text-amber-300', lost: 'text-red-300', never: 'text-ink-500' };
const word: Record<Health, string> = { ok: 'Online', late: 'Late', lost: 'Lost', never: 'No data' };
/** the best tracker of an element decides how the element is doing */
const best = (r: SignalRow): Health => (['ok', 'late', 'lost', 'never'] as const).find((h) => r.trackers.some((t) => health(t) === h)) ?? 'never';

const MSG: Record<string, string> = { GTFRI: 'Position', GTERI: 'Position', GTHBD: 'Heartbeat', GTINF: 'Status', GTSTT: 'Motion', GTPNA: 'Switched on', GTPFA: 'Switched off', GTBPL: 'Low battery', GTRTL: 'Position on request', GTGSM: 'Mobile signal' };
const msgName = (t: string | null) => (t ? (MSG[t.slice(0, 5)] ?? t.slice(0, 5)) + (t.includes('stored') ? ' (sent late)' : '') : '—');

function Battery({ v }: { v: number | null }) {
  if (v == null) return <span className="text-ink-600">—</span>;
  const c = v < 20 ? 'bg-red-400' : v < 40 ? 'bg-amber-400' : 'bg-emerald-400';
  return (
    <span className="inline-flex items-center gap-2 tabular-nums">
      <span className="relative h-2.5 w-6 rounded-sm border border-ink-500"><span className={cx('absolute inset-y-0 left-0', c)} style={{ width: `${v}%` }} /></span>
      <span className={v < 20 ? 'font-semibold text-red-300' : 'text-ink-200'}>{v}%</span>
    </span>
  );
}

/** 0–31 as four bars, the way a phone shows it */
function Bars({ csq }: { csq: number | null }) {
  if (csq == null) return <span className="text-ink-600" title="The tracker reports it in its status message">—</span>;
  const n = csq >= 20 ? 4 : csq >= 14 ? 3 : csq >= 8 ? 2 : csq >= 2 ? 1 : 0;
  return <span className="inline-flex items-end gap-0.5" title={`${-113 + 2 * csq} dBm`}>{[1, 2, 3, 4].map((i) => <span key={i} className={cx('w-1', i <= n ? (n <= 1 ? 'bg-red-400' : 'bg-emerald-400') : 'bg-ink-700')} style={{ height: 3 + i * 2.5 }} />)}</span>;
}

/** Accuracy the tracker gives with a position (HDOP): 0 = no fix. */
function Gps({ v }: { v: number | null }) {
  if (v == null) return <span className="text-ink-600">—</span>;
  const [l, c] = v === 0 ? ['no fix', 'text-red-300'] : v <= 2 ? ['good', 'text-emerald-300'] : v <= 5 ? ['fair', 'text-amber-300'] : ['poor', 'text-red-300'];
  return <span className={c} title={`HDOP ${v}`}>{l}</span>;
}

const FILTERS = [['all', 'All'], ['boat', 'Boats'], ['mark', 'Buoys'], ['free', 'Not assigned'], ['trouble', 'Problems']] as const;
type Filter = (typeof FILTERS)[number][0];

/** Every boat and buoy with each of its trackers, live. With `raceId`: those of one race. */
export function SignalTable({ raceId }: { raceId?: number }) {
  const act = useAct();
  const q = useQuery({ queryKey: ['racing', 'signals', raceId ?? 0], queryFn: () => api.get<{ rows: SignalRow[] }>(`/api/racing/signals${raceId ? `?race=${raceId}` : ''}`), refetchInterval: 2000 });
  const [filter, setFilter] = useState<Filter>('all');
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const rows = q.data?.rows ?? [];
  const n = useMemo(() => {
    const el = rows.filter((r) => r.type !== 'free');
    const trackers = rows.flatMap((r) => r.trackers);
    return { el: el.length, on: el.filter((r) => best(r) === 'ok').length, low: trackers.filter((t) => t.battery != null && t.battery < 20).length, none: el.filter((r) => !r.trackers.length).length };
  }, [rows]);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;

  const trouble = (r: SignalRow) => r.type !== 'free' && (best(r) !== 'ok' || r.trackers.some((t) => health(t) !== 'ok' || (t.battery != null && t.battery < 20)));
  const count = (f: Filter) => (f === 'all' ? rows : f === 'trouble' ? rows.filter(trouble) : rows.filter((r) => r.type === f)).length;
  const shown = rows.filter((r) => (filter === 'all' || (filter === 'trouble' ? trouble(r) : r.type === filter))
    && (!find || `${r.code} ${r.name} ${r.trackers.map((t) => `${t.label} ${t.key}`).join(' ')}`.toLowerCase().includes(find.toLowerCase())))
    .sort((a, b) => Number(!a.trackers.length) - Number(!b.trackers.length)); // nothing to watch on those: last
  const makeMain = (r: SignalRow, t: TrackerSignal) => act(async () => {
    const main = r.trackers.find((x) => x.slot === 1)?.id ?? null;
    if (r.type === 'mark') await api.patch(`/api/racing/marks/${r.id}`, { tracker1_id: t.id, tracker2_id: main });
    else if (raceId) await api.put(`/api/racing/races/${raceId}/boats/${r.id}`, { tracker1_id: t.id, [`tracker${t.slot}_id`]: main });
    else await api.post(`/api/racing/teams/${r.id}/main-tracker`, { slot: t.slot });
  }, `${r.code}: ${t.label || t.key} is the main tracker.`);

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-800 px-4 py-2">
        <span className="mr-2 text-sm"><b className={n.on === n.el && n.el ? 'text-emerald-300' : 'text-ink-50'}>{n.on} / {n.el}</b> <span className="text-ink-400">sending</span>
          {n.none > 0 && <span className="ml-3 text-amber-300">{n.none} without a tracker</span>}{n.low > 0 && <span className="ml-3 text-red-300">{n.low} low battery</span>}</span>
        <div className="flex flex-wrap gap-1">
          {FILTERS.filter(([k]) => !(raceId && k === 'free')).map(([k, l]) => <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)} className={cx('rounded-md px-2.5 py-1 text-xs font-semibold', filter === k ? 'bg-accent-500/20 text-accent-200' : 'text-ink-400 hover:bg-ink-800 hover:text-ink-100')}>{l} <span className="text-ink-500">{count(k)}</span></button>)}
        </div>
        <input className="input ml-auto !w-52 !py-1 text-sm" placeholder="Boat, buoy or tracker…" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      {!shown.length ? <div className="p-6"><Empty title={rows.length ? 'Nothing matches' : 'No boats or buoys yet'}>{rows.length ? 'Choose another filter.' : 'Give trackers to teams and buoys first.'}</Empty></div> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[980px] whitespace-nowrap text-sm">
          <thead className="text-left text-[11px] uppercase tracking-wide text-ink-500">
            <tr><th className="px-4 py-2">Element</th><th className="px-1.5">Tracker</th><th className="px-1.5">Signal</th><th className="px-1.5 text-right">Last GPS</th><th className="px-1.5 text-right" title="Positions in the last minute">Per min</th><th className="px-1.5 text-right" title="From the position being taken to its arrival here">Delay</th><th className="px-1.5">Battery</th><th className="px-1.5">GPS</th><th className="px-1.5">GSM</th><th className="px-1.5 text-right">Speed</th><th className="px-1.5 text-right">Course</th><th className="px-1.5 pr-4">Last message</th></tr>
          </thead>
          <tbody>
            {shown.map((r) => (r.trackers.length ? r.trackers : [null]).map((t, i) => {
              const h = t ? health(t) : 'never';
              return (
                <Fragment key={`${r.type}${r.id}:${t?.id ?? 0}`}>
                  <tr className={cx('group hover:bg-ink-900/60', i === 0 && 'border-t border-ink-800', t && 'cursor-pointer')} onClick={() => t && setOpen(open === t.id ? null : t.id)}>
                    <td className="px-4 py-1.5">{i > 0 && t && t.slot > 1 && <button type="button" onClick={(e) => { e.stopPropagation(); void makeMain(r, t); }} className="float-right rounded border border-ink-700 px-1.5 text-xs text-accent-300 hover:bg-ink-800" title="Take the position from this tracker">Make main</button>}{i === 0 && <><span className="mr-2 inline-block h-4 w-1.5 rounded-sm align-middle" style={{ background: r.color ?? '#f08a1c' }} />{r.type === 'free' ? <span className="text-ink-400">Not assigned</span> : <><b className="text-ink-50">{r.code}</b>{r.type === 'boat' && <span className="ml-1 inline-block max-w-[9rem] truncate align-bottom text-ink-500">{r.name}</span>}</>}</>}</td>
                    {t ? <>
                      <td className="px-1.5"><span className="mr-1.5 inline-block w-6 text-[11px] font-bold text-ink-500">{r.type === 'free' ? '' : `T${t.slot}`}</span><span className="text-ink-100">{t.label || t.key}</span></td>
                      <td className="px-1.5"><span className={cx('inline-flex items-center gap-1.5 font-semibold', text[h])}><span className={cx('h-2 w-2 rounded-full', dot[h])} />{word[h]}</span></td>
                      <td className={cx('px-1.5 text-right tabular-nums', text[h])}>{t.fixAgeS == null ? 'never' : `${fmtAge(t.fixAgeS)} ago`}</td>
                      <td className="px-1.5 text-right tabular-nums text-ink-300">{t.perMin || '—'}</td>
                      <td className={cx('px-1.5 text-right tabular-nums', (t.delayS ?? 0) > 15 ? 'text-amber-300' : 'text-ink-400')}>{t.delayS != null ? fmtAge(t.delayS) : '—'}</td>
                      <td className="px-1.5"><Battery v={t.battery} /></td>
                      <td className="px-1.5"><Gps v={t.hdop} /></td>
                      <td className="px-1.5"><Bars csq={t.csq} /></td>
                      <td className="px-1.5 text-right tabular-nums text-ink-200">{t.sogKn != null ? `${t.sogKn.toFixed(1)} kn` : '—'}</td>
                      <td className="px-1.5 text-right tabular-nums text-ink-400">{t.cog != null ? `${Math.round(t.cog)}°` : '—'}</td>
                      <td className="px-1.5 pr-4 text-xs text-ink-400">{t.msgAgeS != null ? <>{t.msgType && `${msgName(t.msgType)} · `}{fmtAge(t.msgAgeS)}</> : '—'}</td>
                    </> : <td colSpan={11} className="px-1.5 text-amber-300">No tracker</td>}
                  </tr>
                  {t && open === t.id && <tr><td colSpan={12} className="bg-ink-900 px-4 py-3"><TrackerDetail t={t} /></td></tr>}
                </Fragment>
              );
            }))}
          </tbody>
        </table></div>
      )}
      <p className="border-t border-ink-800 px-4 py-2 text-xs text-ink-500">Refreshes every 2 s. Online: a position in the last 30 s. Late: up to 5 min. Click a tracker for its raw messages.</p>
    </section>
  );
}

function TrackerDetail({ t }: { t: TrackerSignal }) {
  const q = useQuery({ queryKey: ['racing', 'tracker-messages', t.id], queryFn: () => api.get<{ at: number; remote: string; message: string }[]>(`/api/racing/trackers/${t.id}/messages`), refetchInterval: 3000 });
  return (
    <div className="space-y-2 whitespace-normal">
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-ink-400">
        <span>ID <b className="text-ink-100">{t.key}</b></span>
        {t.model && <span>Model <b className="text-ink-100">{t.model}</b></span>}
        {t.lat != null && <a className="text-accent-300 hover:underline" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${t.lat}&mlon=${t.lon}#map=16/${t.lat}/${t.lon}`}>{t.lat.toFixed(5)}, {t.lon!.toFixed(5)}</a>}
      </div>
      {!q.data?.length ? <p className="text-xs text-ink-500">{q.isLoading ? 'Loading…' : 'No raw messages kept: imported and simulated trackers have none.'}</p> : (
        <ul className="max-h-48 space-y-0.5 overflow-y-auto font-mono text-[11px] text-ink-300">
          {q.data.map((m, i) => <li key={i} className="break-all"><span className="mr-2 text-ink-500">{new Date(m.at).toLocaleTimeString('en-GB')}</span>{m.message}</li>)}
        </ul>
      )}
    </div>
  );
}
