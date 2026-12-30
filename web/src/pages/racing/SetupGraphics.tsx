// Event setup, the broadcast part: crews, the teams' graphics (flags, emblems, backgrounds…), their colours for the PNG
// generator and the vMix titles. Each step shows what is missing for the teams of the event and lets it be done there.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Asset, Meta, Overview as TeamsOverview, OverviewTeam, SlotDef, SyncStatus } from '../../api';
import { AssetSlot, BgToggle, PreviewBg } from '../../components/AssetSlot';
import { Button, cx, Empty, Loading, Modal, todayIn, useToast } from '../../components/ui';
import { Icon, Pill } from '../../components/kit';
import { useGraphicsOn, useTrackingOn } from '../../modules';
import { useHtmlState } from './SetupHtml';
import { Overview, Participant, setupSteps, SetupStep, TRACKING_STEPS } from './data';

/** Without these four a team has no face on air: every board, lower third and the matchboard use them. */
export const KEY_SLOTS = ['flag_small', 'flag_big', 'emblem_dark', 'emblem_light'];

interface Stop { pos: number; color: string; opacity: number }
interface Gradient { angle: number; stops: Stop[] }
interface TeamGradients { teamId: string; code: string; name: string; gradients: Record<number, Gradient | null> }
interface GenStatus { autoExport: boolean; folder: string; pending: number; files: number; lastWriteAt: string | null; error: string | null }
interface GenState { teams: TeamGradients[]; status: GenStatus; templates: { id: string; scope: string }[] }
interface ShowGraphic { id: string; label: string; kind: string; overlay: number; inputs: string[]; input: string | null; onAir: boolean; fields: number }
interface ShowState { vmix: { ok: boolean }; graphics: ShowGraphic[] }

/** The data of the graphics steps: teams with their crews and files, colours, vMix. */
function useGfx() {
  const meta = useMeta(), tz = meta.data?.event.timezone ?? 'UTC', day = todayIn(tz);
  const teams = useQuery({ queryKey: ['overview', day, ''], queryFn: () => api.get<TeamsOverview>(`/api/overview?date=${day}`), enabled: !!meta.data, staleTime: 15_000 });
  const gen = useQuery({ queryKey: ['generator'], queryFn: () => api.get<GenState>('/api/generator'), refetchOnWindowFocus: false });
  const show = useQuery({ queryKey: ['show'], queryFn: () => api.get<ShowState>('/api/show'), staleTime: 10_000 });
  const sync = useQuery({ queryKey: ['sync-status'], queryFn: () => api.get<SyncStatus>('/api/sync/status'), staleTime: 30_000 });
  return { teams, gen, show, sync, day, ready: !!(meta.data && teams.data && gen.data && !show.isLoading) };
}

/** Each participant with its team in the database (crew, files) and its colours. */
function useRows(ov: Overview) {
  const g = useGfx(), byTeam = new Map((g.teams.data?.teams ?? []).map((t) => [t.id, t])), byGrad = new Map((g.gen.data?.teams ?? []).map((t) => [t.teamId, t]));
  const rows = ov.teams.filter((t) => !t.out).map((p) => ({ p, t: byTeam.get(p.id), grad: byGrad.get(p.id) }));
  return { ...g, rows };
}

const useMeta = () => useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/api/meta'), staleTime: 60_000 });
const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;

/** Every step of the setup in the order of the work: the event and its teams, their crews and graphics, vMix, then the
 *  tracking (only with that module on). `ready` is false while the graphics data is still coming. */
export function useSetupSteps(ov: Overview | undefined): { steps: SetupStep[]; ready: boolean } {
  const tracking = useTrackingOn(), htmlOn = useGraphicsOn(), html = useHtmlState(htmlOn), g = useRows(ov ?? ({ teams: [] } as unknown as Overview));
  if (!ov) return { steps: [], ready: false };
  const base = setupSteps(ov), rows = g.rows, has = rows.length > 0, wait = (s: Omit<SetupStep, 'ok' | 'note'>, ok: boolean, note: string): SetupStep => ({ ...s, ok: g.ready && ok, note: g.ready ? note : 'Checking…' });
  const noCrew = rows.filter((r) => !r.t?.sailors.length).length, noPhoto = rows.reduce((k, r) => k + (r.t?.sailors.filter((s) => !s.photo).length ?? 0), 0);
  const noKey = rows.filter((r) => KEY_SLOTS.some((k) => !r.t?.assets[k])).length;
  const noColour = rows.filter((r) => !r.grad?.gradients[1]).length;
  const titles = g.show.data?.graphics ?? [], found = titles.filter((x) => x.input).length, vmixOk = !!g.show.data?.vmix.ok;
  const gfx: SetupStep[] = [
    wait({ key: 'crews', part: 'graphics', label: 'Crews' }, has && !noCrew, !has ? 'No teams yet' : noCrew ? `${n(noCrew, 'team')} without sailors` : noPhoto ? `${n(noPhoto, 'sailor')} without a photo` : 'Every team has its crew'),
    wait({ key: 'graphics', part: 'graphics', label: 'Flags & emblems' }, has && !noKey, !has ? 'No teams yet' : noKey ? `${n(noKey, 'team')} missing some` : 'Every team has them'),
    wait({ key: 'colours', part: 'graphics', label: 'Colours & PNG' }, has && !noColour, !has ? 'No teams yet' : noColour ? `${n(noColour, 'team')} without colours` : 'Every team has them'),
    wait({ key: 'vmix', part: 'graphics', label: 'vMix titles' }, vmixOk && found > 0, !vmixOk ? 'vMix does not answer' : `${found} of ${titles.length} found`),
    ...(htmlOn ? [{ key: 'html' as const, part: 'graphics' as const, label: 'HTML graphics', ok: html.ok, note: html.note }] : []),
  ];
  const at = base.findIndex((s) => s.key === 'groups') + 1;
  const all = [...base.slice(0, at), ...gfx, ...base.slice(at)];
  return { steps: tracking ? all : all.filter((s) => !TRACKING_STEPS.includes(s.key)), ready: g.ready };
}

const teamLink = (id: string) => `/vmix/teams/${id}`;
const TeamCell = ({ p }: { p: Participant }) => <Link to={teamLink(p.id)} className="flex min-w-0 items-center gap-2 hover:text-accent-300" title="Crew, photos and graphics of the team"><b className="w-12 shrink-0 font-semibold text-ink-50">{p.code}</b><span className="truncate text-ink-300">{p.name}</span></Link>;

// ---------- crews ----------

export function CrewsStep({ ov }: { ov: Overview }) {
  const g = useRows(ov), s = g.sync.data;
  if (!g.ready) return <Loading />;
  if (!g.rows.length) return <Empty title="No teams yet">Add the teams first, in the step Teams.</Empty>;
  return (
    <>
      <div className="card flex flex-wrap items-center gap-3 p-4">
        <Icon name="exchange" size={20} className="text-ink-400" />
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-ink-50">Daily crews from the organiser's page</h3>
          <p className="text-sm text-ink-400">{!s ? '…' : !s.url ? 'No address yet. Without it the crews are typed in on each team.' : `${s.enabled ? `Every ${s.intervalMinutes} min` : 'Off'} · ${s.lastSuccessAt ? `last import ${new Date(s.lastSuccessAt).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}` : 'not imported yet'}`}</p>
        </div>
        <Link to="/vmix/settings#sync"><Button size="sm">{s?.url ? 'Sync settings' : 'Set the address'}</Button></Link>
        <Link to="/vmix/declarations"><Button size="sm" variant="ghost">Declarations & line-ups</Button></Link>
      </div>
      <div className="card overflow-x-auto"><table className="tbl min-w-[680px] table-fixed">
        <colgroup><col className="w-[34%]" /><col /><col /><col /><col className="w-36" /></colgroup>
        <thead><tr><th>Team</th><th>Sailors</th><th>Photos</th><th>Today's declaration</th><th aria-label="Open" /></tr></thead>
        <tbody>{g.rows.map(({ p, t }) => {
          const sailors = t?.sailors ?? [], photos = sailors.filter((x) => x.photo).length, cap = sailors.find((x) => x.isCaptain);
          return (
            <tr key={p.id}>
              <td><TeamCell p={p} /></td>
              <td className="truncate">{sailors.length ? <>{sailors.length}{cap && <span className="text-ink-500"> · captain {cap.lastName}</span>}</> : <span className="text-amber-300">None</span>}</td>
              <td>{!sailors.length ? <span className="text-ink-500">–</span> : photos === sailors.length ? <Pill tone="green">All {photos}</Pill> : <span className="text-amber-300">{photos} of {sailors.length}</span>}</td>
              <td>{t?.declaration ? <>{n(t.declaration.members, 'sailor')}{t.declaration.unmatched.length > 0 && <span className="text-amber-300"> · {t.declaration.unmatched.length} not matched</span>}</> : <span className="text-ink-500">None</span>}</td>
              <td className="text-right"><Link to={teamLink(p.id)}><Button size="sm" variant="ghost">Crew & photos</Button></Link></td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </>
  );
}

// ---------- flags, emblems and the other team files ----------

export function GraphicsStep({ ov }: { ov: Overview }) {
  const g = useRows(ov), meta = useMeta(), qc = useQueryClient();
  const [bg, setBg] = useState<PreviewBg>('checker'), [only, setOnly] = useState(false), [open, setOpen] = useState<{ id: string; slot: SlotDef } | null>(null);
  if (!g.ready || !meta.data) return <Loading />;
  if (!g.rows.length) return <Empty title="No teams yet">Add the teams first, in the step Teams.</Empty>;
  const slots = meta.data.teamSlots, missing = (t: OverviewTeam | undefined) => KEY_SLOTS.some((k) => !t?.assets[k]);
  const rows = only ? g.rows.filter((r) => missing(r.t)) : g.rows, shown = open && g.rows.find((r) => r.p.id === open.id);
  const changed = () => { void qc.invalidateQueries({ queryKey: ['overview'] }); void qc.invalidateQueries({ queryKey: ['teams'] }); void qc.invalidateQueries({ queryKey: ['team'] }); };
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-ink-200"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />Only teams missing a flag or an emblem</label>
        <span className="text-sm text-ink-500">Click a box to add or change the file. The marked columns are needed on air.</span>
        <span className="ml-auto"><BgToggle value={bg} onChange={setBg} /></span>
      </div>
      <div className="card overflow-x-auto"><table className="tbl min-w-max">
        <thead><tr><th className="sticky left-0 z-10 bg-ink-900">Team</th>{slots.map((s) => <th key={s.key} className={cx('whitespace-nowrap !px-1.5 text-center', KEY_SLOTS.includes(s.key) && 'text-accent-300')} title={s.label}>{s.label.replace(/^Background type /, 'BG ').replace(/^Sponsor logo /, 'Sponsor ').replace(/^Lowerthird /, 'LT ')}{KEY_SLOTS.includes(s.key) && ' *'}</th>)}</tr></thead>
        <tbody>{rows.map(({ p, t }) => (
          <tr key={p.id}>
            <td className="sticky left-0 z-10 w-56 max-w-56 bg-ink-900"><TeamCell p={p} /></td>
            {slots.map((s) => <td key={s.key} className="!px-1.5 !py-1"><SlotBox a={t?.assets[s.key]} need={KEY_SLOTS.includes(s.key)} bg={bg} label={`${p.code} · ${s.label}`} onClick={() => setOpen({ id: p.id, slot: s })} /></td>)}
          </tr>
        ))}</tbody>
      </table></div>
      {open && shown && (
        <Modal open onClose={() => setOpen(null)} title={`${shown.p.code} · ${open.slot.label}`} footer={<><Link to={teamLink(shown.p.id)} className="mr-auto self-center text-sm text-accent-300 hover:underline">Every file of the team</Link><Button onClick={() => setOpen(null)}>Done</Button></>}>
          <AssetSlot ownerKind="teams" ownerId={shown.p.id} slot={open.slot} asset={shown.t?.assets[open.slot.key]} bg={bg} onChanged={changed} />
        </Modal>
      )}
    </>
  );
}

const bgClass = (bg: PreviewBg) => (bg === 'checker' ? 'checker' : bg === 'dark' ? 'bg-preview-dark' : 'bg-preview-light');
function SlotBox({ a, need, bg, label, onClick }: { a: Asset | undefined; need: boolean; bg: PreviewBg; label: string; onClick: () => void }) {
  const bad = a && a.checkStatus === 'invalid';
  return (
    <button onClick={onClick} aria-label={`${label}: ${!a ? 'missing' : bad ? 'file error' : 'change'}`} title={a ? `${a.originalFilename}${bad ? `\n${a.checkMessage}` : ''}` : 'Add'}
      className={cx('grid h-10 w-16 place-items-center overflow-hidden rounded border', a ? (bad ? 'border-red-400' : 'border-ink-700') : need ? 'border-dashed border-amber-400 text-amber-300' : 'border-dashed border-ink-700 text-ink-600', a && bgClass(bg), 'hover:ring-2 hover:ring-accent-400')}>
      {a?.previewUrl ? <img src={a.previewUrl} alt="" className="max-h-full max-w-full object-contain" /> : a ? <Icon name="check" size={14} /> : <Icon name="plus" size={14} />}
    </button>
  );
}

// ---------- colours for the PNG generator ----------

const css = (g: Gradient | null | undefined) => g ? `linear-gradient(90deg, ${[...g.stops].sort((a, b) => a.pos - b.pos).map((s) => `${s.color}${Math.round((s.opacity / 100) * 255).toString(16).padStart(2, '0')} ${s.pos}%`).join(', ')})` : 'none';

export function ColoursStep({ ov }: { ov: Overview }) {
  const g = useRows(ov), st = g.gen.data?.status;
  if (!g.ready) return <Loading />;
  if (!g.rows.length) return <Empty title="No teams yet">Add the teams first, in the step Teams.</Empty>;
  const shapes = g.gen.data?.templates.filter((t) => t.scope !== 'neutral').length ?? 0;
  return (
    <>
      <div className="card flex flex-wrap items-center gap-3 p-4">
        <Icon name="png" size={20} className="text-ink-400" />
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-ink-50">The PNG generator makes {n(shapes, 'shape')} for every team in its colours</h3>
          <p className={cx('text-sm', st?.error ? 'text-red-300' : 'text-ink-400')}>{!st ? '…' : st.error ? st.error : `${st.autoExport ? 'Saved by itself' : 'Saved by hand'} · ${n(st.files, 'file')} in ${st.folder}${st.pending ? ` · ${st.pending} to write` : ''}`}</p>
        </div>
        <Link to="/vmix/generator"><Button size="sm">Shapes</Button></Link>
      </div>
      <div className="card overflow-x-auto"><table className="tbl min-w-[720px] table-fixed">
        <colgroup><col className="w-[30%]" /><col /><col className="w-36" /></colgroup>
        <thead><tr><th>Team</th><th>Colours (V1 flat, V2 fading in, V3 fading in and out)</th><th aria-label="Change" /></tr></thead>
        <tbody>{g.rows.map(({ p, grad }) => <ColourRow key={p.id} p={p} grad={grad} />)}</tbody>
      </table></div>
    </>
  );
}

function ColourRow({ p, grad }: { p: Participant; grad: TeamGradients | undefined }) {
  const qc = useQueryClient(), toast = useToast(), v1 = grad?.gradients[1];
  const first = v1?.stops.filter((s) => s.opacity > 0) ?? [];
  const [c, setC] = useState<string[]>(first.length ? [first[0].color, first.at(-1)!.color] : [p.color ?? '#e30820', '#f6a010']);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try { await api.post(`/api/generator/gradients/${p.id}/from-colors`, { colors: c, angle: v1?.angle ?? 0 }); await qc.invalidateQueries({ queryKey: ['generator'] }); toast.ok(`${p.code}: colours set`); }
    catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  return (
    <tr>
      <td><TeamCell p={p} /></td>
      <td>
        <span className="flex items-center gap-3">
          {[1, 2, 3].map((v) => <span key={v} title={`V${v}`} className={cx('h-5 w-16 overflow-hidden rounded-sm', grad?.gradients[v] ? 'checker' : 'border border-dashed border-amber-400')}><span className="block h-full" style={{ background: css(grad?.gradients[v]) }} /></span>)}
          <span className="ml-2 flex items-center gap-1">
            {c.map((x, i) => <input key={i} type="color" value={x} aria-label={`${p.code} colour ${i + 1}`} onChange={(e) => setC(c.map((y, k) => (k === i ? e.target.value : y)))} className="h-7 w-9 cursor-pointer rounded border border-ink-700 bg-transparent" />)}
            <Button size="sm" busy={busy} variant={v1 ? 'ghost' : 'primary'} onClick={() => void make()} title="Makes V1, V2 and V3 from these colours">{v1 ? 'Make again' : 'Make colours'}</Button>
          </span>
        </span>
      </td>
      <td className="text-right"><Link to={`/vmix/generator?team=${p.id}`}><Button size="sm" variant="ghost">Fine-tune</Button></Link></td>
    </tr>
  );
}

// ---------- vMix titles ----------

const KIND: Record<string, string> = { board: 'Boards', lt: 'Lower thirds', bug: 'Bugs & tickers', scene: 'Scenes' };

export function VmixStep() {
  const show = useQuery({ queryKey: ['show'], queryFn: () => api.get<ShowState>('/api/show'), refetchInterval: 5000 });
  if (show.isLoading) return <Loading />;
  const d = show.data, list = (d?.graphics ?? []).filter((x) => x.inputs.length), found = list.filter((x) => x.input).length;
  return (
    <>
      <div className={cx('card flex flex-wrap items-center gap-3 p-4', !d?.vmix.ok && 'border-amber-500/60')}>
        <span className={cx('led', d?.vmix.ok ? 'ok' : 'bad')} />
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-ink-50">{d?.vmix.ok ? `vMix answers: ${found} of ${list.length} titles found` : 'vMix does not answer'}</h3>
          <p className="text-sm text-ink-400">{d?.vmix.ok ? 'Each graphic is found by the name of its input in vMix. A missing one can be made in the GTZIP generator, or its name changed in Show control.' : 'Turn on the Web Controller in vMix (Settings → Web Controller) and check its address here.'}</p>
        </div>
        <Link to="/vmix/settings#paths"><Button size="sm">vMix & files</Button></Link>
        <Link to="/vmix/gtzip"><Button size="sm" variant="ghost">GTZIP generator</Button></Link>
        <Link to="/vmix/show"><Button size="sm" variant="ghost">Show control</Button></Link>
      </div>
      {d?.vmix.ok && Object.entries(KIND).map(([k, label]) => {
        const rows = list.filter((x) => x.kind === k);
        return rows.length > 0 && (
          <section key={k} className="card overflow-x-auto">
            <h3 className="border-b border-ink-800 px-3 py-2 text-sm font-semibold text-ink-200">{label}</h3>
            <table className="tbl min-w-[640px] table-fixed">
              <colgroup><col className="w-[28%]" /><col /><col className="w-40" /></colgroup>
              <tbody>{rows.map((x) => (
                <tr key={x.id}>
                  <td className="font-medium text-ink-100">{x.label}</td>
                  <td className="truncate font-mono text-xs text-ink-400" title={x.inputs.join('\n')}>{x.input ?? x.inputs.join(', ')}</td>
                  <td>{x.input ? <Pill tone="green">{x.fields ? n(x.fields, 'field') : 'Found'}</Pill> : <Pill tone="grey">Not in vMix</Pill>}</td>
                </tr>
              ))}</tbody>
            </table>
          </section>
        );
      })}
    </>
  );
}
