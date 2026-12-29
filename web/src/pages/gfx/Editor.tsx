// The graphics editor: layers on the left, the stage in the middle, the timeline under it, the inspector on the right.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { Icon } from '../../components/kit';
import { Button, cx, ErrorBox, Loading, useConfirm, useToast } from '../../components/ui';
import { defaultValues, newElement, timing } from '../../gfx/model';
import { absBox, flat, freshIds, indent, insertEl, locate, mapEl, moveEl, outdent, removeEls } from '../../gfx/tree';
import type { Anim, ElementType, GfxElement, GfxTemplate } from '../../gfx/types';
import { Canvas, type CanvasBg, type Move } from './Canvas';
import { useGfx, useGfxActions } from './data';
import { ElementInspector, GraphicInspector } from './Inspector';
import { useGfxFonts, useResolved } from './parts';
import { Timeline } from './Timeline';

const ADD: { type: ElementType; label: string; icon: string }[] = [
  { type: 'rect', label: 'Box', icon: '▭' }, { type: 'text', label: 'Text', icon: 'T' }, { type: 'image', label: 'Picture', icon: '▣' },
  { type: 'list', label: 'List', icon: '☰' }, { type: 'ticker', label: 'Ticker', icon: '⇠' }, { type: 'clock', label: 'Clock', icon: '◷' },
  { type: 'group', label: 'Group', icon: '⧉' }, { type: 'video', label: 'Video', icon: '▶' },
];

export function GfxEditorPage() {
  const { id = '' } = useParams();
  const gfx = useGfx();
  const tpl = gfx.data?.templates.find((t) => t.id === id);
  if (gfx.isLoading) return <Loading />;
  if (gfx.error) return <ErrorBox error={gfx.error} onRetry={() => void gfx.refetch()} />;
  if (!tpl) return <div className="p-10 text-center text-ink-400">This graphic is not there any more. <Link className="text-accent-300 underline" to="/gfx/prepare">Back to the graphics</Link></div>;
  return <Editor key={tpl.id} initial={tpl} />;
}

function Editor({ initial }: { initial: GfxTemplate }) {
  useGfxFonts();
  const nav = useNavigate(), toast = useToast(), { ask, dialog } = useConfirm(), acts = useGfxActions();
  const [doc, setDoc] = useState<GfxTemplate>(() => structuredClone(initial));
  const [saved, setSaved] = useState(() => JSON.stringify(initial.elements) + JSON.stringify({ ...initial, elements: 0, updatedAt: 0, timing: 0 }));
  const sig = (t: GfxTemplate) => JSON.stringify(t.elements) + JSON.stringify({ ...t, elements: 0, updatedAt: 0, timing: 0 });
  const dirty = sig(doc) !== saved;
  const [sel, setSel] = useState<string[]>([]);
  const [phase, setPhase] = useState<'in' | 'out'>('in');
  const [time, setTime] = useState<number | null>(null);
  const [play, setPlay] = useState<{ phase: 'in' | 'out'; n: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [bg, setBg] = useState<CanvasBg>(() => (localStorage.getItem('gfx-bg') as CanvasBg) || 'checker');
  const [bgImage, setBgImage] = useState(() => localStorage.getItem('gfx-bg-image') ?? '');
  const [safe, setSafe] = useState(() => localStorage.getItem('gfx-safe') === '1');
  const [zoom, setZoom] = useState(1);
  const [values, setValues] = useState(() => defaultValues(initial));
  const data = useResolved(doc, values);
  const [busy, setBusy] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { localStorage.setItem('gfx-bg', bg); localStorage.setItem('gfx-bg-image', bgImage); localStorage.setItem('gfx-safe', safe ? '1' : '0'); }, [bg, bgImage, safe]);

  // ---------- undo ----------
  const hist = useRef<{ past: GfxTemplate[]; future: GfxTemplate[]; lastKey: string; lastAt: number }>({ past: [], future: [], lastKey: '', lastAt: 0 });
  const change = useCallback((f: (d: GfxTemplate) => GfxTemplate, key?: string, push = true) => {
    setDoc((d) => {
      const h = hist.current, t = Date.now();
      // typing in one box is one step, not one per letter
      if (push && !(key && key === h.lastKey && t - h.lastAt < 1200)) { h.past.push(d); if (h.past.length > 200) h.past.shift(); h.future = []; }
      h.lastKey = key ?? ''; h.lastAt = t;
      return f(d);
    });
  }, []);
  const undo = () => setDoc((d) => { const h = hist.current, p = h.past.pop(); if (!p) return d; h.future.push(d); h.lastKey = ''; return p; });
  const redo = () => setDoc((d) => { const h = hist.current, n = h.future.pop(); if (!n) return d; h.past.push(d); h.lastKey = ''; return n; });

  const setEls = (f: (els: GfxElement[]) => GfxElement[], key?: string, push = true) => change((d) => ({ ...d, elements: f(d.elements) }), key, push);
  const patchEl = (id: string, p: Partial<GfxElement>, key?: string) => setEls((els) => mapEl(els, id, (e) => ({ ...e, ...p })), key);
  const one = sel.length === 1 ? flat(doc.elements).find((x) => x.e.id === sel[0]) ?? null : null;

  // ---------- save ----------
  const save = async () => {
    setBusy(true);
    try {
      const t = { ...doc, timing: timing(doc) };
      const r = await acts.saveTemplate(t);
      setSaved(sig(t)); setDoc((d) => ({ ...d, timing: t.timing, updatedAt: r.updatedAt })); // what was sent: the server may give its keys in another order
      toast.ok('Saved. On air stays as it is until it is taken again.');
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    addEventListener('beforeunload', before);
    return () => removeEventListener('beforeunload', before);
  }, [dirty]);
  const leave = async () => { if (!dirty || (await ask('Leave without saving?', 'The changes since the last save are lost.', 'Leave'))) nav('/gfx/prepare'); };

  // ---------- elements ----------
  const add = (type: ElementType) => {
    const container = one && (one.e.type === 'group' || one.e.type === 'list') ? one.e : one?.parent ?? null;
    let e = newElement(type);
    if (container) {
      const sizeW = container.type === 'list' && container.vertical !== false ? container.w : container.w;
      e = { ...e, x: 0, y: 0, w: Math.min(e.w, sizeW), h: container.type === 'list' ? (container.rowSize ?? 50) : Math.min(e.h, container.h) };
      if (container.type === 'list') e = { ...e, in: { ...e.in, preset: 'none' }, out: { ...e.out, preset: 'none' }, text: type === 'text' ? '{{row.text}}' : e.text };
    } else e = { ...e, x: Math.round((doc.width - e.w) / 2), y: Math.round((doc.height - e.h) / 2) + (type === 'ticker' ? 400 : 0) };
    setEls((els) => insertEl(els, e, container ? { into: container.id } : {}));
    setSel([e.id]);
  };
  const removeSel = () => { if (!sel.length) return; setEls((els) => removeEls(els, new Set(sel))); setSel([]); };
  const duplicate = () => {
    if (!sel.length) return;
    const ids: string[] = [];
    setEls((els) => { let out = els; for (const id of sel) { const l = locate(out, id); if (!l) continue; const c = { ...freshIds(l.list[l.index]), x: l.list[l.index].x + 20, y: l.list[l.index].y + 20, name: `${l.list[l.index].name} copy` }; ids.push(c.id); out = insertEl(out, c, { after: id }); } return out; });
    setSel(ids);
  };
  const clip = useRef<GfxElement[]>([]);
  const copy = () => { clip.current = sel.map((id) => locate(doc.elements, id)).filter(Boolean).map((l) => structuredClone(l!.list[l!.index])); try { localStorage.setItem('gfx-clip', JSON.stringify(clip.current)); } catch { /* full */ } };
  const paste = () => {
    let items = clip.current;
    if (!items.length) { try { items = JSON.parse(localStorage.getItem('gfx-clip') ?? '[]'); } catch { items = []; } }
    if (!items.length) return;
    const fresh = items.map((e) => freshIds(e));
    setEls((els) => fresh.reduce((acc, e) => insertEl(acc, e, {}), els));
    setSel(fresh.map((e) => e.id));
  };
  const onMove = (m: Move[], start: boolean) => setEls((els) => m.reduce((acc, x) => mapEl(acc, x.id, (e) => ({ ...e, x: x.x, y: x.y, w: x.w, h: x.h })), els), 'drag', start);
  const onAnim = (id: string, a: Partial<Anim>, start: boolean) => { if (start) { change((d) => d, undefined, true); return; } setEls((els) => mapEl(els, id, (e) => ({ ...e, [phase]: { ...e[phase], ...a } })), 'anim', false); setTime(null); };
  const align = (how: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') => {
    if (!sel.length) return;
    const boxes = sel.map((id) => ({ id, b: absBox(doc.elements, id)! }));
    const area = sel.length === 1 ? { x: 0, y: 0, w: doc.width, h: doc.height } : (() => { const x = Math.min(...boxes.map((b) => b.b.x)), y = Math.min(...boxes.map((b) => b.b.y)); return { x, y, w: Math.max(...boxes.map((b) => b.b.x + b.b.w)) - x, h: Math.max(...boxes.map((b) => b.b.y + b.b.h)) - y }; })();
    setEls((els) => boxes.reduce((acc, { id, b }) => mapEl(acc, id, (e) => {
      const dx = how === 'left' ? area.x - b.x : how === 'right' ? area.x + area.w - b.x - b.w : how === 'hcenter' ? area.x + (area.w - b.w) / 2 - b.x : 0;
      const dy = how === 'top' ? area.y - b.y : how === 'bottom' ? area.y + area.h - b.y - b.h : how === 'vcenter' ? area.y + (area.h - b.h) / 2 - b.y : 0;
      return { ...e, x: Math.round(e.x + dx), y: Math.round(e.y + dy) };
    }), els));
  };

  // ---------- playing ----------
  const startPlay = () => {
    if (playing) { setPlaying(false); setPlay(null); setTime(null); return; }
    setTime(null); setPlaying(true); setPlay((p) => ({ phase, n: (p?.n ?? 0) + 1 }));
  };

  // the playhead runs with the animation
  const [playT, setPlayT] = useState<number | null>(null);
  useEffect(() => {
    if (!playing) { setPlayT(null); return; }
    const t0 = performance.now();
    let id = 0;
    const f = () => { setPlayT(performance.now() - t0); id = requestAnimationFrame(f); };
    id = requestAnimationFrame(f);
    return () => cancelAnimationFrame(id);
  }, [playing, play?.n]);

  // ---------- keys ----------
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e: KeyboardEvent) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); return; }
    if (typing) return;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); return; }
    if (mod && e.key.toLowerCase() === 'c') { copy(); return; }
    if (mod && e.key.toLowerCase() === 'v') { e.preventDefault(); paste(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSel(); return; }
    if (e.key === 'Escape') { setSel([]); return; }
    if (e.key === ' ') { e.preventDefault(); startPlay(); return; }
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key] && sel.length) {
      e.preventDefault();
      const [dx, dy] = arrows[e.key], s = e.shiftKey ? 10 : 1;
      setEls((els) => sel.reduce((acc, id) => mapEl(acc, id, (x) => ({ ...x, x: x.x + dx * s, y: x.y + dy * s })), els), 'nudge');
    }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);

  const tm = useMemo(() => timing(doc), [doc]);
  const docT = useMemo(() => ({ ...doc, timing: tm }), [doc, tm]);
  const seek = time === null ? null : { phase, ms: time };

  const takeTest = async () => {
    try { await acts.take({ templateId: doc.id, values, name: `${doc.name} (test)` }); toast.ok(dirty ? 'On air as last saved. Save to send these changes.' : 'On air on the program output.'); }
    catch (e) { toast.error(e); }
  };

  return (
    <div className="flex h-[calc(100vh-3.5rem)] min-h-[560px] flex-col">
      {dialog}
      {/* the bar */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-ink-800 bg-ink-900 px-3">
        <Button variant="ghost" size="sm" onClick={() => void leave()}><Icon name="chevron" size={14} className="rotate-180" /> Graphics</Button>
        <span className="truncate font-semibold text-ink-50">{doc.name}</span>
        {dirty ? <span className="text-xs text-amber-300">● not saved</span> : <span className="text-xs text-ink-500">saved</span>}
        <div className="ml-3 flex items-center gap-0.5 rounded-md border border-ink-700 p-0.5">
          <button className="rounded px-2 py-1 text-xs text-ink-300 hover:bg-ink-800 disabled:opacity-40" disabled={!hist.current.past.length} onClick={undo} title="Undo (Ctrl+Z)">↶</button>
          <button className="rounded px-2 py-1 text-xs text-ink-300 hover:bg-ink-800 disabled:opacity-40" disabled={!hist.current.future.length} onClick={redo} title="Redo (Ctrl+Shift+Z)">↷</button>
        </div>
        <div className="flex items-center gap-0.5 rounded-md border border-ink-700 p-0.5" title="Line up the picked elements (one picked: with the screen)">
          {([['left', '⇤'], ['hcenter', '↔'], ['right', '⇥'], ['top', '⤒'], ['vcenter', '↕'], ['bottom', '⤓']] as const).map(([k, l]) => <button key={k} disabled={!sel.length} onClick={() => align(k)} className="rounded px-1.5 py-1 text-xs text-ink-300 hover:bg-ink-800 disabled:opacity-40" aria-label={`Align ${k}`}>{l}</button>)}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <select className="input !h-8 !w-auto !py-0 text-xs" value={bg} onChange={(e) => setBg(e.target.value as CanvasBg)} aria-label="Background">
            <option value="checker">Transparent</option><option value="black">Black</option><option value="grey">Grey</option><option value="white">White</option><option value="image">Picture behind…</option>
          </select>
          {bg === 'image' && <input className="input !h-8 !w-48 !py-0 text-xs" placeholder="Address of a camera still" value={bgImage} onChange={(e) => setBgImage(e.target.value)} />}
          <button onClick={() => setSafe(!safe)} className={cx('h-8 rounded-md border px-2 text-xs', safe ? 'border-amber-500 text-amber-300' : 'border-ink-700 text-ink-400')} title="Title-safe and action-safe areas">Safe areas</button>
          <select className="input !h-8 !w-auto !py-0 text-xs" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Zoom">{[0.5, 0.75, 1, 1.5, 2, 3].map((z) => <option key={z} value={z}>{z === 1 ? 'Fit' : `${z * 100}%`}</option>)}</select>
          <Button size="sm" onClick={() => void takeTest()} title="Put it on the program output with the values on the right">Try on air</Button>
          <Button size="sm" variant="primary" busy={busy} disabled={!dirty} onClick={() => void save()}>Save</Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* layers */}
        <aside className="flex w-60 shrink-0 flex-col border-r border-ink-800 bg-ink-900">
          <div className="grid grid-cols-4 gap-1 border-b border-ink-800 p-2">
            {ADD.map((a) => <button key={a.type} onClick={() => add(a.type)} className="flex flex-col items-center gap-0.5 rounded-md border border-ink-800 bg-ink-850 py-1.5 text-[11px] text-ink-300 hover:border-accent-500 hover:text-ink-50" title={`Add a ${a.label.toLowerCase()}${one && (one.e.type === 'group' || one.e.type === 'list') ? ` into ${one.e.name}` : ''}`}><span className="text-base leading-none">{a.icon}</span>{a.label}</button>)}
          </div>
          <div className="flex items-center gap-1 border-b border-ink-800 px-2 py-1 text-xs text-ink-400">
            <span className="flex-1">Layers <span className="text-ink-600">(top is in front)</span></span>
            <button disabled={!one} onClick={() => one && setEls((els) => moveEl(els, one.e.id, 1))} className="rounded px-1 hover:bg-ink-800 disabled:opacity-30" title="Forward">▲</button>
            <button disabled={!one} onClick={() => one && setEls((els) => moveEl(els, one.e.id, -1))} className="rounded px-1 hover:bg-ink-800 disabled:opacity-30" title="Back">▼</button>
            <button disabled={!one} onClick={() => one && setEls((els) => indent(els, one.e.id))} className="rounded px-1 hover:bg-ink-800 disabled:opacity-30" title="Into the group or list below it">→</button>
            <button disabled={!one?.parent} onClick={() => one && setEls((els) => outdent(els, one.e.id))} className="rounded px-1 hover:bg-ink-800 disabled:opacity-30" title="Out of its group">←</button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            <LayerTree els={doc.elements} depth={0} sel={sel} onSelect={(id, addSel) => setSel(addSel ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : [id])} onPatch={(id, p) => patchEl(id, p)} />
            {!doc.elements.length && <p className="px-3 py-4 text-xs text-ink-500">Empty. Add a box and a text above, or open a starter graphic and copy from it (Ctrl+C, Ctrl+V).</p>}
          </div>
          <div className="border-t border-ink-800 p-2 text-[11px] leading-relaxed text-ink-500">Drag to move · Shift: straight / same shape · Alt: no snapping · Arrows: 1 px (Shift 10) · Ctrl+D copy · Del · Space plays</div>
        </aside>

        {/* stage and timeline */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">
            <Canvas tpl={docT} data={data} sel={sel} onSelect={(ids, a) => setSel(a && ids[0] ? (sel.includes(ids[0]) ? sel.filter((x) => x !== ids[0]) : [...sel, ids[0]]) : ids)}
              onMove={onMove} seek={seek} playKey={play} onPlayed={() => setPlaying(false)} bg={bg} bgImage={bgImage} safe={safe} zoom={zoom} onDouble={() => setTimeout(() => textRef.current?.focus(), 30)} />
          </div>
          <div className="h-56 shrink-0">
            <Timeline tpl={docT} phase={play && playing ? play.phase : phase} setPhase={setPhase} time={playT ?? time} setTime={(t) => { setTime(t); setPlaying(false); }} sel={sel} onSelect={(id) => setSel([id])} onAnim={onAnim} onPlay={startPlay} playing={playing} />
          </div>
        </div>

        {/* inspector */}
        <aside className="w-80 shrink-0 overflow-y-auto border-l border-ink-800 bg-ink-900">
          {one ? <ElementInspector tpl={doc} e={one.e} parent={one.parent} textRef={textRef} onChange={(p, key) => patchEl(one.e.id, p, key)} />
            : sel.length > 1 ? <div className="p-4 text-sm text-ink-400">{sel.length} elements picked. Drag them together, line them up with the keys on top, or press Delete.</div>
              : <GraphicInspector tpl={doc} values={values} setValues={setValues} onChange={(p, key) => change((d) => ({ ...d, ...p }), key)} />}
        </aside>
      </div>
    </div>
  );
}

function LayerTree({ els, depth, sel, onSelect, onPatch }: { els: GfxElement[]; depth: number; sel: string[]; onSelect: (id: string, add: boolean) => void; onPatch: (id: string, p: Partial<GfxElement>) => void }) {
  const ICON: Record<string, string> = { rect: '▭', text: 'T', image: '▣', list: '☰', ticker: '⇠', clock: '◷', group: '⧉', video: '▶' };
  return <>
    {[...els].reverse().map((e) => (
      <div key={e.id}>
        <div className={cx('group flex h-7 items-center gap-1.5 pr-1.5 text-xs', sel.includes(e.id) ? 'bg-accent-500/20 text-accent-100' : 'text-ink-300 hover:bg-ink-800')} style={{ paddingLeft: 8 + depth * 14 }}>
          <button className="flex min-w-0 flex-1 items-center gap-1.5 text-left" onClick={(ev) => onSelect(e.id, ev.shiftKey || ev.metaKey || ev.ctrlKey)}>
            <span className="w-3.5 text-center text-ink-500">{ICON[e.type]}</span>
            <span className={cx('truncate', e.hidden && 'line-through opacity-50')}>{e.name}</span>
            {e.showIf && <span className="text-[9px] text-amber-400" title={`Shown only when ${e.showIf}`}>if</span>}
          </button>
          <button className={cx('px-0.5', e.locked ? 'text-amber-300' : 'text-ink-600 opacity-0 group-hover:opacity-100')} onClick={() => onPatch(e.id, { locked: !e.locked })} title={e.locked ? 'Locked: cannot be moved on the stage' : 'Lock'}>{e.locked ? '🔒' : '🔓'}</button>
          <button className={cx('px-0.5', e.hidden ? 'text-ink-500' : 'text-ink-600 opacity-0 group-hover:opacity-100')} onClick={() => onPatch(e.id, { hidden: !e.hidden })} title={e.hidden ? 'Hidden: not drawn on air' : 'Hide'}>{e.hidden ? '◌' : '◉'}</button>
        </div>
        {e.children && <LayerTree els={e.children} depth={depth + 1} sel={sel} onSelect={onSelect} onPatch={onPatch} />}
      </div>
    ))}
  </>;
}

export const deleteTemplate = (id: string, force = false) => api.del(`/api/gfx/templates/${id}${force ? '?force=1' : ''}`);
