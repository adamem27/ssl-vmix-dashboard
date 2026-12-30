// What the picked element shows. Text is typed here; data is picked as in vMix: the table, the row, the column.
import { useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import { Button, cx, Modal, useToast } from '../../components/ui';
import { bindCell, bindFixed, bindRow, bindValue, type Cell, freeName, pickField, type Prop, readBound } from '../../gfx/bind';
import { newElement, uid } from '../../gfx/model';
import type { GfxElement, GfxSource, GfxTemplate } from '../../gfx/types';
import { type SheetInfo, useGfx, useGfxActions, useGfxData } from './data';
import { NumberField, useResolved } from './parts';

type Change = (f: (t: GfxTemplate) => GfxTemplate, key?: string) => void;
const isPic = (s: SheetInfo | undefined, c: string) => /flag|emblem|photo|picture|logo|background|image/i.test(c) || !!s?.sample.some((r) => /\.(png|jpe?g|webp|svg|gif)$/i.test(r[c] ?? ''));

const SELECT = 'input !h-8 !py-0 text-xs';
/** The tables: the live race first, then the rest. */
export function SheetSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const names = (useGfxData().data?.sheets ?? []).map((s) => s.name), race = names.filter((n) => n.startsWith('Tracking ')), rest = names.filter((n) => !race.includes(n));
  return (
    <select className={SELECT} aria-label="Table" value={value} onChange={(e) => onChange(e.target.value)}>
      {!names.includes(value) && <option value={value}>{value || 'Pick a table…'}</option>}
      {race.length > 0 && <optgroup label="The race, live">{race.map((n) => <option key={n} value={n}>{n}</option>)}</optgroup>}
      <optgroup label="Dashboard">{rest.map((n) => <option key={n} value={n}>{n}</option>)}</optgroup>
    </select>
  );
}

/** Which rows: "the operator picks", or a value typed here. */
function Where({ t, sheet, where, is, onChange, none }: { t: GfxTemplate; sheet: SheetInfo | undefined; where: string; is: string; none: string; onChange: (f: (t: GfxTemplate) => { t: GfxTemplate; where: string; is: string }) => void }) {
  const picked = /^\{\{\s*([\w-]+)\s*\}\}$/.exec(is), field = picked ? t.fields.find((f) => f.key === picked[1]) : undefined;
  const sample = (c: string) => sheet?.sample[0]?.[c] ?? '';
  return (
    <div className="space-y-1.5">
      <select className={SELECT} aria-label="Which rows" value={where} onChange={(e) => { const c = e.target.value; onChange((x) => c ? { ...pickField(x, sheet?.name ?? '', c, sample(c)), where: c } : { t: x, where: '', is: '' }); }}>
        <option value="">{none}</option>
        {(sheet?.columns ?? []).map((c) => <option key={c} value={c}>where {c} is…</option>)}
      </select>
      {where && <div className="flex gap-1.5">
        <select className={cx(SELECT, 'min-w-0 flex-1')} aria-label="Picked by" value={field ? 'live' : 'fixed'} onChange={(e) => onChange((x) => e.target.value === 'live' ? { ...pickField(x, sheet?.name ?? '', where, sample(where)), where } : { t: x, where, is: field?.default ?? sample(where) })}>
          <option value="live">picked on Live</option><option value="fixed">always</option>
        </select>
        {!field && <input className={cx(SELECT, 'min-w-0 flex-1')} aria-label="Value" value={is} list="gfx-where" onChange={(e) => { const v = e.target.value; onChange((x) => ({ t: x, where, is: v })); }} />}
        {!field && <datalist id="gfx-where">{[...new Set((sheet?.sample ?? []).map((r) => r[where]).filter(Boolean))].map((v) => <option key={v} value={v} />)}</datalist>}
      </div>}
    </div>
  );
}

const L = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="grid grid-cols-[64px_minmax(0,1fr)] items-start gap-2"><span className="pt-2 text-xs text-ink-400">{label}</span><div className="min-w-0">{children}</div></div>;

export function ContentBox({ tpl, e, list, values, onChange, textRef, raw }: { tpl: GfxTemplate; e: GfxElement; list: GfxElement | null; values: Record<string, string>; onChange: Change; textRef?: React.Ref<HTMLTextAreaElement>; raw: React.ReactNode }) {
  const prop: Prop = e.type === 'image' || e.type === 'video' ? 'src' : 'text';
  const pic = prop === 'src';
  const b = readBound(tpl, e, prop, list);
  const gfx = useGfx(), acts = useGfxActions(), toast = useToast(), cat = useGfxData();
  const sheets = cat.data?.sheets ?? [];
  const [mix, setMix] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const data = useResolved(tpl, values);
  const isData = b.kind === 'data' || b.kind === 'row';
  // the text itself, wherever it is kept
  const text = b.kind === 'value' ? b.field.default : b.kind === 'fixed' ? b.text : '';
  const setText = (v: string) => onChange((t) => {
    const x = readBound(t, e, prop, list);
    return x.kind === 'value' ? { ...t, fields: t.fields.map((f) => f.key === x.field.key ? { ...f, default: v, ...(f.type === 'text' && v.includes('\n') ? { type: 'longtext' as const } : {}) } : f) } : bindFixed(t, e, prop, v);
  }, `${e.id}.content`);
  const upload = async (f: File) => { try { const r = await api.upload<{ name: string }>('/api/gfx/files', f); await acts.refresh(); setText(r.name); } catch (x) { toast.error(x); } };

  const listSrc = list ? tpl.sources.find((s) => s.key === (list.source ?? '').replace(/[{}\s]/g, '')) : undefined;
  const rowSheet = sheets.find((s) => s.name === listSrc?.sheet);
  const src: GfxSource | undefined = b.kind === 'data' ? b.source : undefined;
  const sheet = sheets.find((s) => s.name === src?.sheet);
  const cell = (c: Partial<Cell>): Cell => ({ sheet: src?.sheet ?? '', column: b.kind === 'data' ? b.column : '', where: src?.column || undefined, is: src?.value || undefined, row: src?.row, ...c });
  const firstCol = (s: SheetInfo | undefined, want?: string) => (want && s?.columns.includes(want) ? want : (pic ? s?.columns.find((c) => /^flag( big)?$/i.test(c)) : undefined) ?? s?.columns.find((c) => isPic(s, c) === pic) ?? s?.columns[0] ?? '');
  const toData = () => {
    if (list && listSrc) return onChange((t) => bindRow(t, e, prop, firstCol(rowSheet)));
    // the row the graphic already uses, so the second text needs only its column
    const had = tpl.sources.find((s) => s.kind === 'sheet' && !s.many && sheets.some((x) => x.name === s.sheet));
    const s = sheets.find((x) => x.name === had?.sheet) ?? sheets.find((x) => x.name === 'Teams') ?? sheets[0];
    if (!s) return toast.info('No data in the dashboard yet.');
    onChange((t) => {
      if (had) return bindCell(t, e, prop, { sheet: s.name, column: firstCol(s), where: had.column || undefined, is: had.value || undefined, row: had.row });
      if (s.name === 'Teams' && s.columns.includes('Code')) { const p = pickField(t, 'Teams', 'Code', s.sample[0]?.Code ?? ''); return bindCell(p.t, e, prop, { sheet: 'Teams', column: firstCol(s, pic ? 'Flag big' : 'Name'), where: 'Code', is: p.is }); }
      return bindCell(t, e, prop, { sheet: s.name, column: firstCol(s) });
    });
  };
  const now = src ? String((data[src.key] as Record<string, unknown> | undefined)?.[b.kind === 'data' ? b.column : ''] ?? '') : '';
  const title = src?.kind === 'title';

  if (b.kind === 'mixed' || mix) return (
    <div className="space-y-2">{raw}
      {b.kind !== 'mixed' ? <button className="text-xs text-accent-300 hover:underline" onClick={() => setMix(false)}>Done</button>
        : <button className="text-xs text-accent-300 hover:underline" onClick={() => { setMix(false); onChange((t) => bindFixed(t, e, prop, '')); }}>Start again with plain {pic ? 'picture' : 'text'}</button>}
    </div>
  );
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-0.5 rounded-md bg-ink-800 p-0.5" role="radiogroup" aria-label="What it shows">
        {([[false, pic ? 'Picture' : 'Text'], [true, 'Data']] as const).map(([v, l]) => <button key={l} role="radio" aria-checked={isData === v} onClick={() => { if (isData !== v) { if (v) toData(); else onChange((t) => bindFixed(t, e, prop, pic || list ? '' : now || e.name)); } }} className={cx('h-7 rounded text-xs font-semibold', isData === v ? 'bg-ink-900 text-ink-50 shadow-sm' : 'text-ink-400 hover:text-ink-100')}>{l}</button>)}
      </div>

      {!isData && <>
        {pic ? <div className="flex gap-1.5">
          <select className={cx(SELECT, 'min-w-0 flex-1')} aria-label="Picture" value={text} onChange={(ev) => setText(ev.target.value)}>
            <option value="">— no picture —</option>
            {[...new Set([...(text ? [text] : []), ...(gfx.data?.files ?? []).filter((f) => f.kind === (e.type === 'video' ? 'video' : 'image')).map((f) => f.name)])].map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          <input ref={file} type="file" hidden accept={e.type === 'video' ? 'video/*' : 'image/*'} onChange={(ev) => { const f = ev.target.files?.[0]; if (f) void upload(f); ev.target.value = ''; }} />
          <Button size="sm" onClick={() => file.current?.click()}>Upload</Button>
        </div> : <textarea ref={textRef} aria-label="Text" className="input min-h-[60px] text-sm" value={text} onChange={(ev) => setText(ev.target.value)} placeholder={e.type === 'ticker' ? 'One news item per line' : ''} />}
        {!list && <label className="flex items-center gap-1.5 text-xs text-ink-300"><input type="checkbox" checked={b.kind === 'value'} onChange={(ev) => { const on = ev.target.checked; onChange((t) => on ? bindValue(t, e, prop, text) : bindFixed(t, e, prop, text)); }} /> The operator can change it on Live</label>}
      </>}

      {b.kind === 'row' && <>
        <L label="Column"><select className={SELECT} aria-label="Column" value={b.column} onChange={(ev) => { const c = ev.target.value; onChange((t) => bindRow(t, e, prop, c)); }}>
          <option value="#">Row number</option>{[...new Set([...(b.column !== '#' ? [b.column] : []), ...(rowSheet?.columns ?? [])])].map((c) => <option key={c} value={c}>{c}</option>)}
        </select></L>
        <p className="text-xs text-ink-500">Of each row of {listSrc?.sheet ? <b>{listSrc.sheet}</b> : 'the table'}.</p>
      </>}

      {b.kind === 'data' && (title ? <p className="rounded-md bg-ink-850 p-2 text-xs text-ink-300">The same data as the vMix title gets, field <b>{e.name}</b>.</p> : <>
        <L label="Table"><SheetSelect value={src!.sheet ?? ''} onChange={(v) => { const s = sheets.find((x) => x.name === v); onChange((t) => { if (v === 'Teams') { const p = pickField(t, 'Teams', 'Code', s?.sample[0]?.Code ?? ''); return bindCell(p.t, e, prop, { sheet: v, column: firstCol(s, b.column), where: 'Code', is: p.is }); } return bindCell(t, e, prop, { sheet: v, column: firstCol(s, b.column) }); }); }} /></L>
        <L label="Column"><select className={SELECT} aria-label="Column" value={b.column} onChange={(ev) => { const c = ev.target.value; onChange((t) => bindCell(t, e, prop, cell({ column: c }))); }}>{[...new Set([b.column, ...(sheet?.columns ?? [])])].map((c) => <option key={c} value={c}>{c}</option>)}</select></L>
        <L label="Row"><Where t={tpl} sheet={sheet} where={src!.column ?? ''} is={src!.value ?? ''} none="by its number" onChange={(f) => onChange((t) => { const r = f(t); return bindCell(r.t, e, prop, cell({ where: r.where || undefined, is: r.is || undefined, row: undefined })); }, `${e.id}.where`)} />
          {!src!.column && <NumberField className="mt-1.5" value={src!.row ?? 1} min={1} max={1000} onChange={(v) => onChange((t) => bindCell(t, e, prop, cell({ row: Math.round(v) })), `${e.id}.row`)} title="Row number" />}
        </L>
      </>)}
      {b.kind === 'data' && <p className="truncate rounded-md bg-accent-500/10 px-2 py-1.5 text-xs text-ink-200" title={now}>Now: {now ? <b>{pic ? decodeURIComponent(now.split('/').pop() ?? '') : now}</b> : <span className="text-ink-500">{title ? 'empty. Only the layer’s name is seen here' : 'nothing in this cell'}</span>}</p>}
      <button className="text-[11px] text-ink-500 hover:text-ink-200" onClick={() => setMix(true)}>{pic ? 'Web address…' : 'Text and data together…'}</button>
    </div>
  );
}

/** The rows of a table on the graphic (a list), changed. */
export function ListRows({ tpl, e, onChange }: { tpl: GfxTemplate; e: GfxElement; onChange: Change }) {
  const cat = useGfxData(), src = tpl.sources.find((s) => s.key === (e.source ?? '').replace(/[{}\s]/g, ''));
  const sheet = cat.data?.sheets.find((s) => s.name === src?.sheet);
  if (!src || src.kind !== 'sheet') return null;
  const set = (p: Partial<GfxSource>, t: GfxTemplate) => ({ ...t, sources: t.sources.map((s) => s.key === src.key ? { ...s, ...p } : s) });
  return <>
    <L label="Table"><SheetSelect value={src.sheet ?? ''} onChange={(v) => onChange((t) => set({ sheet: v, column: '', value: '', sortBy: '' }, t))} /></L>
    <L label="Rows"><Where t={tpl} sheet={sheet} where={src.column ?? ''} is={src.value ?? ''} none="all of them" onChange={(f) => onChange((t) => { const r = f(t); return set({ column: r.where, value: r.is }, r.t); }, `${e.id}.where`)} /></L>
    <L label="Order"><select className={SELECT} aria-label="Order" value={src.sortBy ?? ''} onChange={(ev) => { const v = ev.target.value; onChange((t) => set({ sortBy: v }, t)); }}><option value="">as in the table</option>{(sheet?.columns ?? []).flatMap((c) => [<option key={c} value={c}>{c}, smallest first</option>, <option key={`-${c}`} value={`-${c}`}>{c}, largest first</option>])}</select></L>
  </>;
}

/** A table of data in one step: which table, which columns, how many rows. */
export function TableDialog({ open, onClose, tpl, onAdd }: { open: boolean; onClose: () => void; tpl: GfxTemplate; onAdd: (t: GfxTemplate, id: string) => void }) {
  const cat = useGfxData(), sheets = useMemo(() => cat.data?.sheets ?? [], [cat.data]);
  const [name, setName] = useState('');
  const [cols, setCols] = useState<string[] | null>(null);
  const [rows, setRows] = useState(8);
  const [cond, setCond] = useState<{ t: GfxTemplate; where: string; is: string } | null>(null);
  const sheet = sheets.find((s) => s.name === name) ?? sheets.find((s) => s.name === 'Tracking board') ?? sheets.find((s) => s.name === 'Results') ?? sheets[0];
  const GOOD = ['Place', 'Rank', 'Flag', 'Flag big', 'Team', 'Name', 'Gap', 'Points', 'Time'];
  const auto = sheet ? GOOD.filter((c) => sheet.columns.includes(c)).slice(0, 5) : [];
  const on = cols ?? (auto.length ? auto : sheet?.columns.slice(0, 4) ?? []);
  const pick = (v: string) => { setName(v); setCols(null); setCond(null); };
  const add = () => {
    if (!sheet || !on.length) return;
    const base = cond?.t ?? tpl, key = `table_${uid('').slice(0, 5)}`, H = 56;
    const sorted = sheet.columns.includes('Rank') ? 'Rank' : '';
    const width = (c: string) => isPic(sheet, c) ? 64 : /^(place|rank|no|#)$/i.test(c) ? 64 : /^(code|points|gap|time|speed|projected|leg|move)$/i.test(c) ? 150 : 300;
    const quiet = { in: { preset: 'none', delay: 0, dur: 0, ease: 'out' }, out: { preset: 'none', delay: 0, dur: 0, ease: 'out' } } as const;
    let x = 12;
    const cells = on.map((c) => {
      const w = width(c), p = isPic(sheet, c);
      const el = p ? newElement('image', { ...quiet, name: c, x, y: 12, w: w - 16, h: H - 24, src: `{{row.${c}}}`, objectFit: 'cover', radius: 3 })
        : newElement('text', { ...quiet, name: c, x, y: 0, w: w - 12, h: H, size: 28, text: `{{row.${c}}}`, align: /^(points|gap|time|speed|projected)$/i.test(c) ? 'right' : 'left' });
      x += w;
      return el;
    });
    const W = x + 12, list = newElement('list', { name: freeName(base, sheet.name), source: key, max: rows, rowSize: H, gap: 4, w: W, h: rows * (H + 4), x: Math.round((tpl.width - W) / 2), y: Math.round((tpl.height - rows * (H + 4)) / 2),
      children: [newElement('rect', { ...quiet, name: 'Row', x: 0, y: 0, w: W, h: H, radius: 6 }), ...cells] });
    onAdd({ ...base, sources: [...base.sources, { key, kind: 'sheet', sheet: sheet.name, column: cond?.where ?? '', value: cond?.is ?? '', many: true, sortBy: sorted }], elements: [...base.elements, list] }, list.id);
    setCols(null); setCond(null); onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title="Table from data" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!on.length} onClick={add}>Add table</Button></>}>
      {!sheet ? <p className="text-sm text-ink-400">No data in the dashboard yet.</p> : <div className="space-y-3">
        <L label="Table"><SheetSelect value={sheet.name} onChange={pick} /></L>
        <L label="Rows"><div className="space-y-1.5"><Where t={cond?.t ?? tpl} sheet={sheet} where={cond?.where ?? ''} is={cond?.is ?? ''} none="all of them" onChange={(f) => setCond(f(cond?.t ?? tpl))} /><label className="flex items-center gap-2 text-xs text-ink-400">at most <NumberField className="w-20" value={rows} min={1} max={40} onChange={(v) => setRows(Math.round(v))} /></label></div></L>
        <L label="Columns"><div className="flex flex-wrap gap-1.5 pt-1">{sheet.columns.map((c) => <button key={c} aria-pressed={on.includes(c)} onClick={() => setCols(on.includes(c) ? on.filter((x) => x !== c) : [...on, c])} className={cx('rounded-md border px-2 py-1 text-xs', on.includes(c) ? 'border-accent-500 bg-accent-500/20 text-ink-50' : 'border-ink-700 text-ink-400 hover:text-ink-100')}>{on.includes(c) && <span className="mr-1 tabular-nums text-ink-500">{on.indexOf(c) + 1}</span>}{c}</button>)}</div></L>
        <div className="overflow-x-auto rounded-md border border-ink-800"><table className="w-full text-xs"><thead><tr>{on.map((c) => <th key={c} className="px-2 py-1 text-left font-semibold text-ink-400">{c}</th>)}</tr></thead><tbody>{sheet.sample.map((r, i) => <tr key={i} className="border-t border-ink-800">{on.map((c) => <td key={c} className="max-w-[160px] truncate px-2 py-1">{isPic(sheet, c) && r[c] ? <img src={r[c]} alt="" className="h-4" /> : r[c]}</td>)}</tr>)}</tbody></table></div>
      </div>}
    </Modal>
  );
}
