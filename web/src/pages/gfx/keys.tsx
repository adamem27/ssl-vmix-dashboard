// The keyboard shortcuts of the HTML graphics, edited like those of the 3D panel: "?" opens the list, click a key and
// press the new one. A key is a place on the keyboard (KeyboardEvent.code), alone or with Shift ("S+KeyR"). Only what
// differs from the built-in keys is kept, with the graphics' settings, so it goes with them to another computer.
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Button, cx, Modal, useToast } from '../../components/ui';
import { type GfxConfig, type GfxSummary, useGfx } from './data';

export interface Command {
  id: string; group: string; label: string;
  /** the built-in key; '' = none */
  def: string;
  run: () => void;
  /** goes on while the key is held */
  repeat?: boolean;
}
/** A row of the list that is not a command: the key of a playlist item, kept with the item. */
export interface OwnKey { id: string; label: string; key: string }

/** Playlist items saved earlier hold "1" for the key 1. */
export const norm = (k: string | undefined) => (!k ? '' : /^\d$/.test(k) ? `Digit${k}` : k);
export const combo = (e: KeyboardEvent) => (e.shiftKey ? 'S+' : '') + e.code;
const NAMES: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Slash: '/', Comma: ',', Period: '.', Semicolon: ';', Quote: "'", Backquote: '`', Minus: '-', Equal: '=',
  PageUp: 'Page Up', PageDown: 'Page Down', Delete: 'Del', Insert: 'Ins', NumpadEnter: 'Num Enter', NumpadAdd: 'Num +', NumpadSubtract: 'Num −', NumpadMultiply: 'Num *', NumpadDivide: 'Num /', NumpadDecimal: 'Num .', IntlBackslash: '<',
};
export function keyName(k: string | undefined): string {
  const n = norm(k);
  if (!n) return '';
  const shift = n.startsWith('S+'), c = shift ? n.slice(2) : n;
  return (shift ? 'Shift+' : '') + (NAMES[c] ?? c.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num '));
}
const REFUSED = /^(Tab|CapsLock|NumLock|ScrollLock|PrintScreen|Pause|ContextMenu|Fn|Power|Unidentified|)$|^(Media|Audio|Browser|Launch)/;
const MODIFIER = /^(Shift|Control|Alt|Meta|OS)(Left|Right)?$/;

/** The keys as set, and a way to change them. */
export function useKeys() {
  const gfx = useGfx(), qc = useQueryClient();
  const own = gfx.data?.config.keys ?? {};
  const keyOf = (c: { id: string; def: string }) => own[c.id] ?? c.def;
  const save = async (keys: Record<string, string>) => {
    qc.setQueryData<GfxSummary>(['gfx'], (o) => o && { ...o, config: { ...o.config, keys } });
    try { const config = await api.put<GfxConfig>('/api/gfx/config', { keys }); qc.setQueryData<GfxSummary>(['gfx'], (o) => o && { ...o, config }); }
    catch (e) { void qc.invalidateQueries({ queryKey: ['gfx'] }); throw e; }
  };
  return { own, keyOf, save };
}

/** Runs the commands of a page. `first` sees a key before them (the keys of the playlist items). */
export function useCommands(commands: Command[], opts: { first?: (key: string) => (() => void) | undefined; help: () => void; fixed?: (e: KeyboardEvent, typing: boolean) => boolean }) {
  const { keyOf } = useKeys();
  const ref = useRef<(e: KeyboardEvent) => void>(() => undefined);
  ref.current = (e) => {
    const t = e.target as HTMLElement | null;
    const typing = !!t && ((/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !/^(checkbox|radio|range|button)$/.test((t as HTMLInputElement).type)) || t.isContentEditable);
    if (document.querySelector('[role="dialog"]')) return; // a window is open: its keys only
    if (opts.fixed?.(e, typing)) { e.preventDefault(); return; }
    if (typing || e.metaKey || e.ctrlKey || e.altKey || MODIFIER.test(e.code)) return;
    if (e.key === '?') { e.preventDefault(); opts.help(); return; }
    const k = combo(e), c = commands.find((x) => keyOf(x) === k), f = opts.first?.(k) ?? c?.run;
    if (!f) return;
    e.preventDefault();
    if (e.repeat && !c?.repeat) return; // a key held down is one press
    f();
  };
  useEffect(() => { const f = (e: KeyboardEvent) => ref.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);
}

/** One key: click, then press the new one. Backspace: no key. Esc: as it was. */
export function KeyButton({ value, onKey, label }: { value: string; onKey: (k: string) => void; label: string }) {
  const [wait, setWait] = useState(false), [why, setWhy] = useState('');
  const cb = useRef(onKey); cb.current = onKey;
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!wait) return;
    const down = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopImmediatePropagation();
      if (MODIFIER.test(e.code)) { if (!/^Shift/.test(e.code)) setWhy('Ctrl, Alt and ⌘ stay with the system'); return; }
      if (e.ctrlKey || e.altKey || e.metaKey) { setWhy('Ctrl, Alt and ⌘ stay with the system'); return; }
      if (e.code === 'Escape' && !e.shiftKey) { setWait(false); return; }
      if (e.key === '?' || REFUSED.test(e.code)) { setWhy(e.key === '?' ? '? opens this list' : 'This key cannot be used'); return; }
      setWait(false); cb.current(e.code === 'Backspace' ? '' : combo(e));
    };
    // Space and Enter would press the button again on the way up
    const up = (e: KeyboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); };
    const away = (e: MouseEvent) => { if (!btn.current?.contains(e.target as Node)) setWait(false); };
    addEventListener('keydown', down, true); addEventListener('keyup', up, true); addEventListener('mousedown', away, true);
    return () => { removeEventListener('keydown', down, true); setTimeout(() => removeEventListener('keyup', up, true), 300); removeEventListener('mousedown', away, true); };
  }, [wait]);
  return (
    <span className="inline-flex items-center gap-2">
      {wait && why && <span className="text-xs text-amber-300">{why}</span>}
      <button ref={btn} type="button" onClick={() => { setWhy(''); setWait(!wait); }} aria-label={`Key of ${label}: ${keyName(value) || 'none'}`} title="Click, then press the new key. Backspace: no key. Esc: as it was."
        className={cx('h-7 min-w-14 whitespace-nowrap rounded border px-2 font-mono text-xs font-semibold', wait ? 'border-accent-500 bg-accent-500/20 text-accent-200' : value ? 'border-ink-600 bg-ink-850 text-ink-100 hover:border-accent-500' : 'border-dashed border-ink-700 text-ink-500 hover:border-accent-500')}>{wait ? 'press…' : keyName(value) || '—'}</button>
    </span>
  );
}

/** The list of every shortcut of a page. */
export function KeysWindow({ open, onClose, title, commands, items, itemsTitle, saveItems, fixed }: {
  open: boolean; onClose: () => void; title: string; commands: Command[]; items?: OwnKey[]; itemsTitle?: string;
  /** item id → its new key */
  saveItems?: (keys: Record<string, string>) => Promise<unknown>; fixed: [string, string][];
}) {
  const { own, keyOf, save } = useKeys(), toast = useToast();
  const [q, setQ] = useState(''), [note, setNote] = useState(''), [sure, setSure] = useState(false);
  const [last, setLast] = useState<{ own: Record<string, string>; items: Record<string, string> } | null>(null);
  useEffect(() => { if (open) { setNote(''); setLast(null); setQ(''); setSure(false); } }, [open]);
  type Row = { id: string; label: string; group: string; key: string; def?: string };
  const rows: Row[] = [...(items ?? []).map((i) => ({ id: i.id, label: i.label, group: itemsTitle ?? 'Playlist', key: norm(i.key) })), ...commands.map((c) => ({ ...c, key: keyOf(c) }))];
  const write = async (keys: Record<string, string>, its: Record<string, string>, text: string, undo = true) => {
    const before = { own, items: Object.fromEntries((items ?? []).filter((i) => i.id in its).map((i) => [i.id, i.key])) };
    try {
      if (keys !== own) await save(keys);
      if (Object.keys(its).length) await saveItems?.(its);
      setNote(text); setLast(undo ? before : null);
    } catch (e) { toast.error(e); }
  };
  /** The new command takes the key; whatever had it is left without one. */
  const set = (r: Row, k: string) => {
    if (k === r.key) return;
    const had = k ? rows.filter((x) => x.id !== r.id && x.key === k) : [];
    let keys = own; const its: Record<string, string> = {};
    for (const [x, v] of [...had.map((x) => [x, ''] as const), [r, k] as const]) {
      if (x.def === undefined) { its[x.id] = v; continue; }
      keys = { ...keys, [x.id]: v };
      if (v === x.def) delete keys[x.id];
    }
    void write(keys, its, had.length ? `${keyName(k)} was “${had.map((x) => x.label).join('”, “')}”, which has no key now.` : `“${r.label}”: ${keyName(k) || 'no key'}.`);
  };
  const resetAll = () => {
    if (!sure) { setSure(true); setTimeout(() => setSure(false), 3000); return; }
    setSure(false);
    const ids = new Set(commands.map((c) => c.id));
    void write(Object.fromEntries(Object.entries(own).filter(([id]) => !ids.has(id))), {}, 'The built-in keys are back. The keys of the playlist graphics stay.');
  };
  const show = rows.filter((r) => !q || `${r.group} ${r.label} ${keyName(r.key)}`.toLowerCase().includes(q.toLowerCase()));
  const groups = [...new Set(show.map((r) => r.group))];
  const twice = (r: Row) => r.key && rows.some((x) => x.id !== r.id && x.key === r.key);
  return (
    <Modal open={open} onClose={onClose} title={title} wide footer={<>
      <span className="mr-auto self-center text-sm text-ink-300" role="status">{note}</span>
      {last && <Button size="sm" onClick={() => void write(last.own, last.items, 'Undone.', false)}>Undo</Button>}
      <Button size="sm" variant={sure ? 'danger' : 'ghost'} onClick={resetAll}>{sure ? 'Press again to reset all' : 'Reset all'}</Button>
    </>}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input className="input !h-8 !w-64 !py-0" placeholder="Find a command or a key" value={q} onChange={(e) => setQ(e.target.value)} />
        <p className="text-sm text-ink-400">Click a key, then press the new one. Backspace: no key. Esc: as it was.</p>
      </div>
      <div className="gap-x-6 md:columns-2">
        {groups.map((g) => (
          <section key={g} className="mb-4 break-inside-avoid">
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-400">{g}</h3>
            {show.filter((r) => r.group === g).map((r) => (
              <div key={r.id} className="flex min-h-8 items-center gap-2 border-b border-ink-850 py-0.5 text-sm">
                <span className="min-w-0 flex-1 text-ink-200">{r.label}{twice(r) && <span className="ml-1.5 text-xs text-amber-300">key used twice</span>}</span>
                {r.def !== undefined && r.key !== r.def && <button className="px-1 text-ink-400 hover:text-ink-100" onClick={() => set(r, r.def!)} aria-label={`Built-in key of ${r.label}`} title={`Back to the built-in key${r.def ? ` (${keyName(r.def)})` : ''}`}>↺</button>}
                <KeyButton value={r.key} label={r.label} onKey={(k) => set(r, k)} />
              </div>
            ))}
          </section>
        ))}
        {!q && <section className="mb-4 break-inside-avoid">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-400">Always the same</h3>
          {fixed.map(([k, l]) => <div key={k} className="flex min-h-7 items-center gap-2 border-b border-ink-850 py-0.5 text-sm"><span className="flex-1 text-ink-400">{l}</span><span className="font-mono text-xs text-ink-400">{k}</span></div>)}
        </section>}
      </div>
    </Modal>
  );
}
