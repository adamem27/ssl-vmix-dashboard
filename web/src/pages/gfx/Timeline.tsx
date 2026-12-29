// The timeline of the In or the Out: one bar per element; drag a bar to start it later, its right end to make it
// longer. The playhead shows any moment of the animation on the stage.
import { useMemo, useRef, useState } from 'react';
import { cx } from '../../components/ui';
import { flat } from '../../gfx/tree';
import type { Anim, GfxElement, GfxTemplate } from '../../gfx/types';

export function Timeline({ open, onOpen, onStandard, tpl, phase, setPhase, time, setTime, sel, onSelect, onAnim, onPlay, playing }: {
  open: boolean; onOpen: (v: boolean) => void; onStandard: () => void;
  tpl: GfxTemplate; phase: 'in' | 'out'; setPhase: (p: 'in' | 'out') => void;
  time: number | null; setTime: (t: number | null) => void;
  sel: string[]; onSelect: (id: string) => void;
  onAnim: (id: string, a: Partial<Anim>, start: boolean) => void;
  onPlay: () => void; playing: boolean;
}) {
  const rows = useMemo(() => flat(tpl.elements), [tpl.elements]);
  const total = useMemo(() => {
    let m = 1500;
    for (const { e } of rows) { const a = e[phase]; if (a && a.preset !== 'none') m = Math.max(m, (a.delay || 0) + (a.dur || 0) + (e.type === 'list' ? ((e.max ?? 8) - 1) * (a.stagger || 0) : 0)); }
    return Math.ceil((m + 400) / 500) * 500;
  }, [rows, phase]);
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; mode: 'move' | 'end'; sx: number; a: Anim } | null>(null);
  const pxPerMs = () => (track.current?.clientWidth ?? 600) / total;
  const msAt = (clientX: number) => { const r = track.current!.getBoundingClientRect(); return Math.max(0, Math.min(total, ((clientX - r.left) / r.width) * total)); };
  const snap = (v: number, fine: boolean) => Math.max(0, Math.round(v / (fine ? 10 : 50)) * (fine ? 10 : 50));

  const ticks: number[] = [];
  for (let t = 0; t <= total; t += 100) ticks.push(t);
  const NAME_W = 170;

  return (
    <div className="flex h-full min-h-0 flex-col border-t border-ink-800 bg-ink-900 text-xs select-none">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-ink-800 px-2">
        <div className="flex rounded-md border border-ink-700 p-0.5" role="radiogroup" aria-label="Animation">
          {(['in', 'out'] as const).map((p) => <button key={p} role="radio" aria-checked={phase === p} onClick={() => { setPhase(p); setTime(0); }} className={cx('rounded px-2.5 py-0.5 font-semibold uppercase', phase === p ? 'bg-accent-500 text-onaccent' : 'text-ink-400 hover:text-ink-100')}>{p}</button>)}
        </div>
        <button onClick={onPlay} className="inline-flex h-7 items-center gap-1 rounded-md border border-ink-700 bg-ink-850 px-2.5 font-semibold text-ink-100 hover:bg-ink-800" title="Play (Space)">{playing ? '■ Stop' : `▶ Play ${phase === 'in' ? 'In' : 'Out'}`}</button>
        <button onClick={() => setTime(null)} className={cx('h-7 rounded-md px-2 hover:bg-ink-800', time === null ? 'text-accent-300' : 'text-ink-400')} title="Show the graphic as it stays on air">End frame</button>
        <button onClick={onStandard} className="h-7 rounded-md px-2 text-ink-300 hover:bg-ink-800" title="One click: every element gets an In and an Out that go well together">Standard animation</button>
        <span className="ml-auto tabular-nums text-ink-500">{time === null ? 'on air' : `${(time / 1000).toFixed(2)} s`} · {phase === 'in' ? 'In' : 'Out'} lasts {(((tpl.timing?.[phase]) ?? 0) / 1000).toFixed(2)} s</span>
        <button onClick={() => onOpen(!open)} aria-expanded={open} className="h-7 rounded-md border border-ink-700 px-2 text-ink-300 hover:bg-ink-800" title="When each element comes in and goes out">{open ? '▾' : '▴'} Timeline</button>
      </div>
      {open && <div className="relative min-h-0 flex-1 overflow-y-auto" onPointerMove={(ev) => {
        if (!drag) return;
        const d = (ev.clientX - drag.sx) / pxPerMs(), fine = ev.altKey;
        if (drag.mode === 'move') onAnim(drag.id, { delay: snap(drag.a.delay + d, fine) }, false);
        else onAnim(drag.id, { dur: Math.max(50, snap(drag.a.dur + d, fine)) }, false);
      }} onPointerUp={() => setDrag(null)}>
        {/* the ruler */}
        <div className="sticky top-0 z-10 flex h-6 border-b border-ink-800 bg-ink-900">
          <div style={{ width: NAME_W }} className="shrink-0 border-r border-ink-800" />
          <div ref={track} className="relative flex-1 cursor-col-resize" onPointerDown={(ev) => { (ev.target as HTMLElement).setPointerCapture(ev.pointerId); setTime(msAt(ev.clientX)); }} onPointerMove={(ev) => { if (ev.buttons === 1 && !drag) setTime(msAt(ev.clientX)); }}>
            {ticks.map((t) => <div key={t} className={cx('absolute bottom-0 border-l', t % 500 === 0 ? 'h-3 border-ink-500' : 'h-1.5 border-ink-700')} style={{ left: `${(t / total) * 100}%` }}>{t % 500 === 0 && <span className="absolute -top-0.5 left-1 text-[10px] text-ink-500">{(t / 1000).toFixed(1)}</span>}</div>)}
          </div>
        </div>
        {rows.map(({ e, depth }) => <Row key={e.id} e={e} depth={depth} phase={phase} total={total} sel={sel.includes(e.id)} nameW={NAME_W} onSelect={onSelect} onDrag={(mode, sx) => { onAnim(e.id, {}, true); setDrag({ id: e.id, mode, sx, a: { ...e[phase] } }); }} />)}
        {!rows.length && <p className="p-4 text-ink-500">Add elements: each gets a bar here.</p>}
        {time !== null && <div className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-rose-400" style={{ left: `calc(${NAME_W}px + (100% - ${NAME_W}px) * ${time / total})` }} />}
      </div>}
    </div>
  );
}

function Row({ e, depth, phase, total, sel, nameW, onSelect, onDrag }: { e: GfxElement; depth: number; phase: 'in' | 'out'; total: number; sel: boolean; nameW: number; onSelect: (id: string) => void; onDrag: (mode: 'move' | 'end', sx: number) => void }) {
  const a = e[phase];
  const on = a && a.preset !== 'none' && a.dur > 0;
  const rows = e.type === 'list' ? (e.max ?? 8) : 1;
  const extra = on && rows > 1 ? (rows - 1) * (a.stagger || 0) : 0;
  return (
    <div className={cx('flex h-7 border-b border-ink-850', sel && 'bg-accent-500/10')}>
      <button style={{ width: nameW, paddingLeft: 8 + depth * 12 }} className={cx('shrink-0 truncate border-r border-ink-800 pr-2 text-left', sel ? 'text-accent-300' : 'text-ink-300', e.hidden && 'opacity-50')} onClick={() => onSelect(e.id)}>{e.name}</button>
      <div className="relative flex-1">
        {on ? (
          <div className={cx('absolute top-1 bottom-1 rounded', sel ? 'bg-accent-500' : 'bg-ink-600 hover:bg-ink-500')} style={{ left: `${((a.delay || 0) / total) * 100}%`, width: `${((a.dur + extra) / total) * 100}%`, cursor: 'grab' }}
            onPointerDown={(ev) => { ev.stopPropagation(); (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId); onSelect(e.id); onDrag('move', ev.clientX); }} title={`${a.preset} · starts ${a.delay} ms · lasts ${a.dur} ms${extra ? ` · rows ${a.stagger} ms apart` : ''}`}>
            {extra > 0 && <div className="absolute inset-y-0 right-0 rounded-r bg-[repeating-linear-gradient(45deg,transparent_0_3px,rgba(0,0,0,.25)_3px_6px)]" style={{ width: `${(extra / (a.dur + extra)) * 100}%` }} />}
            <span className={cx('pointer-events-none absolute inset-0 truncate px-1.5 text-[10px] font-semibold leading-5', sel ? 'text-onaccent' : 'text-white/90')}>{a.preset}</span>
            <div className="absolute inset-y-0 right-0 w-2 cursor-ew-resize" onPointerDown={(ev) => { ev.stopPropagation(); (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId); onSelect(e.id); onDrag('end', ev.clientX); }} />
          </div>
        ) : <span className="absolute left-2 top-1.5 text-[10px] text-ink-600">no {phase === 'in' ? 'In' : 'Out'} · stays as it is</span>}
      </div>
    </div>
  );
}
