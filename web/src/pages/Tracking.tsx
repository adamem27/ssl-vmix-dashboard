import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Badge, Button, cx, ErrorBox, Field, Loading, useToast } from '../components/ui';

/** What GET /api/tracking answers (server/src/services/tracking/engine.ts view()). */
interface TrackingConfig {
  enabled: boolean; base: string; event: string; raceId: string; layer: number; clockLayer: number; h2hLayer: number; h2h: [number, number]; staleAfterS: number; delayS: number; boardRefreshS: number;
  pointsByPlace: number[]; doublePoints: boolean; overrides: Record<string, string>; fleetId: string; texts: Record<string, string>; sponsors: string[];
}
interface GrRace { id: string; name: string; availableTime: string; startTime: string; endTime: string }
interface ClockState { first: number; last: number; virtual: number; shown: number; offset: number; speed: number; playing: boolean }
interface TrackingView {
  config: TrackingConfig; hasToken: boolean;
  source: 'live' | 'synthetic' | 'archive' | 'recording'; replay: { kind: string; name: string } | null; clock: ClockState | null;
  now: number; clockOffsetS: number; phase: 'none' | 'before' | 'prestart' | 'racing' | 'finishing' | 'finished';
  race: GrRace | null; races: GrRace[]; dataAgeS: number | null; lastError: string; requests: number;
  group: string; mapped: { actorId: string; name: string; nationality: string; team: string }[];
  graphics: { id: string; input: string; label: string; fields: Record<string, string> }[];
  push: { at: number; sent: number; error: string };
  texts: { key: string; dflt: string; label: string }[];
  groups: { id: string; label: string }[]; teams: { code: string; name: string }[];
}
interface Replays {
  archive: { dir: string; event: string; race: string; name: string }[];
  recordings: { dir: string; event: string; race: string; name: string }[];
  scenarios: string[];
}
interface ShowGraphic { id: string; input: string | null; onAir: boolean; overlay: number }

const PHASE: Record<TrackingView['phase'], string> = {
  none: 'No race', before: 'Before the race', prestart: 'Pre-start', racing: 'Racing', finishing: 'Boats finishing', finished: 'Finished',
};
const fmtT = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtRaceT = (iso: string) => (iso ? new Date(iso).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/** TRACKING GFX: GeoRacing data into the ssl_trk_* titles once a second; settings, preview, replay. */
export function TrackingPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['tracking'], queryFn: () => api.get<TrackingView>('/api/tracking'), refetchInterval: 1000 });
  const show = useQuery({ queryKey: ['show-tracking'], queryFn: () => api.get<{ graphics: ShowGraphic[]; vmix: { ok: boolean } }>('/api/show'), refetchInterval: 3000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ['tracking'] });

  const save = async (patch: Partial<TrackingConfig>) => {
    try { await api.put('/api/tracking/config', patch); refresh(); } catch (e) { toast.error(e); }
  };

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const v = q.data;
  const onAir = new Map((show.data?.graphics ?? []).filter((g) => g.id.startsWith('trk_')).map((g) => [g.id, g]));

  return (
    <div className="space-y-4">
      {v.replay && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border-2 border-amber-500 bg-amber-950/60 px-4 py-3 text-amber-100">
          <span className="text-lg font-black tracking-wide">TRACKING: REPLAY</span>
          <span className="text-sm">The titles show <b>{v.replay.kind}</b> data ({v.replay.name}), not the live race.</span>
          <Button size="sm" className="ml-auto" onClick={async () => { await api.post('/api/tracking/replay', { kind: 'live' }); refresh(); }}>Back to live</Button>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-bold">Tracking GFX</h1>
          <p className="text-sm text-ink-400">GeoRacing data into the ssl_trk_* titles on overlay {v.config.layer}, once a second. OFF: nothing is written to vMix (the preview below still reads the data while this tab is open).</p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-sm font-semibold">
          <input type="checkbox" checked={v.config.enabled} onChange={(e) => save({ enabled: e.target.checked })} />
          {v.config.enabled ? <span className="text-emerald-300">ON · writing to vMix</span> : <span className="text-ink-300">OFF</span>}
        </label>
      </div>

      <StatusBar v={v} />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-4">
          <section className="rounded-xl border border-ink-800 bg-ink-900/50 p-4">
            <h2 className="mb-3 text-sm font-bold uppercase tracking-widest text-ink-300">Graphics</h2>
            <div className="grid gap-3 lg:grid-cols-2">
              {v.graphics.map((g) => (
                <GraphicCard key={g.id} g={g} show={onAir.get(g.id)} onToggle={async () => {
                  try { await api.post(`/api/show/do?a=${encodeURIComponent(`show:${g.id}`)}`); } catch (e) { toast.error(e); } finally { show.refetch(); }
                }} />
              ))}
            </div>
          </section>
          <MappingCard v={v} save={save} />
        </div>
        <div className="space-y-4">
          <TextsCard v={v} save={save} />
          <SponsorsCard v={v} save={save} onChange={refresh} />
          <SettingsCard v={v} save={save} onToken={refresh} />
          <ReplayCard v={v} onChange={refresh} />
        </div>
      </div>
    </div>
  );
}

function StatusBar({ v }: { v: TrackingView }) {
  const stale = v.dataAgeS !== null && v.dataAgeS > v.config.staleAfterS;
  const pushAgo = v.push.at ? Math.max(0, Math.round((Date.now() - v.push.at) / 1000)) : null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-ink-800 bg-ink-900/50 px-4 py-3 text-sm">
      <Badge tone={v.source === 'live' ? 'ok' : 'warn'}>{v.source}</Badge>
      <Badge tone={v.phase === 'racing' ? 'ok' : v.phase === 'none' ? 'neutral' : 'info'}>{PHASE[v.phase]}</Badge>
      <span className="font-semibold text-ink-100">{v.race?.name ?? 'No race picked'}</span>
      {v.group && <span className="text-ink-400">· {v.group}</span>}
      <span className="text-ink-400">· clock {fmtT(v.now)}</span>
      {v.clockOffsetS !== 0 && <Badge tone="warn" title="GeoRacing plays an old race again with its own (old) timestamps; the module runs on their clock">fake live · clock {Math.round(v.clockOffsetS / 3600)} h</Badge>}
      {v.dataAgeS !== null && <Badge tone={stale ? 'error' : 'ok'} title="Age of the newest GeoRacing position frame">data {v.dataAgeS} s old</Badge>}
      {!v.hasToken && v.source === 'live' && <Badge tone="error">no token</Badge>}
      {v.lastError && <Badge tone="error" title={v.lastError}>GeoRacing: {v.lastError.slice(0, 60)}</Badge>}
      <span className="ml-auto text-xs text-ink-400">
        {v.config.enabled
          ? v.push.error ? <span className="text-red-300">vMix: {v.push.error}</span> : pushAgo !== null ? `vMix: ${v.push.sent} field(s) sent ${pushAgo} s ago` : 'vMix: waiting'
          : 'vMix: not written (OFF)'}
      </span>
    </div>
  );
}

function GraphicCard({ g, show, onToggle }: { g: TrackingView['graphics'][number]; show?: ShowGraphic; onToggle: () => void }) {
  const fields = Object.entries(g.fields);
  return (
    <div className={cx('rounded-lg border bg-ink-950/60 p-3', show?.onAir ? 'border-red-500' : 'border-ink-800')}>
      <div className="mb-2 flex items-center gap-2">
        <div className="mr-auto">
          <div className="text-sm font-semibold text-ink-100">{g.label}</div>
          <div className="text-[11px] text-ink-500">{g.input}{show && !show.input && <span className="text-amber-400"> · not in vMix</span>}</div>
        </div>
        {show?.onAir && <Badge tone="error">on air</Badge>}
        <Button size="sm" variant={show?.onAir ? 'danger' : 'secondary'} onClick={onToggle} disabled={show ? !show.input : false}>{show?.onAir ? 'OUT' : 'IN'}</Button>
      </div>
      {fields.length ? (
        <div className="max-h-64 overflow-auto font-mono text-[11px] leading-5">
          {fields.map(([k, val]) => (
            <div key={k} className="flex gap-2"><span className="w-28 shrink-0 truncate text-ink-500">{k}</span><span className="truncate text-ink-100">{val || <span className="text-ink-700">—</span>}</span></div>
          ))}
        </div>
      ) : <div className="text-xs text-ink-500">No data yet.</div>}
    </div>
  );
}

function SettingsCard({ v, save, onToken }: { v: TrackingView; save: (p: Partial<TrackingConfig>) => void; onToken: () => void }) {
  const toast = useToast();
  const c = v.config;
  const [token, setToken] = useState('');
  const [event, setEvent] = useState(c.event);
  const [points, setPoints] = useState(c.pointsByPlace.join(', '));
  useEffect(() => setEvent(c.event), [c.event]);
  useEffect(() => setPoints(c.pointsByPlace.join(', ')), [c.pointsByPlace.join(',')]);
  const sendToken = async () => {
    try { await api.put('/api/tracking/token', { token }); setToken(''); toast.ok('Token saved'); onToken(); } catch (e) { toast.error(e); }
  };
  const input = 'w-full rounded-md border border-ink-700 bg-ink-950 px-2.5 py-1.5 text-sm';
  return (
    <section className="space-y-3 rounded-xl border border-ink-800 bg-ink-900/50 p-4">
      <h2 className="text-sm font-bold uppercase tracking-widest text-ink-300">Settings</h2>
      <Field label="GeoRacing token" hint={v.hasToken ? 'A token is saved (it is never shown again). Type a new one to replace it.' : 'No token yet: live data needs one.'}>
        <div className="flex gap-2">
          <input type="password" autoComplete="off" className={input} value={token} onChange={(e) => setToken(e.target.value)} placeholder={v.hasToken ? '••••••••' : 'paste the token'} />
          <Button size="sm" onClick={sendToken} disabled={!token.trim()}>Save</Button>
        </div>
      </Field>
      <Field label="Event id">
        <input className={input} value={event} onChange={(e) => setEvent(e.target.value)} onBlur={() => event.trim() !== c.event && save({ event: event.trim() })} />
      </Field>
      <Field label="Race" hint="Automatic: the race running now, then the next one 10 min before its start.">
        <select className={input} value={c.raceId} onChange={(e) => save({ raceId: e.target.value })}>
          <option value="">Automatic{v.race && !c.raceId ? ` (${v.race.name})` : ''}</option>
          {v.races.map((r) => <option key={r.id} value={r.id}>{r.name} · {fmtRaceT(r.startTime)}</option>)}
        </select>
      </Field>
      <Field label="Group (standing for projected points)">
        <select className={input} value={c.fleetId} onChange={(e) => save({ fleetId: e.target.value })}>
          <option value="">Automatic{v.group && !c.fleetId ? ` (${v.group})` : ''}</option>
          {v.groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
        </select>
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Boards: overlay">
          <select className={input} value={c.layer} onChange={(e) => save({ layer: Number(e.target.value) })}>
            {[2, 7, 8].map((n) => <option key={n} value={n}>Overlay {n}</option>)}
          </select>
        </Field>
        <Field label="Race clock: overlay">
          <select className={input} value={c.clockLayer} onChange={(e) => save({ clockLayer: Number(e.target.value) })}>
            {[2, 7, 8].map((n) => <option key={n} value={n}>Overlay {n}</option>)}
          </select>
        </Field>
        <Field label="No data after (s)">
          <input type="number" min={5} max={600} className={input} defaultValue={c.staleAfterS} key={c.staleAfterS}
            onBlur={(e) => { const n = Number(e.target.value); if (n >= 5 && n <= 600 && n !== c.staleAfterS) save({ staleAfterS: n }); }} />
        </Field>
        <Field label="Data delay (s) – to match the boat cameras">
          <input type="number" min={0} max={15} step={0.5} className={input} defaultValue={c.delayS} key={`d${c.delayS}`}
            onBlur={(e) => { const n = Number(e.target.value); if (n >= 0 && n <= 15 && n !== c.delayS) save({ delayS: n }); }} />
        </Field>
        <Field label="Board refresh (s) – distances and places">
          <input type="number" min={1} max={10} step={0.5} className={input} defaultValue={c.boardRefreshS} key={`b${c.boardRefreshS}`}
            onBlur={(e) => { const n = Number(e.target.value); if (n >= 1 && n <= 10 && n !== c.boardRefreshS) save({ boardRefreshS: n }); }} />
        </Field>
      </div>
      <Field label="Head to head: places compared" hint="Also on the Stream Deck: H2H 1 v 2, 2 v 3, 3 v 4, 1 v 4.">
        <div className="flex items-center gap-2">
          {[0, 1].map((i) => (
            <select key={i} className={input} value={c.h2h[i]} onChange={(e) => { const p: [number, number] = [...c.h2h]; p[i] = Number(e.target.value); save({ h2h: p }); }}>
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}.</option>)}
            </select>
          ))}
          <span className="text-xs text-ink-400">overlay</span>
          <select className={input} value={c.h2hLayer} onChange={(e) => save({ h2hLayer: Number(e.target.value) })}>
            {[2, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      </Field>
      <Field label="Race points by place (1st, 2nd, …)" hint="Used for projected points. Empty: no projection.">
        <input className={input} value={points} onChange={(e) => setPoints(e.target.value)} placeholder="e.g. 4, 3, 2, 1"
          onBlur={() => {
            const list = points.split(/[,;\s]+/).filter(Boolean).map(Number);
            if (list.some((n) => !Number.isFinite(n))) { toast.error(new Error('Points: numbers only, separated by commas.')); return; }
            if (list.join(',') !== c.pointsByPlace.join(',')) save({ pointsByPlace: list });
          }} />
      </Field>
      <label className={cx('flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-semibold', c.doublePoints ? 'border-amber-500 bg-amber-950/40 text-amber-200' : 'border-ink-700 text-ink-300')}>
        <input type="checkbox" checked={c.doublePoints} onChange={(e) => save({ doublePoints: e.target.checked })} />
        Double points race{c.doublePoints && ` (${c.pointsByPlace.map((p) => p * 2).join(', ')})`}
      </label>
    </section>
  );
}

/** The fixed words of the titles (header, place, labels): one change reaches every TRACKING GFX title within a second. */
function TextsCard({ v, save }: { v: TrackingView; save: (p: Partial<TrackingConfig>) => void }) {
  const [more, setMore] = useState(false);
  const texts = v.config.texts ?? {};
  const set = (key: string, value: string) => {
    const t = { ...texts };
    const dflt = v.texts.find((x) => x.key === key)?.dflt ?? '';
    if (value.trim() === dflt || (!value.trim() && !dflt)) delete t[key]; else t[key] = value.trim();
    if (JSON.stringify(t) !== JSON.stringify(texts)) save({ texts: t });
  };
  const input = 'w-full rounded-md border border-ink-700 bg-ink-950 px-2.5 py-1.5 text-sm';
  const main = ['header', 'headerBig', 'location'];
  const row = (x: TrackingView['texts'][number]) => {
    const value = texts[x.key] ?? x.dflt;
    return (
      <Field key={x.key} label={x.label}>
        <div className="flex gap-2">
          <input className={cx(input, texts[x.key] !== undefined && 'border-amber-600')} defaultValue={value} key={`${x.key}:${value}`} maxLength={80}
            placeholder={x.key === 'headerBig' ? texts.header ?? v.texts.find((y) => y.key === 'header')?.dflt : x.dflt}
            onBlur={(e) => set(x.key, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
          {texts[x.key] !== undefined && <Button size="sm" onClick={() => set(x.key, x.dflt)} title={`Default: ${x.dflt || '(empty)'}`}>Reset</Button>}
        </div>
      </Field>
    );
  };
  return (
    <section className="space-y-3 rounded-xl border border-ink-800 bg-ink-900/50 p-4">
      <h2 className="text-sm font-bold uppercase tracking-widest text-ink-300">Texts on the graphics</h2>
      <p className="text-xs text-ink-400">Written into every tracking title that has them, on air within a second. Changed texts are outlined.</p>
      {v.texts.filter((x) => main.includes(x.key)).map(row)}
      <button className="text-xs font-semibold text-ink-300 underline" onClick={() => setMore(!more)}>{more ? 'Hide labels' : 'Labels and column heads…'}</button>
      {more && v.texts.filter((x) => !main.includes(x.key)).map(row)}
    </section>
  );
}

/** The long sponsor bar of the large boards: logos uploaded here, spread evenly round the SSL emblem by the dashboard. */
function SponsorsCard({ v, save, onChange }: { v: TrackingView; save: (p: Partial<TrackingConfig>) => void; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const list = v.config.sponsors ?? [];
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try { for (const f of Array.from(files)) await api.upload('/api/tracking/sponsors', f); onChange(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const move = (i: number, d: number) => { const l = [...list]; const [x] = l.splice(i, 1); l.splice(i + d, 0, x); save({ sponsors: l }); };
  return (
    <section className="space-y-3 rounded-xl border border-ink-800 bg-ink-900/50 p-4">
      <h2 className="text-sm font-bold uppercase tracking-widest text-ink-300">Sponsor bar</h2>
      <p className="text-xs text-ink-400">The long bar under the large boards (result, results, stats, chart). Logos are spread evenly left and right of the SSL emblem, in this order, each the same visual size; backgrounds are cleared. On air within a second.</p>
      <img src={`/api/tracking/sponsor-bar?kind=wide&v=${encodeURIComponent(list.join(','))}`} alt="" className="w-full rounded-full bg-[#d8e1ef]" />
      <div className="flex flex-wrap gap-2">
        {list.map((n, i) => (
          <div key={n} className="flex items-center gap-1 rounded-md border border-ink-700 bg-[#d8e1ef] p-1">
            <img src={`/api/tracking/sponsors/${n}`} alt="" className="h-8 w-16 object-contain" />
            <div className="flex flex-col text-[10px] text-ink-900">
              <button disabled={i === 0} onClick={() => move(i, -1)} title="Move left">◀</button>
              <button disabled={i === list.length - 1} onClick={() => move(i, 1)} title="Move right">▶</button>
            </div>
            <button className="px-1 text-xs font-bold text-red-700" onClick={() => save({ sponsors: list.filter((x) => x !== n) })} title="Remove">✕</button>
          </div>
        ))}
      </div>
      <label className={cx('inline-flex cursor-pointer items-center rounded-md border border-ink-700 px-3 py-1.5 text-sm font-semibold', busy && 'opacity-50')}>
        {busy ? 'Uploading…' : 'Add logos (PNG or JPG)'}
        <input type="file" accept="image/png,image/jpeg" multiple className="hidden" disabled={busy} onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      </label>
    </section>
  );
}

function MappingCard({ v, save }: { v: TrackingView; save: (p: Partial<TrackingConfig>) => void }) {
  if (!v.mapped.length) return null;
  const setOverride = (actorId: string, code: string) => {
    const o = { ...v.config.overrides };
    if (code) o[actorId] = code; else delete o[actorId];
    save({ overrides: o });
  };
  return (
    <section className="rounded-xl border border-ink-800 bg-ink-900/50 p-4">
      <h2 className="mb-1 text-sm font-bold uppercase tracking-widest text-ink-300">Boats → teams</h2>
      <p className="mb-3 text-xs text-ink-400">Each GeoRacing boat is matched to a dashboard team by its country code. Pick a team by hand where it is wrong.</p>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1">GeoRacing boat</th><th>Country</th><th>Dashboard team</th></tr></thead>
        <tbody>
          {v.mapped.map((m) => (
            <tr key={m.actorId} className="border-t border-ink-800">
              <td className="py-1.5">{m.name}</td>
              <td className="text-ink-400">{m.nationality}</td>
              <td>
                <select className={cx('rounded border bg-ink-950 px-2 py-1 text-sm', m.team ? 'border-ink-700' : 'border-red-700')}
                  value={v.config.overrides[m.actorId] ?? ''} onChange={(e) => setOverride(m.actorId, e.target.value)}>
                  <option value="">Automatic{m.team ? ` (${m.team})` : ' (no match)'}</option>
                  {v.teams.map((t) => <option key={t.code} value={t.code}>{t.code} · {t.name}</option>)}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function ReplayCard({ v, onChange }: { v: TrackingView; onChange: () => void }) {
  const toast = useToast();
  const list = useQuery({ queryKey: ['tracking-replays'], queryFn: () => api.get<Replays>('/api/tracking/replays') });
  const [scenario, setScenario] = useState('normal');
  const [startIn, setStartIn] = useState(120);
  const [pick, setPick] = useState('');
  const run = async (body: object) => { try { await api.post('/api/tracking/replay', body); onChange(); } catch (e) { toast.error(e); } };
  const ctl = async (body: object) => { try { await api.post('/api/tracking/replay/control', body); onChange(); } catch (e) { toast.error(e); } };
  const files = [...(list.data?.recordings ?? []).map((r) => ({ ...r, kind: 'recording' })), ...(list.data?.archive ?? []).map((r) => ({ ...r, kind: 'archive' }))];
  const input = 'rounded-md border border-ink-700 bg-ink-950 px-2 py-1.5 text-sm';
  const ck = v.clock;
  return (
    <section className="space-y-3 rounded-xl border border-ink-800 bg-ink-900/50 p-4">
      <div className="flex items-center gap-2">
        <h2 className="mr-auto text-sm font-bold uppercase tracking-widest text-ink-300">Replay / test</h2>
        <Badge tone={v.replay ? 'warn' : 'ok'}>{v.replay ? 'replay' : 'live'}</Badge>
      </div>
      <p className="text-xs text-ink-400">Plays a made-up race, a downloaded archive or a recording as if it were live now, for rehearsals. The titles get the same data as from GeoRacing.</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Made-up race">
          <select className={input} value={scenario} onChange={(e) => setScenario(e.target.value)}>
            {(list.data?.scenarios ?? ['normal']).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Start in (s)">
          <input type="number" className={cx(input, 'w-20')} value={startIn} onChange={(e) => setStartIn(Number(e.target.value))} />
        </Field>
        <Button size="sm" onClick={() => run({ kind: 'synthetic', scenario, startInS: startIn })}>Play</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Recording or archive" className="min-w-0 flex-1">
          <select className={cx(input, 'w-full')} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{files.length ? 'Pick one' : 'None in data/tracking yet'}</option>
            {files.map((f) => <option key={f.kind + f.dir} value={`${f.kind}|${f.dir}`}>{f.kind === 'recording' ? 'REC' : 'ARCH'} · {f.event} · {f.name}</option>)}
          </select>
        </Field>
        <Button size="sm" disabled={!pick} onClick={() => { const [kind, dir] = pick.split('|'); run({ kind, dir }); }}>Play</Button>
        <Button size="sm" variant="ghost" onClick={() => list.refetch()}>↻</Button>
      </div>
      {ck && (
        <div className="space-y-2 rounded-lg border border-amber-700/60 bg-amber-950/20 p-3">
          <div className="flex items-center gap-2 text-xs text-ink-300">
            <span className="font-mono">{fmtT(ck.virtual)}</span>
            <span className="text-ink-500">({Math.round((ck.virtual - ck.first) / 1000)} / {Math.round((ck.last - ck.first) / 1000)} s)</span>
            <span className="ml-auto">×{ck.speed}</span>
          </div>
          <input type="range" className="w-full" min={ck.first} max={ck.last} step={1000} value={Math.min(ck.last, Math.max(ck.first, ck.virtual))}
            onChange={(e) => ctl({ seek: Number(e.target.value) })} />
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" onClick={() => ctl({ play: !ck.playing })}>{ck.playing ? 'Pause' : 'Play'}</Button>
            <Button size="sm" onClick={() => ctl({ fromStartS: -60 })}>Start −1 min</Button>
            <Button size="sm" onClick={() => ctl({ fromStartS: 0 })}>Start</Button>
            {[1, 2, 5, 10].map((s) => <Button key={s} size="sm" variant={ck.speed === s ? 'primary' : 'secondary'} onClick={() => ctl({ speed: s })}>×{s}</Button>)}
          </div>
        </div>
      )}
      {v.replay && <Button size="sm" variant="danger" onClick={() => run({ kind: 'live' })}>Stop replay · back to live</Button>}
    </section>
  );
}
