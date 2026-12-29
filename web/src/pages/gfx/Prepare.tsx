// HTML graphics → Prepare: the graphics, the playlists of the show, the files and the outputs. Nothing here changes
// what is on air: that is the Live page.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { closestCenter, DndContext, DragEndEvent, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Icon, Menu, PageHead, Search, Tabs } from '../../components/kit';
import { Button, cx, Empty, ErrorBox, fmtBytes, Loading, Modal, useConfirm, useToast } from '../../components/ui';
import { defaultValues, langValues, newTemplate, uid } from '../../gfx/model';
import type { ChannelDef, GfxTemplate, LangValues, LayerDef, Playlist, PlaylistItem } from '../../gfx/types';
import { GfxFile, outputUrl, useGfx, useGfxActions } from './data';
import { KeyButton, keyName, norm } from './keys';
import { inUse, LangForm, LanguagesSetup, LanguagesTable, languagesOf, OutputsPick } from './languages';
import { GraphicView, NumberField, useGfxFonts, useResolved } from './parts';

type Tab = 'graphics' | 'playlists' | 'languages' | 'files' | 'outputs';

export function GfxPreparePage() {
  useGfxFonts();
  const gfx = useGfx(), nav = useNavigate();
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || 'graphics');
  useEffect(() => { const f = () => { const t = location.hash.slice(1); if (t) setTab(t as Tab); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const go = (t: Tab) => { setTab(t); history.replaceState(null, '', `#${t}`); };
  if (gfx.isLoading) return <Loading />;
  if (gfx.error || !gfx.data) return <ErrorBox error={gfx.error} onRetry={() => void gfx.refetch()} />;
  const d = gfx.data, many = languagesOf(inUse(d.config.channels)).length > 0; // one language: nothing about languages is in the way
  return (
    <div className="space-y-4">
      <PageHead title="HTML graphics · Prepare" sub="Make the graphics and the playlists of the show. What you change here goes on air only when it is taken on the Live page." actions={<Button variant="primary" onClick={() => nav('/gfx/live')}><Icon name="live" size={15} /> Go live</Button>} />
      <Tabs label="Prepare" value={tab === 'languages' && many && !many ? 'outputs' : tab} onChange={go} items={[
        { key: 'graphics', label: 'Graphics', count: d.templates.length },
        { key: 'playlists', label: 'Playlists', count: d.playlists.length },
        ...(many ? [{ key: 'languages' as const, label: 'Languages', count: languagesOf(inUse(d.config.channels)).length + 1 }] : []),
        { key: 'files', label: 'Files', count: d.files.length },
        { key: 'outputs', label: 'Outputs & layers' },
      ]} />
      {tab === 'graphics' && <Library />}
      {tab === 'playlists' && <Playlists />}
      {tab === 'languages' && <LanguagesTable />}
      {tab === 'files' && <Files />}
      {(tab === 'outputs' || (tab === 'languages' && !many)) && <Outputs />}
    </div>
  );
}

// ---------- graphics ----------
function Thumb({ tpl }: { tpl: GfxTemplate }) {
  const values = useMemo(() => defaultValues(tpl), [tpl]);
  const data = useResolved(tpl, values);
  return <GraphicView tpl={tpl} data={data} className="rounded-t-lg" />;
}

function Library() {
  const gfx = useGfx(), nav = useNavigate(), toast = useToast(), { ask, dialog } = useConfirm(), acts = useGfxActions();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const [titles, setTitles] = useState(false);
  const all = gfx.data!.templates;
  const cats = [...new Set(all.map((t) => t.category || 'Other'))].sort();
  const list = all.filter((t) => (!cat || (t.category || 'Other') === cat) && (!q || `${t.name} ${t.category} ${t.notes ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const create = async () => { const t = newTemplate(); await acts.saveTemplate(t); nav(`/gfx/edit/${t.id}`); };
  const dup = async (t: GfxTemplate) => { const r = await api.post<GfxTemplate>(`/api/gfx/templates/${t.id}/duplicate`); await acts.refresh(); toast.ok(`"${r.name}" made.`); };
  const del = async (t: GfxTemplate) => {
    if (!(await ask(`Delete "${t.name}"?`, 'The graphic is deleted for good. On air it stays until it is taken out.', 'Delete'))) return;
    try { await api.del(`/api/gfx/templates/${t.id}`); await acts.refresh(); } catch (e) { toast.error(e); }
  };
  const importFile = async (f: File) => {
    try {
      const j = JSON.parse(await f.text());
      const r = await api.post<{ templates: number; playlists: number }>('/api/gfx/import', { templates: j.templates ?? (j.elements ? [j] : []), playlists: j.playlists ?? [] });
      await acts.refresh(); toast.ok(`${r.templates} graphics and ${r.playlists} playlists added.`);
    } catch (e) { toast.error(e); }
  };
  return (
    <div className="space-y-3">
      {dialog}
      <TitlePicker open={titles} onClose={() => setTitles(false)} />
      <div className="flex flex-wrap items-center gap-2">
        <Search value={q} onChange={setQ} placeholder="Find a graphic" />
        <select className="input !h-8 !w-auto !py-0 text-sm" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="">Every category</option>{cats.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        <div className="ml-auto flex gap-2">
          <input ref={file} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
          <Menu label="More" items={[
            { label: 'Import a package (.json)…', onClick: () => file.current?.click() },
            { label: 'Export every graphic and playlist', href: '/api/gfx/export' },
            { label: 'Add the starter graphics again', onClick: () => void api.post<{ added: number }>('/api/gfx/starters').then((r) => { void acts.refresh(); toast.ok(r.added ? `${r.added} added.` : 'They are all there.'); }) },
          ]} />
          <Button onClick={() => setTitles(true)}>From a GT title…</Button>
          <Button variant="primary" onClick={() => void create()}><Icon name="plus" size={15} /> New graphic</Button>
        </div>
      </div>
      {!list.length ? <Empty title={all.length ? 'Nothing matches' : 'No graphics yet'} action={<Button onClick={() => void create()}>New graphic</Button>} /> : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
          {list.map((t) => (
            <div key={t.id} className="card group overflow-hidden">
              <button className="block w-full" onClick={() => nav(`/gfx/edit/${t.id}`)} aria-label={`Edit ${t.name}`}><Thumb tpl={t} /></button>
              <div className="flex items-start gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-ink-50">{t.name}</div>
                  <div className="truncate text-xs text-ink-500">{t.category || 'Other'} · layer {t.layer}{t.duration ? ` · ${t.duration} s` : ''}{t.fields.length ? ` · ${t.fields.length} values` : ''}{t.sources.length ? ' · live data' : ''}</div>
                </div>
                <Menu items={[
                  { label: 'Edit', onClick: () => nav(`/gfx/edit/${t.id}`) },
                  { label: 'Duplicate', onClick: () => void dup(t) },
                  { label: 'Try on air (program)', onClick: () => void acts.take({ templateId: t.id }).then(() => toast.ok('On air. Take it out on the Live page.')).catch(toast.error) },
                  { label: 'Delete', danger: true, onClick: () => void del(t) },
                ]} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The titles of the GTZIP editor: one click makes the same graphic here. */
function TitlePicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate(), toast = useToast(), acts = useGfxActions(), qc = useQueryClient();
  const q = useQuery({ queryKey: ['gtzip'], queryFn: () => api.get<{ templates: { id: string; name: string; scene?: string | null }[] }>('/api/gtzip'), enabled: open });
  const [find, setFind] = useState(''), [busy, setBusy] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const use = async (id: string) => {
    setBusy(id);
    try {
      const r = await api.post<{ template: GfxTemplate; data: string; notes: string[] }>('/api/gfx/from-title', { template: id });
      await acts.refresh();
      toast.ok(r.data ? `Made, with the data of ${r.data} connected.` : 'Made. Its texts are filled in by the operator, or connect them to data.');
      nav(`/gfx/edit/${r.template.id}`);
    } catch (e) { toast.error(e); } finally { setBusy(''); }
  };
  const upload = async (f: File) => { setBusy('file'); try { const t = await api.upload<{ id: string }>('/api/gtzip/templates', f); void qc.invalidateQueries({ queryKey: ['gtzip'] }); await use(t.id); } catch (e) { toast.error(e); setBusy(''); } };
  const list = (q.data?.templates ?? []).filter((t) => t.name.toLowerCase().includes(find.toLowerCase()));
  return (
    <Modal open={open} onClose={onClose} title="A graphic from a GT title" wide>
      <div className="space-y-3">
        <p className="text-sm text-ink-400">Its layers, texts and animations come along. The title itself stays as it is, in the GTZIP editor and in vMix.</p>
        <div className="flex items-center gap-2"><Search value={find} onChange={setFind} placeholder="Find a title" />
          <input ref={file} type="file" hidden accept=".gtzip" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
          <Button className="ml-auto" busy={busy === 'file'} onClick={() => file.current?.click()}>From a .gtzip file…</Button></div>
        {q.isLoading ? <Loading /> : <div className="grid max-h-[55vh] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
          {list.map((t) => <button key={t.id} disabled={!!busy} onClick={() => void use(t.id)} className="overflow-hidden rounded-md border border-ink-800 bg-ink-850 text-left hover:border-accent-500 disabled:opacity-50">
            <span className="block aspect-video bg-ink-950"><img src={`/api/gtzip/templates/${t.id}/thumbnail`} alt="" className="h-full w-full object-contain" onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden'; }} /></span>
            <span className="block truncate px-2 py-1.5 text-xs font-medium text-ink-100">{busy === t.id ? 'Opening…' : t.name}</span>
          </button>)}
          {!list.length && <p className="col-span-full py-6 text-center text-sm text-ink-500">{find ? 'No title has this name.' : 'No titles in the GTZIP editor yet. Pick a .gtzip file above.'}</p>}
        </div>}
      </div>
    </Modal>
  );
}

// ---------- playlists ----------
function Playlists() {
  const gfx = useGfx(), acts = useGfxActions(), toast = useToast(), { ask, dialog } = useConfirm();
  const pls = gfx.data!.playlists, tpls = gfx.data!.templates;
  const [pid, setPid] = useState(() => localStorage.getItem('gfx-pl') ?? '');
  const pl = pls.find((p) => p.id === pid) ?? pls[0];
  const [itemId, setItemId] = useState<string>('');
  const item = pl?.items.find((i) => i.id === itemId) ?? null;
  const [adding, setAdding] = useState(false);
  const pick = (id: string) => { setPid(id); localStorage.setItem('gfx-pl', id); setItemId(''); };
  const save = (p: Playlist) => acts.savePlaylist(p).catch(toast.error);
  const create = async () => { const p: Playlist = { id: uid('p'), name: `Playlist ${pls.length + 1}`, items: [], mode: 'manual', loop: false }; await save(p); pick(p.id); };
  const del = async () => { if (pl && (await ask(`Delete "${pl.name}"?`, 'The playlist and its items are deleted. On air stays as it is.', 'Delete'))) { await api.del(`/api/gfx/playlists/${pl.id}`); await acts.refresh(); pick(''); } };
  const setItem = (p: Partial<PlaylistItem>) => pl && item && void save({ ...pl, items: pl.items.map((i) => (i.id === item.id ? { ...i, ...p } : i)) });
  /** The item takes the key; another item of this playlist that had it is left without one. (Over a Live command an item's key wins.) */
  const setKey = (k: string) => {
    if (!pl || !item) return;
    const had = k ? pl.items.find((i) => i.id !== item.id && norm(i.hotkey) === k) : undefined;
    void save({ ...pl, items: pl.items.map((i) => (i.id === item.id ? { ...i, hotkey: k || undefined } : i === had ? { ...i, hotkey: undefined } : i)) });
    if (had) toast.ok(`${keyName(k)} was “${had.name}”, which has no key now.`);
  };
  const addItem = (t: GfxTemplate) => {
    if (!pl) return;
    const it: PlaylistItem = { id: uid('i'), templateId: t.id, name: t.name, values: defaultValues(t), layer: null, duration: null };
    const at = item ? pl.items.findIndex((i) => i.id === item.id) + 1 : pl.items.length;
    void save({ ...pl, items: [...pl.items.slice(0, at), it, ...pl.items.slice(at)] });
    setItemId(it.id); setAdding(false);
  };
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = (e: DragEndEvent) => {
    if (!pl || !e.over || e.active.id === e.over.id) return;
    const a = pl.items.findIndex((i) => i.id === e.active.id), b = pl.items.findIndex((i) => i.id === e.over!.id);
    void save({ ...pl, items: arrayMove(pl.items, a, b) });
  };
  const tplOf = (id: string) => tpls.find((t) => t.id === id);

  return (
    <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_380px]">
      {dialog}
      <div className="space-y-1">
        {pls.map((p) => <button key={p.id} onClick={() => pick(p.id)} className={cx('flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm', p.id === pl?.id ? 'bg-accent-500/15 text-accent-200' : 'text-ink-200 hover:bg-ink-800')}><Icon name="layers" size={15} /><span className="min-w-0 flex-1 truncate">{p.name}</span><span className="text-xs text-ink-500">{p.items.length}</span></button>)}
        <Button size="sm" variant="ghost" className="w-full justify-start" onClick={() => void create()}><Icon name="plus" size={14} /> New playlist</Button>
      </div>

      {!pl ? <Empty title="No playlist yet" action={<Button onClick={() => void create()}>New playlist</Button>}>A playlist is the run of graphics of a show, in order: on air, Space takes the next one.</Empty> : (
        <div className="card min-w-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-ink-800 p-3">
            <input key={pl.id} className="input !h-8 !w-56 !py-0 font-semibold" defaultValue={pl.name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== pl.name) void save({ ...pl, name: v }); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} aria-label="Playlist name" />
            <select className="input !h-8 !w-auto !py-0 text-sm" value={pl.mode} onChange={(e) => void save({ ...pl, mode: e.target.value as Playlist['mode'] })} aria-label="Mode">
              <option value="manual">By hand: the operator takes each</option>
              <option value="auto">Automatic: each after the one before</option>
            </select>
            <label className="flex items-center gap-1.5 text-sm text-ink-300"><input type="checkbox" checked={pl.loop} onChange={(e) => void save({ ...pl, loop: e.target.checked })} /> Start again at the end</label>
            <div className="ml-auto flex gap-2">
              <Menu items={[{ label: 'Duplicate', onClick: () => void api.post<Playlist>(`/api/gfx/playlists/${pl.id}/duplicate`).then((r) => { void acts.refresh(); pick(r.id); }) }, { label: 'Delete', danger: true, onClick: () => void del() }]} />
              <Button size="sm" variant="primary" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> Add graphic</Button>
            </div>
          </div>
          {pl.mode === 'auto' && <p className="border-b border-ink-800 bg-accent-500/10 px-3 py-2 text-xs text-accent-200">Automatic: each item stays for its time (set on the right, or the graphic's own), then the next one comes in by itself. An item without a time stays until taken out.</p>}
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={pl.items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
              <ul className="divide-y divide-ink-800">
                {pl.items.map((it, n) => <SortItem key={it.id} it={it} n={n + 1} tpl={tplOf(it.templateId)} on={it.id === item?.id} onClick={() => setItemId(it.id)} onRemove={() => void save({ ...pl, items: pl.items.filter((x) => x.id !== it.id) })} onCopy={() => { const c = { ...structuredClone(it), id: uid('i'), name: `${it.name} copy`, hotkey: undefined }; void save({ ...pl, items: [...pl.items.slice(0, n + 1), c, ...pl.items.slice(n + 1)] }); setItemId(c.id); }} />)}
              </ul>
            </SortableContext>
          </DndContext>
          {!pl.items.length && <p className="p-6 text-center text-sm text-ink-500">Empty. Add graphics: each item keeps its own values, so one name strap can be in it ten times with ten names.</p>}
        </div>
      )}

      <div>{item && pl ? <ItemPanel key={item.id} item={item} first={pl.items[0].id === item.id} onKey={setKey} tpl={tplOf(item.templateId)} onChange={setItem} /> : <div className="card p-4 text-sm text-ink-500">Pick an item to fill in its values, its layer, its time and its key.</div>}</div>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add a graphic" wide>
        <div className="grid max-h-[60vh] grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3 overflow-y-auto">
          {tpls.map((t) => <button key={t.id} onClick={() => addItem(t)} className="card overflow-hidden text-left hover:border-accent-500"><Thumb tpl={t} /><div className="truncate p-2 text-sm text-ink-100">{t.name}<span className="block text-xs text-ink-500">{t.category}</span></div></button>)}
        </div>
      </Modal>
    </div>
  );
}

function SortItem({ it, n, tpl, on, onClick, onRemove, onCopy }: { it: PlaylistItem; n: number; tpl?: GfxTemplate; on: boolean; onClick: () => void; onRemove: () => void; onCopy: () => void }) {
  const s = useSortable({ id: it.id });
  return (
    <li ref={s.setNodeRef} style={{ transform: CSS.Transform.toString(s.transform), transition: s.transition }} className={cx('flex items-center gap-2 px-2 py-2 text-sm', on ? 'bg-accent-500/10' : 'hover:bg-ink-850', s.isDragging && 'relative z-10 bg-ink-800')}>
      <span {...s.attributes} {...s.listeners} className="cursor-grab px-1 text-ink-600" aria-label="Drag to move">⋮⋮</span>
      <span className="w-6 text-right text-xs tabular-nums text-ink-500">{n}</span>
      <span className="h-6 w-1 rounded-full" style={{ background: it.color || 'transparent' }} />
      {it.together && n > 1 && <span className="text-ink-500" title="On air together with the item above">↳</span>}
      <button className="min-w-0 flex-1 text-left" onClick={onClick}>
        <span className="block truncate font-medium text-ink-100">{it.name || tpl?.name}</span>
        <span className="block truncate text-xs text-ink-500">{tpl ? tpl.name : <span className="text-red-300">graphic deleted</span>} · layer {it.layer ?? tpl?.layer}{(it.duration ?? tpl?.duration) ? ` · ${it.duration ?? tpl?.duration} s` : ''}{it.outputs?.length ? ` · only ${it.outputs.join(', ')}` : ''}</span>
      </button>
      {it.hotkey && <kbd className="rounded border border-ink-700 bg-ink-850 px-1.5 text-[11px] text-ink-300">{keyName(it.hotkey)}</kbd>}
      <Menu items={[{ label: 'Duplicate', onClick: onCopy }, { label: 'Remove from the playlist', danger: true, onClick: onRemove }]} />
    </li>
  );
}

const COLOURS = ['', '#ef4444', '#f59e0b', '#10b981', '#0ea5e9', '#8b5cf6', '#ec4899'];
function ItemPanel({ item, tpl, first, onKey, onChange }: { item: PlaylistItem; first: boolean; onKey: (k: string) => void; tpl?: GfxTemplate; onChange: (p: Partial<PlaylistItem>) => void }) {
  const gfx = useGfx();
  const [vals, setVals] = useState(item.values);
  const [lang, setLangs] = useState<LangValues>(item.lang ?? {});
  const [tab, setTab] = useState('');
  const timer = useRef<number>(0);
  const data = useResolved(tpl, tpl ? langValues(tpl, vals, lang[tab], tab) : vals);
  const setV = (v: Record<string, string>, l: LangValues) => { setVals(v); setLangs(l); clearTimeout(timer.current); timer.current = window.setTimeout(() => onChange({ values: v, lang: l }), 400); };
  if (!tpl) return <div className="card p-4 text-sm text-red-300">The graphic of this item was deleted. Remove the item.</div>;
  return (
    <div className="card sticky top-16 space-y-3 p-3">
      <GraphicView tpl={tpl} data={data} className="rounded-md" />
      <input className="input font-medium" defaultValue={item.name} onBlur={(e) => e.target.value !== item.name && onChange({ name: e.target.value })} aria-label="Item name" />
      <LangForm fields={tpl.fields} values={vals} lang={lang} onChange={setV} tab={tab} setTab={setTab} />
      <div className="grid grid-cols-3 gap-2 border-t border-ink-800 pt-3">
        <label><span className="label">Layer</span><select className="input !h-8 !py-0" value={item.layer ?? ''} onChange={(e) => onChange({ layer: e.target.value ? Number(e.target.value) : null })}><option value="">{tpl.layer} · own</option>{gfx.data!.config.layers.map((l) => <option key={l.id} value={l.id}>{l.id} · {l.name}</option>)}</select></label>
        <label><span className="label">Seconds</span><input className="input !h-8 !py-0" inputMode="numeric" placeholder={tpl.duration ? String(tpl.duration) : 'stays'} value={item.duration ?? ''} onChange={(e) => onChange({ duration: e.target.value.trim() === '' ? null : Math.max(0, Number(e.target.value) || 0) })} /></label>
        <div><span className="label">Key</span><KeyButton value={norm(item.hotkey)} label={item.name} onKey={onKey} /></div>
      </div>
      {inUse(gfx.data!.config.channels).length > 1 && <div className="flex items-start gap-2"><span className="label !mb-0 mt-1">Outputs</span><OutputsPick value={item.outputs} onChange={(outputs) => onChange({ outputs })} /></div>}
      {languagesOf(inUse(gfx.data!.config.channels)).length > 0 && <label className="flex items-center gap-2 text-sm text-ink-300"><input type="checkbox" checked={!!item.ownOnly} onChange={(e) => onChange({ ownOnly: e.target.checked })} /> A language without its own text does not show it</label>}
      {!first && <label className="flex items-center gap-2 text-sm text-ink-300"><input type="checkbox" checked={!!item.together} onChange={(e) => onChange({ together: e.target.checked })} /> On air together with the item above</label>}
      <div className="flex items-center gap-1.5"><span className="label !mb-0 mr-1">Colour</span>{COLOURS.map((c) => <button key={c} onClick={() => onChange({ color: c || undefined })} className={cx('h-5 w-5 rounded-full border', (item.color ?? '') === c ? 'border-white' : 'border-ink-700')} style={{ background: c || 'transparent' }} aria-label={c || 'No colour'} />)}</div>
    </div>
  );
}

// ---------- files ----------
function Files() {
  const gfx = useGfx(), acts = useGfxActions(), toast = useToast(), { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false), [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const upload = async (files: FileList | File[]) => {
    setBusy(true);
    try { for (const f of Array.from(files)) await api.upload('/api/gfx/files', f); await acts.refresh(); toast.ok('Uploaded.'); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const del = async (f: GfxFile) => { if (await ask(`Delete ${f.name}?`, 'A graphic that uses it shows nothing in its place.', 'Delete')) { await api.del(`/api/gfx/files/${encodeURIComponent(f.name)}`); await acts.refresh(); } };
  const files = gfx.data!.files;
  return (
    <div className="space-y-3">
      {dialog}
      <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void upload(e.dataTransfer.files); }}
        className={cx('flex flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center text-sm', over ? 'border-accent-500 bg-accent-500/10' : 'border-ink-700 text-ink-400')}>
        <span>Drop pictures (PNG, SVG, WebP), videos (WebM with transparency, MP4) or fonts (WOFF2, TTF, OTF) here.</span>
        <input ref={input} type="file" multiple className="hidden" onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = ''; }} />
        <Button size="sm" busy={busy} onClick={() => input.current?.click()}>Choose files</Button>
        <span className="text-xs text-ink-500">A font is used by its file name. Team flags, emblems and photos need no upload: they come from Teams & crews.</span>
      </div>
      {files.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
          {files.map((f) => (
            <div key={f.name} className="card overflow-hidden">
              <div className="checker grid aspect-video place-items-center overflow-hidden">
                {f.kind === 'image' ? <img src={f.url} alt="" className="max-h-full max-w-full object-contain" /> : f.kind === 'video' ? <video src={f.url} muted loop autoPlay playsInline className="max-h-full max-w-full" /> : <span className="text-2xl text-ink-200" style={{ fontFamily: f.name.replace(/\.[^.]+$/, '') }}>Aa Ąę 123</span>}
              </div>
              <div className="flex items-center gap-1 p-2">
                <div className="min-w-0 flex-1"><div className="truncate text-xs text-ink-100" title={f.name}>{f.name}</div><div className="text-[11px] text-ink-500">{f.kind} · {fmtBytes(f.size)}</div></div>
                <button className="rounded px-1.5 text-xs text-ink-500 hover:bg-ink-800 hover:text-red-300" onClick={() => void del(f)} aria-label={`Delete ${f.name}`}>✕</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- outputs ----------
function Outputs() {
  const gfx = useGfx(), acts = useGfxActions(), toast = useToast();
  const cfg = gfx.data!.config;
  const [busy, setBusy] = useState('');
  const put = async (p: Partial<typeof cfg>) => { try { await api.put('/api/gfx/config', p); await acts.refresh(); } catch (e) { toast.error(e); await acts.refresh(); } };
  const vmix = async (channel: string) => {
    setBusy(channel);
    try { const r = await api.post<{ added: boolean; input: string }>('/api/gfx/vmix', { channel, base: location.origin }); toast.ok(r.added ? `vMix has a new Browser input "${r.input}". Put it on an overlay channel.` : `"${r.input}" in vMix now shows this output.`); }
    catch (e) { toast.error(e); } finally { setBusy(''); }
  };
  const copy = (t: string) => { void navigator.clipboard?.writeText(t); toast.ok('Address copied.'); };
  const setCh = (id: string, p: Partial<ChannelDef>) => void put({ channels: cfg.channels.map((c) => (c.id === id ? { ...c, ...p } : c)) });
  const other = () => { let n = 2; while (cfg.channels.some((c) => c.id === `out${n}`)) n++; void put({ channels: [...cfg.channels, { id: `out${n}`, name: `Output ${n}`, lang: '', width: 1920, height: 1080 }] }); };
  return (
    <div className="space-y-4">
    <LanguagesSetup />
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="card space-y-3 p-4">
        <h2 className="font-semibold text-ink-50">Outputs</h2>
        <p className="text-sm text-ink-400">A web address with a transparent background, 1920 × 1080. In vMix it is a Browser input on an overlay.{cfg.channels.length > 1 && ' Each language has its own address, for the stream of that language.'}</p>
        {inUse(cfg.channels).map((c) => (
          <div key={c.id} className="space-y-2 rounded-lg border border-ink-800 bg-ink-850 p-3">
            <div className="flex items-center gap-2">
              <input key={c.name} className="input !h-8 !w-32 !py-0 font-semibold" defaultValue={c.name} aria-label={`Name of output ${c.id}`} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) setCh(c.id, { name: v }); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
              <span className="text-xs text-ink-500">{c.lang ? 'own texts' : 'main texts'}</span>
            </div>
            <div className="flex gap-2">
              <input readOnly className="input !h-8 min-w-0 !py-0 font-mono text-xs" value={outputUrl(c.id)} onFocus={(e) => e.target.select()} aria-label={`Address of ${c.name}`} />
              <Button size="sm" onClick={() => copy(outputUrl(c.id))}>Copy</Button>
              <Button size="sm" onClick={() => window.open(outputUrl(c.id, '&bg=checker&debug=1'), '_blank')}>Open</Button>
              <Button size="sm" className="shrink-0 whitespace-nowrap" busy={busy === c.id} onClick={() => void vmix(c.id)}>Add to vMix</Button>
            </div>
            <label className="flex items-center gap-2 text-xs text-ink-500"><span className="shrink-0">vMix of this output</span><input key={c.vmix} className="input !h-7 min-w-0 !py-0 font-mono text-xs" defaultValue={c.vmix ?? ''} placeholder="the one in Settings; another computer: http://192.168.1.21:8088" onBlur={(e) => { const v = e.target.value.trim(); if (v !== (c.vmix ?? '')) setCh(c.id, { vmix: v }); }} /></label>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" onClick={other}>+ Output with the main texts</Button>
        </div>
        <label className="block border-t border-ink-800 pt-3"><span className="label">Name of the vMix input (a language adds its own ending)</span><input className="input !h-8 !py-0" defaultValue={cfg.vmixInput} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== cfg.vmixInput && void put({ vmixInput: e.target.value.trim() })} /></label>
        <p className="text-xs text-ink-500">Preview with the cued graphic: <code>?ch=preview</code>, or <code>?ch=preview-esp</code> for a language. Companion keys: GET <code>/api/gfx/do?a=take</code> · <code>next</code> · <code>prev</code> · <code>clear</code> · <code>clear:esp</code> · <code>to:esp</code> (the next key only there) · <code>hide:esp</code> · <code>show:all</code> · <code>only:esp</code> · <code>out:7</code> · <code>out:7:esp</code> · <code>toggle:3</code> · <code>in:Ticker</code> · <code>playlist:Show</code>.</p>
      </div>
      <div className="card space-y-3 p-4">
        <h2 className="font-semibold text-ink-50">Layers</h2>
        <p className="text-sm text-ink-400">All layers can be on air at once, higher numbers in front. On one layer there is one graphic at a time: a new one takes the earlier one out. ⚙ opens the settings of a layer.</p>
        <LayersEditor key={JSON.stringify(cfg.layers)} layers={cfg.layers} onSave={(layers) => void put({ layers })} />
        <label className="flex items-center gap-2 border-t border-ink-800 pt-3 text-sm text-ink-200"><input type="checkbox" checked={cfg.autoNext} onChange={(e) => void put({ autoNext: e.target.checked })} /> After a take, the next item of the playlist is ready (cued)</label>
      </div>
    </div>
    </div>
  );
}

/** What is set on a layer, in a few words. */
const layerNotes = (l: LayerDef) => [l.outputs?.length && `only ${l.outputs.join(', ')}`, l.keep && 'stays on ALL OUT', l.takesOut?.length && `takes out ${l.takesOut.join(', ')}`, l.duration && `${l.duration} s`, (l.x || l.y || (l.scale ?? 100) !== 100 || (l.opacity ?? 100) !== 100) && 'moved'].filter(Boolean).join(' · ');
function LayersEditor({ layers, onSave }: { layers: LayerDef[]; onSave: (l: LayerDef[]) => void }) {
  const [rows, setRows] = useState(layers);
  const [open, setOpen] = useState(-1);
  const dirty = JSON.stringify(rows) !== JSON.stringify(layers);
  const ok = rows.length > 0 && new Set(rows.map((r) => r.id)).size === rows.length && rows.every((r) => r.id >= 1 && r.id <= 999);
  const set = (i: number, p: Partial<LayerDef>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div className="space-y-1.5">
      {rows.map((r, i) => (
        <div key={i} className={cx('rounded-lg', open === i && 'border border-ink-700 bg-ink-850 p-2')}>
          <div className="flex items-center gap-2">
            <input className="input !h-8 !w-14 !px-2 !py-0 text-right tabular-nums" inputMode="numeric" value={r.id || ''} onChange={(e) => set(i, { id: Number(e.target.value.replace(/\D/g, '')) || 0 })} aria-label="Layer number" />
            <input className="input !h-8 !w-44 shrink-0 !py-0" value={r.name} maxLength={40} onChange={(e) => set(i, { name: e.target.value })} aria-label="Layer name" />
            <span className="min-w-0 flex-1 truncate text-xs text-ink-500" title={layerNotes(r)}>{layerNotes(r)}</span>
            <button className={cx('px-1.5', open === i ? 'text-accent-300' : 'text-ink-400 hover:text-ink-100')} onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i} aria-label={`Settings of layer ${r.id}`}>⚙</button>
            <button className="px-1 text-ink-500 hover:text-red-300" onClick={() => { setRows(rows.filter((_, j) => j !== i)); setOpen(-1); }} aria-label={`Remove layer ${r.id}`}>✕</button>
          </div>
          {open === i && (
            <div className="mt-2 space-y-2.5 text-sm text-ink-300">
              <div className="flex items-start gap-2"><span className="label !mb-0 mt-1 w-24 shrink-0">Shown on</span><OutputsPick value={r.outputs} onChange={(outputs) => set(i, { outputs })} /></div>
              <div className="flex items-start gap-2"><span className="label !mb-0 mt-1 w-24 shrink-0">Takes out</span>
                <span className="flex flex-wrap gap-1">{rows.filter((x) => x.id !== r.id).map((x) => { const on = !!r.takesOut?.includes(x.id); return <button type="button" key={x.id} title={x.name} aria-pressed={on} className={cx('h-6 min-w-6 rounded border px-1 text-[11px] font-bold', on ? 'border-red-500/70 bg-red-500/20 text-red-300' : 'border-ink-700 text-ink-500 hover:text-ink-200')} onClick={() => set(i, { takesOut: on ? r.takesOut!.filter((y) => y !== x.id) : [...(r.takesOut ?? []), x.id] })}>{x.id}</button>; })}</span>
              </div>
              <div className="flex items-center gap-2"><span className="label !mb-0 w-24 shrink-0">Goes out after</span><NumberField className="w-24" suffix="s" min={0} max={86400} value={r.duration ?? 0} onChange={(v) => set(i, { duration: v || undefined })} /><span className="text-xs text-ink-500">0 = stays (a time set in the graphic wins)</span></div>
              <div className="flex items-center gap-2"><span className="label !mb-0 w-24 shrink-0">Replacing</span><select className="input !h-8 !w-auto !py-0" value={r.replace ?? ''} onChange={(e) => set(i, { replace: (e.target.value || undefined) as LayerDef['replace'] })}><option value="">As the graphic says</option><option value="sequential">Old one out, then the new in</option><option value="overlap">Both at once</option></select></div>
              <div className="flex flex-wrap items-center gap-2"><span className="label !mb-0 w-24 shrink-0">Whole layer</span>
                <NumberField className="w-24" suffix="px x" title="Moved to the right" value={r.x ?? 0} min={-8192} max={8192} onChange={(v) => set(i, { x: v })} /><NumberField className="w-24" suffix="px y" title="Moved down" value={r.y ?? 0} min={-8192} max={8192} onChange={(v) => set(i, { y: v })} />
                <NumberField className="w-24" suffix="% size" title="Size, from the middle of the picture" value={r.scale ?? 100} min={5} max={400} onChange={(v) => set(i, { scale: v })} /><NumberField className="w-24" suffix="% vis" title="Opacity" value={r.opacity ?? 100} min={0} max={100} onChange={(v) => set(i, { opacity: v })} />
              </div>
              <label className="flex items-center gap-2"><input type="checkbox" checked={!!r.keep} onChange={(e) => set(i, { keep: e.target.checked || undefined })} /> Stays on air when ALL OUT is pressed (clock, logo)</label>
            </div>
          )}
        </div>
      ))}
      <div className="flex items-center gap-2 pt-1">
        <Button size="sm" variant="ghost" disabled={rows.length >= 40} onClick={() => setRows([...rows, { id: Math.max(0, ...rows.map((r) => r.id)) + 1, name: 'Layer' }])}><Icon name="plus" size={14} /> Layer</Button>
        {dirty && <Button size="sm" variant="primary" disabled={!ok} onClick={() => onSave([...rows].sort((a, b) => a.id - b.id))}>Save layers</Button>}
        {dirty && !ok && <span className="text-xs text-amber-300">Each layer needs its own number, 1 to 999.</span>}
      </div>
    </div>
  );
}
