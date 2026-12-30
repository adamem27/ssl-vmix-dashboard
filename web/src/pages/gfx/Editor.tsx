// The graphics editor: layers on the left, the stage in the middle, the timeline under it, the inspector on the right.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { Icon } from '../../components/kit';
import { Button, cx, ErrorBox, Loading, useConfirm, useToast } from '../../components/ui';
import { defaultValues, newElement, timing } from '../../gfx/model';
import { bindValue, freeName, ownValues, standardAnimation, tidy } from '../../gfx/bind';
import { absBox, dropEls, flat, freshIds, indent, insertEl, locate, mapEl, moveEl, outdent, removeEls } from '../../gfx/tree';
import type { Anim, ElementType, GfxElement, GfxTemplate } from '../../gfx/types';
import { Canvas, type CanvasBg, type Move } from './Canvas';
import { useGfx, useGfxActions } from './data';
import { type Command, KeysWindow, keyName, useCommands, useKeys } from './keys';
import { TableDialog } from './Content';
import { ElementInspector, GraphicInspector } from './Inspector';
import { Layers } from './Layers';
import { useGfxFonts, useResolved } from './parts';
import { Timeline } from './Timeline';

const ADD: { type: ElementType; label: string; icon: string }[] = [
  { type: 'rect', label: 'Box', icon: '▭' }, { type: 'text', label: 'Text', icon: 'T' }, { type: 'image', label: 'Picture', icon: '◩' },
  { type: 'ticker', label: 'Ticker', icon: '⇠' }, { type: 'clock', label: 'Clock', icon: '◷' },
  { type: 'video', label: 'Video', icon: '▶' }, { type: 'group', label: 'Group', icon: '▣' },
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
  // what is tried here; a value not tried shows its default
  const [tried, setTried] = useState<Record<string, string>>({});
  const values = useMemo(() => ({ ...defaultValues(doc), ...tried }), [doc.fields, tried]); // eslint-disable-line react-hooks/exhaustive-deps
  const defaults = useRef(defaultValues(initial));
  useEffect(() => { // a default typed again is what the graphic shows
    const now = defaultValues(doc), was = defaults.current;
    defaults.current = now;
    setTried((t) => { const n = Object.fromEntries(Object.entries(t).filter(([k]) => k in now && now[k] === was[k])); return Object.keys(n).length === Object.keys(t).length ? t : n; });
  }, [doc.fields]); // eslint-disable-line react-hooks/exhaustive-deps
  const resolved = useResolved(doc, values);
  const data = useMemo(() => { // typing is seen at once, before the data comes back
    const out: Record<string, unknown> = { ...resolved, ...values };
    // a title whose data is empty today (no race yet) would be blank: here, never on air, the layer's name stands in
    for (const s of doc.sources) if (s.kind === 'title') {
      const row = { ...(out[s.key] as Record<string, string> | undefined) };
      for (const { e } of flat(doc.elements)) { const m = e.type === 'text' ? /^\{\{([\w-]+)\.(\w+)\}\}$/.exec(e.text ?? '') : null; if (m && m[1] === s.key && !row[m[2]]) row[m[2]] = e.name; }
      out[s.key] = row;
    }
    return out as typeof resolved;
  }, [resolved, values, doc.sources, doc.elements]);
  const [table, setTable] = useState(false);
  const [lines, setLines] = useState(() => localStorage.getItem('gfx-timeline') === '1');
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
    if (type === 'list') { setTable(true); return; }
    let e = newElement(type);
    e = { ...e, name: freeName(doc, e.name) };
    if (container) {
      const sizeW = container.type === 'list' && container.vertical !== false ? container.w : container.w;
      e = { ...e, x: 0, y: 0, w: Math.min(e.w, sizeW), h: container.type === 'list' ? (container.rowSize ?? 50) : Math.min(e.h, container.h) };
      if (container.type === 'list') e = { ...e, in: { ...e.in, preset: 'none' }, out: { ...e.out, preset: 'none' }, text: type === 'text' ? '{{row.text}}' : e.text };
    } else e = { ...e, x: Math.round((doc.width - e.w) / 2), y: Math.round((doc.height - e.h) / 2) + (type === 'ticker' ? 400 : 0) };
    const inRow = container?.type === 'list';
    // not right on top of the one added before
    const beside = container ? container.children ?? [] : doc.elements;
    if (container?.type !== 'list') while (beside.some((o) => o.type === e.type && o.x === e.x && o.y === e.y) && e.y + 2 * e.h < doc.height) e = { ...e, y: e.y + e.h };
    change((d) => {
      const n = { ...d, elements: insertEl(d.elements, e, container ? { into: container.id } : {}) };
      // as in a title: a text is something the operator can change
      return !inRow && (type === 'text' || type === 'ticker') ? bindValue(n, e, 'text', e.text ?? '') : n;
    });
    setSel([e.id]);
  };
  const removeSel = () => { if (!sel.length) return; change((d) => tidy(d, { ...d, elements: removeEls(d.elements, new Set(sel)) })); setSel([]); };
  /** The value the operator sees on Live is called as its layer. */
  const rename = (e: GfxElement, name: string, key?: string) => change((d) => {
    const m = /^\{\{([\w-]+)\}\}$/.exec((e.type === 'image' || e.type === 'video' ? e.src : e.text) ?? '');
    return { ...d, elements: mapEl(d.elements, e.id, (x) => ({ ...x, name })), fields: d.fields.map((f) => f.key === m?.[1] && f.label === e.name ? { ...f, label: name } : f) };
  }, key);
  const duplicate = () => {
    if (!sel.length) return;
    const ids: string[] = [];
    change((d) => { let out = d.elements; for (const id of sel) { const l = locate(out, id); if (!l) continue; const c = { ...freshIds(l.list[l.index]), x: l.list[l.index].x + 20, y: l.list[l.index].y + 20, name: `${l.list[l.index].name} copy` }; ids.push(c.id); out = insertEl(out, c, { after: id }); } return ownValues({ ...d, elements: out }, ids); });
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
  const animate = () => { change(standardAnimation); setPhase('in'); setTime(null); setPlaying(true); setPlay((p) => ({ phase: 'in', n: (p?.n ?? 0) + 1 })); };
  const [playT, setPlayT] = useState<number | null>(null);
  useEffect(() => {
    if (!playing) { setPlayT(null); return; }
    const t0 = performance.now();
    let id = 0;
    const f = () => { setPlayT(performance.now() - t0); id = requestAnimationFrame(f); };
    id = requestAnimationFrame(f);
    return () => cancelAnimationFrame(id);
  }, [playing, play?.n]);

  const takeTest = async () => {
    try { await acts.take({ templateId: doc.id, values, name: `${doc.name} (test)` }); toast.ok(dirty ? 'On air as last saved. Save to send these changes.' : 'On air on the program output.'); }
    catch (e) { toast.error(e); }
  };

  // ---------- keys ----------
  const { keyOf } = useKeys();
  const [help, setHelp] = useState(false);
  const cmd = (id: string, group: string, label: string, def: string, run: () => void, repeat = false): Command => ({ id: `edit.${id}`, group, label, def, run, repeat });
  const order = flat(doc.elements).map((x) => x.e.id).reverse();
  const step = (n: number) => { if (order.length) setSel([order[(Math.max(order.indexOf(sel[0]), n > 0 ? -1 : 0) + n + order.length) % order.length]]); };
  const flip = (k: 'hidden' | 'locked') => { const on = sel.some((id) => !locate(doc.elements, id)?.list.find((e) => e.id === id)?.[k]); setEls((els) => sel.reduce((acc, id) => mapEl(acc, id, (e) => ({ ...e, [k]: on })), els)); };
  const showLines = (v: boolean) => { setLines(v); localStorage.setItem('gfx-timeline', v ? '1' : '0'); };
  const BGS: CanvasBg[] = ['checker', 'black', 'grey', 'white'], ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3];
  const zoomBy = (n: number) => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(z) + n))]);
  const ADD_KEYS: Record<ElementType, string> = { rect: 'KeyB', text: 'KeyT', image: 'KeyP', list: 'KeyL', ticker: 'KeyK', clock: 'KeyC', group: 'KeyG', video: 'KeyV' };
  const commands: Command[] = [
    cmd('play', 'Animation', 'Play / stop', 'Space', startPlay),
    cmd('phase', 'Animation', 'In or Out', 'KeyI', () => { setPhase(phase === 'in' ? 'out' : 'in'); setTime(null); setPlaying(false); }),
    cmd('end', 'Animation', 'Back to the end picture', 'KeyR', () => { setTime(null); setPlaying(false); setPlay(null); }),
    cmd('air', 'Animation', 'Try on air', 'S+Enter', () => void takeTest()),
    ...ADD.map((a) => cmd(`add.${a.type}`, 'Add', a.label, ADD_KEYS[a.type], () => add(a.type))),
    cmd('add.list', 'Add', 'Table from data', ADD_KEYS.list, () => setTable(true)),
    cmd('timeline', 'View', 'Timeline', 'KeyM', () => showLines(!lines)),
    cmd('text', 'Elements', 'Type the text of the element', 'Enter', () => textRef.current?.focus()),
    cmd('delete', 'Elements', 'Delete', 'Delete', removeSel),
    cmd('down', 'Elements', 'Pick the next one in the list', 'PageDown', () => step(1), true),
    cmd('up', 'Elements', 'Pick the one before', 'PageUp', () => step(-1), true),
    cmd('front', 'Elements', 'Forward', 'BracketRight', () => one && setEls((els) => moveEl(els, one.e.id, 1))),
    cmd('back', 'Elements', 'Back', 'BracketLeft', () => one && setEls((els) => moveEl(els, one.e.id, -1))),
    cmd('top', 'Elements', 'To the very front', 'S+BracketRight', () => one && setEls((els) => moveEl(els, one.e.id, 'top'))),
    cmd('bottom', 'Elements', 'To the very back', 'S+BracketLeft', () => one && setEls((els) => moveEl(els, one.e.id, 'bottom'))),
    cmd('into', 'Elements', 'Into the group or list below it', 'Period', () => one && setEls((els) => indent(els, one.e.id))),
    cmd('outof', 'Elements', 'Out of its group', 'Comma', () => one && setEls((els) => outdent(els, one.e.id))),
    cmd('hide', 'Elements', 'Hide / show', 'KeyH', () => flip('hidden')),
    cmd('lock', 'Elements', 'Lock / unlock', 'KeyX', () => flip('locked')),
    cmd('a.left', 'Line up', 'Left', 'Numpad4', () => align('left')),
    cmd('a.right', 'Line up', 'Right', 'Numpad6', () => align('right')),
    cmd('a.top', 'Line up', 'Top', 'Numpad8', () => align('top')),
    cmd('a.bottom', 'Line up', 'Bottom', 'Numpad2', () => align('bottom')),
    cmd('a.h', 'Line up', 'Centre, left to right', 'Numpad5', () => align('hcenter')),
    cmd('a.v', 'Line up', 'Centre, top to bottom', 'Numpad0', () => align('vcenter')),
    cmd('safe', 'View', 'Safe areas', 'KeyS', () => setSafe(!safe)),
    cmd('bg', 'View', 'Next background', 'KeyD', () => setBg(BGS[(BGS.indexOf(bg) + 1) % BGS.length])),
    cmd('zoomin', 'View', 'Zoom in', 'Equal', () => zoomBy(1)),
    cmd('zoomout', 'View', 'Zoom out', 'Minus', () => zoomBy(-1)),
    cmd('fit', 'View', 'Fit', 'Digit0', () => setZoom(1)),
  ];
  const k = (id: string) => { const c = commands.find((x) => x.id === `edit.${id}`)!; return keyName(keyOf(c)) || 'no key'; };
  useCommands(commands, {
    help: () => setHelp(true),
    fixed: (e, typing) => {
      const mod = e.metaKey || e.ctrlKey, l = e.key.toLowerCase();
      if (mod && !e.altKey && l === 's') { void save(); return true; }
      if (typing) return false;
      if (mod && !e.altKey) {
        if (l === 'z') { if (e.shiftKey) redo(); else undo(); return true; }
        if (l === 'y') { redo(); return true; }
        if (l === 'd') { duplicate(); return true; }
        if (l === 'c' && sel.length) { copy(); return true; }
        if (l === 'v') { paste(); return true; }
        if (l === 'a') { setSel(doc.elements.filter((x) => !x.locked).map((x) => x.id)); return true; }
        return false;
      }
      if (e.key === 'Escape' && !e.shiftKey) { setSel([]); return true; }
      if (e.key === 'Backspace') { removeSel(); return true; }
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (!arrows[e.key] || !sel.length || e.altKey) return false;
      const [dx, dy] = arrows[e.key], n = e.shiftKey ? 10 : 1;
      setEls((els) => sel.reduce((acc, id) => mapEl(acc, id, (x) => ({ ...x, x: x.x + dx * n, y: x.y + dy * n })), els), 'nudge');
      return true;
    },
  });

  const tm = useMemo(() => timing(doc), [doc]);
  const docT = useMemo(() => ({ ...doc, timing: tm }), [doc, tm]);
  const seek = time === null ? null : { phase, ms: time };

  return (
    <div className="flex h-[calc(100vh-3.5rem)] min-h-[560px] flex-col">
      {dialog}
      <TableDialog open={table} onClose={() => setTable(false)} tpl={doc} onAdd={(t, id) => { change(() => t); setSel([id]); }} />
      <KeysWindow open={help} onClose={() => setHelp(false)} title="Keyboard shortcuts · Editor" commands={commands}
        fixed={[['Ctrl+S', 'Save'], ['Ctrl+Z · Ctrl+Shift+Z', 'Undo · redo'], ['Ctrl+C · Ctrl+V · Ctrl+D', 'Copy · paste · duplicate'], ['Ctrl+A', 'Pick everything'], ['Arrows · with Shift', 'Move 1 px · 10 px'], ['Esc', 'Pick nothing'], ['Shift · Alt while dragging', 'Straight · no snapping'], ['?', 'This list']]} />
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
          <Button size="sm" variant="ghost" onClick={() => setHelp(true)} title="See and change the keyboard shortcuts (?)">⌨ Shortcuts</Button>
          <Button size="sm" onClick={() => void takeTest()} title="Put it on the program output with the values on the right">Try on air</Button>
          <Button size="sm" variant="primary" busy={busy} disabled={!dirty} onClick={() => void save()}>Save</Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* layers */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-ink-800 bg-ink-900">
          <div className="space-y-1 border-b border-ink-800 p-2">
            <div className="grid grid-cols-4 gap-1">
              {ADD.map((a) => <button key={a.type} onClick={() => add(a.type)} className="flex flex-col items-center gap-0.5 rounded-md border border-ink-800 bg-ink-850 py-1.5 text-[11px] text-ink-300 hover:border-accent-500 hover:text-ink-50" title={`Add a ${a.label.toLowerCase()} (${k(`add.${a.type}`)})${one && (one.e.type === 'group' || one.e.type === 'list') ? ` into ${one.e.name}` : ''}`}><span className="text-base leading-none">{a.icon}</span>{a.label}</button>)}
            </div>
            <button onClick={() => setTable(true)} title={`Results, a board, a start list: pick the table and its columns (${k('add.list')})`} className="h-8 w-full rounded-md border border-ink-800 bg-ink-850 text-xs font-semibold text-ink-200 hover:border-accent-500 hover:text-ink-50">☰ Table from data…</button>
          </div>
          <Layers els={doc.elements} sel={sel} setSel={setSel} onPatch={patchEl} onRename={(e, name) => rename(e, name)} onMove={(ids, target, where) => setEls((els) => dropEls(els, ids, target, where))} />
        </aside>

        {/* stage and timeline */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">
            <Canvas tpl={docT} data={data} sel={sel} onSelect={(ids, a) => setSel(a && ids[0] ? (sel.includes(ids[0]) ? sel.filter((x) => x !== ids[0]) : [...sel, ids[0]]) : ids)}
              onMove={onMove} seek={seek} playKey={play} onPlayed={() => setPlaying(false)} bg={bg} bgImage={bgImage} safe={safe} zoom={zoom} onDouble={() => setTimeout(() => textRef.current?.focus(), 30)} />
          </div>
          <div className={lines ? 'h-56 shrink-0' : 'shrink-0'}>
            <Timeline open={lines} onOpen={showLines} onStandard={animate} tpl={docT} phase={play && playing ? play.phase : phase} setPhase={setPhase} time={playT ?? time} setTime={(t) => { setTime(t); setPlaying(false); }} sel={sel} onSelect={(id) => setSel([id])} onAnim={onAnim} onPlay={startPlay} playing={playing} />
          </div>
        </div>

        {/* inspector */}
        <aside className="w-80 shrink-0 overflow-y-auto border-l border-ink-800 bg-ink-900">
          {one ? <ElementInspector key={one.e.id} tpl={doc} e={one.e} parent={one.parent} textRef={textRef} values={values} change={change} onRename={(n) => rename(one.e, n, 'rename')} onChange={(p, key) => patchEl(one.e.id, p, key)} />
            : sel.length > 1 ? <div className="p-4 text-sm text-ink-400">{sel.length} elements picked. Drag them together, line them up with the keys on top, or press Delete.</div>
              : <GraphicInspector tpl={doc} values={values} setValues={setTried} onChange={(p, key) => change((d) => ({ ...d, ...p }), key)} />}
        </aside>
      </div>
    </div>
  );
}

export const deleteTemplate = (id: string, force = false) => api.del(`/api/gfx/templates/${id}${force ? '?force=1' : ''}`);
