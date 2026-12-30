// The layers of a graphic, worked as in the GTZIP editor: the front one on top, drag to reorder or onto a group to put
// it inside, double-click to rename, eye and lock on each row.
import { useMemo, useRef, useState } from 'react';
import { cx } from '../../components/ui';
import type { GfxElement } from '../../gfx/types';

const ICON: Record<string, [string, string]> = { rect: ['▭', 'text-violet-300'], text: ['T', 'text-sky-300'], image: ['◩', 'text-emerald-300'], list: ['☰', 'text-amber-300'], ticker: ['⇢', 'text-sky-300'], clock: ['◷', 'text-sky-300'], group: ['▣', 'text-amber-300'], video: ['▶', 'text-emerald-300'] };
type Where = 'above' | 'below' | 'into';

export function Layers({ els, sel, setSel, onPatch, onRename, onMove }: { els: GfxElement[]; sel: string[]; setSel: (s: string[]) => void; onPatch: (id: string, p: Partial<GfxElement>) => void; onRename: (e: GfxElement, name: string) => void; onMove: (ids: string[], target: string, where: Where) => void }) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; where: Where } | null>(null);
  const drag = useRef<string[] | null>(null);
  const last = useRef<string | null>(null);
  const f = filter.trim().toLowerCase();
  const rows = useMemo(() => {
    const out: { e: GfxElement; depth: number }[] = [];
    const walk = (list: GfxElement[], depth: number) => { for (const e of [...list].reverse()) { if (!f || e.name.toLowerCase().includes(f)) out.push({ e, depth: f ? 0 : depth }); if (e.children && (f || !closed.has(e.id))) walk(e.children, depth + 1); } };
    walk(els, 0);
    return out;
  }, [els, closed, f]);
  const click = (ev: React.MouseEvent, id: string) => {
    const a = rows.findIndex((r) => r.e.id === last.current), b = rows.findIndex((r) => r.e.id === id);
    if (ev.shiftKey && a >= 0) setSel([...new Set([...sel, ...rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.e.id)])]);
    else if (ev.ctrlKey || ev.metaKey) setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
    else setSel([id]);
    last.current = id;
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-ink-800 px-2 py-1">
        <span className="text-xs font-semibold text-ink-400">Layers</span>
        <input className="ml-auto w-28 rounded bg-transparent px-1.5 py-0.5 text-xs outline-none ring-1 ring-ink-800 placeholder:text-ink-600 focus:ring-accent-500" placeholder="Filter…" aria-label="Filter layers" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <ul className="min-h-0 flex-1 overflow-auto py-1 text-xs" aria-label="Layers">
        {rows.map(({ e, depth }) => {
          const box = e.type === 'group' || e.type === 'list', o = over?.id === e.id ? over.where : null, [icon, tone] = ICON[e.type] ?? ['•', ''];
          return (
            <li key={e.id} data-layer={e.name} draggable={editing !== e.id && !f}
              onDragStart={(ev) => { drag.current = sel.includes(e.id) ? sel : [e.id]; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', e.name); }}
              onDragEnd={() => { drag.current = null; setOver(null); }}
              onDragOver={(ev) => {
                if (!drag.current || drag.current.includes(e.id)) return;
                ev.preventDefault();
                const r = ev.currentTarget.getBoundingClientRect(), y = (ev.clientY - r.top) / r.height;
                const where = box && y > 0.3 && y < 0.7 ? 'into' : y < 0.5 ? 'above' : 'below';
                if (o !== where) setOver({ id: e.id, where });
              }}
              onDrop={(ev) => { ev.preventDefault(); const ids = drag.current; drag.current = null; setOver(null); if (ids?.length && o) onMove(ids, e.id, o); }}
              className={cx('group relative flex items-center gap-1 pr-1.5', sel.includes(e.id) ? 'bg-accent-600/30 text-ink-50' : 'text-ink-200 hover:bg-ink-800', o === 'into' && 'outline outline-1 -outline-offset-1 outline-accent-400')} style={{ paddingLeft: 4 + depth * 12 }}>
              {o === 'above' && <span className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-accent-400" />}
              {o === 'below' && <span className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-accent-400" />}
              {box && !f ? <button className="w-4 shrink-0 text-ink-500" aria-label={closed.has(e.id) ? 'Open' : 'Close'} onClick={() => setClosed((c) => { const n = new Set(c); if (!n.delete(e.id)) n.add(e.id); return n; })}>{closed.has(e.id) ? '▸' : '▾'}</button> : <span className="w-4 shrink-0" />}
              <span className={cx('w-4 shrink-0 text-center', tone)}>{icon}</span>
              {editing === e.id
                ? <input autoFocus defaultValue={e.name} aria-label="Layer name" className="min-w-0 flex-1 rounded bg-ink-950 px-1 py-0.5 text-xs outline-none ring-1 ring-accent-500" onFocus={(ev) => ev.target.select()}
                    onBlur={(ev) => { setEditing(null); const v = ev.target.value.trim(); if (v && v !== e.name) onRename(e, v); }}
                    onKeyDown={(ev) => { if (ev.key === 'Enter') ev.currentTarget.blur(); if (ev.key === 'Escape') { ev.currentTarget.value = e.name; ev.currentTarget.blur(); } }} />
                : <button className={cx('min-w-0 flex-1 truncate py-1.5 text-left', e.hidden && 'text-ink-500 line-through', e.locked && 'italic')} onClick={(ev) => click(ev, e.id)} onDoubleClick={() => setEditing(e.id)} title="Double-click to rename · drag to reorder, drop on a group to put it inside">{e.name}</button>}
              <button className={cx('grid w-4 place-items-center', e.locked ? 'text-amber-300' : 'invisible text-ink-500 hover:text-ink-200 group-hover:visible')} title={e.locked ? 'Locked: cannot be moved on the stage. Click to unlock' : 'Lock'} onClick={() => onPatch(e.id, { locked: !e.locked })}>
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d={e.locked ? 'M8 11V7a4 4 0 0 1 8 0v4' : 'M8 11V7a4 4 0 0 1 7.5-2'} /></svg>
              </button>
              <button className={cx('grid w-4 place-items-center', e.hidden ? 'text-ink-600' : 'text-ink-400 hover:text-ink-100')} title={e.hidden ? 'Hidden, not drawn on air. Click to show' : 'Hide'} onClick={() => onPatch(e.id, { hidden: !e.hidden })}>
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />{e.hidden ? <path d="M4 4l16 16" /> : <circle cx="12" cy="12" r="3" />}</svg>
              </button>
            </li>
          );
        })}
        {!rows.length && <li className="px-3 py-4 text-ink-500">{f ? 'No layer has this name.' : 'Nothing here yet. Add a box, a text or a table from data above.'}</li>}
      </ul>
    </div>
  );
}
