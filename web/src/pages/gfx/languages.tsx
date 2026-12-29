// Many languages at once: one take goes to every output, and each output shows the texts of its own language. Here are
// the parts that fill them in: the outputs picker, the form with a tab per language, and the table of every text.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import { Switch } from '../../components/kit';
import { Button, cx, Empty, useConfirm, useToast } from '../../components/ui';
import type { ChannelDef, GfxField, GfxTemplate, LangValues, Playlist } from '../../gfx/types';
import { useGfx, useGfxActions } from './data';
import { FieldInput } from './parts';

/** The outputs used today. */
export const inUse = (channels: ChannelDef[]) => channels.filter((c) => !c.off);
const READY: [string, string][] = [['eng', 'ENG'], ['esp', 'ESP'], ['por', 'PT'], ['pol', 'POL'], ['fra', 'FRA'], ['ger', 'GER'], ['ita', 'ITA']];

/** The languages of the event: add any, switch off the ones not used today, put them in order. */
export function LanguagesSetup() {
  const gfx = useGfx(), acts = useGfxActions(), toast = useToast(), { ask, dialog } = useConfirm();
  const chs = gfx.data!.config.channels;
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const put = async (channels: ChannelDef[]) => { setBusy(true); try { await api.put('/api/gfx/config', { channels }); } catch (e) { toast.error(e); } finally { await acts.refresh(); setBusy(false); } };
  const set = (id: string, p: Partial<ChannelDef>) => void put(chs.map((c) => (c.id === id ? { ...c, ...p } : c)));
  const add = (label: string, ready?: string) => {
    const n = label.trim();
    if (!n) return;
    if (chs.some((c) => c.name.toLowerCase() === n.toLowerCase())) { toast.error(new Error(`${n} is already in the list.`)); return; }
    // the address is short and stays the same when the name changes
    const base = ready ?? (n.normalize('NFD').replace(/[^A-Za-z0-9]/g, '').toLowerCase().slice(0, 8) || 'lang');
    let id = base;
    for (let i = 2; /^preview/.test(id) || chs.some((c) => c.id === id || c.lang === id); i++) id = `${/^preview/.test(base) ? 'lang' : base}${i}`;
    setName('');
    void put([...chs, { id, name: n, lang: id, width: 1920, height: 1080 }]);
  };
  const del = async (c: ChannelDef) => { if (await ask(`Remove ${c.name}?`, 'Its address then shows the main texts. To leave it out only for today, switch it off instead.', 'Remove')) void put(chs.filter((x) => x.id !== c.id)); };
  const free = READY.filter(([id, n]) => !chs.some((c) => c.id === id || c.name.toUpperCase() === n));
  return (
    <div className="card p-4">
      {dialog}
      <h2 className="font-semibold text-ink-50">Languages</h2>
      <p className="mt-0.5 text-sm text-ink-400">{chs.length < 2 ? 'One language: nothing to set. Add another one only when a second stream needs its own texts.' : 'The others show the main text where they have none of their own. Switched off, a language is gone from Live, but its texts and address are kept.'}</p>
      <ul className="mt-3 max-w-2xl divide-y divide-ink-800">
        {chs.map((c) => (
          <li key={c.id} className="flex h-11 items-center gap-2 text-sm">
            <input key={c.name} className={cx('input !h-8 !w-40 !py-0 font-semibold', c.off && 'opacity-50')} defaultValue={c.name} maxLength={40} aria-label={`Name of ${c.id}`} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) set(c.id, { name: v }); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
            <code className="min-w-0 flex-1 truncate text-xs text-ink-500">/gfx/output?ch={c.id}</code>
            {c.id === 'program' ? <span className="text-xs text-ink-500">main language</span> : <>
              <span className="w-44 shrink-0"><Switch on={!c.off} onChange={(on) => !busy && set(c.id, { off: on ? undefined : true })}><span className={c.off ? 'text-ink-500' : ''}>{c.name} used today</span></Switch></span>
              <button className="px-1.5 text-ink-500 hover:text-red-300" onClick={() => void del(c)} aria-label={`Remove ${c.name}`}>✕</button></>}
          </li>
        ))}
      </ul>
      <form className="mt-3 flex flex-wrap items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); add(name); }}>
        <input className="input !h-8 !w-52 !py-0" placeholder="Any language, e.g. NOR" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-label="New language" />
        <Button size="sm" type="submit" disabled={!name.trim() || busy}>Add</Button>
        {free.length > 0 && <span className="ml-2 text-xs text-ink-500">or</span>}
        {free.map(([id, n]) => <Button key={id} size="sm" type="button" variant="ghost" disabled={busy} onClick={() => add(n, id)}>+ {n}</Button>)}
      </form>
    </div>
  );
}

export interface Language { id: string; name: string }
/** The languages of the outputs, without the main one. */
export function languagesOf(channels: ChannelDef[]): Language[] {
  const m = new Map<string, string>();
  for (const c of channels) if (c.lang && !m.has(c.lang)) m.set(c.lang, c.name);
  return [...m].map(([id, name]) => ({ id, name }));
}
export const mainName = (channels: ChannelDef[]) => channels.find((c) => c.id === 'program')?.name ?? 'Program';

const chip = (on: boolean) => cx('h-6 rounded border px-1.5 text-[11px] font-bold transition-colors', on ? 'border-accent-500 bg-accent-500/20 text-accent-200' : 'border-ink-700 text-ink-500 hover:text-ink-200');

/** Which outputs: all of them (null) or a few. */
export function OutputsPick({ value, onChange }: { value: string[] | null | undefined; onChange: (v: string[] | null) => void }) {
  const chs = inUse(useGfx().data!.config.channels);
  if (chs.length < 2) return <span className="text-xs text-ink-500">Every output</span>;
  const toggle = (id: string) => {
    const now = value?.length ? value : [];
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    onChange(!next.length || chs.every((c) => next.includes(c.id)) ? null : next);
  };
  return (
    <span className="flex flex-wrap gap-1">
      <button type="button" className={chip(!value?.length)} aria-pressed={!value?.length} onClick={() => onChange(null)}>All</button>
      {chs.map((c) => <button type="button" key={c.id} className={chip(!!value?.includes(c.id))} aria-pressed={!!value?.includes(c.id)} onClick={() => toggle(c.id)}>{c.name}</button>)}
    </span>
  );
}

/** What a language shows for a field without a text of its own. */
const inherited = (f: GfxField, values: Record<string, string>, lang: string) => {
  const main = values[f.key] ?? f.default ?? '';
  return (main === (f.default ?? '') && f.i18n?.[lang]) || main;
};
/** One value of one language; empty (undefined) = as the main one. */
export function setLang(lang: LangValues | undefined, l: string, key: string, v: string | undefined): LangValues {
  const own = { ...lang?.[l] };
  if (v === undefined) delete own[key]; else own[key] = v;
  const next = { ...lang, [l]: own };
  if (!Object.keys(own).length) delete next[l];
  return next;
}

/** The values of a graphic, with a tab for each language. */
export function LangForm({ fields, values, lang, onChange, compact, tab, setTab }: {
  fields: GfxField[]; values: Record<string, string>; lang: LangValues | undefined; compact?: boolean;
  onChange: (values: Record<string, string>, lang: LangValues) => void; tab: string; setTab: (l: string) => void;
}) {
  const chs = inUse(useGfx().data!.config.channels), langs = languagesOf(chs);
  const cur = langs.some((l) => l.id === tab) ? tab : '';
  if (!fields.length) return <p className="text-xs text-ink-500">This graphic has no values to fill in.</p>;
  return (
    <div className="space-y-2.5">
      {langs.length > 0 && (
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Language">
          {[{ id: '', name: mainName(chs) }, ...langs].map((l) => (
            <button type="button" role="tab" key={l.id} aria-selected={cur === l.id} onClick={() => setTab(l.id)} className={chip(cur === l.id)}>
              {l.name}{l.id && Object.keys(lang?.[l.id] ?? {}).length > 0 && <span className="ml-1 text-emerald-300" title="Has texts of its own">●</span>}
            </button>
          ))}
        </div>
      )}
      {fields.map((f) => {
        const own = cur ? lang?.[cur]?.[f.key] : undefined;
        return (
          <div key={f.key + cur}>
            <span className="label flex items-center gap-1">{f.label || f.key}{f.hint && <span className="font-normal text-ink-500">· {f.hint}</span>}
              {cur && (own === undefined ? <span className="ml-auto text-[10px] font-normal text-ink-500">as {mainName(chs)}</span>
                : <button type="button" className="ml-auto text-[10px] font-normal text-accent-300 hover:underline" onClick={() => onChange(values, setLang(lang, cur, f.key, undefined))}>↺ as {mainName(chs)}</button>)}
            </span>
            <FieldInput field={f} compact={compact} value={cur ? own ?? inherited(f, values, cur) : values[f.key] ?? f.default ?? ''}
              onChange={(v) => (cur ? onChange(values, setLang(lang, cur, f.key, v)) : onChange({ ...values, [f.key]: v }, lang ?? {}))} />
          </div>
        );
      })}
    </div>
  );
}

// ---------- the table ----------
interface Line { id: string; group: string; label: string; long: boolean; main: string; own: (l: string) => string | undefined; hint: (l: string) => string }
const TEXTS = ['text', 'longtext', 'list'];

/** Every text of a playlist (or of the graphics themselves) in every language, like a spreadsheet. */
export function LanguagesTable() {
  const gfx = useGfx(), acts = useGfxActions(), toast = useToast();
  const { playlists, templates, config } = gfx.data!;
  const langs = languagesOf(inUse(config.channels)), cols = ['', ...langs.map((l) => l.id)];
  const [pick, setPick] = useState(() => localStorage.getItem('gfx-lang-pl') ?? '');
  const src = pick === '*' ? '*' : playlists.find((p) => p.id === pick)?.id ?? playlists[0]?.id ?? '*';
  // edited here first, saved a moment later; nothing typed waits for the server
  const [pl, setPl] = useState<Playlist | null>(null);
  const [tpls, setTpls] = useState<Record<string, GfxTemplate>>({});
  const timer = useRef(0), pending = useRef<(() => Promise<unknown>) | null>(null);
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');
  const flush = async () => {
    clearTimeout(timer.current);
    const f = pending.current; pending.current = null;
    if (!f) return;
    setState('saving');
    try { await f(); setState('saved'); } catch (e) { setState(''); toast.error(e); }
  };
  const flushRef = useRef(flush); flushRef.current = flush;
  useEffect(() => () => { void flushRef.current(); }, []);
  const later = (f: () => Promise<unknown>) => { pending.current = f; clearTimeout(timer.current); setState(''); timer.current = window.setTimeout(() => void flushRef.current(), 600); };
  const curPl = src === '*' ? null : pl?.id === src ? pl : playlists.find((p) => p.id === src) ?? null;
  const curTpls = useMemo(() => templates.map((t) => tpls[t.id] ?? t), [templates, tpls]);

  const lines: Line[] = curPl
    ? curPl.items.flatMap((it) => (templates.find((t) => t.id === it.templateId)?.fields ?? []).filter((f) => TEXTS.includes(f.type)).map((f) => ({
      id: `${it.id}/${f.key}`, group: it.name, label: f.label || f.key, long: f.type !== 'text', main: it.values[f.key] ?? f.default ?? '', own: (l: string) => it.lang?.[l]?.[f.key], hint: (l: string) => inherited(f, it.values, l),
    })))
    : curTpls.flatMap((t) => t.fields.filter((f) => TEXTS.includes(f.type)).map((f) => ({ id: `${t.id}/${f.key}`, group: t.name, label: f.label || f.key, long: f.type !== 'text', main: f.default ?? '', own: (l: string) => f.i18n?.[l] || undefined, hint: () => f.default ?? '' })));

  /** Several cells at once (a paste from Excel), each { line, language, text }. */
  const set = (cells: { id: string; l: string; v: string }[]) => {
    if (curPl) {
      let next = curPl;
      for (const c of cells) {
        const i = c.id.indexOf('/'), item = c.id.slice(0, i), key = c.id.slice(i + 1);
        next = { ...next, items: next.items.map((it) => (it.id !== item ? it : c.l ? { ...it, lang: setLang(it.lang, c.l, key, c.v === '' ? undefined : c.v) } : { ...it, values: { ...it.values, [key]: c.v } })) };
      }
      setPl(next); later(() => acts.savePlaylist(next));
      return;
    }
    const next = { ...tpls };
    for (const c of cells) {
      const i = c.id.indexOf('/'), id = c.id.slice(0, i), key = c.id.slice(i + 1), t = next[id] ?? templates.find((x) => x.id === id);
      if (!t) continue;
      next[id] = { ...t, fields: t.fields.map((f) => { if (f.key !== key) return f; if (!c.l) return { ...f, default: c.v }; const i18n = { ...f.i18n }; if (c.v) i18n[c.l] = c.v; else delete i18n[c.l]; return { ...f, i18n }; }) };
    }
    setTpls(next); later(async () => { for (const t of Object.values(next)) await api.put(`/api/gfx/templates/${t.id}`, t); await acts.refresh(); setTpls((now) => (now === next ? {} : now)); });
  };
  const paste = (e: React.ClipboardEvent, row: number, col: number) => {
    const text = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n$/, '');
    if (!text.includes('\t') && !(text.includes('\n') && !lines[row].long)) return; // one cell: as usual
    e.preventDefault();
    set(text.split('\n').flatMap((r, i) => r.split('\t').flatMap((v, j) => (lines[row + i] && cols[col + j] !== undefined ? [{ id: lines[row + i].id, l: cols[col + j], v }] : []))));
  };
  const box = useRef<HTMLDivElement>(null);
  const move = (row: number, col: number) => box.current?.querySelector<HTMLElement>(`[data-cell="${row}-${col}"]`)?.focus();

  if (!langs.length) return <Empty title="One language so far">Add another one above: it gets a web address of its own, and every text gets a column for it here.</Empty>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <select className="input !h-9 !w-auto !py-0" value={src} onChange={(e) => { void flush(); setPl(null); setPick(e.target.value); localStorage.setItem('gfx-lang-pl', e.target.value); }} aria-label="Texts of">
          {playlists.map((p) => <option key={p.id} value={p.id}>Playlist: {p.name}</option>)}
          <option value="*">Fixed texts of the graphics (every playlist)</option>
        </select>
        <p className="min-w-0 flex-1 text-sm text-ink-400">An empty cell shows the main text. Cells copied from Excel or Google Sheets can be pasted here.</p>
        <span className="text-xs text-ink-500" role="status">{state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : ''}</span>
      </div>
      <div className="card overflow-x-auto" ref={box}>
        <table className="w-full border-collapse text-sm">
          <thead><tr className="border-b border-ink-800 text-left text-xs text-ink-400">
            <th className="w-44 px-3 py-2 font-semibold">Text</th>
            <th className="min-w-[190px] px-2 py-2 font-semibold text-ink-100">{mainName(inUse(config.channels))} (main)</th>
            {langs.map((l) => <th key={l.id} className="min-w-[190px] px-2 py-2 font-semibold text-ink-100">{l.name}<span className="ml-1.5 font-normal text-ink-500">{lines.filter((x) => x.own(l.id) !== undefined).length}/{lines.length}</span></th>)}
          </tr></thead>
          <tbody>
            {lines.map((x, r) => (
              <tr key={x.id} className={cx(r > 0 && lines[r - 1].id.split('/')[0] !== x.id.split('/')[0] && 'border-t border-ink-700')}>
                <td className="px-3 py-1 align-top"><span className="block truncate text-xs font-semibold text-ink-200">{lines[r - 1]?.id.split('/')[0] !== x.id.split('/')[0] ? x.group : ''}</span><span className="block text-xs text-ink-500">{x.label}</span></td>
                {cols.map((l, c) => {
                  const p = {
                    'data-cell': `${r}-${c}`, value: l ? x.own(l) ?? '' : x.main, placeholder: l ? x.hint(l).split('\n').join(' / ') : '', 'aria-label': `${x.group}, ${x.label}, ${l || 'main'}`,
                    onChange: (e: { target: { value: string } }) => set([{ id: x.id, l, v: e.target.value }]), onPaste: (e: React.ClipboardEvent) => paste(e, r, c),
                    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' && !(x.long && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); move(r + (e.shiftKey ? -1 : 1), c); } },
                  };
                  return <td key={l} className="px-1 py-1 align-top">{x.long ? <textarea rows={3} className="input !px-2 !py-1 text-sm" {...p} /> : <input className="input !h-8 !px-2 !py-0 text-sm" {...p} />}</td>;
                })}
              </tr>
            ))}
            {!lines.length && <tr><td colSpan={cols.length + 1} className="p-6 text-center text-ink-500">No texts here.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
