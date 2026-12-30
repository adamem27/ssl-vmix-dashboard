// The editor's stage: the graphic as it will be on air, with boxes to pick, move and size its elements, guides that
// pull to the edges and centres of the others, and the safe areas.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Graphic } from '../../gfx/render';
import { absBox, flat, parentOrigin } from '../../gfx/tree';
import type { GfxData, GfxElement, GfxTemplate } from '../../gfx/types';

export type CanvasBg = 'checker' | 'black' | 'grey' | 'white' | 'image';
export interface Move { id: string; x: number; y: number; w: number; h: number }
type Drag = { kind: 'move' | 'resize'; handle?: string; sx: number; sy: number; start: Move[]; moved: boolean };

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
const cursor: Record<string, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

export function Canvas({ tpl, data, sel, onSelect, onMove, seek, playKey, onPlayed, bg, bgImage, safe, zoom, onDouble }: {
  tpl: GfxTemplate; data: GfxData; sel: string[];
  onSelect: (ids: string[], add: boolean) => void;
  /** start: the first move of a drag (one undo step for the whole drag) */
  onMove: (m: Move[], start: boolean) => void;
  seek: { phase: 'in' | 'out'; ms: number } | null;
  playKey: { phase: 'in' | 'out'; n: number } | null;
  onPlayed?: () => void;
  bg: CanvasBg; bgImage?: string; safe: boolean; zoom: number;
  onDouble?: (id: string) => void;
}) {
  const W = tpl.width || 1920, H = tpl.height || 1080;
  const wrap = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 450 });
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const k = Math.max(0.05, Math.min((size.w - 32) / W, (size.h - 32) / H) * zoom);

  // the graphic itself, drawn again after each change (a frame later, so typing stays quick)
  const gRef = useRef<Graphic | null>(null);
  const key = useMemo(() => JSON.stringify(tpl.elements) + tpl.width + tpl.height, [tpl.elements, tpl.width, tpl.height]);
  const dataKey = useMemo(() => JSON.stringify(data), [data]);
  const seekRef = useRef(seek); seekRef.current = seek;
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (!host.current) return;
      gRef.current?.destroy();
      const g = new Graphic(tpl, data, { editor: true });
      host.current.replaceChildren(g.root);
      gRef.current = g;
      const s = seekRef.current;
      if (s) g.seek(s.phase, s.ms); else g.showEnd();
    });
    return () => cancelAnimationFrame(id);
  }, [key, dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { gRef.current?.destroy(); gRef.current = null; }, []);
  useEffect(() => { const g = gRef.current; if (!g) return; if (seek) g.seek(seek.phase, seek.ms); else g.showEnd(); }, [seek?.phase, seek?.ms]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!playKey || !gRef.current) return;
    const g = gRef.current;
    let done = false;
    const p = playKey.phase === 'in' ? g.playIn(0) : (g.showEnd(), g.playOut());
    void p.then(() => {
      if (done) return;
      onPlayed?.();
      if (playKey.phase === 'out') setTimeout(() => { if (!done && gRef.current === g) g.showEnd(); }, 700); // back to the graphic after its Out
    });
    return () => { done = true; };
  }, [playKey?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- picking and moving ----------
  const items = useMemo(() => flat(tpl.elements).filter(({ e, parent }) => !e.hidden && !e.locked && !(parent?.locked)), [tpl.elements]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [guides, setGuides] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] });
  const boxOf = (id: string) => absBox(tpl.elements, id);

  const targets = useMemo(() => {
    const v = [0, W / 2, W, W * 0.05, W * 0.95, W * 0.1, W * 0.9], h = [0, H / 2, H, H * 0.05, H * 0.95, H * 0.1, H * 0.9];
    for (const { e } of flat(tpl.elements)) {
      if (sel.includes(e.id) || e.hidden) continue;
      const b = absBox(tpl.elements, e.id)!;
      v.push(b.x, b.x + b.w / 2, b.x + b.w); h.push(b.y, b.y + b.h / 2, b.y + b.h);
    }
    return { v, h };
  }, [tpl.elements, sel, W, H]);
  const snap = (vals: number[], to: number[], tol: number) => {
    let best: { d: number; at: number; off: number } | null = null;
    for (const a of vals) for (const t of to) { const d = Math.abs(a - t); if (d <= tol && (!best || d < best.d)) best = { d, at: t, off: t - a }; }
    return best;
  };

  const startDrag = (ev: React.PointerEvent, kind: Drag['kind'], handle?: string) => {
    ev.stopPropagation();
    (ev.target as HTMLElement).setPointerCapture(ev.pointerId);
    const ids = sel.length ? sel : [];
    const start = ids.map((id) => { const l = flat(tpl.elements).find((x) => x.e.id === id)!.e; return { id, x: l.x, y: l.y, w: l.w, h: l.h }; });
    setDrag({ kind, handle, sx: ev.clientX, sy: ev.clientY, start, moved: false });
  };
  const onPointerMove = (ev: React.PointerEvent) => {
    if (!drag || !drag.start.length) return;
    let dx = (ev.clientX - drag.sx) / k, dy = (ev.clientY - drag.sy) / k;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 2 / k) return;
    const free = ev.altKey, tol = 6 / k;
    const gv: number[] = [], gh: number[] = [];
    if (drag.kind === 'move') {
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (!free && drag.start.length === 1) {
        const s = drag.start[0], o = parentOrigin(tpl.elements, s.id);
        const ax = o.x + s.x + dx, ay = o.y + s.y + dy;
        const sv = snap([ax, ax + s.w / 2, ax + s.w], targets.v, tol), sh = snap([ay, ay + s.h / 2, ay + s.h], targets.h, tol);
        if (sv) { dx += sv.off; gv.push(sv.at); }
        if (sh) { dy += sh.off; gh.push(sh.at); }
      }
      onMove(drag.start.map((s) => ({ ...s, x: Math.round(s.x + dx), y: Math.round(s.y + dy) })), !drag.moved);
    } else {
      const s = drag.start[0], hd = drag.handle ?? 'se', o = parentOrigin(tpl.elements, s.id);
      let { x, y, w, h } = s;
      if (hd.includes('e')) w = s.w + dx;
      if (hd.includes('s')) h = s.h + dy;
      if (hd.includes('w')) { w = s.w - dx; x = s.x + dx; }
      if (hd.includes('n')) { h = s.h - dy; y = s.y + dy; }
      if (ev.shiftKey && s.w && s.h) { // the same proportions
        const r = s.w / s.h;
        if (hd === 'n' || hd === 's') { w = h * r; } else if (hd === 'e' || hd === 'w') { h = w / r; } else if (Math.abs(w / s.w) > Math.abs(h / s.h)) h = w / r; else w = h * r;
        if (hd.includes('w')) x = s.x + s.w - w;
        if (hd.includes('n')) y = s.y + s.h - h;
      }
      if (!free && !ev.shiftKey) {
        if (hd.includes('e')) { const sv = snap([o.x + x + w], targets.v, tol); if (sv) { w += sv.off; gv.push(sv.at); } }
        if (hd.includes('w')) { const sv = snap([o.x + x], targets.v, tol); if (sv) { x += sv.off; w -= sv.off; gv.push(sv.at); } }
        if (hd.includes('s')) { const sh = snap([o.y + y + h], targets.h, tol); if (sh) { h += sh.off; gh.push(sh.at); } }
        if (hd.includes('n')) { const sh = snap([o.y + y], targets.h, tol); if (sh) { y += sh.off; h -= sh.off; gh.push(sh.at); } }
      }
      if (w < 1) { w = 1; } if (h < 1) { h = 1; }
      onMove([{ id: s.id, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }], !drag.moved);
    }
    setGuides({ v: gv, h: gh });
    if (!drag.moved) setDrag({ ...drag, moved: true });
  };
  const endDrag = () => { setDrag(null); setGuides({ v: [], h: [] }); };

  const bgStyle: React.CSSProperties = bg === 'black' ? { background: '#000' } : bg === 'grey' ? { background: '#5a5f68' } : bg === 'white' ? { background: '#fff' } : bg === 'image' && bgImage ? { background: `#000 url("${bgImage}") center / cover no-repeat` } : {};
  const one = sel.length === 1 ? boxOf(sel[0]) : null;
  const hs = 9 / k; // handle size in stage pixels, the same on screen at any zoom

  return (
    <div ref={wrap} className="relative h-full w-full overflow-auto bg-ink-950" onPointerDown={() => onSelect([], false)}>
      <div style={{ width: W * k, height: H * k, margin: `${Math.max(16, (size.h - H * k) / 2)}px auto`, position: 'relative' }}>
        <div className={bg === 'checker' ? 'checker' : ''} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, transform: `scale(${k})`, transformOrigin: '0 0', boxShadow: '0 0 0 1px rgba(255,255,255,.12), 0 10px 40px rgba(0,0,0,.5)', overflow: 'hidden', ...bgStyle }}>
          <div ref={host} style={{ position: 'absolute', inset: 0 }} />
        </div>
        {/* the boxes over it, in screen pixels of the stage */}
        <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, transform: `scale(${k})`, transformOrigin: '0 0' }}
          onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
          {safe && <>
            <div style={{ position: 'absolute', left: W * 0.05, top: H * 0.05, width: W * 0.9, height: H * 0.9, border: `${1 / k}px dashed rgba(255,200,0,.45)`, pointerEvents: 'none' }} />
            <div style={{ position: 'absolute', left: W * 0.1, top: H * 0.1, width: W * 0.8, height: H * 0.8, border: `${1 / k}px dashed rgba(0,200,255,.4)`, pointerEvents: 'none' }} />
          </>}
          {items.map(({ e }) => {
            const b = boxOf(e.id)!;
            const on = sel.includes(e.id);
            return (
              <div key={e.id} title={e.name}
                onPointerDown={(ev) => { ev.stopPropagation(); if (ev.button !== 0) return; const add = ev.shiftKey || ev.metaKey || ev.ctrlKey; if (!on || add) onSelect([e.id], add); if (!add) { const ids = on ? sel : [e.id]; (ev.target as HTMLElement).setPointerCapture(ev.pointerId); const start = ids.map((id) => { const l = flat(tpl.elements).find((x) => x.e.id === id)!.e; return { id, x: l.x, y: l.y, w: l.w, h: l.h }; }); setDrag({ kind: 'move', sx: ev.clientX, sy: ev.clientY, start, moved: false }); } }}
                onDoubleClick={() => onDouble?.(e.id)}
                style={{ position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h, cursor: 'move', outline: on ? `${2 / k}px solid rgb(var(--accent-400))` : undefined, background: on ? 'rgba(80,160,255,.04)' : undefined }}
                className={on ? '' : 'hover:outline hover:outline-1 hover:outline-sky-300/60'} />
            );
          })}
          {one && HANDLES.map((hd) => {
            const x = one.x + (hd.includes('w') ? 0 : hd.includes('e') ? one.w : one.w / 2) - hs / 2;
            const y = one.y + (hd.includes('n') ? 0 : hd.includes('s') ? one.h : one.h / 2) - hs / 2;
            return <div key={hd} onPointerDown={(ev) => startDrag(ev, 'resize', hd)} style={{ position: 'absolute', left: x, top: y, width: hs, height: hs, background: '#fff', border: `${1 / k}px solid rgb(var(--accent-500))`, borderRadius: 2 / k, cursor: cursor[hd] }} />;
          })}
          {guides.v.map((x, i) => <div key={`v${i}`} style={{ position: 'absolute', left: x, top: 0, width: 1 / k, height: H, background: '#ff3d9a', pointerEvents: 'none' }} />)}
          {guides.h.map((y, i) => <div key={`h${i}`} style={{ position: 'absolute', top: y, left: 0, height: 1 / k, width: W, background: '#ff3d9a', pointerEvents: 'none' }} />)}
          {one && drag?.moved && <div style={{ position: 'absolute', left: one.x, top: one.y + one.h + 6 / k, fontSize: 11 / k, padding: `${2 / k}px ${5 / k}px`, background: 'rgba(0,0,0,.75)', color: '#fff', borderRadius: 3 / k, whiteSpace: 'nowrap', pointerEvents: 'none' }}>{Math.round(one.x)}, {Math.round(one.y)} · {Math.round(one.w)} × {Math.round(one.h)}</div>}
        </div>
      </div>
    </div>
  );
}

export type { GfxElement };
