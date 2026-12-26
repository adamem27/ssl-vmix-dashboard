import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { Colour, Pill, PillTone, Search, Tabs } from '../../components/kit';
import { cx, Empty, ErrorBox, Loading } from '../../components/ui';
import { fmtAge, useAct } from './data';

export interface TrackerSignal {
  id: number; slot: number; key: string; label: string; kind: string; model: string | null;
  fixAgeS: number | null; delayS: number | null; lat: number | null; lon: number | null; sogKn: number | null; cog: number | null; hdop: number | null;
  msgAgeS: number | null; msgType: string | null; battery: number | null; csq: number | null; everyS: number | null; perMin: number;
}
export interface SignalRow { type: 'boat' | 'mark' | 'free'; id: string; code: string; name: string; color: string | null; trackers: TrackerSignal[] }

type Health = 'ok' | 'late' | 'lost' | 'off' | 'never';
const health = (t: TrackerSignal): Health => (t.fixAgeS == null ? 'never' : t.fixAgeS < Math.max(30, 1.5 * (t.everyS ?? 0) + 15) ? 'ok' : t.fixAgeS < 300 ? 'late' : t.fixAgeS < 86_400 ? 'lost' : 'off');
const tone: Record<Health, PillTone> = { ok: 'green', late: 'amber', lost: 'live', off: 'grey', never: 'grey' };
const word: Record<Health, string> = { ok: 'Online', late: 'Late', lost: 'Lost', off: 'Off', never: 'No data' };
/** the best tracker of an element decides how the element is doing */
const best = (r: SignalRow): Health => (['ok', 'late', 'lost', 'off', 'never'] as const).find((h) => r.trackers.some((t) => health(t) === h)) ?? 'never';

const MSG: Record<string, string> = { GTFRI: 'Position', GTERI: 'Position', GTHBD: 'Heartbeat', GTINF: 'Status', GTSTT: 'Motion', GTPNA: 'Switched on', GTPFA: 'Switched off', GTBPL: 'Low battery', GTRTL: 'Position on request', GTGSM: 'Mobile signal' };
const msgName = (t: string | null) => (t ? (MSG[t.slice(0, 5)] ?? t.slice(0, 5)) + (t.includes('stored') ? ' (sent late)' : '') : '');

function Battery({ v }: { v: number | null }) {
  if (v == null) return null;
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
  if (csq == null) return null;
  const n = csq >= 20 ? 4 : csq >= 14 ? 3 : csq >= 8 ? 2 : csq >= 2 ? 1 : 0;
  return <span className="inline-flex items-end gap-0.5" title={`${-113 + 2 * csq} dBm`}>{[1, 2, 3, 4].map((i) => <span key={i} className={cx('w-1', i <= n ? (n <= 1 ? 'bg-red-400' : 'bg-emerald-400') : 'bg-ink-700')} style={{ height: 3 + i * 2.5 }} />)}</span>;
}

/** Accuracy the tracker gives with a position (HDOP): 0 = no fix. */
function Gps({ v }: { v: number | null }) {
  if (v == null) return null;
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
  const [showBare, setShowBare] = useState(false); // elements without a tracker have nothing to watch: folded into one line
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
  const found = rows.filter((r) => (filter === 'all' || (filter === 'trouble' ? trouble(r) : r.type === filter))
    && (!find || `${r.code} ${r.name} ${r.trackers.map((t) => `${t.label} ${t.key}`).join(' ')}`.toLowerCase().includes(find.toLowerCase())))
    .sort((a, b) => Number(!a.trackers.length) - Number(!b.trackers.length));
  const hideBare = !raceId && !showBare && !find && found.some((r) => r.trackers.length);
  const shown = hideBare ? found.filter((r) => r.trackers.length) : found;
  const bare = hideBare ? found.length - shown.length : 0;
  const makeMain = (r: SignalRow, t: TrackerSignal) => act(async () => {
    const main = r.trackers.find((x) => x.slot === 1)?.id ?? null;
    if (r.type === 'mark') await api.patch(`/api/racing/marks/${r.id}`, { tracker1_id: t.id, tracker2_id: main });
    else if (raceId) await api.put(`/api/racing/races/${raceId}/boats/${r.id}`, { tracker1_id: t.id, [`tracker${t.slot}_id`]: main });
    else await api.post(`/api/racing/teams/${r.id}/main-tracker`, { slot: t.slot });
  }, `${r.code}: ${t.label || t.key} is the main tracker.`);

  return (
    <div className="space-y-3">
      <Tabs label="Elements" value={filter} onChange={setFilter} items={FILTERS.filter(([k]) => !(raceId && k === 'free')).map(([key, label]) => ({ key, label, count: count(key) }))}
        right={<>
          <span className="flex items-center gap-2 text-sm"><Pill tone={n.on ? 'green' : 'grey'}>{n.on} of {n.el - n.none} online</Pill>{n.low > 0 && <Pill tone="amber">{n.low} low battery</Pill>}</span>
          <Search value={find} onChange={setFind} placeholder="Boat, buoy or tracker" />
        </>} />
      {!shown.length ? <Empty title={rows.length ? 'Nothing here' : 'No boats or buoys yet'}>{rows.length ? 'Choose another view.' : 'Give trackers to teams and buoys first.'}</Empty> : (
        <div className="card overflow-x-auto"><table className="tbl min-w-[980px]">
          <thead>
            <tr><th>Element</th><th>Tracker</th><th>Signal</th><th className="num">Last GPS</th><th>Battery</th><th>GSM</th><th>GPS</th><th className="num">Speed</th><th className="num" title="Positions in the last minute">Per min</th><th className="num" title="From the position being taken to its arrival here">Delay</th><th>Last message</th></tr>
          </thead>
          <tbody>
            {shown.map((r) => (r.trackers.length ? r.trackers : [null]).map((t, i) => {
              const h = t ? health(t) : 'never';
              return (
                <Fragment key={`${r.type}${r.id}:${t?.id ?? 0}`}>
                  <tr className={cx(t && 'cursor-pointer')} onClick={() => t && setOpen(open === t.id ? null : t.id)}>
                    <td>{i === 0 && (r.type === 'free' ? <span className="text-ink-500">Not assigned</span> : <><Colour c={r.color} /><b className="font-semibold text-ink-50">{r.code}</b>{r.type === 'boat' && <span className="ml-1.5 inline-block max-w-[9rem] truncate align-bottom text-ink-400">{r.name}</span>}</>)}</td>
                    {t ? <>
                      <td><span className="flex items-center gap-2"><span className={cx('font-medium', r.type === 'free' ? 'text-ink-50' : 'text-ink-200')}>{t.label || t.key}</span>{r.type !== 'free' && r.trackers.length > 1 && (t.slot === 1 ? <span className="text-xs text-ink-500">main</span>
                        : <button type="button" onClick={(e) => { e.stopPropagation(); void makeMain(r, t); }} className="rounded border border-ink-700 px-1.5 text-xs text-accent-300 hover:bg-ink-800" title="Take the position from this tracker">Make main</button>)}</span></td>
                      <td><Pill tone={tone[h]} className="w-16">{word[h]}</Pill></td>
                      <td className="num">{t.fixAgeS == null ? '' : `${fmtAge(t.fixAgeS)} ago`}</td>
                      <td><Battery v={t.battery} /></td>
                      <td><Bars csq={t.csq} /></td>
                      <td><Gps v={t.hdop} /></td>
                      <td className="num">{t.sogKn != null && <>{t.sogKn.toFixed(1)} kn{t.cog != null && <span className="ml-2 inline-block w-8 text-ink-500">{Math.round(t.cog)}°</span>}</>}</td>
                      <td className="num">{t.perMin || ''}</td>
                      <td className={cx('num', (t.delayS ?? 0) > Math.max(15, 5 + (t.everyS ?? 0)) && 'text-amber-300')}>{t.delayS != null ? fmtAge(t.delayS) : ''}</td>
                      <td className="text-ink-400">{t.msgAgeS != null && <>{t.msgType && `${msgName(t.msgType)}, `}{fmtAge(t.msgAgeS)}</>}</td>
                    </> : <td colSpan={10} className="text-ink-500">No tracker</td>}
                  </tr>
                  {t && open === t.id && <tr><td colSpan={11} className="!h-auto !bg-ink-950 !py-3"><TrackerDetail t={t} /></td></tr>}
                </Fragment>
              );
            }))}
          </tbody>
        </table></div>
      )}
      <p className="text-xs text-ink-500">
        {bare > 0 && !showBare && <><button onClick={() => setShowBare(true)} className="font-medium text-accent-300 hover:underline">Show {bare} without a tracker</button> · </>}
        Refreshes every 2 s. Online: a position in the last 30 s. Late: up to 5 min. Off: nothing for a day. Click a row for the tracker’s raw messages.
      </p>
    </div>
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
